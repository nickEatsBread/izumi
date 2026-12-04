import { describe, expect, it } from 'vitest'
import { defaultTranslationLanguage, findLanguage, sameLanguage, serviceLanguage, trackLanguage, TRANSLATION_LANGUAGES } from './languages'

describe('translation languages', () => {
  it('has one code per language, in the form both services read them', () => {
    const codes = TRANSLATION_LANGUAGES.map((language) => language.code)
    expect(new Set(codes).size).toBe(codes.length)
    for (const code of codes) expect(code).toMatch(/^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/)
    expect(codes.slice(0, 3)).toEqual(['en', 'en-GB', 'ja'])
  })

  it('finds a language by its code without regard to case, and by the code other software uses', () => {
    expect(findLanguage('DE')?.name).toBe('German')
    expect(findLanguage('zh-hans')?.code).toBe('zh-Hans')
    expect(findLanguage('zh-TW')?.code).toBe('zh-Hant')
    expect(findLanguage('pt-BR')?.code).toBe('pt-BR')
    expect(findLanguage('iw')?.code).toBe('he')
    expect(findLanguage('fil')?.code).toBe('tl')
    expect(findLanguage('')).toBeUndefined()
    expect(findLanguage('xx')).toBeUndefined()
  })

  it('reads the three letters a video\'s own tracks are labelled with', () => {
    expect(findLanguage('jpn')?.code).toBe('ja')
    expect(findLanguage('ENG')?.code).toBe('en')
    expect(findLanguage('fre')?.code).toBe('fr')
    expect(findLanguage('ger')?.code).toBe('de')
    expect(findLanguage('nob')?.code).toBe('nb')
    expect(findLanguage('zho')?.code).toBe('zh-Hans')
    expect(findLanguage('cht')?.code).toBe('zh-Hant')
    // A track with no language is `und`, which is nobody's.
    expect(findLanguage('und')).toBeUndefined()
  })

  it('tells whether two codes name one language', () => {
    expect(sameLanguage('eng', 'en')).toBe(true)
    expect(sameLanguage('pt-BR', 'por')).toBe(true)
    expect(sameLanguage('es-419', 'es')).toBe(true)
    expect(sameLanguage('jpn', 'en')).toBe(false)
    expect(sameLanguage('', 'en')).toBe(false)
    expect(sameLanguage('und', 'en')).toBe(false)
    expect(sameLanguage(undefined, 'en')).toBe(false)
    // Simplified and Traditional Chinese are told apart: one is worth translating into the other.
    expect(sameLanguage('zh-Hans', 'zh-Hant')).toBe(false)
    expect(sameLanguage('zh-CN', 'zh-Hans')).toBe(true)
  })

  it('defaults to the language the interface is in, and to English otherwise', () => {
    expect(defaultTranslationLanguage()).toEqual({ code: 'en', name: 'English' })
  })

  it('names the service\'s own code, and mpv\'s two letters', () => {
    const latin = findLanguage('es-419')!
    expect(serviceLanguage(latin, 'google')).toBe('es')
    expect(serviceLanguage(latin, 'deepl')).toBe('es-419')
    expect(serviceLanguage(findLanguage('ja')!, 'google')).toBe('ja')
    expect(trackLanguage(findLanguage('pt-PT')!)).toBe('pt')
    expect(trackLanguage(findLanguage('ja')!)).toBe('ja')
  })
})
