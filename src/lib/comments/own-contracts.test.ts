import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The comments a stream's own source brings are third-party content, so where they are shown is held
// to a few rules. These read the two pages that show them; the behaviour itself is covered by the
// tests of source.ts, embed.ts, own.ts and mobile.ts, and was checked in a real browser.
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const panel = read('../components/player/CommentsPanel.svelte')
const watch = read('../components/player/AndroidWatchDetails.svelte')

describe("a stream's own comments in the player panel", () => {
  it('are known by the id they carry, never by the object', () => {
    // The list builds its own copy of the thread; comparing objects once let a frame load unasked.
    expect(panel).toContain('const embedIsOwn = $derived(embedThread?.id === OWN_COMMENTS_ID)')
    expect(watch).toContain('discussion?.thread.id === OWN_COMMENTS_ID')
  })

  it('puts no frame in the page before the viewer has agreed to its origin', () => {
    expect(panel).toContain('const embedNeedsOk = $derived(embedIsOwn && !embedAgreed($agreedEmbedOrigins, embedUrl))')
    expect(panel).toContain('const embedMounted = $derived(!!embedSrc && !embedNeedsOk &&')
    expect(panel).toContain('{#if embedActive && embedNeedsOk}')
    expect(panel).toContain('agreeToEmbed(embedUrl!)')
    expect(watch).toContain('const ownNeedsOk = $derived(!!own?.embedUrl &&')
    // The question has its own branch, ahead of the two that hold a frame.
    expect(watch.indexOf('{:else if ownNeedsOk}')).toBeLessThan(watch.indexOf("{:else if discussion?.kind === 'disqus'}"))
    expect(watch.indexOf('{:else if ownNeedsOk}')).toBeLessThan(watch.indexOf("{:else if discussion?.kind === 'embed'}"))
  })

  it('opens on them, and keeps a tab the viewer picked, the list of all of them included', () => {
    expect(panel).toContain("if (filter === 'All' || (filter && sources.includes(filter))) return filter")
    expect(panel).toContain('if (own) return own.source')
    expect(panel).toContain("const settling = $derived(loading && !ownActive)")
    expect(panel).toContain('{#if !settling && sources.length > 1}')
  })

  it("does not answer the forum's reaction messages for another site's Disqus comments", () => {
    expect(panel).toContain('if (embedIsOwn) return')
    expect(panel).toContain('disqusEmbedSrc(embedUrl, embedIsOwn)')
  })
})

describe('the Disqus loader for another site', () => {
  const loader = read('../../../static/disqus-embed.html')

  it('leaves out the reactions strip when asked to be plain', () => {
    expect(loader).toContain("var plain = q.get('izumi_plain') === '1';")
    expect(loader).toContain('if (!plain) (function renderReactions() {')
  })
})
