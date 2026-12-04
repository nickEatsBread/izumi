import { persisted } from 'svelte-persisted-store'
import { writable, get, type Writable } from 'svelte/store'
import type { Media } from '$lib/anilist/types'
import type { Stream } from '$lib/stremio/parse'
import type { ContinueHint } from '$lib/stremio/play'

// Downloads data + read accessors ONLY (no play.ts import) so play.ts can check for
// a local file without a circular import. The queue/actions live in store.ts.

export type DlStatus = 'queued' | 'downloading' | 'paused' | 'done' | 'error'
export interface DownloadPreferences {
  quality?: '2160' | '1080' | '720' | '480' | 'any'
  cachedOnly?: boolean
  audio?: 'any' | 'sub' | 'dub'
  codec?: 'any' | 'h264' | 'h265' | 'av1'
  /** Internal: reacquire a temporary DRM license from the same source as the saved media. */
  sourceOriginId?: string
  /** The release the user chose for the first episode of a multi-episode download; the others
   *  follow it (its pack, release group or source) the way a binge does. */
  release?: ContinueHint
}
export interface DownloadItem {
  id: string
  mediaId: number
  episode: number
  title: string
  poster?: string
  filename?: string
  path?: string
  url?: string
  /** Which engine is fetching this item. Absent on items queued by older builds, which were all
   *  HTTP (debrid) downloads — pause/cancel must keep routing those to the HTTP job.
   *  `drm-local`: a protected episode saved by izumi's own Widevine module: `path` is its folder of
   *  clear files. `drm`: protected segments decrypted with a bundled device into one clear local
   *  file. Neither needs a CDM or a licence at playback. */
  kind?: 'http' | 'torrent' | 'shaka' | 'drm-local' | 'drm'
  /** Shaka's IndexedDB manifest URI for adaptive/DRM offline playback. */
  offlineUri?: string
  drmKeySystem?: string
  requiresOnlineLicense?: boolean
  sourceOriginId?: string
  infoHash?: string
  provider?: string
  quality?: string
  bytes: number // total size
  downloaded: number
  status: DlStatus
  error?: string
  addedAt: number
  completedAt?: number
  preferences?: DownloadPreferences
  ruleId?: string
  /** The stream this download saves: the one the user chose, else the one its first run picked.
   *  A resume, retry or restart fetches it again, so the partial data on disk stays one file. */
  source?: Stream
  /** Taken off the Downloads list by Clear finished. The file stays on this device: it still plays
   *  offline and shows in the offline library. */
  cleared?: boolean
}

/** Persisted map keyed by `<mediaId>:<episode>`. */
const stored = persisted<Record<string, DownloadItem>>('downloads', {})

type Progress = Pick<DownloadItem, 'downloaded' | 'bytes'>
/** How long a download's progress may stay out of storage. It arrives several times a second per
 *  item, and every tick used to re-serialise the whole list (each item with the stream it saves)
 *  into localStorage, for as long as a download ran. */
const PROGRESS_FLUSH_MS = 2_000
let items: Record<string, DownloadItem> = {}
let pending: Record<string, Progress> = {}
const flushedAt = new Map<string, number>()
const listeners = new Set<(value: Record<string, DownloadItem>) => void>()

const withPending = (list: Record<string, DownloadItem>): Record<string, DownloadItem> => {
  const merged = { ...list }
  for (const id of Object.keys(pending)) if (merged[id]) merged[id] = { ...merged[id], ...pending[id] }
  return merged
}
const publish = () => {
  const value = withPending(items)
  for (const listener of listeners) listener(value)
}
// The stored list's first reading arrives here synchronously, before anything can subscribe below.
stored.subscribe((next) => {
  // An item the stored list replaced or dropped takes no pending progress with it.
  for (const id of Object.keys(pending)) if (next[id] !== items[id]) delete pending[id]
  items = next
  publish()
})

/** The download list as this session sees it: the stored list with the progress of the items being
 *  fetched laid over it. Reads see live progress; writes go to storage. */
export const downloads: Writable<Record<string, DownloadItem>> = {
  subscribe(run) { listeners.add(run); run(withPending(items)); return () => { listeners.delete(run) } },
  set: (value) => stored.set(value),
  update: (fn) => stored.update(fn),
}
/** Live download speed (bytes/s) by id — not persisted. */
export const speeds = writable<Record<string, number>>({})

/** Series info snapshot per downloaded mediaId, persisted so the Downloads page +
 *  OFFLINE playback have title/cover/episode-count/ids without a network fetch. */
export const downloadedMedia = persisted<Record<number, Media>>('downloaded-media', {})
export const getDownloadedMedia = (mediaId: number): Media | undefined => get(downloadedMedia)[mediaId]
export function setDownloadedMedia(m: Media) {
  // Store only the fields offline playback + the downloads UI need (keeps localStorage
  // small — drops relations/description/etc).
  const lite = {
    id: m.id, idMal: m.idMal, title: m.title, format: m.format, status: m.status,
    episodes: m.episodes, duration: m.duration, averageScore: m.averageScore, genres: m.genres,
    startDate: m.startDate, coverImage: m.coverImage, bannerImage: m.bannerImage,
    nextAiringEpisode: m.nextAiringEpisode, season: m.season, seasonYear: m.seasonYear,
    // Source matching uses alternate titles and the main studio. Persist them so starting or
    // resuming a download never has to refetch AniList merely to rediscover data we already had.
    synonyms: m.synonyms, studios: m.studios,
    // Keep the airing schedule: OVA/ONA/adult titles have episodes + nextAiringEpisode both null,
    // and their ONLY episode-count signal is airingSchedule.nodes. Without it totalEpisodes()=0
    // OFFLINE → the detail page shows "Episodes TBA" with zero rows even for downloaded episodes
    // (the exact bug offline mode exists to fix). Mirrors mediaSnapshot() in player/history.ts.
    airingSchedule: m.airingSchedule,
    // A catalog title (a source's own, say) is found again by its catalog identity and its episodes'
    // ids: its negative id is a hash no metadata service can look up.
    catalog: m.catalog,
    videos: m.videos?.map(({ id, number, season, episode, title, thumbnail }) => ({ id, number, season, episode, title, thumbnail })),
  } as Media
  downloadedMedia.update((d) => ({ ...d, [m.id]: lite }))
}

export const keyFor = (mediaId: number, ep: number | undefined) => `${mediaId}:${ep ?? 0}`
export const downloadOf = (mediaId: number, ep: number | undefined): DownloadItem | undefined =>
  get(downloads)[keyFor(mediaId, ep)]
export const hasDownload = (mediaId: number, ep: number | undefined) =>
  downloadOf(mediaId, ep)?.status === 'done'

const isProgress = (p: Partial<DownloadItem>) => Object.keys(p).every((field) => field === 'downloaded' || field === 'bytes')

export function setItem(id: string, p: Partial<DownloadItem>) {
  if (!items[id]) return
  if (isProgress(p) && Date.now() - (flushedAt.get(id) ?? 0) < PROGRESS_FLUSH_MS) {
    pending = { ...pending, [id]: { ...pending[id], ...p } }
    publish()
    return
  }
  // A change of state (or the timed flush) carries the progress so far into the stored item first,
  // so nothing the list shows ever moves backwards.
  const carried = pending[id]
  delete pending[id]
  stored.update((d) => ({ ...d, [id]: { ...d[id], ...carried, ...p } }))
  flushedAt.set(id, Date.now())
}
export function removeItem(id: string) {
  delete pending[id]
  flushedAt.delete(id)
  stored.update((d) => { const n = { ...d }; delete n[id]; return n })
}
export function setSpeed(id: string, v: number | undefined) {
  speeds.update((s) => { const n = { ...s }; if (v == null) delete n[id]; else n[id] = v; return n })
}
