import { get } from 'svelte/store'
import { persisted } from 'svelte-persisted-store'
import { cancel, isPermissionGranted, requestPermission, Schedule, sendNotification } from '@tauri-apps/plugin-notification'
// durableHistory, NOT the merged view: incognito plays must not schedule OS notifications that
// name the show (and persist their ids) beyond the session.
import { durableHistory, type HistoryEntry } from '$lib/player/history'
import { title } from '$lib/anilist/media'
import type { Media } from '$lib/anilist/types'
import type { MySets } from '$lib/anilist/my-shows'
import { anilistUser } from '$lib/anilist/account'
import { anilistUserName, malUser } from '$lib/trackers/config'
import {
  airingNotificationMuted,
  airingNotificationPlanningList,
  airingNotifications,
  airingNotificationLeadMinutes,
  airingNotificationWatchingList,
  scheduledAiringNotificationIds,
} from '$lib/settings/ui'

export interface AiringNotification {
  id: number
  at: number
  mediaId: number
  episode: number
  title: string
}

export type AiringNode = { episode: number; airingAt: number }

/** One title's upcoming episodes as AniList last reported them. */
export interface AiringCacheEntry { title: string; nodes: AiringNode[] }

/** The viewer's tracker lists and the air times of the titles on them, from the last tracker read
 *  (see airing-refresh). Saved, so the plan is complete the moment izumi starts, offline or not.
 *  `owner` is the tracker account they were read for: the lists of one profile must never notify
 *  while another is active. */
export interface AiringCache {
  fetchedAt: number
  owner: string
  /** AniList media ids. */
  watching: number[]
  planning: number[]
  /** Dropping a show is a tracker edit: a title played once here would otherwise keep notifying. */
  dropped: number[]
  entries: Record<number, AiringCacheEntry>
}

export const airingCache = persisted<AiringCache>('airing-notification-schedule', {
  fetchedAt: 0, owner: '', watching: [], planning: [], dropped: [], entries: {},
})

/** How far ahead episodes are scheduled. */
export const AIRING_HORIZON_MS = 60 * 24 * 60 * 60 * 1000

/** Stable positive i32 identifier used to replace/cancel the same episode across launches. */
export function airingNotificationId(mediaId: number, episode: number): number {
  let hash = 0x811c9dc5
  for (const byte of `${mediaId}:${episode}`) {
    hash ^= byte.charCodeAt(0)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash & 0x7fffffff
}

/** The AniList handle whose lists are read: the read-only viewer name, or else the linked account. */
export function trackerHandle(): string {
  return get(anilistUserName) || get(anilistUser)
}

/** The trackers the saved lists belong to. The active profile's AniList and MAL accounts together
 *  tell one viewer from another; a profile with neither reads as '|'. */
export function airingOwner(): string {
  return `${trackerHandle()}|${get(malUser)}`
}

/** A saved title as the plan takes it. A Planning-only title notifies for its premiere alone. */
export type PlanEntry = AiringCacheEntry & { premiereOnly?: boolean }

export interface PlanExtra {
  /** Fresh air times by AniList id: the titles on the tracker lists the viewer opted into. */
  entries?: Record<number, PlanEntry>
  muted?: Record<number, boolean>
  dropped?: number[]
}

/** Notifications to schedule in the next 60 days. A title from local history uses the schedule
 *  captured when it was played, unless a tracker read has fresher times; a title on a tracker list
 *  that was never played here contributes its fresh times alone, and only its first episode when it
 *  is on the Planning list alone. Muted titles and ones on a tracker's Dropped list are left out. */
export function notificationPlan(
  history: Record<number, HistoryEntry>,
  now = Date.now(),
  leadMinutes = 0,
  extra: PlanExtra = {},
): AiringNotification[] {
  const earliest = now + 5_000
  const latest = now + AIRING_HORIZON_MS
  const seen = new Set<number>()
  const muted = extra.muted ?? {}
  const dropped = new Set(extra.dropped ?? [])
  const plan: AiringNotification[] = []
  const add = (mediaId: number, name: string, nodes: readonly AiringNode[] | undefined) => {
    if (muted[mediaId] || dropped.has(mediaId)) return
    for (const airing of nodes ?? []) {
      const at = airing.airingAt * 1000 - Math.max(0, leadMinutes) * 60_000
      const id = airingNotificationId(mediaId, airing.episode)
      if (at < earliest || at > latest || seen.has(id)) continue
      seen.add(id)
      plan.push({ id, at, mediaId, episode: airing.episode, title: name })
    }
  }
  const played = new Set<number>()
  for (const entry of Object.values(history)) {
    const id = entry.media.id
    played.add(id)
    const fresh = extra.entries?.[id]
    add(id, fresh?.title ?? title(entry.media), fresh?.nodes ?? entry.media.airingSchedule?.nodes)
  }
  for (const [key, fresh] of Object.entries(extra.entries ?? {})) {
    const id = Number(key)
    // The Planning setting promises "starts airing": a show already mid-season must not alert weekly.
    if (!played.has(id)) add(id, fresh.title, fresh.premiereOnly ? fresh.nodes.filter((node) => node.episode === 1) : fresh.nodes)
  }
  return plan.sort((a, b) => a.at - b.at)
}

/** The saved titles the two list switches ask for, by id. Nothing while both are off (the default),
 *  or while the lists belong to another tracker account than the active one. A title the Planning
 *  switch alone brings in is marked `premiereOnly`. */
export function selectedAiringEntries(cache: AiringCache, watching: boolean, planning: boolean, owner: string): Record<number, PlanEntry> {
  const out: Record<number, PlanEntry> = {}
  if ((!watching && !planning) || cache.owner !== owner) return out
  const full = new Set(watching ? cache.watching : [])
  for (const id of [...full, ...(planning ? cache.planning : [])]) {
    if (out[id] === undefined && cache.entries[id]) out[id] = full.has(id) ? cache.entries[id] : { ...cache.entries[id], premiereOnly: true }
  }
  return out
}

type AiringMedia = {
  id: number
  title: { romaji?: string | null; english?: string | null; native?: string | null; userPreferred?: string | null } | null
  airingSchedule?: { nodes?: (AiringNode | null)[] | null } | null
}

/** AniList's answer reduced to what the plan needs. Only episodes inside the horizon are kept: a
 *  long-running show would otherwise store two years of air times for sixty days of alerts. */
export function toAiringEntries(media: readonly AiringMedia[], now = Date.now()): Record<number, AiringCacheEntry> {
  const out: Record<number, AiringCacheEntry> = {}
  for (const item of media) {
    const nodes = (item.airingSchedule?.nodes ?? []).filter((node): node is AiringNode =>
      !!node && typeof node.airingAt === 'number' && node.airingAt * 1000 >= now && node.airingAt * 1000 <= now + AIRING_HORIZON_MS)
    if (item.id && nodes.length) out[item.id] = { title: title({ title: item.title ?? {} } as unknown as Media), nodes }
  }
  return out
}

/** The list memberships as AniList ids. AniList, Kitsu and Simkl lists already are; MAL-only
 *  titles go through `malToAni`, which the caller leaves out when the id map is not loaded. */
export function trackerIds(
  sets: Pick<MySets, 'aniWatching' | 'aniPlanning' | 'aniDropped' | 'malWatching' | 'malPlanning' | 'malDropped'>,
  malToAni: (malId: number) => number | undefined,
): { watching: number[]; planning: number[]; dropped: number[] } {
  const ids = (ours: Set<number>, mal: Set<number>) =>
    [...new Set([...ours, ...[...mal].flatMap((id) => malToAni(id) ?? [])])]
  return {
    watching: ids(sets.aniWatching, sets.malWatching),
    planning: ids(sets.aniPlanning, sets.malPlanning),
    dropped: ids(sets.aniDropped, sets.malDropped),
  }
}

/** Under the title: with a lead the episode is still ahead, so it names the time in the viewer's
 *  own zone; without one the notification fires as the episode is out. */
export function airingBody(airingAt: number, leadMinutes: number): string {
  if (!leadMinutes) return 'Just aired'
  const when = new Date(airingAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  return `Airs ${when}`
}

/** Mute or unmute one title. */
export function setAiringMuted(mediaId: number, muted: boolean) {
  airingNotificationMuted.update((all) => {
    const next = { ...all }
    if (muted) next[mediaId] = true
    else delete next[mediaId]
    return next
  })
}

export async function setAiringNotificationsEnabled(enabled: boolean): Promise<boolean> {
  if (!enabled) { airingNotifications.set(false); return true }
  let granted = await isPermissionGranted().catch(() => false)
  if (!granted) granted = await requestPermission().then((permission) => permission === 'granted').catch(() => false)
  airingNotifications.set(granted)
  return granted
}

let started = false
export function initAiringNotifications(): () => void {
  if (started) return () => {}
  started = true
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0

  const sync = async () => {
    const mine = ++generation
    const previous = get(scheduledAiringNotificationIds)
    if (previous.length) await cancel(previous).catch(() => {})
    if (mine !== generation) return
    if (!get(airingNotifications) || !(await isPermissionGranted().catch(() => false))) {
      scheduledAiringNotificationIds.set([])
      return
    }
    const leadMinutes = get(airingNotificationLeadMinutes)
    const cache = get(airingCache)
    const plan = notificationPlan(get(durableHistory), Date.now(), leadMinutes, {
      entries: selectedAiringEntries(cache, get(airingNotificationWatchingList), get(airingNotificationPlanningList), airingOwner()),
      muted: get(airingNotificationMuted),
      dropped: cache.owner === airingOwner() ? cache.dropped : [],
    })
    for (const item of plan) {
      sendNotification({
        id: item.id,
        title: `${item.title} · Episode ${item.episode}`,
        body: airingBody(item.at + leadMinutes * 60_000, leadMinutes),
        schedule: Schedule.at(new Date(item.at)),
        group: 'airing',
        extra: { mediaId: item.mediaId, episode: item.episode },
      })
    }
    if (mine === generation) scheduledAiringNotificationIds.set(plan.map((item) => item.id))
  }
  const queue = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => void sync(), 250) }
  // The plan is always rebuilt from the saved tracker read. The read itself runs in the background
  // and lands through the store; it does nothing until a list switch is on, and at most twice a day.
  const refresh = () => {
    void import('./airing-refresh').then((m) => m.refreshAiringCache()).catch(() => {})
  }
  const kick = () => { queue(); refresh() }
  const hourly = setInterval(kick, 60 * 60 * 1000)
  const unsubscribers = [
    airingNotifications.subscribe(kick),
    airingNotificationLeadMinutes.subscribe(queue),
    airingNotificationWatchingList.subscribe(kick),
    airingNotificationPlanningList.subscribe(kick),
    airingNotificationMuted.subscribe(queue),
    durableHistory.subscribe(queue),
    airingCache.subscribe(queue),
  ]
  return () => {
    started = false
    generation++
    if (timer) clearTimeout(timer)
    clearInterval(hourly)
    for (const unsubscribe of unsubscribers) unsubscribe()
  }
}
