import { beforeEach, expect, it, vi } from 'vitest'
import { get } from 'svelte/store'

const mocks = vi.hoisted(() => ({ query: vi.fn(), loadMySets: vi.fn() }))
vi.mock('$lib/anilist/client', () => ({ anilist: { query: mocks.query } }))
vi.mock('$lib/anilist/my-shows', () => ({ loadMySets: mocks.loadMySets }))
vi.mock('$lib/stremio/idmap', () => ({ cachedIndex: () => null, indexWithin: async () => null, lookupAnilistByMal: () => undefined }))

import { refreshAiringCache } from './airing-refresh'
import { airingCache } from './airing'
import { airingNotificationPlanningList, airingNotifications } from '$lib/settings/ui'
import { malUser } from '$lib/trackers/config'

const none = new Set<number>()
const sets = { aniWatching: none, aniPlanning: new Set([9]), aniDropped: none, malWatching: none, malPlanning: none, malDropped: none }
const airingAt = Math.floor(Date.now() / 1000) + 24 * 60 * 60

beforeEach(() => {
  vi.clearAllMocks()
  mocks.loadMySets.mockResolvedValue(sets)
  mocks.query.mockReturnValue({ toPromise: async () => ({ data: { Page: { media: [
    { id: 9, title: { english: 'Made-up Planning Show' }, airingSchedule: { nodes: [{ episode: 1, airingAt }] } },
  ] } } }) })
  airingCache.set({ fetchedAt: 0, owner: '', watching: [], planning: [], dropped: [], entries: {} })
  airingNotifications.set(true)
  airingNotificationPlanningList.set(true)
  malUser.set('')
})

it('reads no tracker list while alerts are off, even with a list switch on', async () => {
  airingNotifications.set(false)
  await refreshAiringCache({ force: true })
  expect(mocks.loadMySets).not.toHaveBeenCalled()
  expect(mocks.query).not.toHaveBeenCalled()
})

it('saves the lists under the account they were read for', async () => {
  await refreshAiringCache({ force: true })
  expect(get(airingCache)).toMatchObject({ owner: '|', planning: [9], entries: { 9: { title: 'Made-up Planning Show' } } })
})

it('drops a read that finishes after another profile became active', async () => {
  mocks.loadMySets.mockImplementation(async () => { malUser.set('another-viewer'); return sets })
  await refreshAiringCache({ force: true })
  expect(mocks.query).toHaveBeenCalled()
  expect(get(airingCache)).toMatchObject({ fetchedAt: 0, owner: '' })
})
