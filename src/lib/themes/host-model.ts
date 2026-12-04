import { banner, cardCover, cover, format, season, status, title } from '$lib/anilist/media'
import type { Media } from '$lib/anilist/types'
import type { EpMeta } from '$lib/anizip/types'
import type { Pos } from '$lib/player/progress'
import { compactCountdown, longCountdown } from './countdown'
import { episodeCodeText, episodeNameText } from './episode-fields'
import type { DisplayModel } from './presentation'
import { airTime, scheduleItemLabel, type Airing } from '$lib/anilist/schedule'
import type { ScheduleBadge } from '$lib/anilist/my-shows'

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

/** The model of a host that has no theme template to feed. Nothing reads it (a ThemeNode mounts
 *  only under its template), so the host skips building one. */
export const NO_DISPLAY_MODEL = Object.freeze({}) as DisplayModel

function strip(value?: string): string {
  let sanitized = value ?? ''
  let previous: string
  do {
    previous = sanitized
    sanitized = sanitized.replace(/<[^>]*>/g, '')
  } while (sanitized !== previous)
  return sanitized.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim()
}

/** A title's average score out of ten with one decimal ("8.6"); nothing for an unscored title. */
export function seriesRatingText(media: Pick<Media, 'averageScore'>): string | undefined {
  return media.averageScore ? (media.averageScore / 10).toFixed(1) : undefined
}

/** A running time in words, as phone apps print it: "24 mins", "1 min", "1 hr", "1 hr 45 mins",
 *  "2 hrs". Nothing for a missing or non-positive length. */
export function durationLongText(minutes: number | null | undefined): string | undefined {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) return undefined
  const total = Math.round(minutes)
  const hours = Math.floor(total / 60)
  const rest = total % 60
  const mins = rest ? `${rest} ${rest === 1 ? 'min' : 'mins'}` : ''
  if (!hours) return mins
  return [`${hours} ${hours === 1 ? 'hr' : 'hrs'}`, mins].filter(Boolean).join(' ')
}

/** The first three characters' names, as a "Starring" line reads them ("Frieren, Fern, Stark"). The
 *  catalog lists main characters first. Nothing for a record without characters. */
export function starringText(media: Pick<Media, 'characters'>): string | undefined {
  const names = (media.characters?.edges ?? []).map((edge) => edge.node.name.full?.trim()).filter(Boolean).slice(0, 3)
  return names.length ? names.join(', ') : undefined
}

/** Every main studio, joined ("MADHOUSE, Studio X"); a provider's creator names when the record has
 *  no studios. Nothing when neither is known. */
export function creatorsText(media: Pick<Media, 'studios' | 'creators'>): string | undefined {
  const studios = (media.studios?.nodes ?? []).map((studio) => studio.name).filter(Boolean)
  const names = studios.length ? studios : media.creators ?? []
  return names.length ? names.join(', ') : undefined
}

/** The kind of title as streaming apps word it (`kind`): "Series" for TV, TV short and ONA, "Movie" for a
 *  film, "Special" for an OVA, a special or a music video. Nothing for a reading title or an unknown
 *  format. */
export function seriesKindText(format: string | null | undefined): string | undefined {
  switch (format) {
    case 'TV': case 'TV_SHORT': case 'ONA': return 'Series'
    case 'MOVIE': return 'Movie'
    case 'OVA': case 'SPECIAL': case 'MUSIC': return 'Special'
    default: return undefined
  }
}

const DAY = 86_400
// Sequel wording when the catalog record carries no usable relations (cards, search results and some
// backup catalogs send none). A bare 1 ("Season 1") is the first season, and the Roman numerals are
// case-sensitive so a lowercase " iv " in a title is not a sequel.
const SEQUEL_TITLE = /\b(season|part|cour)\s*(?!0*1\b)\d+\b|\b(?!0*1st\b)\d+(st|nd|rd|th)\s+season\b/i
const SEQUEL_ROMAN = /\s(II|III|IV)\b/

/** The freshness ribbon streaming apps put on fresh titles (API 6 `newBadge`): "New Season" for a sequel
 *  that started in the last 21 days, "New Series" / "New Movie" for anything else that started in the last
 *  30, else "New Episode" while a running series' weekly episode aired in the last 7 days (its next one is
 *  at most a week away, or at most a week overdue). Never "New Episode" for a film. Nothing otherwise,
 *  and nothing without dates. */
export function newBadgeText(media: Pick<Media, 'format' | 'status' | 'startDate' | 'nextAiringEpisode' | 'relations' | 'title'>, now = Date.now()): string | undefined {
  const seconds = Math.floor(now / 1000)
  const start = media.startDate
  const startedAt = start?.year && start.month && start.day ? Date.UTC(start.year, start.month - 1, start.day) / 1000 : undefined
  const age = startedAt !== undefined ? seconds - startedAt : undefined
  const movie = media.format === 'MOVIE'
  if (age !== undefined && age >= 0 && age <= 30 * DAY) {
    if (movie) return 'New Movie'
    const edges = media.relations?.edges
    const sequel = edges?.length
      ? edges.some((edge) => edge.relationType === 'PREQUEL' && (edge.node.type ?? 'ANIME') === 'ANIME')
      : [media.title?.romaji, media.title?.english].some((name) => !!name && (SEQUEL_TITLE.test(name) || SEQUEL_ROMAN.test(name)))
    if (!sequel) return 'New Series'
    if (age <= 21 * DAY) return 'New Season'
  }
  const next = media.nextAiringEpisode
  if (movie || media.status !== 'RELEASING' || !next || next.episode < 2) return undefined
  const left = next.airingAt ? next.airingAt - seconds : next.timeUntilAiring
  return left >= -7 * DAY && left <= 7 * DAY ? 'New Episode' : undefined
}

/** Shared host bindings so every surface formats score, duration and artwork the same way.
 *  `now` lets a live surface (the hero clock) re-derive the countdown without refetching. */
export function mediaDisplayModel(media: Media, extras: Partial<DisplayModel> = {}, coverWidth = 0, now = Date.now()): DisplayModel {
  const poster = extras.poster ?? ((coverWidth ? cardCover(media, coverWidth) : cover(media)) || undefined)
  const backdrop = extras.backdrop ?? (banner(media) || poster)
  const next = media.nextAiringEpisode
  const secondsLeft = next ? (next.airingAt ? next.airingAt - Math.floor(now / 1000) : next.timeUntilAiring) : undefined
  const airing = secondsLeft != null && secondsLeft > 0
  const aired = media.airedEpisodes ?? (next?.episode ? next.episode - 1 : media.status === 'FINISHED' ? media.episodes ?? undefined : undefined)
  const score = extras.score ?? (media.averageScore || undefined)
  // A source catalog's card can stand for one episode: its code, the time left and the progress.
  const card = media.sourceFacts?.card
  return {
    title: title(media),
    description: strip(media.description) || undefined,
    poster,
    backdrop,
    // The full-resolution portrait art: a host that looked up the TVDB poster passes it, every other
    // host binds the catalog cover at its largest size (never the card-sized one).
    posterHd: extras.posterHd ?? (cover(media) || poster),
    logo: extras.logo ?? media.logoImage ?? undefined,
    score,
    // The score alone ("81"), where `score` reads "81%".
    scoreValue: score != null ? String(score) : undefined,
    rating: seriesRatingText(media),
    format: format(media) || undefined,
    // "Series", "Movie" or "Special" (API 4), for a meta line that names the kind of title.
    kind: seriesKindText(media.format),
    // `year` is the season ("Fall 2023") for older templates; `startYear` is the year alone.
    year: season(media) || (media.startDate?.year ? String(media.startDate.year) : undefined),
    startYear: String(media.seasonYear ?? media.startDate?.year ?? '') || undefined,
    studio: media.studios?.nodes?.[0]?.name,
    // Every studio ("creators") and the first three characters ("starring"), for credit lines.
    creators: creatorsText(media),
    starring: starringText(media),
    season: season(media) || undefined,
    status: status(media) || undefined,
    genres: media.genres?.length ? media.genres.slice(0, 8).join(' · ') : undefined,
    genre: media.genres?.[0] || undefined,
    genre2: media.genres?.[1] || undefined,
    genre3: media.genres?.[2] || undefined,
    members: media.popularity ? compact.format(media.popularity) : undefined,
    episodeCount: media.episodes != null ? String(media.episodes) : undefined,
    // "1 Episode" / "12 Episodes" (API 6), so a template never writes "1 Episodes". Never for a
    // film, whose catalogs still count it as one episode.
    episodeCountLabel: media.episodes && media.format !== 'MOVIE' ? `${media.episodes} ${media.episodes === 1 ? 'Episode' : 'Episodes'}` : undefined,
    duration: media.duration || undefined,
    // An episode host passes its own runtime as `duration`; the long form follows it.
    durationLong: durationLongText(extras.duration || media.duration),
    source: media.source ? media.source.replace(/_/g, ' ').toLowerCase() : undefined,
    country: ({ JP: 'Japan', KR: 'South Korea', CN: 'China', TW: 'Taiwan', HK: 'Hong Kong', US: 'United States' } as Record<string, string>)[media.countryOfOrigin ?? ''] ?? media.countryOfOrigin,
    nextEpisode: next?.episode || undefined,
    airingIn: airing && secondsLeft != null ? compactCountdown(secondsLeft) : undefined,
    airingCountdown: airing && secondsLeft != null ? longCountdown(secondsLeft) : undefined,
    // The countdown has run out but the catalog has not moved on to a newer episode yet: the next
    // episode is due ("EP 13 SOON") rather than unknown.
    airingSoon: next?.episode && secondsLeft != null && secondsLeft <= 0 ? 'Soon' : undefined,
    // "New Episode", "New Season", "New Series" or "New Movie" (API 6) for a freshness ribbon.
    newBadge: newBadgeText(media, now),
    episodesAired: aired,
    ...(card ? {
      still: poster,
      episodeCode: card.label,
      timeLeft: card.remainingSec ? remainingText(card.remainingSec) : undefined,
      progress: card.progress !== undefined ? Math.round(card.progress * 100) : undefined,
    } : {}),
    ...extras,
  }
}

const remainingText = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))}m left`

const longDay = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })

/** An ISO day ("2026-09-16") in words in the viewer's locale ("16 September 2026"). */
export function longDayText(iso?: string): string | undefined {
  const day = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null
  if (!day) return undefined
  return longDay.format(new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))))
}

export function episodeDisplayModel(
  media: Media,
  ep: number,
  meta?: EpMeta,
  extras: Partial<DisplayModel> = {},
): DisplayModel {
  return mediaDisplayModel(media, {
    // An episode's `rating` is its own, never the series score: a template that shows it only when
    // present must stay empty for an unrated or unaired episode.
    rating: extras.rating,
    episodeTitle: extras.episodeTitle ?? meta?.title,
    // The title the host shows, when it is the episode's own (not an "Episode N" stand-in). A host
    // that hides the title (spoiler protection) passes `episodeName` itself, undefined included.
    episodeName: extras.episodeName ?? episodeNameText(ep, extras.episodeTitle ?? meta?.title),
    episodeNumber: ep,
    episodeNo: extras.episodeNo ?? String(ep),
    episodeCode: extras.episodeCode ?? episodeCodeText(ep, meta?.season, meta?.seasonEpisode),
    description: extras.description ?? (strip(meta?.overview) || undefined),
    // A runtime of 0 is unknown (a movie's single episode), never "0m".
    duration: extras.duration || meta?.runtime || media.duration || undefined,
    airDate: extras.airDate ?? meta?.airDate,
    airDateLong: extras.airDateLong ?? longDayText(extras.airDate ?? meta?.airDate),
    still: extras.still ?? meta?.image,
    ...extras,
  })
}

const LIST_STATUS: Record<ScheduleBadge, string> = { watched: 'Watched', watching: 'Watching', planning: 'Planning' }

/** API 8 `schedule.item`: one airing, with the viewer's tracking (`badge`) and the leading delay line.
 *  `airingIn` and `airingCountdown` count down to this airing and are absent once it has aired. */
export function airingDisplayModel(airing: Airing, badge?: ScheduleBadge | null, delay = '', now = Date.now()): DisplayModel {
  const secondsLeft = airing.airingAt - Math.floor(now / 1000)
  const coming = !airing.delayPlaceholder && secondsLeft > 0
  return mediaDisplayModel(airing.media, {
    episodeNumber: airing.episode,
    episodeNo: String(airing.episode),
    airingIn: coming ? compactCountdown(secondsLeft) : undefined,
    airingCountdown: coming ? longCountdown(secondsLeft) : undefined,
    airingSoon: undefined,
    airTime: airing.delayPlaceholder || airing.timeKnown === false ? undefined : airTime(airing.airingAt),
    airingLabel: scheduleItemLabel(airing),
    listStatus: badge ? LIST_STATUS[badge] : undefined,
    delay: delay || undefined,
  }, 0, now)
}

/** API 8 `loading.episode`: the title and the episode being opened. Without a record (an external or
 *  a direct link) the screen knows the name and art the opener passed. */
export function episodeLoadingModel(media: Media | undefined, episode: number | undefined, name = '', art = ''): DisplayModel {
  if (media) return episode != null ? episodeDisplayModel(media, episode) : mediaDisplayModel(media)
  return { ...(name ? { title: name } : {}), ...(art ? { backdrop: art } : {}) }
}

/** "21m left" for an episode that has been started; nothing before it starts, without a duration,
 *  or once its position was cleared. */
export function timeLeftLabel(position?: Pos): string | undefined {
  if (!position || position.cleared || !(position.dur > 0) || !(position.pos > 0)) return undefined
  return remainingText(position.dur - position.pos)
}
