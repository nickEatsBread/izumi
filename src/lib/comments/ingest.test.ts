import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ phttp: vi.fn(), invoke: vi.fn(), listen: vi.fn(), fetchManifest: vi.fn(), peekManifest: vi.fn() }))
vi.mock('$lib/net/http', () => ({ phttp: mocks.phttp, invokeNativeHttp: mocks.invoke }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
// Keep the real acceptsStreamId: it decides which ids the stream path asks an add-on for.
vi.mock('$lib/stremio/manifest', async (actual) => ({
  ...(await actual() as object),
  fetchManifest: mocks.fetchManifest,
  peekManifest: mocks.peekManifest,
}))

import { fetchAddonStreams } from '$lib/stremio/addon'
import { videoSourceToStream } from '$lib/stremio/onlinestream'
import { sourceStream } from '$lib/catalog/source-streams'

// Wherever a stream enters izumi, the block its source wrote as `izumi.comments` becomes the stream's
// own comments (`__comments`), and the block itself travels no further.
const own = { title: 'Episode 4', comments: [{ id: 'c1', body: 'First' }] }
// What was kept, badged with the name the stream's source is shown under.
const kept = (source: string) => ({ source, title: 'Episode 4', comments: [{ id: 'c1', source, body: 'First' }] })

describe('a source catalog stream', () => {
  it('carries the comments its source sent, and nothing else of the izumi block', () => {
    const stream = sourceStream({ url: 'https://cdn.test/e1.mp4', name: 'Example', izumi: { comments: own, anything: 'else' } }, 'https://source.test', 'Example', 'example.source', 0)!
    expect(stream.__comments).toMatchObject(kept('Example'))
    expect('izumi' in stream).toBe(false)
  })

  it('does the same for a direct video source', () => {
    const stream = sourceStream({ url: 'https://source.test/v/1.m3u8', type: 'm3u8', izumi: { onlinestream: true, comments: own } }, 'https://source.test', 'Example', 'example.source', 0)!
    expect(stream.__comments).toMatchObject(kept('Example'))
  })

  it('adds nothing to a stream whose source sent none', () => {
    const stream = sourceStream({ url: 'https://cdn.test/e1.mp4', izumi: { rating: { label: '16' } } }, 'https://source.test', 'Example', 'example.source', 0)!
    expect('__comments' in stream).toBe(false)
  })
})

describe('an add-on stream', () => {
  beforeEach(() => {
    mocks.phttp.mockReset()
    mocks.fetchManifest.mockReset()
    mocks.peekManifest.mockReset()
    mocks.peekManifest.mockReturnValue(undefined)
    mocks.fetchManifest.mockResolvedValue({ id: 'a', name: 'Addon', version: '1' })
  })

  it('keeps the comments and drops the block they came in', async () => {
    mocks.phttp.mockResolvedValue({ ok: true, json: async () => ({ streams: [{ url: 'u1', name: 'x', izumi: { comments: own } }] }) })
    const { streams } = await fetchAddonStreams('https://plain.example.org', 'kitsu:1:1')
    expect(streams).toHaveLength(1)
    expect(streams[0].__comments).toMatchObject(kept('Addon'))
    expect('izumi' in streams[0]).toBe(false)
  })

  it('gives the comments of one stream to every stream the add-on listed for the episode', async () => {
    mocks.phttp.mockResolvedValue({ ok: true, json: async () => ({ streams: [
      { url: 'u1', name: 'first', izumi: { comments: own } },
      { url: 'u2', name: 'second' },
    ] }) })
    const { streams } = await fetchAddonStreams('https://plain.example.org', 'kitsu:1:1')
    expect(streams).toHaveLength(2)
    expect(streams.map((stream) => stream.__comments?.title)).toEqual(['Episode 4', 'Episode 4'])
    expect(streams.some((stream) => 'izumi' in stream)).toBe(false)
  })

  it('leaves the streams of an add-on that wrote no block as they are', async () => {
    mocks.phttp.mockResolvedValue({ ok: true, json: async () => ({ streams: [{ url: 'u1', name: 'x' }] }) })
    const { streams } = await fetchAddonStreams('https://plain.example.org', 'kitsu:1:1')
    expect('__comments' in streams[0]).toBe(false)
  })
})

describe('a provider video source', () => {
  it('carries the comments its provider sent in the izumi block', () => {
    const stream = videoSourceToStream(
      { url: 'https://s/v.m3u8', type: 'm3u8', quality: '1080p', izumi: { comments: own } }, 'srv', {}, 'AnimeSama', 'Ep 1', 'sub', 'animesama',
    )
    expect(stream.__comments).toMatchObject(kept('AnimeSama'))
  })

  it('adds nothing to a source whose provider sent none', () => {
    const stream = videoSourceToStream({ url: 'https://s/v.m3u8', type: 'm3u8', quality: '1080p' }, 'srv', {}, 'AnimeSama', 'Ep 1')
    expect('__comments' in stream).toBe(false)
  })
})
