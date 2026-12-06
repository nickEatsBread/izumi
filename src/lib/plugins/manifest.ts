/** Plugin package format, API 5 (docs/navigator-player-and-ai-jump.md, "Plugin runtime"). A plugin is
 *  `plugin.json` plus one `main.js` module whose SHA-256 the manifest pins. API 2 added the `signin`
 *  permission, plugin secrets, the settings account block and setting links; API 1 plugins still run.
 *  API 3 added the player card: the `player.card` permission, `ui.setCard`, and the opening and ending
 *  windows in `player.status`. API 4 added the `ai` permission and `izumi.ai`: asking the one AI model
 *  the viewer set up, without ever seeing its key. API 5 added the `comments` permission and
 *  `ui.setComments`: discussion threads a plugin brings to the player's discussion panel, with
 *  `comments.source` to be told which source the episode plays from. This file imports nothing: the
 *  plugin marketplace's validator copies it on its own. */

export const PLUGIN_API = 5
export const MAX_MANIFEST_BYTES = 64 * 1024
export const MAX_MAIN_BYTES = 2 * 1024 * 1024

/** Scopes a plugin can ask for. Everything else (its own panel, settings, storage, timers) needs none. */
export const PLUGIN_SCOPES = ['network', 'signin', 'player.events', 'player.control', 'player.subtitles', 'player.panel', 'player.card', 'ai', 'comments', 'comments.source'] as const
export type PluginScope = (typeof PLUGIN_SCOPES)[number]

export const SCOPE_TEXT: Record<PluginScope, string> = {
  network: 'Connect to the internet (only the addresses listed below)',
  signin: 'Open your browser to sign in at the addresses listed below, and receive the sign-in',
  'player.events': 'See what is playing and where you are in it',
  'player.control': 'Seek the player',
  'player.subtitles': 'Read the text of the subtitle track you have on',
  'player.panel': 'Show a panel in the player',
  'player.card': 'Show a card over the video while an opening or ending plays',
  ai: 'Ask the AI model you have set up a question, on your key',
  comments: 'Bring comments to the discussion panel',
  'comments.source': 'See which source you play from, and the page of its episode',
}

export type PluginSettingType = 'text' | 'secret' | 'toggle' | 'select' | 'number' | 'url'
export interface PluginSetting {
  id: string
  type: PluginSettingType
  label: string
  description?: string
  placeholder?: string
  default?: string | number | boolean
  options?: { value: string; label: string }[]
  /** Pages izumi opens in the browser, such as where to get an API key. https only. */
  links?: { label: string; url: string }[]
}

/** A card's link, one per value of the setting that picks the platform. `{q}` is the search text. */
export interface PluginCard {
  /** A `select` setting: the platform a click searches on, as the viewer chose it. */
  setting: string
  /** Search templates, keyed by that setting's option values. Each must be an https page on one of
   *  the fixed domains the viewer approved, so a card can only ever open those. */
  search: Record<string, string>
}

export interface PluginManifest {
  id: string
  name: string
  version: string
  author: string
  description: string
  main: { path: string; sha256: string }
  permissions: {
    scopes: PluginScope[]
    /** Fixed hosts (`*.example.com` allowed) and/or a `url` setting whose host the viewer chooses. */
    network?: { domains: string[]; fromSetting?: string; reason: string }
  }
  settings: PluginSetting[]
  /** The player panel's button and prompt. Needs `player.panel`. */
  panel?: { label: string; placeholder: string }
  /** The card izumi draws over an opening or ending. Needs `player.card`. */
  card?: PluginCard
  /** The discussion threads the plugin brings to the player's discussion panel. Needs `comments`. */
  comments?: { label: string }
}

/** Whether a host is the domain itself or, for `*.example.com`, one level or more under it. */
export function domainMatches(hostname: string, domain: string): boolean {
  if (domain.startsWith('*.')) return hostname.endsWith(domain.slice(1)) && hostname.length > domain.length - 1
  return hostname === domain
}

const ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/
const HEX64 = /^[0-9a-f]{64}$/
const DOMAIN = /^(\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const SETTING_ID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/

function text(value: unknown, name: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Plugin ${name} is missing or too long.`)
  return value.trim()
}

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Plugin ${name} must be an object.`)
  return value as Record<string, unknown>
}

function parseSetting(value: unknown): PluginSetting {
  const raw = record(value, 'setting')
  const id = text(raw.id, 'setting id', 40)
  if (!SETTING_ID.test(id)) throw new Error(`Plugin setting id "${id}" is not valid.`)
  const type = raw.type as PluginSettingType
  if (!['text', 'secret', 'toggle', 'select', 'number', 'url'].includes(type)) throw new Error(`Plugin setting ${id} has an unknown type.`)
  const setting: PluginSetting = { id, type, label: text(raw.label, 'setting label', 80) }
  if (raw.description !== undefined) setting.description = text(raw.description, 'setting description', 300)
  if (raw.placeholder !== undefined) setting.placeholder = text(raw.placeholder, 'setting placeholder', 200)
  if (type === 'select') {
    if (!Array.isArray(raw.options) || !raw.options.length || raw.options.length > 50) throw new Error(`Plugin setting ${id} needs options.`)
    setting.options = raw.options.map((option) => {
      const o = record(option, 'setting option')
      return { value: text(o.value, 'option value', 100), label: text(o.label, 'option label', 100) }
    })
  }
  if (raw.links !== undefined) {
    if (!Array.isArray(raw.links) || raw.links.length > 4) throw new Error(`Plugin setting ${id} has too many links.`)
    setting.links = raw.links.map((link) => {
      const l = record(link, 'setting link')
      const url = text(l.url, 'link url', 300)
      if (!url.startsWith('https://') || !URL.canParse(url)) throw new Error(`Plugin setting ${id} links must be https.`)
      return { label: text(l.label, 'link label', 40), url }
    })
  }
  if (raw.default !== undefined) {
    if (type === 'secret') throw new Error(`Plugin secret ${id} cannot have a default.`)
    if (!['string', 'number', 'boolean'].includes(typeof raw.default)) throw new Error(`Plugin setting ${id} has an invalid default.`)
    setting.default = raw.default as string | number | boolean
  }
  return setting
}

/** Validates `plugin.json`. Throws a readable error for anything izumi would not run. */
export function parseManifest(value: unknown): PluginManifest {
  const raw = record(value, 'manifest')
  if (raw.app !== 'izumi' || raw.kind !== 'plugin' || raw.schemaVersion !== 1) throw new Error('This is not an izumi plugin.')
  if (!Number.isInteger(raw.pluginApi) || (raw.pluginApi as number) < 1 || (raw.pluginApi as number) > PLUGIN_API) throw new Error('This plugin needs a different version of izumi.')
  const id = text(raw.id, 'id', 100)
  if (!ID.test(id)) throw new Error('Plugin id must look like "com.example.name".')
  const version = text(raw.version, 'version', 20)
  if (!VERSION.test(version)) throw new Error('Plugin version must be three numbers, like 1.0.0.')
  const main = record(raw.main, 'main')
  const sha256 = text(main.sha256, 'main.sha256', 64).toLowerCase()
  if (!HEX64.test(sha256)) throw new Error('Plugin main.sha256 must be a SHA-256 hex digest.')
  const mainPath = text(main.path, 'main.path', 100)
  if (!/^[A-Za-z0-9._-]+\.m?js$/.test(mainPath)) throw new Error('Plugin main.path must be a .js file next to plugin.json.')

  const permissions = record(raw.permissions ?? {}, 'permissions')
  const scopes = Array.isArray(permissions.scopes) ? permissions.scopes : []
  for (const scope of scopes) if (!PLUGIN_SCOPES.includes(scope as PluginScope)) throw new Error(`Unknown plugin permission "${String(scope)}".`)
  if (new Set(scopes).size !== scopes.length) throw new Error('A plugin permission is listed twice.')
  const settings = Array.isArray(raw.settings) ? raw.settings.slice(0, 40).map(parseSetting) : []
  if (new Set(settings.map((s) => s.id)).size !== settings.length) throw new Error('Two plugin settings share an id.')

  const manifest: PluginManifest = {
    id,
    name: text(raw.name, 'name', 60),
    version,
    author: text(raw.author, 'author', 80),
    description: text(raw.description, 'description', 400),
    main: { path: mainPath, sha256 },
    permissions: { scopes: scopes as PluginScope[] },
    settings,
  }
  if (permissions.network !== undefined) {
    if (!scopes.includes('network')) throw new Error('Network addresses need the "network" permission.')
    const network = record(permissions.network, 'permissions.network')
    const domains = Array.isArray(network.domains) ? network.domains.map((d) => text(d, 'domain', 253).toLowerCase()) : []
    for (const domain of domains) if (!DOMAIN.test(domain)) throw new Error(`"${domain}" is not a domain name.`)
    let fromSetting: string | undefined
    if (network.fromSetting !== undefined) {
      fromSetting = text(network.fromSetting, 'network.fromSetting', 40)
      if (settings.find((s) => s.id === fromSetting)?.type !== 'url') throw new Error('network.fromSetting must name a "url" setting.')
    }
    if (!domains.length && !fromSetting) throw new Error('A network permission must list domains or a url setting.')
    manifest.permissions.network = { domains, ...(fromSetting ? { fromSetting } : {}), reason: text(network.reason, 'network.reason', 300) }
  } else if (scopes.includes('network')) {
    throw new Error('The "network" permission needs permissions.network.')
  }
  // The browser only opens the fixed addresses the viewer approved.
  if (scopes.includes('signin') && !manifest.permissions.network?.domains.length) throw new Error('The "signin" permission needs network domains to sign in to.')
  if (raw.panel !== undefined) {
    if (!scopes.includes('player.panel')) throw new Error('A player panel needs the "player.panel" permission.')
    const panel = record(raw.panel, 'panel')
    manifest.panel = { label: text(panel.label, 'panel.label', 40), placeholder: text(panel.placeholder, 'panel.placeholder', 120) }
  }
  if (raw.card !== undefined) {
    if (!scopes.includes('player.card')) throw new Error('A player card needs the "player.card" permission.')
    const card = record(raw.card, 'card')
    const setting = text(card.setting, 'card.setting', 40)
    if (settings.find((s) => s.id === setting)?.type !== 'select') throw new Error('card.setting must name a "select" setting: where a click searches.')
    const entries = Object.entries(record(card.search, 'card.search'))
    if (!entries.length || entries.length > 20) throw new Error('A player card needs between 1 and 20 search templates.')
    const search: Record<string, string> = {}
    for (const [value, raw] of entries) {
      const template = text(raw, `card search "${value}"`, 300)
      // The browser only opens the fixed addresses the viewer approved, as with sign-in.
      const page = cardSearchUrl(template, 'q', manifest.permissions.network?.domains ?? [])
      if (page instanceof Error) throw new Error(`Plugin card search "${value}": ${page.message}.`)
      search[value] = template
    }
    manifest.card = { setting, search }
  }
  if (raw.comments !== undefined) {
    if (!scopes.includes('comments')) throw new Error('Comments need the "comments" permission.')
    // The label is the thread's tab, so it is short like a panel's button.
    manifest.comments = { label: text(record(raw.comments, 'comments').label, 'comments.label', 40) }
  } else if (scopes.includes('comments')) {
    throw new Error('The "comments" permission needs comments.label: the name of its tab.')
  }
  // Being told the source is for a plugin that brings comments, and for nothing else.
  if (scopes.includes('comments.source') && !scopes.includes('comments')) throw new Error('The "comments.source" permission needs "comments".')
  return manifest
}

/** Where a card's search template points once `{q}` has a value in it. Read when the manifest is, and
 *  again when the viewer clicks, where network.ts adds its own checks. */
export function cardSearchUrl(template: string, query: string, domains: readonly string[]): URL | Error {
  if (!template.startsWith('https://') || template.split('{q}').length !== 2) return new Error('blocked: not an https page with {q} once')
  let url: URL
  try { url = new URL(template.replace('{q}', encodeURIComponent(query))) } catch { return new Error('blocked: not a page address') }
  if (url.username || url.password) return new Error('blocked: the address carries credentials')
  const hostname = url.hostname.toLowerCase()
  return domains.some((domain) => domainMatches(hostname, domain)) ? url : new Error('blocked: the host is not among the approved domains')
}

export async function sha256Hex(data: string | ArrayBuffer): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** What the viewer approved: the scopes and network addresses, canonical and hashed. An update whose
 *  hash differs needs approval again. */
export function grantText(manifest: PluginManifest): string {
  const network = manifest.permissions.network
  return JSON.stringify({
    scopes: [...manifest.permissions.scopes].sort(),
    domains: [...(network?.domains ?? [])].sort(),
    fromSetting: network?.fromSetting ?? null,
  })
}
