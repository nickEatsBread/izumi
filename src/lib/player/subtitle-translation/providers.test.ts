import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ http: vi.fn(), complete: vi.fn() }))
vi.mock('$lib/net/http', () => ({ invokeNativeHttp: mocks.http }))
// The shared AI client is not asked for real: what it sends is its own test's business.
vi.mock('$lib/ai/protocols', async (original) => ({
  ...await original<typeof import('$lib/ai/protocols')>(),
  complete: mocks.complete,
}))

import { AiError } from '$lib/ai/errors'
import type { ModelService } from '$lib/ai/protocols'
import { findLanguage } from './languages'
import { TranslationError, batchLimits, requestTranslation, usesModel, type TranslationConfig } from './providers'

const service: ModelService = { protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'k', model: 'm' }
const model: TranslationConfig = { provider: 'model', apiKey: '', model: service, target: findLanguage('de')! }

function reply(body: unknown, status = 200, headers: Record<string, string> = {}) {
  mocks.http.mockResolvedValueOnce({ status, headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
}

const sent = () => mocks.http.mock.calls.at(-1) as [string, { url: string; headers: Record<string, string>; body: string }, { timeoutMs?: number; background?: boolean; signal?: AbortSignal }]
/** What a call refused with, whether it threw before or after returning a promise. */
const fails = async (run: () => unknown, kind: string, message?: string) => {
  const error = await Promise.resolve().then(run).catch((reason: unknown) => reason) as TranslationError
  expect(error).toBeInstanceOf(TranslationError)
  expect(error.kind).toBe(kind)
  if (message) expect(error.message).toBe(message)
}

describe('which services are the model', () => {
  it('is anything chosen that is neither DeepL nor Google, and nothing when off', () => {
    expect(usesModel('model')).toBe(true)
    // An earlier build stored its own OpenAI-style choice under this name.
    expect(usesModel('openai')).toBe(true)
    expect(usesModel('deepl')).toBe(false)
    expect(usesModel('google')).toBe(false)
    expect(usesModel('')).toBe(false)
  })
})

describe('a track translated by the model the viewer set up', () => {
  it('goes through the shared AI client, which holds the key: none of it is in the translation’s own settings', async () => {
    mocks.complete.mockResolvedValue('["Hallo", "Welt"]')
    const controller = new AbortController()
    expect(await requestTranslation(['Hello', 'World'], model, controller.signal)).toEqual(['Hallo', 'Welt'])
    expect(mocks.complete).toHaveBeenCalledWith(service, {
      system: expect.stringContaining('Reply with JSON only'),
      prompt: 'Translate these lines into German:\n["Hello","World"]',
      signal: controller.signal,
    })
    // DeepL and Google are asked here instead; nothing was sent for the model.
    expect(mocks.http).not.toHaveBeenCalled()
  })

  it('asks nothing while no model is set up, and says where to set one up', async () => {
    await fails(() => requestTranslation(['Hello'], { ...model, model: null }), 'unset', 'No AI model is set up. Choose one under Settings → Playback')
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  it('reads an answer wrapped in a code block or sent as parts', async () => {
    mocks.complete.mockResolvedValue('```json\n["Eins"]\n```')
    expect(await requestTranslation(['One'], model)).toEqual(['Eins'])
    mocks.complete.mockResolvedValue('["Zwei"]')
    expect(await requestTranslation(['Two'], model)).toEqual(['Zwei'])
  })

  it('is asked again for less when the answer is not a list of the same length', async () => {
    mocks.complete.mockResolvedValue('["One line"]')
    await fails(() => requestTranslation(['One', 'Two'], model), 'response', 'The translation service answered with a different number of lines')
    mocks.complete.mockResolvedValue('Sure! Here you go.')
    await fails(() => requestTranslation(['One'], model), 'response', 'The model did not answer with a list of lines')
    // A list inside an object is still read.
    mocks.complete.mockResolvedValue('{"lines": ["x"]}')
    expect(await requestTranslation(['One'], model)).toEqual(['x'])
  })

  it('words what the shared client reports, for a translation', async () => {
    // Each kind in the translation's own terms, keeping what the service said and its status.
    const cases: Array<[AiError, string, string]> = [
      [new AiError('auth', 'The service answered HTTP 401', { status: 401 }), 'auth', 'The translation service rejected the API key'],
      [new AiError('quota', 'HTTP 402', { status: 402 }), 'quota', 'The translation service says its quota is used up'],
      [new AiError('endpoint', 'HTTP 404', { status: 404, detail: "model 'm' not found" }), 'endpoint', 'There is no translation API at that address'],
      [new AiError('network', 'request failed'), 'network', 'The translation service could not be reached'],
      [new AiError('network', 'Request timed out', { detail: 'timeout' }), 'network', 'The translation service took too long to answer'],
      [new AiError('response', 'HTTP 400', { status: 400, detail: 'the prompt is too long for this model' }), 'response', 'The translation service refused the request: the prompt is too long for this model'],
      [new AiError('response', 'HTTP 502', { status: 502 }), 'response', 'The translation service answered with HTTP 502'],
      [new AiError('response', 'The answer was not JSON'), 'response', 'The translation service sent something izumi could not read'],
      [new AiError('aborted', 'Request cancelled'), 'aborted', 'Translation cancelled'],
    ]
    for (const [error, kind, message] of cases) {
      mocks.complete.mockRejectedValueOnce(error)
      await fails(() => requestTranslation(['Hello'], model), kind, message)
    }
    // A request to slow down comes with its timing.
    mocks.complete.mockRejectedValueOnce(new AiError('rate', 'HTTP 429', { status: 429, retryAfterMs: 7000 }))
    const slowed = await requestTranslation(['Hello'], model).catch((reason: unknown) => reason) as TranslationError
    expect(slowed).toMatchObject({ kind: 'rate', message: 'The translation service asked izumi to slow down', retryAfterMs: 7000 })
  })

  it('returns a line that came back blank as untranslated', async () => {
    mocks.complete.mockResolvedValue('[""]')
    expect(await requestTranslation(['Hello'], model)).toEqual([null])
  })
})

describe('DeepL', () => {
  const deepl: TranslationConfig = { ...model, provider: 'deepl', apiKey: 'abc:fx', model: null }

  it("receives the lines, the language's own code and the key, on the host its plan uses", async () => {
    reply({ translations: [{ detected_source_language: 'EN', text: 'Hallo' }, { detected_source_language: 'EN', text: 'Welt' }] })
    expect(await requestTranslation(['Hello', 'World'], deepl)).toEqual(['Hallo', 'Welt'])
    const [command, args] = sent()
    expect(command).toBe('http_post')
    expect(args.url).toBe('https://api-free.deepl.com/v2/translate')
    expect(args.headers).toEqual({ Authorization: 'DeepL-Auth-Key abc:fx', 'Content-Type': 'application/json' })
    expect(JSON.parse(args.body)).toEqual({ text: ['Hello', 'World'], target_lang: 'de', split_sentences: 'nonewlines' })
    reply({ translations: [{ text: 'Hallo' }] })
    await requestTranslation(['Hello'], { ...deepl, apiKey: 'pro-key' })
    expect(sent()[1].url).toBe('https://api.deepl.com/v2/translate')
    // The model is never asked for these.
    expect(mocks.complete).not.toHaveBeenCalled()
  })

  it('takes a regional code as DeepL writes it', async () => {
    reply({ translations: [{ text: 'x' }, { text: 'y' }] })
    await requestTranslation(['a', 'b'], { ...deepl, target: findLanguage('es-419')! })
    expect(JSON.parse(sent()[1].body).target_lang).toBe('es-419')
  })

  it('ends the track when its quota is used up', async () => {
    reply({ message: 'Quota for this billing period has been exceeded.' }, 456)
    await fails(() => requestTranslation(['Hello'], deepl), 'quota', 'The translation service says its quota is used up')
  })
})

describe('Google Translate', () => {
  const google: TranslationConfig = { ...model, provider: 'google', apiKey: 'g key', model: null }

  it('receives plain lines and the key with the address', async () => {
    reply({ data: { translations: [{ translatedText: 'Hallo Welt', detectedSourceLanguage: 'en' }] } })
    expect(await requestTranslation(['Hello World'], google)).toEqual(['Hallo Welt'])
    const [, args] = sent()
    expect(args.url).toBe('https://translation.googleapis.com/language/translate/v2?key=g%20key')
    expect(JSON.parse(args.body)).toEqual({ q: ['Hello World'], target: 'de', format: 'text' })
  })

  it('has no Latin American Spanish, so that becomes Spanish', async () => {
    reply({ data: { translations: [{ translatedText: 'hola' }] } })
    await requestTranslation(['hi'], { ...google, target: findLanguage('es-419')! })
    expect(JSON.parse(sent()[1].body).target).toBe('es')
  })

  it('reports a rejected key', async () => {
    reply({ error: { code: 403, message: 'API key not valid' } }, 403)
    await fails(() => requestTranslation(['Hello'], google), 'auth', 'The translation service rejected the API key')
  })
})

describe('what a failure is worth to the caller', () => {
  const deepl: TranslationConfig = { ...model, provider: 'deepl', apiKey: 'abc' }

  it('a service asking to slow down comes with its timing', async () => {
    reply({}, 429, { 'retry-after': '7' })
    const slowed = await requestTranslation(['Hello'], deepl).catch((reason: unknown) => reason) as TranslationError
    expect(slowed).toMatchObject({ kind: 'rate', retryAfterMs: 7000 })
    reply({}, 429)
    await fails(() => requestTranslation(['Hello'], deepl), 'rate', 'The translation service asked izumi to slow down')
  })

  it('an unreachable or slow service', async () => {
    mocks.http.mockRejectedValueOnce('request failed')
    await fails(() => requestTranslation(['Hello'], deepl), 'network', 'The translation service could not be reached')
    mocks.http.mockRejectedValueOnce(new Error('request timed out'))
    await fails(() => requestTranslation(['Hello'], deepl), 'network', 'The translation service took too long to answer')
  })

  it('an answer that is a page of markup says only its status', async () => {
    reply('<html>502 Bad Gateway</html>', 502)
    await fails(() => requestTranslation(['Hello'], deepl), 'response', 'The translation service answered with HTTP 502')
    // A line of plain text from a small server is passed on.
    reply('Upstream is starting', 503)
    await fails(() => requestTranslation(['Hello'], deepl), 'response', 'The translation service refused the request: Upstream is starting')
  })

  it('a request the viewer ended', async () => {
    const controller = new AbortController()
    controller.abort()
    await fails(() => requestTranslation(['Hello'], deepl, controller.signal), 'aborted', 'Translation cancelled')
    mocks.http.mockRejectedValueOnce('request cancelled')
    await fails(() => requestTranslation(['Hello'], deepl, new AbortController().signal), 'aborted', 'Translation cancelled')
  })
})

describe('batch limits', () => {
  it('keeps a model’s batches small and lets the two services take more', () => {
    expect(batchLimits('model')).toEqual({ lines: 24, chars: 900 })
    expect(batchLimits('deepl')).toEqual({ lines: 48, chars: 3000 })
    expect(batchLimits('google').lines).toBe(48)
  })
})
