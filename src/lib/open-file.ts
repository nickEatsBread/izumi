import { get, writable } from 'svelte/store'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { enableExternalPlayer } from '$lib/settings/ui'
import { playing } from '$lib/player/session'

// Opening media that has no catalog title: a video file from this device, subtitle and audio files
// beside it, a magnet link or a .torrent file. They play through the raw-URL path, so nothing is
// tracked and Prev/Next stay inert. The player stack is heavy, so it is imported only when
// something opens.

/** Whether the "Open a file or link" dialog is up. */
export const openFileDialogOpen = writable(false)

/** Files dragged onto the window, while the drag is over it. */
export const fileDragActive = writable(false)

export type OpenFileKind = 'video' | 'subtitle' | 'audio' | 'torrent'
/** Lower-cased, without the dot, in the order the file pickers list them. */
export const VIDEO_EXTENSIONS = ['mkv', 'mp4', 'm4v', 'webm', 'avi', 'mov', 'ts', 'm2ts', 'mts', 'ogm', 'flv', 'wmv', 'mpg', 'mpeg', '3gp']
export const SUBTITLE_EXTENSIONS = ['srt', 'ass', 'ssa', 'vtt', 'sub']
export const AUDIO_EXTENSIONS = ['mka', 'mp3', 'aac', 'flac', 'opus', 'wav', 'ac3', 'eac3', 'm4a', 'dts']
/** Read by the torrent engine, which then asks which of the torrent's files to play. */
export const TORRENT_EXTENSIONS = ['torrent']

/** The last part of a path, for either slash. */
export function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return cut >= 0 ? path.slice(cut + 1) : path
}

/** The extension of a path, lower-cased and without its dot. */
export function extension(path: string): string {
  const name = baseName(path)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

/** What izumi can do with a file. Null for anything else. */
export function openFileKind(path: string): OpenFileKind | null {
  const ext = extension(path)
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video'
  if (SUBTITLE_EXTENSIONS.includes(ext)) return 'subtitle'
  if (AUDIO_EXTENSIONS.includes(ext)) return 'audio'
  if (TORRENT_EXTENSIONS.includes(ext)) return 'torrent'
  return null
}

export interface DroppedFiles { videos: string[]; subtitles: string[]; audios: string[]; torrents: string[]; unsupported: string[] }

export function splitDroppedPaths(paths: readonly string[]): DroppedFiles {
  const out: DroppedFiles = { videos: [], subtitles: [], audios: [], torrents: [], unsupported: [] }
  for (const path of paths) {
    const kind = openFileKind(path)
    if (kind === 'video') out.videos.push(path)
    else if (kind === 'subtitle') out.subtitles.push(path)
    else if (kind === 'audio') out.audios.push(path)
    else if (kind === 'torrent') out.torrents.push(path)
    else out.unsupported.push(path)
  }
  return out
}

export interface DropPlan {
  /** The video to open, when the drop holds one: the first, with the rest counted in `moreVideos`. */
  play?: string
  moreVideos: number
  /** The first torrent of a drop that holds no video. Its files are chosen from before one plays. */
  torrent?: string
  /** Tracks to add once that video is open, or to the video already playing when there is none. */
  subtitles: string[]
  audios: string[]
  /** What izumi cannot open, by file name. */
  unsupported: string[]
}

/** What a drop does. A video opens with the tracks beside it; tracks on their own go to whatever
 *  is playing. A torrent only opens when it is the drop: a video beside it would be played first. */
export function planDrop(files: DroppedFiles): DropPlan {
  return {
    play: files.videos[0],
    moreVideos: Math.max(0, files.videos.length - 1),
    torrent: files.videos.length ? undefined : files.torrents[0],
    subtitles: files.subtitles,
    audios: files.audios,
    unsupported: files.unsupported.map(baseName),
  }
}

/** A local path as the `file:` URL that mpv and an external player both open. Each name is escaped,
 *  so `#` and `?` in a file name are not read as a fragment or a query. */
export function toFileUrl(path: string): string {
  const windows = /^([a-zA-Z]):[\\/]/.exec(path)
  // A network share keeps both slashes (file:////server/share/…): mpv reads a URL host as a relative path.
  const root = windows ? `/${windows[1].toUpperCase()}:/` : path.startsWith('\\\\') ? '//' : '/'
  const segments = (windows ? path.slice(3) : path).split(/[\\/]/).filter(Boolean).map(encodeURIComponent)
  return `file://${root}${segments.join('/')}`
}

const MAGNET = /^magnet:\?xt=urn:btih:([a-z2-7]{32}|[a-f0-9]{40})(?:[&#]|$)/i

/** The magnet link in pasted text: one on its own, or the first word of a longer paste. */
export function magnetFromText(text: string): string | null {
  const first = text.trim().split(/\s+/)[0] ?? ''
  return MAGNET.test(first) ? first : null
}

/** A torrent's own name, when the link carries one. */
export function magnetName(magnet: string): string {
  try {
    return new URL(magnet).searchParams.get('dn')?.trim() ?? ''
  } catch {
    return ''
  }
}

/** A torrent to stream: a magnet link, or a .torrent file on this device. */
export interface TorrentSource { magnet?: string; torrentFile?: string }

/** One file in a torrent, as the engine lists it. `video` is whether playback can select it. */
export interface TorrentFileEntry { index: number; name: string; length: number; video: boolean }
export interface TorrentFileList { infoHash: string; name: string | null; private: boolean; files: TorrentFileEntry[]; totalSize: number }

/** The chooser over the app: while a magnet's metadata is looked up, while a torrent's videos are
 *  chosen from, or to say why neither could happen. Null when it is closed. */
export type TorrentPickerState =
  | { status: 'looking'; name: string }
  | { status: 'choosing'; list: TorrentFileList; choose: (file: TorrentFileEntry) => void }
  | { status: 'failed'; message: string }
export const torrentPicker = writable<TorrentPickerState | null>(null)

/** The chooser's answer, while a choice is open. */
let settlePicker: ((file: TorrentFileEntry | null) => void) | null = null

/** Close the chooser, playing nothing. */
export function closeTorrentPicker() {
  torrentPicker.set(null)
  settlePicker?.(null)
  settlePicker = null
}

const failure = (cause: unknown) => (typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : String(cause))

/** What a torrent holds, from the engine. Nothing downloads yet: a .torrent file is read off disk,
 *  and a magnet's metadata is looked up and kept for the playback that follows. */
async function listTorrent(source: TorrentSource): Promise<TorrentFileList> {
  const [{ invoke }, { torrentEngineNetworkOptions }] = await Promise.all([import('@tauri-apps/api/core'), import('$lib/player/direct-torrent')])
  return invoke<TorrentFileList>('torrent_list_files', {
    magnet: source.magnet ?? null,
    torrentFile: source.torrentFile ?? null,
    timeoutMs: 30_000,
    ...torrentEngineNetworkOptions(),
  })
}

/** Stream one file of a torrent. The player stack loads here, only when something is about to play. */
async function playTorrent(source: TorrentSource, list: TorrentFileList, file: TorrentFileEntry) {
  const { playRawTorrent } = await import('$lib/stremio/play')
  await playRawTorrent(
    { ...source, infoHash: list.infoHash, fileIndex: file.index },
    baseName(file.name).replace(/\.[^.]+$/, ''),
    (state) => { if (state.status === 'error') void notice(state.message ?? 'The torrent could not be opened.') },
  )
}

/** Open a torrent that came from outside the catalog. A single video plays at once. Several (a
 *  season pack, say) ask which one first. A magnet has to be looked up before anything is known,
 *  so the chooser says so while it waits; a .torrent file lists at once. Resolves once playback has
 *  started; false when nothing played, the viewer having been told why. */
export async function openTorrent(source: TorrentSource): Promise<boolean> {
  // Whatever chooser was up (a drop while one waits) is over: it plays nothing.
  closeTorrentPicker()
  if (!source.torrentFile) torrentPicker.set({ status: 'looking', name: magnetName(source.magnet ?? '') || 'Torrent' })
  let list: TorrentFileList
  try {
    list = await listTorrent(source)
  } catch (cause) {
    if (get(torrentPicker)?.status === 'looking') torrentPicker.set({ status: 'failed', message: failure(cause) })
    else await notice(failure(cause))
    return false
  }
  // A magnet's chooser was closed while its metadata was looked up.
  if (!source.torrentFile && get(torrentPicker)?.status !== 'looking') return false
  const videos = list.files.filter((file) => file.video)
  if (!videos.length) {
    const message = 'This torrent holds no video izumi can play.'
    if (get(torrentPicker)?.status === 'looking') torrentPicker.set({ status: 'failed', message })
    else await notice(message)
    return false
  }
  // One video needs no choice. It is still asked for by index: nothing else in the torrent is
  // something the engine should pick instead.
  let chosen: TorrentFileEntry | undefined = videos[0]
  if (videos.length > 1) {
    let choose: (file: TorrentFileEntry | null) => void = () => {}
    const answer = new Promise<TorrentFileEntry | null>((resolve) => {
      choose = (file) => {
        settlePicker = null
        resolve(file)
      }
      settlePicker = choose
    })
    torrentPicker.set({ status: 'choosing', list, choose: (file) => choose(file) })
    chosen = (await answer) ?? undefined
  }
  torrentPicker.set(null)
  if (!chosen) return false
  await playTorrent(source, list, chosen)
  return true
}

/** Open the media files the OS hands izumi — "Open with", a drop on the app's icon, a second
 *  launch while it runs: whatever waited at launch first, then each delivery after. izumi never
 *  asks the OS for this (see `PENDING_OPEN_FILES` in src-tauri/src/lib.rs); it only answers what
 *  the viewer explicitly handed it. Returns the stop function. */
export async function initOpenFiles(): Promise<() => void> {
  const [{ invoke }, { listen }] = await Promise.all([import('@tauri-apps/api/core'), import('@tauri-apps/api/event')])
  const take = async () => {
    const files = await invoke<string[] | null>('take_pending_open_files').catch(() => null)
    if (files?.length) await openDroppedPaths(files)
  }
  await take()
  return listen('open-files-pending', () => { void take() }).catch(() => () => {})
}

/** Listen for files dragged onto the window. `hover` flips while a drag is over it. Somewhere with
 *  no window drops (a plain browser) never fires and stops with a no-op. */
export async function initFileDrop(onDrop: (paths: string[]) => void, hover: (active: boolean) => void): Promise<() => void> {
  try {
    return await getCurrentWebviewWindow().onDragDropEvent((event) => {
      if (event.payload.type === 'enter') hover(true)
      else if (event.payload.type === 'leave') hover(false)
      else if (event.payload.type === 'drop') {
        hover(false)
        if (event.payload.paths.length) onDrop(event.payload.paths)
      }
    })
  } catch {
    return () => {}
  }
}

/** Resolves once the player has loaded a file, or gives up. Listening before the load starts means
 *  the first `player-file-loaded` belongs to it. */
function fileLoaded(listen: typeof import('@tauri-apps/api/event').listen, playerGetProperty: (name: string) => Promise<string>): Promise<void> {
  return new Promise((resolve) => {
    let unlisten: (() => void) | undefined
    const done = () => { unlisten?.(); clearTimeout(timer); resolve() }
    const timer = setTimeout(done, 15_000)
    void listen('player-file-loaded', done)
      .then(async (stop) => {
        unlisten = stop
        // Registered a moment too late for the event, on a fast local file.
        const path = await playerGetProperty('path').catch(() => '')
        if (path && path !== 'idle') done()
      })
      .catch(done)
  })
}

/** Add subtitle and audio files as external tracks. With `afterLoad`, only once the file that is
 *  loading has loaded. */
async function addTracks(afterLoad: boolean, subtitles: readonly string[], audios: readonly string[]): Promise<void> {
  if (!subtitles.length && !audios.length) return
  const [{ playerCommand, playerGetProperty }, { listen }] = await Promise.all([import('$lib/player/native'), import('@tauri-apps/api/event')])
  if (afterLoad) await fileLoaded(listen, playerGetProperty)
  for (const path of subtitles) await playerCommand('sub-add', [path, 'select']).catch(() => {})
  // `auto` lets the language preference choose between these and the file's own audio.
  for (const path of audios) await playerCommand('audio-add', [path, 'auto']).catch(() => {})
}

/** One line in the app shell. It is the only feedback for a drop that opens nothing. */
async function notice(text: string) {
  const { showDeepLinkNotice } = await import('$lib/deep-links')
  showDeepLinkNotice(text)
}

/** Open whatever was dropped on the window or picked in the dialog. */
export async function openDroppedPaths(paths: readonly string[]): Promise<void> {
  const split = splitDroppedPaths(paths)
  const plan = planDrop(split)
  const external = get(enableExternalPlayer)
  if (plan.play) {
    await (await import('$lib/stremio/play')).playRawUrl(toFileUrl(plan.play), baseName(plan.play).replace(/\.[^.]+$/, ''))
    // An external player has the file; tracks beside it are its own to find.
    if (!external) await addTracks(true, plan.subtitles, plan.audios)
    if (plan.moreVideos) await notice(`Playing the first of ${plan.moreVideos + 1} videos`)
    if (split.torrents.length) await notice('Open a torrent file on its own to choose what it plays')
  } else if (plan.torrent) {
    if (await openTorrent({ torrentFile: plan.torrent })) {
      if (!external) await addTracks(true, plan.subtitles, plan.audios)
      if (split.torrents.length > 1) await notice(`Opening the first of ${split.torrents.length} torrents`)
    }
  } else if (plan.subtitles.length || plan.audios.length) {
    if (get(playing)) await addTracks(false, plan.subtitles, plan.audios)
    else await notice('Play a video first, then add its subtitles or audio')
  }
  if (plan.unsupported.length) await notice(`izumi can't open ${plan.unsupported.join(', ')}`)
}

/** Stream the magnet link in pasted text. False for text that holds no magnet. The torrent's own
 *  chooser (or playback) starts from here; it outlives the dialog the text was pasted into. */
export async function openMagnet(text: string): Promise<boolean> {
  const magnet = magnetFromText(text)
  if (!magnet) return false
  void openTorrent({ magnet }).catch(() => notice('The torrent could not be opened.'))
  return true
}
