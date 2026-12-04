import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ http: vi.fn() }))
vi.mock('$lib/net/http', () => ({ invokeNativeHttp: mocks.http }))

import { findLanguage } from './languages'
import { TranslationError, batchLimits, chatCompletionsUrl, requestTranslation, type TranslationConfig } from './providers'

const base: TranslationConfig = {
  provider: 'openai',
  apiKey: 'k',
  endpoint: 'http://127.0.0.1:11434/v1',
  model: 'm',
  target: findLanguage('de')!,
}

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

describe('the address of an OpenAI-compatible API', () => {
  it('ends in chat/completions whichever way the base was written', () => {
    expect(chatCompletionsUrl('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1/chat/completions')
    expect(chatCompletionsUrl(' http://localhost:1234/v1/ ')).toBe('http://localhost:1234/v1/chat/completions')
    expect(chatCompletionsUrl('https://api.example.com/v1/chat/completions/')).toBe('https://api.example.com/v1/chat/completions')
  })

  it('is refused when empty, not an address, or not http', async () => {
    await fails(() => chatCompletionsUrl('  '), 'endpoint', 'The API endpoint is not set')
    await fails(() => chatCompletionsUrl('ollama'), 'endpoint', 'The API endpoint is not an address izumi can open')
    await fails(() => chatCompletionsUrl('ftp://127.0.0.1/v1'), 'endpoint', 'The API endpoint has to start with http:// or https://')
  })
})

describe('an OpenAI-compatible model', () => {
  it('gets the lines as a JSON list and a key only when there is one', async () => {
    reply({ choices: [{ message: { content: '["Hallo", "Welt"]' } }] })
    const controller = new AbortController()
    expect(await requestTranslation(['Hello', 'World'], base, controller.signal)).toEqual(['Hallo', 'Welt'])
    const [command, args, options] = sent()
    expect(command).toBe('http_post')
    expect(args.url).toBe('http://127.0.0.1:11434/v1/chat/completions')
    expect(args.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer k' })
    const body = JSON.parse(args.body)
    expect(body.model).toBe('m')
    expect(body.stream).toBe(false)
    expect(body.messages[0].role).toBe('system')
    expect(body.messages[1].content).toContain('Translate these lines into German:\n["Hello","World"]')
    expect(options).toMatchObject({ timeoutMs: 30_000, background: true, signal: controller.signal })
  })

  it('asks a server with one loaded model for none, and sends no key to one that needs none', async () => {
    reply({ choices: [{ message: { content: ['["Salut"]'] } }] })
    await requestTranslation(['Hi'], { ...base, apiKey: '', model: ' ' })
    const [, args] = sent()
    expect(args.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(args.body).model).toBeUndefined()
  })

  it('reads an answer wrapped in a code block or sent as parts', async () => {
    reply({ choices: [{ message: { content: '```json\n["Eins"]\n```' } }] })
    expect(await requestTranslation(['One'], base)).toEqual(['Eins'])
    reply({ choices: [{ message: { content: [{ type: 'text', text: '[' }, { type: 'text', text: '"Zwei"]' }] } }] })
    expect(await requestTranslation(['Two'], base)).toEqual(['Zwei'])
  })

  it('is asked again for less when the answer is not a list of the same length', async () => {
    reply({ choices: [{ message: { content: '["One line"]' } }] })
    await fails(() => requestTranslation(['One', 'Two'], base), 'response', 'The translation service answered with a different number of lines')
    reply({ choices: [{ message: { content: 'Sure! Here you go.' } }] })
    await fails(() => requestTranslation(['One'], base), 'response', 'The model did not answer with a list of lines')
    // A list inside an object is still read.
    reply({ choices: [{ message: { content: '{"lines": ["x"]}' } }] })
    expect(await requestTranslation(['One'], base)).toEqual(['x'])
  })

  it('explains a server that names what it did not like', async () => {
    reply({ error: "model 'm' not found" }, 404)
    await fails(() => requestTranslation(['One'], base), 'endpoint', 'There is no translation API at that address')
    reply({ error: 'the prompt is too long for this model' }, 400)
    await fails(() => requestTranslation(['One'], base), 'response', 'The translation service refused the request: the prompt is too long for this model')
  })
})

describe('DeepL', () => {
  const deepl: TranslationConfig = { ...base, provider: 'deepl', apiKey: 'abc:fx' }

  it("receives the lines, the language's own code and the key, on the host its plan uses", async () => {
    reply({ translations: [{ detected_source_language: 'EN', text: 'Hallo' }, { detected_source_language: 'EN', text: 'Welt' }] })
    expect(await requestTranslation(['Hello', 'World'], deepl)).toEqual(['Hallo', 'Welt'])
    const [, args] = sent()
    expect(args.url).toBe('https://api-free.deepl.com/v2/translate')
    expect(args.headers).toEqual({ Authorization: 'DeepL-Auth-Key abc:fx', 'Content-Type': 'application/json' })
    expect(JSON.parse(args.body)).toEqual({ text: ['Hello', 'World'], target_lang: 'de', split_sentences: 'nonewlines' })
    reply({ translations: [{ text: 'Hallo' }] })
    await requestTranslation(['Hello'], { ...deepl, apiKey: 'pro-key' })
    expect(sent()[1].url).toBe('https://api.deepl.com/v2/translate')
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
  const google: TranslationConfig = { ...base, provider: 'google', apiKey: 'g key' }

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
  it('a service asking to slow down comes with its timing', async () => {
    reply({}, 429, { 'retry-after': '7' })
    const slowed = await requestTranslation(['Hello'], base).catch((reason: unknown) => reason) as TranslationError
    expect(slowed).toMatchObject({ kind: 'rate', retryAfterMs: 7000 })
    reply({}, 429)
    await fails(() => requestTranslation(['Hello'], base), 'rate', 'The translation service asked izumi to slow down')
  })

  it('an unreachable or slow service, and a line that came back blank', async () => {
    mocks.http.mockRejectedValueOnce('request failed')
    await fails(() => requestTranslation(['Hello'], base), 'network', 'The translation service could not be reached')
    mocks.http.mockRejectedValueOnce(new Error('request timed out'))
    await fails(() => requestTranslation(['Hello'], base), 'network', 'The translation service took too long to answer')
    reply({ choices: [{ message: { content: '[""]' } }] })
    expect(await requestTranslation(['Hello'], base)).toEqual([null])
  })

  it('an answer that is not JSON', async () => {
    reply('<html>502 Bad Gateway</html>', 502)
    await fails(() => requestTranslation(['Hello'], base), 'response', 'The translation service answered with HTTP 502')
  })

  it('a request the viewer ended', async () => {
    const controller = new AbortController()
    controller.abort()
    await fails(() => requestTranslation(['Hello'], base, controller.signal), 'aborted', 'Translation cancelled')
    mocks.http.mockRejectedValueOnce('request cancelled')
    await fails(() => requestTranslation(['Hello'], base, new AbortController().signal), 'aborted', 'Translation cancelled')
  })
})

describe('batch limits', () => {
  it('keeps a model batches small and lets the two services take more', () => {
    expect(batchLimits('openai')).toEqual({ lines: 24, chars: 900 })
    expect(batchLimits('deepl')).toEqual({ lines: 48, chars: 3000 })
    expect(batchLimits('google').lines).toBe(48)
  })
})
