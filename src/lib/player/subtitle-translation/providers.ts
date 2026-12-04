import { invokeNativeHttp } from '$lib/net/http'
import { AiError, serviceError, transportError, type Reply } from '$lib/ai/errors'
import { complete, REQUEST_TIMEOUT_MS, type ModelService } from '$lib/ai/protocols'
import { m } from '$lib/paraglide/messages.js'
import { serviceLanguage, type TranslationLanguage } from './languages'

// The three services that translate a batch of lines. Each is sent plain text with markers where
// the tags were, and answers with as many lines. The model is the one the viewer set up under
// Settings › Playback › AI model, asked through the shared AI client; DeepL and Google are asked
// here. Everything goes through the shared Rust HTTP client, so a server on this device or network
// is reached without the webview's cross-origin rules.

export type TranslationProvider = 'model' | 'deepl' | 'google'

/** Whether a stored choice has its track translated by the model the viewer set up, as against
 *  DeepL or Google. Anything else that is not off says the model: an earlier build stored its own
 *  way of asking one. */
export const usesModel = (provider: string): boolean => !!provider && provider !== 'deepl' && provider !== 'google'

export interface TranslationConfig {
  provider: TranslationProvider
  /** DeepL's or Google's key. The model's stays with the shared AI client and never comes here. */
  apiKey: string
  /** Who translates when the provider is `model`. Null when the viewer has not set one up. */
  model: ModelService | null
  target: TranslationLanguage
}

/** Why a translation stopped. The kinds are the shared client's, with the same meanings, and
 *  `unset` is no model having been set up in Settings. */
export type TranslationFailure = AiError['kind']

/** A failure, already said in the words of a translation: the viewer reads these. */
export class TranslationError extends Error {
  constructor(readonly kind: TranslationFailure, message: string, readonly retryAfterMs?: number) {
    super(message)
    this.name = 'TranslationError'
  }
}

/** The job was stopped before a request could finish: the viewer left the episode or asked to stop. */
export const abortedError = () => new TranslationError('aborted', m.player_translation_cancelled())

/** Says a failure of the shared AI client for a subtitle track. Every feature words the same kinds
 *  in its own terms; these are the translation's. */
function said(error: AiError): TranslationError {
  switch (error.kind) {
    case 'aborted': return abortedError()
    case 'auth': return new TranslationError('auth', m.player_translation_err_auth())
    case 'quota': return new TranslationError('quota', m.player_translation_err_quota())
    case 'rate': return new TranslationError('rate', m.player_translation_err_rate(), error.retryAfterMs)
    case 'unset': return new TranslationError('unset', m.player_translation_err_model_unset())
    case 'endpoint': return new TranslationError('endpoint', m.player_translation_err_no_api())
    case 'network': return new TranslationError('network', error.detail === 'timeout' ? m.player_translation_err_slow() : m.player_translation_err_unreachable())
    default:
      return new TranslationError('response', error.detail ? m.player_translation_err_refused({ detail: error.detail })
        : error.status ? m.player_translation_err_http({ status: error.status }) : m.player_translation_err_unreadable())
  }
}

/** Asks one of the services and, when the shared client reports why it failed, says it for a translation. */
async function asking(service: () => Promise<string[]>): Promise<string[]> {
  try { return await service() } catch (error) { throw error instanceof AiError ? said(error) : error }
}

/** How much goes into one request. A model answers slowly, so its batches are small. */
export function batchLimits(provider: TranslationProvider): { lines: number; chars: number } {
  return provider === 'model' ? { lines: 24, chars: 900 } : { lines: 48, chars: 3000 }
}

/** Sends a request to DeepL or Google and reads its JSON answer. Throws AiError. */
async function call(url: string, headers: Record<string, string>, body: string, signal?: AbortSignal): Promise<unknown> {
  if (signal?.aborted) throw abortedError()
  let reply: Reply
  try {
    reply = await invokeNativeHttp<Reply>('http_post', { url, headers, body }, { timeoutMs: REQUEST_TIMEOUT_MS, signal, background: true })
  } catch (error) {
    throw transportError(error, signal)
  }
  if (reply.status < 200 || reply.status >= 300) throw serviceError(reply)
  try { return JSON.parse(reply.body) } catch {
    throw new AiError('response', 'The answer was not JSON')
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

async function model(inputs: readonly string[], config: TranslationConfig, signal: AbortSignal | undefined): Promise<string[]> {
  // Nothing is sent when there is no model: the viewer is told where to set one up.
  if (!config.model) throw new TranslationError('unset', m.player_translation_err_model_unset())
  const content = await complete(config.model, {
    system: SYSTEM_PROMPT,
    prompt: `Translate these lines into ${config.target.name}:\n${JSON.stringify(inputs)}`,
    signal,
  })
  return modelLines(content)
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
  const lines = await asking(() => {
    if (config.provider === 'deepl') return deepl(inputs, config, signal)
    if (config.provider === 'google') return google(inputs, config, signal)
    return model(inputs, config, signal)
  })
  if (lines.length !== inputs.length) {
    throw new TranslationError('response', m.player_translation_err_count())
  }
  return lines.map((line, index) => (!line.trim() && inputs[index].trim() ? null : line))
}
