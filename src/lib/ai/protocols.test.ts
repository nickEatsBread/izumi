import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ http: vi.fn() }))
vi.mock('$lib/net/http', () => ({ invokeNativeHttp: mocks.http }))

import { AiError } from './errors'
import { complete, listModels, serviceRoot, type ModelEndpoint, type ModelService } from './protocols'

const openai: ModelService = { protocol: 'openai', baseUrl: 'https://model.example/v1', apiKey: 'secret-key', model: 'small-model' }
const anthropic: ModelService = { protocol: 'anthropic', baseUrl: 'https://claude.example', apiKey: 'secret-key', model: 'big-model' }
const gemini: ModelService = { protocol: 'gemini', baseUrl: 'https://gemini.example', apiKey: 'secret-key', model: 'gemini-model' }

const sent = () => mocks.http.mock.calls.map(([command, args, options]) => ({ command, url: args.url, headers: args.headers, body: args.body, options }))
const answers = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  mocks.http.mockResolvedValue({ status, headers, body: typeof body === 'string' ? body : JSON.stringify(body) })

beforeEach(() => { mocks.http.mockReset() })

describe('where a service is asked', () => {
  it("keeps OpenAI's address as it comes, and takes a pasted route or a trailing slash off it", () => {
    expect(serviceRoot('https://model.example/v1/', 'openai')).toBe('https://model.example/v1')
    expect(serviceRoot('https://model.example/v1/chat/completions', 'openai')).toBe('https://model.example/v1')
    expect(serviceRoot(' https://server.example ', 'openai')).toBe('https://server.example')
    // The other two hang their routes off a version of their own, whether the address names it or not.
    expect(serviceRoot('https://claude.example/v1', 'anthropic')).toBe('https://claude.example')
    expect(serviceRoot('https://relay.example/anthropic/v1/', 'anthropic')).toBe('https://relay.example/anthropic')
    expect(serviceRoot('https://gemini.example/v1beta', 'gemini')).toBe('https://gemini.example')
  })

  it('refuses an address izumi cannot open, before anything is sent', async () => {
    for (const baseUrl of ['', 'not an address', 'ftp://model.example/v1']) {
      await expect(complete({ ...openai, baseUrl }, { prompt: 'Hi' })).rejects.toMatchObject({ kind: 'endpoint' })
      await expect(listModels({ ...anthropic, baseUrl })).rejects.toMatchObject({ kind: 'endpoint' })
    }
    expect(mocks.http).not.toHaveBeenCalled()
  })

  it('takes a local server without a key, and sends no Authorization then', async () => {
    answers(200, { choices: [{ message: { content: 'ok' } }] })
    await complete({ protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: ' ', model: 'local' }, { prompt: 'Hi' })
    const [call] = sent()
    expect(call.url).toBe('http://127.0.0.1:11434/v1/chat/completions')
    expect(call.headers).toEqual({ 'Content-Type': 'application/json' })
    // A local server's request is still made over plain http, which the client allows on loopback.
    expect(call.options).toMatchObject({ background: true })
  })
})

describe("OpenAI's format", () => {
  it('asks one question, unsampled, without streaming', async () => {
    answers(200, { choices: [{ message: { content: 'An answer' } }] })
    expect(await complete(openai, { system: 'You are brief.', prompt: 'A question' })).toBe('An answer')
    const [call] = sent()
    expect(call.command).toBe('http_post')
    expect(call.url).toBe('https://model.example/v1/chat/completions')
    expect(call.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer secret-key' })
    expect(JSON.parse(call.body)).toEqual({
      model: 'small-model',
      messages: [{ role: 'system', content: 'You are brief.' }, { role: 'user', content: 'A question' }],
      stream: false,
    })
  })

  it('leaves the system message out when there is none, and reads a structured answer', async () => {
    answers(200, { choices: [{ message: { content: [{ type: 'text', text: 'Two ' }, { type: 'text', text: 'parts' }] } }] })
    expect(await complete(openai, { prompt: 'A question' })).toBe('Two parts')
    expect(JSON.parse(sent()[0].body).messages).toEqual([{ role: 'user', content: 'A question' }])
  })

  it('caps the answer when asked to, and names no model for a server with one loaded', async () => {
    answers(200, { choices: [{ message: { content: 'short' } }] })
    await complete({ ...openai, model: ' ' }, { prompt: 'A question', maxTokens: 256 })
    const body = JSON.parse(sent()[0].body)
    expect(body.max_tokens).toBe(256)
    expect(body.model).toBeUndefined()
  })

  it('lists the models an address serves', async () => {
    answers(200, { data: [{ id: 'first', name: 'First' }, { id: 'second' }, 'third', { name: 'no id' }] })
    expect(await listModels(openai)).toEqual([{ id: 'first', name: 'First' }, { id: 'second' }, { id: 'third' }])
    const [call] = sent()
    expect(call.command).toBe('http_get')
    expect(call.url).toBe('https://model.example/v1/models')
    expect(call.headers).toEqual({ Authorization: 'Bearer secret-key' })
  })
})

describe("Anthropic's format", () => {
  it('asks through the Messages route, with a limit on the answer and the key in its own header', async () => {
    answers(200, { content: [{ type: 'text', text: 'An ' }, { type: 'text', text: 'answer' }] })
    expect(await complete(anthropic, { system: 'You are brief.', prompt: 'A question' })).toBe('An answer')
    const [call] = sent()
    expect(call.url).toBe('https://claude.example/v1/messages')
    expect(call.headers).toEqual({
      'Content-Type': 'application/json', 'x-api-key': 'secret-key', 'anthropic-version': '2023-06-01',
    })
    expect(JSON.parse(call.body)).toEqual({
      model: 'big-model', max_tokens: 4096, system: 'You are brief.', messages: [{ role: 'user', content: 'A question' }],
    })
  })

  it("takes the caller's limit in place of the usual one", async () => {
    answers(200, { content: [{ type: 'text', text: 'ok' }] })
    await complete(anthropic, { prompt: 'A question', maxTokens: 256 })
    expect(JSON.parse(sent()[0].body).max_tokens).toBe(256)
  })

  it('lists models from a relay that names the version in its address', async () => {
    answers(200, { data: [{ id: 'relay-model', display_name: 'Relay model' }], has_more: false })
    expect(await listModels({ ...anthropic, baseUrl: 'https://relay.example/anthropic/v1' })).toEqual([{ id: 'relay-model' }])
    expect(sent()[0].url).toBe('https://relay.example/anthropic/v1/models?limit=1000')
  })
})

describe("Google's format", () => {
  it('asks a model by its own route, with the question in parts and the key in a header', async () => {
    answers(200, { candidates: [{ content: { parts: [{ text: 'An ' }, { text: 'answer' }] } }] })
    expect(await complete(gemini, { system: 'You are brief.', prompt: 'A question' })).toBe('An answer')
    const [call] = sent()
    expect(call.url).toBe('https://gemini.example/v1beta/models/gemini-model:generateContent')
    expect(call.headers).toEqual({ 'Content-Type': 'application/json', 'x-goog-api-key': 'secret-key' })
    expect(JSON.parse(call.body)).toEqual({
      systemInstruction: { parts: [{ text: 'You are brief.' }] },
      contents: [{ role: 'user', parts: [{ text: 'A question' }] }],
    })
  })

  it("accepts a model named the way Google's own list names it", async () => {
    answers(200, { candidates: [{ content: { parts: [{ text: 'ok' }] } }] })
    await complete({ ...gemini, model: 'models/gemini-model' }, { prompt: 'A question', maxTokens: 100 })
    expect(sent()[0].url).toBe('https://gemini.example/v1beta/models/gemini-model:generateContent')
    expect(JSON.parse(sent()[0].body).generationConfig).toEqual({ maxOutputTokens: 100 })
  })

  it('lists only the models that can answer, by id rather than by route', async () => {
    answers(200, { models: [
      { name: 'models/gemini-chat', displayName: 'Gemini Chat', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { name: 'models/gemini-voice', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/embedding-1', supportedGenerationMethods: ['embedContent'] },
    ] })
    expect(await listModels(gemini)).toEqual([{ id: 'gemini-chat', name: 'Gemini Chat' }, { id: 'gemini-voice' }])
    expect(sent()[0].url).toBe('https://gemini.example/v1beta/models?pageSize=1000')
  })
})

describe('a service that does not answer', () => {
  const refused = async (status: number, kind: string, extra: Record<string, unknown> = {}) => {
    mocks.http.mockClear()
    answers(status, { error: { message: 'That key is no good' } }, { 'retry-after': '7' })
    await expect(complete(openai, { prompt: 'A question' })).rejects.toMatchObject({ kind, ...extra })
  }

  it('is refused for its key, its quota, its pace or its address, each said apart', async () => {
    await refused(401, 'auth', { detail: 'That key is no good' })
    await refused(403, 'auth')
    await refused(402, 'quota')
    await refused(429, 'rate', { retryAfterMs: 7000 })
    await refused(404, 'endpoint')
    await refused(405, 'endpoint')
  })

  it('counts a 429 about an empty account as the quota, not as a pause, and keeps what the service said', async () => {
    // Some services answer a spent balance or a missing plan with the status of a pause, under a
    // retry-after header too: no wait brings that back.
    for (const message of ['Not enough credit left on this key.', 'This account has no balance.', 'No resource package on this key.']) {
      answers(429, { error: { code: '1113', message } }, { 'retry-after': '7' })
      await expect(complete(openai, { prompt: 'A question' })).rejects.toMatchObject({ kind: 'quota', status: 429, detail: message })
    }
    // A pace to keep is still a pace, whatever the service calls its limit.
    for (const message of ['Too many requests this minute; check your quota.', 'Rate limit reached for requests.']) {
      answers(429, { error: { message } }, { 'retry-after': '7' })
      await expect(complete(openai, { prompt: 'A question' })).rejects.toMatchObject({ kind: 'rate', retryAfterMs: 7000, detail: message })
    }
  })

  it('is anything else a failure of the answer, with what the service said about it', async () => {
    await refused(500, 'response', { status: 500, detail: 'That key is no good' })
    // A page of markup says nothing a viewer can read; a line of plain text, from a small server, may.
    answers(502, '<html>Bad gateway</html>')
    await expect(listModels(openai)).rejects.toMatchObject({ kind: 'response', detail: undefined })
    answers(503, 'Backend is starting')
    await expect(listModels(openai)).rejects.toMatchObject({ kind: 'response', status: 503, detail: 'Backend is starting' })
  })

  it('is an answer izumi cannot read, when the body is not JSON or there is none of it', async () => {
    answers(200, 'not json')
    await expect(complete(openai, { prompt: 'A question' })).rejects.toMatchObject({ kind: 'response' })
    answers(200, { choices: [] })
    expect(await complete(openai, { prompt: 'A question' })).toBe('')
    answers(200, { candidates: [] })
    expect(await complete(gemini, { prompt: 'A question' })).toBe('')
  })

  it('is a service that could not be reached, or one that took too long', async () => {
    mocks.http.mockRejectedValue(new Error('request failed'))
    await expect(complete(openai, { prompt: 'A question' })).rejects.toMatchObject({ kind: 'network' })
    mocks.http.mockRejectedValue(new Error('request timed out'))
    await expect(complete(openai, { prompt: 'A question' })).rejects.toMatchObject({ kind: 'network', detail: 'timeout' })
  })

  it('is a stopped request, which sends nothing once it is stopped', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(complete(openai, { prompt: 'A question', signal: controller.signal })).rejects.toMatchObject({ kind: 'aborted' })
    expect(mocks.http).not.toHaveBeenCalled()
    // And one the client itself dropped.
    mocks.http.mockRejectedValue('request cancelled')
    await expect(complete(openai, { prompt: 'A question' })).rejects.toBeInstanceOf(AiError)
    await expect(complete(openai, { prompt: 'A question' })).rejects.toMatchObject({ kind: 'aborted' })
  })
})
