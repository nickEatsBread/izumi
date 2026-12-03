import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { get } from 'svelte/store'
import type { DownloadItem } from './state'

// The stored list only reaches storage in a browser, and the overlay over it is session state: a
// stub storage first, then a fresh module per test.
const setItem = vi.fn()
let state: typeof import('./state')

const item = (status: DownloadItem['status'], downloaded: number, bytes: number): DownloadItem => ({
  id: '7:2', mediaId: 7, episode: 2, title: 'x', bytes, downloaded, status, addedAt: 1,
})
const writes = () => setItem.mock.calls.length
const stored = () => JSON.parse(setItem.mock.calls.at(-1)?.[1] ?? '{}') as Record<string, DownloadItem>

beforeEach(async () => {
  vi.resetModules()
  setItem.mockReset()
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('document', {})
  vi.stubGlobal('localStorage', { getItem: () => null, setItem, removeItem: vi.fn() })
  state = await import('./state')
  state.downloads.set({ '7:2': item('downloading', 0, 100) })
  setItem.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('download progress and storage', () => {
  it('shows every tick at once, but stores progress at most every couple of seconds', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    // The first tick carries the total size into storage.
    state.setItem('7:2', { downloaded: 10, bytes: 100 })
    expect(writes()).toBe(1)

    for (const received of [20, 30, 40, 50]) {
      now.mockReturnValue(10_000 + received)
      state.setItem('7:2', { downloaded: received })
      expect(get(state.downloads)['7:2'].downloaded).toBe(received)
    }
    expect(writes()).toBe(1)
    expect(stored()['7:2'].downloaded).toBe(10)

    now.mockReturnValue(12_500)
    state.setItem('7:2', { downloaded: 60 })
    expect(writes()).toBe(2)
    expect(stored()['7:2'].downloaded).toBe(60)
  })

  it('carries pending progress into storage on a change of state, in one step', () => {
    vi.spyOn(Date, 'now').mockReturnValue(10_000)
    state.setItem('7:2', { downloaded: 10 })
    state.setItem('7:2', { downloaded: 30 })

    const seen: number[] = []
    state.downloads.subscribe((list) => seen.push(list['7:2']?.downloaded ?? -1))
    state.setItem('7:2', { status: 'paused' })

    // Nothing the list shows moved backwards, and nobody was told twice.
    expect(seen).toEqual([30, 30])
    expect(stored()['7:2']).toMatchObject({ status: 'paused', downloaded: 30 })
    expect(get(state.downloads)['7:2']).toMatchObject({ status: 'paused', downloaded: 30 })
    expect(writes()).toBe(2)
  })

  it('drops pending progress with the item it belonged to', () => {
    vi.spyOn(Date, 'now').mockReturnValue(10_000)
    state.setItem('7:2', { downloaded: 10 })
    state.setItem('7:2', { downloaded: 30 })
    state.removeItem('7:2')

    // The same episode queued again starts from nothing.
    state.downloads.set({ '7:2': item('queued', 0, 100) })
    expect(get(state.downloads)['7:2'].downloaded).toBe(0)
  })

  it('ignores a patch for an item the list does not have', () => {
    state.setItem('9:9', { downloaded: 10 })
    expect(writes()).toBe(0)
    expect(get(state.downloads)['9:9']).toBeUndefined()
  })
})
