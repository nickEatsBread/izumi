/** The discussion threads a plugin brings (Plugin API 5): what izumi asks it, what it keeps of the
 *  answer, and where the answer puts its threads among the usual ones. A plugin sends plain text and
 *  pages on the domains the viewer approved; izumi checks all of it here, draws it itself, and is the
 *  only one that opens a page or puts a frame in the panel. This file has no window or Tauri in it,
 *  so its rules are tested on their own. */
import { get, writable } from 'svelte/store'
import { checkPluginUrl } from './network'
import type { PluginManifest } from './manifest'
import { OWN_COMMENTS_ID, sourceComments, type CommentsSource } from '$lib/comments/source'
import { discussionKey } from '$lib/comments/key'
import type { Media } from '$lib/anilist/types'
import type { StreamComment, StreamComments } from '$lib/stremio/parse'

/** What izumi asks a plugin, as the `comments` event: sent when the viewer opens the discussion of an
 *  episode, and answered with `izumi.ui.setComments(request, threads)`. */
export interface CommentsAsk {
  /** Goes back with the answer. */
  request: string
  anilistId: number | null
  malId: number | null
  titles: string[]
  episode: number | null
  isMovie: boolean
  /** Where the episode plays from: the source's name, and the page of the episode on its site when
   *  izumi knows one. Only for a plugin with the `comments.source` permission. */
  source?: { name: string; url?: string }
}

/** Threads one plugin may bring for one discussion. One frame shows at a time, and a list of tabs
 *  has room for a few; more than this is not kept. */
export const MAX_PLUGIN_THREADS = 4
/** The whole answer, as text. Comments are plain text, so there is no reason for more. */
export const MAX_PLUGIN_COMMENTS_CHARS = 512 * 1024
/** How long a round of answers stands: as long as the usual threads (comments/index.ts), so a page
 *  that shows the same discussion again asks nothing. */
export const COMMENTS_TTL_MS = 10 * 60 * 1000
/** How long a request stays open for its answer. */
const ANSWER_MS = 2 * 60 * 1000
const MAX_DISCUSSIONS = 32

/** One thread of a plugin's answer. `own` marks the one that is the stream's own discussion: the
 *  comments of the site the episode plays from. */
export interface PluginThread { own: boolean; comments: Omit<StreamComments, 'id'> }

/** What a plugin was asked for one discussion, in the shape the event takes. */
export function commentsAsk(
  media: Media, episode: number | null | undefined, source: CommentsSource | undefined,
  manifest: Pick<PluginManifest, 'permissions'>, request: string,
): CommentsAsk {
  const titles = [...new Set([media.title.romaji, media.title.english, media.title.userPreferred].filter((t): t is string => !!t))]
  return {
    request,
    anilistId: media.id,
    malId: media.idMal ?? null,
    titles,
    episode: episode ?? null,
    isMovie: media.format === 'MOVIE',
    // Which source is playing is the viewer's business: a plugin is told it only with the permission.
    ...(source && manifest.permissions.scopes.includes('comments.source')
      ? { source: { name: source.name, ...(source.pageUrl ? { url: source.pageUrl } : {}) } }
      : {}),
  }
}

/** What a plugin sent to `ui.setComments`: `null` for nothing, else one thread or a short list, each
 *  in the shape of a source's `izumi.comments` (docs/PLUGINS.md) with `own` optional. `threads` is
 *  what izumi keeps and `dropped` says what it left out, for the plugin's log. Throws an Error a
 *  plugin can read. */
export function cleanPluginComments(
  value: unknown, manifest: Pick<PluginManifest, 'comments' | 'permissions'>,
): { threads: PluginThread[]; dropped: string[] } {
  if (value == null) return { threads: [], dropped: [] }
  let size: number
  try { size = JSON.stringify(value)?.length ?? 0 } catch { size = Number.POSITIVE_INFINITY }
  if (size > MAX_PLUGIN_COMMENTS_CHARS) throw new Error(`ui.setComments: the answer is longer than ${MAX_PLUGIN_COMMENTS_CHARS} characters`)
  const label = manifest.comments?.label ?? ''
  // The browser only opens, and the panel only frames, an address the viewer approved at install.
  const domains = manifest.permissions.network?.domains ?? []
  const onPage = (address: string | undefined): address is string =>
    !!address && checkPluginUrl(address, domains) instanceof URL
  const many = Array.isArray(value)
  const threads: PluginThread[] = []
  const dropped: string[] = []
  const note = (text: string) => { if (dropped.length < 8) dropped.push(text) }
  if (many && value.length > MAX_PLUGIN_THREADS) note(`${value.length - MAX_PLUGIN_THREADS} threads over the ${MAX_PLUGIN_THREADS} kept were not kept`)
  const list = many ? value.slice(0, MAX_PLUGIN_THREADS) : [value]
  list.forEach((raw, index) => {
    const sent = sourceComments(raw, label)
    if (!sent) { note(`thread ${index + 1} has nothing to show`); return }
    // The panel shows one frame at a time, and it is the stream's own: the first thread marked own.
    const own = !threads.some((thread) => thread.own) && !!raw && typeof raw === 'object' && (raw as { own?: unknown }).own === true
    const { id: _id, url, embedUrl, comments, ...rest } = sent
    const threadUrl = onPage(url) ? url : undefined
    if (url && !threadUrl) note(`thread ${index + 1}: its page is not on an approved domain`)
    let frame: string | undefined
    if (onPage(embedUrl)) frame = embedUrl
    else if (embedUrl) note(`thread ${index + 1}: its frame is not on an approved domain`)
    if (frame && !own) { note(`thread ${index + 1}: only the stream's own thread (own: true) can be a frame`); frame = undefined }
    let links = 0
    const kept = (all: StreamComment[] | undefined): StreamComment[] | undefined => all?.map(({ url: link, replies, ...comment }) => {
      const keptLink = onPage(link) ? link : undefined
      if (link && !keptLink) links += 1
      const nested = kept(replies)
      return { ...comment, ...(keptLink ? { url: keptLink } : {}), ...(nested?.length ? { replies: nested } : {}) }
    })
    const body = kept(comments)
    if (links) note(`${links} comment ${links === 1 ? 'link is' : 'links are'} not on an approved domain`)
    if (!threadUrl && !frame && !body?.length) { note(`thread ${index + 1} has nothing left to show`); return }
    threads.push({ own, comments: {
      ...rest,
      ...(threadUrl ? { url: threadUrl } : {}),
      ...(body?.length ? { comments: body } : {}),
      ...(frame ? { embedUrl: frame } : {}),
    } })
  })
  return { threads, dropped }
}

/** One discussion's answers: what each plugin was asked (which source, or none of its business), and
 *  what it answered, in the order the plugins were asked. */
export interface PluginAnswers {
  /** The source the source-told plugins were asked about. */
  source: string
  answers: Record<string, PluginThread[]>
  /** For each plugin asked, the source it was asked about, or '' for one that is never told. */
  round: Record<string, string>
}

/** Every plugin's answers, by discussion (`comments/key.ts`). */
export const pluginComments = writable<Record<string, PluginAnswers>>({})

/** The source as a plugin is told it, for telling one answer from another's. */
export const sourceKey = (source: CommentsSource | undefined): string => (source ? `${source.name}\n${source.pageUrl ?? ''}` : '')

/** Where a plugin's threads go among the others. The stream's own source speaks first: while it brings
 *  comments (`sourceOwn`), every plugin's thread is an ordinary one behind them. When it brings none,
 *  the first plugin that marked a thread `own` stands in its place: first, opened on, and the one
 *  frame, and every other thread is an ordinary one behind it. A plugin told the source has answered
 *  about one source, so its threads are this discussion's only while that one plays. */
export function pluginThreads(entry: PluginAnswers | undefined, source: CommentsSource | undefined, sourceOwn = false): { own?: StreamComments; extra: StreamComments[] } {
  const out: { own?: StreamComments; extra: StreamComments[] } = { extra: [] }
  if (!entry) return out
  const of = sourceKey(source)
  let own = false
  for (const [plugin, threads] of Object.entries(entry.answers)) {
    if (entry.round[plugin] && entry.round[plugin] !== of) continue
    threads.forEach((thread, index) => {
      // Known by this id wherever the thread is shown: the list builds its own copy of it.
      const claim = thread.own && !own && !sourceOwn
      if (claim) own = true
      const comments: StreamComments = { id: claim ? OWN_COMMENTS_ID : `izumi:plugin:${plugin}:${index}`, ...thread.comments }
      if (claim) { out.own = comments; return }
      // One frame shows at a time, and it is the stream's own.
      const { embedUrl: _embedUrl, ...rest } = comments
      out.extra.push(rest)
    })
  }
  return out
}

const askedAt = new Map<string, number>()
/** Requests open for an answer: the request, the discussion it was asked for, and the plugins still to answer it. */
const pending = new Map<string, { key: string; at: number; waiting: Set<string> }>()

/** Opens a round of asks for one discussion: the plugins to send the `comments` event to, or none
 *  when each was asked lately and its answer still stands. A plugin is asked again when it is new
 *  here, or when it is told the source and the source changed. */
export function beginComments(
  media: Media, episode: number | null | undefined, source: CommentsSource | undefined,
  plugins: readonly { id: string; seesSource: boolean }[], request: string, now = Date.now(),
): string[] {
  const key = discussionKey(media, episode)
  const was = askedAt.get(key)
  const before = was != null && now - was < COMMENTS_TTL_MS ? get(pluginComments)[key] : undefined
  const of = sourceKey(source)
  const asked = plugins.filter((plugin) => before?.round[plugin.id] !== (plugin.seesSource ? of : ''))
  if (asked.length) {
    askedAt.delete(key)
    askedAt.set(key, now)
    const answers = { ...before?.answers }
    const round = { ...before?.round }
    // Asked in this order, so that is the order their answers are read in.
    for (const plugin of asked) {
      answers[plugin.id] = []
      round[plugin.id] = plugin.seesSource ? of : ''
    }
    // A plugin answers the last request it was asked: it comes off any still open for this discussion.
    const waiting = new Set(asked.map((plugin) => plugin.id))
    for (const [id, open] of pending) {
      if (now - open.at > ANSWER_MS) { pending.delete(id); continue }
      if (open.key !== key) continue
      for (const plugin of asked) open.waiting.delete(plugin.id)
      if (!open.waiting.size) pending.delete(id)
    }
    pending.set(request, { key, at: now, waiting })
    pluginComments.update((all) => ({ ...all, [key]: { source: of, answers, round } }))
  }
  // Map iteration is insertion-ordered, so the first key is the oldest entry.
  while (askedAt.size > MAX_DISCUSSIONS) {
    const oldest = askedAt.keys().next()
    if (oldest.done) break
    askedAt.delete(oldest.value)
    pluginComments.update(({ [oldest.value]: _, ...rest }) => rest)
  }
  return asked.map((plugin) => plugin.id)
}

/** Files a plugin's answer where it was asked for. Null when the request is not open for that plugin
 *  any more (answered, asked again, or too late), so a second answer to a superseded request is
 *  ignored; else what was left out of the answer, for the plugin's log. */
export function takeCommentsAnswer(
  pluginId: string, manifest: Pick<PluginManifest, 'comments' | 'permissions'>, request: unknown, value: unknown, now = Date.now(),
): string[] | null {
  const open = pending.get(String(request))
  if (!open || now - open.at > ANSWER_MS || !open.waiting.delete(pluginId)) return null
  if (!open.waiting.size) pending.delete(String(request))
  const { threads, dropped } = cleanPluginComments(value, manifest)
  pluginComments.update((all) => {
    const entry = all[open.key]
    return entry ? { ...all, [open.key]: { ...entry, answers: { ...entry.answers, [pluginId]: threads } } } : all
  })
  return dropped
}

/** A plugin that stopped (switched off, updated, removed) takes its threads with it. */
export function forgetPluginComments(pluginId: string): void {
  pending.forEach((open) => open.waiting.delete(pluginId))
  pluginComments.update((all) => Object.fromEntries(Object.entries(all).map(([key, entry]) => [key, {
    ...entry,
    answers: Object.fromEntries(Object.entries(entry.answers).filter(([id]) => id !== pluginId)),
    round: Object.fromEntries(Object.entries(entry.round).filter(([id]) => id !== pluginId)),
  }])))
}

/** Forgets every answer and request (used by tests). */
export function resetPluginComments(): void {
  askedAt.clear()
  pending.clear()
  pluginComments.set({})
}
