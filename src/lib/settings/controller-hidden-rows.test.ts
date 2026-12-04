import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SETTINGS_SEARCH_INDEX, searchSettings, type SettingsSearchEnv } from './search'
import { controllerHides } from './surface'

const read = (relative: string) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
const entry = (key: string, title: string) =>
  SETTINGS_SEARCH_INDEX.find((item) => item.key === key) ?? SETTINGS_SEARCH_INDEX.find((item) => item.title === title)

describe('rows hidden in controller mode (spec §5.6)', () => {
  it.each([
    ['hotkeys', 'Hotkeys', ['gamemode']],
    ['wheel-scroll-carousels', 'Wheel-scroll carousels', ['tv', 'gamemode']],
    ['mouse-drag-carousels', 'Mouse-drag carousels', ['tv', 'gamemode']],
    ['schedule-layout', 'Schedule layout', ['tv', 'gamemode']],
    ['haptics', 'Haptics', ['tv']],
    ['miniplayer-when-you-leave-the-app', 'Miniplayer when you leave the app', ['tv']],
  ] as const)('%s has its key and hides on %j', (key, title, tags) => {
    const item = entry(key, title)
    expect(item?.key).toBe(key)
    for (const tag of tags) expect(item?.hideOn).toContain(tag)
  })

  it('hides those rows exactly where their search hits go', () => {
    const hides = (key: string, tv: boolean, gamemode: boolean) => controllerHides(key, { tv, gamemode }, SETTINGS_SEARCH_INDEX)
    expect(hides('wheel-scroll-carousels', true, false)).toBe(true)
    expect(hides('mouse-drag-carousels', false, true)).toBe(true)
    expect(hides('haptics', false, true)).toBe(false)
    expect(hides('haptics', true, false)).toBe(true)
    const keys = (env: SettingsSearchEnv) => searchSettings('carousels', env).map((item) => item.key)
    expect(keys({ android: false })).toEqual(expect.arrayContaining(['wheel-scroll-carousels', 'mouse-drag-carousels']))
    expect(keys({ android: false, gamemode: true })).not.toContain('wheel-scroll-carousels')
    expect(keys({ android: false, gamemode: true })).not.toContain('mouse-drag-carousels')
    expect(searchSettings('hotkeys', { android: false, gamemode: true }).map((item) => item.key)).not.toContain('hotkeys')
  })

  it('SettingsSearch passes Game mode and SettingsRow renders nothing for a hidden row', () => {
    const search = read('../components/settings/SettingsSearch.svelte')
    const row = read('../components/settings/SettingsRow.svelte')
    expect(search).toContain('lite: !$inAppPlayerAvailable, gamemode: $gameMode')
    expect(row).toContain("import { controllerHides, controllerSurfaces, settingsControllerMode } from '$lib/settings/surface'")
    expect(row).toContain("import { SETTINGS_SEARCH_INDEX } from '$lib/settings/search'")
    expect(row).toContain('const shown = $derived(!controllerHides(settingKey, $controllerSurfaces, SETTINGS_SEARCH_INDEX))')
    expect(row).toContain('{#if shown}')
    expect(row.trimEnd().endsWith('{/if}')).toBe(true)
  })

  // The shell (Sidebar) mounts `surface` at boot. The index it used to import by default is the whole
  // Settings table, which only the rows need; so the index is the caller's to pass.
  it('keeps the search index off the boot path: surface takes the index, it does not import it', () => {
    const surface = read('./surface.ts')
    expect(surface).not.toMatch(/^import \{[^}]*SETTINGS_SEARCH_INDEX/m)
    expect(surface).toMatch(/index: readonly SettingSearchItem\[\],\s*\): boolean/)
    expect(surface).not.toMatch(/index[^=]*=\s*SETTINGS_SEARCH_INDEX/)
    // The one production caller passes it.
    const row = read('../components/settings/SettingsRow.svelte')
    const calls = row.match(/controllerHides\([^)]*\)/g) ?? []
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call).toContain('SETTINGS_SEARCH_INDEX')
  })

  // A fold whose rows all hide on a surface would be an empty, focusable header there (controller
  // mode folds every subcategory). Its page gates it on that surface, or opens it with that surface's
  // own content (`{#if $gameMode}…`).
  it('gates every subcategory whose indexed rows all hide on a controller surface', () => {
    const folds = Map.groupBy(SETTINGS_SEARCH_INDEX, (item) => `${item.href.split('#')[0]}#${item.subcategory}`)
    const stores = { tv: 'isTv|settingsControllerMode', gamemode: 'gameMode|settingsControllerMode' } as const
    const checked: string[] = []
    for (const [fold, items] of folds) {
      const [href, id] = fold.split('#')
      for (const surface of ['tv', 'gamemode'] as const) {
        const surfaces = { tv: surface === 'tv', gamemode: surface === 'gamemode' }
        if (!items.every((item) => controllerHides(item.key, surfaces, SETTINGS_SEARCH_INDEX))) continue
        const page = read(`../../routes${href}/+page.svelte`)
        const gated = new RegExp(String.raw`\{#if [^}]*!\$(?:${stores[surface]})\b[^}]*\}\s*<SettingsSubcategory id="${id}"`)
        const ownContent = new RegExp(String.raw`<SettingsSubcategory id="${id}"[^>]*>\s*\{#if \$(?:${stores[surface]})\}`)
        expect(gated.test(page) || ownContent.test(page), `${fold} on ${surface}`).toBe(true)
        checked.push(`${fold} ${surface}`)
      }
    }
    expect(checked).toEqual(expect.arrayContaining([
      '/app/settings/appearance#advanced tv', '/app/settings/appearance#advanced gamemode', '/app/settings/playback#controls gamemode',
    ]))
  })
})
