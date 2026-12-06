/** The comments a source brings with its own stream (`izumi.comments`): what izumi keeps of what the
 *  source sent, checked before anything else sees it. The answer comes from a source, so anything that
 *  is not plain text in a plausible size is dropped. This file has no window or Tauri in it, so its
 *  rules are tested on their own. */
import type { Stream, StreamComment, StreamComments } from '$lib/stremio/parse'

const MAX_LABEL = 60
const MAX_TITLE = 200
const MAX_AUTHOR = 80
const MAX_BODY = 4_000
const MAX_URL = 2_000
const MAX_ID = 200
/** Comments kept at the top of a thread, and with their replies; the panel keys each by its id. */
const MAX_TOP = 50
const MAX_TOTAL = 150
/** Reply levels kept. */
const MAX_DEPTH = 4
/** Before this many milliseconds is 1973, so a smaller number is seconds, the way most APIs send time. */
const FIRST_MS = 1e11

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** `max` characters, never cutting a pair of UTF-16 units in two: half of one is not text. */
function cut(value: string, max: number): string {
  if (value.length <= max) return value
  const unit = value.charCodeAt(max - 1)
  return value.slice(0, unit >= 0xd800 && unit <= 0xdbff ? max - 1 : max)
}

/** Plain text: no control character other than the line breaks and tabs a comment is written with. */
function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const clean = value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim()
  return clean ? cut(clean, max) : undefined
}

/** An https address with no credentials in it. */
function page(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_URL) return undefined
  let url: URL
  try { url = new URL(value) } catch { return undefined }
  if (url.protocol !== 'https:' || url.username || url.password) return undefined
  return url.href
}

function when(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return undefined
  return value < FIRST_MS ? value * 1000 : value
}

/** What a list may still take, shared by a whole thread so replies cannot grow past it. */
type Budget = { left: number; seen: Set<string> }

/** The comment's own id, or its number in the thread when it sent none; never one taken already. */
function idOf(value: unknown, budget: Budget): string {
  const base = (typeof value === 'string' && value.trim()) || (typeof value === 'number' && Number.isFinite(value) ? String(value) : '')
  const made = () => cut(base || `#${budget.seen.size}`, MAX_ID)
  let id = made()
  for (let n = 2; budget.seen.has(id); n++) id = `${cut(base || `#${budget.seen.size}`, MAX_ID - 6)}~${n}`
  budget.seen.add(id)
  return id
}

function commentsOf(raw: unknown, source: string, budget: Budget, depth: number): StreamComment[] | undefined {
  if (!Array.isArray(raw) || depth >= MAX_DEPTH) return undefined
  const out: StreamComment[] = []
  for (const item of raw) {
    if (out.length >= MAX_TOP || budget.left <= 0) break
    const value = record(item)
    const body = text(value?.body, MAX_BODY)
    // A comment is its text. Everything else may be missing.
    if (!value || !body) continue
    budget.left -= 1
    const author = text(value.author, MAX_AUTHOR)
    const createdAt = when(value.createdAt)
    const url = page(value.url)
    const replies = commentsOf(value.replies, source, budget, depth + 1)
    out.push({
      id: idOf(value.id, budget), source, body,
      ...(author ? { author } : {}),
      ...(typeof value.score === 'number' && Number.isFinite(value.score) ? { score: Math.round(Math.max(-1e9, Math.min(1e9, value.score))) } : {}),
      ...(createdAt ? { createdAt } : {}),
      ...(url ? { url } : {}),
      ...(replies?.length ? { replies } : {}),
    })
  }
  return out.length ? out : undefined
}

/** How many comments a list holds with its replies. */
function countOf(list: StreamComment[]): number {
  return list.reduce((n, comment) => n + 1 + (comment.replies ? countOf(comment.replies) : 0), 0)
}

/** The id of the thread a stream's own source brings. The panel knows a thread by it wherever the
 *  thread is shown: the list builds its own copy of the thread, so an object is never compared. */
export const OWN_COMMENTS_ID = 'own:comments'

/** A source's `izumi.comments` as the panel can show it, or undefined when it holds nothing to show:
 *  no comment, no page and no frame. `label` is the source's display name, for the panel's tab. */
export function sourceComments(raw: unknown, label: string): StreamComments | undefined {
  const value = record(raw)
  if (!value) return undefined
  const source = text(label, MAX_LABEL) ?? ''
  const comments = commentsOf(value.comments, source, { left: MAX_TOTAL, seen: new Set() }, 0)
  const url = page(value.url)
  const embedUrl = page(value.embedUrl)
  if (!comments && !url && !embedUrl) return undefined
  // The count the source names, or the comments kept when it names none or fewer.
  const count = typeof value.count === 'number' && Number.isFinite(value.count) && value.count >= 0 ? Math.floor(value.count) : 0
  const replyCount = Math.max(count, comments ? countOf(comments) : 0)
  const title = text(value.title, MAX_TITLE)
  return {
    id: OWN_COMMENTS_ID, source,
    ...(title ? { title } : {}),
    ...(replyCount ? { replyCount } : {}),
    ...(url ? { url } : {}),
    ...(comments ? { comments } : {}),
    ...(embedUrl ? { embedUrl } : {}),
  }
}

/** A source that answers with several streams for one episode need not repeat its comments on each:
 *  the first stream of its answer that brings them gives them to all of them, so the comments show
 *  whichever of them plays. */
export function shareComments(streams: Stream[]): Stream[] {
  const comments = streams.find((stream) => stream.__comments)?.__comments
  if (!comments) return streams
  return streams.map((stream) => stream.__comments ? stream : { ...stream, __comments: comments })
}

/** What the player tells a plugin that brings comments about where the stream comes from (Plugin API
 *  5): the name the source picker shows for it, and the page of its episode on its site. Never the
 *  stream's own address, which can carry an account's credentials. */
export interface CommentsSource { name: string; pageUrl?: string }

/** The page of an episode on its source's site, when the source names one that is a page. */
export function episodePage(raw: unknown): string | undefined {
  return page(raw)
}

/** The same streams, each with the page of their episode on the source's site, when it is one. */
export function withEpisodePage(streams: Stream[], raw: unknown): Stream[] {
  const pageUrl = episodePage(raw)
  return pageUrl ? streams.map((stream) => ({ ...stream, __pageUrl: pageUrl })) : streams
}

/** Where a stream comes from, as far as the player may say: its source's name, and the page of its
 *  episode when the source named one. A stream that names no source (a file, a link the viewer
 *  pasted) tells nothing. */
export function streamSource(stream: Stream): CommentsSource | undefined {
  const name = (stream.__origin?.name ?? stream.__addonName ?? '').trim()
  if (!name) return undefined
  return { name: name.slice(0, MAX_LABEL), ...(stream.__pageUrl ? { pageUrl: stream.__pageUrl } : {}) }
}
