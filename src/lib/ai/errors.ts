// Why a request to an AI service failed. A failure is named by its kind, and the feature that shows
// it to the viewer words it in its own terms: the same refused key is one thing to a translation
// and another to a plugin's question.

/** `aborted` is the viewer stopping or leaving. `auth`, `quota` and `endpoint` end a whole job:
 *  another request would be refused the same way. `network`, `rate` and `response` can be one
 *  request asking too much, so a caller may send less, wait, or try again. `unset` is no model
 *  having been set up in Settings at all. */
export type AiFailure = 'aborted' | 'auth' | 'quota' | 'rate' | 'endpoint' | 'network' | 'response' | 'unset'

export class AiError extends Error {
  /** How long a service that asked for a pause asked for, when it said. */
  readonly retryAfterMs?: number
  /** What a service said about its own refusal, kept short. A timeout is called `timeout`. */
  readonly detail?: string
  /** The status a service answered with, when it answered at all. */
  readonly status?: number

  constructor(
    readonly kind: AiFailure,
    message: string,
    extra: { retryAfterMs?: number; detail?: string; status?: number } = {},
  ) {
    super(message)
    this.name = 'AiError'
    this.retryAfterMs = extra.retryAfterMs
    this.detail = extra.detail
    this.status = extra.status
  }
}

export const abortedError = () => new AiError('aborted', 'Request cancelled')

/** What the shared HTTP client answers with. */
export interface Reply {
  status: number
  headers?: Record<string, string>
  body: string
}

/** What a service said about its own refusal, kept short: a local server explains a missing model. */
export function serviceDetail(body: string | undefined): string | undefined {
  if (!body) return undefined
  const text = body.trim()
  try {
    const json = JSON.parse(text) as { error?: unknown; message?: unknown; detail?: unknown }
    const error = json.error ?? json.message ?? json.detail
    return (typeof error === 'string' ? error : String((error as { message?: unknown } | null)?.message ?? '')).trim().slice(0, 140) || undefined
  } catch {
    // Not JSON: a page of markup says nothing a viewer can read, and a line of plain text may.
    return text.length <= 140 && !/^</.test(text) ? text : undefined
  }
}

/** What a service says with a 429 when the account has nothing left to spend rather than a pause to
 *  keep: a spent balance, a missing plan, a bill to pay. No wait brings that back. */
const NOTHING_TO_SPEND = /balance|resource package|billing|credit/i

/** A service's answer to a request it refused. The statuses are the ones the three formats share. */
export function serviceError(reply: Reply): AiError {
  const said = { status: reply.status, detail: serviceDetail(reply.body) }
  if (reply.status === 401 || reply.status === 403) return new AiError('auth', `The service answered HTTP ${reply.status}`, said)
  if (reply.status === 402 || reply.status === 456) return new AiError('quota', `The service answered HTTP ${reply.status}`, said)
  if (reply.status === 429) {
    // Some services answer a spent balance or a missing plan with the status of a pause.
    if (said.detail && NOTHING_TO_SPEND.test(said.detail)) return new AiError('quota', 'The service answered HTTP 429', said)
    const seconds = Number(reply.headers?.['retry-after'])
    return new AiError('rate', 'The service answered HTTP 429', { ...said, retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined })
  }
  if (reply.status === 404 || reply.status === 405) return new AiError('endpoint', `The service answered HTTP ${reply.status}`, said)
  return new AiError('response', `The service answered HTTP ${reply.status}`, said)
}

const cancelled = (error: unknown, signal?: AbortSignal) =>
  !!signal?.aborted || (error as { name?: string } | null)?.name === 'AbortError' || error === 'request cancelled'

/** Why a request never got as far as an answer: the viewer stopped it, or the service could not be
 *  reached in time or at all. A timeout is told apart by `detail`, for a feature that words it so. */
export function transportError(error: unknown, signal?: AbortSignal): AiError {
  if (cancelled(error, signal)) return abortedError()
  const reason = error instanceof Error ? error.message : String(error)
  return reason === 'request timed out'
    ? new AiError('network', 'Request timed out', { detail: 'timeout' })
    : new AiError('network', reason || 'Service could not be reached')
}
