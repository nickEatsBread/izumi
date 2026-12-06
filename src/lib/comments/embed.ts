import { persisted } from 'svelte-persisted-store'

/** Disqus' comments frame. It shows the thread of whatever forum and page it is given, and renders
 *  only through izumi's loader page, never on its own. */
export const DISQUS_EMBED_ORIGIN = 'https://disqus.com'

export function isDisqusEmbed(url: string | undefined): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === 'disqus.com' && parsed.pathname.startsWith('/embed/comments')
  } catch { return false }
}

/** The origin a frame's content comes from, which is what the viewer agrees to once. Disqus comments
 *  load from disqus.com whatever page they are for; any other frame from the page's own origin. */
export function embedOrigin(url: string | undefined): string | null {
  if (isDisqusEmbed(url)) return DISQUS_EMBED_ORIGIN
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' ? parsed.origin : null
  } catch { return null }
}

// The origins whose comments the viewer has agreed to load in a frame. Comments a source brings with
// its stream are that site's own content (its ads, its trackers, whatever it shows), so the first
// frame from an origin asks, and nothing is requested from that origin before the answer.
export const agreedEmbedOrigins = persisted<string[]>('comments-embed-origins-v1', [])

/** Whether a frame may load now: only from an origin the viewer already agreed to. */
export function embedAgreed(origins: readonly string[], url: string | undefined): boolean {
  const origin = embedOrigin(url)
  return !!origin && origins.includes(origin)
}

/** Remember the viewer's OK for the origin a frame loads from. */
export function agreeToEmbed(url: string): void {
  const origin = embedOrigin(url)
  if (!origin) return
  agreedEmbedOrigins.update((list) => (list.includes(origin) ? list : [...list, origin]))
}
