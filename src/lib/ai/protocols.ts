import { invokeNativeHttp } from '$lib/net/http'
import { AiError, abortedError, serviceError, transportError, type Reply } from './errors'

// How a model is asked a question. There are three ways, and the first covers most of the field:
// OpenAI's chat completions, which OpenAI itself, xAI, Groq, DeepSeek, Mistral, OpenRouter, every
// local server and some three hundred more accept. Anthropic and Google each have a small one of
// their own; the OpenAI-style layers they also offer are, by their own documentation, not for
// production and in beta.
//
// Everything goes through the shared Rust HTTP client, so a server on this device or network is
// reached without the webview's cross-origin rules. That client drops any request that runs past
// its limit, so nothing here streams: one question, one answer.

export type ChatProtocol = 'openai' | 'anthropic' | 'gemini'

/** A service with models to ask. */
export interface ModelEndpoint {
  protocol: ChatProtocol
  /** The service's root, with or without its version path (`/v1`, `/v1beta`). */
  baseUrl: string
  /** Sent the way the service expects. A server on this device or network usually needs none. */
  apiKey: string
}

export interface ModelService extends ModelEndpoint {
  model: string
}

export interface Question {
  /** What the model is told about its task, before the question. */
  system?: string
  prompt: string
  /** The most the answer may run to, in the service's own tokens. Anthropic insists on one. */
  maxTokens?: number
  signal?: AbortSignal
}

/** A model a service lists. */
export interface ModelListing {
  id: string
  name?: string
}

/** The shared Rust client drops any request that runs longer, whatever a caller asks for. */
export const REQUEST_TIMEOUT_MS = 30_000
/** What Anthropic is told when the caller does not say. */
const DEFAULT_MAX_TOKENS = 4096
const ANTHROPIC_VERSION = '2023-06-01'

/** The version path each format hangs its own routes off. OpenAI's is part of the address. */
const VERSION: Record<ChatProtocol, string> = { openai: '', anthropic: '/v1', gemini: '/v1beta' }

/** The service's root, without a trailing slash, its version path, or the full route a viewer may
 *  have pasted. `https://host/v1/` and `https://host/v1/chat/completions` are both `https://host`. */
export function serviceRoot(baseUrl: string, protocol: ChatProtocol): string {
  let root = baseUrl.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '')
  const version = VERSION[protocol]
  if (version && root.toLowerCase().endsWith(version)) root = root.slice(0, -version.length)
  return root.replace(/\/+$/, '')
}

/** The service's root as a URL, when izumi can open it. */
function rootUrl(endpoint: ModelEndpoint): URL {
  const root = serviceRoot(endpoint.baseUrl, endpoint.protocol) + VERSION[endpoint.protocol]
  try {
    const url = new URL(root)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('not http')
    return url
  } catch {
    throw new AiError('endpoint', `Not an address izumi can open: ${endpoint.baseUrl}`)
  }
}

function urlFor(endpoint: ModelEndpoint, route: string): string {
  const root = rootUrl(endpoint).toString().replace(/\/+$/, '')
  return `${root}/${route.replace(/^\//, '')}`
}

/** The key goes where each service reads it. */
function headersFor(endpoint: ModelEndpoint, json: boolean): Record<string, string> {
  const key = endpoint.apiKey.trim()
  const headers: Record<string, string> = json ? { 'Content-Type': 'application/json' } : {}
  if (endpoint.protocol === 'anthropic') headers['anthropic-version'] = ANTHROPIC_VERSION
  if (!key) return headers
  if (endpoint.protocol === 'anthropic') headers['x-api-key'] = key
  else if (endpoint.protocol === 'gemini') headers['x-goog-api-key'] = key
  else headers.Authorization = `Bearer ${key}`
  return headers
}

async function send(method: 'GET' | 'POST', url: string, headers: Record<string, string>, body: string | undefined, signal?: AbortSignal): Promise<Reply> {
  if (signal?.aborted) throw abortedError()
  try {
    const options = { timeoutMs: REQUEST_TIMEOUT_MS, signal, background: true }
    // Bulk traffic: it rides the client's background lane and never delays what the viewer is waiting on.
    return method === 'POST'
      ? await invokeNativeHttp<Reply>('http_post', { url, headers, body }, options)
      : await invokeNativeHttp<Reply>('http_get', { url, headers }, options)
  } catch (error) {
    throw transportError(error, signal)
  }
}

function parse(reply: Reply, what: string): unknown {
  try { return JSON.parse(reply.body) } catch {
    throw new AiError('response', `${what} was not JSON`)
  }
}

function partsOf(list: unknown): string {
  if (typeof list === 'string') return list
  if (!Array.isArray(list)) return ''
  return list.map((part) => (typeof part === 'string' ? part : String((part as { text?: unknown } | null)?.text ?? ''))).join('')
}

/** Asks `service.model` one question and answers with its text. Nothing in the answer is checked:
 *  a caller that asked for a list reads the list itself. Throws AiError. */
export async function complete(service: ModelService, question: Question): Promise<string> {
  const system = question.system?.trim()
  const body = JSON.stringify(
    service.protocol === 'anthropic'
      ? {
        model: service.model,
        max_tokens: question.maxTokens ?? DEFAULT_MAX_TOKENS,
        ...(system ? { system } : {}),
        messages: [{ role: 'user', content: question.prompt }],
      }
      : service.protocol === 'gemini'
        ? {
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents: [{ role: 'user', parts: [{ text: question.prompt }] }],
          ...(question.maxTokens ? { generationConfig: { maxOutputTokens: question.maxTokens } } : {}),
        }
        : {
          // A server with one model loaded takes the one it has.
          ...(service.model.trim() ? { model: service.model.trim() } : {}),
          ...(question.maxTokens ? { max_tokens: question.maxTokens } : {}),
          messages: [
            ...(system ? [{ role: 'system', content: system }] : []),
            { role: 'user', content: question.prompt },
          ],
          stream: false,
        },
  )
  // Google names a model `models/<id>` in its routes; a viewer may have copied the whole of it.
  const geminiModel = service.model.trim().replace(/^models\//, '')
  const reply = await send('POST', service.protocol === 'gemini'
    ? urlFor(service, `models/${encodeURIComponent(geminiModel)}:generateContent`)
    : urlFor(service, service.protocol === 'anthropic' ? 'messages' : 'chat/completions'), headersFor(service, true), body, question.signal)
  if (reply.status < 200 || reply.status >= 300) throw serviceError(reply)
  const json = parse(reply, 'The answer') as {
    choices?: Array<{ message?: { content?: unknown } }>
    content?: Array<{ type?: string; text?: string }>
    candidates?: Array<{ content?: { parts?: unknown } }>
  }
  if (service.protocol === 'anthropic') return (json.content ?? []).map((part) => part.text ?? '').join('')
  if (service.protocol === 'gemini') return partsOf(json.candidates?.[0]?.content?.parts)
  return partsOf(json.choices?.[0]?.message?.content)
}

/** The models a service lists for this key. They are not sorted or filtered: a service lists
 *  embeddings and speech next to its chat models, and which is which is the catalogue's to say.
 *  Throws AiError; a service with no model list is an `endpoint` failure. */
export async function listModels(endpoint: ModelEndpoint, signal?: AbortSignal): Promise<ModelListing[]> {
  const route = endpoint.protocol === 'gemini' ? 'models?pageSize=1000' : endpoint.protocol === 'anthropic' ? 'models?limit=1000' : 'models'
  const reply = await send('GET', urlFor(endpoint, route), headersFor(endpoint, false), undefined, signal)
  if (reply.status < 200 || reply.status >= 300) throw serviceError(reply)
  const json = parse(reply, 'The model list') as {
    data?: unknown
    models?: Array<{ name?: unknown; displayName?: unknown; supportedGenerationMethods?: unknown }>
  }
  if (endpoint.protocol === 'gemini') {
    return (json.models ?? [])
      .filter((model) => Array.isArray(model.supportedGenerationMethods) && model.supportedGenerationMethods.includes('generateContent'))
      .map((model) => ({ id: String(model.name ?? '').replace(/^models\//, ''), ...(model.displayName ? { name: String(model.displayName) } : {}) }))
  }
  // OpenAI's lists objects with an id, Anthropic's the same; a few servers list plain strings.
  return (Array.isArray(json.data) ? json.data : []).flatMap((item) => {
    const raw = typeof item === 'object' && item !== null ? (item as { id?: unknown }).id : item
    if (raw == null || raw === '') return []
    const name = typeof item === 'object' && item !== null ? (item as { name?: unknown }).name : undefined
    return [{ id: String(raw), ...(name ? { name: String(name) } : {}) }]
  })
}
