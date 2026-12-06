import type { Stream } from './parse'
import { get, writable } from 'svelte/store'
import type { Media } from '$lib/anilist/types'
import { providerLanguages, providerAudio } from '$lib/settings/ui'
import { languagesForMedia } from '$lib/settings/catalog-languages'
import { runningStreamExtensions } from '$lib/extensions/manager'
import { JVM_SOURCES_PLAY_DEADLINE_MS } from '$lib/extensions/jvm-runtime-state'
import { isBcp47Locale, langsEqual, normalizeLang, subtitleTitle, trackLang } from './sublang'
import { parseStreamDrm } from '$lib/player/drm'
import { shareComments, sourceComments, withEpisodePage } from '$lib/comments/source'
import { memo, cacheableList } from './online-cache'
import { currentResolveTrace, traceResolve, traceResolveError } from '$lib/debug/resolve-trace'
import { sourceTitleAliases } from './title-aliases'
import { claimedTitleTokens } from './relevance'
import { anilistIdOf } from '$lib/catalog/identity'
import { nuvioMediaType, nuvioQueryArgs, nuvioVideoSources } from '$lib/extensions/nuvio-query'

// Serial alias-search bounds (see findEp). A provider answers or it doesn't — walking every
// synonym only multiplies a dead provider's timeout, and it used to do so per episode.
const MAX_SEARCH_ALIASES = 5
const SEARCH_FAILURE_COOLDOWN_MS = 90_000
// Episode lists are normally stable enough for the shared ten-minute memo, but an airing show's
// cached list can end at last week's episode. When the requested episode is absent, re-check the
// provider on a short cooldown instead of treating that stale absence as authoritative. This is
// especially important for background next-episode preload: it otherwise fails silently until the
// original memo expires.
const MISSING_EPISODE_REFRESH_MS = 60_000
// Capped: one entry per (provider, title) the user browsed, and entries are only useful for their
// 90s window — an uncapped Map would accumulate for the life of the process. Evicting the oldest
// half at the ceiling keeps this O(1)-amortized and needs no timers.
const SEARCH_FAILURE_MAX = 300
const searchFailures = new Map<string, number>()
function noteSearchFailure(key: string): void {
  if (searchFailures.size >= SEARCH_FAILURE_MAX) {
    // Insertion-ordered, so the first half of the keys are the oldest recorded failures.
    const stale = [...searchFailures.keys()].slice(0, Math.floor(SEARCH_FAILURE_MAX / 2))
    for (const k of stale) searchFailures.delete(k)
  }
  searchFailures.set(key, Date.now())
}

/** Why a provider contributed no rows, when it said so out loud.
 *
 *  Every provider call is best-effort — one dead source must never fail the whole resolve — but
 *  swallowing the reason turned an actionable message into an empty picker. A source gated behind
 *  a login reports exactly that ("please log in to google drive through webview"); without this the
 *  user sees silence and reasonably concludes izumi is broken. Reset per resolve. */
export const providerProblems = writable<{ provider: string; message: string }[]>([])

/** Trim a runtime/provider message to something a picker row can carry. */
export function providerProblemText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '')
  // Rust hands the payload back as a JSON string when the runtime reported a structured error.
  // Escaped whitespace survives that round-trip literally, so it has to be collapsed rather than
  // split on — otherwise the row reads `boom\n\tat Foo.bar(Unknown Source)`.
  const unquoted = raw.replace(/^"(.*)"$/s, '$1').replace(/\\[nrt]/g, ' ').replace(/ {2,}/g, ' ').trim()
  const firstLine = unquoted.split('\n')[0].trim()
  return firstLine.length > 200 ? `${firstLine.slice(0, 197)}…` : firstLine
}

// onlinestream-provider extension SDK shapes. Fields we consume.
export interface SnSearchResult { id: string; title: string; url?: string; subOrDub?: string }
export interface SnEpisode {
  id: string
  number: number
  url?: string
  title?: string
  /** Canonical title returned by the provider's detail page. JVM sources can expose this, which
   * lets us catch a search result that redirects to a different anime before resolving video. */
  sourceTitle?: string
}
// Seanime VideoSubtitle is {url, language, isDefault}; providers vary (some emit `lang`/`label`/
// `default`), so accept them all and normalize in videoSourceToStream.
// `headers` mirrors the reference's SubtitleFile.headers: some sidecar subtitle URLs are gated on
// Referer exactly like the video is, and a subtitle fetched without them silently 403s.
export interface SnVideoSubtitle {
  url: string
  language?: string
  lang?: string
  label?: string
  isDefault?: boolean
  default?: boolean
  headers?: Record<string, string>
  kind?: 'subtitles' | 'captions'
  switchUrl?: string
}
export interface SnAudioTrack {
  url?: string
  language?: string
  lang?: string
  label?: string
  title?: string
  headers?: Record<string, string>
  switchUrl?: string
}
export interface SnVideoSource {
  url: string
  /** Internal JVM bridge marker: its HttpServer is wildcard-bound despite advertising localhost. */
  localServer?: boolean
  type?: string
  quality?: string
  /** Extractor/server identity for this individual source. JVM providers return every server in
   * one getVideoList call, so the enclosing EpisodeServer name is only the provider name. */
  server?: string
  /** Actual flavour reported by this individual source; overrides the search pass when present. */
  audio?: 'sub' | 'dub'
  audioLang?: string
  subtitleMode?: 'soft' | 'hard'
  subtitles?: SnVideoSubtitle[]
  audioTracks?: SnAudioTrack[]
  /** A source can override its server's headers. An explicit empty object is meaningful:
   * some CDNs reject the embed Referer even though the sibling HLS source requires it. */
  headers?: Record<string, string>
  drm?: unknown
  /** Seek-bar hover sprite / BIF URL. */
  previewUrl?: string
  /** Capability-tokened LAN equivalent returned by a local provider sidecar. */
  share?: SnVideoSource
  /** What a provider wrote for izumi alone, in the shape a source add-on uses: `comments` brings the
   *  episode's own comments to the discussion panel. */
  izumi?: { comments?: unknown }
}
export interface SnEpisodeServer { server?: string; headers?: Record<string, string>; videoSources?: SnVideoSource[] }
export interface SnSettings { episodeServers?: string[]; supportsDub?: boolean; returnsMixedAudio?: boolean }

// Provider content languages are ISO 639-1 in the manifests ('fr'); the user's setting is ISO 639-2
// ('eng'). Map the handful we care about so the two can be compared.
/** True when a provider serves content in the user's preferred subtitle language. Providers that
 *  declare nothing are treated as unknown (neither match nor mismatch) — never dropped. */
export function matchesPreferredLang(providerLang: string | undefined, preferred: string): boolean {
  return langsEqual(providerLang, preferred)
}

/** Rank for source ordering: 0 = preferred language, 1 = undeclared, 2 = a different language.
 *  Ordering only — a foreign source is still listed, because for many shows it is the ONLY one. */
export function langRank(providerLang: string | undefined, preferred: string): number {
  if (matchesPreferredLang(providerLang, preferred)) return 0
  return providerLang ? 2 : 1
}

/**
 * Which audio flavours to query, in display order (`true` = dub). The reference app models dub and
 * sub as SEPARATE episode lists on one title and lets the user pick between them; izumi previously
 * resolved exactly one flavour, so a viewer whose audio setting was Japanese could never see a dub
 * at all, and a viewer set to English never saw the sub whenever a dub existed.
 *
 *  - provider says it has dubs  → both, preferred first
 *  - provider says it has none  → sub only, so a sub-only provider is never queried twice
 *  - provider says nothing      → the preferred flavour, plus the sub fallback when dub is
 *                                 preferred (most anime is sub-only, so a dub-only query would
 *                                 return nothing for it)
 */
export function dubPasses(supportsDub: boolean | undefined, preferDub: boolean): boolean[] {
  if (supportsDub === true) return preferDub ? [true, false] : [false, true]
  if (supportsDub === false) return [false]
  return preferDub ? [true, false] : [false]
}

/** Narrow the audio flavours to the user's setting. 'both' keeps the provider-driven choice above;
 *  a one-flavour setting can leave NOTHING to run (dub-only wanted from a sub-only provider), and
 *  that provider is then skipped entirely rather than queried for results that get discarded. */
export function passesForAudio(passes: boolean[], audio: 'both' | 'sub' | 'dub'): boolean[] {
  if (audio === 'both') return passes
  const want = audio === 'dub'
  return passes.includes(want) ? [want] : []
}

/**
 * Whether a provider's content language is one the user wants queried.
 *
 * An EMPTY allowlist means "all" — the same sentinel idea the reference app uses. A provider that
 * declares no language is always kept: dropping it would silently lose working sources over missing
 * metadata rather than over a real mismatch.
 */
export function allowedByLanguage(providerLang: string | undefined, allowed: string[]): boolean {
  if (!allowed.length || !providerLang) return true
  return allowed.map((l) => l.toLowerCase()).includes(providerLang.toLowerCase())
}

const SEARCH_TITLE_NOISE = new Set([
  'a', 'an', 'and', 'at', 'dub', 'dubbed', 'eng', 'english', 'for', 'in', 'jpn', 'japanese',
  'no', 'of', 'on', 'or', 'sub', 'subbed', 'the', 'to', 'tv', 'wa',
])
const IDENTITY_MARKERS = new Set([
  'cour', 'film', 'movie', 'ona', 'ova', 'part', 'recap', 'season', 'special',
])

/** Stable title form for exact comparisons and search-query dedupe. */
export function normalizeSearchTitle(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function searchTitleWords(value: string): string[] {
  return normalizeSearchTitle(value)
    .split(' ')
    .filter((word) => word && !SEARCH_TITLE_NOISE.has(word) && word.length > 1)
}

function sameWords(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((word, index) => word === b[index])
}

// The number words a title counts with, read as how many. Cardinals and ordinals to twenty, the
// tens above ("Twenty Six"), and the Roman numerals of two letters or more.
const NUMBER_WORD = new Map<string, number>(Object.entries({
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9,
  tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16,
  seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20,
  ii: 2, iii: 3, iv: 4, vi: 6, vii: 7, viii: 8, ix: 9, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15,
  xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20,
}))
const A_LONE_ROMAN = /^[ivx]$/
const A_TEN = (value: number) => value >= 20 && value <= 90 && value % 10 === 0

/** How many a number word names, where it is one: digits ("2", "08th"), a number word, a Roman
 *  numeral of two letters or more. */
function numberOf(word: string): number | undefined {
  const digits = /^(\d+)(?:st|nd|rd|th)?$/.exec(word)
  return digits ? Number(digits[1]) : NUMBER_WORD.get(word)
}

/** The numbers a title counts with, as values: digits ("Part 2", "08th"), number words ("Part
 *  Two", "Part II"), so "Date A Live IV" and "Date A Live 4" carry the same number. Undefined
 *  for a title with a lone I, V or X, which is a letter more often than a numeral ("Spy x Family",
 *  "I Parry Everything"): nothing can be read from its numbers. */
function titleNumbers(value: string): number[] | undefined {
  const words = normalizeSearchTitle(value).split(' ').filter(Boolean)
  if (words.some((word) => A_LONE_ROMAN.test(word))) return undefined
  const out: number[] = []
  for (let i = 0; i < words.length; i++) {
    let number = numberOf(words[i])
    if (number == null) continue
    // "Eighty-Six" is one number, 86, and not eighty and then six.
    const next = A_TEN(number) ? numberOf(words[i + 1] ?? '') : undefined
    if (next != null && next < 10) { number += next; i++ }
    out.push(number)
  }
  return out
}

/** Whether two titles count with the same numbers. Either side's being unreadable is no objection. */
function sameNumbers(a: number[] | undefined, b: number[] | undefined): boolean {
  if (!a || !b) return true
  const sorted = (numbers: number[]) => [...numbers].sort((x, y) => x - y).join(',')
  return sorted(a) === sorted(b)
}

const isYear = (number: number) => number >= 1900 && number <= 2100

/** Whether the name a provider put on a film is of another production in its franchise. A provider
 *  asked by id may still search by title, and for a film that is not out yet answer with the films
 *  before it; its own name for the video is the one evidence of that. It is another production
 *  when it is the base title of a longer one ("Dune" for "Dune: Part Three"), when both count
 *  with a sequel number and the numbers differ ("Dune: Part Two", "Dune 2"), or when its year is
 *  another one. How providers number a film series the title itself does not number ("Movie 1")
 *  is not read, nor is a name with none of the title's first word in it (a quality, an episode's
 *  name): neither is evidence. Films only: a series is released under every kind of short name. */
export function namesAnotherProduction(name: string, wanted: string[], year?: number): boolean {
  const claimed = claimedTitleTokens(name)
  const titles = wanted.map(claimedTitleTokens)
  if (!claimed.length || !titles.some((tokens) => tokens[0] === claimed[0])) return false
  const numbers = titleNumbers(claimed.join(' '))
  // A lone I, V or X: nothing can be read from its numbers.
  if (!numbers) return false
  // Its year, where it is the title's own, says which film it is; another one says another film.
  const years = numbers.filter(isYear)
  if (year && years.length) return years.every((number) => Math.abs(number - year) > 1)
  // The base title alone, with nothing of the title's own where the title says more, and not itself
  // one of the film's titles ("Lumen" for a film also called "Lumen no Tobira").
  const startsTitle = (tokens: string[]) => claimed.every((token, index) => token === tokens[index])
  if (!numbers.length && titles.some((tokens) => tokens.length > claimed.length && startsTitle(tokens))
    && !titles.some((tokens) => tokens.length === claimed.length && startsTitle(tokens))) {
    return true
  }
  const sequels = numbers.filter((number) => !isYear(number))
  if (!sequels.length) return false
  // Words the title has never used ("Extended") put the name beyond reading; its numbers are read
  // in every spelling ("Two" where the title says "III").
  const words = new Set(titles.flat())
  if (!claimed.every((token) => words.has(token) || numberOf(token) != null)) return false
  const counted = wanted.map((alias) => titleNumbers(alias)?.filter((number) => !isYear(number)))
  if (!counted.some((aliasNumbers) => aliasNumbers?.length)) return false
  return !counted.some((aliasNumbers) => aliasNumbers?.length && sameNumbers(sequels, aliasNumbers))
}

/**
 * Confidence that one provider title identifies one of the media's known titles.
 *
 * Search providers often return fuzzy results. A single shared word is not identity: AniDB returned
 * "Jubei-chan ... Lovely Eyepatch" for "Lovely Day ..." and the previous matcher accepted it solely
 * because both contained "Lovely". Compare each alias independently, require substantial coverage
 * on BOTH sides, and reject asymmetric production markers/numbers (movie, season 2, OVA, etc.).
 */
export function searchTitleScore(candidate: string, titles: string[]): number {
  const candidateNormalized = normalizeSearchTitle(candidate)
  const candidateWords = searchTitleWords(candidate)
  if (!candidateNormalized || !candidateWords.length) return 0
  const candidateNumbers = titleNumbers(candidate)

  let best = 0
  for (const wanted of titles) {
    const wantedNormalized = normalizeSearchTitle(wanted)
    const wantedWords = searchTitleWords(wanted)
    if (!wantedNormalized || !wantedWords.length) continue
    // A sequel's number tells it from the title it continues, however it is written ("Part Two",
    // "Part 2", "Part II"). Where both count with numbers they have to be the same ones: "Dune:
    // Part Two" is not "Dune: Part Three", a film not out yet, nor "Mob Psycho 100" its second
    // season. A number only one side has says nothing: sites number seasons the title itself does
    // not ("Railgun 3" for "Railgun T").
    const wantedNumbers = titleNumbers(wanted)
    if (candidateNumbers?.length && wantedNumbers?.length && !sameNumbers(candidateNumbers, wantedNumbers)) continue

    // Exact provider title (or exact meaningful words with harmless "(Dub)"/"(TV)" noise) wins.
    if (candidateNormalized === wantedNormalized || sameWords(candidateWords, wantedWords)) {
      best = Math.max(best, 1000)
      continue
    }

    const candidateSet = new Set(candidateWords)
    const wantedSet = new Set(wantedWords)
    const shared = [...candidateSet].filter((word) => wantedSet.has(word)).length
    if (shared < 2) continue

    // A marker or number on only one side usually denotes a different AniList production.
    const asymmetricMarker = [...new Set([...candidateSet, ...wantedSet])]
      .some((word) =>
        (IDENTITY_MARKERS.has(word) || /^\d+$/.test(word))
        && candidateSet.has(word) !== wantedSet.has(word),
      )
    if (asymmetricMarker) continue

    const wantedCoverage = shared / wantedSet.size
    const candidateCoverage = shared / candidateSet.size
    if (wantedCoverage < 0.6 || candidateCoverage < 2 / 3) continue
    const dice = (2 * shared) / (wantedSet.size + candidateSet.size)
    best = Math.max(best, Math.round(dice * 100) + shared)
  }
  return best
}

/** Pick the strongest CONFIDENT result. Results with only a vague overlap are rejected. */
export function pickSearchResult(results: SnSearchResult[], titles: string[]): SnSearchResult | undefined {
  let best: SnSearchResult | undefined
  let bestScore = 0
  for (const r of results) {
    const score = searchTitleScore(r.title ?? '', titles)
    if (score > bestScore) { bestScore = score; best = r }
  }
  return bestScore > 0 ? best : undefined
}

/** Provider-facing query order: primary title first, then unique aliases only when it misses. */
export function searchQueries(titles: string[]): string[] {
  const seen = new Set<string>()
  return titles.filter((candidate) => {
    const key = normalizeSearchTitle(candidate)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The picker header is the requested AniList media; each row must name the provider match instead
 * of laundering it through the requested title. */
export function providerEpisodeLabel(matchedTitle: string, episode: number, episodeTitle?: string): string {
  const epName = episodeTitle?.trim()
  const hasRealTitle = !!epName
    && normalizeSearchTitle(epName) !== `episode ${episode}`
    && epName !== String(episode)
  return `${matchedTitle.trim()} — Episode ${episode}${hasRealTitle ? ` · ${epName}` : ''}`
}

/** Find the episode entry whose number equals the requested episode. */
export function pickEpisode(eps: SnEpisode[], episode: number): SnEpisode | undefined {
  return eps.find((e) => e.number === episode)
}

/** The episode a JVM catalog title already carries for `episode`, in the shape the JVM bridge's
 *  findEpisodeServer expects — or null when this is not that case.
 *
 *  A title opened from an Aniyomi catalog holds the exact episode objects its source's own detail
 *  page produced (videosOf in catalog/providers/jvm.ts). Running search → getDetail for it anyway
 *  cost two hops on the single serialized bridge lane, each 20s-capped, plus a title re-validation
 *  of a match that was never in doubt. The catalog id and video ids are decoded here rather than
 *  through the provider module because the resolver has to stay importable with only the runtime
 *  mocked. Null falls through to the ordinary search path, which is also how an episode that aired
 *  after the detail page was cached still resolves. */
function jvmCatalogEpisode(
  media: Media, extId: string, episode: number,
): { episode: SnEpisode; matchedTitle: string } | null {
  if (media.catalog?.provider !== 'jvm') return null
  let identity: unknown
  try { identity = JSON.parse(decodeURIComponent(media.catalog.id)) } catch { return null }
  if (!Array.isArray(identity) || identity.length !== 4 || identity.some((part) => typeof part !== 'string')) return null
  const [sourceId, , title] = identity as string[]
  if (sourceId !== extId || !title) return null
  const video = media.videos?.find((candidate) => candidate.number === episode)
  if (!video?.id) return null
  let ref: { url?: unknown; name?: unknown } | null
  try { ref = JSON.parse(video.id) } catch { return null }
  if (typeof ref?.url !== 'string' || !ref.url) return null
  const uploaded = video.released ? Date.parse(video.released) : Number.NaN
  // JSON.stringify drops undefined members, so an annotation the catalog never had stays absent.
  const id = JSON.stringify({
    url: ref.url,
    name: typeof ref.name === 'string' ? ref.name : video.title ?? '',
    episode_number: video.number,
    scanlator: video.group,
    date_upload: Number.isFinite(uploaded) ? uploaded : undefined,
    fillermark: video.filler,
    summary: video.overview,
    preview_url: video.thumbnail,
  })
  return {
    episode: { id, number: episode, url: ref.url, title: video.title, sourceTitle: title },
    matchedTitle: title,
  }
}

/** Map one VideoSource (+ its server headers) to a direct streaming Stream. */
export function videoSourceToStream(
  vs: SnVideoSource, server: string, headers: Record<string, string>, provider: string,
  epTitle?: string, audio?: 'sub' | 'dub', originId?: string, lang?: string, langMismatch?: boolean,
  preferredSubtitle?: string, sourceTitle?: string, upstreamRank?: number,
): Stream {
  const quality = vs.quality || 'auto'
  const kind = /m3u8|hls/i.test(vs.type ?? '') ? 'HLS' : 'MP4'
  const sourceServer = vs.server ?? server
  const mappedSubtitles = (vs.subtitles ?? []).map((s) => {
    const raw = s.language ?? s.lang ?? s.label
    const kind = s.kind === 'captions' ? 'captions' as const : s.kind === 'subtitles' ? 'subtitles' as const : undefined
    return {
      url: s.url,
      lang: trackLang(raw),
      title: kind === 'captions' ? 'CC' : (isBcp47Locale(raw) ? undefined : subtitleTitle(raw)),
      isDefault: s.isDefault ?? s.default ?? false,
      headers: s.headers,
      kind,
      switchUrl: s.switchUrl,
    }
  })
  // Providers frequently return English.vtt without marking it default. `sub-add auto` happens
  // after loadfile and mpv does not revisit slang selection for that new external track, so it
  // appears in the menu but stays off. Select the preferred matching sidecar when the provider did
  // not choose one itself; "none" remains an explicit request for no subtitles.
  if (preferredSubtitle && preferredSubtitle !== 'none' && !mappedSubtitles.some((s) => s.isDefault)) {
    const preferred = normalizeLang(preferredSubtitle)
    const match = mappedSubtitles.find((s) => normalizeLang(s.lang) === preferred || s.lang === preferredSubtitle)
    if (match) match.isDefault = true
  }
  const party = vs.share
    ? videoSourceToStream(
        { ...vs.share, share: undefined }, server, headers, provider, epTitle, audio, originId,
        lang, langMismatch, preferredSubtitle, sourceTitle, upstreamRank,
      )
    : undefined
  const comments = sourceComments(vs.izumi?.comments, provider)
  return {
    url: vs.url,
    // `⚡` marks it instant-cached (isCached) and the `· quality` token feeds resolutionOf's
    // badge. The picker's HEADING comes from __addonName, not this name — without it the row
    // rendered as a generic "Source" (name has no `[XX]` bracket for describe() to sniff).
    // The language badge is only present for a NON-preferred language, so a French or Italian
    // source is obvious before you play it instead of after the subtitles appear.
    // A provider with a single unnamed server reports it as "default" — printing that adds a token
    // that identifies nothing, so it is dropped and the row reads "⚡ Provider · 1080p".
    // The LANGUAGE is not encoded here: the picker renders `describe()`'s badges plus __addonName
    // and never shows `name`, which is why a language baked into this string was invisible.
    name: `⚡ ${provider}${sourceServer && sourceServer !== 'default' ? ` · ${sourceServer}` : ''} · ${quality}`,
    __stream: true,
    __hosted: vs.localServer || undefined,
    __manifest: kind === 'HLS' ? 'hls' : /dash|mpd/i.test(vs.type ?? '') ? 'dash' : undefined,
    __headers: vs.headers ?? headers,
    __audio: vs.audio ?? audio,
    __audioLang: vs.audioLang,
    __server: sourceServer && sourceServer !== 'default' ? sourceServer : undefined,
    __quality: quality,
    __subtitleMode: vs.subtitleMode,
    // Normalize the provider's subtitle shape: `language`/`lang`/`label` → lang, and carry
    // `isDefault` so the player auto-selects the intended track (both were being dropped).
    // `lang` is normalized to an ISO code because mpv's `slang` matches on codes — a raw provider
    // label like "wowmdildo {+Eternal Blizzard}" can never match, so the track loads but is never
    // auto-selected. The original label is kept as `title` for the track menu.
    __subtitles: mappedSubtitles,
    __audioTracks: (vs.audioTracks ?? []).map((track) => {
      const raw = track.language ?? track.lang ?? track.label
      return {
        url: track.url,
        lang: trackLang(raw),
        title: isBcp47Locale(raw) ? undefined : (track.title ?? track.label ?? subtitleTitle(raw)),
        headers: track.headers,
        switchUrl: track.switchUrl,
      }
    }),
    __lang: lang,
    __langMismatch: langMismatch,
    __addonName: provider,
    __sourceTitle: sourceTitle?.trim() || undefined,
    __origin: originId ? { kind: 'online-extension', id: originId, name: provider } : undefined,
    __evidence: upstreamRank == null ? undefined : { upstreamRank },
    __drm: parseStreamDrm(vs.drm),
    __previewUrl: vs.previewUrl,
    // The episode's own comments from the provider's site (`izumi.comments`), for the discussion panel.
    ...(comments ? { __comments: comments } : {}),
    __party: party ? {
      url: party.url,
      __headers: party.__headers,
      __drm: party.__drm,
      __subtitles: party.__subtitles,
      __audioTracks: party.__audioTracks,
      __previewUrl: party.__previewUrl,
      __audioLang: party.__audioLang,
    } : undefined,
    behaviorHints: { filename: epTitle?.trim() || `Direct ${kind}${sourceServer ? ` · ${sourceServer}` : ''}` },
  }
}

/** Resolve direct (non-debrid) streaming sources for an episode from every configured
 *  onlinestream-provider extension, in parallel. Best-effort: [] when none configured / all fail.
 *  Episode only (these providers are episode-indexed).
 *
 *  `onBatch` (optional) fires with each extension's rows AS IT SETTLES, matching the torrent wave
 *  (`queryExtensions`). Without it the whole wave was gated on the SLOWEST provider — and a wedged
 *  one costs the full 20s cap — so a provider that answered in 200ms still showed nothing until
 *  every other one had finished. */
export async function resolveOnlineStreams(
  media: Media, episode: number | undefined, onlyId?: string, onBatch?: (rs: Stream[]) => void,
  signal?: AbortSignal,
): Promise<Stream[]> {
  const requestedEpisode = episode
  if (episode == null && nuvioMediaType(media) !== 'movie') return []
  episode ??= 1
  const trace = currentResolveTrace(media.id, episode)
  // Superseded resolve (user already picked a source): issue NO hops — every scrape below spawns
  // worker HTTP that competes with the picked source's playback path. Checked again before each
  // hop tier, so an abort mid-wave stops the chain at the next boundary.
  if (signal?.aborted) return []
  providerProblems.set([])
  // Playback waits for a cold Aniyomi runtime rather than reporting "no sources" at the browse
  // deadline: the picker's own wave budget widens to match (play.ts), and the runtime's state is
  // shown there while it starts.
  const unordered = await runningStreamExtensions(onlyId, { jvmDeadlineMs: JVM_SOURCES_PLAY_DEADLINE_MS })
  if (!unordered.length) return []
  // A typical catalog is HALF non-English (Italian, German, French, Indonesian, …). Results are
  // emitted in extension order, and the picker's auto-select countdown takes the first row — so
  // without this a French provider silently wins the race and the episode plays with French subs.
  // Sort only; nothing is dropped, since a foreign provider is often the sole source for a show.
  // `sort` is stable, so providers within a rank keep their configured order.
  const languages = languagesForMedia(media)
  const subLang = languages.subtitle[0]
  const prefLang = !subLang || subLang === 'none' ? 'eng' : subLang
  // Drop providers whose language the user doesn't want BEFORE any query — a skipped provider
  // costs nothing, so this is the cheapest speed control as well as a relevance one.
  const allowedLangs = get(providerLanguages)
  const exts = [...unordered]
    .filter((e) => requestedEpisode != null || e.runtime === 'nuvio')
    .filter((e) => allowedByLanguage(e.lang, allowedLangs))
    .sort((a, b) => langRank(a.lang, prefLang) - langRank(b.lang, prefLang))
  if (!exts.length) return []
  // Lazy and shared: metadata mappings are only needed when a Nuvio provider is queried.
  let nuvioArgs: Promise<ReturnType<typeof nuvioQueryArgs>> | undefined
  const getNuvioArgs = () => nuvioArgs ??= (async () => {
    const anilistId = anilistIdOf(media)
    const mapped = anilistId
      ? await (await import('$lib/anizip')).getExtensionIds(anilistId, requestedEpisode).catch(() => ({}))
      : {}
    return nuvioQueryArgs(media, requestedEpisode, mapped)
  })()
  traceResolve(trace, 'online providers ready', {
    configured: unordered.length,
    queried: exts.map((extension) => extension.name),
    skippedByLanguage: unordered.length - exts.length,
  })
  const titles = sourceTitleAliases(media)
    .filter((t): t is string => !!t && t.length > 1)
  const queries = searchQueries(titles)
  // Providers commonly disambiguate remakes with a year and append the production type even when
  // AniList's title does not ("Fruits Basket (2019)", "Title OVA"). Treat those as known aliases,
  // while still rejecting a DIFFERENT year/type through searchTitleScore's asymmetric markers.
  const formatMarker = ({ MOVIE: 'Movie', OVA: 'OVA', ONA: 'ONA', SPECIAL: 'Special' } as Record<string, string>)[media.format ?? '']
  const identityTitles = titles.flatMap((knownTitle) => {
    const variants = [knownTitle]
    if (media.seasonYear) variants.push(`${knownTitle} ${media.seasonYear}`)
    if (formatMarker) variants.push(`${knownTitle} ${formatMarker}`)
    if (media.seasonYear && formatMarker) variants.push(`${knownTitle} ${formatMarker} ${media.seasonYear}`)
    return variants
  })
  const preferDub = normalizeLang(languages.audio[0]) === 'eng'
  // Search + resolve the requested episode for one sub/dub pass. null = no match this pass.
  // Both hops are memoized: neither the search nor the episode list depends on WHICH episode was
  // asked for, so re-running them per episode was pure waste — the dominant cost of opening the
  // picker on episode 2 of a binge.
  // Record once per provider: the first failure is the informative one, and a provider whose every
  // server fails would otherwise repeat the same line for each.
  const noteProblem = (ext: { id: string; name: string }, error: unknown) => {
    // An aborted bridged fetch is the resolve being superseded, not the provider misbehaving.
    if ((error as Error)?.name === 'AbortError') return
    const message = providerProblemText(error)
    if (!message) return
    providerProblems.update((all) =>
      all.some((p) => p.provider === ext.name) ? all : [...all, { provider: ext.name, message }])
  }
  const findEp = async (
    ext: (typeof exts)[number],
    dub: boolean,
  ): Promise<{ episode: SnEpisode; matchedTitle: string } | null> => {
    const catalogEpisode = jvmCatalogEpisode(media, ext.id, episode)
    if (catalogEpisode) {
      traceResolve(trace, 'online provider episode from catalog', { provider: ext.name, episode })
      return catalogEpisode
    }
    // Failure cooldown: memo deliberately does NOT cache a null (timed-out/errored) search, so a
    // dead provider used to re-pay its full serial alias sweep — each query up to the 20s cap — on
    // EVERY episode transition. A provider whose searches all failed for this title sits out for a
    // while instead; a provider that merely doesn't CARRY the title is unaffected (empty arrays
    // memo-cache normally).
    const failKey = `${ext.id}|${media.id}`
    const failedAt = searchFailures.get(failKey)
    if (failedAt && Date.now() - failedAt < SEARCH_FAILURE_COOLDOWN_MS) return null
    let best: SnSearchResult | undefined
    let sawFailure = false
    let sawAnswer = false
    // Most providers match the primary title, so this is still one request in the normal case.
    // Only a failed/weak match falls back through the media's romaji, English and synonym titles.
    // The sweep is capped: aliases are ordered closest-to-canonical first, and a provider that
    // matched none of the first few will not match the tenth — while a dead provider would burn
    // its 20s timeout PER alias, serially.
    for (const query of queries.slice(0, MAX_SEARCH_ALIASES)) {
      if (signal?.aborted) return null
      const searchStartedAt = performance.now()
      traceResolve(trace, 'online provider search start', {
        provider: ext.name, audio: dub ? 'dub' : 'sub', aliasAttempt: queries.indexOf(query) + 1,
      })
      const results = await memo(
        `search|${ext.id}|${dub}|${JSON.stringify(query)}|${media.seasonYear ?? ''}`,
        () => ext.call('search', { query, dub, year: media.seasonYear ?? undefined })
          .catch((error: unknown) => { noteProblem(ext, error); return null }),
        cacheableList,
      ) as SnSearchResult[] | null
      traceResolve(trace, 'online provider search finish', {
        provider: ext.name,
        audio: dub ? 'dub' : 'sub',
        durationMs: Math.round(performance.now() - searchStartedAt),
        answers: results?.length ?? 0,
        failed: results === null,
      })
      if (results === null) sawFailure = true
      else sawAnswer = true
      best = pickSearchResult(results ?? [], identityTitles)
      if (best) break
    }
    if (!best) {
      // An abort mid-sweep makes the "every search failed" signal a lie — the provider was cut
      // off, not dead — and would mute it for the whole cooldown on the next picker open.
      if (sawFailure && !sawAnswer && !signal?.aborted) noteSearchFailure(failKey)
      return null
    }
    searchFailures.delete(failKey)
    const episodesStartedAt = performance.now()
    traceResolve(trace, 'online provider episode list start', { provider: ext.name })
    const episodeCacheKey = `episodes|${ext.id}|${best.id}`
    const loadEpisodes = () =>
      // Where a login-gated source fails: the detail page is what fetches the episode list, so this
      // is the catch that carries "please log in to google drive through webview".
      ext.call('findEpisodes', best.id).catch((error: unknown) => { noteProblem(ext, error); return null })
    let eps = await memo(
      episodeCacheKey,
      loadEpisodes,
      cacheableList,
    ) as SnEpisode[] | null
    traceResolve(trace, 'online provider episode list finish', {
      provider: ext.name,
      durationMs: Math.round(performance.now() - episodesStartedAt),
      episodes: eps?.length ?? 0,
      failed: eps === null,
    })
    let matchedEpisode = pickEpisode(eps ?? [], episode)
    if (!matchedEpisode && eps !== null && !signal?.aborted) {
      traceResolve(trace, 'online provider episode list refresh', {
        provider: ext.name,
        missingEpisode: episode,
      })
      // Keep this separate from the normal memo: replacing the complete list with a transient
      // provider miss would make earlier episodes disappear too. Dub/sub passes share this refresh
      // key, so only one worker/network call is made for the missing episode.
      eps = await memo(
        `${episodeCacheKey}|missing:${episode}`,
        loadEpisodes,
        cacheableList,
        MISSING_EPISODE_REFRESH_MS,
      ) as SnEpisode[] | null
      matchedEpisode = pickEpisode(eps ?? [], episode)
    }
    if (!matchedEpisode) return null
    // JVM detail pages expose their canonical title. Validate that too: a fuzzy search result can
    // redirect, and resolving video after that redirect would bind the right episode NUMBER to the
    // wrong production.
    const matchedTitle = matchedEpisode.sourceTitle?.trim() || best.title?.trim()
    if (!matchedTitle || searchTitleScore(matchedTitle, identityTitles) === 0) return null
    return { episode: matchedEpisode, matchedTitle }
  }
  const per = await Promise.all(exts.map(async (ext): Promise<Stream[]> => {
    if (signal?.aborted) return []
    const providerStartedAt = performance.now()
    traceResolve(trace, 'online provider start', { provider: ext.name, language: ext.lang })
    try {
      if (ext.runtime === 'nuvio') {
        if (ext.supportedTypes && !ext.supportedTypes.includes(nuvioMediaType(media))) return []
        const args = await getNuvioArgs()
        if (signal?.aborted) return []
        const result = await ext.call('getStreams', ...args)
        if (signal?.aborted) return []
        const seen = new Set<string>()
        const audioFilter = get(providerAudio)
        const type = nuvioMediaType(media)
        const year = media.startDate?.year ?? media.seasonYear ?? (Number(media.releaseDate?.slice(0, 4)) || undefined)
        const rows = nuvioVideoSources(result).flatMap(({ video, title, description }, index) => {
          if (audioFilter !== 'both' && video.audio && video.audio !== audioFilter) return []
          // Answered by id, a film is still searched for by title at the provider, which for one
          // that is not out yet answers with the films before it.
          if (type === 'movie' && title && namesAnotherProduction(title, titles, year)) return []
          // Header variants can represent different routes even when their URL is identical.
          const key = JSON.stringify([video.url, Object.entries(video.headers ?? {}).sort(), video.audio])
          if (seen.has(key)) return []
          seen.add(key)
          const row = videoSourceToStream(video, 'default', {}, ext.name,
            title, undefined, ext.id, ext.lang, !!ext.lang && !matchesPreferredLang(ext.lang, prefLang),
            subLang, titles[0], index)
          return [{ ...row, title, description, __logo: ext.icon }]
        })
        traceResolve(trace, 'online provider finish', { provider: ext.name, rows: rows.length,
          durationMs: Math.round(performance.now() - providerStartedAt) })
        if (rows.length) onBatch?.(rows)
        return rows
      }
      // Settings first: `supportsDub` decides whether a dub pass is worth running at all, so a
      // sub-only provider is never queried twice. Memoized because it never varies per episode and
      // was costing a serial worker round-trip before any network request could start.
      const settings = await memo(
        `settings|${ext.id}`,
        () => ext.call('getSettings').catch(() => null),
        (v) => v != null,
      ) as SnSettings | null
      traceResolve(trace, 'online provider settings ready', {
        provider: ext.name,
        servers: settings?.episodeServers?.length ?? 1,
        supportsDub: settings?.supportsDub,
        mixedAudio: settings?.returnsMixedAudio,
      })
      const servers = settings?.episodeServers?.length ? settings.episodeServers : ['default']
      // One audio flavour: search with the dub flag, resolve the episode, fan out over servers.
      // Callback delivery is provider-scoped rather than pass-scoped: a provider which ignores
      // the dub flag can return the same URL from both passes, and the picker must still see it
      // only once. The final return below is independently rebuilt in deterministic pass/server
      // order, so completion order never makes manual browsing jump around.
      const emittedUrls = new Set<string>()
      const emitProviderRows = (rows: Stream[]) => {
        if (!onBatch || !rows.length) return
        const fresh = rows.filter((row) => {
          if (!row.url || emittedUrls.has(row.url)) return false
          emittedUrls.add(row.url)
          return true
        })
        if (fresh.length) onBatch(fresh)
      }
      const resolvePass = async (dub: boolean): Promise<Stream[]> => {
      if (signal?.aborted) return []
      const match = await findEp(ext, dub)
      if (!match) return []
      const { episode: ep, matchedTitle } = match
      const audio: 'sub' | 'dub' = dub ? 'dub' : 'sub'
      // Aggregate EVERY server that returns sources (not first-server-wins) so the picker shows
      // all alternatives + a working fallback when one server's stream is dead. Dedupe by url.
      const out: Stream[] = []
      // The modal header names the requested anime. The row names the title the provider actually
      // matched, so a bad source can never masquerade as the requested show.
      const epLabel = providerEpisodeLabel(matchedTitle, episode, ep.title)
      // Servers were scraped one at a time, so this wave cost the SUM of every server's round-trip
      // — and it gates `resolving`, which gates the picker's auto-select countdown, so it delays
      // first frame for anyone with autoplay on. Run them with a small concurrency cap: bounded
      // because some embed hosts throttle parallel requests from one IP, and an unbounded fan-out
      // is a plausible rate-limit trigger. Results are collected in the original server order.
      const CONCURRENCY = 3
      const found: (SnEpisodeServer | null)[] = new Array(servers.length).fill(null)
      const foundRows: Stream[][] = new Array(servers.length).fill(null).map(() => [])
      let cursor = 0
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, servers.length) }, async () => {
        for (;;) {
          const idx = cursor++
          if (signal?.aborted || idx >= servers.length) return
          const serverStartedAt = performance.now()
          traceResolve(trace, 'online provider server start', {
            provider: ext.name, server: servers[idx], audio,
          })
          found[idx] = (await ext.call('findEpisodeServer', ep, servers[idx])
            .catch((error: unknown) => { noteProblem(ext, error); return null })) as SnEpisodeServer | null
          traceResolve(trace, 'online provider server finish', {
            provider: ext.name,
            server: servers[idx],
            audio,
            durationMs: Math.round(performance.now() - serverStartedAt),
            videoSources: found[idx]?.videoSources?.length ?? 0,
          })
          const resolved = found[idx]
          if (resolved?.videoSources?.length) {
            // Each carries the episode's page on the provider's site, for a plugin that brings comments.
            foundRows[idx] = withEpisodePage(shareComments(resolved.videoSources.map((vs, sourceIndex) => videoSourceToStream(
              vs,
              resolved.server ?? servers[idx],
              resolved.headers ?? {},
              ext.name,
              epLabel,
              audio,
              ext.id,
              ext.lang,
              !matchesPreferredLang(ext.lang, prefLang) && !!ext.lang,
              subLang,
              matchedTitle,
              // Preserve the configured server order even when server 3 answers before server 1.
              idx * 1_000 + sourceIndex,
            ))), ep.url)
            // Do not hold a good CDN URL behind the slowest embed host. The outer picker already
            // coalesces/ranks waves and holds a stable best candidate briefly before autoplay.
            emitProviderRows(foundRows[idx])
          }
        }
      }))
      for (const rows of foundRows) out.push(...rows)
        return out
      }
      // Run the audio flavours concurrently rather than dub-then-fallback, so a title that has BOTH
      // offers both instead of hiding one behind a global setting.
      const audioFilter = get(providerAudio)
      // Aniyomi getVideoList is already a mixed server/sub/dub response. One pass is enough; the
      // per-video title supplies the real audio flavour below, avoiding two identical expensive
      // extractor calls and two localhost proxy instances racing each other.
      const passes = settings?.returnsMixedAudio
        ? [false]
        : passesForAudio(dubPasses(settings?.supportsDub, preferDub), audioFilter)
      if (!passes.length) {
        traceResolve(trace, 'online provider skipped by audio filter', { provider: ext.name })
        return []
      }
      if (signal?.aborted) return []
      const results = await Promise.all(passes.map(resolvePass))
      // Dedupe across passes in pass order (preferred audio first). A provider that ignores the dub
      // flag returns the same URL for both passes; without this it would appear twice, once
      // mislabelled.
      const seen = new Set<string>()
      const rows: Stream[] = []
      for (const set of results) {
        for (const s of set) {
          if (!s.url || seen.has(s.url)) continue
          if (settings?.returnsMixedAudio && audioFilter !== 'both' && s.__audio !== audioFilter) continue
          seen.add(s.url)
          rows.push(s)
        }
      }
      // `resolvePass` emitted each server wave as it landed. `rows` remains the stable, complete
      // provider result returned to non-interactive callers and used by the final aggregate.
      traceResolve(trace, 'online provider finish', {
        provider: ext.name,
        durationMs: Math.round(performance.now() - providerStartedAt),
        rows: rows.length,
      })
      return shareComments(rows)
    }
    catch (error) {
      noteProblem(ext, error)
      traceResolveError(trace, 'online provider failed', error, {
        provider: ext.name,
        durationMs: Math.round(performance.now() - providerStartedAt),
      })
      return []
    }
  }))
  return per.flat()
}
