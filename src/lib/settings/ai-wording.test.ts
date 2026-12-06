import { describe, expect, it } from 'vitest'
import { AiError } from '$lib/ai/errors'
import { SETTINGS_SEARCH_INDEX } from './search'
import { aiFailureText } from './ai-wording'

// The wording a viewer reads under Playback › AI model. A reason names what to change: the key,
// the address, the model, or nothing at all.
const said = (kind: AiError['kind'], extra?: ConstructorParameters<typeof AiError>[2]) => aiFailureText(new AiError(kind, 'developer words', extra))

describe('saying why the model could not be asked', () => {
  it('names what to change for each kind', () => {
    expect(said('unset')).toBe('No model is set up yet.')
    expect(said('auth')).toBe('The service did not accept the key.')
    expect(said('quota')).toBe("The account's quota is used up.")
    expect(said('endpoint')).toBe('No AI service answers at that address, or it does not know the model.')
    expect(said('aborted')).toBe('The question was cancelled.')
  })

  it('tells a service that cannot be reached from one that answers too slowly', () => {
    expect(said('network')).toBe('The service could not be reached.')
    expect(said('network', { detail: 'timeout' })).toBe('The service took too long to answer.')
  })

  it('passes on what the service said, or its status, and neither when it said nothing readable', () => {
    expect(said('rate')).toContain('slow down')
    // A viewer whose plan is being refused needs the service's own sentence to know which account it is about.
    expect(said('quota', { detail: 'Not enough credit left on this key.' })).toBe('The account has no quota left for this. The service says: "Not enough credit left on this key."')
    expect(said('response', { detail: 'model not found' })).toBe('The service refused: model not found')
    expect(said('response', { status: 503 })).toBe('The service answered with HTTP 503.')
    expect(said('response')).toBe('The service sent something izumi could not read.')
  })

  it('is used by a page that search can open', () => {
    expect(SETTINGS_SEARCH_INDEX.find((item) => item.key === 'ai-model-check')).toMatchObject({ section: 'playback', subcategory: 'ai-model' })
  })
})
