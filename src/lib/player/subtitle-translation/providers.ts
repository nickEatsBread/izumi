import { invokeNativeHttp } from '$lib/net/http'
import { m } from '$lib/paraglide/messages.js'
import { serviceLanguage, type TranslationLanguage } from './languages'

// The three services that translate a batch of lines. Each is sent plain text with markers where
// the tags were, and answers with as many lines. Everything goes through the shared Rust HTTP
// client, so a server on this device or network (Ollama, LM Studio) is reached without the
// webview's cross-origin rules.

export type TranslationProvider = 'openai' | 'deepl' | 'google'

export interface TranslationConfig {
  provider: TranslationProvider
  /** OpenAI-compatible only, and optional: a server on this device or network needs no key. */
  apiKey: string
  /** OpenAI-compatible only: the API's base address. */
  endpoint: string
  /** OpenAI-compatible only: the model's name. A server with one model loaded takes none. */
  model: string
  target: TranslationLanguage
}

/** `aborted` is the viewer leaving or changing episode. `auth`, `quota`, `endpoint` and `rate`
 *  stop the whole track: another batch would be refused the same way. `network` and `response`
 *  can be a batch being too much for the service at once, so the caller sends less. */
export type TranslationFailure = 'aborted' | 'auth' | 'quota' | 'rate' | 'endpoint' | 'network' | 'response'

export class TranslationError extends Error {
  constructor(readonly kind: TranslationFailure, message: string, readonly retryAfterMs?: number) {
    super(message)
    this.name = 'TranslationError'
  }
}

/** The shared Rust client drops any request that runs longer, whatever a caller asks for. */
export const REQUEST_TIMEOUT_MS = 30_000

/** How much goes into one request. A model answers slowly, so its batches are small. */
export function batchLimits(provider: TranslationProvider): { lines: number; chars: number } {
  return provider === 'openai' ? { lines: 24, chars: 900 } : { lines: 48, chars: 3000 }
}

/** Where an OpenAI-compatible base address leads. Accepts the full path as well. */
export function chatCompletionsUrl(endpoint: string): string {
  const base = endpoint.trim().replace(/\/+$/, '')
  if (!base) throw new TranslationError('endpoint', m.player_translation_err_endpoint_unset())
  let url: URL
  try { url = new URL(/\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`) } catch {
    throw new TranslationError('endpoint', m.player_translation_err_endpoint_invalid())
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new TranslationError('endpoint', m.player_translation_err_endpoint_scheme())
  }
  return url.toString()
}

interface Reply {
  status: number
  headers: Record<string, string>
  body: string
}

/** The job was stopped before a request could finish: the viewer left the episode or asked to stop. */
export const abortedError = () => new TranslationError('aborted', m.player_translation_cancelled())

const cancelled = (error: unknown, signal?: AbortSignal) =>
  !!signal?.aborted || (error as { name?: string } | null)?.name === 'AbortError' || error === 'request cancelled'

async function post(url: string, headers: Record<string, string>, body: string, signal?: AbortSignal): Promise<Reply> {
  if (signal?.aborted) throw abortedError()
  try {
    return await invokeNativeHttp<Reply>('http_post', { url, headers, body }, { timeoutMs: REQUEST_TIMEOUT_MS, signal, background: true })
  } catch (error) {
    if (cancelled(error, signal)) throw abortedError()
    const reason = error instanceof Error ? error.message : String(error)
    throw new TranslationError('network', reason === 'request timed out'
      ? m.player_translation_err_slow()
      : m.player_translation_err_unreachable())
  }
}

/** What a service said about its own refusal, kept short: a local server explains a missing model. */
function serviceMessage(body: string): string | undefined {
  try {
    const json = JSON.parse(body) as { error?: unknown; message?: unknown }
    const error = json.error ?? json.message
    const text = typeof error === 'string' ? error : String((error as { message?: unknown } | null)?.message ?? '')
    return text.trim().slice(0, 140) || undefined
  } catch {
    return undefined
  }
}

function httpError(reply: Reply): TranslationError {
  const detail = serviceMessage(reply.body)
  if (reply.status === 401 || reply.status === 403) return new TranslationError('auth', m.player_translation_err_auth())
  if (reply.status === 402 || reply.status === 456) return new TranslationError('quota', m.player_translation_err_quota())
  if (reply.status === 429) {
    const seconds = Number(reply.headers['retry-after'])
    return new TranslationError('rate', m.player_translation_err_rate(),
      Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined)
  }
  if (reply.status === 404 || reply.status === 405) {
    return new TranslationError('endpoint', m.player_translation_err_no_api())
  }
  return new TranslationError('response', detail ? m.player_translation_err_refused({ detail }) : m.player_translation_err_http({ status: reply.status }))
}

async function call(url: string, headers: Record<string, string>, body: string, signal: AbortSignal | undefined): Promise<unknown> {
  const reply = await post(url, headers, body, signal)
  if (reply.status < 200 || reply.status >= 300) throw httpError(reply)
  try { return JSON.parse(reply.body) } catch {
    throw new TranslationError('response', m.player_translation_err_unreadable())
  }
}

/** Every string in a list of the service's line objects, in order. */
function linesOf(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  return list.map((item) => {
    if (typeof item === 'string') return item
    const line = item as { text?: unknown; translatedText?: unknown } | null
    const text = line?.translatedText ?? line?.text
    return typeof text === 'string' ? text : ''
  })
}

const SYSTEM_PROMPT = 'You translate subtitles. Reply with JSON only: an array of strings, exactly one for each line you are given, in the same order. No numbering, no notes, no code block. A marker like ⟦1⟧ holds a line\'s formatting: keep every marker unchanged and place it beside the words it belongs to. Translate what is said naturally for spoken dialogue, keep each line short enough to read as a subtitle, and write names as they are usually written in the target language.'

/** What a model answered: a string, or the text of a structured answer's parts. */
function contentOf(json: unknown): string {
  const content = (json as { choices?: Array<{ message?: { content?: unknown } }> } | null)?.choices?.[0]?.message?.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => {
    if (typeof part === 'string') return part
    const text = (part as { text?: unknown } | null)?.text
    return typeof text === 'string' ? text : ''
  }).join('')
}

function modelLines(content: string): string[] {
  const text = content.trim().replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '').trim()
  const first = text.indexOf('[')
  const last = text.lastIndexOf(']')
  const candidates = last > first ? [text, text.slice(first, last + 1)] : [text]
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      if (Array.isArray(parsed)) return linesOf(parsed)
    } catch { /* a model that wrote prose around its list: try the list alone next */ }
  }
  throw new TranslationError('response', m.player_translation_err_no_list())
}

async function openai(inputs: readonly string[], config: TranslationConfig, signal: AbortSignal | undefined): Promise<string[]> {
  const model = config.model.trim()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey.trim()) headers.Authorization = `Bearer ${config.apiKey.trim()}`
  const body = JSON.stringify({
    ...(model ? { model } : {}),
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: `Translate these lines into ${config.target.name}:\n${JSON.stringify(inputs)}` },
    ],
    stream: false,
  })
  return modelLines(contentOf(await call(chatCompletionsUrl(config.endpoint), headers, body, signal)))
}

async function deepl(inputs: readonly string[], config: TranslationConfig, signal: AbortSignal | undefined): Promise<string[]> {
  const key = config.apiKey.trim()
  // A free-plan key ends in `:fx` and is only accepted by the free host.
  const host = key.endsWith(':fx') ? 'api-free.deepl.com' : 'api.deepl.com'
  const body = JSON.stringify({ text: inputs, target_lang: serviceLanguage(config.target, 'deepl'), split_sentences: 'nonewlines' })
  const json = await call(`https://${host}/v2/translate`, { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' }, body, signal)
  return linesOf((json as { translations?: unknown } | null)?.translations)
}

async function google(inputs: readonly string[], config: TranslationConfig, signal: AbortSignal | undefined): Promise<string[]> {
  const body = JSON.stringify({ q: inputs, target: serviceLanguage(config.target, 'google'), format: 'text' })
  const json = await call(`https://translation.googleapis.com/language/translate/v2?key=${encodeURIComponent(config.apiKey.trim())}`,
    { 'Content-Type': 'application/json' }, body, signal)
  return linesOf((json as { data?: { translations?: unknown } } | null)?.data?.translations)
}

/** Translates `inputs` with the configured service. A line that comes back empty where the
 *  original has text is `null`: the caller shows the original. Throws TranslationError. */
export async function requestTranslation(inputs: readonly string[], config: TranslationConfig, signal?: AbortSignal): Promise<Array<string | null>> {
  const service = config.provider === 'openai' ? openai : config.provider === 'deepl' ? deepl : google
  const lines = await service(inputs, config, signal)
  if (lines.length !== inputs.length) {
    throw new TranslationError('response', m.player_translation_err_count())
  }
  return lines.map((line, index) => (!line.trim() && inputs[index].trim() ? null : line))
}
