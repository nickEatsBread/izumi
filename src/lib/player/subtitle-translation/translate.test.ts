import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ request: vi.fn(), limits: vi.fn() }))
vi.mock('./providers', async (original) => ({
  ...await original<typeof import('./providers')>(),
  requestTranslation: mocks.request,
  batchLimits: mocks.limits,
}))

import { cuesDocument } from './format'
import { findLanguage } from './languages'
import { TranslationError, type TranslationConfig } from './providers'
import { planBatches, translateDocument } from './translate'

const config: TranslationConfig = {
  provider: 'model', apiKey: '',
  model: { protocol: 'openai', baseUrl: 'http://x/v1', apiKey: '', model: 'm' },
  target: findLanguage('de')!,
}

/** A document of `count` one-word cues. */
const document = (count: number) => cuesDocument(
  Array.from({ length: count }, (_, index) => ({ start: index, end: index + 0.5, text: `word${index}` })), 'keep')

const inputsOf = (call: unknown[]) => (call[0] as string[]).join(' ')

beforeEach(() => {
  mocks.request.mockReset()
  mocks.limits.mockReset().mockReturnValue({ lines: 3, chars: 1000 })
  mocks.request.mockImplementation(async (inputs: string[]) => inputs)
})

afterEach(() => { vi.useRealTimers() })

describe('planning batches', () => {
  it('keeps under both limits and never leaves a line out', () => {
    expect(planBatches([10, 10, 10, 10], { lines: 2, chars: 100 })).toEqual([[0, 1], [2, 3]])
    expect(planBatches([10, 10, 10], { lines: 10, chars: 25 })).toEqual([[0, 1], [2]])
    // A line longer than the whole budget still goes out, on its own.
    expect(planBatches([5, 500, 5], { lines: 10, chars: 100 })).toEqual([[0], [1], [2]])
    expect(planBatches([], { lines: 10, chars: 100 })).toEqual([])
  })
})

describe('translating a document', () => {
  it('does nothing for a document with nothing to translate', async () => {
    const empty = cuesDocument([{ start: 0, end: 1, text: '♪' }, { start: 2, end: 3, text: '' }], 'keep')
    expect(await translateDocument(empty, config)).toEqual({ translations: [null, null], untranslated: 0 })
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it('sends every cue in batches, reports progress, and puts each answer with its own cue', async () => {
    // The first batch answers last: the worker that sent the second one picks up the third meanwhile.
    mocks.request.mockImplementation(async (inputs: string[]) => {
      if (inputs[0] === 'word0') await new Promise((resolve) => setTimeout(resolve, 20))
      return inputs.map((input) => input.toUpperCase())
    })
    const progress: Array<[number, number]> = []
    const outcome = await translateDocument(document(8), config, { onProgress: (done, total) => progress.push([done, total]) })
    expect(mocks.request.mock.calls.map(inputsOf)).toEqual(['word0 word1 word2', 'word3 word4 word5', 'word6 word7'])
    expect(outcome).toEqual({
      translations: ['WORD0', 'WORD1', 'WORD2', 'WORD3', 'WORD4', 'WORD5', 'WORD6', 'WORD7'],
      untranslated: 0,
      failure: undefined,
    })
    expect(progress).toEqual([[3, 8], [5, 8], [8, 8]])
  })

  it('sends a failing batch again as halves, and a line that fails alone stays as it was', async () => {
    mocks.request.mockImplementation(async (inputs: string[]) => {
      if (inputs.length > 1) throw new TranslationError('network', 'The translation service took too long to answer')
      if (inputs[0] === 'word4') throw new TranslationError('response', 'The translation service refused the request: too long')
      return inputs.map((input) => `${input}!`)
    })
    const outcome = await translateDocument(document(8), config)
    expect(mocks.request.mock.calls.map(inputsOf).sort()).toEqual([
      'word0 word1 word2', 'word3 word4 word5', 'word6 word7',
      'word0 word1', 'word2', 'word3 word4', 'word5', 'word6', 'word7',
      'word0', 'word1', 'word3', 'word4',
    ].sort())
    expect(outcome).toEqual({
      translations: ['word0!', 'word1!', 'word2!', 'word3!', null, 'word5!', 'word6!', 'word7!'],
      untranslated: 1,
      failure: 'The translation service refused the request: too long',
    })
  })

  it('trims an answer and treats a blank one as untranslated', async () => {
    // The second line of each batch comes back blank.
    mocks.request.mockImplementation(async (inputs: string[]) => inputs.map((input, index) => (index % 2 ? '  ' : ` ${input} `)))
    const outcome = await translateDocument(document(4), config)
    expect(outcome.translations).toEqual(['word0', null, 'word2', 'word3'])
    expect(outcome.untranslated).toBe(1)
  })

  it('gives up the whole track on a refusal that will not change', async () => {
    mocks.request.mockImplementation(async () => { throw new TranslationError('quota', 'The translation service says its quota is used up') })
    await expect(translateDocument(document(60), config)).rejects.toMatchObject({ kind: 'quota' })
    // Only the two batches in flight were sent.
    expect(mocks.request).toHaveBeenCalledTimes(2)
  })

  it('gives up at once when there is no model, without sending a smaller batch', async () => {
    mocks.request.mockImplementation(async () => { throw new TranslationError('unset', 'No AI model is set up. Choose one under Settings → Playback') })
    await expect(translateDocument(document(8), config)).rejects.toMatchObject({ kind: 'unset' })
    // Only the two batches that started were sent: none was split and asked again.
    expect(mocks.request.mock.calls.map(inputsOf)).toEqual(['word0 word1 word2', 'word3 word4 word5'])
  })

  it('stops the batch the other worker has in flight when one is refused', async () => {
    let calls = 0
    mocks.request.mockImplementation(async (inputs: string[]) => {
      calls++
      if (inputs[0] === 'word0') throw new TranslationError('auth', 'The translation service rejected the API key')
      await new Promise((resolve) => setTimeout(resolve, 50))
      return inputs
    })
    await expect(translateDocument(document(60), config)).rejects.toMatchObject({ kind: 'auth' })
    // No worker went on to a third batch while the second one was still in flight… and when it
    // finished, the loop saw the abort instead of sending more.
    expect(calls).toBe(2)
  })

  it('waits out a request to slow down, but not a third time', async () => {
    vi.useFakeTimers()
    let refusals = 0
    mocks.request.mockImplementation(async (inputs: string[]) => {
      if (refusals++ < 2) throw new TranslationError('rate', 'slow down', 5000)
      return inputs
    })
    const outcome = translateDocument(document(4), config)
    await vi.advanceTimersByTimeAsync(5000)
    expect((await outcome).untranslated).toBe(0)
    expect(refusals).toBe(4)

    refusals = 0
    mocks.request.mockReset()
    mocks.request.mockImplementation(async () => { refusals++; throw new TranslationError('rate', 'slow down', 4000) })
    const settled = translateDocument(document(4), config).catch((error: unknown) => (error as TranslationError).kind)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await settled).toBe('rate')
    // Two waits each at most, and the first to give up ends the other's wait.
    expect(refusals).toBeLessThanOrEqual(4)
    expect(refusals).toBeGreaterThanOrEqual(3)
  })

  it('never waits longer than ten seconds for a service', async () => {
    vi.useFakeTimers()
    mocks.request.mockImplementationOnce(async () => { throw new TranslationError('rate', 'slow down', 60_000) })
    const outcome = translateDocument(document(2), config)
    await vi.advanceTimersByTimeAsync(9999)
    expect(mocks.request).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect((await outcome).untranslated).toBe(0)
    expect(mocks.request).toHaveBeenCalledTimes(2)
  })

  it('stops when the viewer ends it', async () => {
    const controller = new AbortController()
    mocks.request.mockImplementation(async () => {
      controller.abort()
      throw new TranslationError('aborted', 'Translation cancelled')
    })
    await expect(translateDocument(document(60), config, { signal: controller.signal })).rejects.toMatchObject({ kind: 'aborted' })
    expect(mocks.request.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it('sends nothing to a job that was already ended', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(translateDocument(document(4), config, { signal: controller.signal })).rejects.toMatchObject({ kind: 'aborted' })
    expect(mocks.request).not.toHaveBeenCalled()
  })
})
