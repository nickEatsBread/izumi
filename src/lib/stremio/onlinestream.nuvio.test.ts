import { beforeEach, describe, expect, it, vi } from 'vitest'
import { get, readable, writable } from 'svelte/store'
import type { Media } from '$lib/anilist/types'
import type { Stream } from './parse'
import type { StreamExtension } from '$lib/extensions/manager'

const mocks = vi.hoisted(() => ({ extensions: vi.fn(), ids: vi.fn() }))
vi.mock('$lib/extensions/manager', () => ({ runningStreamExtensions: mocks.extensions }))
vi.mock('$lib/anizip', () => ({ getExtensionIds: mocks.ids }))
const audio = writable('both')
vi.mock('$lib/settings/ui', () => ({
  titleLanguage: readable('english'),
  preferredAudioLang: readable('jpn'), preferredSubLang: readable('eng'), providerLanguages: readable([]),
  providerAudio: { subscribe: (fn: (value: string) => void) => audio.subscribe(fn) },
}))
import { namesAnotherProduction, providerProblems, resolveOnlineStreams } from './onlinestream'

const anime: Media = { id: 123, format: 'TV', title: { romaji: 'Example' } }
const movie: Media = { id: -1, catalog: { provider: 'tmdb', type: 'movie', id: '42' }, title: { english: 'Example Movie' } }
const tv: Media = { id: -2, catalog: { provider: 'tmdb', type: 'series', id: '99' },
  title: { english: 'Example Series' }, videos: [{ number: 15, season: 2, episode: 3 }] }
const stream = { url: 'https://cdn.test/watch.m3u8?token=abc', title: 'Example release', name: 'Server 1', quality: '1080p',
  headers: { Referer: 'https://provider.test', 'User-Agent': 'Provider' },
  subtitles: [{ file: 'https://cdn.test/en.vtt', language: 'en', headers: { Referer: 'https://subtitle.test' } }] }

function provider(id = 'nuvio:repo:example', call = vi.fn().mockResolvedValue([stream])): StreamExtension {
  return { id, name: 'Nuvio example', runtime: 'nuvio', supportedTypes: ['movie', 'tv'], call, icon: 'https://provider.test/logo.png' }
}
beforeEach(() => {
  mocks.extensions.mockReset(); mocks.ids.mockReset(); audio.set('both')
  mocks.ids.mockResolvedValue({ tmdbId: '789', season: 2, episodeNumber: 4 })
})

describe('Nuvio playback integration', () => {
  it('uses mapped TMDB and season numbering and preserves playback metadata', async () => {
    const ext = provider(); mocks.extensions.mockResolvedValue([ext])
    const batches: Stream[][] = []
    const rows = await resolveOnlineStreams(anime, 16, undefined, (batch) => batches.push(batch))
    expect(ext.call).toHaveBeenCalledExactlyOnceWith('getStreams', '789', 'tv', 2, 4)
    expect(mocks.ids).toHaveBeenCalledWith(123, 16)
    expect(rows).toEqual([expect.objectContaining({
      url: stream.url, __stream: true, __manifest: 'hls', __headers: stream.headers,
      __quality: '1080p', __server: 'Server 1', __audio: undefined,
      __origin: { kind: 'online-extension', id: ext.id, name: ext.name }, __logo: ext.icon,
      __subtitles: [expect.objectContaining({ url: 'https://cdn.test/en.vtt', lang: 'eng', isDefault: true,
        headers: { Referer: 'https://subtitle.test' } })],
    })])
    expect(batches).toEqual([rows])
  })

  it('resolves a movie without requiring an episode or querying legacy providers', async () => {
    const ext = provider(); const legacy = { id: 'legacy', name: 'Legacy', call: vi.fn() }
    mocks.extensions.mockResolvedValue([ext, legacy])
    expect(await resolveOnlineStreams(movie, undefined)).toHaveLength(1)
    expect(ext.call).toHaveBeenCalledExactlyOnceWith('getStreams', '42', 'movie')
    expect(mocks.ids).not.toHaveBeenCalled(); expect(legacy.call).not.toHaveBeenCalled()
  })

  it('uses catalogue numbering, including specials season zero', async () => {
    const ext = provider(); mocks.extensions.mockResolvedValue([ext])
    await resolveOnlineStreams(tv, 15)
    expect(ext.call).toHaveBeenCalledWith('getStreams', '99', 'tv', 2, 3)
    await resolveOnlineStreams({ ...tv, videos: [{ number: 15, season: 0, episode: 2 }] }, 15)
    expect(ext.call).toHaveBeenLastCalledWith('getStreams', '99', 'tv', 0, 2)
  })

  it('shares mapping work, skips unsupported types and emits faster providers immediately', async () => {
    let finish!: (value: unknown) => void
    const slow = provider('slow', vi.fn().mockImplementation(() => new Promise((resolve) => { finish = resolve })))
    const fast = provider('fast')
    const unsupported = { ...provider('movies'), supportedTypes: ['movie'] as ['movie'] }
    mocks.extensions.mockResolvedValue([slow, fast, unsupported])
    const batches: Stream[][] = []
    const done = resolveOnlineStreams(anime, 16, undefined, (batch) => batches.push(batch))
    await vi.waitFor(() => expect(batches).toHaveLength(1))
    expect(batches[0][0].__origin?.id).toBe('fast')
    finish([]); await done
    expect(mocks.ids).toHaveBeenCalledTimes(1); expect(unsupported.call).not.toHaveBeenCalled()
  })

  it('reports missing mappings and provider errors while keeping other sources usable', async () => {
    mocks.ids.mockResolvedValue({})
    const ext = provider(); mocks.extensions.mockResolvedValue([ext])
    expect(await resolveOnlineStreams(anime, 1)).toEqual([])
    expect(ext.call).not.toHaveBeenCalled(); expect(get(providerProblems)[0].message).toMatch(/TMDB mapping/)
    mocks.extensions.mockResolvedValue([provider('broken', vi.fn().mockRejectedValue(new Error('Unavailable module'))), ext])
    expect(await resolveOnlineStreams(movie, undefined)).toHaveLength(1)
    expect(get(providerProblems)[0].message).toBe('Unavailable module')
  })

  it('does not guess a season when the title only has a TMDB id', async () => {
    const ext = provider(); mocks.extensions.mockResolvedValue([ext])
    expect(await resolveOnlineStreams({ ...tv, videos: undefined }, 15)).toEqual([])
    expect(ext.call).not.toHaveBeenCalled(); expect(get(providerProblems)[0].message).toMatch(/season\/episode mapping/)
  })

  it('ignores malformed rows, preserves header variants, and applies explicit audio filtering', async () => {
    const ext = provider('variants', vi.fn().mockResolvedValue([
      null, {}, { url: 'javascript:alert(1)' }, stream, stream,
      { ...stream, headers: {}, audio: 'dub' }, { ...stream, url: 'https://cdn.test/dash.mpd', audio: 'sub' },
    ]))
    mocks.extensions.mockResolvedValue([ext])
    expect(await resolveOnlineStreams(movie, undefined)).toHaveLength(3)
    audio.set('sub')
    const batches: Stream[][] = []
    const rows = await resolveOnlineStreams(movie, undefined, undefined, (batch) => batches.push(batch))
    expect(rows).toHaveLength(2); expect(rows[1].__manifest).toBe('dash'); expect(batches).toEqual([rows])
  })

  it('suppresses results and callbacks after cancellation', async () => {
    const controller = new AbortController()
    const ext = provider('cancel', vi.fn().mockImplementation(() => { controller.abort(); return [stream] }))
    mocks.extensions.mockResolvedValue([ext])
    const batch = vi.fn()
    expect(await resolveOnlineStreams(movie, undefined, undefined, batch, controller.signal)).toEqual([])
    expect(batch).not.toHaveBeenCalled()
  })

  it('does not play an earlier film of a franchise for one that is not out yet', async () => {
    const film: Media = { id: -3, catalog: { provider: 'tmdb', type: 'movie', id: '693134' }, format: 'MOVIE', type: 'MOVIE',
      title: { english: 'Dune: Part Three' }, releaseDate: '2026-12-18' }
    const rows = [
      { url: 'https://cdn.test/1984.m3u8', title: 'Dune.1984.2160p.UHD.BluRay.REMUX.mkv', quality: '2160p' },
      { url: 'https://cdn.test/base.m3u8', title: 'Dune 1080p', quality: '1080p' },
      { url: 'https://cdn.test/two.m3u8', title: 'Dune: Part Two — Episode 1', quality: '1080p' },
      { url: 'https://cdn.test/two-digits.m3u8', title: 'Dune Part 2', quality: '1080p' },
      { url: 'https://cdn.test/film.m3u8', title: 'Dune: Part Three 1080p', quality: '1080p' },
      { url: 'https://cdn.test/bare.m3u8', name: 'Server 2', quality: '2160p' },
    ]
    mocks.extensions.mockResolvedValue([provider('franchise', vi.fn().mockResolvedValue(rows))])
    const kept = await resolveOnlineStreams(film, undefined)
    expect(kept.map((row) => row.url)).toEqual(['https://cdn.test/film.m3u8', 'https://cdn.test/bare.m3u8'])
    // A series is released under every kind of short name, and its seasons carry numbers.
    mocks.extensions.mockResolvedValue([provider('series', vi.fn().mockResolvedValue([
      { url: 'https://cdn.test/s2.m3u8', title: 'Example Series Season 2 — Episode 3', quality: '1080p' },
    ]))])
    expect(await resolveOnlineStreams(tv, 15)).toHaveLength(1)
  })
})

describe('namesAnotherProduction', () => {
  const dune = ['Dune: Part Three']
  const itIs = (name: string, wanted = dune, year = 2026) => expect(namesAnotherProduction(name, wanted, year)).toBe(true)
  const itIsNot = (name: string, wanted = dune, year = 2026) => expect(namesAnotherProduction(name, wanted, year)).toBe(false)

  it('is told by the base title, a sequel number or a year', () => {
    itIs('Dune'); itIs('[Group] Dune 1080p'); itIs('Dune.2160p.UHD.BluRay')
    itIs('Dune: Part Two'); itIs('Dune Part 2'); itIs('Dune: Part Two (2024)')
    itIs('Dune.1984.2160p.UHD.BluRay.REMUX.HDR.HEVC.DTS-HD.MA-GROUP')
  })
  it('is not the film itself, however its name is written', () => {
    itIsNot('Dune: Part Three'); itIsNot('Dune Part 3 1080p'); itIsNot('Dune.Part.Three.2026.2160p.UHD.BluRay')
    itIsNot('Dune 2026 1080p'); itIsNot('Dune: Part Three Extended Cut 1080p')
    // Told by no year: a record without one cannot judge one.
    itIsNot('Dune: Part Three (2026)', dune, undefined)
  })
  it('reads nothing into a name that is not a title, or a number the title does not have', () => {
    itIsNot('1080p'); itIsNot('4k'); itIsNot('English Sub'); itIsNot('The Sleeper Must Awaken')
    itIsNot('Sword Art Online Movie 1: Ordinal Scale', ['Sword Art Online the Movie: Ordinal Scale'])
    itIsNot('Date A Live 5', ['Date A Live V'])
  })
  it('is not the film when the name is one of its own titles that starts a longer one', () => {
    itIsNot('Lumen 1080p', ['Lumen', 'Lumen no Tobira']); itIsNot('Lumen', ['Lumen no Tobira', 'Lumen'])
    itIs('Lumen 1080p', ['Lumen no Tobira'])
  })
})
