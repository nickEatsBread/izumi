/** A plugin's card over the video (Plugin API 3): what the opening or the ending that plays is
 *  called. The plugin sends text and nothing else. izumi draws the card, decides when it shows, and
 *  is the only one that opens a page from it, on a platform the viewer picked in the plugin's
 *  settings. This file has no window or Tauri in it, so its rules are tested on their own. */
import { cardSearchUrl } from './manifest'
import { checkPluginUrl } from './network'
import type { InstalledPlugin } from './registry'

export type PluginCardKind = 'op' | 'ed'
export interface PluginCardText {
  title: string
  subtitle?: string
  /** What a click searches. The title and the subtitle when left out. */
  query?: string
}
/** One card per kind: the last one the plugin sent for it. */
export type PluginCardState = Partial<Record<PluginCardKind, PluginCardText>>

/** What a plugin may send to `ui.setCard`: one card or a short list, each for the opening or the
 *  ending. `null` clears the plugin's cards. A card that names neither, or has no title, is dropped. */
export function cleanCards(value: unknown): PluginCardState | null {
  if (value == null) return null
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
  const cards: PluginCardState = {}
  for (const raw of Array.isArray(value) ? value.slice(0, 8) : [value]) {
    const card = obj(raw)
    const kind: PluginCardKind | null = card.segment === 'ed' ? 'ed' : card.segment === 'op' ? 'op' : null
    const title = str(card.title, 120)
    if (!kind || !title) continue
    cards[kind] = { title, subtitle: str(card.subtitle, 200), query: str(card.query, 200) }
  }
  return cards
}

export interface ShownCard {
  /** Which part of the episode it is for. */
  kind: PluginCardKind
  plugin: InstalledPlugin
  text: PluginCardText
  /** Where a click goes. Null until the viewer picks a platform, or when the plugin names no page
   *  for that pick: the card then only says what is playing. */
  url: URL | null
  /** The platform's name as the plugin's settings list it. */
  platform?: string
}

/** The page a click opens: the plugin's template for the platform the viewer picked, checked again
 *  here the way every fetch is. */
export function cardLink(plugin: InstalledPlugin, text: PluginCardText): Pick<ShownCard, 'url' | 'platform'> {
  const card = plugin.manifest.card
  if (!card) return { url: null }
  const picked = String(plugin.settings[card.setting] ?? '')
  const template = card.search[picked]
  if (!template) return { url: null }
  const domains = plugin.manifest.permissions.network?.domains ?? []
  const search = text.query || [text.title, text.subtitle].filter(Boolean).join(' ')
  const url = cardSearchUrl(template, search, domains)
  const checked = url instanceof Error ? url : checkPluginUrl(url.href, domains)
  if (checked instanceof Error) return { url: null }
  return { url: checked, platform: plugin.manifest.settings.find((setting) => setting.id === card.setting)?.options?.find((option) => option.value === picked)?.label }
}

/** The first enabled plugin with a card for this part of the episode. One card shows at a time. */
export function activeCard(plugins: readonly InstalledPlugin[], cards: Readonly<Record<string, PluginCardState>>, kind: PluginCardKind): ShownCard | null {
  for (const plugin of plugins) {
    if (!plugin.enabled) continue
    const text = cards[plugin.manifest.id]?.[kind]
    if (text) return { kind, plugin, text, ...cardLink(plugin, text) }
  }
  return null
}

/** Which card a segment of the episode calls for: an opening's or an ending's, or none for a recap
 *  or a preview. */
export function cardKindFor(segment: { type: string } | undefined): PluginCardKind | null {
  return segment?.type === 'op' || segment?.type === 'ed' ? segment.type : null
}
