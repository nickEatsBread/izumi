import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The app layout lazy-mounts the heavy player/overlay components so they stay off the boot chunk.
// That optimization is only safe for components which are PURELY driven by the store they are
// gated on. A component whose own `onMount` registers the listener that CAUSES the store to be
// set must stay eagerly mounted, or the gate becomes circular and the feature silently dies.

const layout = readFileSync(fileURLToPath(new URL('./+layout.svelte', import.meta.url)), 'utf8')
const play = readFileSync(
  fileURLToPath(new URL('../../lib/stremio/play.ts', import.meta.url)),
  'utf8',
)
const deckWarning = readFileSync(
  fileURLToPath(new URL('../../lib/components/shell/DeckKeyboardWarning.svelte', import.meta.url)),
  'utf8',
)
const continueCard = readFileSync(
  fileURLToPath(new URL('../../lib/components/cards/ContinueCard.svelte', import.meta.url)),
  'utf8',
)
const downloadStore = readFileSync(
  fileURLToPath(new URL('../../lib/downloads/store.ts', import.meta.url)),
  'utf8',
)
const watchTogether = readFileSync(
  fileURLToPath(new URL('../../lib/watch-together/client.ts', import.meta.url)),
  'utf8',
)
const extensionUpdates = readFileSync(
  fileURLToPath(new URL('../../lib/extensions/auto-update.ts', import.meta.url)),
  'utf8',
)

describe('app layout mounting', () => {
  it('mounts DeckKeyboardWarning eagerly, never behind its own store', () => {
    // Regression: gating this on `$deckKeyboardWarning` meant the `deck-keyboard-warning` listener
    // never registered, so the native side's login popup — which stays HIDDEN until JS answers via
    // resolve_deck_login_popup — never became visible. Sign-in on the Deck just did nothing.
    expect(layout).toContain('<DeckKeyboardWarning />')
    expect(layout).not.toMatch(/\{#if \$deckKeyboardWarning\}[^\n]*Lazy/)
  })

  it('still has the listener that makes eager mounting necessary', () => {
    // If this listener ever moves out of the component (e.g. into a store module), the eager mount
    // above can be reconsidered — until then the two facts belong together.
    expect(deckWarning).toContain('onMount')
    expect(deckWarning).toContain("'deck-keyboard-warning'")
  })

  it('keeps the heavy player surfaces lazy', () => {
    for (const loader of ['loadPlayerOverlay', 'loadAndroidPlayer', 'loadStreamPicker']) {
      expect(layout).toContain(`Lazy load={${loader}}`)
    }
  })

  it('keeps playback, extension workers and global overlays out of browse startup', () => {
    for (const source of [continueCard, downloadStore, watchTogether]) {
      expect(source).not.toMatch(/^import(?! type).*['"]\$lib\/stremio\/play['"]/m)
      expect(source).toContain("import('$lib/stremio/play')")
    }
    expect(layout).not.toContain("import { warmExtensions } from '$lib/extensions/manager'")
    expect(layout).toContain("import('$lib/extensions/manager')")
    expect(layout).toContain("scheduleBootWork('aniyomi-catalog'")
    expect(layout).toContain('get(enabledCatalogProviders).includes(\'jvm\')')
    expect(layout).toContain('warmJvmExtensions()')
    expect(extensionUpdates).not.toMatch(/^import(?! type).*['"]\.\/manager['"]/m)
    expect(extensionUpdates).toContain("import('./manager')")
    expect(layout).toContain("const loadGlobalSearch = () => import('$lib/components/search/GlobalSearch.svelte')")
    expect(layout).not.toContain("import GlobalSearch from '$lib/components/search/GlobalSearch.svelte'")
    expect(layout).not.toContain('<GlobalSearch />')
  })

  it('mounts the update toast only once there is something to say', () => {
    // The toast is purely store-driven, so gating it on those stores is safe (the rule at the top of
    // this file). Android's centred dialog stays mounted: its own effect brings a hidden download
    // back once it ends, which a gated mount would never see.
    const toast = readFileSync(fileURLToPath(new URL('../../lib/components/shell/UpdateToast.svelte', import.meta.url)), 'utf8')
    const dialog = readFileSync(fileURLToPath(new URL('../../lib/components/shell/UpdateDialog.svelte', import.meta.url)), 'utf8')
    expect(layout).toContain("const loadUpdateToast = () => import('$lib/components/shell/UpdateToast.svelte')")
    expect(layout).toContain('{#if $isAndroid || updateToastWanted}<Lazy load={loadUpdateToast} />{/if}')
    expect(layout).not.toContain('import UpdateToast from')
    expect(layout).not.toContain('<UpdateToast />')
    // The gate reads the updater's stores from the services task, where the updater is already a
    // dynamic import (layout-boot-services.test.ts keeps it off the boot chunk).
    expect(layout).toContain('derived([availableUpdate, updateDismissed], ([update, dismissed]) => !!update && !dismissed)')
    expect(layout).not.toMatch(/^import \{[^}]*\} from '\$lib\/updater'/m)
    for (const source of [toast, dialog]) {
      expect(source).not.toContain('onMount')
      expect(source).not.toMatch(/\blisten\(/)
    }
  })

  it('loads the download store as the shell mounts, not in the boot chunk', () => {
    // attachDownloadEvents is the only user, and nothing can start a download before it has run.
    expect(layout).not.toMatch(/^import \{ attachDownloadEvents \} from/m)
    expect(layout).toContain("import('$lib/downloads/store').then(({ attachDownloadEvents }) => attachDownloadEvents())")
    // A failed chunk load would otherwise skip the download events and the resume without a trace.
    expect(layout).toContain(".catch((error) => console.warn('[downloads]', error))")
  })

  it('opens every window on the prerendered Home page, so its chunks preload from the HTML', () => {
    // Tauri's asset protocol answers `app/home` with `app/home.html` when the build wrote one, and
    // with the root fallback otherwise. The fallback lists no Home chunk, so the webview would find
    // them one import at a time. The two facts only pay off together.
    const home = readFileSync(fileURLToPath(new URL('./home/+page.ts', import.meta.url)), 'utf8')
    expect(home).toContain('export const prerender = true')
    // Android keeps its config-defined window; the desktop window is built in code.
    const android = readFileSync(fileURLToPath(new URL('../../../src-tauri/tauri.android.conf.json', import.meta.url)), 'utf8')
    expect(android).toContain('"url": "app/home"')
    const desktop = readFileSync(fileURLToPath(new URL('../../../src-tauri/src/lib.rs', import.meta.url)), 'utf8')
    expect(desktop).toContain('WebviewUrl::App("app/home".into())')
  })

  it('warms the embedded mpv core only after first paint or explicit play intent', () => {
    const playerBoot = layout.slice(
      layout.indexOf("scheduleBootWork('player'"),
      layout.indexOf("}, 2500)") + "}, 2500)".length,
    )
    const sourceSelection = play.slice(
      play.indexOf('export async function playStream'),
      play.indexOf("traceResolve(trace, 'torrent episode mapping ready'"),
    )
    expect(playerBoot).toContain('prepareEmbeddedPlayer()')
    expect(playerBoot).toContain("invoke('prepare_player')")
    expect(sourceSelection).not.toContain('prepareEmbeddedPlayer()')
    expect(sourceSelection).toContain('hasEmbeddedPlayer()')
  })

  it('never mounts the AniList degraded banner over active playback', () => {
    expect(layout).toContain('{#if !$playing}<AniListDegradedBanner />{/if}')
  })

  it('never mounts the Incognito banner over desktop or Android playback', () => {
    expect(layout).toContain('{#if !$playing && !$androidMpvActive}<IncognitoBanner />{/if}')
  })
})
