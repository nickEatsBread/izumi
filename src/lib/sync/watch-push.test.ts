import { afterEach, describe, expect, it, vi } from 'vitest'
import { initDeviceSync } from './client'
import { savePosition } from '$lib/player/progress'
import { sourceOrigins } from '$lib/player/source-origin'

const invoke = vi.hoisted(() => vi.fn())
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn().mockResolvedValue(() => {}) }))
vi.mock('$lib/storage/library-db', async importOriginal => ({
  ...await importOriginal<typeof import('$lib/storage/library-db')>(),
  libraryStorageReady: vi.fn().mockResolvedValue(undefined),
  flushLibraryStorage: vi.fn().mockResolvedValue(undefined),
}))

const watchWrites = () => invoke.mock.calls
  .filter(([command, args]) => command === 'sync_write' && String(args?.category).startsWith('watch'))
  .length

afterEach(() => { vi.useRealTimers() })

describe('device sync watch push', () => {
  it('pushes playback position ticks once a minute and other changes promptly', async () => {
    vi.useFakeTimers()
    invoke.mockImplementation(async (command: string) => {
      if (command === 'sync_status') return { state: 'ready', paired: true, endpointId: 'device-a' }
      if (command === 'sync_read') return []
      if (command === 'sync_write') return 'hash'
      return undefined
    })
    initDeviceSync()
    await vi.advanceTimersByTimeAsync(5_000)
    const atStart = watchWrites()

    // One minute of playback: the player saves the position every 5 s.
    for (let tick = 1; tick <= 12; tick++) {
      savePosition(1, 1, tick * 5, 1_400)
      await vi.advanceTimersByTimeAsync(5_000)
    }
    expect(watchWrites() - atStart).toBe(1)

    // A pending position push must not hold back an unrelated change.
    savePosition(1, 1, 65, 1_400)
    sourceOrigins.update(origins => ({ ...origins }))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(watchWrites() - atStart).toBe(2)
  })
})
