import { get, writable } from 'svelte/store'
import { persisted } from 'svelte-persisted-store'
import { invoke } from '@tauri-apps/api/core'
import { playing } from '$lib/player/session'
import { loadPluginListings, type PluginListing } from '$lib/store/plugins'
import { newerVersion } from '$lib/themes/packages'
import { PLUGIN_API } from './manifest'
import { installPlugin, installedPlugins, preparePluginFromUrl, type InstalledPlugin } from './registry'

/** Update installed plugins on their own. Off by default: a new version installs without asking
 *  only while it asks for nothing the installed one did not already have (see applyPluginUpdates). */
export const pluginAutoUpdate = persisted<boolean>('plugin-auto-update-v1', false)

/** The version of each plugin already announced in the shell, so a pending update is said once and
 *  not again at every launch. */
export const announcedPluginUpdates = persisted<Record<string, string>>('plugin-updates-announced-v1', {})

export interface PluginUpdate {
  id: string
  name: string
  origin: string
  version: string
  installedVersion: string
}

/** An install and the store listing that has a newer version of it. */
export interface PluginUpdatePair { item: InstalledPlugin; listing: PluginListing }

/** Installed plugins their store lists a newer version of, waiting on the Plugins page. Set by
 *  checkPluginUpdates. */
export const pluginUpdates = writable<PluginUpdate[]>([])

export function findPluginUpdates(installed: readonly InstalledPlugin[], listings: readonly PluginListing[]): PluginUpdatePair[] {
  return installed.flatMap((item) => {
    // Same id and same store: a listing from elsewhere is another plugin, not an update.
    const listing = listings.find((candidate) => candidate.entry.id === item.manifest.id && candidate.origin === item.origin)
    if (!listing?.entry.version || !newerVersion(listing.entry.version, item.manifest.version)) return []
    return [{ item, listing }]
  })
}

export const toPluginUpdate = ({ item, listing }: PluginUpdatePair): PluginUpdate => ({
  id: item.manifest.id,
  name: item.manifest.name,
  origin: item.origin,
  version: listing.entry.version ?? item.manifest.version,
  installedVersion: item.manifest.version,
})

export async function fetchPluginText(target: string): Promise<string> {
  const reply = await invoke<{ status: number; body: string }>('http_get', { url: target, requestId: crypto.randomUUID(), timeoutMs: 20_000, maxBytes: 3 * 1024 * 1024 })
  if (reply.status < 200 || reply.status >= 300) throw new Error(`${target} answered ${reply.status}.`)
  return reply.body
}

/** Whether a new version may replace the installed one without the viewer: it is checked against
 *  the store listing (so it is the file the listing pinned), it runs on this client, and its
 *  permissions hash to exactly what was approved at install time. */
export const mayInstallUnasked = (listing: PluginListing, prepared: { grantHash: string }, installed: InstalledPlugin) =>
  listing.install.pluginApi <= PLUGIN_API && prepared.grantHash === installed.grantHash

/** Install new versions, and say which. The ones that may not go in unasked are left for the
 *  Plugins page, where they open with "This version asks for different permissions". So are a
 *  plugin that fails to download and, should playback start part-way through, the ones not reached
 *  yet: an update restarts the plugin. Nothing here throws. */
export async function applyPluginUpdates(pairs: readonly PluginUpdatePair[]): Promise<{ updated: PluginUpdate[]; remaining: PluginUpdatePair[] }> {
  const updated: PluginUpdate[] = []
  const remaining: PluginUpdatePair[] = []
  for (const pair of pairs) {
    const { item, listing } = pair
    try {
      if (listing.install.pluginApi > PLUGIN_API || get(playing)) { remaining.push(pair); continue }
      const pin = { origin: listing.origin, sha256: listing.install.sha256, bytes: listing.install.bytes, id: listing.entry.id, version: listing.entry.version }
      const prepared = await preparePluginFromUrl(listing.install.url, fetchPluginText, pin)
      if (!mayInstallUnasked(listing, prepared, item)) { remaining.push(pair); continue }
      await installPlugin(prepared)
      updated.push(toPluginUpdate(pair))
    } catch {
      remaining.push(pair)
    }
  }
  return { updated, remaining }
}

export interface PluginUpdateCheck {
  /** Still waiting on the Plugins page. */
  pending: PluginUpdate[]
  /** Installed by this check, because the switch is on and they needed no new permission. */
  installed: PluginUpdate[]
}

let inFlight: Promise<PluginUpdateCheck> | null = null

/** Look for new versions of the installed plugins. With the switch on, the ones that may install
 *  unasked are installed here; what is left is published for the page and the shell notice. Nothing
 *  happens while something is playing. */
export function checkPluginUpdates(options: { force?: boolean } = {}): Promise<PluginUpdateCheck> {
  if (inFlight) return inFlight
  inFlight = (async () => {
    if (get(playing)) return { pending: get(pluginUpdates), installed: [] }
    const installed = get(installedPlugins)
    if (!installed.length) {
      pluginUpdates.set([])
      return { pending: [], installed: [] }
    }
    const { listings } = await loadPluginListings({ force: options.force })
    let pairs = findPluginUpdates(installed, listings)
    let installedNow: PluginUpdate[] = []
    if (get(pluginAutoUpdate) && pairs.length) {
      const result = await applyPluginUpdates(pairs)
      pairs = result.remaining
      installedNow = result.updated
    }
    const pending = pairs.map(toPluginUpdate)
    pluginUpdates.set(pending)
    return { pending, installed: installedNow }
  })().catch(() => ({ pending: get(pluginUpdates), installed: [] })).finally(() => { inFlight = null })
  return inFlight
}

/** What to say in the shell about pending updates: only versions not announced before. Empty when
 *  there is nothing new to say. */
export function announcePluginUpdates(updates: readonly PluginUpdate[]): string {
  const seen = get(announcedPluginUpdates)
  const fresh = updates.filter((update) => seen[update.id] !== update.version)
  if (fresh.length) {
    announcedPluginUpdates.set({ ...seen, ...Object.fromEntries(fresh.map((update) => [update.id, update.version])) })
  }
  if (!fresh.length) return ''
  return fresh.length === 1
    ? `${fresh[0].name} has an update. Settings › Plugins`
    : `${fresh.length} plugin updates are ready. Settings › Plugins`
}

/** The viewer has seen these versions on the Plugins page: nothing left to announce. */
export function seenPluginUpdates(updates: readonly PluginUpdate[]) {
  if (!updates.length) return
  announcedPluginUpdates.set({ ...get(announcedPluginUpdates), ...Object.fromEntries(updates.map((update) => [update.id, update.version])) })
}

/** What the shell says after a check: what it updated, then what waits on the Plugins page. */
export function pluginUpdateNotice({ pending, installed }: PluginUpdateCheck): string {
  return [
    installed.length === 1 ? `Updated ${installed[0].name} to ${installed[0].version}.` : installed.length ? `Updated ${installed.length} plugins.` : '',
    announcePluginUpdates(pending),
  ].filter(Boolean).join(' ')
}

const FIRST_DELAY = 15_000 // after the app-update check's 5s, so boot network is not all at once
const INTERVAL = 6 * 60 * 60_000 // same cadence as the app updater

/** A delayed check at launch against the saved listings, then a fresh one every six hours. Says
 *  what it did once in the shell. Returns the stop function. */
export function startPluginUpdateChecks(): () => void {
  const run = (options: { force?: boolean }) => checkPluginUpdates(options)
    .then((result) => {
      const text = pluginUpdateNotice(result)
      if (text) void import('$lib/deep-links').then((m) => m.showDeepLinkNotice(text)).catch(() => {})
    })
    .catch(() => {})
  const first = setTimeout(() => { void run({}) }, FIRST_DELAY)
  const every = setInterval(() => { void run({ force: true }) }, INTERVAL)
  return () => { clearTimeout(first); clearInterval(every) }
}
