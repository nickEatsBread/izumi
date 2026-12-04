import { phttp } from '$lib/net/http'
import { alignProviderEpisodes } from '$lib/stremio/episode-alignment'
import { get, set } from 'idb-keyval'
import type { AniZipResponse, EpMeta } from './types'

// AniZip episode titles use backticks in place of apostrophes ("I`m Luffy!") —
// normalize to a real apostrophe.
const cleanTitle = (t?: string) => t?.replace(/`/g, '’')

/** Convert a raw AniZip response into a `{ episodeNumber -> EpMeta }` map,
 *  dropping non-numeric keys (specials like `S1`). Season coordinates come back repaired where
 *  AniZip's date matching visibly slipped (see episode-alignment). */
export function parseEpisodes(res: AniZipResponse | undefined): Record<number, EpMeta> {
  const out: Record<number, EpMeta> = {}
  for (const [k, e] of Object.entries(alignProviderEpisodes(res?.episodes))) {
    const n = Number(k)
    if (!Number.isInteger(n)) continue
    out[n] = {
      image: e.image,
      title: cleanTitle(e.title?.en ?? e.title?.['x-jat']),
      rating: e.rating ? Number(e.rating) : undefined,
      overview: e.overview ?? e.summary,
      airDate: e.airDate,
      runtime: e.runtime ?? e.length,
      season: e.seasonNumber,
      seasonEpisode: e.episodeNumber,
      abs: e.absoluteEpisodeNumber,
    }
  }
  return out
}

/** AniZip can publish provisional scores before an episode has aired. Keep
 * those internal values out of the UI until the episode is actually playable. */
export function episodeRatingPercent(rating: number | undefined, released: boolean): number | undefined {
  return released && typeof rating === 'number' ? Math.round(rating * 10) : undefined
}

const key = (id: number) => `anizip-${id}`
const fetchedAtKey = (id: number) => `anizip-${id}-fetched-at`
const MISSING_TITLE_RETRY_MS = 60 * 60 * 1000
const EPISODE_META_REFRESH_MS = 24 * 60 * 60 * 1000

function hasEpisodeTitlesThrough(res: AniZipResponse, episode: number): boolean {
  for (let n = 1; n <= episode; n++) {
    const title = res.episodes?.[String(n)]?.title
    if (!(title?.en?.trim() || title?.['x-jat']?.trim())) return false
  }
  return true
}

/** Fetch (and idb-cache) the raw AniZip mappings response for an AniList id.
 *  Uses the Tauri HTTP plugin to avoid CORS/mixed-content issues. Reads the idb
 *  cache first; on a miss, fetches + caches. Best-effort: returns `undefined` on
 *  any error. Shared by both `getEpisodeMeta` and `getKitsuId` so they hit the
 *  same cache. */
// Only the NETWORK refresh is shared. Each caller still evaluates its own episode/title/freshness
// requirement against IDB first; keying the old whole-operation promise by those requirements
// allowed concurrent play setup to issue duplicate, byte-identical AniZip GETs for one title.
const networkInflight = new Map<number, Promise<AniZipResponse | undefined>>()

type Stored = [AniZipResponse | undefined, number | undefined]
/** What the database holds for one title, read once and then kept for the session. A record is large
 *  (every episode's titles, artwork and ids), and one resolve asked for it once per candidate stream
 *  that needed its ids, every read a structured clone of the whole thing; each Continue card read its
 *  own again whenever Home mounted. Only the most recent few titles are kept: a long session visits
 *  many. A refresh replaces the entry, so nothing here outlives what it wrote. */
const KEPT_TITLES = 32
const stored = new Map<number, Promise<Stored>>()

const remember = (anilistId: number, value: Promise<Stored>) => {
  stored.delete(anilistId)
  stored.set(anilistId, value)
  if (stored.size > KEPT_TITLES) {
    for (const oldest of stored.keys()) { stored.delete(oldest); break }
  }
}

const readStored = (anilistId: number): Promise<Stored> => {
  const kept = stored.get(anilistId)
  if (kept) { remember(anilistId, kept); return kept }
  const reading = Promise.all([get<AniZipResponse>(key(anilistId)), get<number>(fetchedAtKey(anilistId))])
  remember(anilistId, reading)
  // A read that fails is not kept: the next call tries the database again.
  void reading.catch(() => { if (stored.get(anilistId) === reading) stored.delete(anilistId) })
  return reading
}

/** Drops what this session kept of the stored records. */
export function forgetStoredAniZip(): void {
  stored.clear()
}

export function fetchAniZip(
  anilistId: number,
  wantEpisode?: number,
  requireTitlesThrough?: number,
  maxAgeMs?: number,
): Promise<AniZipResponse | undefined> {
  return fetchAniZipUncached(anilistId, wantEpisode, requireTitlesThrough, maxAgeMs)
}

function refreshAniZip(anilistId: number): Promise<AniZipResponse | undefined> {
  const running = networkInflight.get(anilistId)
  if (running) return running
  const promise = (async () => {
    try {
      const response = await phttp(`https://api.ani.zip/mappings?anilist_id=${anilistId}`)
      if (!response.ok) return undefined
      const fresh = (await response.json()) as AniZipResponse
      const now = Date.now()
      await Promise.all([
        set(key(anilistId), fresh),
        set(fetchedAtKey(anilistId), now),
      ])
      remember(anilistId, Promise.resolve([fresh, now]))
      return fresh
    } catch {
      return undefined
    }
  })().finally(() => networkInflight.delete(anilistId))
  networkInflight.set(anilistId, promise)
  return promise
}

async function fetchAniZipUncached(
  anilistId: number,
  wantEpisode?: number,
  requireTitlesThrough?: number,
  maxAgeMs?: number,
): Promise<AniZipResponse | undefined> {
  const [cached, fetchedAt] = await readStored(anilistId)
  // Refetch when a requested episode is newer than the cache, or when an old record has
  // artwork but is still missing titles for episodes the user has watched. Missing titles
  // get a one-hour retry cooldown so repeatedly opening a detail page stays cache-only.
  if (cached && (wantEpisode == null || cached.episodes?.[String(wantEpisode)])) {
    const titlesReady = requireTitlesThrough == null || hasEpisodeTitlesThrough(cached, requireTitlesThrough)
    const recentlyFetched = fetchedAt != null && Date.now() - fetchedAt < MISSING_TITLE_RETRY_MS
    const refreshDue = maxAgeMs != null && (fetchedAt == null || Date.now() - fetchedAt >= maxAgeMs)
    if ((titlesReady || recentlyFetched) && !refreshDue) return cached
  }
  return (await refreshAniZip(anilistId)) ?? cached
}

/** Per-episode metadata (thumbnail/title/rating) for an AniList id.
 *  Best-effort: returns `{}` on any error. */
export async function getEpisodeMeta(
  anilistId: number,
  watchedThrough?: number,
  onRefresh?: (meta: Record<number, EpMeta>) => void,
): Promise<Record<number, EpMeta>> {
  const requireTitlesThrough = watchedThrough && watchedThrough > 0 ? Math.floor(watchedThrough) : undefined
  // Render an existing cache immediately. Refreshing AniZip is useful for newly-aired episodes, but
  // it must never hold every thumbnail placeholder hostage while the network request completes.
  let cached: AniZipResponse | undefined
  try { cached = (await readStored(anilistId))[0] } catch { /* fall through to network */ }
  if (cached) {
    // The same record the refresh finds when it has nothing to do: no second publish then.
    void fetchAniZip(anilistId, undefined, requireTitlesThrough, EPISODE_META_REFRESH_MS)
      .then((fresh) => { if (fresh && fresh !== cached) onRefresh?.(parseEpisodes(fresh)) })
      .catch(() => {})
    return parseEpisodes(cached)
  }
  return parseEpisodes(await fetchAniZip(anilistId, undefined, requireTitlesThrough, EPISODE_META_REFRESH_MS))
}

/** The Kitsu id AniZip maps this AniList id to, if any. Used as a fallback when
 *  the Fribb id list misses. Reuses the same cache as `getEpisodeMeta`. */
export async function getKitsuId(anilistId: number): Promise<number | undefined> {
  const res = await fetchAniZip(anilistId)
  return res?.mappings?.kitsu_id
}

/** Production-specific ids for source extensions (some index by AniDB, others by TVDB).
 *  Resolved from the SAME AniZip response the season map uses, so no extra round-trip. Passing
 *  the AniDB anime id (+ absolute/season episode) lets an id-based extension resolve the RIGHT
 *  title and a freshly-aired episode with no dependency on the kitsu→imdb mapping having
 *  propagated (the reason the addon path misses new/ambiguous titles). Best-effort: `{}`. */
export interface ExtIds {
  anidbAid?: number
  anidbEid?: number // AniDB episode id
  tvdbId?: number // show id
  tvdbEId?: number // episode id
  tmdbId?: string
  imdbId?: string
  season?: number
  absoluteEpisodeNumber?: number
  episodeNumber?: number // per-season episode number (fallback when no absolute is mapped)
  // AniZip objects passed through to extensions (the SDK's TorrentQuery declares mappingsA/mappingsE
  // and some sources read production fields we don't distill). mappingsE carries the repaired
  // season numbers, so it agrees with the ids above.
  mappingsA?: Record<string, unknown>
  mappingsE?: Record<string, unknown>
}
export async function getExtensionIds(anilistId: number, episode?: number): Promise<ExtIds> {
  const res = await fetchAniZip(anilistId, episode)
  const m = res?.mappings
  const ep = episode != null ? alignProviderEpisodes(res?.episodes)[String(episode)] : undefined
  return {
    anidbAid: m?.anidb_id,
    anidbEid: ep?.anidbEid,
    tvdbId: m?.thetvdb_id,
    tvdbEId: ep?.tvdbId,
    tmdbId: m?.themoviedb_id ?? undefined,
    imdbId: m?.imdb_id ?? undefined,
    season: ep?.seasonNumber,
    absoluteEpisodeNumber: ep?.absoluteEpisodeNumber,
    episodeNumber: ep?.episodeNumber,
    mappingsA: (m as Record<string, unknown> | undefined) ?? undefined,
    mappingsE: (ep as Record<string, unknown> | undefined) ?? undefined,
  }
}

/** Compact `{ episode -> { season, abs } }` map used by the stream season-verifier.
 *  Torrentio numbers a Kitsu entry's episodes sequentially against TVDB and spills
 *  into the next season once an episode exceeds the mapped season's length; pairing
 *  the requested episode with its AniZip season/absolute number lets us de-rank any
 *  returned file whose parsed season/number disagrees. Best-effort: `{}` on error. */
export async function getEpisodeSeasonMap(anilistId: number): Promise<Record<number, { season?: number; abs?: number }>> {
  const m = parseEpisodes(await fetchAniZip(anilistId))
  const out: Record<number, { season?: number; abs?: number }> = {}
  for (const [k, e] of Object.entries(m)) out[Number(k)] = { season: e.season, abs: e.abs }
  return out
}
