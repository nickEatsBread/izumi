import { beforeEach, describe, expect, it, vi } from 'vitest'
import { get } from 'svelte/store'
import { writable } from 'svelte/store'

const mocks = vi.hoisted(() => ({ http: vi.fn(), list: vi.fn(), complete: vi.fn(), saved: new Map<string, unknown>() }))
vi.mock('$lib/net/http', () => ({ phttp: mocks.http }))
vi.mock('idb-keyval', () => {
  const store = Symbol('store')
  return {
    createStore: () => store,
    get: async (key: string) => mocks.saved.get(key),
    set: async (key: string, value: unknown) => { mocks.saved.set(key, structuredClone(value)) },
  }
})
vi.mock('$lib/settings/ui', () => ({
  aiProvider: writable(''), aiProviderName: writable(''), aiProtocol: writable('openai'),
  aiBaseUrl: writable(''), aiModel: writable(''), aiApiKey: writable(''),
}))
vi.mock('./protocols', async () => {
  const actual = await import('./protocols')
  return { ...actual, listModels: mocks.list, complete: mocks.complete }
})

import { askForPlugin, askModel, PLUGIN_ASKS_PER_MINUTE } from './ask'
import { builtinCatalogue, CATALOGUE_MAX_AGE_MS, CATALOGUE_URL, CATWALK_URL, isChatModel, loadCatalogue, mergeModels, parseCatalogue, savedCatalogue, type CatalogueProvider } from './catalogue'
import { AiError } from './errors'
import { addressName, clearModel, currentModel, modelChoices, modelSummary, pickCustomServer, pickProvider } from './model'
import { aiApiKey, aiBaseUrl, aiModel, aiProtocol, aiProvider, aiProviderName } from '$lib/settings/ui'

// A cut-down models.dev file: the shapes that matter, with made-up providers.
const registry = () => ({
  alpha: {
    id: 'alpha', name: 'Alpha', env: ['ALPHA_KEY'], npm: '@ai-sdk/openai-compatible', api: 'https://alpha.example/v1', doc: 'https://alpha.example/keys',
    models: {
      'alpha-3': { id: 'alpha-3', name: 'Alpha 3', release_date: '2026-05-01', modalities: { input: ['text'], output: ['text'] }, limit: { context: 90000 } },
      'alpha-2': { id: 'alpha-2', release_date: '2025-01-01', status: 'deprecated', modalities: { output: ['text'] } },
      'alpha-voice': { id: 'alpha-voice', modalities: { output: ['audio'] } },
      'alpha-vision': { id: 'alpha-vision', modalities: { output: ['text', 'image'] }, status: 'beta' },
    },
  },
  beta: { id: 'beta', name: 'Beta', env: ['BETA_KEY'], npm: '@ai-sdk/anthropic', api: 'https://relay.example/anthropic/v1', models: { 'beta-9': { id: 'beta-9', modalities: { output: ['text'] } } } },
  google: { id: 'google', name: 'Gamma', env: ['GAMMA_KEY'], npm: '@ai-sdk/google', models: { 'gamma-flash': { id: 'gamma-flash', modalities: { output: ['text'] } }, 'gamma-tts': { id: 'gamma-tts', modalities: { output: ['audio'] } } } },
  delta: { id: 'delta', name: 'Delta', env: ['DELTA_KEY'], npm: '@ai-sdk/deepseek', api: 'https://delta.example/v1', models: {} },
  // One the registry leaves to an SDK package of its own, and so says nothing of where it is.
  lonely: { id: 'lonely', name: 'Lonely', env: ['LONELY_KEY'], npm: '@ai-sdk/lonely', doc: 'https://lonely.example/keys', models: { 'lonely-1': { id: 'lonely-1', modalities: { output: ['text'] } } } },
  attic: { id: 'attic', name: 'Attic', env: ['ATTIC_KEY'], npm: '@ai-sdk/amazon-bedrock', models: { 'attic-large': { id: 'attic-large', modalities: { output: ['text'] } } } },
  gateway: { id: 'gateway', name: 'Gateway', env: [], npm: 'ai-gateway-provider', models: {} },
  corner: { id: 'corner', name: 'Corner', env: [], npm: '@ai-sdk/openai-compatible', api: 'http://127.0.0.1:1337/v1', models: { 'corner-1': { id: 'corner-1', modalities: { output: ['text'] } } } },
  broken: { id: 'broken', name: 'Broken', env: ['BROKEN_KEY'], npm: '@ai-sdk/openai-compatible', api: 'not an address', models: {} },
  unnamed: { id: 'unnamed', env: ['UNNAMED_KEY'], npm: '@ai-sdk/openai-compatible', api: 'https://unnamed.example/v1', models: {} },
  xai: { id: 'xai', name: 'Grok maker', env: ['XAI_KEY'], npm: '@ai-sdk/xai', models: { 'grok-n': { id: 'grok-n', modalities: { output: ['text'] } } } },
})

const byId = (id: string): CatalogueProvider => parseCatalogue(registry()).find((provider) => provider.id === id)!

// A cut-down catwalk file: the shapes that matter, with made-up providers.
const catwalk = () => [
  // Places the provider the registry leaves to an SDK, and has a model of it the registry has not.
  { id: 'lonely', name: 'Lonely', type: 'completions', api_endpoint: 'https://lonely.example/v1', api_key: '$LONELY_KEY', models: [{ id: 'lonely-2', name: 'Lonely 2', context_window: 8000 }, { id: 'lonely-1' }] },
  // Alpha's service under another id and the same address: one model more, one the registry has retired.
  { id: 'alpha-relay', name: 'Alpha Relay', type: 'completions', api_endpoint: 'https://alpha.example/v1/', api_key: '$ALPHA_KEY', models: [{ id: 'alpha-4' }, { id: 'alpha-2' }, { id: 'alpha-3' }] },
  // Beta as the registry knows it, in the format the registry gives it, with a model more.
  { id: 'beta', name: 'Beta', type: 'messages', api_endpoint: 'https://relay.example/anthropic/v1', api_key: '$BETA_KEY', models: [{ id: 'beta-10' }] },
  // Behind a variable, so with no address: only its models can be joined, to the provider of the same name.
  { id: 'anthropic', name: 'Anthropic', type: 'messages', api_endpoint: '$ANTHROPIC_API_ENDPOINT', api_key: '$ANTHROPIC_API_KEY', models: [{ id: 'claude-made-up' }] },
  // The same provider as delta at another of its addresses, for a plan of its own.
  { id: 'delta', name: 'Delta', type: 'completions', api_endpoint: 'https://delta.example/plan/v4', api_key: '$DELTA_KEY', models: [{ id: 'delta-1' }, { id: 'delta-r', type: 'responses' }] },
  // A provider of catwalk's own, a server on this device that needs no key.
  { id: 'solo', name: 'Solo', type: 'completions', api_endpoint: 'http://127.0.0.1:1444/v1', api_key: '', models: [{ id: 'solo-1' }] },
  // A format izumi cannot ask.
  { id: 'rapid', name: 'Rapid', type: 'responses', api_endpoint: 'https://rapid.example/v1', api_key: '$RAPID_KEY', models: [{ id: 'rapid-1' }] },
]

const answers = (status: number, body: unknown) => mocks.http.mockResolvedValue({ ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) })
/** Answers each address with its own body; one not named gets a 503. */
const answersEach = (bodies: Record<string, unknown>) => mocks.http.mockImplementation(async (url: string) => {
  const body = bodies[url]
  return { ok: body !== undefined, status: body !== undefined ? 200 : 503, text: async () => JSON.stringify(body ?? 'busy') }
})
const both = () => answersEach({ [CATALOGUE_URL]: { alpha: registry().alpha }, [CATWALK_URL]: catwalk() })

beforeEach(() => {
  mocks.http.mockReset()
  mocks.list.mockReset().mockResolvedValue([])
  mocks.complete.mockReset().mockResolvedValue('ok')
  mocks.saved.clear()
  aiProvider.set('')
  aiProviderName.set('')
  aiProtocol.set('openai')
  aiBaseUrl.set('')
  aiModel.set('')
  aiApiKey.set('')
  vi.restoreAllMocks()
})

describe('reading the model list', () => {
  it('keeps what izumi can ask, in the order a picker shows it', () => {
    const ids = parseCatalogue(registry()).map((provider) => provider.id)
    // The well-known ones first, then the servers on this device, then the rest by name.
    expect(ids.slice(0, 8)).toEqual(['openai', 'anthropic', 'google', 'xai', 'groq', 'mistral', 'ollama', 'lmstudio'])
    expect(ids.slice(8)).toEqual(['alpha', 'beta', 'corner', 'delta', 'unnamed'])
    // Left out: a format izumi cannot speak (it signs requests its own way) and a broken address.
    expect(ids).not.toContain('attic')
    expect(ids).not.toContain('gateway')
    expect(ids).not.toContain('broken')
  })

  it('takes a provider’s format from the registry and its address from wherever it gives one', () => {
    expect(byId('alpha')).toMatchObject({ protocol: 'openai', baseUrl: 'https://alpha.example/v1', needsKey: true, doc: 'https://alpha.example/keys' })
    expect(byId('beta')).toMatchObject({ protocol: 'anthropic', baseUrl: 'https://relay.example/anthropic/v1', needsKey: true })
    expect(byId('google')).toMatchObject({ protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', needsKey: true })
    // A first-party provider with its own package is found at izumi's own address for it.
    expect(byId('xai')).toMatchObject({ name: 'Grok maker', protocol: 'openai', baseUrl: 'https://api.x.ai/v1' })
    // A server on this device needs no key, though the registry names one.
    expect(byId('corner')).toMatchObject({ protocol: 'openai', needsKey: false })
    expect(byId('lmstudio')).toMatchObject({ protocol: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', needsKey: false })
  })

  it('keeps only the models that answer in text and are not retired, newest first', () => {
    expect(byId('alpha').models).toEqual([
      { id: 'alpha-3', name: 'Alpha 3', released: '2026-05-01', context: 90000 },
      { id: 'alpha-vision', status: 'beta' },
    ])
    expect(byId('google').models.map((model) => model.id)).toEqual(['gamma-flash'])
    // A model the registry says nothing about the output of is kept.
    expect(byId('beta').models).toEqual([{ id: 'beta-9' }])
  })

  it('falls back on the well-known providers and the servers on this device, with no models of their own', () => {
    const builtin = builtinCatalogue()
    expect(builtin.map((provider) => provider.id)).toEqual(['openai', 'anthropic', 'google', 'xai', 'groq', 'mistral', 'ollama', 'lmstudio'])
    expect(builtin.every((provider) => provider.models.length === 0)).toBe(true)
    expect(builtin.find((provider) => provider.id === 'anthropic')).toMatchObject({ protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', needsKey: true })
    expect(builtin.find((provider) => provider.id === 'ollama')).toMatchObject({ protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', needsKey: false })
  })

  it('reads anything as a list, even one that is empty or not a list', () => {
    expect(parseCatalogue(null, null)).toHaveLength(8)
    expect(parseCatalogue({ nope: null, other: 'text' }, 'text')).toHaveLength(8)
    expect(parseCatalogue({}, {})).toHaveLength(8)
    // Nothing comes of an entry with no name, or of one behind a variable that the registry does not place.
    expect(parseCatalogue({}, [null, 'text', { id: 'nameless', type: 'completions' }, { id: 'nowhere', type: 'completions', api_endpoint: '$NOWHERE_API_ENDPOINT' }])).toHaveLength(8)
  })

  it('joins catwalk to models.dev, and the registry has the first say', () => {
    const all = parseCatalogue(registry(), catwalk())
    const joined = (id: string) => all.find((provider) => provider.id === id)!
    // A provider the registry leaves to an SDK package is placed where catwalk says it is, under the
    // registry's name and with where it says its keys are made, and with the models of both.
    expect(joined('lonely')).toMatchObject({ name: 'Lonely', protocol: 'openai', baseUrl: 'https://lonely.example/v1', needsKey: true, doc: 'https://lonely.example/keys' })
    expect(joined('lonely').models).toEqual([{ id: 'lonely-1' }, { id: 'lonely-2', name: 'Lonely 2', context: 8000 }])
    // The same service under another id adds to the registry's entry, and makes no second one.
    expect(all.filter((provider) => provider.baseUrl === 'https://alpha.example/v1')).toHaveLength(1)
    expect(joined('alpha').name).toBe('Alpha')
    // A model the registry has retired stays out, though catwalk still lists it. One it has yet to list comes in.
    expect(joined('alpha').models.map((model) => model.id)).toEqual(['alpha-3', 'alpha-4', 'alpha-vision'])
    expect(joined('beta').models.map((model) => model.id)).toEqual(['beta-10', 'beta-9'])
    // The registry's address and format stand where catwalk has another for the same provider.
    expect(joined('delta')).toMatchObject({ protocol: 'openai', baseUrl: 'https://delta.example/v1' })
    expect(joined('delta').models.map((model) => model.id)).toEqual(['delta-1'])
  })

  it('offers a provider only catwalk has as catwalk has it, and the models of one it keeps behind a variable to the provider of that name', () => {
    const all = parseCatalogue(registry(), catwalk())
    // A server on this device needs no key, whatever a catalogue names.
    expect(all.find((provider) => provider.id === 'solo')).toMatchObject({ name: 'Solo', protocol: 'openai', baseUrl: 'http://127.0.0.1:1444/v1', needsKey: false, models: [{ id: 'solo-1' }] })
    expect(all.find((provider) => provider.id === 'anthropic')).toMatchObject({ protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', needsKey: true, models: [{ id: 'claude-made-up' }] })
  })

  it('keeps out a format izumi cannot ask, and a model that answers only in another format than its provider', () => {
    const all = parseCatalogue(registry(), catwalk())
    const ids = all.map((provider) => provider.id)
    expect(ids).not.toContain('rapid')
    expect(ids).not.toContain('alpha-relay')
    expect(all.find((provider) => provider.id === 'delta')?.models.map((model) => model.id)).not.toContain('delta-r')
  })

  it('is the well-known providers with catwalk’s own list when models.dev cannot be reached', () => {
    // Nothing places the provider the registry leaves to an SDK, so it is not there. The rest are
    // catwalk's, under its names and at its addresses, after the well-known ones.
    expect(parseCatalogue({}, catwalk()).map((provider) => provider.id)).toEqual([
      'openai', 'anthropic', 'google', 'xai', 'groq', 'mistral', 'ollama', 'lmstudio', 'alpha-relay', 'beta', 'delta', 'lonely', 'solo',
    ])
  })
})

describe('the models a service lists', () => {
  const known = [{ id: 'alpha-3', name: 'Alpha 3', released: '2026-05-01' }, { id: 'alpha-old', status: 'beta' }]

  it('puts what the service lists first, in its order, with what the registry knows about each', () => {
    expect(mergeModels([{ id: 'alpha-local', name: 'Local tune' }, { id: 'alpha-3' }], known)).toEqual([
      { id: 'alpha-local', name: 'Local tune', listed: true },
      { id: 'alpha-3', name: 'Alpha 3', released: '2026-05-01', listed: true },
      { id: 'alpha-old', status: 'beta', listed: false },
    ])
  })

  it('leaves out what is not a chat model unless the registry vouches for it', () => {
    expect(isChatModel('text-embedding-3-large')).toBe(false)
    expect(isChatModel('whisper-1')).toBe(false)
    expect(isChatModel('gpt-4o-audio-preview')).toBe(false)
    expect(isChatModel('gpt-4o-mini')).toBe(true)
    expect(isChatModel('claude-sonnet-latest')).toBe(true)
    expect(isChatModel('odd-embed', { id: 'odd-embed' })).toBe(true)
    expect(mergeModels([{ id: 'embed-1' }, { id: '' }, { id: 'embed-1' }], [{ id: 'kept' }])).toEqual([{ id: 'kept', listed: false }])
  })

  it('offers what the registry knows when the service lists nothing', () => {
    expect(mergeModels([], known)).toEqual([{ ...known[0], listed: false }, { ...known[1], listed: false }])
  })
})

describe('keeping the list on the device', () => {
  it('is the built-in list on arrival when nothing was saved, and no catalogue is asked', async () => {
    expect(await savedCatalogue()).toMatchObject({ from: 'builtin', at: 0 })
    expect(mocks.http).not.toHaveBeenCalled()
  })

  it('is read on arrival from the device, whatever its age, without asking either catalogue', async () => {
    both()
    await loadCatalogue()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * CATALOGUE_MAX_AGE_MS)
    mocks.http.mockClear()
    const copy = await savedCatalogue()
    expect(copy.from).toBe('registry')
    expect(copy.providers.map((provider) => provider.id)).toContain('alpha')
    // What was kept of catwalk is joined to it on arrival too.
    expect(copy.providers.map((provider) => provider.id)).toContain('solo')
    expect(mocks.http).not.toHaveBeenCalled()
    // Over a day old, each is read again only once the provider list is opened.
    expect((await loadCatalogue()).from).toBe('registry')
    expect(mocks.http.mock.calls.map((call) => call[0])).toEqual([CATALOGUE_URL, CATWALK_URL])
    clock.mockRestore()
  })
  it('is the built-in list when no catalogue can be reached and nothing was saved', async () => {
    answers(503, 'busy')
    const list = await loadCatalogue()
    expect(list).toMatchObject({ from: 'builtin', at: 0 })
    expect(list.providers).toHaveLength(8)
    expect(mocks.saved.size).toBe(0)
  })

  it('reads both catalogues through the pooled client, in the background lane, and keeps a copy of each', async () => {
    both()
    const list = await loadCatalogue()
    expect(list.from).toBe('registry')
    // models.dev's list, with catwalk's joined to it.
    expect(list.providers.map((provider) => provider.id)).toEqual(expect.arrayContaining(['alpha', 'lonely', 'solo']))
    const [[registryUrl, registryRead], [catwalkUrl, catwalkRead]] = mocks.http.mock.calls
    expect([registryUrl, catwalkUrl]).toEqual([CATALOGUE_URL, CATWALK_URL])
    for (const read of [registryRead, catwalkRead]) expect(read).toMatchObject({ background: true, headers: { Accept: 'application/json' } })
    expect(mocks.saved.get('catalogue')).toMatchObject({ registry: { at: expect.any(Number) }, catwalk: { at: expect.any(Number) } })
  })

  it('answers at once with a copy less than a day old, and reads both again when asked', async () => {
    answers(200, { alpha: registry().alpha })
    await loadCatalogue()
    mocks.http.mockClear()
    expect((await loadCatalogue()).from).toBe('registry')
    expect(mocks.http).not.toHaveBeenCalled()
    await loadCatalogue({ force: true })
    expect(mocks.http).toHaveBeenCalledTimes(2)
    expect(CATALOGUE_MAX_AGE_MS).toBe(24 * 60 * 60 * 1000)
  })

  it('keeps to a saved copy when models.dev cannot be reached, and to the built-in list when there is none', async () => {
    answers(200, { alpha: registry().alpha })
    await loadCatalogue()
    mocks.http.mockRejectedValue(new Error('request failed'))
    const saved = await loadCatalogue({ force: true })
    expect(saved.from).toBe('saved')
    expect(saved.providers.map((provider) => provider.id)).toContain('alpha')
    // A copy more than a day old is read again, and still used when that fails.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(saved.at + CATALOGUE_MAX_AGE_MS + 1)
    mocks.http.mockClear()
    mocks.http.mockResolvedValue({ ok: false, status: 503, text: async () => 'busy' })
    expect((await loadCatalogue()).from).toBe('saved')
    expect(mocks.http).toHaveBeenCalledTimes(2)
    clock.mockRestore()
  })

  it('still adds what catwalk has when models.dev cannot be reached and nothing of it was kept', async () => {
    answersEach({ [CATWALK_URL]: catwalk() })
    const list = await loadCatalogue()
    expect(list).toMatchObject({ from: 'builtin', at: 0 })
    // The well-known providers, with what catwalk adds to them.
    expect(list.providers.map((provider) => provider.id)).toContain('solo')
    expect(await savedCatalogue()).toMatchObject({ from: 'builtin' })
  })

  it('reads models.dev’s list when catwalk cannot be reached, and keeps its copy for another day', async () => {
    both()
    await loadCatalogue()
    const readAt = (mocks.saved.get('catalogue') as { catwalk: { at: number } }).catwalk.at
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 2 * CATALOGUE_MAX_AGE_MS)
    mocks.http.mockClear()
    answersEach({ [CATALOGUE_URL]: { alpha: registry().alpha } })
    const list = await loadCatalogue()
    expect(list.from).toBe('registry')
    // The copy of catwalk is used as it was.
    expect(list.providers.map((provider) => provider.id)).toContain('solo')
    expect((mocks.saved.get('catalogue') as { catwalk: { at: number } }).catwalk.at).toBe(readAt)
    expect(mocks.http.mock.calls.map((call) => call[0])).toEqual([CATALOGUE_URL, CATWALK_URL])
    clock.mockRestore()
  })

  it('reads a copy kept before catwalk was joined as models.dev’s list on its own', async () => {
    mocks.saved.set('catalogue', { providers: parseCatalogue({ alpha: registry().alpha }), at: 123, from: 'registry' })
    expect(await savedCatalogue()).toMatchObject({ at: 123, from: 'registry' })
    both()
    await loadCatalogue({ force: true })
    expect(mocks.saved.get('catalogue')).toMatchObject({ registry: { at: expect.any(Number) }, catwalk: { at: expect.any(Number) } })
  })
})

describe('the model the viewer set up', () => {
  it('is nothing until a provider is picked, then the service behind it', () => {
    expect(currentModel()).toBeNull()
    expect(modelSummary()).toBeNull()
    pickProvider(byId('beta'))
    expect(currentModel()).toEqual({ protocol: 'anthropic', baseUrl: 'https://relay.example/anthropic/v1', apiKey: '', model: '' })
    expect(modelSummary()).toEqual({ provider: 'Beta', model: '' })
    aiApiKey.set(' k ')
    aiModel.set('beta-9')
    expect(currentModel()).toMatchObject({ apiKey: 'k', model: 'beta-9' })
    expect(modelSummary()).toEqual({ provider: 'Beta', model: 'beta-9' })
  })

  it('is cleared of the last model, and of its key, when another provider is picked', () => {
    aiModel.set('beta-9')
    aiApiKey.set('a-key-for-beta')
    pickProvider(byId('ollama'))
    expect(get(aiProvider)).toBe('ollama')
    expect(get(aiModel)).toBe('')
    // Kept, the key given for one provider would be sent to whichever server is picked next.
    expect(get(aiApiKey)).toBe('')
    expect(currentModel()).toMatchObject({ protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '' })
  })

  it('is a server whose address was typed, speaking OpenAI’s format, with no model until one is named', () => {
    aiModel.set('beta-9')
    pickCustomServer(' http://127.0.0.1:9999/v1 ', '127.0.0.1')
    expect(get(aiProvider)).toBe('custom')
    expect(currentModel()).toMatchObject({ protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1', model: '' })
    expect(modelSummary()).toMatchObject({ provider: '127.0.0.1' })
    expect(addressName('http://192.168.1.4:1234/v1')).toBe('192.168.1.4:1234')
    expect(addressName('nope')).toBe('nope')
  })

  it('is unset at once, key and all', () => {
    pickProvider(byId('beta'))
    aiApiKey.set('k')
    aiModel.set('beta-9')
    clearModel()
    expect(currentModel()).toBeNull()
    expect(modelSummary()).toBeNull()
    expect(get(aiApiKey)).toBe('')
    expect(get(aiProvider)).toBe('')
  })
})

describe('the models offered for a provider', () => {
  it('are read from the service, next to what the registry knows', async () => {
    const alpha = byId('alpha')
    mocks.list.mockResolvedValue([{ id: 'alpha-local' }, { id: 'alpha-3' }])
    expect(await modelChoices(alpha, { ...currentModel()!, protocol: 'openai', baseUrl: alpha.baseUrl, apiKey: 'k' }, undefined)).toEqual({
      listed: true,
      models: [{ id: 'alpha-local', listed: true }, { id: 'alpha-3', name: 'Alpha 3', released: '2026-05-01', context: 90000, listed: true }, { id: 'alpha-vision', status: 'beta', listed: false }],
    })
  })

  it('are the registry’s alone when the service needs a key and has none', async () => {
    const choices = await modelChoices(byId('alpha'), { protocol: 'openai', baseUrl: 'https://alpha.example/v1', apiKey: '' })
    expect(choices.listed).toBe(false)
    expect(choices.models.map((model) => model.id)).toEqual(['alpha-3', 'alpha-vision'])
    expect(mocks.list).not.toHaveBeenCalled()
  })

  it('are the registry’s, with the reason, when the service will not list them', async () => {
    mocks.list.mockRejectedValue(new AiError('auth', 'HTTP 401'))
    const choices = await modelChoices(byId('alpha'), { protocol: 'openai', baseUrl: 'https://alpha.example/v1', apiKey: 'wrong' })
    expect(choices.listed).toBe(false)
    expect(choices.failure).toMatchObject({ kind: 'auth' })
    expect(choices.models).toHaveLength(2)
  })

  it('are the service’s alone for a provider the list does not know', async () => {
    mocks.list.mockResolvedValue([{ id: 'stray-model' }, { id: 'stray-embeddings' }])
    const choices = await modelChoices(null, { protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1', apiKey: '' })
    expect(choices).toEqual({ listed: true, models: [{ id: 'stray-model', listed: true }] })
  })

  it('are read from a server on this device with no key at all', async () => {
    mocks.list.mockResolvedValue([{ id: 'local-model' }])
    const choices = await modelChoices(byId('ollama'), { protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '' })
    expect(choices.listed).toBe(true)
    expect(choices.models).toEqual([{ id: 'local-model', listed: true }])
  })
})

describe('asking it', () => {
  it('is refused before anything is sent while no model is set up', async () => {
    await expect(askModel({ prompt: 'Hi' })).rejects.toMatchObject({ kind: 'unset' })
    await expect(askForPlugin('watch.example.plugin', { prompt: 'Hi' })).rejects.toMatchObject({ kind: 'unset' })
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  it('asks the service behind the model the viewer picked', async () => {
    pickCustomServer('http://127.0.0.1:9999/v1', '127.0.0.1')
    aiModel.set('local-model')
    expect(await askModel({ system: 'Be brief.', prompt: 'Hi' })).toBe('ok')
    expect(mocks.complete).toHaveBeenCalledWith(
      { protocol: 'openai', baseUrl: 'http://127.0.0.1:9999/v1', apiKey: '', model: 'local-model' },
      { system: 'Be brief.', prompt: 'Hi' },
    )
  })

  it('keeps a plugin to an allowance of questions a minute, on the viewer’s key', async () => {
    pickProvider(byId('ollama'))
    for (let ask = 0; ask < PLUGIN_ASKS_PER_MINUTE; ask++) expect(await askForPlugin('watch.example.spendthrift', { prompt: 'Hi' })).toBe('ok')
    await expect(askForPlugin('watch.example.spendthrift', { prompt: 'One more' })).rejects.toMatchObject({ kind: 'rate' })
    expect(mocks.complete).toHaveBeenCalledTimes(PLUGIN_ASKS_PER_MINUTE)
    // Another plugin's count is its own.
    expect(await askForPlugin('watch.example.other', { prompt: 'Hi' })).toBe('ok')
    // And the minute's wait lets it ask again.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_001)
    expect(await askForPlugin('watch.example.spendthrift', { prompt: 'Hi' })).toBe('ok')
    clock.mockRestore()
  })
})
