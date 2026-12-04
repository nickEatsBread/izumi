import { describe, expect, it } from 'vitest'
import type { ModelService } from '$lib/ai/protocols'
import { translationCacheKey } from './cache'
import { parseSubtitleDocument, type SubtitleDocument } from './format'
import { findLanguage } from './languages'
import type { TranslationConfig } from './providers'

const text = '1\n00:00:01,000 --> 00:00:02,000\nHello\n'
const document: SubtitleDocument = parseSubtitleDocument(text)!
const service: ModelService = { protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'first-key', model: 'local-model' }
const model = (over: Partial<ModelService> = {}): TranslationConfig => ({ provider: 'model', apiKey: '', model: { ...service, ...over }, target: findLanguage('de')! })

describe('what a saved translation is keyed by', () => {
  it('is the same for the same service and model, whatever key asked', async () => {
    const first = await translationCacheKey(text, document, model())
    expect(await translationCacheKey(text, document, model({ apiKey: 'second-key' }))).toBe(first)
    expect(first).not.toContain('first-key')
    // The model's name is read without regard to case or spaces, as services do.
    expect(await translationCacheKey(text, document, model({ model: ' Local-Model ' }))).toBe(first)
  })

  it('is another for another model, another server, another way of asking, or another language', async () => {
    const first = await translationCacheKey(text, document, model())
    expect(await translationCacheKey(text, document, model({ model: 'other-model' }))).not.toBe(first)
    expect(await translationCacheKey(text, document, model({ baseUrl: 'http://127.0.0.1:1234/v1' }))).not.toBe(first)
    expect(await translationCacheKey(text, document, model({ protocol: 'anthropic' }))).not.toBe(first)
    const german = model()
    expect(await translationCacheKey(text, document, { ...german, target: findLanguage('fr')! })).not.toBe(first)
    // And for other lines.
    const otherText = text.replace('Hello', 'Goodbye')
    const other = parseSubtitleDocument(otherText)!
    expect(await translationCacheKey(otherText, other, german)).not.toBe(first)
  })

  it('tells DeepL and Google apart, which have no model', async () => {
    const deepl: TranslationConfig = { provider: 'deepl', apiKey: 'abc', model: null, target: findLanguage('de')! }
    const google: TranslationConfig = { ...deepl, provider: 'google' }
    const first = await translationCacheKey(text, document, deepl)
    expect(await translationCacheKey(text, document, { ...deepl, apiKey: 'another' })).toBe(first)
    expect(await translationCacheKey(text, document, google)).not.toBe(first)
    expect(await translationCacheKey(text, document, model())).not.toBe(first)
  })
})
