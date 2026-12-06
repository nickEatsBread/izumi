import { m } from '$lib/paraglide/messages.js'
import type { StreamComments } from '$lib/stremio/parse'
import type { DiscussionThread } from './types'

/** The comments of the stream that is playing, as the panel's list holds a thread. */
export function ownThread(own: StreamComments | undefined): DiscussionThread | undefined {
  if (!own) return undefined
  return { ...own, source: own.source || m.comments_own_source(), title: own.title || m.comments_own_title() }
}

/** The comments of the stream that is playing, in front of the usual ones. The stream's own are what
 *  the viewer is watching, so they come first and the panel opens on them; with none, the list is the
 *  usual one unchanged. The panel shows one frame at a time, so when the stream's own comments are a
 *  frame, it takes the place of the usual embeddable thread. */
export function withOwnComments(own: StreamComments | undefined, usual: DiscussionThread[]): DiscussionThread[] {
  const thread = ownThread(own)
  if (!thread) return usual
  const isFrame = !!thread.embedUrl
  return [thread, ...usual.filter((other) => !(isFrame && (other.embedUrl || other.scriptEmbed)))]
}
