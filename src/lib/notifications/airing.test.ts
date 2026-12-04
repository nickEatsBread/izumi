import { describe, expect, it } from 'vitest'
import { get } from 'svelte/store'
import {
  AIRING_HORIZON_MS, airingBody, airingNotificationId, notificationPlan, selectedAiringEntries,
  setAiringMuted, toAiringEntries, trackerIds, type AiringCache, type AiringCacheEntry,
} from './airing'
import { airingNotificationMuted } from '$lib/settings/ui'

const now = 2_000_000_000_000
const day = 24 * 60 * 60 * 1000
/** A title played here, with the airing schedule as it was at the time. */
const played = (id: number, nodes: { episode: number; airingAt: number }[], name = `Show ${id}`) =>
  ({ media: { id, title: { english: name }, airingSchedule: { nodes } }, progress: 1, updatedAt: now }) as any
/** A tracker read's entry: episodes 1..n at the given times. */
const fresh = (title: string, ...airingAt: number[]): AiringCacheEntry =>
  ({ title, nodes: airingAt.map((at, i) => ({ episode: i + 1, airingAt: at / 1000 })) })

describe('airing notifications', () => {
  it('uses stable distinct positive ids', () => {
    expect(airingNotificationId(1, 2)).toBe(airingNotificationId(1, 2))
    expect(airingNotificationId(1, 2)).not.toBe(airingNotificationId(1, 3))
    expect(airingNotificationId(1, 2)).toBeGreaterThanOrEqual(0)
  })

  it('plans only future airings and applies the lead time', () => {
    const history = {
      7: {
        media: { id: 7, title: { english: 'Example' }, airingSchedule: { nodes: [
          { episode: 2, airingAt: (now - 1_000) / 1000 },
          { episode: 3, airingAt: (now + 3_600_000) / 1000 },
        ] } },
        progress: 1,
        updatedAt: now,
      },
    } as any
    expect(notificationPlan(history, now, 10)).toEqual([expect.objectContaining({ episode: 3, at: now + 3_000_000, title: 'Example' })])
  })

  it('covers a tracker title that was never played here, and only the lists switched on', () => {
    const cache: AiringCache = {
      fetchedAt: now, owner: '|', watching: [8], planning: [9], dropped: [],
      entries: { 8: fresh('Eight', now + day), 9: fresh('Nine', now + 2 * day) },
    }
    expect(Object.keys(selectedAiringEntries(cache, true, false, '|'))).toEqual(['8'])
    // Both off is the default: played titles only, exactly as before the switches existed.
    expect(selectedAiringEntries(cache, false, false, '|')).toEqual({})
    // The lists of another tracker account are never used.
    expect(selectedAiringEntries(cache, true, true, 'someone|')).toEqual({})

    const entries = selectedAiringEntries(cache, true, true, '|')
    const plan = notificationPlan({ 7: played(7, []) }, now, 0, { entries })
    expect(plan.map((item) => [item.mediaId, item.episode, item.at])).toEqual([[8, 1, now + day], [9, 1, now + 2 * day]])
  })

  it('alerts a Planning-only title for its premiere alone, and a Watching one for every episode', () => {
    const midSeason = (name: string): AiringCacheEntry =>
      ({ title: name, nodes: [{ episode: 6, airingAt: (now + day) / 1000 }, { episode: 7, airingAt: (now + 8 * day) / 1000 }] })
    const cache: AiringCache = {
      fetchedAt: now, owner: '|', watching: [8, 10], planning: [9, 10, 11], dropped: [],
      entries: { 8: midSeason('Eight'), 9: midSeason('Nine'), 10: midSeason('Ten'), 11: fresh('Eleven', now + day, now + 8 * day) },
    }
    const plan = (watching: boolean) =>
      notificationPlan({}, now, 0, { entries: selectedAiringEntries(cache, watching, true, '|') }).map((item) => [item.mediaId, item.episode])
    expect(plan(true)).toEqual([[8, 6], [10, 6], [11, 1], [8, 7], [10, 7]])
    // A title on both lists is Planning-only once the Watching switch is off.
    expect(plan(false)).toEqual([[11, 1]])
    // Played here, a Planning title keeps every episode, as before.
    const played9 = notificationPlan({ 9: played(9, []) }, now, 0, { entries: selectedAiringEntries(cache, false, true, '|') })
    expect(played9.filter((item) => item.mediaId === 9).map((item) => item.episode)).toEqual([6, 7])
  })

  it("replaces a played title's stale snapshot with the tracker's fresh time", () => {
    const history = { 7: played(7, [{ episode: 3, airingAt: (now + day) / 1000 }]) }
    const plan = notificationPlan(history, now, 0, { entries: { 7: fresh('Seven', now + 2 * day) } })
    expect(plan).toHaveLength(1)
    expect(plan[0]).toMatchObject({ episode: 1, at: now + 2 * day, title: 'Seven' })
  })

  it('leaves out muted titles and ones dropped on a tracker', () => {
    const history = { 7: played(7, [{ episode: 1, airingAt: (now + day) / 1000 }]), 8: played(8, [{ episode: 1, airingAt: (now + day) / 1000 }]) }
    expect(notificationPlan(history, now, 0, { muted: { 7: true } }).map((item) => item.mediaId)).toEqual([8])
    expect(notificationPlan(history, now, 0, { dropped: [8] }).map((item) => item.mediaId)).toEqual([7])
  })

  it('keeps only episodes inside the horizon, and only titles that have one', () => {
    const media = [
      { id: 1, title: { english: 'One' }, airingSchedule: { nodes: [
        { episode: 1, airingAt: (now - day) / 1000 },
        { episode: 2, airingAt: (now + day) / 1000 },
        null,
        { episode: 3, airingAt: (now + AIRING_HORIZON_MS + day) / 1000 },
      ] } },
      { id: 2, title: { english: 'Two' }, airingSchedule: { nodes: [] } },
    ]
    expect(toAiringEntries(media, now)).toEqual({ 1: { title: 'One', nodes: [{ episode: 2, airingAt: (now + day) / 1000 }] } })
  })

  it('turns MAL-only list entries into AniList ids when the id map knows them', () => {
    const none = new Set<number>()
    const sets = {
      aniWatching: new Set([21]), aniPlanning: none, aniDropped: none,
      malWatching: new Set([5, 6]), malPlanning: none, malDropped: new Set([7]),
    }
    expect(trackerIds(sets as never, (mal) => (mal === 5 ? 22 : undefined)))
      .toEqual({ watching: [21, 22], planning: [], dropped: [] })
  })

  it('names the air time only when a lead puts the episode in the future', () => {
    expect(airingBody(now, 0)).toBe('Just aired')
    expect(airingBody(now, 30)).toMatch(/^Airs \w{3} \d/)
  })

  it('mutes and unmutes one title', () => {
    setAiringMuted(7, true)
    expect(get(airingNotificationMuted)[7]).toBe(true)
    setAiringMuted(7, false)
    expect(get(airingNotificationMuted)[7]).toBeUndefined()
  })
})
