import { phttp } from '$lib/net/http'
import { isLocalHost } from '$lib/plugins/network'
import { createStore, get, set, type UseStore } from 'idb-keyval'
import type { ChatProtocol, ModelListing } from './protocols'

// The list of providers and models, from two public catalogues that change often. models.dev, the
// registry the makers of opencode keep, is the base: a provider that appears there is offered here
// without a release. catwalk, the catalogue behind Crush, is joined to it for what the registry
// lacks: a provider the registry leaves to an SDK package without saying where it is, a model it
// has not listed yet, a provider it has never heard of. Both are data, not code. What izumi keeps
// to itself is the three ways of asking a model (protocols.ts) and the addresses of the few
// first-party providers both leave to an SDK.

export const CATALOGUE_URL = 'https://models.dev/api.json'
export const CATWALK_URL = 'https://catwalk.charm.sh/v3/providers'

/** A model as a catalogue describes it, cut down to what a picker shows. */
export interface CatalogueModel {
  id: string
  name?: string
  /** `alpha`, `beta` or `deprecated`, when models.dev says so. */
  status?: string
  released?: string
  /** How much it reads at once, in tokens. */
  context?: number
}

export interface CatalogueProvider {
  /** The catalogue's id for it, or izumi's own for a server on this device. */
  id: string
  name: string
  protocol: ChatProtocol
  /** With or without its version path, as the catalogue gives it. */
  baseUrl: string
  /** Whether a key is asked for. A server on this device or network needs none. */
  needsKey: boolean
  /** Where the provider explains its keys, when models.dev knows. */
  doc?: string
  models: CatalogueModel[]
}

/** A provider as models.dev alone describes it, before catwalk is joined to it. The registry leaves
 *  a few providers to an SDK package of their own and says nothing of where they are: one of those
 *  waits here with no format and no address, for catwalk to place it. */
interface ListedProvider extends Omit<CatalogueProvider, 'protocol'> {
  protocol: ChatProtocol | null
  /** Models the registry has and izumi will not offer: retired, or not answering in text. catwalk
   *  keeps retired models, so these stay out however it lists them. */
  withheld?: string[]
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
 *  catalogues should still find both. Their models are read from the server itself. */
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

/** What catwalk says of a provider. Its address is a variable's name for the providers each viewer
 *  places, and nothing at all for the clouds that sign requests their own way. */
interface CatwalkProvider {
  id?: unknown
  name?: unknown
  /** Which request format it speaks. */
  type?: unknown
  api_endpoint?: unknown
  /** The variable that holds its key, or nothing for one that needs none. */
  api_key?: unknown
  models?: Array<{ id?: unknown; name?: unknown; type?: unknown; context_window?: unknown }>
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
const packageOf = (npm: unknown) => (typeof npm === 'string' ? npm.replace(/^@ai-sdk\//, '') : '')

/** The first-party provider a registry entry is, when it is one: its id and its package agree. */
function firstPartyOf(id: string, npm: unknown) {
  const key = packageOf(npm)
  return key === id ? FIRST_PARTY[id] : undefined
}

/** The format a provider speaks. The registry names the SDK package that fits it, and a provider
 *  with an OpenAI-style address speaks that. Null for the ones izumi cannot place: the clouds and the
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

/** Whether a key is asked for. The catalogues name the variables that hold one; a server on this
 *  device or network needs none, whatever they say. */
const wantsKey = (variables: unknown, apiKey: unknown, baseUrl: string) =>
  ((Array.isArray(variables) && variables.length > 0) || text(apiKey) !== '') && !(isHttp(baseUrl) && isLocalHost(new URL(baseUrl).hostname))

/** A model that answers in text and has not been retired. One models.dev says nothing about the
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

/** Reads models.dev's file into the providers it describes, in no order yet. The first-party
 *  providers and the servers on this device are always there, whatever the file says: the file adds
 *  their models. */
function parseRegistry(json: unknown): ListedProvider[] {
  const providers: ListedProvider[] = []
  const ids = new Set<string>()
  const add = (provider: ListedProvider) => {
    if (ids.has(provider.id)) return
    ids.add(provider.id)
    providers.push(provider)
  }
  for (const [id, entry] of Object.entries((json ?? {}) as Record<string, RegistryProvider | null>)) {
    if (!entry || typeof entry !== 'object') continue
    const firstParty = firstPartyOf(id, entry.npm)
    const protocol = protocolOf(entry.npm, entry.api, firstParty)
    const baseUrl = text(entry.api) || firstParty?.baseUrl || ''
    // An address izumi cannot open is the one thing the registry can say that rules a provider out.
    if (baseUrl && !isHttp(baseUrl)) continue
    const all = Object.values(entry.models ?? {})
    const models = all.map(chatModel).filter((model): model is CatalogueModel => !!model).sort(newestFirst)
    const withheld = all.flatMap((model) => (text(model?.id) && !chatModel(model) ? [text(model.id)] : []))
    add({
      id,
      name: text(entry.name) || firstParty?.name || id,
      protocol,
      baseUrl,
      needsKey: wantsKey(entry.env, '', baseUrl),
      ...(text(entry.doc) ? { doc: text(entry.doc) } : {}),
      models,
      ...(withheld.length ? { withheld } : {}),
    })
  }
  for (const [id, first] of Object.entries(FIRST_PARTY)) {
    add({ id, name: first.name, protocol: first.protocol, baseUrl: first.baseUrl, needsKey: true, models: [] })
  }
  for (const [id, local] of Object.entries(LOCAL)) {
    add({ id, name: local.name, protocol: 'openai', baseUrl: local.baseUrl, needsKey: false, models: [] })
  }
  return providers
}

/** How catwalk says which request format a provider speaks. izumi asks the first two. The third,
 *  OpenAI's Responses, it cannot. */
const CATWALK_PROTOCOL: Readonly<Record<string, ChatProtocol>> = { completions: 'openai', messages: 'anthropic' }

/** Reads catwalk's file into the providers it describes, in its own order. A provider izumi cannot
 *  ask is left out, and so is a model of one that answers only in another format than its provider.
 *  A provider behind a variable has no address here: it can still add its models to one the registry
 *  places. */
function parseCatwalk(json: unknown): CatalogueProvider[] {
  const providers: CatalogueProvider[] = []
  if (!Array.isArray(json)) return providers
  for (const entry of json as CatwalkProvider[]) {
    if (!entry || typeof entry !== 'object') continue
    const id = text(entry.id)
    const protocol = CATWALK_PROTOCOL[text(entry.type)]
    const address = text(entry.api_endpoint)
    // Behind a variable: it has no address of its own here.
    const baseUrl = isHttp(address) ? address : ''
    if (!id || !protocol || providers.some((provider) => provider.id === id)) continue
    const models = (Array.isArray(entry.models) ? entry.models : []).flatMap((model) => {
      if (text(model?.type) && CATWALK_PROTOCOL[text(model.type)] !== protocol) return []
      const chat = chatModel({ id: model?.id, name: model?.name, limit: { context: model?.context_window } })
      return chat ? [chat] : []
    })
    providers.push({ id, name: text(entry.name) || id, protocol, baseUrl, needsKey: wantsKey([], entry.api_key, baseUrl), models: models.sort(newestFirst) })
  }
  return providers
}

/** Where the list puts a provider: the well-known ones first, in the order above, then the rest by name. */
const rank = (provider: CatalogueProvider) => {
  const known = Object.keys(FIRST_PARTY).indexOf(provider.id)
  if (known >= 0) return known
  const local = Object.keys(LOCAL).indexOf(provider.id)
  return local >= 0 ? Object.keys(FIRST_PARTY).length + local : 100
}

/** An address as two catalogues may each write it. */
const sameAddress = (address: string) => address.trim().replace(/\/+$/, '').toLowerCase()

/** models.dev's list with catwalk's joined to it, in the order a picker shows them. The registry has
 *  the first say: a provider both describe keeps the registry's address and format, and a model the
 *  registry has retired stays out however catwalk lists it. catwalk places a provider the registry
 *  leaves without an address, adds a model the registry has yet to list, and brings providers of its
 *  own. */
function joinCatalogues(registry: ListedProvider[], catwalk: CatalogueProvider[]): CatalogueProvider[] {
  const own = registry.map((provider) => ({ ...provider, models: [...provider.models] }))
  const byId = new Map(own.map((provider) => [provider.id, provider]))
  const byAddress = new Map(own.filter((provider) => provider.baseUrl).map((provider) => [sameAddress(provider.baseUrl), provider]))
  const added: CatalogueProvider[] = []
  for (const addition of catwalk) {
    const provider = byId.get(addition.id) ?? (addition.baseUrl ? byAddress.get(sameAddress(addition.baseUrl)) : undefined)
    // Nothing in the registry is this, so it stands on its own.
    if (!provider) {
      if (addition.baseUrl) added.push(addition)
      continue
    }
    const offered = new Set(provider.models.map((model) => model.id))
    let addedOne = false
    for (const model of addition.models) {
      if (offered.has(model.id) || provider.withheld?.includes(model.id)) continue
      offered.add(model.id)
      provider.models.push(model)
      addedOne = true
    }
    // The registry's are newest first; those catwalk adds have no date and follow by name.
    if (addedOne) provider.models.sort(newestFirst)
    // The registry knows this provider and not where it is.
    if (!provider.protocol && !provider.baseUrl && addition.baseUrl) provider.protocol = addition.protocol
    if (addition.baseUrl) provider.baseUrl ||= addition.baseUrl
    provider.needsKey ||= addition.needsKey
  }
  // Left out: a provider the registry leaves to an SDK that catwalk does not place either.
  const placed = own.flatMap(({ withheld: _withheld, ...provider }): CatalogueProvider[] =>
    provider.protocol && isHttp(provider.baseUrl) ? [{ ...provider, protocol: provider.protocol }] : [])
  return [...placed, ...added].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** What the two catalogues say, joined, into the providers izumi can ask. Either alone makes a list:
 *  with no catwalk it is models.dev's, with no models.dev the well-known providers and whatever
 *  catwalk adds to them. */
export function parseCatalogue(json: unknown, catwalk?: unknown): CatalogueProvider[] {
  return joinCatalogues(parseRegistry(json), parseCatwalk(catwalk))
}

/** What is offered when models.dev cannot be reached: the well-known providers and the servers on
 *  this device, with no models of their own. Their models are read from the services themselves. */
export const builtinCatalogue = (): CatalogueProvider[] => parseCatalogue({})

/** Model ids that name something other than a chat model, for a service that lists its embeddings and
 *  speech next to them. Used only where the catalogues say nothing about the model. */
const NOT_CHAT = /embed|whisper|dall-e|(^|[-_])tts([-_]|$)|audio|speech|image|rerank|moderation|realtime|transcri|^babbage|^davinci/i

export const isChatModel = (id: string, known?: CatalogueModel) => (known ? true : !NOT_CHAT.test(id))

/** A service's own list of its models, next to what the catalogues know of them. Those the service
 *  lists come first, in its order; the rest are the catalogues', and a viewer may still pick one. */
export function mergeModels(listed: readonly ModelListing[], known: readonly CatalogueModel[]): Array<CatalogueModel & { listed: boolean }> {
  const byId = new Map(known.map((model) => [model.id, model]))
  const seen = new Set<string>()
  const models: Array<CatalogueModel & { listed: boolean }> = []
  for (const model of listed) {
    const metadata = byId.get(model.id)
    // The catalogues have already said which of their models answer in text; a model they do not know is judged by its id.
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
/** How long a copy on the device is used as it is, once the provider list is opened. */
export const CATALOGUE_MAX_AGE_MS = 24 * 60 * 60 * 1000
/** models.dev's file was 6.8 MB in December 2026 and catwalk's 1.1 MB. Twice the one and three times
 *  the other are the most that will be read. */
const MAX_REGISTRY_BYTES = 14 * 1024 * 1024
const MAX_CATWALK_BYTES = 3 * 1024 * 1024

export interface Catalogue {
  providers: CatalogueProvider[]
  /** When the list was last read from models.dev; 0 for the built-in one. */
  at: number
  from: 'registry' | 'saved' | 'builtin'
}

/** What the device keeps of one catalogue. */
interface Part<T> { at: number; providers: T[] }
/** A copy of each catalogue, each kept by its own age. */
interface Kept { registry?: Part<ListedProvider>; catwalk?: Part<CatalogueProvider> }

const read = async (): Promise<Kept | undefined> => {
  // IndexedDB can be refused or full: the list is then read again when a list is opened, not missed.
  try {
    const saved = await get<Partial<Catalogue & Kept>>(SAVED, entries())
    // A copy kept before catwalk was read holds models.dev's list on its own.
    if (Array.isArray(saved?.providers)) return { registry: { at: saved.at ?? 0, providers: saved.providers as ListedProvider[] } }
    return saved as Kept | undefined
  } catch { return undefined }
}

/** The providers to offer, once the device's copies are in hand. */
const joined = (registry: ListedProvider[], catwalk: CatalogueProvider[]) => joinCatalogues(registry, catwalk)

/** What the device already has, whatever its age: the copy kept from models.dev with catwalk's
 *  joined to it, or the built-in list when there is none. Nothing is asked of the network. This is
 *  what Settings shows on arrival. */
export async function savedCatalogue(): Promise<Catalogue> {
  const kept = await read()
  return {
    providers: joined(kept?.registry?.providers ?? parseRegistry({}), kept?.catwalk?.providers ?? []),
    at: kept?.registry?.at ?? 0,
    from: kept?.registry ? 'registry' : 'builtin',
  }
}

/** Reads one catalogue now, when the device has no copy of it or its copy is over a day old, and
 *  otherwise hands back that copy. `stale` says the catalogue could not be reached and the copy is
 *  used for another day. Undefined when it could not be reached and there is no copy. */
async function readPart<T>(
  url: string, maxBytes: number, name: string, parse: (json: unknown) => T[], kept: Part<T> | undefined, options: { force?: boolean; signal?: AbortSignal },
): Promise<{ part: Part<T>; stale: boolean } | undefined> {
  if (!options.force && kept && Date.now() - kept.at < CATALOGUE_MAX_AGE_MS) return { part: kept, stale: false }
  try {
    const response = await phttp(url, { headers: { Accept: 'application/json' }, timeoutMs: 30_000, background: true, maxBytes, signal: options.signal })
    if (!response.ok) throw new Error(`${name} answered ${response.status}`)
    return { part: { providers: parse(JSON.parse(await response.text())), at: Date.now() }, stale: false }
  } catch (error) {
    if (options.signal?.aborted) throw error
    return kept ? { part: kept, stale: true } : undefined
  }
}

/** The providers and models to offer, for a viewer who has opened the provider list or asked for an
 *  update. Nothing here runs on its own. Both catalogues are read, each when its copy on the device
 *  is over a day old or there is none, and each copy is kept. When one cannot be reached its saved
 *  copy is used; when models.dev has none, the built-in list stands in and catwalk still adds to it. */
export async function loadCatalogue(options: { force?: boolean; signal?: AbortSignal } = {}): Promise<Catalogue> {
  const kept = await read()
  const [registry, catwalk] = await Promise.all([
    readPart(CATALOGUE_URL, MAX_REGISTRY_BYTES, 'models.dev', parseRegistry, kept?.registry, options),
    readPart(CATWALK_URL, MAX_CATWALK_BYTES, 'catwalk', parseCatwalk, kept?.catwalk, options),
  ])
  const next: Kept = {
    ...(registry ? { registry: registry.part } : {}),
    ...(catwalk ? { catwalk: catwalk.part } : {}),
  }
  // Nothing was read and nothing was kept, so there is nothing to keep.
  if (next.registry || next.catwalk) void set(SAVED, next, entries()).catch(() => {})
  return {
    providers: joined(registry?.part.providers ?? parseRegistry({}), catwalk?.part.providers ?? []),
    at: registry?.part.at ?? 0,
    from: registry ? (registry.stale ? 'saved' : 'registry') : 'builtin',
  }
}
