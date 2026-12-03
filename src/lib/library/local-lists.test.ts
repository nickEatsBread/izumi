import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { get } from 'svelte/store'
import type { Media } from '$lib/anilist/types'
import {
  CURRENTLY_AIRING_ID, EPISODE_QUEUE_ID, WATCHLIST_ID, availableLocalLists, browsableLocalLists,
  createLocalList, deleteLocalList, enqueueEpisode, localEntriesForList, localLibrary,
  localTrackingForMedia, localTrackingRemoved, mediaIsInLocalList, mergeLocalLibrary, removeLocalTracking,
  removeQueuedEpisode, renameLocalList, reorderLocalList, reorderQueuedEpisode, saveLocalTracking,
  setMediaInLocalList, syncWatchedHistoryToWatchlist,
} from './local-lists'

const media = { id: 42, title: { userPreferred: 'Saved show' } } as Media

describe('device-local media lists', () => {
  beforeEach(() => {
    localLibrary.set({ lists: [{ id: WATCHLIST_ID, name: 'Watchlist', createdAt: 0 }], entries: {}, queue: [] })
    vi.spyOn(Date, 'now').mockReturnValue(1234)
  })
  afterEach(() => vi.restoreAllMocks())

  it('keeps the built-in watchlist available without account state', () => {
    expect(availableLocalLists(get(localLibrary))[0]).toMatchObject({ id: WATCHLIST_ID, name: 'Watchlist' })
    setMediaInLocalList(media, WATCHLIST_ID, true)
    expect(mediaIsInLocalList(get(localLibrary), media, WATCHLIST_ID)).toBe(true)
    expect(localEntriesForList(get(localLibrary), WATCHLIST_ID)[0].media.title.userPreferred).toBe('Saved show')
  })

  it('creates named lists and can save the same title to several lists', () => {
    const id = createLocalList('Weekend picks')
    expect(id).toBe('weekend-picks')
    setMediaInLocalList(media, WATCHLIST_ID, true)
    setMediaInLocalList(media, id!, true)
    expect(get(localLibrary).entries['anilist:anime:42'].listIds).toEqual([WATCHLIST_ID, id])
  })

  it('removes the media snapshot once it belongs to no lists', () => {
    setMediaInLocalList(media, WATCHLIST_ID, true)
    setMediaInLocalList(media, WATCHLIST_ID, false)
    expect(get(localLibrary).entries).toEqual({})
  })

  it('keeps AniList-style status, progress, and score locally without list membership', () => {
    saveLocalTracking(media, { status: 'DROPPED', progress: 4, score: 70 })
    expect(localTrackingForMedia(get(localLibrary), media)).toEqual({ status: 'DROPPED', progress: 4, score: 70, scoreUpdatedAt: expect.any(Number) })
    expect(localEntriesForList(get(localLibrary), 'status:DROPPED')).toHaveLength(1)

    setMediaInLocalList(media, WATCHLIST_ID, true)
    setMediaInLocalList(media, WATCHLIST_ID, false)
    expect(localTrackingForMedia(get(localLibrary), media)?.status).toBe('DROPPED')
    removeLocalTracking(media)
    expect(get(localLibrary).entries).toEqual({})
  })

  it('answers a title and its catalog aliases from one pass per library, newest entry first', () => {
    const alias = {
      id: 0, catalog: { provider: 'kitsu', id: '77', type: 'anime' }, externalIds: { anilist: 42 }, title: { userPreferred: 'Fallback card' },
    } as unknown as Media
    const lists = [{ id: WATCHLIST_ID, name: 'Watchlist', createdAt: 0 }]
    // The same title saved through two catalogs is one tracking key; the newer entry speaks.
    localLibrary.set({
      lists,
      entries: {
        'anilist:anime:42': { media, listIds: [], addedAt: 1, updatedAt: 5, tracking: { status: 'PLANNING', progress: 1 } },
        'kitsu:anime:77': { media: alias, listIds: [], addedAt: 1, updatedAt: 9, tracking: { status: 'CURRENT', progress: 3 } },
      },
      queue: [],
    })
    for (const card of [media, alias]) expect(localTrackingForMedia(get(localLibrary), card)).toMatchObject({ status: 'CURRENT', progress: 3 })

    // One timestamp for both: the first saved entry still wins, as the scan it replaces did.
    localLibrary.set({
      lists,
      entries: {
        'anilist:anime:42': { media, listIds: [], addedAt: 1, updatedAt: 7, tracking: { status: 'PLANNING' } },
        'kitsu:anime:77': { media: alias, listIds: [], addedAt: 1, updatedAt: 7, tracking: { status: 'CURRENT' } },
      },
      queue: [],
    })
    expect(localTrackingForMedia(get(localLibrary), alias)?.status).toBe('PLANNING')

    // The index belongs to one state object; every change hands out a new one and is seen at once.
    saveLocalTracking(media, { status: 'PAUSED' }, 50)
    expect(localTrackingForMedia(get(localLibrary), alias)).toMatchObject({ status: 'PAUSED' })
  })

  it('backfills the Watchlist at the configured episode threshold', () => {
    syncWatchedHistoryToWatchlist({ 42: { media, progress: 2 } }, 3)
    expect(mediaIsInLocalList(get(localLibrary), media, WATCHLIST_ID)).toBe(false)

    syncWatchedHistoryToWatchlist({ 42: { media, progress: 3 } }, 3)
    expect(mediaIsInLocalList(get(localLibrary), media, WATCHLIST_ID)).toBe(true)
    expect(localTrackingForMedia(get(localLibrary), media)).toMatchObject({ status: 'CURRENT', progress: 3 })
  })

  it('keeps an explicit removal through history backfill and stale device sync, retaining custom lists', () => {
    const custom = createLocalList('Favourites')!
    saveLocalTracking(media, { status: 'CURRENT', progress: 3 })
    setMediaInLocalList(media, WATCHLIST_ID, true)
    setMediaInLocalList(media, custom, true)
    const stale = get(localLibrary)
    removeLocalTracking(media)
    syncWatchedHistoryToWatchlist({ 42: { media, progress: 3 } }, 1)
    const merged = mergeLocalLibrary(get(localLibrary), stale)
    expect(localTrackingRemoved(merged, media)).toBe(true)
    expect(mediaIsInLocalList(merged, media, WATCHLIST_ID)).toBe(false)
    expect(mediaIsInLocalList(merged, media, custom)).toBe(true)
    expect(localEntriesForList(merged, 'status:CURRENT')).toEqual([])

    localLibrary.set(merged)
    saveLocalTracking(media, { status: 'CURRENT', progress: 3 })
    expect(localTrackingRemoved(get(localLibrary), media)).toBe(false)
    expect(localTrackingForMedia(mergeLocalLibrary(get(localLibrary), merged), media)?.status).toBe('CURRENT')
  })

  it('records removal even when the only existing evidence is playback history', () => {
    removeLocalTracking(media)
    syncWatchedHistoryToWatchlist({ 42: { media, progress: 3 } }, 1)
    expect(get(localLibrary).entries).toEqual({})
    expect(localTrackingRemoved(get(localLibrary), media)).toBe(true)
  })

  it('renames, reorders and deletes custom lists without touching the watchlist', () => {
    const first = createLocalList('First')!
    const second = createLocalList('Second')!
    expect(renameLocalList(first, 'Renamed')).toBe(true)
    reorderLocalList(second, -1)
    expect(availableLocalLists(get(localLibrary)).map((list) => list.name)).toEqual(['Watchlist', 'Second', 'Renamed'])
    setMediaInLocalList(media, first, true)
    expect(deleteLocalList(first)).toBe(true)
    expect(get(localLibrary).entries).toEqual({})
    expect(deleteLocalList(WATCHLIST_ID)).toBe(false)
  })

  it('provides smart lists and an ordered episode queue', () => {
    const airing = { ...media, status: 'RELEASING' } as Media
    setMediaInLocalList(airing, WATCHLIST_ID, true)
    expect(browsableLocalLists(get(localLibrary)).some((list) => list.id === EPISODE_QUEUE_ID)).toBe(true)
    expect(localEntriesForList(get(localLibrary), CURRENTLY_AIRING_ID)).toHaveLength(1)
    enqueueEpisode(media, 3)
    enqueueEpisode(media, 4)
    const first = get(localLibrary).queue![0]!
    reorderQueuedEpisode(first.id, 1)
    expect(get(localLibrary).queue!.map((item) => item.episode)).toEqual([4, 3])
    removeQueuedEpisode(first.id)
    expect(get(localLibrary).queue!.map((item) => item.episode)).toEqual([4])
  })

  it('merges the newest paired-device list and queue state', () => {
    const current = {
      lists: [{ id: WATCHLIST_ID, name: 'Watchlist', createdAt: 0 }, { id: 'picks', name: 'Old', createdAt: 1, updatedAt: 10 }],
      entries: {}, queue: [], queueUpdatedAt: 10,
    }
    const incoming = {
      lists: [{ id: WATCHLIST_ID, name: 'Watchlist', createdAt: 0 }, { id: 'picks', name: 'New', createdAt: 1, updatedAt: 20 }],
      entries: {}, queue: [{ id: 'x', media, episode: 2, addedAt: 20 }], queueUpdatedAt: 20,
    }
    const merged = mergeLocalLibrary(current, incoming)
    expect(availableLocalLists(merged)[1]?.name).toBe('New')
    expect(merged.queue?.[0]?.episode).toBe(2)
  })
})
