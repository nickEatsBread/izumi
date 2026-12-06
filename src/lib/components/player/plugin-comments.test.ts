import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SCOPE_TEXT } from '$lib/plugins/manifest'
import { WORKER_PRELUDE } from '$lib/plugins/sandbox'

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
const panel = read('./CommentsPanel.svelte')
const watch = read('./AndroidWatchDetails.svelte')
const host = read('../../plugins/host.ts')
const pane = read('../plugins/PluginPane.svelte')

// The comments a plugin brings (Plugin API 5). Their rules live in plugins/comments.ts and are tested
// there; this pins how the host and the two pages that show threads use them. The behaviour itself
// was checked in a real browser, with a plugin in the real sandbox.
describe('the comments a plugin brings (Plugin API 5)', () => {
  it('is two permissions, said plainly on the install page', () => {
    expect(SCOPE_TEXT.comments).toBe('Bring comments to the discussion panel')
    expect(SCOPE_TEXT['comments.source']).toBe('See which source you play from, and the page of its episode')
  })

  it("stops telling the viewer a plugin sees no source once it is told one", () => {
    expect(pane).toContain("{#if manifest.permissions.scopes.includes('comments.source')}")
    expect(pane).toContain('It runs in a sandbox with no access to your accounts or files. It learns a source only while you have the discussion open.')
    expect(pane).toContain('It runs in a sandbox with no access to your accounts, sources or files.')
  })

  it('is offered to the plugin as one call over the port, answered only with the permission', () => {
    expect(WORKER_PRELUDE).toContain("setComments: (request, threads) => call('ui.setComments', request, threads)")
    expect(host).toContain("case 'ui.setComments': {\n      need(plugin, 'comments')")
    // The sandbox cannot reach the panel itself: a call is the only way out, and izumi checks it.
  })

  it('is asked for when the viewer opens the discussion, never on arrival and never by a closed panel', () => {
    // A search box release is named by its raw file name; that must not reach a plugin either.
    expect(host).toContain('if (media.release) return')
    expect(host).toContain("p.enabled && p.manifest.permissions.scopes.includes('comments') && live.has(p.manifest.id)")
    expect(panel).toMatch(/\$effect\(\(\) => \{\n    if \(!inline && !\$commentsOpen\) return\n    const np = \$nowPlayingMedia\n    if \(!np\) return\n    const source = \$nowPlayingStream\?\.source\n[\s\S]*?\n    askPluginComments\(np\.media, np\.episode, source\)\n  \}\)/)
    expect(watch).toContain('askPluginComments(media, episode, source)')
  })

  it('tells the source only to a plugin with the permission for it', () => {
    expect(host).toContain("seesSource: p.manifest.permissions.scopes.includes('comments.source')")
  })

  it("never outranks the stream's own source, and stands in for one that brings none", () => {
    expect(panel).toContain('const ownComments = $derived($nowPlayingStream?.comments ?? fromPlugins?.own)')
    expect(watch).toContain("ownThread($nowPlayingStream?.comments ?? pluginThreads($pluginComments[discussionKeyOf(media, episode)], $nowPlayingStream?.source, !!$nowPlayingStream?.comments).own)")
    // Seen in a browser: without the third argument the plugin's thread marked own vanished.
    expect(panel).toContain('pluginThreads($pluginComments[discussionKey(np.media, np.episode)], $nowPlayingStream?.source, !!$nowPlayingStream?.comments)')
    // Its other threads follow those, ahead of the usual ones.
    expect(panel).toContain('...(fromPlugins?.extra ?? []).flatMap((comments) => ownThread(comments) ?? []), ...fetched')
  })

  it('asks once for a discussion and a source, and again when the stream names another source', () => {
    for (const page of [panel, watch]) {
      expect(page).toContain('const source = $nowPlayingStream?.source')
      expect(page).toContain('if (asking === askedFor) return')
      expect(page).toContain('askedFor = asking')
    }
  })

  it("takes a stopped plugin's threads away with it", () => {
    expect(host).toMatch(/pluginCards\.update\(\(\{ \[id\]: _, \.\.\.rest \}\) => rest\)\n  forgetPluginComments\(id\)/)
  })
})
