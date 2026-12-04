import { gql } from '@urql/core'
import { get } from 'svelte/store'
import { anilist } from '$lib/anilist/client'
import { offlineMode } from '$lib/stores/offline'
import { airingNotificationPlanningList, airingNotifications, airingNotificationWatchingList } from '$lib/settings/ui'
import { airingCache, airingOwner, toAiringEntries, trackerHandle, trackerIds, type AiringCacheEntry } from './airing'

// One slim field set: the plan needs a title and upcoming air times, nothing else. `notYetAired`
// leaves out what has already been out, and 30 nodes is over seven months of a weekly show, far
// past the sixty days the plan schedules.
const AIRING_BY_IDS = gql`
  query AiringNotificationSchedule($ids: [Int]) {
    Page(page: 1, perPage: 50) {
      media(id_in: $ids, type: ANIME) {
        id
        title { romaji english native userPreferred }
        airingSchedule(notYetAired: true, perPage: 30) { nodes { episode airingAt } }
      }
    }
  }
`

/** How long a tracker read stays good. Air times move, but not hour to hour, and a read costs the
 *  same requests the Schedule page spends. */
export const AIRING_REFRESH_MS = 6 * 60 * 60 * 1000
const PAGE = 50 // AniList's page cap

/** Whether the saved lists are too old to trust, or were read for another tracker account. */
export function airingCacheDue(cache: { fetchedAt: number; owner: string }, owner: string, now = Date.now()): boolean {
  return cache.owner !== owner || now - cache.fetchedAt >= AIRING_REFRESH_MS
}

let refreshing: Promise<void> | null = null

/** Read the viewer's tracker lists and the air times of the titles on them into `airingCache`.
 *  Does nothing while alerts or both list switches are off, and no more often than AIRING_REFRESH_MS
 *  unless `force`. A read that fails leaves the saved one in place. */
export function refreshAiringCache(options: { force?: boolean } = {}): Promise<void> {
  if (refreshing) return refreshing
  if (get(offlineMode) || !get(airingNotifications)) return Promise.resolve()
  const watching = get(airingNotificationWatchingList)
  const planning = get(airingNotificationPlanningList)
  if (!watching && !planning) return Promise.resolve()
  if (!options.force && !airingCacheDue(get(airingCache), airingOwner())) return Promise.resolve()
  refreshing = read(watching, planning).finally(() => { refreshing = null })
  return refreshing
}

async function read(watching: boolean, planning: boolean): Promise<void> {
  // Settled before the slow reads: a profile switched to meanwhile must not get these lists.
  const owner = airingOwner()
  const handle = trackerHandle()
  // Heavy modules stay out of the startup graph: this runs a few times a day at most.
  const [{ loadMySets }, { cachedIndex, indexWithin, lookupAnilistByMal }] = await Promise.all([
    import('$lib/anilist/my-shows'), import('$lib/stremio/idmap'),
  ])
  const sets = await loadMySets(handle)
  // The id map is a multi-megabyte download that izumi warms at boot. Wait briefly for that one
  // rather than start another, and leave MAL-only titles out if it is not there.
  const malOnly = sets.malWatching.size + sets.malPlanning.size + sets.malDropped.size > 0
  const index = cachedIndex() ?? (malOnly ? await indexWithin(8_000).catch(() => null) : null)
  const ids = trackerIds(sets, (mal) => (index ? lookupAnilistByMal(index, mal) : undefined))
  const wanted = [...new Set([...ids.watching, ...ids.planning, ...ids.dropped])]
  const now = Date.now()
  const entries = await fetchAiringEntries(wanted, now)
  // Nothing answered: keep the saved lists rather than replace them with silence. Another profile
  // became active mid-read: drop them, the next refresh reads that profile's own.
  if (!entries || airingOwner() !== owner) return
  airingCache.set({
    fetchedAt: now, owner,
    watching: ids.watching, planning: ids.planning, dropped: ids.dropped, entries,
  })
}

/** Air times for any number of titles, 50 per request through the pooled client. Null when a
 *  request fails, so a rate limit or an outage never reads as "nothing is airing". */
async function fetchAiringEntries(ids: number[], now: number): Promise<Record<number, AiringCacheEntry> | null> {
  let out: Record<number, AiringCacheEntry> = {}
  for (let i = 0; i < ids.length; i += PAGE) {
    const result = await anilist
      .query(AIRING_BY_IDS, { ids: ids.slice(i, i + PAGE) }, { requestPolicy: 'network-only' })
      .toPromise()
    if (result.error) return null
    out = { ...out, ...toAiringEntries(result.data?.Page?.media ?? [], now) }
  }
  return out
}
