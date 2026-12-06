import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { AiError } from '$lib/ai/errors'
import { MAX_PLUGIN_PROMPT, MAX_PLUGIN_SYSTEM, MAX_PLUGIN_TOKENS, pluginAiError, pluginQuestion } from './ai'
import { PLUGIN_API, PLUGIN_SCOPES, SCOPE_TEXT } from './manifest'
import { WORKER_PRELUDE } from './sandbox'

const host = readFileSync(new URL('./host.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('a plugin asking the AI model (Plugin API 4)', () => {
  it('is a permission of its own, said plainly on the install page', () => {
    // API 5 came after it (plugins/comments.ts); the AI calls are as they were.
    expect(PLUGIN_API).toBe(5)
    expect(PLUGIN_SCOPES).toContain('ai')
    expect(SCOPE_TEXT.ai).toBe('Ask the AI model you have set up a question, on your key')
  })

  it('is offered to the plugin as two calls over the port, each checked for the permission by the host', () => {
    expect(WORKER_PRELUDE).toContain("ai: Object.freeze({ model: () => call('ai.model'), ask: (question) => call('ai.ask', question) })")
    // The sandbox cannot reach the model itself: a call is the only way out, and izumi checks it.
    expect(host).toMatch(/case 'ai\.model':\s*need\(plugin, 'ai'\)\s*return modelSummary\(\)/)
    expect(host).toMatch(/case 'ai\.ask': \{\s*need\(plugin, 'ai'\)\s*const question = pluginQuestion\(args\[0\]\)/)
    expect(host).toMatch(/return await askForPlugin\(id, question\)/)
    expect(host).toMatch(/throw pluginAiError\(error, currentModel\(\)\?\.apiKey\)/)
  })

  it('takes a prompt, with a system prompt and a cap on the answer, and nothing else', () => {
    expect(pluginQuestion({ prompt: '  Where is the fight?  ' })).toEqual({ prompt: 'Where is the fight?' })
    expect(pluginQuestion({ prompt: 'Hi', system: ' Be brief. ', maxTokens: 256, model: 'not the plugin’s to choose' })).toEqual({ prompt: 'Hi', system: 'Be brief.', maxTokens: 256 })
    // No system prompt and no cap are left out, not sent empty.
    expect(pluginQuestion({ prompt: 'Hi', system: '   ', maxTokens: 0 })).toEqual({ prompt: 'Hi' })
    expect(pluginQuestion({ prompt: 'Hi', maxTokens: 100_000 })).toEqual({ prompt: 'Hi', maxTokens: MAX_PLUGIN_TOKENS })
    expect(pluginQuestion({ prompt: 'Hi', maxTokens: 300.7 })).toEqual({ prompt: 'Hi', maxTokens: 300 })
  })

  it('is refused, in words the plugin can read, when it is not a question or is too much', () => {
    for (const bad of [undefined, null, 'Where?', {}, { prompt: '   ' }, { prompt: 42 }]) {
      expect(() => pluginQuestion(bad), String(bad)).toThrow('ai.ask needs { prompt }')
    }
    expect(() => pluginQuestion({ prompt: 'x'.repeat(MAX_PLUGIN_PROMPT + 1) })).toThrow(`The prompt is longer than ${MAX_PLUGIN_PROMPT} characters`)
    expect(() => pluginQuestion({ prompt: 'x', system: 'y'.repeat(MAX_PLUGIN_SYSTEM + 1) })).toThrow(`The system prompt is longer than ${MAX_PLUGIN_SYSTEM} characters`)
  })
})

describe('telling a plugin why its question was not answered', () => {
  const said = (error: AiError, secret?: string) => pluginAiError(error, secret).message

  it('starts with the kind, so a plugin can tell them apart without reading a sentence', () => {
    expect(said(new AiError('unset', 'No AI model has been set up'))).toBe('unset: no AI model is set up; the viewer adds one under Settings, in Playback')
    expect(said(new AiError('auth', 'The service answered HTTP 401'))).toBe('auth: the AI service did not accept the key')
    expect(said(new AiError('quota', 'HTTP 402'))).toBe("quota: the AI account's quota is used up")
    expect(said(new AiError('endpoint', 'HTTP 404'))).toBe('endpoint: no AI service answers at the address set up, or it does not know the model')
    expect(said(new AiError('network', 'request failed'))).toBe('network: the AI service could not be reached')
    expect(said(new AiError('network', 'Request timed out', { detail: 'timeout' }))).toBe('network: the AI service took too long to answer')
  })

  it('says how long to wait when the service said, and passes on what it said otherwise', () => {
    expect(said(new AiError('rate', 'HTTP 429', { retryAfterMs: 4500 }))).toBe('rate: the AI service asked to slow down; ask again in 5 seconds')
    expect(said(new AiError('rate', 'This plugin has asked 30 questions this minute'))).toBe('rate: the AI service asked to slow down, or this plugin has used up its questions for this minute')
    expect(said(new AiError('response', 'HTTP 400', { status: 400, detail: 'context is too long' }))).toBe('response: the AI service refused the request: context is too long')
    expect(said(new AiError('response', 'HTTP 503', { status: 503 }))).toBe('response: the AI service answered with HTTP 503')
    expect(said(new AiError('response', 'The answer was not JSON'))).toBe('response: the AI service sent something izumi could not read')
  })

  it('never hands the plugin a key the service echoed back, nor the words izumi keeps for itself', () => {
    const echoed = new AiError('auth', 'The service answered HTTP 401', { status: 401, detail: 'Incorrect API key provided: sk-live-1234567890' })
    expect(said(echoed, 'sk-live-1234567890')).toBe('auth: the AI service did not accept the key')
    const refused = new AiError('response', 'The service answered HTTP 400', { status: 400, detail: 'bad key sk-live-1234567890 for this model' })
    expect(said(refused, 'sk-live-1234567890')).toBe('response: the AI service refused the request: bad key [key] for this model')
    // A key too short to be one is not worth looking for, and nothing of izumi's own message is passed on.
    expect(said(refused, 'k')).toBe('response: the AI service refused the request: bad key sk-live-1234567890 for this model')
    expect(said(refused)).not.toContain('The service answered')
  })
})
