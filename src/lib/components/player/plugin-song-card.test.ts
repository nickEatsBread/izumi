import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SCOPE_TEXT } from '$lib/plugins/manifest'
import { WORKER_PRELUDE } from '$lib/plugins/sandbox'

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
const card = read('./PluginSongCard.svelte')
const overlay = read('./PlayerOverlay.svelte')
const host = read('../../plugins/host.ts')
const sandbox = read('../../plugins/sandbox.ts')

// The card itself (Plugin API 3). Its rules live in plugins/card.ts and are tested there; this
// pins how the player uses them.
describe('a plugin\'s card over the opening or ending', () => {
  it('is a button only when a click has somewhere to go, and opens that page itself', () => {
    expect(card).toContain("{#if card.url}")
    expect(card).toMatch(/<button[\s\S]*?data-part="player\.card" data-kind=\{card\.kind\}/)
    expect(card).toMatch(/<div data-part="player\.card" data-kind=\{card\.kind\}/)
    expect(card).toContain("import { openUrl } from '@tauri-apps/plugin-opener'")
    expect(card).toContain('void openUrl(url.href).catch(() => {})')
    // A click must not also reach the video, which pauses on click.
    expect(card).toContain('event.stopPropagation(); if (card.url) open(card.url)')
  })

  it('shows text the host cleaned, and nothing a plugin could draw itself', () => {
    expect(card).toContain('kind ? activeCard($installedPlugins, $pluginCards, kind) : null')
    expect(card).toContain('{card.text.title}')
    expect(card).toContain('{card.text.subtitle}')
    expect(card).not.toMatch(/\{@html/)
    expect(card).not.toMatch(/<img/)
  })

  it('stays out of screenshots and clips, and does not move for a viewer who asked for less motion', () => {
    expect(card).toContain('class="izumi-hud absolute')
    expect(card).toContain("matchMedia('(prefers-reduced-motion: reduce)').matches")
    expect(card).toContain('duration: still ? 0 : 320')
  })

  it('comes and goes through its own block, so its way in and out plays', () => {
    // Seen in a browser: mounted and unmounted by a block of the player's, the card just appeared.
    expect(overlay).toContain('<PluginSongCard kind={cardKind} />')
    expect(overlay).not.toContain('{#if cardKind}')
    expect(card).toMatch(/\{#if card\}[\s\S]*transition:fly=\{roll\}>/)
  })

  it('is asked for only while the controls are up, outside an auto-skip, a menu, the small player and a float', () => {
    expect(overlay).toContain('controlsVisible && !autoSkipCurrent && !gmMode && !docked && !$pictureInPicture')
    expect(overlay).toContain('!$playerMenuOpen && !$trackMenuOpen && !subtitleEditorOpen && $openPluginPanel === null')
    expect(overlay).toContain('? cardKindFor(currentSeg) : null')
  })

  it('gives Enter to the card when the viewer focused it: inside an opening Enter is otherwise the skip key', () => {
    expect(overlay).toContain(`if (e.key === 'Enter' && e.target instanceof Element && e.target.closest('[data-part="player.card"]')) return`)
  })

  it('reports the opening and ending to plugins with the rest of the status, and clears them with the player', () => {
    expect(overlay).toContain('skipWindows.set(toSkipWindows(segments))')
    expect(overlay).toContain('return () => skipWindows.set([])')
    expect(host).toContain('paused: paused === \'yes\', segments: get(skipWindows)')
  })
})

describe('the plugin calls behind it', () => {
  it('exposes ui.setCard to the plugin, and answers it only with the permission', () => {
    expect(sandbox).toContain('setCard: (state) => call(\'ui.setCard\', state)')
    expect(host).toContain(`case 'ui.setCard': {\n      need(plugin, 'player.card')`)
  })

  it('takes what the host cleaned, clears on null, and forgets a stopped plugin\'s cards', () => {
    expect(host).toContain('const cards = cleanCards(args[0])')
    expect(host).toContain('if (!cards) { const { [id]: _, ...rest } = all; return rest }')
    expect(host).toContain('pluginCards.update(({ [id]: _, ...rest }) => rest)')
  })

  it('tells the viewer what the permission gives, in the words of the others', () => {
    expect(SCOPE_TEXT['player.card']).toBe('Show a card over the video while an opening or ending plays')
  })
})
