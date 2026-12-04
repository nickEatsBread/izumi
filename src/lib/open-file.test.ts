import { readFileSync } from 'node:fs'
import { get } from 'svelte/store'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { invoke, playRawTorrent, showNotice } = vi.hoisted(() => ({ invoke: vi.fn(), playRawTorrent: vi.fn(), showNotice: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }))
vi.mock('$lib/player/direct-torrent', () => ({ torrentEngineNetworkOptions: () => ({}) }))
vi.mock('$lib/stremio/play', () => ({ playRawTorrent: (...args: unknown[]) => playRawTorrent(...args) }))
vi.mock('$lib/deep-links', () => ({ showDeepLinkNotice: (...args: unknown[]) => showNotice(...args) }))
import {
  AUDIO_EXTENSIONS, SUBTITLE_EXTENSIONS, TORRENT_EXTENSIONS, VIDEO_EXTENSIONS,
  baseName, closeTorrentPicker, extension, magnetFromText, magnetName, openDroppedPaths, openFileKind, openMagnet, openTorrent,
  planDrop, splitDroppedPaths, toFileUrl, torrentPicker, type TorrentFileList,
} from './open-file'

describe('open-file', () => {
  it('reads a file name and its extension from either kind of path', () => {
    expect(baseName('C:\\Videos\\Show\\ep 1.mkv')).toBe('ep 1.mkv')
    expect(baseName('/home/sam/ep 1.mkv')).toBe('ep 1.mkv')
    expect(extension('C:\\Videos\\Show\\ep 1.MKV')).toBe('mkv')
    expect(extension('/home/sam/noext')).toBe('')
  })

  it('sorts a drop into what izumi can open, case-insensitively', () => {
    expect(openFileKind('C:\\a\\B.MKV')).toBe('video')
    expect(openFileKind('/tmp/x.ass')).toBe('subtitle')
    expect(openFileKind('/tmp/x.mka')).toBe('audio')
    expect(openFileKind('/tmp/pack.TORRENT')).toBe('torrent')
    expect(openFileKind('/tmp/x.txt')).toBeNull()
    expect(splitDroppedPaths(['C:\\a\\b.mkv', 'C:\\a\\b.ass', 'C:\\a\\b.mka', 'C:\\a\\pack.torrent', 'C:\\a\\b.jpg'])).toEqual({
      videos: ['C:\\a\\b.mkv'], subtitles: ['C:\\a\\b.ass'], audios: ['C:\\a\\b.mka'], torrents: ['C:\\a\\pack.torrent'], unsupported: ['C:\\a\\b.jpg'],
    })
  })

  it('plays the first video with the tracks beside it, and says what it left out', () => {
    const plan = planDrop({
      videos: ['/v/one.mkv', '/v/two.mkv'], subtitles: ['/v/one.ass'], audios: ['/v/two.mka'], torrents: ['/v/pack.torrent'], unsupported: ['/v/cover.jpg'],
    })
    expect(plan).toEqual({ play: '/v/one.mkv', moreVideos: 1, subtitles: ['/v/one.ass'], audios: ['/v/two.mka'], unsupported: ['cover.jpg'] })
    expect(plan.torrent).toBeUndefined()
    expect(planDrop({ videos: [], subtitles: ['/v/one.srt'], audios: [], torrents: [], unsupported: [] }))
      .toEqual({ play: undefined, moreVideos: 0, subtitles: ['/v/one.srt'], audios: [], unsupported: [] })
  })

  it('opens the first torrent of a drop that holds no video', () => {
    const plan = planDrop({ videos: [], subtitles: ['/v/one.ass'], audios: [], torrents: ['/v/one.torrent', '/v/two.torrent'], unsupported: [] })
    expect(plan.torrent).toBe('/v/one.torrent')
    expect(plan.subtitles).toEqual(['/v/one.ass'])
  })

  it("turns a local path into a file URL mpv opens, escaping what a name may hold", () => {
    expect(toFileUrl('C:\\a.mkv')).toBe('file:///C:/a.mkv')
    expect(toFileUrl('c:\\Videos\\My #1 Show\\ep 1? (1080p).mkv'))
      .toBe('file:///C:/Videos/My%20%231%20Show/ep%201%3F%20(1080p).mkv')
    expect(toFileUrl('/home/sam/a b.mkv')).toBe('file:///home/sam/a%20b.mkv')
    expect(toFileUrl('D:/Media/ep 1.mkv')).toBe('file:///D:/Media/ep%201.mkv')
    // A network share: its server stays in the path, which is how mpv opens it.
    expect(toFileUrl('\\\\nas\\Media\\My #1 Show\\ep 1.mkv')).toBe('file:////nas/Media/My%20%231%20Show/ep%201.mkv')
  })

  it('finds a magnet link in pasted text and nothing else', () => {
    const hex = `magnet:?xt=urn:btih:${'a1'.repeat(20)}&dn=Show`
    expect(magnetFromText(`  ${hex}\n`)).toBe(hex)
    // Base32 info hashes are 32 characters; one of them made only of hex letters must not be cut short.
    expect(magnetFromText('magnet:?xt=urn:btih:abcdefghijklmnopqrstuvwxyz234567&dn=Show')).toBe('magnet:?xt=urn:btih:abcdefghijklmnopqrstuvwxyz234567&dn=Show')
    expect(magnetFromText('https://example.com/show.mkv')).toBeNull()
    expect(magnetFromText('magnet:?xt=urn:btih:abc')).toBeNull()
    expect(magnetFromText('')).toBeNull()
  })

  it('names a magnet by its display name, when it has one', () => {
    expect(magnetName('magnet:?xt=urn:btih:' + 'a1'.repeat(20) + '&dn=My+Pack')).toBe('My Pack')
    expect(magnetName('magnet:?xt=urn:btih:' + 'a1'.repeat(20))).toBe('')
    expect(magnetName('magnet:?')).toBe('')
  })

  // The OS hands izumi a file by extension in Rust (src-tauri/src/lib.rs), and the frontend sorts
  // it by extension here. A list that drifts would leave a handed-over file silently unopened.
  it('counts the same file extensions openable as the Rust side that receives them from the OS', () => {
    const rust = readFileSync(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8')
    const list = /const OPEN_FILE_EXTENSIONS: \[&str; \d+\] = \[([\s\S]*?)\];/.exec(rust)?.[1] ?? ''
    const there = [...list.matchAll(/"([a-z0-9]+)"/g)].map((match) => match[1]).sort()
    expect(there).toEqual([...VIDEO_EXTENSIONS, ...SUBTITLE_EXTENSIONS, ...AUDIO_EXTENSIONS, ...TORRENT_EXTENSIONS].sort())
  })
})

const MAGNET = `magnet:?xt=urn:btih:${'a1'.repeat(20)}&dn=My+Pack`
const HASH = 'a1'.repeat(20)
const PACK: TorrentFileList = {
  infoHash: HASH, name: 'My Pack', private: false, totalSize: 303,
  files: [
    { index: 0, name: 'My Pack/Episode 1.mkv', length: 100, video: true },
    { index: 1, name: 'Subs/a.ass', length: 3, video: false },
    { index: 2, name: 'My Pack\\Episode 2.mkv', length: 200, video: true },
  ],
}
const onlyFirst: TorrentFileList = { ...PACK, files: [PACK.files[0]] }

describe('opening a torrent', () => {
  beforeEach(() => {
    invoke.mockReset()
    playRawTorrent.mockReset()
    showNotice.mockClear()
    closeTorrentPicker()
  })

  it('asks which video to play when a magnet holds several, then plays that one by index', async () => {
    invoke.mockResolvedValue(PACK)
    const opened = openTorrent({ magnet: MAGNET })
    // A magnet says it is looking before anything is known about it.
    expect(get(torrentPicker)).toEqual({ status: 'looking', name: 'My Pack' })
    await vi.waitFor(() => expect(get(torrentPicker)?.status).toBe('choosing'))
    expect(invoke).toHaveBeenCalledWith('torrent_list_files', { magnet: MAGNET, torrentFile: null, timeoutMs: 30_000 })
    const choosing = get(torrentPicker)
    if (choosing?.status !== 'choosing') throw new Error('the chooser should be up')
    expect(choosing.list).toBe(PACK)
    choosing.choose(PACK.files[2])
    await expect(opened).resolves.toBe(true)
    expect(playRawTorrent).toHaveBeenCalledOnce()
    const [source, label] = playRawTorrent.mock.calls[0]
    expect(source).toEqual({ magnet: MAGNET, infoHash: HASH, fileIndex: 2 })
    expect(label).toBe('Episode 2')
    expect(get(torrentPicker)).toBeNull()
  })

  it('plays the only video of a .torrent file at once, with no chooser', async () => {
    invoke.mockResolvedValue(onlyFirst)
    await expect(openTorrent({ torrentFile: 'C:\\Videos\\pack.torrent' })).resolves.toBe(true)
    expect(get(torrentPicker)).toBeNull()
    expect(invoke).toHaveBeenCalledWith('torrent_list_files', expect.objectContaining({ magnet: null, torrentFile: 'C:\\Videos\\pack.torrent' }))
    expect(playRawTorrent).toHaveBeenCalledWith({ torrentFile: 'C:\\Videos\\pack.torrent', infoHash: HASH, fileIndex: 0 }, 'Episode 1', expect.any(Function))
  })

  it('shows why a magnet could not be looked up, and plays nothing', async () => {
    invoke.mockRejectedValue('Timed out while looking for torrent metadata.')
    await expect(openTorrent({ magnet: MAGNET })).resolves.toBe(false)
    expect(get(torrentPicker)).toEqual({ status: 'failed', message: 'Timed out while looking for torrent metadata.' })
    expect(playRawTorrent).not.toHaveBeenCalled()
  })

  it('says in the shell when a .torrent file cannot be read', async () => {
    invoke.mockRejectedValue('That is not a .torrent file.')
    await expect(openTorrent({ torrentFile: 'C:\\Videos\\notes.txt' })).resolves.toBe(false)
    expect(get(torrentPicker)).toBeNull()
    expect(showNotice).toHaveBeenCalledWith('That is not a .torrent file.')
  })

  it('plays nothing when the chooser is closed, before or after the list arrives', async () => {
    invoke.mockResolvedValue(PACK)
    const before = openTorrent({ magnet: MAGNET })
    closeTorrentPicker()
    await expect(before).resolves.toBe(false)
    const after = openTorrent({ magnet: MAGNET })
    await vi.waitFor(() => expect(get(torrentPicker)?.status).toBe('choosing'))
    closeTorrentPicker()
    await expect(after).resolves.toBe(false)
    expect(get(torrentPicker)).toBeNull()
    expect(playRawTorrent).not.toHaveBeenCalled()
  })

  it('says when a torrent holds nothing it can play', async () => {
    invoke.mockResolvedValue({ ...PACK, files: [PACK.files[1]] })
    await expect(openTorrent({ magnet: MAGNET })).resolves.toBe(false)
    expect(get(torrentPicker)).toEqual({ status: 'failed', message: 'This torrent holds no video izumi can play.' })
  })

  it('opens a dropped torrent file, and the magnet pasted into the dialog', async () => {
    invoke.mockResolvedValue(onlyFirst)
    await openDroppedPaths(['C:\\Videos\\pack.torrent', 'C:\\Videos\\notes.txt'])
    expect(playRawTorrent).toHaveBeenCalledWith(expect.objectContaining({ torrentFile: 'C:\\Videos\\pack.torrent', fileIndex: 0 }), expect.any(String), expect.any(Function))
    expect(showNotice).toHaveBeenCalledWith("izumi can't open notes.txt")
    // Pasting a magnet only starts the flow, so the dialog it was pasted into can close at once.
    await expect(openMagnet(`  ${MAGNET}`)).resolves.toBe(true)
    await vi.waitFor(() => expect(playRawTorrent).toHaveBeenCalledWith(expect.objectContaining({ magnet: MAGNET, fileIndex: 0 }), expect.any(String), expect.any(Function)))
    await expect(openMagnet('https://example.com/show.mkv')).resolves.toBe(false)
  })
})
