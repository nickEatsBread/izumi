<script lang="ts">
  import Sidebar from '$lib/components/shell/Sidebar.svelte'
  import BottomNav from '$lib/components/shell/BottomNav.svelte'
  import Background from '$lib/components/shell/Background.svelte'
  import Titlebar from '$lib/components/shell/Titlebar.svelte'
  import OnlineBanner from '$lib/components/shell/OnlineBanner.svelte'
  import IncognitoBanner from '$lib/components/shell/IncognitoBanner.svelte'
  import AniListDegradedBanner from '$lib/components/shell/AniListDegradedBanner.svelte'
  import { androidMiniPlayer, androidMpvActive } from '$lib/player/android-mpv'
  import { probeInAppPlayer } from '$lib/player/in-app-player'
  import OnScreenKeyboard from '$lib/components/shell/OnScreenKeyboard.svelte'
  import { useSteamKeyboard } from '$lib/nav/osk'
  import { showSteamKeyboard } from '$lib/deck/steam-keyboard'
  import NativePickerSheet from '$lib/components/shell/NativePickerSheet.svelte'
  // Lazy-mounted: the player stack + its source-resolve overlays are substantial but never render
  // until playback/resolve starts. Loading them on demand
  // keeps first home paint off that code entirely. See Lazy.svelte.
  import Lazy from '$lib/components/Lazy.svelte'
  import { themeStudioOpen } from '$lib/settings/theme-studio-session'
  const loadThemeStudio = () => import('$lib/components/settings/ThemeStudio.svelte')
  import { themeInstallPreview } from '$lib/themes/installed'
  import ThemeSafeModeBanner from '$lib/components/themes/ThemeSafeModeBanner.svelte'
  import { isSafeModeChord, themeSafeMode } from '$lib/themes/safe-mode'
  const loadThemeInstallPreview = () => import('$lib/components/themes/ThemeInstallPreview.svelte')
  import PlayFeedback from '$lib/components/PlayFeedback.svelte'
  import { title as mediaTitle, banner as mediaBanner, cover as mediaCover } from '$lib/anilist/media'
  const loadPlayerOverlay = () => import('$lib/components/player/PlayerOverlay.svelte')
  const loadAndroidPlayer = () => import('$lib/components/player/AndroidPlayer.svelte')
  const loadAndroidPreparingPlayer = () => import('$lib/components/player/AndroidPreparingPlayer.svelte')
  const loadCommentsPanel = () => import('$lib/components/player/CommentsPanel.svelte')
  const loadPartyPresence = () => import('$lib/components/watch/PartyPresence.svelte')
  const loadStreamPicker = () => import('$lib/components/player/StreamPicker.svelte')
  const loadDebridCaching = () => import('$lib/components/player/DebridCaching.svelte')
  const loadSourceConnecting = () => import('$lib/components/player/SourceConnecting.svelte')
  // Not split off: loading it on the first B press held the dialog back about 0.2 s on the Deck.
  import ExitPrompt from '$lib/components/shell/ExitPrompt.svelte'
  import NavPending from '$lib/components/shell/NavPending.svelte'
  // Always mounted, but only a window drop listener and a message; it opens nothing on its own.
  import OpenFileDropZone from '$lib/components/shell/OpenFileDropZone.svelte'
  import { initOpenFiles, openFileDialogOpen, torrentPicker } from '$lib/open-file'
  const loadGlobalSearch = () => import('$lib/components/search/GlobalSearch.svelte')
  const loadOpenFileDialog = () => import('$lib/components/shell/OpenFileDialog.svelte')
  // The chooser for a torrent's files: mounted the first time one is opened, like the dialog.
  const loadTorrentPicker = () => import('$lib/components/shell/TorrentFilePicker.svelte')
  const loadTrailerDialog = () => import('$lib/components/cards/TrailerDialog.svelte')
  const loadTrailerPlayer = () => import('$lib/components/cards/TrailerPlayer.svelte')
  // NOT lazy: its onMount registers the `deck-keyboard-warning` listener that ANSWERS the native
  // side, and the native login popup stays hidden until that answer arrives. Mounting it only once
  // `$deckKeyboardWarning` is set would be circular — the listener is what leads to the store being
  // set — so a Deck third-party sign-in would open a window that never becomes visible. Small
  // component; it self-gates its own dialog.
  import DeckKeyboardWarning from '$lib/components/shell/DeckKeyboardWarning.svelte'
  const loadLofiPlayer = () => import('$lib/components/shell/LofiPlayer.svelte')
  import { streamPicker, connecting, nowPlayingMedia } from '$lib/player/session'
  import { playing, fullscreen, pictureInPicture, exitPictureInPicture, gameMode, gameModeResolved, initGameMode, debridCaching, playerStage } from '$lib/player/session'
  import { initNativeDrm } from '$lib/player/native-drm'
  import { initModules } from '$lib/modules/modules'
  import { playerInsets, sameInsets, type PlayerInsets } from '$lib/player/insets'
  import { uiScale, enableDoH, doHUrl, playerCacheMb, playerCacheBytes, hotkeyBindings } from '$lib/settings/ui'
  import { catalogDefaultProvider, catalogLastProvider, catalogProvider, catalogProviders, catalogScreen, catalogScreens, customScreens, enabledCatalogProviders, isMergedScreen, enabledCatalogScreens, nextCatalogScreen, previousCatalogScreen, resolveCatalogStartup, selectCatalogProvider, selectCatalogScreen } from '$lib/settings/catalog'
  import { afterNavigate, beforeNavigate, goto, preloadCode } from '$app/navigation'
  import { prefetchDetail, titleRefFromPath } from '$lib/catalog/detail-prefetch'
  import { page } from '$app/state'
  import { match } from '$app/paths'
  import type { RouteId } from '$app/types'
  import { invoke } from '@tauri-apps/api/core'
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import { controllerMode, focusByNav, initInput, initDpadNav, startBrowserGamepadInput, suppressNativeContextMenus, suppressNativeTooltips, suppressPinchZoom } from '$lib/nav'
  import { startGamepadNav } from '$lib/nav/gamepad'
  import { installSystemBack } from '$lib/nav/system-back'
  import { closeAllNavLayers, closeTopNavLayer, topNavLayer } from '$lib/nav/layers'
  import { clearBackPending, navEpoch, navInFlight } from '$lib/nav/nav-state'
  import { setFocusHint } from '$lib/nav/focus-hint'
  import { focusRestoreAllowed, rememberRouteFocus, restoreRouteFocus, routeFocusKey } from '$lib/nav/focus-memory'
  import { publishBackHint, startBackHint } from '$lib/nav/back'
  import { recordTrail } from '$lib/navigation/history-trail'
  import { isPadEvent } from '$lib/nav/pad-controls'
  import { scheduleBootWork } from '$lib/util/boot-work'
  import { isAndroid, isMacOS, isMobile, isTv, initPlatform } from '$lib/platform'
  import { playerCoversWindow, shellNav, themePresentation } from '$lib/themes/runtime'
  import { bottomBarRoom, bottomNavSuppressed, navHiddenForPlayback } from '$lib/shell/chrome'
  import { resetScrollChrome, startScrollChrome } from '$lib/components/shell/scroll-chrome'
  import { trackFocusProgress } from '$lib/motion/tween'
  import { initOffline } from '$lib/stores/offline'
  import { initReturnTracking, watchToast } from '$lib/player/android-tracking'
  import { getContextClient } from '@urql/svelte'
  // Only the two companion values the template reads are imported eagerly. The companion client,
  // snapshot builders, playback, source bridge (and through it the stremio/play stack), tracker
  // queue, device sync, addon sync, auto-downloads, watch-together, airing notifications and the
  // updater are loaded by the `services` boot task below — none of them gates first paint.
  import { companionResolveSession, companionStreamPicker } from '$lib/companion/stores'
  import type { CompanionMedia, CompanionPersonFilter } from '$lib/companion/protocol'
  import { deepLinkNotice, initDeepLinks } from '$lib/deep-links'
  import { initTorrentVpnToasts, torrentVpnNotice } from '$lib/player/direct-torrent'
  import { startExtensionUpdateChecks, extensionUpdateNotice } from '$lib/extensions/auto-update'
  // The update toast renders nothing until an update is available, so its markup is not boot code
  // either. Neither are the stores it is gated on: the services task below reads them.
  const loadUpdateToast = () => import('$lib/components/shell/UpdateToast.svelte')
  // First-run setup is a one-time screen with five step components plus the transfer screen behind it; mount it lazily and
  // only while onboarding is incomplete, so a normal boot never loads that graph.
  import { onboardingComplete } from '$lib/settings/onboarding'
  const loadFirstRunSetup = () => import('$lib/components/onboarding/FirstRunSetup.svelte')
  import SeriesRatingPrompt from '$lib/components/player/SeriesRatingPrompt.svelte'
  import ProfileSwitcher from '$lib/components/profiles/ProfileSwitcher.svelte'
  // The main-PIN keypad for household actions on restricted profiles (spec §6.5). Lazy: it is
  // driven purely by the prompt store, which the gated Settings pages set.
  import { householdPrompt } from '$lib/profiles/household-gate'
  const loadHouseholdPinDialog = () => import('$lib/components/profiles/HouseholdPinDialog.svelte')
  import { onMount, tick } from 'svelte'
  import { derived, get } from 'svelte/store'
  import { initCrashReporting } from '$lib/diagnostics'
  import { initDeveloperLogging } from '$lib/debug/native-logging'
  import { instantScrollUntil, rememberScroll, restoreScroll } from '$lib/navigation/scroll-restoration'
  import { initGmTouchWatchdog, restoreGmTouchAfterTransition } from '$lib/player/gm-touch-watchdog'
  import { startGmCssMotion } from '$lib/motion/gm-css-motion'
  import { startFocusMirror } from '$lib/themes/focus-mirror'
  import { deckWebviewZoom } from '$lib/deck/webview-zoom'
  import { globalSearchOpen, closeGlobalSearch, openGlobalSearch } from '$lib/search/global-search'
  import { trailerPopup } from '$lib/stores/trailer'
  import { findHotkey, isTypingTarget } from '$lib/hotkeys'
  import { markClientPerformance } from '$lib/performance/client'
  import * as h from '$lib/haptics'
  let { children } = $props()
  const companionCatalogClient = getContextClient()
  let globalSearchMounted = $state(false)
  let updateToastWanted = $state(false)
  let openFileDialogMounted = $state(false)
  let torrentPickerMounted = $state(false)
  let trailerDialogMounted = $state(false)
  let trailerPlayerMounted = $state(false)
  const androidWatchTarget = $derived.by(() => {
    if (!$isAndroid) return null
    const caching = $debridCaching
    if (caching?.media) return { media: caching.media, episode: caching.episode }
    const connection = $connecting
    if (connection?.media) return { media: connection.media, episode: connection.episode }
    const picker = $streamPicker
    if (picker?.media) return { media: picker.media, episode: picker.episode }
    if ($androidMpvActive && $nowPlayingMedia) return $nowPlayingMedia
    return null
  })
  $effect(() => {
    if ($globalSearchOpen) globalSearchMounted = true
    if ($openFileDialogOpen) openFileDialogMounted = true
    if ($torrentPicker) torrentPickerMounted = true
    if ($trailerPopup?.mode === 'popup') trailerDialogMounted = true
    if ($trailerPopup?.mode === 'player') trailerPlayerMounted = true
  })

  // Catalog navigation is logo-driven, so there is no longer a tab component around to repair an
  // unavailable active value. Keep fixed defaults inside the enabled set; Adaptive remains a
  // startup policy rather than a provider and resolves through the last explicitly selected one.
  $effect(() => {
    const enabled = $enabledCatalogProviders
    if (!enabled.length) return
    const screens = catalogScreens(enabled, $customScreens)
    if ($catalogDefaultProvider !== 'adaptive' && !screens.includes($catalogDefaultProvider)) {
      $catalogDefaultProvider = enabled[0]
    }
    const fallback = resolveCatalogStartup($catalogDefaultProvider, $catalogLastProvider, enabled)
    if (!enabled.includes($catalogProvider)) {
      if (isMergedScreen($catalogScreen) && screens.includes($catalogScreen)) {
        $catalogProvider = fallback
        $catalogLastProvider = fallback
      } else {
        selectCatalogProvider(fallback)
      }
    }
    if (!screens.includes($catalogScreen)) selectCatalogProvider(fallback)
  })

  function handleShellKeydown(event: KeyboardEvent) {
    if (isPadEvent(event)) return
    // Controller keys belong to the nav engine and the gamepad router, never to these shortcuts. They
    // are window-targeted, so isTypingTarget(event.target) below threw on every pad press made
    // outside the player with no dialog open.
    // Android TV's remote Back arrives as an unmarked Escape and keeps today's behaviour below
    // (isTypingTarget(window) still throws on it; see hotkeys.ts).
    // Safe mode works even when a theme stylesheet has hidden the way back to Settings.
    if (isSafeModeChord(event)) { event.preventDefault(); themeSafeMode.update((on) => !on); return }
    if (event.defaultPrevented) return
    const catalogAction = findHotkey(event, $hotkeyBindings, 'Home', $isMacOS)
    if ((catalogAction === 'homeNextCatalog' || catalogAction === 'homePreviousCatalog')
        && $enabledCatalogScreens.length > 1
        && !$playing && !$androidMpvActive && !isTypingTarget(event.target)
        && !document.querySelector('[data-nav-trap]')) {
      event.preventDefault()
      h.tap()
      selectCatalogScreen(catalogAction === 'homePreviousCatalog'
        ? previousCatalogScreen($catalogScreen, $catalogProviders, $customScreens)
        : nextCatalogScreen($catalogScreen, $catalogProviders, $customScreens))
      void goto('/app/home')
      return
    }
    // Open a file or link: the same gates as quick search, a moment earlier in the chain so the
    // two never open together.
    if (!$globalSearchOpen && !$playing && !document.querySelector('[data-nav-trap]')
        && !isTypingTarget(event.target)
        && findHotkey(event, $hotkeyBindings, 'Global', $isMacOS) === 'globalOpenFile') {
      event.preventDefault()
      openFileDialogOpen.set(true)
      return
    }
    if (!$globalSearchOpen && !$playing && !document.querySelector('[data-nav-trap]')
        && !isTypingTarget(event.target)
        && findHotkey(event, $hotkeyBindings, 'Global', $isMacOS) === 'globalSearch') {
      event.preventDefault()
      openGlobalSearch()
    } else if ($globalSearchOpen && event.key === 'Escape') {
      event.preventDefault()
      closeGlobalSearch()
    } else if ($isTv && ['Escape', 'BrowserBack', 'GoBack'].includes(event.key)
        && !$playing && !$androidMpvActive && !isTypingTarget(event.target)) {
      // The native activity translates remote Back to Escape. Visible modals consume it first;
      // otherwise match TV launchers: back through screens, then ask before leaving Home.
      if (document.querySelector('[data-nav-trap]')) return
      event.preventDefault()
      if (location.pathname.replace(/\/$/, '') === '/app/home') {
        // Android TV's Back contract ends at the launcher; closing the native window finishes
        // the activity instead of showing the desktop confirmation dialog.
        void getCurrentWindow().close().catch(() => {})
      }
      else history.back()
    }
  }
  const skipSpeculativeNetwork = () => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    return !navigator.onLine || connection?.saveData === true
  }
  // Push a BASELINE player cache to the backend on load + whenever the setting changes (playback
  // re-sizes it per file by bitrate in play.ts). Handles the Uncapped sentinel. Picked up next file.
  $effect(() => { invoke('set_player_cache', { bytes: playerCacheBytes(Number($playerCacheMb)) }).catch(() => {}) })
  // Start one app-wide controller translator after native Game-mode detection settles. Gamescope
  // uses the Rust reader; ordinary desktop/mobile clients use the browser Standard Gamepad API.
  let webviewZoomChain: Promise<unknown> = Promise.resolve()
  $effect(() => {
    if (!$gameModeResolved) return
    if (!$gameMode) return
    // Gamescope touch survival: gesture-aware keepalive hold + stuck-pointer recovery (a lost
    // touch-up strands the pointer forever on this WebKitGTK — no pointercancel exists there).
    return initGmTouchWatchdog()
  })
  // WebKitGTK blinks an element as its CSS animation or transition ends; Game mode replays them from script.
  $effect(() => { if ($gameModeResolved && $gameMode) return startGmCssMotion() })
  // A theme reads focus from attributes in Game mode, which WebKitGTK restyles far more cheaply (focus-mirror.ts).
  $effect(() => { if ($gameModeResolved && $gameMode) return startFocusMirror() })
  // WebKitGTK decodes an image only when it first paints, and paints it blank until then: a theme's wide
  // art, loaded hidden and shown on focus, left the focused tile empty for two frames. Decode hidden
  // images as they load so they are ready; visible ones decode with their first paint as before.
  $effect(() => {
    if (!$gameModeResolved || !$gameMode) return
    const decodeHidden = (event: Event) => {
      const img = event.target
      if (img instanceof HTMLImageElement && img.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) img.decode().catch(() => {})
    }
    document.addEventListener('load', decodeHidden, true)
    return () => document.removeEventListener('load', decodeHidden, true)
  })
  $effect(() => {
    if (!$gameModeResolved) return
    const stop = startGamepadNav()
    if ($gameMode) {
      suppressNativeTooltips() // no native `title` hover popups under controller/touch
      suppressNativeContextMenus() // held presses must not open WebKit's desktop link menu
      suppressPinchZoom() // WebKitGTK's pinch gesture ignores the viewport user-scalable=no meta
      invoke('gamepad_start').catch(() => {})
      return () => { stop(); invoke('gamepad_stop').catch(() => {}) }
    }
    const stopBrowserGamepad = startBrowserGamepadInput()
    return () => { stopBrowserGamepad(); stop() }
  })
  $effect(() => {
    initCrashReporting()
    markClientPerformance('izumi:app-layout-mounted')
    initPlatform() // resolve isAndroid/isMobile FIRST — playback + nav branch on it
    void probeInAppPlayer() // Android full vs lite build: gates the in-app rows of Player settings
    const stopDeveloperLogging = get(isAndroid) ? () => {} : initDeveloperLogging()
    initOffline() // latch offline mode from launch connectivity + the persisted force toggle
    if (get(isAndroid)) initReturnTracking() // return-to-app = watched (external-player flow)
    // Cross-platform update check: a delayed launch check + a 6h interval, always on (there's no
    // opt-out — a stale client is a support problem). Gated to packaged builds so dev never nags.
    // The facade dispatches per platform (desktop/android/flatpak); the toast is still opt-in to APPLY.
    // Started by the `services` boot task below (the check itself is delayed anyway).
    // Same cadence for installed .izumi-ext packages: catalogs are fetched live everywhere else,
    // but an INSTALLED package is a local copy that goes stale until someone reinstalls it. The
    // check reuses the sha-pinned catalog install path and skips itself during playback.
    let stopExtensionUpdates: (() => void) | null = null
    if (!import.meta.env.DEV) stopExtensionUpdates = startExtensionUpdateChecks()
    initInput()
    initDpadNav()
    initGameMode() // resolve gamescope/Deck fullscreen-touch mode once (drives chrome-hiding)
    void initNativeDrm() // Linux: protected streams play in izumi's own player
    void initModules() // optional native modules a pack asked for, downloading in the background
    // Wire download progress/done events + resume interrupted jobs (guarded, once). Nothing starts a
    // download before this module loads, so it is not part of the boot chunk.
    void import('$lib/downloads/store').then(({ attachDownloadEvents }) => attachDownloadEvents())
      .catch((error) => console.warn('[downloads]', error))
    // Plugins (beta): nothing loads unless the viewer switched them on in Settings. Lazy, so the
    // runtime stays out of the boot chunk.
    void import('$lib/plugins/host').then(({ initPlugins }) => initPlugins())
      .catch((error) => console.warn('[plugins]', error))
    const stopVpnToasts = initTorrentVpnToasts()
    let stopDeepLinks: () => void = () => {}
    initDeepLinks().then((stop) => { stopDeepLinks = stop }).catch(() => {})
    // Media files the OS handed izumi ("Open with", a second launch) open as they arrive.
    let stopOpenFiles: () => void = () => {}
    initOpenFiles().then((stop) => { stopOpenFiles = stop }).catch(() => {})
    // A pack the Deck installer was asked to set up opens its review screen once.
    void invoke<string | null>('pack_take_pending').then((url) => { if (url) void goto(`/app/pack?url=${encodeURIComponent(url)}`) }).catch(() => {})
    // Background services. None of them is needed for the first paint, and statically importing
    // them put ~3k lines of companion / watch-together / device-sync / tracker-queue / updater code
    // (plus, via the source bridge, the whole play stack) into the shell's boot chunk. They load and
    // start together once the shell is up; the boot queue yields to any interaction. A teardown that
    // races the import is handled by the latch: nothing starts after `servicesStopped`.
    let servicesStopped = false
    const serviceStops: Array<() => void> = []
    void scheduleBootWork('services', async () => {
      if (servicesStopped) return
      const [
        { initTrackerQueue }, { initAutoIncognito }, { initDeviceSync }, { initStremioAddonSync },
        { acceptCompanionPlayRequest, initCompanionConnections, publishCompanionSourceOptions },
        { initCompanionSourceBridge, selectPendingCompanionSource },
        { createCompanionDetails, createCompanionPresentation, createCompanionSearch, createCompanionSnapshot, loadCompanionPlaybackMedia },
        { cancelPendingCompanionPlayback, companionPlaybackTarget },
        { initAutoDownloads }, { initWatchTogether }, { initAiringNotifications },
        { startUpdateChecks, availableUpdate, updateDismissed },
      ] = await Promise.all([
        import('$lib/trackers/queue'), import('$lib/player/auto-incognito'), import('$lib/sync/client'),
        import('$lib/stremio/account-sync'), import('$lib/companion/client'), import('$lib/companion/source-bridge'),
        import('$lib/companion/snapshot'), import('$lib/companion/playback'), import('$lib/downloads/rules'),
        import('$lib/watch-together/client'), import('$lib/notifications/airing'), import('$lib/updater'),
      ])
      if (servicesStopped) return
      initTrackerQueue() // wire the online-reconnect flush + boot-flush any tracker writes that failed offline
      initAutoIncognito() // adult play → incognito (setting-gated); exits + purges when playback closes
      initDeviceSync() // account-free Iroh watch sync (automatically gated off by connected trackers)
      serviceStops.push(initStremioAddonSync())
      serviceStops.push(initCompanionSourceBridge())
      serviceStops.push(initCompanionConnections(
      (screen) => createCompanionSnapshot(companionCatalogClient, Date.now(), screen),
      async (media: CompanionMedia, device, context) => {
        // A live TV request is background work. Keep both the current route and the person's local
        // source picker untouched while the normal resolver/ranker works in an isolated session.
        acceptCompanionPlayRequest(media, device, { ...context, headless: true })
        try {
          const detailed = await loadCompanionPlaybackMedia(media, companionCatalogClient)
          const fallbackEpisode = media.resolver?.streamType === 'movie' ? undefined : 1
          const target = companionPlaybackTarget(media, detailed, fallbackEpisode)
          if (!target) throw new Error('The TV playback request did not match the resolved title.')
          const manual = media.playback?.selection === 'manual'
          const { playEpisode } = await import('$lib/stremio/play')
          await playEpisode(detailed, target.episode, () => {}, {
            forceManual: manual,
            forceAuto: !manual,
            companion: true,
            hidden: true,
            remoteOnly: true,
            autoplay: true,
            startSeconds: media.resumePositionSeconds ?? media.playback?.positionSeconds,
            pickerStore: companionStreamPicker,
            resolveSession: companionResolveSession,
          })
        } catch (reason) {
          const message = reason instanceof Error ? reason.message : 'The TV source request could not be resolved.'
          if (context.requestId) publishCompanionSourceOptions(device.deviceId, context.requestId, {
            choices: [], resolving: false, error: message,
          })
          companionStreamPicker.set(null)
          cancelPendingCompanionPlayback()
        }
      },
      (query: string, person?: CompanionPersonFilter, genre?: string) => createCompanionSearch(companionCatalogClient, query, person, genre),
      (media: CompanionMedia, presentationOnly?: boolean) => presentationOnly
        ? createCompanionPresentation(media, companionCatalogClient)
        : createCompanionDetails(media, undefined, companionCatalogClient),
      selectPendingCompanionSource,
      ))
      serviceStops.push(initAutoDownloads(), initWatchTogether(), initAiringNotifications())
      // Cross-platform update check: a delayed launch check + a 6h interval, always on (there's no
      // opt-out — a stale client is a support problem). Gated to packaged builds so dev never nags.
      if (!import.meta.env.DEV) serviceStops.push(startUpdateChecks())
      // The toast mounts only while it has something to say. Its stores belong to the updater, so
      // they are read from here: a static import of them would put the updater back on the boot chunk.
      serviceStops.push(derived([availableUpdate, updateDismissed], ([update, dismissed]) => !!update && !dismissed)
        .subscribe((wanted) => { updateToastWanted = wanted }))
      // Installed plugins: the same delayed check and 6h interval, against their stores. It loads
      // here, only where it runs, so the plugin registry stays out of the boot chunk.
      if (!import.meta.env.DEV) serviceStops.push(await (await import('$lib/plugins/updates')).startPluginUpdateChecks())
      // Torn down while the imports were in flight: stop what just started.
      if (servicesStopped) for (const stop of serviceStops.splice(0)) stop()
    }, 800)
    // Aniyomi is a complete Home provider, so its runtime needs to be ready before the user switches
    // to it. Warm only that runtime after first paint when it is enabled; the later extension task
    // reuses the same in-flight/result cache and still owns the broader JS worker startup.
    void scheduleBootWork('aniyomi-catalog', async () => {
      if (skipSpeculativeNetwork() || !get(enabledCatalogProviders).includes('jvm')) return
      const { warmJvmExtensions } = await import('$lib/extensions/manager')
      await warmJvmExtensions()
    }, 1200)
    // Import the manifest/source graph only after first paint. Warm connections sequentially so a
    // large source list does not contend with the hero request or open many TLS handshakes at once.
    void scheduleBootWork('addon-manifests', async () => {
      if (skipSpeculativeNetwork()) return
      const [{ fetchManifest }, { enabledAddonUrls }] = await Promise.all([
        import('$lib/stremio/manifest'), import('$lib/stremio/sources'),
      ])
      for (const base of get(enabledAddonUrls)) await fetchManifest(base).catch(() => undefined)
    }, 1800)
    // Warm both the lazily-split UI and native player core once boot is quiet, so the first Play /
    // source pick pays neither module-load nor libmpv-initialization latency. This stays off the
    // first-paint critical path.
    void scheduleBootWork('player', async () => {
      const core = get(isAndroid)
        ? import('$lib/player/android-mpv').then(({ prepareEmbeddedPlayer }) => prepareEmbeddedPlayer())
        : invoke('prepare_player').catch(() => false)
      await Promise.all([
        loadStreamPicker(), loadSourceConnecting(),
        get(isAndroid) ? loadAndroidPlayer() : loadPlayerOverlay(),
        core,
      ])
    }, 2500)
    // Profile refreshes are useful but never launch-critical. Their modules and network requests
    // stay out of the shell path and yield to any interaction through BootWorkQueue.
    void scheduleBootWork('profiles', async () => {
      if (skipSpeculativeNetwork()) return
      const [{ refreshAniListAvatar }, { refreshMalViewer }, { refreshKitsuViewer }, { refreshSimklViewer }] = await Promise.all([
        import('$lib/trackers/anilist-auth'), import('$lib/trackers/mal-auth'),
        import('$lib/trackers/kitsu-auth'), import('$lib/trackers/simkl-auth'),
      ])
      await Promise.allSettled([refreshAniListAvatar(), refreshMalViewer(), refreshKitsuViewer(), refreshSimklViewer()])
    }, 4500)
    // Worker creation and a possible JVM/JRE setup are the heaviest speculative jobs. The manager
    // itself is dynamically imported and its JS/JVM warmers run sequentially.
    void scheduleBootWork('extensions', async () => {
      if (skipSpeculativeNetwork()) return
      const { warmExtensions } = await import('$lib/extensions/manager')
      await warmExtensions()
    }, 6500)
    return () => {
      servicesStopped = true
      for (const stop of serviceStops.splice(0)) stop()
      stopDeveloperLogging(); stopExtensionUpdates?.(); stopVpnToasts(); stopDeepLinks(); stopOpenFiles()
    }
  })

  // Push the DNS-over-HTTPS setting into the Rust HTTP client. Reactive: runs on
  // startup and whenever the toggle/URL change, so the pooled client (addons, AniZip,
  // id-map, Kitsu, downloads, prefetch) rebuilds with or without the DoH resolver.
  $effect(() => {
    invoke('set_doh', { enabled: $enableDoH, url: $doHUrl }).catch(() => {})
  })
  // Phone system Back: MainActivity's back callback runs the layered Back pipeline through the
  // bridge installed here (nav/system-back.ts) and falls through to stock Back when it answers false.
  onMount(() => installSystemBack())
  // A link the d-pad or Tab lands on starts loading its page's code, as a hover does for a mouse
  // (data-sveltekit-preload-data on <body>): by the press, the page is ready to open at once.
  // A title's card that keeps focus for a moment also fetches its details (detail-prefetch.ts).
  onMount(() => {
    const preloaded = new Set<string>()
    let dwell: ReturnType<typeof setTimeout> | undefined
    const preload = (event: FocusEvent) => {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null
      if (!link) return
      const url = new URL(link.href, location.href)
      if (url.origin !== location.origin) return
      const title = titleRefFromPath(url.pathname)
      clearTimeout(dwell)
      if (title) dwell = setTimeout(() => { if (link.contains(document.activeElement)) prefetchDetail(title) }, 350)
      if (preloaded.has(url.pathname)) return
      preloaded.add(url.pathname)
      void match(url).then((route) => route && preloadCode(route.id)).catch(() => {})
    }
    window.addEventListener('focusin', preload)
    return () => { clearTimeout(dwell); window.removeEventListener('focusin', preload) }
  })
  // Each page's code brings its stylesheet, and adding one restyles the whole page: on the Deck the
  // first card focused on Home froze two frames (0.22 s and 0.37 s) as the title page's code arrived.
  // The main pages' code loads once at launch instead: behind the startup animation when one plays,
  // else on the first idle moment.
  onMount(() => {
    const pages: RouteId[] = ['/app/media/[provider]/[type]/[id]', '/app/anime/[id]', '/app/search', '/app/browse', '/app/categories', '/app/listing', '/app/schedule', '/app/library', '/app/downloads', '/app/settings']
    const load = () => { for (const path of pages) void preloadCode(path).catch(() => {}) }
    if (document.documentElement.classList.contains('startup-cover') || document.getElementById('boot-intro')) { load(); return }
    const idle = window.requestIdleCallback?.(load, { timeout: 3000 }) ?? window.setTimeout(load, 1500)
    return () => { window.cancelIdleCallback?.(idle); window.clearTimeout(idle) }
  })

  $effect(() => {
    document.documentElement.classList.toggle('tv-mode', $isTv)
    document.documentElement.classList.toggle('controller-mode', $controllerMode && !$gameMode && !$isTv)
  })

  // UI scale: WebView (Chromium) zoom on the document root. mpv renders natively
  // behind the webview and is unaffected, so the sidebar-inset math below scales by
  // the same factor to keep the video hole aligned with the (zoomed) sidebar rail.
  $effect(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rootStyle = document.documentElement.style as any
    // Desktop can apply its ordinary CSS scale immediately. A Gamescope document has the native
    // launch-pending class and remains hidden here until detection chooses native page zoom below.
    if (!$gameModeResolved) {
      rootStyle.zoom = $isMobile ? '1' : String($uiScale)
      return
    }
    // Game mode (gamescope): scale the browse UI up ~25% for the Deck's small screen +
    // controller distance. Not while the player is up (its controls are already sized for
    // touch). `gamemode` class drives the no-cursor + focus-highlight rules in app.css.
    const z = $gameMode ? deckWebviewZoom($uiScale, $playing) : $uiScale
    if ($isMobile) {
      // Mobile never applies the desktop/Deck UI-scale (a persisted value would zoom the whole page).
      rootStyle.zoom = '1'
    } else if ($gameMode) {
      // Native WebKit page zoom (compositor-scrolled) rather than CSS `zoom` on the scroll
      // root — CSS zoom re-rasterizes the whole page on every scroll, which is what made
      // vertical scrolling crawl on the Deck. Native zoom scrolls like a zoomed desktop page.
      rootStyle.zoom = '1'
      // Keep native zoom changes ordered: a late browse callback must never overwrite the
      // player's 1:1 request. Reveal the launch document only at its final Deck scale.
      webviewZoomChain = webviewZoomChain
        .catch(() => {})
        .then(() => invoke('set_webview_zoom', { level: z }))
        .finally(() => requestAnimationFrame(() => requestAnimationFrame(() => {
          document.documentElement.classList.remove('deck-launch-pending')
        })))
    } else {
      rootStyle.zoom = String(z)
      document.documentElement.classList.remove('deck-launch-pending')
    }
    document.documentElement.classList.toggle('gamemode', $gameMode)
  })

  // Closing playback does not navigate, so afterNavigate cannot repair a touch release swallowed
  // by a comments iframe. Reset native routing as the browse surface becomes active again.
  let playerWasOpen = false
  $effect(() => {
    const open = $playing
    if ($gameMode && playerWasOpen && !open) restoreGmTouchAfterTransition()
    playerWasOpen = open
  })
  // The page is display: none under the player, which drops its focus and scroll position: a d-pad
  // user closing the player was back at the top with nothing focused. Remember both as playback
  // starts (the store emits before the page hides) and put them back when it ends, unless a
  // navigation closed it.
  let playerReturns = 0
  let playerReturn: { key: string; y: number } | null = null
  onMount(() => playing.subscribe((open) => {
    if (open) {
      if (playerReturn) return
      playerReturn = { key: `player-return:${++playerReturns}`, y: window.scrollY }
      rememberRouteFocus(playerReturn.key)
      return
    }
    const back = playerReturn
    playerReturn = null
    if (!back) return
    void tick().then(() => {
      if (get(navInFlight) || get(playing)) return
      window.scrollTo({ top: back.y, behavior: 'instant' })
      if (document.activeElement && document.activeElement !== document.body) return
      const focus = (el: HTMLElement) => { focusByNav(el, false, true); focusByNav(el, true, true) }
      // A page can name where a return from its episode lands (a series page: its Continue button).
      const landing = document.querySelector<HTMLElement>('[data-nav-player-return]')
      if (landing && focusRestoreAllowed()) focus(landing)
      else void restoreRouteFocus(back.key, { focus })
    })
  }))

  // Single-window player: mpv renders into THIS window, behind the webview. When
  // playing, punch a transparent hole — drop the opaque app background (app.css
  // paints html/body solid) so mpv shows through the overlay's transparent areas.
  $effect(() => {
    // Also punch the hole for the embedded Android player (its SurfaceView renders behind the webview).
    // The in-app Android mini-player is a bounded SurfaceView raised ABOVE the browse WebView.
    // Browse must regain native document scrolling while it is present; treating every active
    // Android core as a full-screen player left html/body permanently overflow:hidden after a
    // swipe-down collapse. Background transparency and scroll locking are therefore separate.
    const videoSurfaceActive = $playing || $androidMpvActive
    const fullPlayerActive = $playing || ($androidMpvActive && !$androidMiniPlayer)
    // Keep the WebView root transparent during the collapse too: the native video is raised above
    // browse as soon as it starts shrinking, while route content paints normally everywhere else.
    // `!important` inline beats any theme stylesheet rule, so a theme can never paint over the video.
    for (const element of [document.documentElement, document.body]) {
      if (videoSurfaceActive) element.style.setProperty('background', 'transparent', 'important')
      else element.style.removeProperty('background')
    }
    // Lock page scroll while the player is open. On the Deck a drag in the video area was
    // being taken as a native pan/rubber-band that shoved the (fixed) overlay + video out of
    // place; with the document non-scrollable there's nothing to pan.
    const lock = fullPlayerActive ? 'hidden' : ''
    document.documentElement.style.overflow = lock
    document.body.style.overflow = lock
  })
  // Keep the native video inside the player root while playing windowed: right of the sidebar
  // rail, below a top bar, above a bottom bar, or inside a theme's docked stage. The overlay
  // measures its root (`playerStage`); until then the chrome's own extent stands in. Fullscreen,
  // Game mode and picture-in-picture render edge to edge. Physical px = CSS × DPR. The
  // transparent titlebar overlays the video on purpose (a top inset under it showed the opaque
  // window background as a black band), so only a top NAV bar insets the top.
  let sentInsets: PlayerInsets | null = null
  $effect(() => {
    const insets = playerInsets({
      chrome: $playing && !$fullscreen && !$gameMode && !$pictureInPicture && !$playerCoversWindow,
      nav: $shellNav,
      navHidden: $navHiddenForPlayback,
      stage: $playerStage,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      dpr: window.devicePixelRatio,
      uiScale: $uiScale,
    })
    if (sameInsets(sentInsets, insets)) return
    sentInsets = insets
    invoke('player_set_inset', { ...insets }).catch(() => {})
  })
  // Navigating away (e.g. a sidebar link) exits playback and restores the browse UI. A history Back
  // (the mouse Back button, a phone popstate) with a dropdown, sheet or chooser open closes that
  // layer instead and stays on the page; returning early also skips close_player.
  beforeNavigate((navigation) => {
    if (navigation.type === 'popstate' && topNavLayer()) { navigation.cancel(); closeTopNavLayer('back'); return }
    // Anything else really leaves: close every layer, drop a pending focus hint, and mark the
    // navigation so a closing layer does not pull focus back onto the page being left.
    closeAllNavLayers('navigate')
    setFocusHint(null)
    navEpoch.update((epoch) => epoch + 1)
    navInFlight.set(true)
    void navigation.complete.catch(() => {}).finally(() => navInFlight.set(false))
    // A `#block` link keeps SvelteKit's smooth reveal of its block; every other route change lands at once.
    if (!navigation.to?.url.hash) instantScrollUntil(navigation.complete)
    const { from } = navigation
    if (from?.url) rememberScroll(from.url, navigation.type)
    // Route focus memory (spec §3.9): what held focus here, for a Back that returns to this page.
    if (from?.url) rememberRouteFocus(routeFocusKey(from.url))
    routeFocusRestore?.abort()
    if ($playing) {
      void exitPictureInPicture()
      invoke('close_player').catch(() => {})
      playing.set(false)
    }
  })
  // Gamescope may switch the XWayland touch mode while a controller action changes screens. The
  // gamepad-side restore runs shortly after the button press; this second restore runs after Svelte
  // has completed the navigation, so touch scrolling remains available on the destination screen.
  afterNavigate(({ to }) => {
    navInFlight.set(false)
    if (to?.url && !$playing) restoreScroll(to.url)
    if (get(gameMode)) invoke('restore_native_touch').catch(() => {})
    requestAnimationFrame(() => requestAnimationFrame(() => markClientPerformance(
      'izumi:route-painted',
      { path: to?.url.pathname ?? location.pathname },
    )))
  })
  // Settings Back and route focus memory (spec §3.8, §3.9). The history trail learns which page
  // each history entry holds, the Back guard ends with the navigation it started, a history return
  // (B, the system Back, the mouse back button) puts a controller user's focus back where it was,
  // before Home's own first focus, and the B prompt is republished for the new page. The next
  // navigation's beforeNavigate aborts a restore still waiting for its row.
  let routeFocusRestore: AbortController | null = null
  afterNavigate(({ to, type }) => {
    clearBackPending()
    if (to?.url) {
      recordTrail(to.url.pathname + to.url.search, type)
      if (type === 'popstate' && !$playing && focusRestoreAllowed()) {
        const controller = new AbortController()
        routeFocusRestore = controller
        void restoreRouteFocus(routeFocusKey(to.url), {
          signal: controller.signal,
          // Home adds its rows a frame at a time: the remembered card's row can take a moment.
          timeoutMs: 3000,
          // The nav engine's own reveal, instantly: the card's row first, then the page.
          focus: (el) => { focusByNav(el, false, true); focusByNav(el, true, true) },
        })
      }
    }
    publishBackHint()
  })
  // What B does next, on <html> for the button-hint bar (nav/back.ts); removed when the shell goes.
  onMount(() => startBackHint())
  // On a Steam Deck the keyboard for a text field is Steam's own; the built-in one only when Steam declines.
  onMount(() => {
    useSteamKeyboard(showSteamKeyboard)
    return () => useSteamKeyboard(null)
  })
  // Scroll chrome (`shell.bottomNav.hide`): one tracker for the whole shell, so <html data-chrome>
  // keeps following the page where a series page hides the bar. Only the bottom-bar shell has a bar
  // that moves; every navigation starts with the chrome shown.
  onMount(() => startScrollChrome({
    rule: derived([themePresentation, isMobile, shellNav], ([presentation, mobile, nav]) => (mobile || nav === 'bottom' ? presentation?.shell?.bottomNav : { hide: 'never' as const })),
    dock: androidMiniPlayer,
  }))
  afterNavigate(() => resetScrollChrome())
  // `--izumi-focus` on the focused control, for themes to tween their focus look from (Game mode cannot
  // use CSS transitions: WebKitGTK blinks when one ends).
  onMount(() => trackFocusProgress())
</script>

<svelte:window onkeydown={handleShellKeydown} />

<!-- Solid app floor; hidden while playing so mpv (behind the webview) shows. -->
{#if !$playing && (!$androidMpvActive || $androidMiniPlayer)}<Background />{/if}
<!-- Chrome hides in fullscreen playback (edge-to-edge video); stays visible and
     clickable over windowed playback. Game mode (Deck/gamescope) is always fullscreen
     touch — no sidebar/titlebar while playing, just the content. The sidebar alone also steps
     aside during windowed playback when the player setting asks for it. -->
{#if !($playing && ($fullscreen || $gameMode || $pictureInPicture)) && (!$androidMpvActive || $androidMiniPlayer)}
  <!-- Mobile: a bottom tab bar instead of the left rail. -->
  <!-- A theme's `player.window: "full"` gives the windowed player the whole window too (the titlebar stays). -->
  {#if $isMobile || $shellNav === 'bottom'}{#if !$bottomNavSuppressed}<BottomNav />{/if}{:else if !$navHiddenForPlayback && !($playing && $playerCoversWindow)}<Sidebar placement={$shellNav === 'top' || $shellNav === 'drawer' ? $shellNav : 'sidebar'} />{/if}
  <!-- No window-control titlebar in Game mode (gamescope owns the fullscreen window; the
       minimize/maximize/close icons are meaningless + unreachable there) or on mobile. -->
  {#if !$gameMode && !$isMobile && !$isTv}<Titlebar />{/if}
  <OnlineBanner />
  <!-- Incognito remains active during playback, but its persistent browse reminder must not cover
       the video or controls. It returns unchanged as soon as the player closes. -->
  {#if !$playing && !$androidMpvActive}<IncognitoBanner />{/if}
  <!-- Playback must remain visually clean, including the windowed desktop player where the shell
       chrome stays mounted. The degraded state is preserved and the banner returns on exit. -->
  {#if !$playing}<AniListDegradedBanner />{/if}
{/if}
<!-- Lo-fi speaker: only while an uncached torrent is caching at the debrid service
     (the loading screen). Sits above the caching overlay (z-[60]). Desktop only. -->
{#if $debridCaching && !$gameMode && !$isMobile}<Lazy load={loadLofiPlayer} />{/if}
<!-- No `overflow-x-clip` here: it would clip the Hero banner's full-bleed
     (`left: -var(--theme-shell-left)`, `w-screen`) so it never reaches under the sidebar, leaving a black
     column. Horizontal overflow is clipped on <body> instead (app.css).
     Hidden while playing so its opaque content doesn't block the video. -->
<!-- The docked mini-player bar (4rem) rests on the bottom navigation (its themed height, 4rem by
     default): while it is up, pages reserve both so their last rows are never buried under the video.
     A page that covers the navigation without a bar of its own (`detail.nav: "hidden"`) keeps only
     the safe-area inset; a bar drawn in the navigation's place (series bottom tabs) keeps its room. -->
<main data-slot="page" class="theme-shell-main relative min-h-screen {($isMobile || $shellNav === 'bottom') ? ($androidMiniPlayer ? 'mb-[calc(var(--theme-bottom-nav,4rem)+4rem+env(safe-area-inset-bottom))]' : $bottomBarRoom ? 'mb-[calc(var(--theme-bottom-nav,4rem)+env(safe-area-inset-bottom))]' : 'mb-[env(safe-area-inset-bottom)]') : ''} {$shellNav === 'top' ? 'pt-[var(--theme-top-bar)]' : ''}" class:hidden={$playing || ($androidMpvActive && !$androidMiniPlayer)} style:display|important={$playing || ($androidMpvActive && !$androidMiniPlayer) ? 'none' : undefined}>{@render children()}</main>
{#if $playing}<Lazy load={loadPlayerOverlay} />{/if}
<!-- One Android watch-details instance spans source preparation and native playback. In particular,
     its Disqus iframe is never destroyed merely because libmpv presented its first frame. -->
{#if androidWatchTarget}
  <Lazy load={loadAndroidPreparingPlayer} props={{ ...androidWatchTarget, active: $androidMpvActive, mini: $androidMiniPlayer }} />
{/if}
<!-- Touch overlay for the embedded Android libmpv player + its discussion panel (self-gates on
     commentsOpen; the desktop mounts its own inside PlayerOverlay). -->
{#if $androidMpvActive}<Lazy load={loadAndroidPlayer} />{/if}
{#if $androidMpvActive}<Lazy load={loadCommentsPanel} />{/if}
{#if $androidMpvActive}<Lazy load={loadPartyPresence} props={{ floating: true }} />{/if}
<!-- Player-flow overlays: self-gated on their trigger store here so the module loads only when a
     resolve/cache/picker actually starts. -->
<!-- These two ARE the feedback for a tap on Play or an episode, so they carry a `pending` stand-in:
     on a cold cache the gate can open while the module is still on the network — without this the
     click produced an empty screen and then, seconds later, a video.
     The continuation case stays silent on purpose: a binge keeps the picker hidden, so covering the
     screen there would flash a selector the user never asked for. -->
{#if $streamPicker}
  <Lazy load={loadStreamPicker}>
    {#snippet pending()}
      {#if !$streamPicker?.hidden && !$streamPicker?.playbackError}
        <!-- Same title/artwork the picker's own loader uses, so the stand-in and the screen it
             precedes are the same screen. -->
        <PlayFeedback
          label={$streamPicker?.media ? mediaTitle($streamPicker.media) : ''}
          caption="Finding sources"
          art={$streamPicker?.media ? (mediaBanner($streamPicker.media) || mediaCover($streamPicker.media)) : ''}
        />
      {/if}
    {/snippet}
  </Lazy>
{/if}
<!-- Live TV requests reuse the same ranker and retry chain, but this isolated instance never paints
     and never owns the linked device's local picker or route. -->
{#if $companionStreamPicker}
  <Lazy load={loadStreamPicker} props={{ pickerStore: companionStreamPicker, resolveSession: companionResolveSession }} />
{/if}
{#if $connecting}
  <Lazy load={loadSourceConnecting}>
    {#snippet pending()}
      {#if $isAndroid}
        <div class="fixed inset-x-4 top-[calc(env(safe-area-inset-top)+56.25vw-0.375rem)] z-[55] overflow-hidden rounded-full bg-black/85 shadow-xl" role="status">
          <div class="bar-loader h-1.5 w-full"></div>
          <p class="truncate px-3 py-2 text-xs text-white/80">Connecting</p>
        </div>
      {:else}
        <PlayFeedback variant="player" label={$connecting?.title ?? ''} />
      {/if}
    {/snippet}
  </Lazy>
{/if}
{#if $debridCaching}<Lazy load={loadDebridCaching} />{/if}
<ExitPrompt />
<NavPending />
<OpenFileDropZone />
{#if globalSearchMounted}<Lazy load={loadGlobalSearch} />{/if}
{#if openFileDialogMounted}<Lazy load={loadOpenFileDialog} />{/if}
{#if torrentPickerMounted}<Lazy load={loadTorrentPicker} />{/if}
{#if trailerDialogMounted}<Lazy load={loadTrailerDialog} />{/if}
{#if trailerPlayerMounted}<Lazy load={loadTrailerPlayer} />{/if}
<OnScreenKeyboard />
<NativePickerSheet />
<DeckKeyboardWarning />
<!-- Android external-play "marked watched" toast (the in-player overlay isn't mounted on mobile). -->
{#if $watchToast}
  <div class="fixed inset-x-0 bottom-20 z-[60] mx-auto flex w-fit max-w-[92vw] items-center gap-3 rounded-full bg-neutral-900/95 px-4 py-2.5 text-sm text-white shadow-lg">
    <span class="truncate">{$watchToast.text}</span>
    <button data-focusable onclick={() => $watchToast?.undo()} class="shrink-0 font-bold text-theme">Undo</button>
  </div>
{/if}
<!-- Why a link from outside the app landed where it did — including links we couldn't read, which
     would otherwise look like the app ignoring the click. -->
{#if $deepLinkNotice}
  <div role="status" class="fixed inset-x-0 bottom-20 z-[60] mx-auto w-fit max-w-[92vw] truncate rounded-full bg-neutral-900/95 px-4 py-2.5 text-sm text-white shadow-lg">
    {$deepLinkNotice}
  </div>
{/if}
<!-- Direct P2P VPN kill switch state — without this, a VPN drop reads as a broken source while
     the native engine quietly holds every torrent until the adapter returns. -->
{#if $torrentVpnNotice}
  <div role="status" class="fixed inset-x-0 bottom-20 z-[60] mx-auto w-fit max-w-[92vw] truncate rounded-full bg-neutral-900/95 px-4 py-2.5 text-sm text-white shadow-lg">
    {$torrentVpnNotice}
  </div>
{/if}
<!-- Background extension auto-update result ("Updated X …"); self-clears after a few seconds. -->
{#if $extensionUpdateNotice}
  <div role="status" class="fixed inset-x-0 bottom-20 z-[60] mx-auto w-fit max-w-[92vw] truncate rounded-full bg-neutral-900/95 px-4 py-2.5 text-sm text-white shadow-lg">
    {$extensionUpdateNotice}
  </div>
{/if}
<!-- Cross-platform update toast (available → downloading → ready); opt-in to apply. Android's centred
     dialog stays mounted: its own effect brings a hidden download back once it ends. -->
{#if $isAndroid || updateToastWanted}<Lazy load={loadUpdateToast} />{/if}
<!-- A pack runs its own setup (it ends onboarding when it finishes). -->
{#if !$onboardingComplete && page.url.pathname !== '/app/companion-restore' && page.url.pathname !== '/app/pack'}<Lazy load={loadFirstRunSetup} />{/if}
<!-- End-of-series rating; app-level so it works over either player, and it outlives the player so
     a finale finished by backing out after the watch threshold asks over the series page. -->
<SeriesRatingPrompt />
<ProfileSwitcher />
{#if $householdPrompt}<Lazy load={loadHouseholdPinDialog} />{/if}
{#if $themeStudioOpen}
  <!-- Keep the draft mounted through navigation and playback; only hide the editor over video. -->
  <div hidden={$playing || $androidMpvActive}>
    <Lazy load={loadThemeStudio}>
      {#snippet pending()}<div role="status" class="fixed bottom-20 left-20 z-40 rounded-lg bg-background px-4 py-3 text-sm shadow-lg">Opening Theme Studio…</div>{/snippet}
    </Lazy>
  </div>
{/if}

{#if $themeInstallPreview && !$playing && !$androidMpvActive}<Lazy load={loadThemeInstallPreview} />{/if}
<ThemeSafeModeBanner />
