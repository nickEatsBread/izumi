import { getLocale } from '$lib/paraglide/runtime.js'

// Languages a subtitle track can be translated into, as the three services take them. DeepL and
// Google both read these lowercase ISO codes (`zh-hans` included, and DeepL ignores case); a model
// is told the language's name. Where a service has no such code, `deepl` or `google` names its own.

export interface TranslationLanguage {
  code: string
  name: string
  deepl?: string
  google?: string
}

export const TRANSLATION_LANGUAGES: readonly TranslationLanguage[] = [
  { code: 'en', name: 'English' },
  { code: 'en-GB', name: 'English (UK)' },
  { code: 'ja', name: 'Japanese' },
  { code: 'ko', name: 'Korean' },
  { code: 'zh-Hans', name: 'Chinese (Simplified)' },
  { code: 'zh-Hant', name: 'Chinese (Traditional)' },
  { code: 'es', name: 'Spanish' },
  { code: 'es-419', name: 'Spanish (Latin America)', google: 'es' },
  { code: 'fr', name: 'French' },
  { code: 'fr-CA', name: 'French (Canada)' },
  { code: 'de', name: 'German' },
  { code: 'it', name: 'Italian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'pt-BR', name: 'Portuguese (Brazil)' },
  { code: 'pt-PT', name: 'Portuguese (Portugal)' },
  { code: 'ru', name: 'Russian' },
  { code: 'ar', name: 'Arabic' },
  { code: 'hi', name: 'Hindi' },
  { code: 'bn', name: 'Bengali' },
  { code: 'th', name: 'Thai' },
  { code: 'vi', name: 'Vietnamese' },
  { code: 'id', name: 'Indonesian' },
  { code: 'ms', name: 'Malay' },
  { code: 'tl', name: 'Filipino' },
  { code: 'tr', name: 'Turkish' },
  { code: 'uk', name: 'Ukrainian' },
  { code: 'pl', name: 'Polish' },
  { code: 'nl', name: 'Dutch' },
  { code: 'sv', name: 'Swedish' },
  { code: 'da', name: 'Danish' },
  { code: 'fi', name: 'Finnish' },
  { code: 'nb', name: 'Norwegian' },
  { code: 'cs', name: 'Czech' },
  { code: 'sk', name: 'Slovak' },
  { code: 'hu', name: 'Hungarian' },
  { code: 'ro', name: 'Romanian' },
  { code: 'bg', name: 'Bulgarian' },
  { code: 'el', name: 'Greek' },
  { code: 'he', name: 'Hebrew' },
  { code: 'fa', name: 'Persian' },
  { code: 'ur', name: 'Urdu' },
  { code: 'ta', name: 'Tamil' },
  { code: 'te', name: 'Telugu' },
  { code: 'mr', name: 'Marathi' },
  { code: 'ca', name: 'Catalan' },
  { code: 'hr', name: 'Croatian' },
  { code: 'sr', name: 'Serbian' },
  { code: 'sl', name: 'Slovenian' },
  { code: 'lt', name: 'Lithuanian' },
  { code: 'lv', name: 'Latvian' },
  { code: 'et', name: 'Estonian' },
  { code: 'is', name: 'Icelandic' },
]

/** Other spellings of a language above, by the code other software uses for it: the three letters
 *  mpv reads from a video's own tracks (jpn, eng, fre…), and other regions' spellings. */
const ALIASES: Readonly<Record<string, string>> = {
  en: 'en', 'en-us': 'en', 'en-au': 'en', 'en-ca': 'en', 'en-in': 'en', 'en-nz': 'en', 'en-za': 'en', eng: 'en',
  jpn: 'ja', kor: 'ko',
  zh: 'zh-Hans', 'zh-cn': 'zh-Hans', 'zh-sg': 'zh-Hans', zho: 'zh-Hans', chi: 'zh-Hans',
  'zh-tw': 'zh-Hant', 'zh-hk': 'zh-Hant', 'zh-mo': 'zh-Hant', zht: 'zh-Hant', cht: 'zh-Hant',
  spa: 'es', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', ita: 'it', por: 'pt', rus: 'ru', ara: 'ar',
  hin: 'hi', ben: 'bn', tha: 'th', vie: 'vi', msa: 'ms', may: 'ms', tgl: 'tl', tur: 'tr', ukr: 'uk', pol: 'pl',
  nld: 'nl', dut: 'nl', swe: 'sv', dan: 'da', fin: 'fi', nob: 'nb', nor: 'nb',
  cze: 'cs', ces: 'cs', slk: 'sk', slo: 'sk', hun: 'hu', rum: 'ro', ron: 'ro', bul: 'bg', gre: 'el', ell: 'el',
  heb: 'he', per: 'fa', fas: 'fa', urd: 'ur', tam: 'ta', tel: 'te', mar: 'mr', cat: 'ca', hrv: 'hr', srp: 'sr',
  slv: 'sl', lit: 'lt', lav: 'lv', est: 'et', isl: 'is', ice: 'is',
  no: 'nb', nn: 'nb', iw: 'he', in: 'id', fil: 'tl',
}

/** The language a code names, reading it the way DeepL and Google do: without regard to case. */
export function findLanguage(code: string | null | undefined): TranslationLanguage | undefined {
  const wanted = String(code ?? '').trim().toLowerCase()
  if (!wanted) return undefined
  const alias = ALIASES[wanted]
  return TRANSLATION_LANGUAGES.find((language) => language.code.toLowerCase() === wanted)
    ?? (alias ? TRANSLATION_LANGUAGES.find((language) => language.code === alias) : undefined)
}

/** Whether two codes, as mpv, izumi or a service writes them, name the same language. A region's
 *  variants count as one; the two ways of writing Chinese do not, since turning one into the other
 *  is worth asking for. A track nobody named is in no language at all. */
export function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = findLanguage(a)
  const right = findLanguage(b)
  if (!left || !right) return false
  const chinese = left.code.startsWith('zh') || right.code.startsWith('zh')
  return chinese ? left.code === right.code : trackLanguage(left) === trackLanguage(right)
}

/** The language to translate into until the viewer picks one: the one izumi's interface is in. */
export function defaultTranslationLanguage(): TranslationLanguage {
  let ui = 'en'
  try { ui = getLocale() } catch { ui = 'en' }
  return findLanguage(ui) ?? findLanguage(ui.split('-')[0]) ?? TRANSLATION_LANGUAGES[0]
}

/** The language's name in the menu and on its track: the browser's own name for it in the language
 *  the interface is in, and the catalogue's English name where the browser has none. The English
 *  name is what a model is told, whatever the interface is in. */
export function languageName(language: TranslationLanguage): string {
  try {
    return new Intl.DisplayNames([getLocale()], { type: 'language' }).of(language.code) ?? language.name
  } catch {
    return language.name
  }
}

/** What a track is labelled in mpv. It matches languages by their two letters, so `pt-BR` is `pt`. */
export const trackLanguage = (language: TranslationLanguage) => language.code.split('-')[0]

/** The service's own code for a language. */
export const serviceLanguage = (language: TranslationLanguage, service: 'deepl' | 'google') =>
  (service === 'deepl' ? language.deepl : language.google) ?? language.code
