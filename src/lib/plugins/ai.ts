import { AiError } from '$lib/ai/errors'
import type { Question } from '$lib/ai/protocols'

// What a plugin may ask the model the viewer set up (Plugin API 4, `izumi.ai`). The viewer approved
// the `ai` permission; the key and the service's address never cross the sandbox. A plugin gets its
// answer, or why there was none, as an Error whose message starts with the kind of failure.

/** How much a plugin may send in one question, and the most it may ask back in the service's tokens.
 *  An episode's subtitles fit in a prompt; a whole season does not go through the viewer's key at once. */
export const MAX_PLUGIN_PROMPT = 120_000
export const MAX_PLUGIN_SYSTEM = 8_000
export const MAX_PLUGIN_TOKENS = 8192

/** A plugin's question as far as it is one to pass on. Throws an Error a plugin can read. */
export function pluginQuestion(raw: unknown): Question {
  const question = (raw && typeof raw === 'object' ? raw : {}) as { prompt?: unknown; system?: unknown; maxTokens?: unknown }
  if (typeof question.prompt !== 'string' || !question.prompt.trim()) throw new Error('ai.ask needs { prompt }')
  const prompt = question.prompt.trim()
  if (prompt.length > MAX_PLUGIN_PROMPT) throw new Error(`The prompt is longer than ${MAX_PLUGIN_PROMPT} characters`)
  const system = typeof question.system === 'string' ? question.system.trim() : ''
  if (system.length > MAX_PLUGIN_SYSTEM) throw new Error(`The system prompt is longer than ${MAX_PLUGIN_SYSTEM} characters`)
  const maxTokens = Number(question.maxTokens)
  return {
    prompt,
    ...(system ? { system } : {}),
    ...(Number.isFinite(maxTokens) && maxTokens > 0 ? { maxTokens: Math.min(Math.floor(maxTokens), MAX_PLUGIN_TOKENS) } : {}),
  }
}

/** Why a plugin's question was not answered, in words a plugin may show as they are. The kind comes
 *  first, so a plugin can tell them apart without reading a sentence. `secret` is taken out of what
 *  the service said, in case it echoed the key back. */
export function pluginAiError(error: AiError, secret = ''): Error {
  const said = (text: string) => new Error(`${error.kind}: ${secret && secret.length > 3 ? text.split(secret).join('[key]') : text}`)
  switch (error.kind) {
    case 'unset': return said('no AI model is set up; the viewer adds one under Settings, in Playback')
    case 'auth': return said('the AI service did not accept the key')
    case 'quota': return said("the AI account's quota is used up")
    case 'rate': return said(error.retryAfterMs
      ? `the AI service asked to slow down; ask again in ${Math.ceil(error.retryAfterMs / 1000)} seconds`
      : 'the AI service asked to slow down, or this plugin has used up its questions for this minute')
    case 'endpoint': return said('no AI service answers at the address set up, or it does not know the model')
    case 'network': return said(error.detail === 'timeout' ? 'the AI service took too long to answer' : 'the AI service could not be reached')
    case 'aborted': return said('the question was cancelled')
    default: return said(error.detail ? `the AI service refused the request: ${error.detail}`
      : error.status ? `the AI service answered with HTTP ${error.status}` : 'the AI service sent something izumi could not read')
  }
}
