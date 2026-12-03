<script lang="ts">
  import '@fontsource-variable/nunito'
  import '@fontsource/geist-mono'
  import '../app.css'
  import { setContextClient } from '@urql/svelte'
  import { anilist } from '$lib/anilist/client'
  import { onMount } from 'svelte'
  import { derived, get } from 'svelte/store'
  import { invoke } from '@tauri-apps/api/core'
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import { startQualitySync } from '$lib/player/quality'
  import { startEnhancementSync } from '$lib/player/enhancements'
  import { startDolbySync } from '$lib/player/dolby'
  import { playing } from '$lib/player/session'
  import { androidMpvActive } from '$lib/player/android-mpv'
  import { startThemeSync } from '$lib/theme'
  import { initPlatform } from '$lib/platform'
  import { scheduleBootWork } from '$lib/util/boot-work'
  import { pauseOffscreenShimmer } from '$lib/util/offscreen-shimmer'
  import { initClientPerformance } from '$lib/performance/client'
  import { libraryStorageError } from '$lib/storage/library-db'
  import { startEngineMigrationWriter } from '$lib/engine-migration'
  import { getLocale, getTextDirection } from '$lib/paraglide/runtime.js'
  import {
    debridKey, torrentBindInterface, torrentPlaybackMode, torrentProxyEnabled, torrentProxyUrl,
  } from '$lib/settings/ui'
  import { torrentProxyEndpoint } from '$lib/player/torrent-proxy'
  import StartupAnimation from '$lib/components/StartupAnimation.svelte'
  import { dropPadKeyCopies } from '$lib/nav/pad-key-copies'
  // Before any other key listener: Steam's keyboard copies of controller buttons never reach them.
  if (typeof window !== 'undefined') dropPadKeyCopies()
  setContextClient(anilist)
  let { children } = $props()
  // Resolve TV mode before the app shell decides whether desktop-only chrome should mount.
  initPlatform()
  const captureControlsWindow = (() => {
    try { return getCurrentWindow().label === 'capture-controls' }
    catch { return false }
  })()
  const skipSpeculativeNetwork = () => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    return !navigator.onLine || connection?.saveData === true
  }
  // app.html's boot spinner goes once the app is up (and the startup animation's cover is gone).
  onMount(() => document.documentElement.classList.add('booted'))
  onMount(() => pauseOffscreenShimmer())
  onMount(() => {
    // The controls mirror is a deliberately inert second WebView. Starting the normal client
    // services here would duplicate sync, update, DHT and notification work while recording.
    if (captureControlsWindow) return
    const stopPerformance = initClientPerformance()
    document.documentElement.lang = getLocale()
    document.documentElement.dir = getTextDirection()
    startQualitySync()
    startEnhancementSync()
    // The capability probe walks the audio routes on the main thread, so it repeats only while a
    // player is live, and once more as playback starts (see startDolbySync).
    const stopDolbySync = startDolbySync(derived([playing, androidMpvActive], ([live, android]) => live || android))
    // Keep the DHT bootstrap away from the first paint. A Play action promotes this task, so a fast
    // user never waits for the speculative delay; ordinary launches get a quiet shell first.
    void scheduleBootWork('torrent', async () => {
      if (get(torrentPlaybackMode) !== 'direct' && get(debridKey)) return
      // Once started, the engine (librqbit session + DHT) lives for the process. A fresh install
      // that only streams through online-source extensions, or has no source at all, would pay
      // that for nothing; the same goes for an offline or data-saver link. torrent_playback_url
      // starts the engine lazily and Play promotes this task, so skipping here costs only the
      // first torrent play's bootstrap.
      if (skipSpeculativeNetwork()) return
      const { enabledAddonUrls } = await import('$lib/stremio/sources')
      if (!get(enabledAddonUrls).length) {
        const { hasConfiguredExtensions } = await import('$lib/extensions/manager')
        if (!await hasConfiguredExtensions()) return
      }
      try {
        const socksProxyUrl = torrentProxyEndpoint(get(torrentProxyEnabled), get(torrentProxyUrl))
        const bindInterface = get(torrentBindInterface).trim() || null
        await invoke('torrent_engine_warmup', { socksProxyUrl, bindInterface })
      } catch { /* invalid proxy is shown in Settings and playback fails closed */ }
    }, 4500)
    const stopTheme = startThemeSync()
    // Linux: leave this profile on disk for the move to the Chromium build (runs after +layout.ts
    // has waited for the library stores).
    const stopEngineMigration = startEngineMigrationWriter(localStorage)
    return () => { stopPerformance(); stopTheme(); stopDolbySync(); stopEngineMigration() }
  })
</script>
{#if $libraryStorageError && !captureControlsWindow}
  <div role="alert" class="fixed inset-x-0 top-0 z-[200] bg-destructive px-4 py-3 text-sm text-destructive-foreground">
    {$libraryStorageError} <a href="/app/settings/devices#backup" class="font-bold underline">Export backup</a>
  </div>
{/if}
{@render children()}
{#if !captureControlsWindow}<StartupAnimation />{/if}
