import { phttp } from '$lib/net/http'
import { isLocalHost } from '$lib/plugins/network'
import { createStore, get, set, type UseStore } from 'idb-keyval'
import type { ChatProtocol, ModelListing } from './protocols'

// The list of providers and models, from models.dev: an open registry that the makers of opencode
// keep and that changes many times a day. It is data, not code, so a provider that appears there is
// offered here without a release. What izumi keeps to itself is the three ways of asking a model
// (protocols.ts) and the addresses of the few first-party providers the registry leaves to an SDK.

export const CATALOGUE_URL = 'https://models.dev/api.json'

/** A model as the registry describes it, cut down to what a picker shows. */
export interface CatalogueModel {
  id: string
  name?: string
  /** `alpha`, `beta` or `deprecated`, when the registry says so. */
  status?: string
  released?: string
  /** How much it reads at once, in tokens. */
  context?: number
}

export interface CatalogueProvider {
  /** The registry's id for it, or izumi's own for a server on this device. */
  id: string
  name: string
  protocol: ChatProtocol
  /** With or without its version path, as the registry gives it. */
  baseUrl: string
  /** Whether a key is asked for. A server on this device or network needs none. */
  needsKey: boolean
  /** Where the provider explains its keys, when the registry knows. */
  doc?: string
  models: CatalogueModel[]
}

/** The providers the registry leaves to an SDK package, at the addresses their own documentation
 *  gives. They are also the list izumi falls back on when models.dev cannot be reached. */
const FIRST_PARTY: Readonly<Record<string, { name: string; protocol: ChatProtocol; baseUrl: string }>> = {
  openai: { name: 'OpenAI', protocol: 'openai', baseUrl: 'https://api.openai.com/v1' },
  anthropic: { name: 'Anthropic', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com' },
  google: { name: 'Google Gemini', protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com' },
  xai: { name: 'xAI', protocol: 'openai', baseUrl: 'https://api.x.ai/v1' },
  groq: { name: 'Groq', protocol: 'openai', baseUrl: 'https://api.groq.com/openai/v1' },
  mistral: { name: 'Mistral AI', protocol: 'openai', baseUrl: 'https://api.mistral.ai/v1' },
}

/** Servers on this device. The registry has LM Studio and not Ollama; a viewer who cannot reach the
 *  registry should still find both. Their models are read from the server itself. */
const LOCAL: Readonly<Record<string, { name: string; baseUrl: string }>> = {
  ollama: { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  lmstudio: { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
}

interface RegistryModel {
  id?: unknown
  name?: unknown
  status?: unknown
  release_date?: unknown
  modalities?: { output?: unknown }
  limit?: { context?: unknown }
}

interface RegistryProvider {
  name?: unknown
  /** The SDK package the registry says speaks to the provider. */
  npm?: unknown
  /** An OpenAI-style address, when the provider has one. */
  api?: unknown
  /** The names of the environment variables that hold its key. */
  env?: unknown
  doc?: unknown
  models?: Record<string, RegistryModel>
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const packageOf = (npm: unknown) => (typeof npm === 'string' ? npm.replace(/^@ai-sdk\//, '') : '')

/** The first-party provider a registry entry is, when it is one: its id and its package agree. */
function firstPartyOf(id: string, npm: unknown) {
  const key = packageOf(npm)
  return key === id ? FIRST_PARTY[id] : undefined
}

/** The format a provider speaks. The registry names the SDK package that fits it, and a provider
 *  with an OpenAI-style address speaks that. Null for the ones izumi cannot ask: the clouds and the
 *  gateways that sign requests their own way. */
function protocolOf(npm: unknown, api: unknown, firstParty: { protocol: ChatProtocol } | undefined): ChatProtocol | null {
  if (npm === '@ai-sdk/anthropic') return 'anthropic'
  if (npm === '@ai-sdk/google') return 'gemini'
  // Anthropic's and Google's packages are their own: no other provider is given them.
  if (text(api)) return 'openai'
  return firstParty?.protocol ?? null
}

const isHttp = (address: string) => {
  try { const url = new URL(address); return url.protocol === 'http:' || url.protocol === 'https:' } catch { return false }
}

/** A model that answers in text and has not been retired. One the registry says nothing about the
 *  output of is kept: it is for the service to refuse it. */
function chatModel(entry: RegistryModel | undefined): CatalogueModel | null {
  const model: RegistryModel = entry ?? {}
  const id = text(model.id)
  const output = Array.isArray(model.modalities?.output) ? model.modalities.output : []
  if (!id || model?.status === 'deprecated' || (output.length && !output.includes('text'))) return null
  const context = Number(model.limit?.context)
  return {
    id,
    ...(text(model.name) ? { name: text(model.name) } : {}),
    ...(text(model.status) ? { status: text(model.status) } : {}),
    ...(text(model.release_date) ? { released: text(model.release_date) } : {}),
    ...(Number.isFinite(context) && context > 0 ? { context } : {}),
  }
}

const newestFirst = (a: CatalogueModel, b: CatalogueModel) => (b.released ?? '').localeCompare(a.released ?? '') || a.id.localeCompare(b.id)

/** Where the list puts a provider: the well-known ones first, in the order above, then the rest by name. */
const rank = (provider: CatalogueProvider) => {
  const known = Object.keys(FIRST_PARTY).indexOf(provider.id)
  if (known >= 0) return known
  const local = Object.keys(LOCAL).indexOf(provider.id)
  return local >= 0 ? Object.keys(FIRST_PARTY).length + local : 100
}

/** Reads models.dev's file into the providers izumi can ask, in the order a picker shows them. The
 *  first-party providers and the servers on this device are always there, whatever the file says:
 *  the file adds their models. */
export function parseCatalogue(json: unknown): CatalogueProvider[] {
  const providers: CatalogueProvider[] = []
  const ids = new Set<string>()
  const add = (provider: CatalogueProvider) => {
    if (ids.has(provider.id)) return
    ids.add(provider.id)
    providers.push(provider)
  }
  for (const [id, entry] of Object.entries((json ?? {}) as Record<string, RegistryProvider | null>)) {
    if (!entry || typeof entry !== 'object') continue
    const firstParty = firstPartyOf(id, entry.npm)
    const protocol = protocolOf(entry.npm, entry.api, firstParty)
    const baseUrl = text(entry.api) || firstParty?.baseUrl || ''
    if (!protocol || !isHttp(baseUrl)) continue
    const models = Object.values(entry.models ?? {}).map(chatModel).filter((model): model is CatalogueModel => !!model).sort(newestFirst)
    add({
      id,
      name: text(entry.name) || firstParty?.name || id,
      protocol,
      baseUrl,
      needsKey: Array.isArray(entry.env) && entry.env.length > 0 && !isLocalHost(new URL(baseUrl).hostname),
      ...(text(entry.doc) ? { doc: text(entry.doc) } : {}),
      models,
    })
  }
  for (const [id, first] of Object.entries(FIRST_PARTY)) {
    add({ id, name: first.name, protocol: first.protocol, baseUrl: first.baseUrl, needsKey: true, models: [] })
  }
  for (const [id, local] of Object.entries(LOCAL)) {
    add({ id, name: local.name, protocol: 'openai', baseUrl: local.baseUrl, needsKey: false, models: [] })
  }
  return providers.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** What the registry serves when it cannot be reached: the well-known providers and the servers on
 *  this device, with no models of their own. Their models are read from the services themselves. */
export const builtinCatalogue = (): CatalogueProvider[] => parseCatalogue({})

/** Model ids that name something other than a chat model, for a service that lists its embeddings and
 *  speech next to them. Used only where the registry says nothing about the model. */
const NOT_CHAT = /embed|whisper|dall-e|(^|[-_])tts([-_]|$)|audio|speech|image|rerank|moderation|realtime|transcri|^babbage|^davinci/i

export const isChatModel = (id: string, known?: CatalogueModel) => (known ? true : !NOT_CHAT.test(id))

/** A service's own list of its models, next to what the registry knows of them. Those the service
 *  lists come first, in its order; the rest are the registry's, and a viewer may still pick one. */
export function mergeModels(listed: readonly ModelListing[], known: readonly CatalogueModel[]): Array<CatalogueModel & { listed: boolean }> {
  const byId = new Map(known.map((model) => [model.id, model]))
  const seen = new Set<string>()
  const models: Array<CatalogueModel & { listed: boolean }> = []
  for (const model of listed) {
    const metadata = byId.get(model.id)
    // The registry has already said which of its models answer in text; a model it does not know is judged by its id.
    if (!model.id || seen.has(model.id) || !isChatModel(model.id, metadata)) continue
    seen.add(model.id)
    models.push({ ...metadata, id: model.id, ...(model.name && !metadata?.name ? { name: model.name } : {}), listed: true })
  }
  for (const model of known) {
    if (seen.has(model.id)) continue
    seen.add(model.id)
    models.push({ ...model, listed: false })
  }
  return models
}

// --- Keeping the list on the device -------------------------------------------------------------

const DATABASE = 'izumi-ai-catalogue'
let store: UseStore | undefined
const entries = () => (store ??= createStore(DATABASE, 'providers'))
const SAVED = 'catalogue'
/** How long the list on the device is used as it is, once the provider list is opened. */
export const CATALOGUE_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** The file was 6.7 MB in December 2026. Twice that is the most that will be read. */
const MAX_BYTES = 14 * 1024 * 1024

export interface Catalogue {
  providers: CatalogueProvider[]
  /** When the list was last read from models.dev; 0 for the built-in one. */
  at: number
  from: 'registry' | 'saved' | 'builtin'
}

const read = async (): Promise<Catalogue | undefined> => {
  // IndexedDB can be refused or full: the list is then read again, not missed.
  try { return await get<Catalogue>(SAVED, entries()) } catch { return undefined }
}

/** What the device already has, whatever its age: the copy kept from models.dev, or the built-in
 *  list when there is none. Nothing is asked of the network. This is what Settings shows on arrival. */
export async function savedCatalogue(): Promise<Catalogue> {
  // IndexedDB can be refused or full: the list is then read again when a list is opened, not missed.
  const saved = await read()
  return saved ? { ...saved, from: 'registry' } : { providers: builtinCatalogue(), at: 0, from: 'builtin' }
}

/** The providers and models to offer, for a viewer who has opened the provider list or asked for an
 *  update. Nothing here runs on its own. A copy less than a day old is used as it is; otherwise
 *  models.dev is read now and the copy is kept. When it cannot be reached, the saved copy is used,
 *  and failing that the built-in list. */
export async function loadCatalogue(options: { force?: boolean; signal?: AbortSignal } = {}): Promise<Catalogue> {
  const saved = await read()
  if (!options.force && saved && Date.now() - saved.at < CATALOGUE_MAX_AGE_MS) return { ...saved, from: 'registry' }
  try {
    const response = await phttp(CATALOGUE_URL, { headers: { Accept: 'application/json' }, timeoutMs: 30_000, background: true, maxBytes: MAX_BYTES, signal: options.signal })
    if (!response.ok) throw new Error(`models.dev answered ${response.status}`)
    const fresh: Catalogue = { providers: parseCatalogue(JSON.parse(await response.text())), at: Date.now(), from: 'registry' }
    void set(SAVED, fresh, entries()).catch(() => {})
    return fresh
  } catch (error) {
    if (options.signal?.aborted) throw error
    if (saved) return { ...saved, from: 'saved' }
    return { providers: builtinCatalogue(), at: 0, from: 'builtin' }
  }
}
