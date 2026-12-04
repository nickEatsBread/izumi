import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }))
const { loadPluginListings, playing } = await vi.hoisted(async () => {
  const { writable } = await import('svelte/store')
  return { loadPluginListings: vi.fn(), playing: writable(false) }
})
vi.mock('$lib/store/plugins', () => ({ loadPluginListings }))
// Nothing may update while something is playing; the tests say when that is.
vi.mock('$lib/player/session', () => ({ playing }))

import { get } from 'svelte/store'
import { PLUGIN_API, sha256Hex } from './manifest'
import { installPlugin, installedPlugins, preparePlugin } from './registry'
import type { PluginListing } from '$lib/store/plugins'
import {
  announcePluginUpdates, applyPluginUpdates, checkPluginUpdates, findPluginUpdates, mayInstallUnasked, pluginUpdateNotice,
  pluginAutoUpdate, pluginUpdates, seenPluginUpdates, toPluginUpdate,
} from './updates'

const ORIGIN = 'https://plugins.example.test'
const CODE = 'export async function run() {}'

/** A valid plugin.json for `id`, with its main file hashed in. Its permissions are the scopes alone,
 *  so two versions with the same scopes hash to the same grant and two with different ones do not. */
async function manifest(id: string, version: string, scopes: string[], pluginApi = PLUGIN_API) {
  return JSON.stringify({
    app: 'izumi', kind: 'plugin', schemaVersion: 1, pluginApi, id, name: `Plugin ${id}`, version, author: 'Tester',
    description: 'A plugin for the test.', main: { path: 'main.js', sha256: await sha256Hex(CODE) },
    permissions: { scopes }, settings: [],
  })
}
async function install(id: string, version: string, scopes: string[]) {
  return installPlugin(await preparePlugin(await manifest(id, version, scopes), CODE, ORIGIN))
}

/** The plugin.json of each version the store serves. */
const publishedTexts = new Map<string, string>()
/** What the store lists for a new version of an installed plugin. Its files are served from now on. */
async function publish(id: string, version: string, scopes: string[], pluginApi = PLUGIN_API) {
  const text = await manifest(id, version, scopes, pluginApi)
  publishedTexts.set(id, text)
  const listing = {
    entry: { key: `test:plugin:${id}`, kind: 'plugin', id, name: `Plugin ${id}`, version },
    install: { type: 'plugin', url: `${ORIGIN}/${id}/plugin.json`, sha256: await sha256Hex(text), bytes: new TextEncoder().encode(text).length, pluginApi },
    origin: ORIGIN, storeName: 'Test store',
  } as unknown as PluginListing
  return { item: get(installedPlugins).find((item) => item.manifest.id === id)!, listing }
}
function serveStore() {
  invoke.mockImplementation(async (_command: string, args: { url: string }) => {
    const id = new URL(args.url).pathname.split('/')[1]
    const body = args.url.endsWith('plugin.json') ? publishedTexts.get(id) : CODE
    return body === undefined ? { status: 404, body: '' } : { status: 200, body }
  })
}
const versionOf = (id: string) => get(installedPlugins).find((item) => item.manifest.id === id)?.manifest.version

beforeEach(() => {
  invoke.mockReset()
  loadPluginListings.mockReset()
  publishedTexts.clear()
  pluginAutoUpdate.set(false)
  playing.set(false)
  installedPlugins.set([])
  serveStore()
})

describe('plugin updates', () => {
  it('pairs an install only with its own store and a newer version', async () => {
    await install('example.plugin', '1.0.0', ['player.events'])
    const item = get(installedPlugins)[0]
    const { listing: newer } = await publish('example.plugin', '1.1.0', ['player.events'])
    const same = { ...newer, entry: { ...newer.entry, version: '1.0.0' } } as PluginListing
    const older = { ...newer, entry: { ...newer.entry, version: '0.9.0' } } as PluginListing
    const elsewhere = { ...newer, origin: 'https://other.example.test' } as PluginListing
    expect(findPluginUpdates([item], [same, older, elsewhere])).toEqual([])
    expect(findPluginUpdates([item], [newer]).map((pair) => pair.listing.entry.version)).toEqual(['1.1.0'])
    expect(toPluginUpdate({ item, listing: newer })).toMatchObject({ id: 'example.plugin', version: '1.1.0', installedVersion: '1.0.0' })
  })

  it('installs a version with the same permissions and leaves the rest for the page', async () => {
    for (const id of ['example.same', 'example.more', 'example.future', 'example.missing']) await install(id, '1.0.0', ['player.events'])
    const missing = await publish('example.missing', '2.0.0', ['player.events'])
    publishedTexts.delete('example.missing')
    const result = await applyPluginUpdates([
      await publish('example.same', '2.0.0', ['player.events']),
      // Asks for a permission the installed one does not have, and needs a newer client.
      await publish('example.more', '2.0.0', ['player.events', 'player.control']),
      await publish('example.future', '2.0.0', ['player.events'], PLUGIN_API + 1),
      missing,
    ])
    expect(result.updated.map((update) => update.id)).toEqual(['example.same'])
    expect(result.remaining.map((pair) => pair.item.manifest.id)).toEqual(['example.more', 'example.future', 'example.missing'])
    for (const id of ['example.more', 'example.future', 'example.missing']) expect(versionOf(id), id).toBe('1.0.0')
    expect(versionOf('example.same')).toBe('2.0.0')
  })

  it('keeps the settings and the on/off state across an update', async () => {
    const item = await install('example.plugin', '1.0.0', ['player.events'])
    installedPlugins.update((list) => list.map((entry) => (entry === item ? { ...entry, enabled: false, settings: { ...entry.settings, note: 'kept' } } : entry)))
    await applyPluginUpdates([await publish('example.plugin', '1.2.0', ['player.events'])])
    expect(get(installedPlugins)[0]).toMatchObject({ enabled: false, settings: { note: 'kept' }, manifest: expect.objectContaining({ version: '1.2.0' }) })
  })

  it('needs the listing to match the permissions approved at install time', async () => {
    await install('example.plugin', '1.0.0', ['player.events'])
    const { item, listing } = await publish('example.plugin', '1.1.0', ['player.events'])
    expect(mayInstallUnasked(listing, { grantHash: item.grantHash }, item)).toBe(true)
    expect(mayInstallUnasked(listing, { grantHash: 'another grant' }, item)).toBe(false)
    const { listing: future } = await publish('example.plugin', '1.1.0', ['player.events'], PLUGIN_API + 1)
    expect(mayInstallUnasked(future, { grantHash: item.grantHash }, item)).toBe(false)
  })

  it('installs on its own only while the switch is on', async () => {
    await install('example.plugin', '1.0.0', ['player.events'])
    const { listing } = await publish('example.plugin', '1.1.0', ['player.events'])
    loadPluginListings.mockResolvedValue({ listings: [listing], errors: [] })

    const pending = (await checkPluginUpdates()).pending
    expect(versionOf('example.plugin')).toBe('1.0.0')
    expect(pending.map((update) => update.version)).toEqual(['1.1.0'])
    expect(get(pluginUpdates)).toEqual(pending)

    pluginAutoUpdate.set(true)
    const done = await checkPluginUpdates()
    expect(versionOf('example.plugin')).toBe('1.1.0')
    expect(done.installed.map((update) => [update.id, update.version])).toEqual([['example.plugin', '1.1.0']])
    expect(get(pluginUpdates)).toEqual([])
  })

  it('does nothing while something is playing, since an update restarts the plugin', async () => {
    await install('example.plugin', '1.0.0', ['player.events'])
    const { item, listing } = await publish('example.plugin', '1.1.0', ['player.events'])
    loadPluginListings.mockResolvedValue({ listings: [listing], errors: [] })
    const pending = (await checkPluginUpdates()).pending
    expect(pending.map((update) => update.version)).toEqual(['1.1.0'])

    pluginAutoUpdate.set(true)
    playing.set(true)
    loadPluginListings.mockClear()
    // What was already waiting stays waiting, and the stores are not even asked.
    expect(await checkPluginUpdates()).toEqual({ pending, installed: [] })
    expect(loadPluginListings).not.toHaveBeenCalled()
    expect((await applyPluginUpdates([{ item, listing }])).updated).toEqual([])

    playing.set(false)
    expect((await checkPluginUpdates()).installed.map((update) => update.version)).toEqual(['1.1.0'])
  })

  it('says what it updated, and what waits only once', () => {
    const waiting = { id: 'example.wait', name: 'Plugin wait', origin: ORIGIN, version: '1.1.0', installedVersion: '1.0.0' }
    const updated = { ...waiting, id: 'example.done', name: 'Plugin done' }
    expect(pluginUpdateNotice({ pending: [], installed: [] })).toBe('')
    expect(pluginUpdateNotice({ pending: [waiting], installed: [updated] }))
      .toBe('Updated Plugin done to 1.1.0. Plugin wait has an update. Settings › Plugins')
    expect(pluginUpdateNotice({ pending: [waiting], installed: [updated] })).toBe('Updated Plugin done to 1.1.0.')
  })

  it('says each version once, and nothing more once it was seen on the page', () => {
    const update = { id: 'example.plugin', name: 'Plugin', origin: ORIGIN, version: '1.1.0', installedVersion: '1.0.0' }
    announcePluginUpdates([update])
    expect(announcePluginUpdates([update])).toBe('')
    expect(announcePluginUpdates([{ ...update, version: '1.2.0' }, { ...update, id: 'example.other' }]))
      .toBe('2 plugin updates are ready. Settings › Plugins')
    seenPluginUpdates([{ ...update, version: '1.2.0' }])
    expect(announcePluginUpdates([{ ...update, version: '1.2.0' }])).toBe('')
  })
})
