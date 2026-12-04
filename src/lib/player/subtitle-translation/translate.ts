import type { SubtitleDocument } from './format'
import { TranslationError, abortedError, batchLimits, requestTranslation, type TranslationConfig, type TranslationFailure } from './providers'

// Sends a document's cues to the service in small batches and keeps the cue order whatever
// order the batches finish in. The shared HTTP client drops a request after 30 seconds, which a
// small model on a slow machine can run past, so a batch that fails or times out is sent again as
// two halves, down to single lines. A line that cannot be translated on its own stays as it was.

export interface TranslateOutcome {
  /** One per cue: the translation, or null where the original stays. */
  translations: Array<string | null>
  /** Cues the service could not translate even on their own. */
  untranslated: number
  /** Why the last of those failed, when the service said. */
  failure?: string
}

export interface TranslateJob {
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
}

/** Enough to keep a small local model busy without queueing behind it. */
const CONCURRENCY = 2
/** Another request would be refused the same way, so the whole track gives up. */
const FATAL: ReadonlySet<TranslationFailure> = new Set(['aborted', 'auth', 'quota', 'endpoint', 'unset'])
/** How often to wait out a "slow down" before ending the track, and the longest wait. */
const MAX_SLOW_DOWN_WAITS = 2
const MAX_WAIT_MS = 10_000

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(abortedError())
    const stop = () => reject(abortedError())
    signal.addEventListener('abort', stop, { once: true })
    setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
  })
}

/** Groups line indexes into batches that stay under both limits. One line is always enough. */
export function planBatches(lengths: readonly number[], limits: { lines: number; chars: number }): number[][] {
  const batches: number[][] = []
  let batch: number[] = []
  let chars = 0
  lengths.forEach((length, index) => {
    if (batch.length && (batch.length >= limits.lines || chars + length > limits.chars)) {
      batches.push(batch)
      batch = []
      chars = 0
    }
    batch.push(index)
    chars += length
  })
  if (batch.length) batches.push(batch)
  return batches
}

export async function translateDocument(document: SubtitleDocument, config: TranslationConfig, job: TranslateJob = {}): Promise<TranslateOutcome> {
  const cues = document.units.map((unit, index) => ({ unit, index })).filter((entry) => entry.unit.translatable)
  const translations: Array<string | null> = document.units.map(() => null)
  if (!cues.length) return { translations, untranslated: 0 }

  const controller = new AbortController()
  const forward = () => controller.abort()
  job.signal?.addEventListener('abort', forward, { once: true })
  if (job.signal?.aborted) controller.abort()

  let slowDowns = 0
  let failure: string | undefined
  const batch = async (inputs: string[]): Promise<Array<string | null>> => {
    try {
      return await requestTranslation(inputs, config, controller.signal)
    } catch (error) {
      if (!(error instanceof TranslationError) || FATAL.has(error.kind)) throw error
      if (error.kind === 'rate') {
        // Waited out once or twice a track: a service that keeps refusing ends it.
        if (slowDowns >= MAX_SLOW_DOWN_WAITS) throw error
        slowDowns++
        await sleep(Math.min(error.retryAfterMs ?? 3000, MAX_WAIT_MS), controller.signal)
        return batch(inputs)
      }
      if (inputs.length === 1) {
        failure ??= error.message
        return [null]
      }
      const middle = Math.ceil(inputs.length / 2)
      return [...await batch(inputs.slice(0, middle)), ...await batch(inputs.slice(middle))]
    }
  }

  try {
    const queue = planBatches(cues.map((entry) => entry.unit.input.length), batchLimits(config.provider))
    let cursor = 0
    let done = 0
    let untranslated = 0
    const worker = async () => {
      while (cursor < queue.length) {
        if (controller.signal.aborted) throw abortedError()
        const indexes = queue[cursor++]
        const lines = await batch(indexes.map((at) => cues[at].unit.input))
        lines.forEach((line, at) => {
          const text = line?.trim() || null
          translations[cues[indexes[at]].index] = text
          if (text == null) untranslated++
        })
        done += indexes.length
        job.onProgress?.(done, cues.length)
      }
    }
    // A refusal that ends the track also stops the batch the other worker has in flight.
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker)).catch((error: unknown) => {
      controller.abort()
      throw error
    })
    return { translations, untranslated, failure }
  } finally {
    job.signal?.removeEventListener('abort', forward)
  }
}
