import { describe, expect, it, vi } from 'vitest'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }))
import { enableExternalPlayer, externalPlayerPath } from '$lib/settings/ui'
import { playRawTorrent } from './play'

describe('a torrent opened from outside the catalog', () => {
  it('stops the torrent when its playback cannot start, saying why once', async () => {
    invoke.mockImplementation(async (command: string) =>
      command === 'torrent_playback_url' ? { playbackId: 7, url: 'http://127.0.0.1:1/stream', filename: 'ep.mkv', subtitles: [] } : undefined)
    enableExternalPlayer.set(true)
    externalPlayerPath.set('')
    const onState = vi.fn()
    await playRawTorrent({ magnet: `magnet:?xt=urn:btih:${'a1'.repeat(20)}` }, 'Episode 1', onState)
    expect(onState.mock.calls).toEqual([[{ status: 'error', message: 'No external player selected — set its path in Settings.' }]])
    expect(invoke).toHaveBeenCalledWith('torrent_playback_stop', { playbackId: 7, allowPostPlaybackSeed: false })
  })
})
