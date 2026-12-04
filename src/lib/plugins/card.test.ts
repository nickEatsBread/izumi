import { describe, expect, it } from 'vitest'
import { activeCard, cardKindFor, cardLink, cleanCards, type PluginCardText } from './card'
import { parseManifest } from './manifest'
import type { InstalledPlugin } from './registry'

// A plugin shaped like a song-name card (API 3), as it stands once installed.
const raw = {
  app: 'izumi', kind: 'plugin', schemaVersion: 1, pluginApi: 3,
  id: 'watch.izumi.songbird', name: 'Songbird', version: '1.0.0', author: 'Izumi',
  description: 'Names the opening that plays.',
  main: { path: 'main.js', sha256: 'a'.repeat(64) },
  permissions: {
    scopes: ['network', 'player.events', 'player.card'],
    network: { domains: ['*.music.example', 'nas.local'], reason: 'Looks the song up, and opens the search you pick.' },
  },
  settings: [
    { id: 'platform', type: 'select', label: 'Search on', default: 'tune', options: [{ value: 'tune', label: 'Tune' }, { value: 'note', label: 'Note' }, { value: 'none', label: 'Nowhere' }] },
  ],
  card: { setting: 'platform', search: { tune: 'https://tune.music.example/search?q={q}', note: 'https://note.music.example/find/{q}', nowhere: 'https://nas.local/find/{q}' } },
}
const manifest = parseManifest(raw)
const installed = (patch: Partial<InstalledPlugin> = {}): InstalledPlugin =>
  ({ manifest, origin: 'https://store.example/index.json', enabled: true, grantHash: 'b'.repeat(64), settings: { platform: 'tune' }, installedAt: 0, ...patch })

describe('what a plugin sends to ui.setCard', () => {
  it('takes one card or a list, for the opening and the ending', () => {
    expect(cleanCards({ segment: 'op', title: ' 群青 ' })).toEqual({ op: { title: '群青', subtitle: undefined, query: undefined } })
    expect(cleanCards([{ segment: 'op', title: 'A', subtitle: 'X' }, { segment: 'ed', title: 'B', query: 'Y' }])).toEqual({
      op: { title: 'A', subtitle: 'X', query: undefined },
      ed: { title: 'B', subtitle: undefined, query: 'Y' },
    })
    // The last one for a kind wins, as a panel's state does.
    expect(cleanCards([{ segment: 'op', title: 'A' }, { segment: 'op', title: 'B' }])).toEqual({ op: { title: 'B', subtitle: undefined, query: undefined } })
  })

  it('clears on null and drops what names no kind or has no title', () => {
    expect(cleanCards(null)).toBeNull()
    expect(cleanCards(undefined)).toBeNull()
    expect(cleanCards([{ segment: 'recap', title: 'A' }, { segment: 'op' }, { segment: 'op', title: '   ' }, { segment: 'ed', title: 5 }, 'text'])).toEqual({})
    expect(cleanCards('nothing')).toEqual({})
  })

  it('keeps text short', () => {
    const cards = cleanCards({ segment: 'ed', title: 't'.repeat(500), subtitle: 's'.repeat(500), query: 'q'.repeat(500), image: 'https://evil.test/x.png' })
    expect(cards?.ed).toEqual({ title: 't'.repeat(120), subtitle: 's'.repeat(200), query: 'q'.repeat(200) })
    expect(cards?.ed).not.toHaveProperty('image')
  })
})

describe('where a click goes', () => {
  const text = { title: '紅蓮華', subtitle: 'LiSA' }

  it('searches the title and the subtitle on the platform the viewer picked', () => {
    // Spelled out: two URL objects compare equal whatever they point at.
    const where = (plugin: InstalledPlugin, card: PluginCardText) => { const link = cardLink(plugin, card); return { url: link.url?.href ?? null, platform: link.platform } }
    expect(where(installed(), text)).toEqual({ url: 'https://tune.music.example/search?q=%E7%B4%85%E8%93%AE%E8%8F%AF%20LiSA', platform: 'Tune' })
    expect(where(installed({ settings: { platform: 'note' } }), { ...text, query: '紅蓮華 LiSA TV size' })).toEqual({ url: 'https://note.music.example/find/%E7%B4%85%E8%93%AE%E8%8F%AF%20LiSA%20TV%20size', platform: 'Note' })
    expect(cardLink(installed(), { title: 'A' }).url?.href).toBe('https://tune.music.example/search?q=A')
  })

  it('is no link until the viewer picks a platform, or when the plugin names no page for that pick', () => {
    expect(cardLink(installed({ settings: {} }), text)).toEqual({ url: null })
    expect(cardLink(installed({ settings: { platform: 'other' } }), text)).toEqual({ url: null })
    expect(cardLink({ ...installed(), manifest: { ...manifest, card: undefined } }, text)).toEqual({ url: null })
  })

  it('is checked again here, the way a fetch is, so an address the network guard refuses is no link', () => {
    // `nas.local` passes the manifest's shape rules; the network guard knows it for a local name.
    expect(manifest.card?.search.nowhere).toContain('nas.local')
    expect(cardLink(installed({ settings: { platform: 'nowhere' } }), text)).toEqual({ url: null })
  })
})

describe('which card shows', () => {
  const op = { title: 'A' }, ed = { title: 'B' }
  const first = installed(), second = installed()

  it('is the first enabled plugin with one for this part of the episode', () => {
    expect(activeCard([first, second], { 'watch.izumi.songbird': { op, ed } }, 'op')?.text).toBe(op)
    expect(activeCard([first, second], { 'watch.izumi.songbird': { op, ed } }, 'ed')?.text).toBe(ed)
    expect(activeCard([first, second], { 'watch.izumi.other': { op } }, 'op')).toBeNull()
    expect(activeCard([first, second], { 'watch.izumi.songbird': { ed } }, 'op')).toBeNull()
    expect(activeCard([], { 'watch.izumi.songbird': { op } }, 'op')).toBeNull()
  })

  it('skips a plugin that is switched off', () => {
    const off = installed({ enabled: false })
    const other = { ...installed(), manifest: parseManifest({ ...raw, id: 'watch.izumi.other' }) }
    expect(activeCard([off, other], { 'watch.izumi.songbird': { op }, 'watch.izumi.other': { op: ed } }, 'op')?.plugin).toBe(other)
  })

  it('has no card for a recap or a preview', () => {
    expect(cardKindFor({ type: 'op' })).toBe('op')
    expect(cardKindFor({ type: 'ed' })).toBe('ed')
    expect(cardKindFor({ type: 'recap' })).toBeNull()
    expect(cardKindFor({ type: 'preview' })).toBeNull()
    expect(cardKindFor(undefined)).toBeNull()
  })
})
