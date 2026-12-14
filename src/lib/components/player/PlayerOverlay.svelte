<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte'
  import { fade } from 'svelte/transition'
  import { listen } from '@tauri-apps/api/event'
  import { listenSafe } from '$lib/util/listen'
  import { armTouchReveal, clearTouchReveal } from '$lib/player/touch-reveal'
  import { invoke } from '@tauri-apps/api/core'
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import Controls from './Controls.svelte'
  import PausedSummary from './PausedSummary.svelte'
  import SubtitleEditor from './SubtitleEditor.svelte'
  import TrackMenu from './TrackMenu.svelte'
  import CommentsPanel from './CommentsPanel.svelte'
  import DrmSurface from './DrmSurface.svelte'
  import NativeDrmSurface from './NativeDrmSurface.svelte'
  import { nativeDrmPlayback, usesNativeDrm } from '$lib/player/native-drm'
  import { playerCommand, playerGetProperty, playerGifAbort, playerGifStart, playerGifStop, playerScreenshot, playerTracks } from '$lib/player/native'
  import type { DrmSnapshot } from '$lib/player/drm'
  import { overlayIsLoading } from '$lib/player/overlay-loading'
  import { SKIP_RETRY_MS, type Segment } from '$lib/stremio/aniskip'
  import { getMediaSkipSegments } from '$lib/stremio/skip-segments'
  import { mergeSkipSegments, segmentsFromChapters } from '$lib/player/chapter-skip'
  import { playing, playerLoadId, nowPlaying, nowPlayingMedia, nowPlayingStream, fullscreen, toggleFullscreen, exitFullscreen, pictureInPicture, togglePictureInPicture, exitPictureInPicture, playerNotice, spriteKey, bingeSource, gameMode, playerCompositorPath, trackMenuOpen, playerMenuOpen, playerSideSheetOpen, playerOverlayRev, commentsOpen, playerSleep, playerStatsOpen, playerAbLoop, gifRecordingStart, directTorrentStats, chapters as chapterStore, nextEpisodeReady, bumpPlayerOverlay, streamPicker, streamPickerDismissedAt, connecting, oskOpen, debridCaching } from '$lib/player/session'
  import { seriesRatingPrompt } from '$lib/player/series-rating'
  import { sortChapters, prevChapterTarget, nextChapterTarget } from '$lib/player/chapters'
  import { playPrev, playNext, recoverPlaybackSource } from '$lib/stremio/play'
  import { markAlive } from '$lib/stremio/dead-sources'
  import {
    DIRECT_TORRENT_START_TIMEOUT_MS,
    recoveryWatchDecision,
    resetRecoveryWatch,
    resetTorrentDelivery,
    updateTorrentDelivery,
    type RecoveryWatchState,
    type TorrentDeliveryState,
  } from '$lib/player/recovery-watchdog'
  import {
    autoSkip, skipPreviews, seekDuration, videoFit, VIDEO_FIT_MPV, uiScale, keepAwakeWhilePlaying,
    subtitleStyleEnabled, subtitleOverrideScope, subtitleFont, subtitleBold, subtitleFontSize, subtitleTextColor,
    subtitleBorderColor, subtitleBorderSize, subtitleShadow, subtitlePosition, subtitleAssSnapshot,
    subtitleAutoSync, gifIncludeSubtitles,
    hotkeyBindings, systemMediaControls, discordRichPresence, p2pStatusVisibility, playerProgressAnimations,
    scrubThumbnails,
  } from '$lib/settings/ui'
  import { registerThumbTiles } from '$lib/player/thumb-tiles'
  import { get } from 'svelte/store'
  import { initScrub, beginScrub, moveScrub, endScrub, scrub, scrubActive } from '$lib/player/scrub'
  import { ButtonPressLatch, startGamepadEventSeek } from '$lib/player/gamepad'
  import { controllerMode } from '$lib/nav/input'
  import { navLayerDismissedAt, navLayerOpen, topNavLayer } from '$lib/nav/layers'
  import { dispatchPadKey, padActivate } from '$lib/nav/pad-controls'
  import { discussionExpanded } from '$lib/comments'
  import { deckKeyboardWarning } from '$lib/deck/keyboard-warning'
  import { reportWatchPlayback, watchParty } from '$lib/watch-together/client'
  import { currentDirectTorrentPlaybackId, directTorrentHealth, reportDirectTorrentBuffer, reportDirectTorrentFirstFrame, stopDirectTorrentPlayback } from '$lib/player/direct-torrent'
  import { autoSyncSelectedSubtitle, resetSubtitleSync, type SyncableTrack } from '$lib/player/subtitle-sync'
  import { pickSubtitleTrackId, selectedAudioLang } from '$lib/player/track-policy'
  import { languagesForMedia } from '$lib/settings/catalog-languages'
  import type { Track } from '$lib/player/track-label'
  import { MPV_SUBTITLE_DEFAULTS, TEXT_TRACK, dialogueBottom, readSubtitleDefaults, subtitleStyleProps, subtitleTrackFrom, type SubtitleTrack } from '$lib/player/subtitle-style'
  import { sessionSubtitleStyle, sessionSubtitleAdjustments, effectiveSubtitleStyle, resetSubtitleSession } from '$lib/settings/subtitle-presets'
  import { incognito } from '$lib/stores/incognito'
  import { presenceDecision, type PresencePayload, type PresenceThrottleState } from '$lib/player/presence'
  import { gameModeBitmapOverlayActive, gameModeDock, gameModeDockIsLive, gameModeLiveMenuOpen, gameModeSideSheetCrop, gameModeSnapshotCrop, presenceAllowed, scheduleGameModeOverlay, usesGameModeBitmapCompositor } from '$lib/player/gm-overlay'
  import { GM_THAW_DELAY_MS, captureFrozenFrame, framePainted, gmFrozenFrame, gmPanel, gmPanelOut, gmStage } from '$lib/player/gm-freeze'
  import { readGmOsdTheme, type GmOsdTheme } from '$lib/player/theme-gm-osd'
  import { motion } from '$lib/motion/gm-motion'
  import { deckWebviewZoom } from '$lib/deck/webview-zoom'
  import { effectiveBinding, findHotkey, isModifierOnly, playerHotkeyEligible } from '$lib/hotkeys'
  import StatsOverlay from './StatsOverlay.svelte'
  import P2PStatusOverlay from './P2PStatusOverlay.svelte'
  import Spinner from '$lib/components/Spinner.svelte'
  import { isDirectP2PStream, shouldShowP2PStatus, shouldUseGameModeDynamicOverlay } from '$lib/player/p2p-status'
  import PictureInPicture from '@lucide/svelte/icons/picture-in-picture-2'
  import X from '@lucide/svelte/icons/x'
  import PlayPauseIcon from './PlayPauseIcon.svelte'
  import { isMobile, isWindows } from '$lib/platform'
  import { playerCoversWindow, themePresentation, shellNav } from '$lib/themes/runtime'
  import LoadingScreen from '$lib/components/themes/LoadingScreen.svelte'
  import { episodeLoadingModel } from '$lib/themes/host-model'
  import { resolvePlayerControls, resolvePlayerDock, type PlayerChrome } from '$lib/themes/presentation'
  import { protectedSurface } from '$lib/themes/safe-mode'
  import { oskDismissedAt, playerStage, playerChromeVisible, lateSubtitleRevision } from '$lib/player/session'
  import { measureStage } from '$lib/player/insets'
  import { navHiddenForPlayback } from '$lib/shell/chrome'
  import DockEpisodes from './DockEpisodes.svelte'
  import WatchToolbar from './WatchToolbar.svelte'
  import WatchInfo from './WatchInfo.svelte'
  import PartyPresence from '$lib/components/watch/PartyPresence.svelte'
  import { matchRememberedTrack, rememberedSeriesTrack } from '$lib/player/track-preferences'
  import { addSceneBookmark } from '$lib/player/scene-bookmarks'
  import { sceneBookmarksEnabled } from '$lib/settings/ui'
  import { controlDesktopCast, desktopCastSession, desktopCastStatus, desktopCastSessionMatchesPlayback, seekActiveDesktopCast } from '$lib/player/desktop-cast'
  import PluginSongCard from './PluginSongCard.svelte'
  import { cardKindFor } from '$lib/plugins/card'
  import { openPluginPanel } from '$lib/plugins/host'
  import { skipWindows, toSkipWindows } from '$lib/player/skip-windows'

  // In-app player overlay. mpv is embedded into the MAIN window (behind the
  // webview) by `player_embed`; this transparent overlay paints the controls on
  // top. No separate window. Playback events come from the Rust mpv event loop
  // (broadcast to this webview); the title/ids come from the `nowPlaying` store.
  const np = $derived($nowPlaying)
  type NativeMediaAction = { action: string; value?: number }

  let pos = $state(0)
  let dur = $state(0)
  let buffer = $state(0)
  let paused = $state(false)
  let subtitleEditorOpen = $state(false)
  let buffering = $state(false)
  // Loading/stall composition (a readyState<3 analog). `coreIdle` starts
  // true so the black backdrop covers the white webview before the first frame.
  let coreIdle = $state(true)
  let seeking = $state(false)
  let eof = $state(false)
  let firstFrame = $state(false)
  let loadedUrl = ''
  let recoveryWatch: RecoveryWatchState = resetRecoveryWatch(Date.now())
  let recoveryBusy = false
  let directTorrentDeliveredBytes = 0
  let directTorrentDelivery: TorrentDeliveryState = resetTorrentDelivery()
  let directTorrentSelectedSize = 0
  let directTorrentHealthBusy = false
  let segments = $state<Segment[]>([])
  let chapters = $state<{ time: number; title: string }[]>([])
  let metaLoaded = false
  let loadedKey = ''
  let subtitleSyncKey = ''
  // Segments already auto-skipped this episode (by start time), so seeking back
  // into one lets you actually watch it instead of being bounced out again.
  let autoSkipped = $state(new Set<number>())
  let autoSkipPending = $state(new Set<number>())
  let autoSkipFailed = $state(new Set<number>())

  const remoteCastOwnsPlayback = $derived(
    desktopCastSessionMatchesPlayback($desktopCastSession, np.id, np.episode),
  )
  const transportPos = $derived(remoteCastOwnsPlayback ? ($desktopCastStatus?.positionSeconds ?? pos) : pos)
  const transportDur = $derived(remoteCastOwnsPlayback ? ($desktopCastStatus?.durationSeconds ?? dur) : dur)
  const transportPaused = $derived(remoteCastOwnsPlayback
    ? $desktopCastStatus?.state === 'paused'
    : paused)

  // No chrome before the first frame (a title bar and buttons over black read as a broken player):
  // the controls first show when the picture does, unless the viewer asks for them sooner.
  let visible = $state(false)
  let hideT: ReturnType<typeof setTimeout>
  let quietPadSeek = $state(false)
  let quietPadSeekT: ReturnType<typeof setTimeout>
  let dpadVisualPos = $state<number | null>(null)
  let dpadVisualT: ReturnType<typeof setTimeout>
  let suppressTouchRevealClickUntil = 0

  // Game mode (Gamescope / Steam Deck) always uses the fullscreen Deck layout. Native Wayland
  // composites this webview live over the layer-shell video; XWayland keeps the established
  // native-OSD/bitmap bridge. On touch, a tap reveals the auto-hiding controls.
  const gmMode = $derived($gameMode)
  // Browse chrome is around the video (windowed playback): the root is inset from the edge the
  // navigation occupies and reports its geometry to the native surface.
  const windowedChrome = $derived(!$fullscreen && !gmMode && !$pictureInPicture && !$playerCoversWindow)
  // The sidebar is beside the video, unless the player setting tucks it away during playback.
  const sidebarRail = $derived($shellNav === 'sidebar' && !$navHiddenForPlayback)
  // A theme's docked watch layout: the video keeps to a stage with the episode rail beside or below
  // it while the browse chrome stays. Phones, fullscreen, picture-in-picture and Game mode keep the
  // whole container — there is no room to give up there.
  const dock = $derived(resolvePlayerDock($themePresentation))
  const docked = $derived(dock.docked && windowedChrome && !$isMobile)
  // `flow: "page"`: the watch view scrolls like a web page and the video moves up with it. The
  // native surface follows through insets past the window edge, which only the Windows embed
  // places; other desktops keep the fixed layout.
  const pageFlow = $derived(docked && dock.flow === 'page' && $isWindows)
  // Beside a side rail only the stage's column scrolls (video, then the discussion at its full
  // height); the rail keeps its own list scroller. Below the stage the whole dock is the page.
  const columnFlow = $derived(pageFlow && dock.episodes !== 'below')
  // Player chrome a docked page already shows elsewhere (its title line, its navigation).
  const hides = (chrome: PlayerChrome) => docked && dock.hide.includes(chrome)
  const bottomNavInset = 'calc(var(--theme-bottom-nav, 4rem) + env(safe-area-inset-bottom))'
  const controllerInputMode = $derived(gmMode || $controllerMode)
  const gmBitmapMode = $derived(usesGameModeBitmapCompositor(gmMode, $playerCompositorPath))
  // Desktop right-click: reveal the bar and hand the point to Controls, which owns the actions
  // (same handoff as `player-open-settings`). The discussion panel, prompts and the source picker
  // keep the plain no-menu behaviour.
  async function onOverlayContextMenu(e: MouseEvent) {
    e.preventDefault()
    if (gmMode || $pictureInPicture || subtitleEditorOpen || sourcePickerVisible || get(seriesRatingPrompt)
      || get(oskOpen) || topNavLayer()) return
    if ((e.target as HTMLElement)?.closest?.('[data-comments-panel]')) return
    const point = { x: e.clientX, y: e.clientY }
    poke()
    await tick()
    window.dispatchEvent(new CustomEvent('player-context-menu', { detail: point }))
  }

  function onOverlayTap(e: MouseEvent) {
    // Clicks inside the discussion panel (links, filter pills) bubble up here — don't let them
    // toggle play/pause. The panel tags itself `data-comments-panel` instead of stopPropagation
    // (which would break Svelte's delegated button clicks). See CommentsPanel.svelte.
    if ((e.target as HTMLElement)?.closest?.('[data-comments-panel]')) return
    // A drag that ends over the window still delivers a click; moving the miniplayer must not
    // also pause it.
    if (pipDragged) { pipDragged = false; return }
    if (gmMode) poke()
    else cmd('cycle', ['pause'])
  }

  function onOverlayPointerDown(e: PointerEvent) {
    pipDragDown(e)
    // Deck WebKit exposes a physical finger as a synthesized primary mouse pointer. Reveal on the
    // down edge regardless of pointerType so native chrome starts in the same frame as an A press;
    // waiting for the compatibility click added WebKit/Gamescope's release latency first.
    if (!gmMode || e.button !== 0 || !e.isPrimary) return
    if ((e.target as HTMLElement)?.closest?.('[data-comments-panel]')) return
    poke()
  }

  function revealFromTouchBegin(): boolean {
    // Gamescope's GTK touch-begin event reaches this listener before old WebKitGTK synthesizes
    // its DOM mouse event. Only reveal bare video here: visible controls, menus, and comments must
    // retain their ordinary touch/click behaviour.
    if (!gmMode || controlsVisible || get(commentsOpen) || get(playerMenuOpen) || get(trackMenuOpen) || subtitleEditorOpen) return false
    suppressTouchRevealClickUntil = performance.now() + 900
    armTouchReveal()
    poke()
    return true
  }

  // Where the finger that revealed the controls went down. Only the compatibility click of THAT
  // touch is swallowed: a later touch, or a click somewhere else, is a real press.
  let revealTouch: { x: number; y: number } | null = null

  function onOverlayTouchStart(e: TouchEvent) {
    if (e.touches.length !== 1) return
    if ((e.target as HTMLElement)?.closest?.('[data-comments-panel]')) return
    const touch = e.touches[0]
    if (performance.now() < suppressTouchRevealClickUntil) {
      if (revealTouch) {
        // A new touch: the revealing touch's click has come and gone (or was prevented), and this
        // touch's own click is a real press on whatever the reveal put there.
        suppressTouchRevealClickUntil = 0
        revealTouch = null
        clearTouchReveal()
      } else {
        // Gamescope's native touch-begin armed the reveal a moment before this DOM start.
        revealTouch = { x: touch.clientX, y: touch.clientY }
      }
    }
    // WebKitGTK on SteamOS exposes touch PointerEvents as compatibility mouse events, which can
    // arrive only after the finger lifts. Native TouchEvent starts are immediate. Preventing this
    // bare-video sequence's compatibility click also stops it being re-hit-tested against the Play
    // button that the same touch just caused Svelte to mount.
    if (revealFromTouchBegin()) {
      revealTouch = { x: touch.clientX, y: touch.clientY }
      e.preventDefault()
    }
  }

  function onOverlayTouchMove(e: TouchEvent) {
    // A drag never produces the compatibility click the window waits for, so it would swallow the
    // next real tap instead.
    const touch = e.touches[0]
    if (!revealTouch || !touch) return
    if (Math.hypot(touch.clientX - revealTouch.x, touch.clientY - revealTouch.y) > 12) {
      suppressTouchRevealClickUntil = 0
      revealTouch = null
      clearTouchReveal()
    }
  }

  function captureOverlayClick(e: MouseEvent) {
    if (!gmMode || performance.now() >= suppressTouchRevealClickUntil) return
    if (revealTouch && Math.hypot(e.clientX - revealTouch.x, e.clientY - revealTouch.y) > 24) return
    suppressTouchRevealClickUntil = 0
    revealTouch = null
    clearTouchReveal()
    e.preventDefault()
    e.stopImmediatePropagation()
  }

  // Desktop miniplayer: picture-in-picture unmounts the whole app chrome, including the
  // titlebar that carries the window's only drag region — so the miniplayer had nothing left to
  // grab and sat wherever it was docked. Hand the press to the native window drag once the
  // pointer has actually travelled; a stationary press still falls through to the click above,
  // so tap-to-pause is unaffected.
  const PIP_DRAG_SLOP = 4
  let pipDragOrigin: { x: number; y: number } | null = null
  let pipDragged = false
  function pipDragDown(e: PointerEvent) {
    // Cleared here rather than after the drag: the native move loop can swallow both the pointerup
    // and the click, and a stale latch would eat the NEXT tap instead.
    pipDragged = false
    if (!$pictureInPicture || e.button !== 0 || !e.isPrimary) return
    // The overlay's own controls own their presses; dragging off a button would be a surprise.
    if ((e.target as HTMLElement)?.closest?.('button')) return
    pipDragOrigin = { x: e.clientX, y: e.clientY }
  }
  function pipDragMove(e: PointerEvent) {
    const origin = pipDragOrigin
    if (!origin) return
    if (
      Math.abs(e.clientX - origin.x) < PIP_DRAG_SLOP &&
      Math.abs(e.clientY - origin.y) < PIP_DRAG_SLOP
    ) return
    pipDragOrigin = null
    pipDragged = true
    void getCurrentWindow().startDragging().catch(() => { pipDragged = false })
  }
  function endPipDrag() { pipDragOrigin = null }

  // ONE loading boolean, never sticky: true while bringing up the first frame, on
  // a cache stall, or mid-seek — but never while the user paused after a frame, or at EOF.
  // DRM opens this overlay before Shaka has attached; the <video> is paused until play(),
  // which used to hide the spinner and look like a dead player for a second or more.
  const loading = $derived(overlayIsLoading({
    eof, paused, buffering, seeking, coreIdle, firstFrame, pos,
  }))
  // Keep the controls in the DOM while scrubbing (even if the 3s auto-hide fired during a long
  // trigger hold) so the seek bar element stays measurable — otherwise the native scrub bar
  // loses its geometry and jumps to the fallback position lower on screen.
  // D-pad seeking is intentionally quiet. Keep Controls mounted (the native scrub bar needs its
  // measured geometry), but do not turn a hidden player into the complete title/button chrome.
  // Triggers and touch retain the established reveal behaviour.
  const quietDpadScrub = $derived(gmMode && $scrub.active && $scrub.source === 'dpad')
  const playerControls = $derived(resolvePlayerControls($themePresentation))
  // API 6 paused summary: five seconds after the last input while paused on the full (not docked)
  // player, never in Game mode, at the end of the file, under an open menu or prompt, over the stats or while a cast plays it. `inputTick` is bumped by poke(), so any
  // input restarts the wait and hides it. While it shows, the controls give way (see `controlsVisible`).
  let inputTick = $state(0)
  let pausedIdle = $state(false)
  $effect(() => {
    const armed = playerControls.paused === 'summary' && transportPaused && !loading && !eof && !gmMode && !docked && !$isMobile && !$pictureInPicture
      && !$scrubActive && !$playerMenuOpen && !$trackMenuOpen && !$commentsOpen && !subtitleEditorOpen
      && !sourcePickerVisible && !sourceConnectingVisible && !$seriesRatingPrompt && !$oskOpen && !$navLayerOpen
      && !$playerStatsOpen && !remoteCastOwnsPlayback
    pausedIdle = false
    if (!armed) return
    void inputTick
    const t = setTimeout(() => { pausedIdle = true }, 5000)
    return () => clearTimeout(t)
  })
  // Set the moment the player starts closing (close()): no chrome comes up for the pause it makes.
  let exiting = $state(false)
  const controlsVisible = $derived(!exiting && (
    // A new file starts out paused and loading: neither pins the chrome before there is a picture.
    visible || (firstFrame && !(quietPadSeek || quietDpadScrub) && ((transportPaused && !pausedIdle) || loading || $scrubActive)) || $playerMenuOpen || $trackMenuOpen || subtitleEditorOpen
  ))
  $effect(() => { if (firstFrame) untrack(poke) })
  // Game mode: the video window is unmapped behind the menu stage (gm-freeze.ts). Until it is back,
  // the HTML controls stay mounted and own the chrome, so a closing menu inside them slides out.
  let gmVideoHidden = $state(false)
  const controlsMounted = $derived(controlsVisible || quietDpadScrub || gmVideoHidden)
  // Navigator's chrome fade (200 ms, see `[data-player-hud]` below): once the controls hide, Controls
  // stays mounted through the fade-out and then unmounts as before. A reveal mid-fade reverses it.
  // Game mode keeps its own chrome motion.
  const CHROME_FADE_MS = 200
  let hudFadingOut = $state(false)
  let hudWasMounted = false
  // `.pre`: it must run before the `{#if}` below re-evaluates, or the block drops for one flush and
  // remounts already transparent (no fade).
  $effect.pre(() => {
    const mounted = controlsMounted
    const was = hudWasMounted
    hudWasMounted = mounted
    if (mounted || gmMode || !was) { hudFadingOut = false; return }
    hudFadingOut = true
    const t = setTimeout(() => (hudFadingOut = false), CHROME_FADE_MS)
    return () => clearTimeout(t)
  })
  // The windowed titlebar's buttons fade with the controls; never leave them hidden after playback.
  // A docked player sits inside the page, where the bar serves the page rather than the video.
  $effect(() => { playerChromeVisible.set(controlsVisible || docked) })
  $effect(() => () => playerChromeVisible.set(true))
  const currentSeg = $derived(segments.find((s) => pos >= s.start && pos <= s.end))
  // A preview sits after the ending, so auto-skipping it runs off the end of the episode. It opts in
  // separately; every other type follows the one auto-skip toggle.
  const willSkip = (segment: Segment) => $autoSkip && (segment.type !== 'preview' || $skipPreviews)
  const autoSkipCurrent = $derived(
    !!currentSeg
      && willSkip(currentSeg)
      && !autoSkipped.has(currentSeg.start)
      && !autoSkipFailed.has(currentSeg.start),
  )

  // The manual Skip button shows for ~5s after entering an OP/ED segment, then hides
  // itself — unless the player controls are currently up (mouse active). Moving the
  // mouse (which shows the controls) brings it back.
  let skipTimer = $state(false)
  let skipT: ReturnType<typeof setTimeout>
  $effect(() => {
    if (currentSeg && !autoSkipCurrent) {
      skipTimer = true
      clearTimeout(skipT)
      skipT = setTimeout(() => (skipTimer = false), 5000)
    } else {
      skipTimer = false
      clearTimeout(skipT)
    }
    return () => clearTimeout(skipT)
  })
  const showSkip = $derived(!!currentSeg && !autoSkipCurrent && (skipTimer || controlsVisible))
  // The episode's opening and ending, reported to plugins with `player.status` (Plugin API 3).
  // Gone with the player, so nothing reports a window of a video that is no longer open.
  $effect(() => {
    skipWindows.set(toSkipWindows(segments))
    return () => skipWindows.set([])
  })
  // A plugin's card for the opening or ending that plays: like the Skip button, only while the
  // controls are up and never in the moment an auto-skip takes. Never over a menu or a plugin panel,
  // the small player, a float, or Game mode's own chrome.
  const cardKind = $derived(
    controlsVisible && !autoSkipCurrent && !gmMode && !docked && !$pictureInPicture
      && !$playerMenuOpen && !$trackMenuOpen && !subtitleEditorOpen && $openPluginPanel === null
      ? cardKindFor(currentSeg) : null)
  // Where an episode follows, the source's credits button goes on to it the way the Next button does
  // (the same aired gate as Controls); every other segment's button seeks past the segment.
  const skipToNext = $derived(!!currentSeg?.credits && np.episode != null && np.airedTotal != null && np.episode < np.airedTotal)
  const skipLabel = $derived(skipToNext ? 'Next episode' : `Skip ${currentSeg?.label ?? ''}`)
  function skipSegment() {
    if (skipToNext) playNext(undefined, !paused)
    else if (currentSeg) seekTo(currentSeg.end + 0.5)
  }

  // Navigator's auto-hide: 3 s after the last input the controls go, unless the pointer rests on a
  // control or keyboard focus sits in them, which re-checks every second. Game mode keeps Crunchy
  // Deck's 3.5 s hold.
  const HIDE_AFTER_MS = 3000
  const HIDE_RECHECK_MS = 1000
  function controlsBusy() {
    if (!overlayRoot) return false
    // The controls layer is pointer-transparent, so it only matches :hover through an actual control.
    if (overlayRoot.querySelector('[data-slot="player.controls"]:hover')) return true
    const focused = document.activeElement
    return !!focused && !!focused.closest?.('[data-slot="player.controls"]') && overlayRoot.contains(focused) && focused.matches(':focus-visible')
  }
  function poke() {
    untrack(() => { inputTick++ })
    visible = true
    clearTimeout(hideT)
    if (gmMode) {
      hideT = setTimeout(() => (visible = false), 3500)
      return
    }
    const hideWhenIdle = () => {
      if (controlsBusy()) hideT = setTimeout(hideWhenIdle, HIDE_RECHECK_MS)
      else visible = false
    }
    hideT = setTimeout(hideWhenIdle, HIDE_AFTER_MS)
  }
  // Navigator: while playing, the controls go as soon as the mouse leaves the player or the window,
  // unless a menu is open or a button is held (a seek or volume drag that strays off the player keeps
  // going; its release re-arms the idle wait). The titlebar over the video counts as the player.
  function onOverlayPointerLeave(e: PointerEvent) {
    if (gmMode || e.pointerType !== 'mouse' || e.buttons) return
    if ((e.relatedTarget as Element | null)?.closest?.('[data-player-chrome]')) return
    if (transportPaused || get(playerMenuOpen) || get(trackMenuOpen) || subtitleEditorOpen || controlsBusy()) return
    clearTimeout(hideT)
    visible = false
  }
  // Mouse moves bring the controls back only over the player (and the titlebar above it), so leaving
  // for the sidebar or a docked rail lets them go. Game mode keeps the window-wide reveal.
  // WebKit also sends a mousemove when the page changes under a cursor that has not moved: the
  // player appearing under the Deck's parked, hidden cursor brought its controls up over black.
  // Only a pointer that really moved shows them.
  let lastPointer = ''
  function onWindowMouseMove(e: MouseEvent) {
    const at = `${e.screenX},${e.screenY}`
    const moved = !!lastPointer && at !== lastPointer
    lastPointer = at
    if (!moved) return
    const target = e.target as Element | null
    if (gmMode || (target && (overlayRoot?.contains(target) || target.closest?.('[data-player-chrome]')))) poke()
    else untrack(() => { inputTick++ })
  }
  const drmActive = $derived(!!$nowPlayingStream.drm)
  // Linux plays protected streams in izumi's own mpv player: the mpv-side features (subtitle
  // policy, Game-mode menu stage) work as for any file. Elsewhere the webview's <video> plays them.
  const drmNative = $derived(drmActive && usesNativeDrm($nowPlayingStream.drm, $nativeDrmPlayback))
  const drmWebview = $derived(drmActive && !drmNative)
  let overlayRoot = $state<HTMLDivElement | undefined>(undefined)
  // The root's edges as fractions of a full-viewport probe (zoom-agnostic), handed to the app shell
  // as `playerStage` for the native insets. Size changes arrive through ResizeObserver; a re-docked
  // layout or a moved navigation bar re-runs the effect, and the frame after mount settles layout.
  let viewportProbe = $state<HTMLDivElement | undefined>(undefined)
  // The page-flow watch view's scroller (the dock, or the stage's column beside a side rail): the
  // stage moves as it scrolls, so each scroll event re-measures and the native video follows in
  // the same frame.
  let dockScroller = $state<HTMLDivElement | undefined>(undefined)
  let dockColumn = $state<HTMLDivElement | undefined>(undefined)
  $effect(() => {
    void docked
    void $shellNav
    void sidebarRail
    const flow = pageFlow
    const root = overlayRoot
    const probe = viewportProbe
    const scroller = !flow ? undefined : columnFlow ? dockColumn : dockScroller
    if (!windowedChrome || !root || !probe) { playerStage.set(null); return }
    const measure = () => playerStage.set(measureStage(root.getBoundingClientRect(), probe.getBoundingClientRect(), flow))
    measure()
    const frame = requestAnimationFrame(measure)
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    observer.observe(probe)
    window.addEventListener('resize', measure)
    scroller?.addEventListener('scroll', measure, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', measure)
      scroller?.removeEventListener('scroll', measure)
    }
  })
  $effect(() => () => playerStage.set(null))
  // A newly picked episode starts at the top of a page-flow view, the way opening its page would:
  // picked from far down (the rail beside a scrolled column, the grid under the video) it would
  // otherwise play out of sight. A server swap keeps the place.
  let pageEpisode = ''
  $effect(() => {
    const key = `${np.id ?? ''}|${np.episode ?? ''}`
    const scroller = !pageFlow ? undefined : columnFlow ? dockColumn : dockScroller
    if (key === pageEpisode) return
    pageEpisode = key
    scroller?.scrollTo({ top: 0 })
  })
  let lastDrmError = ''
  function cmd(name: string, args: string[] = []): Promise<void> {
    if (name === 'seek' && remoteCastOwnsPlayback) {
      const value = Number(args[0])
      if (!Number.isFinite(value)) return Promise.resolve()
      const target = args[1]?.startsWith('relative') ? transportPos + value : value
      return seekTo(target).then(() => undefined)
    }
    if (remoteCastOwnsPlayback && args[0] === 'pause' && (name === 'cycle' || name === 'set')) {
      const action = name === 'cycle'
        ? (transportPaused ? 'play' : 'pause')
        : args[1] === 'yes' ? 'pause' : 'play'
      return controlDesktopCast({ action }).then(() => undefined)
    }
    // Reflect pause intent immediately. Waiting exclusively for mpv's property-change event left
    // the snapshotted Game-mode icon one state behind on a quick A/touch toggle. The native event
    // remains authoritative and reconciles this optimistic value after the command lands.
    const previousPaused = paused
    let changedPause = false
    if (args[0] === 'pause' && !gmOwnPause) gmPausedForMenu = false
    if (args[0] === 'pause') {
      if (name === 'cycle') paused = !paused
      else if (name === 'set' && (args[1] === 'yes' || args[1] === 'no')) paused = args[1] === 'yes'
      changedPause = paused !== previousPaused
    }
    return playerCommand(name, args).catch((e) => {
      if (changedPause) paused = previousPaused
      console.warn('player_command', name, args, e)
    })
  }
  function togglePlayback() {
    // Resuming after a long pause used to make `paused` stop pinning the controls in the same tick,
    // so the outgoing bitmap still contained Play. Keep the freshly-updated Pause icon visible for
    // the normal idle interval before the controls fade away.
    poke()
    cmd('cycle', ['pause'])
  }
  // Hold-for-2×: the keyboard twin of the Android hold gesture. The speed is read from the player
  // (Controls keeps its own copy only while it is mounted) and put back on release. A speed chosen
  // by hand during the hold is replaced on release, as it is on Android.
  let heldSpeed = $state(false)
  let heldKey: string | null = null
  let speedBeforeHold = 1
  let doubledByHold = false
  let holdSet: Promise<void> = Promise.resolve()
  let holdModifier: 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | null = null
  const HOLD_MODIFIERS: Record<string, 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey'> = {
    shift: 'shiftKey', ctrl: 'ctrlKey', alt: 'altKey', meta: 'metaKey',
  }
  /** Two modifiers down make a chord such as ⌘⇧4, never a hold. */
  const modifiersDown = (e: KeyboardEvent | PointerEvent) => Object.values(HOLD_MODIFIERS).filter((flag) => e[flag]).length
  async function engageHoldSpeed(key: string) {
    // Casting hands the clock to the receiver; its speed is not ours to change.
    if (heldSpeed || remoteCastOwnsPlayback || !$playing) return
    heldSpeed = true
    heldKey = key
    holdModifier = HOLD_MODIFIERS[effectiveBinding('playerHoldSpeed', get(hotkeyBindings))] ?? null
    const current = Number.parseFloat(await playerGetProperty('speed').catch(() => ''))
    // Released while the read was out: nothing was doubled, so the release found nothing to undo.
    if (!heldSpeed) { holdModifier = null; return }
    speedBeforeHold = Number.isNaN(current) || current <= 0 ? 1 : current
    if (speedBeforeHold < 2) {
      doubledByHold = true
      holdSet = cmd('set', ['speed', '2'])
    }
  }
  function releaseHoldSpeed() {
    if (!heldSpeed) return
    heldSpeed = false
    heldKey = null
    holdModifier = null
    if (!doubledByHold) return
    doubledByHold = false
    // Undo it once the doubling has been sent, so a quick tap cannot leave 2× behind.
    void holdSet.then(() => cmd('set', ['speed', String(speedBeforeHold)]))
  }
  // The on-screen keyboard and a nav layer take the keyboard, keyup included, and a closed player
  // has no speed to hold.
  $effect(() => { if ($oskOpen || $navLayerOpen || !$playing) releaseHoldSpeed() })
  /** Frame stepping pauses the video and moves it one frame. The web-protected path (Shaka in the
   *  webview) has no frame-accurate step; protected playback in izumi's own core does. */
  function stepFrame(direction: -1 | 1) {
    if (drmWebview || remoteCastOwnsPlayback || !$playing) return
    void cmd(direction < 0 ? 'frame-back-step' : 'frame-step')
  }
  function onDrmUpdate(snapshot: DrmSnapshot) {
    pos = snapshot.pos
    dur = snapshot.dur
    paused = snapshot.paused
    buffering = snapshot.buffering
    eof = snapshot.ended
    buffer = snapshot.buffer
    coreIdle = !snapshot.firstFrame
    if (snapshot.firstFrame && !firstFrame) {
      firstFrame = true
      loadedUrl = $nowPlayingStream.url
      markAlive({ url: loadedUrl })
      reportDirectTorrentFirstFrame()
    }
    if (snapshot.error && snapshot.error !== lastDrmError) {
      lastDrmError = snapshot.error
      playerNotice.set(snapshot.error)
    }
    // Adaptive playback does not emit the native player-progress event. Start the
    // shared skip/chapter metadata pipeline as soon as this surface knows its duration.
    if (!metaLoaded && snapshot.dur > 0) void loadMeta()
    reportWatchPlayback(pos, dur, paused, buffering)
  }

  $effect(() => {
    if (!$playing || !overlayRoot) return
    // Native macOS fullscreen (and exiting it) steals first responder from WKWebView
    // at the end of the AppKit animation — a single focus() on toggle is too early.
    void $fullscreen
    const active = document.activeElement
    if (active instanceof HTMLElement && active.closest('[data-comments-panel]')) return
    const focus = () => overlayRoot?.focus({ preventScroll: true })
    focus()
    const ids = [50, 200, 450].map((ms) => setTimeout(focus, ms))
    return () => ids.forEach((id) => clearTimeout(id))
  })

  function setLoopPoint(point: 'a' | 'b') {
    const loop = get(playerAbLoop)
    if (point === 'a') {
      playerAbLoop.set({ a: pos, b: null })
      cmd('set', ['ab-loop-a', pos.toFixed(3)])
      cmd('set', ['ab-loop-b', 'no'])
    } else if (loop.a != null && pos > loop.a + 0.25) {
      playerAbLoop.set({ a: loop.a, b: pos })
      cmd('set', ['ab-loop-b', pos.toFixed(3)])
    }
  }
  function clearLoop() {
    playerAbLoop.set({ a: null, b: null })
    cmd('set', ['ab-loop-a', 'no']); cmd('set', ['ab-loop-b', 'no'])
  }
  async function takeScreenshot() {
    try {
      await playerScreenshot(true)
      playerNotice.set('Screenshot saved to Pictures/izumi')
    } catch {
      playerNotice.set('Screenshot failed')
    }
  }
  async function bookmarkScene() {
    if (!get(sceneBookmarksEnabled)) {
      playerNotice.set('Enable Scene bookmarks in Settings → Interface')
      return
    }
    if (get(incognito)) {
      playerNotice.set('Scene bookmarks are unavailable in incognito mode')
      return
    }
    const current = get(nowPlayingMedia)
    if (!current) {
      playerNotice.set('No episode is available to bookmark')
      return
    }
    if (current.media.release) {
      playerNotice.set('Scene bookmarks need a catalog title')
      return
    }
    const quote = await playerGetProperty('sub-text').catch(() => '')
    const result = addSceneBookmark({ media: current.media, episode: current.episode, position: pos, duration: dur, quote })
    playerNotice.set(result.created ? 'Scene bookmark saved' : 'This scene is already bookmarked')
  }
  async function capture(kind: 'gif' | 'clip') {
    if (kind === 'gif') {
      if (get(gifRecordingStart) == null) {
        gifRecordingStart.set(pos)
        playerNotice.set(`GIF recording started · press ${gmMode ? 'R4' : 'O'} to stop`)
        try {
          await playerGifStart($gifIncludeSubtitles, true)
        } catch {
          gifRecordingStart.set(null)
          playerNotice.set('GIF recording failed to start')
        }
        return
      }
      const startedAt = get(gifRecordingStart)
      gifRecordingStart.set(null)
      playerNotice.set('Saving GIF…')
      try {
        const background = await playerGifStop({ startSec: startedAt ?? Math.max(0, pos - 3), endSec: pos })
        playerNotice.set(background ? 'Saving GIF in background…' : 'GIF saved to Pictures/izumi')
      } catch (error) {
        playerNotice.set(
          String(error).includes('ffmpeg-unavailable')
            ? 'GIF recording needs ffmpeg installed'
            : String(error).includes('gif-no-frames')
              ? `GIF was too short — hold ${gmMode ? 'R4' : 'O'} a bit longer`
              : 'GIF recording failed',
        )
      }
    } else {
      try {
        await invoke('player_capture_segment', { kind, startSec: Math.max(0, pos - 30), endSec: pos })
        playerNotice.set('Recent clip saved to Pictures/izumi')
      } catch { playerNotice.set('Clip capture failed') }
    }
  }

  // Controls auto-unmount when hidden, so the timer belongs to the persistent overlay.
  $effect(() => {
    const deadline = $playerSleep.deadline
    if (!deadline) return
    const finish = () => {
      if (Date.now() < deadline) return
      cmd('set', ['pause', 'yes'])
      playerSleep.set({ deadline: null, atEpisodeEnd: false })
      playerNotice.set('Sleep timer finished')
    }
    const timer = setInterval(finish, 1000)
    finish()
    return () => clearInterval(timer)
  })

  // The selected subtitle track decides how a style is written: ASS styles are measured in the
  // script's own resolution and restyled per dialogue style, converted text uses mpv's sub-* options.
  let subtitleTrack = $state<SubtitleTrack>(TEXT_TRACK)
  let subtitleDefaults = $state<Record<string, string>>({ ...MPV_SUBTITLE_DEFAULTS })
  let subtitleTrackRead = 0
  async function readSubtitleTrack() {
    const read = ++subtitleTrackRead
    const [trackList, extradata] = await Promise.all([
      playerGetProperty('track-list').catch(() => '[]'),
      playerGetProperty('sub-ass-extradata').catch(() => ''),
    ])
    if (read === subtitleTrackRead) subtitleTrack = subtitleTrackFrom(trackList, extradata)
  }
  onMount(() => {
    void readSubtitleDefaults(playerGetProperty).then((defaults) => { subtitleDefaults = defaults })
    const off = [
      listen<string>('player-sub-track', () => { void readSubtitleTrack() }),
      listen<string>('player-file-loaded', () => { void readSubtitleTrack() }),
    ]
    return () => off.forEach((u) => u.then((f) => f()))
  })

  // Keep subtitle appearance live: settings changes apply to the current track immediately, and the
  // complete property set is re-sent to every new file. The session preset and the player's own
  // position/size adjustments take precedence over the settings until the player closes.
  const effectiveSubtitle = $derived(effectiveSubtitleStyle($sessionSubtitleStyle, {
    enabled: $subtitleStyleEnabled,
    scope: $subtitleOverrideScope,
    font: $subtitleFont,
    bold: $subtitleBold,
    fontSize: $subtitleFontSize,
    textColor: $subtitleTextColor,
    borderColor: $subtitleBorderColor,
    borderSize: $subtitleBorderSize,
    shadow: $subtitleShadow,
    position: $subtitlePosition,
    assSnapshot: $subtitleAssSnapshot ?? undefined,
  }))
  const appliedSubtitleProps = new Map<string, string>()
  let appliedSubtitleLoad = -1
  $effect(() => {
    if (!$playing) return
    if ($playerLoadId !== appliedSubtitleLoad) {
      appliedSubtitleLoad = $playerLoadId
      appliedSubtitleProps.clear()
    }
    const props = subtitleStyleProps(effectiveSubtitle, subtitleTrack, $sessionSubtitleAdjustments, subtitleDefaults)
    // Only send what changed: re-setting an unchanged override list makes mpv rebuild the subtitle
    // renderer, and the position editor updates `sub-pos` on every drag frame.
    for (const [property, value] of props) {
      if (appliedSubtitleProps.get(property) === value) continue
      appliedSubtitleProps.set(property, value)
      void cmd('set', [property, value])
    }
  })
  // Exact absolute seek so auto-skip/skip land past the segment (a keyframe seek could
  // snap back into it and re-skip forever).
  const seekTo = (t: number): Promise<boolean> => {
    const previous = pos
    const next = Math.max(0, Number.isFinite(transportDur) && transportDur > 0 ? Math.min(transportDur, t) : t)
    if (!remoteCastOwnsPlayback) pos = next
    const request = (remoteCastOwnsPlayback
      ? seekActiveDesktopCast(next, np.id, np.episode).then((handled) => {
          if (!handled) throw new Error('Cast session changed before the seek was sent')
        })
      : playerCommand('seek', [next.toFixed(3), 'absolute+exact']))
      .then(() => true)
      .catch((error) => {
        if (!remoteCastOwnsPlayback && pos === next) pos = previous
        console.warn(remoteCastOwnsPlayback ? 'desktop_cast_control' : 'player_command', 'seek', [next.toFixed(3), 'absolute+exact'], error)
        return false
      })
    // One snapshot per tap-seek so the HTML bar moves. Hold-skim uses the native ASS bar
    // (a snapshot per pad step was the crawl).
    if (gmBitmapMode && !get(scrub).active) bumpPlayerOverlay()
    return request
  }

  // A hidden-controls D-pad seek stays quiet through mpv's brief seeking/buffering edges. Without
  // this latch those native events satisfy `loading` and momentarily reveal the complete chrome
  // even though the input path itself no longer calls poke(). Existing visible/paused controls are
  // left alone; only a seek that began while hidden gets this suppression window.
  const quietDpadSeekTo = (t: number): Promise<boolean> => {
    if (!controlsVisible) {
      quietPadSeek = true
      clearTimeout(quietPadSeekT)
      quietPadSeekT = setTimeout(() => (quietPadSeek = false), 900)
    }
    // Keep the native bar on the newest requested target while mpv flushes the old exact seek.
    // Its time-pos event can briefly describe the previous request; accepting that as the visual
    // position is what made rapid D-pad presses look as though only the first one registered.
    dpadVisualPos = t
    clearTimeout(dpadVisualT)
    dpadVisualT = setTimeout(() => (dpadVisualPos = null), 1200)
    return seekTo(t)
  }

  // The shared scrub store commits through the same absolute seek as touch/skip.
  initScrub((t, source) => source === 'dpad' ? quietDpadSeekTo(t) : seekTo(t))

  // Controller seek edges arrive from Rust under Gamescope and from the browser Gamepad API on
  // ordinary clients; both feed the same tested scrubber path.
  $effect(() => {
    if (!controllerInputMode || !$playing) return
    const stop = startGamepadEventSeek({
      getPos: () => transportPos,
      getDur: () => transportDur,
      seek: (t, source) => source === 'dpad' ? quietDpadSeekTo(t) : seekTo(t),
      beginScrub: (t, source) => {
        beginScrub(t, source === 'dpad' ? 'dpad' : 'pad')
        scheduleGmDynamicOverlay()
      },
      moveScrub: (t) => { moveScrub(t, true); scheduleGmDynamicOverlay() },
      endScrub: () => { endScrub(); scheduleGmDynamicOverlay() },
      onActivity: () => poke(),
      // Change source (visible) and the on-screen keyboard own the d-pad and triggers while up, so
      // L2/R2 and d-pad Left/Right must not seek the video behind them.
      blocked: () => subtitleEditorOpen || get(commentsOpen) || get(trackMenuOpen) || get(playerMenuOpen) || sourcePickerVisible || get(oskOpen) || !!topNavLayer(),
    }, gmMode)
    return stop
  })

  // The rating card a theme can ask for (`player.rating: "intro"`): the episode's age rating at the top
  // right from when mpv has the file (its first frame may still be loading), held 3.6 s, as TV apps
  // show theirs. Game mode draws it natively (gm_osd.rs rating card); elsewhere the page does.
  const RATING_CARD_MS = 4_300
  const ratingIntro = $derived($themePresentation?.player?.rating === 'intro')
  // API 8 `loading.episode`: the theme's screen over the black cover until the first frame (the opening
  // screen hands over to it). Not over Game mode's frozen frame, where a source switch keeps the picture.
  const episodeScreen = $derived($themePresentation?.loading?.episode)
  // While it is drawn it is the black cover, so the loading layer over it stops painting its own.
  const episodeCover = $derived(!!episodeScreen && !!$nowPlayingMedia && !(gmBitmapMode && $gmFrozenFrame != null))
  const ratingLabel = $derived(ratingIntro ? ($nowPlayingStream.rating?.label ?? $nowPlayingMedia?.media?.sourceFacts?.rating ?? '') : '')
  const ratingDetail = $derived(ratingIntro ? ($nowPlayingStream.rating?.descriptors ?? []).join(' · ') : '')
  let ratingShownAt = $state(0)
  let ratingOn = $state(false)
  let ratingFor = ''
  function showRatingCard() {
    if (!ratingLabel || ratingFor === loadedKey) return
    ratingFor = loadedKey
    ratingShownAt = Date.now()
    scheduleGmDynamicOverlay()
  }
  onMount(() => {
    const off = listen<string>('player-file-loaded', showRatingCard)
    return () => { void off.then((unlisten) => unlisten()) }
  })
  // The webview's protected player loads no mpv file, and the player opening for the first time can
  // still be registering the listener above when mpv's event comes: the first frame of each load
  // brings the card too (once per load).
  $effect(() => { if (firstFrame && ratingLabel) untrack(showRatingCard) })
  $effect(() => {
    if (!ratingShownAt) return
    const frame = requestAnimationFrame(() => (ratingOn = true))
    const hide = setTimeout(() => (ratingOn = false), 3_600)
    // One more state once the card is over, so the native layer can let it go.
    const done = setTimeout(() => scheduleGmDynamicOverlay(), RATING_CARD_MS + 50)
    return () => { cancelAnimationFrame(frame); clearTimeout(hide); clearTimeout(done); ratingOn = false }
  })

  let closing = false
  async function close() {
    if (closing) return
    closing = true
    // Answer the press at once. Putting the page back under the video takes a moment on the Deck,
    // and a picture still playing meanwhile (with the controls up) read as B being ignored.
    exiting = true
    void invoke('player_command', { name: 'set', args: ['pause', 'yes'] }).catch(() => {})
    await exitFullscreen()
    await exitPictureInPicture()
    playerSleep.set({ deadline: null, atEpisodeEnd: false })
    playerAbLoop.set({ a: null, b: null })
    if (get(gifRecordingStart) != null) await playerGifAbort().catch(() => {})
    gifRecordingStart.set(null)
    playerStatsOpen.set(false)
    // Prepare the enlarged browse page while the final video frame still covers the WebView.
    // The old deck-zoom-hold hid <body>, producing a black flash on every player exit.
    if (gmMode) {
      await invoke('set_webview_zoom', { level: deckWebviewZoom(get(uiScale), false) }).catch(() => {})
    }
    playing.set(false)
    spriteKey.set(null)
    bingeSource.set(null)
    // Let Svelte mount/paint the browse surface before destroying mpv's opaque Game-mode child.
    // Until then the existing video frame is a clean transition cover rather than a black gap.
    if (gmMode) {
      await tick()
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    }
    invoke('close_player').catch(() => {})
    invoke('desktop_presence_clear').catch(() => {})
  }

  // Desktop presence throttle. Plain `let`, NOT $state: the effect below both reads and writes it,
  // and a rune here would re-trigger the very effect that just scheduled the push (the known
  // self-write teardown hazard).
  let presenceThrottle: PresenceThrottleState | null = null
  const pushPresence = (payload: PresencePayload) =>
    void invoke('desktop_presence_update', { update: payload }).catch(() => {})

  // Publish playback to MPRIS/SMTC + Discord. EVERY field is read synchronously here so Svelte
  // tracks all of them — reading them inside the timeout instead meant the OS panel got exactly
  // one snapshot per episode (position frozen, settings toggles ignored mid-episode, Discord still
  // advertising an episode that was paused). Position moves ~4x/s, so only the playhead is rate
  // limited; a pause, a new episode or a settings change goes out at once.
  $effect(() => {
    const media = $nowPlayingMedia?.media
    // Parking on the last frame with auto-play off used to leave a stale "now playing" on the bus
    // for as long as the player stayed open — nothing else on this path retracts it.
    if (eof || !presenceAllowed(gmMode)) {
      if (presenceThrottle !== null || eof) {
        presenceThrottle = null
        void invoke('desktop_presence_clear').catch(() => {})
      }
      return
    }
    const payload: PresencePayload = {
      title: np.title,
      series: np.animeTitle,
      episode: np.episode,
      duration: transportDur,
      position: transportPos,
      paused: transportPaused,
      coverUrl: media?.coverImage?.extraLarge ?? media?.coverImage?.medium ?? null,
      systemControls: $systemMediaControls,
      discord: $discordRichPresence,
      // `nowPlayingMedia` is set at the TOP of playStream() but `nowPlaying` only after the source
      // has resolved (seconds later, on the debrid path), so while a watch-together host switches
      // titles this effect can see the OUTGOING title next to the INCOMING isAdult flag. Treat a
      // mismatched pair as private: the panel shows the placeholder for the second it takes the
      // two stores to agree instead of publishing the previous (possibly adult) episode name.
      // A search box release is named by its raw file name, which is not for a public status.
      private: !!media?.isAdult || !!media?.release || $incognito || (media != null && np.id != null && media.id !== np.id),
      seekSeconds: $seekDuration,
    }
    const decision = presenceDecision(presenceThrottle, payload, Date.now())
    presenceThrottle = decision.state
    if (decision.send) { pushPresence(payload); return }
    // Progress ticks normally re-run this effect before the timer fires; it only matters when they
    // stop, so the final position still lands.
    const timer = setTimeout(() => {
      presenceThrottle = { signature: decision.state.signature, sentAt: Date.now() }
      pushPresence(payload)
    }, decision.waitMs)
    return () => clearTimeout(timer)
  })

  async function loadMeta() {
    metaLoaded = true
    // Every await below can outlive the episode/source it was started for. Snapshot the key and
    // drop the result if the reset effect has moved on, otherwise a slow AniSkip response lands on
    // the next episode and auto-skip jumps mid-scene to a timestamp from the previous file.
    const key = loadedKey
    const malId = np.malId
    const episode = np.episode
    const length = dur
    // Do not wait on mpv chapters before painting AniSkip — on Deck a slow/empty chapter
    // probe for a still-buffering torrent left the skip button missing even when AniSkip
    // already had the opening.
    const media = $nowPlayingMedia?.media
    // The stream's own markers need no lookup, so they show while AniSkip and IntroDB are asked.
    const own = $nowPlayingStream.skip ?? []
    if (own.length) segments = own
    const segs = await getMediaSkipSegments(media, episode, length, own)
    if (key !== loadedKey) return
    segments = mergeSkipSegments(segs, [])
    void invoke<string>('player_chapters')
      .then((raw) => JSON.parse(raw) as { time: number; title: string }[])
      .catch(() => [] as { time: number; title: string }[])
      .then((ch) => {
        if (key !== loadedKey) return
        chapters = sortChapters(ch)
        chapterStore.set(chapters)
        segments = mergeSkipSegments(segs, segmentsFromChapters(ch, length))
      })
    let skipResolved = segs.length > 0
    if (!skipResolved && malId && episode) {
      for (const delay of SKIP_RETRY_MS.slice(1)) {
        window.setTimeout(() => {
          if (key !== loadedKey || skipResolved) return
          void getMediaSkipSegments(media, episode, length).then((retry) => {
            if (key !== loadedKey || skipResolved || !retry.length) return
            skipResolved = true
            segments = mergeSkipSegments(retry, segmentsFromChapters(chapters, length))
          })
        }, delay)
      }
    }
  }

  // Reset per-episode state whenever the now-playing target changes (new episode
  // via auto-advance), so nothing leaks and the next duration reloads AniSkip.
  // `$spriteKey` is part of the key because "Change source" re-plays the SAME title+episode from a
  // different release: without it the reset is skipped and the new file inherits the old release's
  // chapters, AniSkip windows and `dur` — so auto-skip seeks to a timestamp that belongs to a file
  // that is no longer loaded. Seekbar already keys its thumbnails on the same store.
  $effect(() => {
    const key = `${$playerLoadId}|${np.title}|${np.episode}|${$spriteKey ?? ''}`
    if (key === loadedKey) return
    loadedKey = key
    ratingShownAt = 0
    pos = 0; dur = 0; buffer = 0; paused = false; segments = []; chapters = []; metaLoaded = false
    dpadVisualPos = null; clearTimeout(dpadVisualT)
    chapterStore.set([])
    coreIdle = true; seeking = false; eof = false; firstFrame = false; loadedUrl = ''
    recoveryWatch = resetRecoveryWatch(Date.now())
    directTorrentDeliveredBytes = 0
    directTorrentDelivery = resetTorrentDelivery()
    autoSkipped = new Set()
    autoSkipPending = new Set()
    autoSkipFailed = new Set()
    playerAbLoop.set({ a: null, b: null })
    if (get(gifRecordingStart) != null) void playerGifAbort().catch(() => {})
    gifRecordingStart.set(null)
    subtitleSyncKey = ''
    resetSubtitleSync()
  })

  // mpv chooses the preferred subtitle during load, before the controls menu has ever opened.
  // Once duration is known, inspect that selected track and run the optional one-shot alignment.
  $effect(() => {
    const key = loadedKey
    if (!$subtitleAutoSync || dur < 60 || !key || subtitleSyncKey === key) return
    subtitleSyncKey = key
    void playerTracks()
      .then((raw) => autoSyncSelectedSubtitle(JSON.parse(raw) as SyncableTrack[], dur))
      .catch(() => {})
  })

  // Auto-clear the transient overlay toast.
  $effect(() => {
    if (!$playerNotice) return
    const t = setTimeout(() => playerNotice.set(''), 3500)
    return () => clearTimeout(t)
  })

  // Apply the saved video fit once the first frame is up (and re-apply per episode): Best fit
  // letterboxes, Fill crops (panscan 1), Stretch drops the aspect ratio (keepaspect no).
  $effect(() => {
    if (!firstFrame) return
    const [keepaspect, panscan] = VIDEO_FIT_MPV[$videoFit] ?? VIDEO_FIT_MPV.best
    cmd('set', ['keepaspect', keepaspect])
    cmd('set', ['panscan', panscan])
  })

  // Re-select once the file is actually loaded. A per-series semantic preference (language,
  // title, codec) wins; global language policy remains the fallback for unseen shows. A subtitle
  // that arrives later runs the choice again, but may only switch subtitles on: never away from a
  // track already showing, which may be the viewer's own pick.
  let subtitlePolicyKey = ''
  let subtitlePolicyRevision = 0
  $effect(() => {
    const key = loadedKey
    const revision = $lateSubtitleRevision
    if (drmWebview || !firstFrame || !key || (subtitlePolicyKey === key && subtitlePolicyRevision === revision)) return
    const late = subtitlePolicyKey === key
    subtitlePolicyKey = key
    subtitlePolicyRevision = revision
    void playerTracks()
      .then((raw) => {
        if (key !== loadedKey) return
        const tracks = JSON.parse(raw) as Track[]
        if (late && tracks.some((track) => (track.type === 'sub' || track.type === 'caption') && track.selected)) return
        if (!late) {
          const audioPref = rememberedSeriesTrack(np.id, 'audio')
          const rememberedAudio = matchRememberedTrack(tracks.filter((track) => track.type === 'audio'), audioPref)
          if (rememberedAudio) cmd('set', ['aid', String(rememberedAudio.id)])
        }

        const subPref = rememberedSeriesTrack(np.id, 'subtitle')
        const rememberedSub = matchRememberedTrack(
          tracks.filter((track) => track.type === 'sub' || track.type === 'caption'),
          subPref,
        )
        if (rememberedSub === null) { cmd('set', ['sid', 'no']); return }
        if (rememberedSub) { cmd('set', [rememberedSub.type === 'caption' ? 'ccid' : 'sid', String(rememberedSub.id)]); return }
        const languages = languagesForMedia(get(nowPlayingMedia)?.media)
        const id = pickSubtitleTrackId(tracks, selectedAudioLang(tracks) ?? languages.audio[0], languages.subtitle)
        if (id !== undefined) cmd('set', ['sid', String(id)])
      })
      .catch(() => {})
  })

  // Cursor hide over the video: the WebView2 overlay reports JS mousemove (so our idle
  // logic works) but passes the OS cursor (WM_SETCURSOR) through to mpv over the
  // transparent video — so CSS `cursor:none` doesn't reach it. Drive mpv's OWN cursor
  // from the idle state instead: shown while the controls are up, hidden when idle.
  $effect(() => {
    // Game mode is a touchscreen — never show a cursor over the video (mpv owns the cursor
    // there, so CSS can't reach it); keep it fully hidden. Desktop toggles it with the controls.
    cmd('set', ['cursor-autohide', gmMode ? 'always' : controlsVisible ? 'no' : 'always'])
  })

  // Gamescope/XWayland: normal controls, loading and moving scrub feedback are native ASS;
  // complex HTML panels are snapshotted into mpv. Native Wayland leaves all HTML live.
  const directP2pOverlay = $derived(isDirectP2PStream($nowPlayingStream))
  const gmDynamicActive = $derived(gmBitmapMode && $playing && shouldUseGameModeDynamicOverlay({
    loading,
    scrubbing: $scrubActive,
    commentsOpen: $commentsOpen,
    directP2P: directP2pOverlay,
  }))
  const p2pReady = $derived($directTorrentStats != null || currentDirectTorrentPlaybackId() != null)
  const p2pVisible = $derived(shouldShowP2PStatus($p2pStatusVisibility, directP2pOverlay, loading, firstFrame) && p2pReady)
  const noticeVisible = $derived(!!$playerNotice)
  // The 2× pill takes the toast's slot under the P2P row, and sits below the toast when both are up.
  const holdPillTop = $derived(
    noticeVisible && p2pVisible ? (gmMode ? 'top-[8.5rem]' : 'top-24')
      : noticeVisible ? 'top-16'
        : p2pVisible ? (gmMode ? 'top-[4.5rem]' : 'top-14')
          : (gmMode ? 'top-8' : 'top-6'),
  )
  const sourcePickerVisible = $derived(!!$streamPicker && !$streamPicker.hidden)
  const sourceConnectingVisible = $derived(!!$connecting)
  const overlayFull = $derived($trackMenuOpen || $playerMenuOpen || subtitleEditorOpen || $commentsOpen || $playerStatsOpen || p2pVisible || noticeVisible || sourcePickerVisible || sourceConnectingVisible || $navLayerOpen || $oskOpen)
  // A menu, the source picker, the switching card or a prompt is up: the video pauses and those
  // surfaces render live over its frozen frame (gm-freeze.ts). Comments still unmap the video.
  const gmMenuStage = $derived(gmBitmapMode && $playing && !drmWebview && !$commentsOpen && gameModeLiveMenuOpen({
    playerMenuOpen: $playerMenuOpen,
    trackMenuOpen: $trackMenuOpen,
    sourcePickerOpen: sourcePickerVisible,
    connecting: sourceConnectingVisible,
    cachingOpen: !!$debridCaching,
    ratingOpen: !!$seriesRatingPrompt,
  }))
  let gmFrameImg = $state<HTMLImageElement | null>(null)
  let gmSpinnerTurn = $state(0)
  // Bumped by every open, close and teardown: an older freeze or thaw stops at its next await.
  let gmStageToken = 0
  // The menu paused this stream, so closing it resumes; any other pause (the user, the subtitle
  // editor, the sleep timer, a watch party) clears it in cmd().
  let gmPausedForMenu = $state(false)
  let gmPausedStream = ''
  let gmOwnPause = false
  // The stream whose paused frame the stage holds.
  let gmFrameStream = ''
  let gmFirstFrameWaiters: (() => void)[] = []
  const GM_FIRST_FRAME_WAIT_MS = 4000
  const GM_OSD_CLEAR_MS = 60
  const GM_UNMAP_SETTLE_MS = 40

  $effect(() => {
    // Through the outro too: the menus' own backdrops stay clear until the video is back.
    const frozen = gmMenuStage || gmVideoHidden
    document.documentElement.classList.toggle('gm-frozen', frozen)
    return () => document.documentElement.classList.remove('gm-frozen')
  })
  $effect(() => {
    if (!gmMenuStage) return
    const token = ++gmStageToken
    untrack(() => void gmFreeze(token))
    return () => {
      const thaw = ++gmStageToken
      untrack(() => void gmThaw(thaw))
    }
  })
  // A source picked from a menu loads (and plays) on its own; never resume the old one over it.
  $effect(() => {
    const url = $nowPlayingStream.url
    if (gmPausedForMenu && url !== gmPausedStream) gmPausedForMenu = false
  })
  $effect(() => {
    if (firstFrame || !$playing) for (const resolve of gmFirstFrameWaiters.splice(0)) resolve()
  })
  // A menu opened before the video's first frame (a slow source): when it arrives behind the
  // stage, pause it there and show it rather than let it play unseen.
  $effect(() => {
    if (!firstFrame || !gmMenuStage) return
    untrack(() => {
      if (get(gmStage) === 'frozen' && !get(gmFrozenFrame)) void gmCatchFirstFrame(gmStageToken)
    })
  })
  // Stepped, not a CSS spin: a running animation composites the whole Deck screen every frame.
  $effect(() => {
    if (!gmBitmapMode || $gmFrozenFrame == null || gmMenuStage || firstFrame) return
    const id = setInterval(() => { gmSpinnerTurn = (gmSpinnerTurn + 45) % 360 }, 110)
    return () => clearInterval(id)
  })
  onDestroy(() => {
    gmStageToken++
    gmClearStage()
  })

  function gmSetFrame(url: string | null, stream = '') {
    const previous = get(gmFrozenFrame)
    gmFrozenFrame.set(url)
    gmFrameStream = url ? stream : ''
    if (previous && previous !== url) URL.revokeObjectURL(previous)
  }

  function gmClearStage() {
    gmStage.set('live')
    gmVideoHidden = false
    gmSetFrame(null)
  }

  /** Pause for a menu unless something else owns the play state (a watch party pauses everyone). */
  async function gmPauseForMenu(): Promise<void> {
    if (!firstFrame || paused || get(watchParty)) return
    gmPausedForMenu = true
    gmPausedStream = $nowPlayingStream.url
    gmOwnPause = true
    const pausing = cmd('set', ['pause', 'yes'])
    gmOwnPause = false
    await pausing
  }

  /** Pause, paint the exact paused frame full-size under the menus, then unmap the video. */
  async function gmFreeze(token: number) {
    const stage = get(gmStage)
    // Reopened before the last thaw finished: its frame of this stream is still painted.
    if ((stage === 'thawing' || stage === 'frozen') && get(gmFrozenFrame) && gmFrameStream === $nowPlayingStream.url) {
      gmStage.set('frozen')
      gmVideoHidden = true
      return
    }
    gmStage.set('freezing')
    await gmPauseForMenu()
    // The capture is the window as shown, OSD included: let mpv redraw without the controls.
    await new Promise((resolve) => setTimeout(resolve, GM_OSD_CLEAR_MS))
    if (token !== gmStageToken) return
    const stream = $nowPlayingStream.url
    const url = firstFrame ? await captureFrozenFrame() : ''
    if (token !== gmStageToken) { if (url) URL.revokeObjectURL(url); return }
    gmSetFrame(url, stream)
    await tick()
    await framePainted(gmFrameImg)
    if (token !== gmStageToken) return
    gmVideoHidden = true
    // Reveal the menus once the video window is really gone. Started with the unmap request, the
    // first frames of the dim ran behind the video and it appeared already part-way dark.
    await framePainted()
    await new Promise((resolve) => setTimeout(resolve, GM_UNMAP_SETTLE_MS))
    if (token !== gmStageToken) return
    gmStage.set('frozen')
  }

  /** The first frame arrived behind a frozen stage that had none to show. */
  async function gmCatchFirstFrame(token: number) {
    await gmPauseForMenu()
    if (token !== gmStageToken) return
    const stream = $nowPlayingStream.url
    const url = await captureFrozenFrame()
    if (token !== gmStageToken || get(gmStage) !== 'frozen') { if (url) URL.revokeObjectURL(url); return }
    if (url) gmSetFrame(url, stream)
  }

  /** The menus closed: let them slide out, map the video back over the identical frame, resume. */
  async function gmThaw(token: number) {
    if (!$playing) { gmPausedForMenu = false; gmClearStage(); return }
    const wasHidden = gmVideoHidden
    gmStage.set('thawing')
    if (wasHidden) await new Promise((resolve) => setTimeout(resolve, GM_THAW_DELAY_MS))
    if (token !== gmStageToken) return
    // A source picked from the menu shows its own first frame before the video comes back; a slow
    // one brings the video window back after a few seconds, with mpv's own loading spinner.
    if (!firstFrame) {
      await new Promise<void>((resolve) => {
        gmFirstFrameWaiters.push(resolve)
        setTimeout(resolve, GM_FIRST_FRAME_WAIT_MS)
      })
      if (token !== gmStageToken) return
    }
    if (!$playing) { gmPausedForMenu = false; gmClearStage(); return }
    gmVideoHidden = false
    if (wasHidden) {
      await framePainted()
      await new Promise((resolve) => setTimeout(resolve, 60))
      if (token !== gmStageToken) return
    }
    if (gmPausedForMenu) {
      gmPausedForMenu = false
      if ($nowPlayingStream.url === gmPausedStream) {
        gmOwnPause = true
        void cmd('set', ['pause', 'no'])
        gmOwnPause = false
      }
    }
    // The video covers the frame by now. Drop it at once: a control-strip snapshot taken while it
    // was still in the page would paint the paused picture over the moving video.
    gmStage.set('live')
    gmSetFrame(null)
  }
  // Ordinary controls are drawn by the 60Hz native OSD. Complex/persistent HTML surfaces still
  // take the bitmap path; that bitmap sits above ASS and includes the controls underneath it.
  // Under the menu stage the video is paused behind live menus, so the OSD stays off.
  const gmNativeControls = $derived(gmBitmapMode && firstFrame && controlsVisible && !gmMenuStage && !gmVideoHidden && (!overlayFull || $playerSideSheetOpen))
  const gmDynamicOwnsChrome = $derived(gmNativeControls)
  const overlayActive = $derived(gameModeBitmapOverlayActive({
    gameMode: gmBitmapMode,
    playing: $playing,
    dynamicOverlay: gmDynamicOwnsChrome,
    controlsVisible,
    trackMenuOpen: $trackMenuOpen,
    playerMenuOpen: $playerMenuOpen,
    commentsOpen: $commentsOpen,
    statsOpen: $playerStatsOpen,
    p2pVisible,
    noticeVisible,
    skipVisible: showSkip,
    sourcePickerOpen: sourcePickerVisible,
    connectingOpen: sourceConnectingVisible,
    subtitleEditorOpen,
    navLayerOpen: $navLayerOpen,
    oskOpen: $oskOpen,
  }))
  $effect(() => {
    if (!gmBitmapMode) return
    if (!$playing) {
      invoke('player_gm_dock', { bottom: 0, right: 0, top: 0, hide: false }).catch(() => {})
      invoke('player_gm_overlay', { visible: false, fast: false, animate: $playerProgressAnimations, crop: null }).catch(() => {})
      return
    }
    const dock = gameModeDock({ commentsOpen: $commentsOpen, frozen: gmVideoHidden })
    invoke('player_gm_dock', dock).catch(() => {})
    // Between pausing and painting the frozen frame the menus are still behind the video: no
    // snapshot for them, and the OSD is already off. Nor while the frame is still in the page: a
    // snapshot would carry the paused picture over the moving video.
    if (gmMenuStage || $gmFrozenFrame != null) {
      invoke('player_gm_overlay', { visible: false, fast: false, animate: false, crop: null }).catch(() => {})
      return
    }
    if (gameModeDockIsLive(dock)) {
      invoke('player_gm_overlay', { visible: false, fast: false, animate: $playerProgressAnimations, crop: null }).catch(() => {})
      return
    }
    void $playerOverlayRev
    void paused
    const viewportWidth = window.innerWidth || 0
    const viewportHeight = window.innerHeight || 0
    const sheetElement = $playerSideSheetOpen
      ? document.querySelector<HTMLElement>('[data-gm-side-sheet]')
      : null
    const sheetRect = sheetElement?.getBoundingClientRect() ?? null
    const sheetMotion = !!sheetRect && $playerSideSheetOpen
    const nativeSheet = sheetMotion
    const crop = sheetMotion
      ? gameModeSideSheetCrop(viewportWidth, viewportHeight, sheetRect)
      : gameModeSnapshotCrop(viewportWidth, viewportHeight, overlayFull)
    if (!overlayActive) {
      invoke('player_gm_overlay', { visible: false, fast: false, animate: $playerProgressAnimations, crop: null }).catch(() => {})
      return
    }
    // Snapshot now (so tap/pause is not stuck behind a cancellable timer) and once more
    // after paint so Controls/toasts are in the tree.
    invoke('player_gm_overlay', { visible: true, fast: false, animate: $playerProgressAnimations, crop, sheet: nativeSheet, exactCrop: false }).catch(() => {})
    return scheduleGameModeOverlay(() => {
      const paintedSheet = $playerSideSheetOpen
        ? document.querySelector<HTMLElement>('[data-gm-side-sheet]')?.getBoundingClientRect() ?? null
        : null
      const paintedSheetMotion = !!paintedSheet && $playerSideSheetOpen
      const paintedCrop = paintedSheetMotion
        ? gameModeSideSheetCrop(window.innerWidth || 0, window.innerHeight || 0, paintedSheet)
        : crop
      const paintedNativeSheet = paintedSheetMotion
      invoke('player_gm_overlay', { visible: true, fast: false, animate: $playerProgressAnimations, crop: paintedCrop, sheet: paintedNativeSheet, exactCrop: false }).catch(() => {})
    })
  })

  $effect(() => {
    if (!gmBitmapMode || !p2pVisible) return
    void $directTorrentStats
    bumpPlayerOverlay()
  })

  let gmDynInFlight = false
  let gmDynDirty = false
  let gmDynDisposed = false
  let gmDynLastVisible = false
  let gmFocusRev = $state(0)
  // Last known seek bar geometry (CSS px), so the native scrub bar keeps its place if the
  // element is momentarily unmeasurable.
  let lastBar = { x: 0, y: 0, w: 0 }
  let lastBarLayoutKey = ''
  let lastChromeLayoutKey = ''
  let lastChrome = {
    title: '', titleX: 0, titleY: 0, titleSize: 0, titleWeight: 0,
    episodeText: '', episodeX: 0, episodeY: 0, episodeSize: 0, episodeWeight: 0,
    controlItems: [] as { x: number; y: number; w: number; h: number; label: string; focused: boolean; primary: boolean }[],
  }
  let gmScrubBasePos = $state(0)
  let gmScrubBaseBuffer = $state(0)
  let gmScrubWasActive = false
  // The native OSD draws in the theme's colours. Read once the player opens, then whenever theme.ts
  // rewrites <html>'s palette or theme mark, so a theme switch reaches an open player too.
  let gmTheme = $state.raw<GmOsdTheme>({ themeAccent: '', themeFocus: '', themeSpinnerSize: 0, themeSpinnerStroke: 0 })
  $effect(() => {
    if (!gmBitmapMode) return
    const read = () => {
      const next = readGmOsdTheme()
      if ((Object.keys(next) as (keyof GmOsdTheme)[]).some((key) => next[key] !== gmTheme[key])) gmTheme = next
    }
    untrack(read)
    const observer = new MutationObserver(read)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-surface'] })
    return () => observer.disconnect()
  })

  $effect(() => {
    const active = gmBitmapMode && $scrub.active
    if (active && !gmScrubWasActive) {
      gmScrubBasePos = pos
      gmScrubBaseBuffer = buffer
    }
    // The settled bitmap normally contains the HTML progress line, and mpv bitmaps are above ASS.
    // Re-snapshot at gesture edges after Seekbar hides/shows that line so the native moving bar is
    // actually visible on top instead of appearing to skim underneath it.
    if (gmBitmapMode && active !== gmScrubWasActive) bumpPlayerOverlay()
    gmScrubWasActive = active
  })

  // Game mode: PAUSE decode for the duration of an active skim, then resume on release. Unlike the
  // Electron reference (Chromium composites its DOM scrub bar on a separate thread, so it's smooth
  // even while playing), our bar is a native mpv OSD driven over IPC — while the video plays, the
  // Deck iGPU runs the libplacebo filter chain every frame AND mpv floods the WebKit main thread
  // with time-pos events, both of which starve the 60fps OSD redraw (which is why skimming is smooth
  // only when the video is already paused). Pausing frees the GPU + the event loop so the bar tracks
  // the finger smoothly. We only auto-resume if WE paused it (a user-initiated pause is preserved);
  // the exact seek still commits on release via endScrub. The frozen frame is fine — you're skimming.
  let scrubAutoPaused = false
  $effect(() => {
    if (!gmBitmapMode) return
    if ($scrub.active) {
      if (!paused && !scrubAutoPaused) { scrubAutoPaused = true; cmd('set', ['pause', 'yes']) }
    } else if (scrubAutoPaused) {
      scrubAutoPaused = false
      cmd('set', ['pause', 'no'])
    }
  })

  const gmScrubFreezesProgress = $derived(gmMode && $scrub.active)
  const gmDynamicPos = $derived(gmScrubFreezesProgress ? gmScrubBasePos : (dpadVisualPos ?? transportPos))
  const gmDynamicBuffer = $derived(gmScrubFreezesProgress ? gmScrubBaseBuffer : buffer)
  const controlsPos = $derived(gmScrubFreezesProgress ? $scrub.time : (dpadVisualPos ?? transportPos))
  const controlsBuffer = $derived(gmScrubFreezesProgress ? gmScrubBaseBuffer : buffer)

  const hiddenGmDynamicState = () => ({
    visible: false,
    loading: false,
    firstFrame: false,
    controls: false,
    paused: false,
    scrubbing: false,
    pos: 0,
    dur: 0,
    buffer: 0,
    scrubTime: 0,
    width: 1,
    height: 1,
    barX: 0,
    barY: 0,
    barW: 0,
    barH: 0,
    skipText: '',
    noticeText: '',
    animateControls: $playerProgressAnimations,
    title: '',
    titleX: 0,
    titleY: 0,
    titleSize: 0,
    titleWeight: 0,
    episodeText: '',
    episodeX: 0,
    episodeY: 0,
    episodeSize: 0,
    episodeWeight: 0,
    controlItems: [],
    timelineSegments: [],
    chapterMarks: [],
    // The controls' native fade-out finishes after this, still in the theme's colours.
    ...gmTheme,
  })

  function measureSeekBar() {
    const rect = document.querySelector('[aria-label="Seek"]')?.getBoundingClientRect()
    if (rect && rect.width > 0) lastBar = { x: rect.left, y: rect.top + rect.height / 2, w: rect.width }
  }

  /** A button named in words (`data-gm-text`, a theme's `player.trackButtons: "text"`) is drawn as that
   *  word: its size is its own line box, as the title's is, since libass's size metric runs small. */
  function gmTextOf(button: HTMLElement): { text?: string; textSize?: number; textWeight?: number } {
    const text = button.dataset.gmText?.trim()
    if (!text) return {}
    const style = getComputedStyle(button)
    const range = document.createRange()
    range.selectNodeContents(button)
    const line = range.getBoundingClientRect().height
    const cssSize = Number.parseFloat(style.fontSize)
    const weight = Number.parseInt(style.fontWeight, 10)
    return {
      text,
      textSize: Math.max(Number.isFinite(cssSize) ? cssSize : 0, Number.isFinite(line) ? line : 0),
      textWeight: Number.isFinite(weight) ? weight : 600,
    }
  }

  function measureNativeChrome() {
    const root = document.querySelector<HTMLElement>('[data-gm-control-root]')
    const label = (selector: string) => {
      const element = root?.querySelector<HTMLElement>(selector)
      const rect = element?.getBoundingClientRect()
      if (!element || !rect || rect.width <= 0 || rect.height <= 0) {
        return { text: '', x: 0, y: 0, size: 0, weight: 0 }
      }
      const style = getComputedStyle(element)
      const cssSize = Number.parseFloat(style.fontSize)
      // libass's \fs metric is visibly smaller than Chromium's CSS font-size metric. The actual
      // one-line box is the stable common unit here: it also includes native WebKit page zoom and
      // the title's leading-tight / episode's leading-snug line height. This makes the native ASS
      // title match the HTML title revealed beneath an options sheet instead of jumping in size.
      const size = Math.max(Number.isFinite(cssSize) ? cssSize : 0, rect.height)
      const weight = Number.parseInt(style.fontWeight, 10)
      return {
        text: element.textContent?.trim() ?? '',
        x: rect.left,
        y: rect.top + rect.height / 2,
        size: Number.isFinite(size) ? size : 0,
        weight: Number.isFinite(weight) ? weight : 0,
      }
    }
    const title = label('[data-gm-title]')
    const episode = label('[data-gm-episode]')
    const controlItems = root
      ? [...root.querySelectorAll<HTMLButtonElement>('button[data-focusable]')]
          .filter((button) => {
            const rect = button.getBoundingClientRect()
            const style = getComputedStyle(button)
            return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden'
          })
          .slice(0, 24)
          .map((button) => {
            const rect = button.getBoundingClientRect()
            return {
              x: rect.left,
              y: rect.top,
              w: rect.width,
              h: rect.height,
              label: button.getAttribute('aria-label') ?? '',
              focused: document.activeElement === button,
              primary: button.classList.contains('gm-play'),
              ...gmTextOf(button),
            }
          })
      : []
    lastChrome = {
      title: title.text,
      titleX: title.x,
      titleY: title.y,
      titleSize: title.size,
      titleWeight: title.weight,
      episodeText: episode.text,
      episodeX: episode.x,
      episodeY: episode.y,
      episodeSize: episode.size,
      episodeWeight: episode.weight,
      controlItems,
    }
    return lastChrome
  }

  function currentGmDynamicState() {
    const s = get(scrub)
    // The exact HTML pill is snapshotted in Game mode. Native text is fallback-only so we never
    // stack the simplified ASS chip over the polished button.
    const skipText = gmBitmapMode && showSkip && currentSeg && !overlayActive ? skipLabel : ''
    const liveControls = controlsVisible && firstFrame && dur > 0
    const nativeControls = liveControls && gmNativeControls
    const ratingShowing = ratingShownAt > 0 && Date.now() - ratingShownAt < RATING_CARD_MS
    const visible = gmBitmapMode && get(playing) && (loading || s.active || nativeControls || !!skipText || ratingShowing)
    // The player's own seek bar rect (CSS px). The native scrub bar is drawn here so it lands
    // exactly on top of the HTML bar — dragging feels like dragging the player's bar, not a
    // separate mini-skimmer. Measure it ONLY when NOT actively scrubbing: the bar is
    // geometrically constant during a drag, so re-reading getBoundingClientRect() every scrub
    // frame is a forced synchronous reflow 60x/s that jitters the input sample stream. Cached
    // non-scrub geometry stays valid for the gesture; a one-time fallback covers a
    // scrub that starts before any measurement exists (the "drifts down" bug).
    // Geometry and computed styles do not change with playback progress. Cache them instead of
    // forcing dozens of getBoundingClientRect/getComputedStyle calls for every D-pad/touch sample.
    // Resize, episode/title, pause-icon, and focus changes all invalidate the relevant cache.
    const barLayoutKey = `${window.innerWidth}:${window.innerHeight}:${loadedKey}:${nativeControls}`
    if (lastBar.w <= 0 || (!s.active && lastBarLayoutKey !== barLayoutKey)) {
      measureSeekBar()
      if (lastBar.w > 0) lastBarLayoutKey = barLayoutKey
    }
    // The words on the bar's text buttons come and go with the tracks, so they are part of the key.
    const gmTexts = [...document.querySelectorAll<HTMLElement>('[data-gm-control-root] [data-gm-text]')].map((button) => button.dataset.gmText).join(',')
    const chromeLayoutKey = `${barLayoutKey}:${transportPaused}:${gmFocusRev}:${np.title}:${np.episode ?? ''}:${gmTexts}`
    const chrome = nativeControls
      ? (lastChrome.controlItems.length > 0 && lastChromeLayoutKey === chromeLayoutKey
          ? lastChrome
          : (() => {
              const measured = measureNativeChrome()
              if (measured.controlItems.length > 0) lastChromeLayoutKey = chromeLayoutKey
              return measured
            })())
      : {
      title: '', titleX: 0, titleY: 0, titleSize: 0, titleWeight: 0,
      episodeText: '', episodeX: 0, episodeY: 0, episodeSize: 0, episodeWeight: 0,
      controlItems: [],
    }
    return {
      visible,
      loading: visible && loading,
      firstFrame,
      controls: visible && nativeControls,
      paused: transportPaused,
      // The menu stage captures the window, OSD included: its controls leave at once.
      animateControls: $playerProgressAnimations && !gmMenuStage,
      scrubbing: visible && s.active,
      pos: gmDynamicPos,
      dur: transportDur,
      buffer: gmDynamicBuffer,
      scrubTime: s.active ? s.time : transportPos,
      width: Math.max(1, window.innerWidth || 1),
      height: Math.max(1, window.innerHeight || 1),
      barX: lastBar.x,
      barY: lastBar.y,
      barW: lastBar.w,
      barH: 10,
      skipText,
      noticeText: '',
      timelineSegments: segments.map((segment) => ({
        start: segment.start,
        end: segment.end,
        kind: segment.type,
      })),
      chapterMarks: chapters.map((chapter) => chapter.time),
      ratingLabel: ratingShowing ? ratingLabel : '',
      ratingDetail: ratingShowing ? ratingDetail : '',
      ratingShownAt: ratingShowing ? ratingShownAt : 0,
      ...chrome,
      ...gmTheme,
    }
  }

  function scheduleGmDynamicOverlay() {
    if (typeof window === 'undefined' || gmDynDisposed) return
    if (!(gmBitmapMode && get(playing) && (loading || get(scrub).active || controlsVisible || showSkip)) && !gmDynLastVisible) return
    if (gmDynInFlight) {
      gmDynDirty = true
      return
    }

    const state = currentGmDynamicState()
    if (!state.visible && !gmDynLastVisible) return
    gmDynInFlight = true
    gmDynLastVisible = state.visible
    invoke('player_gm_dynamic_overlay', { state })
      .catch(() => {})
      .finally(() => {
        gmDynInFlight = false
        if (gmDynDirty && !gmDynDisposed) {
          gmDynDirty = false
          scheduleGmDynamicOverlay()
        }
      })
  }

  $effect(() => {
    gmMode; gmBitmapMode; $playing; loading; firstFrame; controlsVisible; transportPaused; gmDynamicPos; transportDur; gmDynamicBuffer; $scrub.active; $scrub.time; $scrub.source; showSkip; currentSeg; overlayActive; gmNativeControls; gmFocusRev; $playerProgressAnimations; segments; chapters; gmTheme; $playerOverlayRev
    scheduleGmDynamicOverlay()
  })

  // NOTE: we intentionally KEEP accelerated compositing ON in Game mode. Forcing the software
  // (non-accelerated) path made menu text crisp but routed the base layer through WebKit's software
  // curve rasterizer, which aliases border-radius shapes (the play button circle looked pixelated).
  // Instead the menus are kept crisp by NOT promoting them to their own compositing layer (opaque
  // backgrounds, no will-change/translateZ) — see Controls.svelte + TrackMenu.svelte.

  // Game mode: lock document scroll while the player is up so a finger swipe on the video can't pan
  // the whole app into horizontal overflow (the "app slides/shrinks" bug). The browse page behind
  // is fully covered by the player anyway; scroll is restored on close.
  $effect(() => {
    if (!gmMode) return
    const el = document.documentElement
    const prev = el.style.overflow
    el.style.overflow = 'hidden'
    return () => { el.style.overflow = prev }
  })

  // Keep the screen awake ONLY after a real video frame has appeared and playback is advancing.
  // The first-frame gate avoids inhibiting during the initial/next-episode loading screen.
  // Pause, EOF, player close, navigation away, or disabling the setting releases immediately.
  $effect(() => {
    const activelyWatching = $playing && firstFrame && !transportPaused && !eof
    invoke('set_idle_inhibit', { on: $keepAwakeWhilePlaying && activelyWatching }).catch(() => {})
  })

  onDestroy(() => {
    invoke('player_gm_dock', { bottom: 0, right: 0, top: 0, hide: false }).catch(() => {})
    // Close the discussion panel on every player-close path (← button, B, navigate-away) so the
    // desktop titlebar — which hides itself while commentsOpen — reappears once the player is gone.
    commentsOpen.set(false)
    // Hand the LAST position/duration to the progress tracker (play.ts) so closing right after a
    // skim-to-the-end still saves the resume point + marks watched — fires on every close path
    // (← button, B, navigate-away). play.ts's window listener is still live at this point.
    window.dispatchEvent(new CustomEvent('player-finalize', { detail: { pos, dur } }))
    void stopDirectTorrentPlayback()
    gmDynDisposed = true
    clearTimeout(dpadVisualT)
    if (gmDynLastVisible) invoke('player_gm_dynamic_overlay', { state: hiddenGmDynamicState() }).catch(() => {})
    invoke('set_idle_inhibit', { on: false }).catch(() => {})
    // Retract the OS media panel / Discord entry on EVERY teardown path, not just the ← button —
    // navigating away unmounts the overlay without ever running close().
    invoke('desktop_presence_clear').catch(() => {})
    // A style preset picked in the track menu, and the position and size set in the player, are
    // session-scoped by contract.
    resetSubtitleSession()
    // The chapter list belongs to the file that just closed — leaving it set would let a menu opened
    // after teardown (or before the next file's chapters land) offer timestamps for a file that is
    // no longer loaded.
    chapterStore.set([])
  })

  // Controller mode: player-specific buttons (the app-wide nav translator leaves A/B/L1/R1
  // to us here so A can be context-aware). A = skip the intro/OP-ED when that button is showing,
  // else play/pause. B = leave the player (back to the series page). Episode changes are the
  // the L1/R1 bumpers, but only on a double-press (see padEpisode) so it can't fire accidentally.
  //
  // Episode change on a DOUBLE bumper press: first press arms + shows a hint, a second in the same
  // direction within the window commits. (A stray single press does nothing.)
  let padEpArm = 0
  let padEpDir: 1 | -1 = 1
  const deckViewPress = new ButtonPressLatch()
  const deckL4Press = new ButtonPressLatch()
  const deckR4Press = new ButtonPressLatch()
  function padEpisode(dir: 1 | -1) {
    const now = performance.now()
    if (padEpArm && padEpDir === dir && now - padEpArm < 1400) {
      padEpArm = 0
      if (dir > 0) playNext(undefined, !paused); else playPrev(undefined, !paused)
    } else {
      padEpArm = now
      padEpDir = dir
      playerNotice.set(dir > 0 ? 'Press again for the next episode' : 'Press again for the previous episode')
    }
  }

  $effect(() => {
    if (!gmMode || !$playing) return
    return listenSafe('gm-native-touch-begin', () => {
      revealFromTouchBegin()
    })
  })

  $effect(() => {
    if (!controllerInputMode || !$playing) return
    return listenSafe<{ name: string; pressed: boolean }>('gamepad-input', (e) => {
      if (get(deckKeyboardWarning)) return
      // The app-wide router owns every button while the end-of-series rating prompt is up.
      if (get(seriesRatingPrompt)) return
      // An open nav layer (a dropdown, sheet or chooser) and the on-screen keyboard own the pad; the
      // router closes them. Select/View still toggles the discussion under the keyboard.
      if (topNavLayer() || (get(oskOpen) && e.payload.name !== 'select')) return
      // The router may already have closed a layer on this very A/B edge; its stamp keeps the same
      // press from also pausing, skipping or leaving the player, in either listener order.
      if ((e.payload.name === 'a' || e.payload.name === 'b') && e.payload.pressed && performance.now() - get(navLayerDismissedAt) < 500) return
      if (e.payload.name === 'l4') {
        if (!deckL4Press.update(e.payload.pressed, performance.now())) return
        if (get(commentsOpen)) return
        void takeScreenshot()
        return
      }
      if (e.payload.name === 'r4') {
        if (!deckR4Press.update(e.payload.pressed, performance.now())) return
        if (get(commentsOpen)) return
        void capture('gif')
        return
      }
      // Change Source is an app-level modal mounted beside this overlay. The app-wide gamepad
      // router owns all of its A/B/d-pad input; if this player listener also handles the same raw
      // B edge, it closes the player immediately after the router closes the picker and reveals
      // the series page underneath. A hidden binge-continuation picker is not a visible modal and
      // deliberately does not take ownership.
      const picker = get(streamPicker)
      if (picker && !picker.hidden) return
      // The app-wide router may already have cleared the picker while handling this very same B
      // edge. Its timestamp makes the ownership transfer deterministic in either listener order.
      if (e.payload.name === 'b' && e.payload.pressed && performance.now() - get(streamPickerDismissedAt) < 500) return
      // The same for the B that just closed the on-screen keyboard (the router stamps
      // oskDismissedAt before closing it), whichever listener ran first.
      if (e.payload.name === 'b' && e.payload.pressed && performance.now() - get(oskDismissedAt) < 500) return
      // The debrid caching screen is the router's: it cancels on B and stamps the hand-off above.
      if (get(debridCaching)) return
      // B on the "Switching source" card cancels the switch, exactly as its ✕ does. With no picker
      // under the card nothing else owned that B, so it closed the player instead.
      const pendingSwitch = get(connecting)
      if (pendingSwitch && e.payload.name === 'b') {
        if (e.payload.pressed) pendingSwitch.cancel()
        return
      }
      if (subtitleEditorOpen) {
        if (!e.payload.pressed) return
        if (e.payload.name === 'b') {
          subtitleEditorOpen = false
          poke()
        } else if (e.payload.name === 'a') {
          padActivate()
        } else {
          // One pad-marked arrow. Nav moves focus inside the editor's data-nav-trap, and on the
          // slider its pad adapter (padAdjust) steps the value, snapped and clamped, firing `input`
          // then `change`: synthetic keys never run a range input's native default action.
          const key = ({ up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as Record<string, string>)[e.payload.name]
          if (key) dispatchPadKey(key)
        }
        return
      }
      // The track menu captures the pad while open — defer A/B/L1/R1 to it.
      if (get(trackMenuOpen) || get(playerMenuOpen)) return
      // Steam may expose View through duplicate virtual-pad edges. Treat one physical cycle as
      // one logical toggle so a close cannot immediately turn into a reopen.
      if (e.payload.name === 'select') {
        if (!deckViewPress.update(e.payload.pressed, performance.now())) return
        const opening = !get(commentsOpen)
        if (opening) discussionExpanded.set(true)
        commentsOpen.set(opening)
        return
      }
      if (!e.payload.pressed) return
      // While comments are open, do not let controller presses seek, pause, or leave the player
      // behind the modal. B and Select/View close the discussion.
      if (get(commentsOpen)) {
        if (e.payload.name === 'b') commentsOpen.set(false)
        return
      }
      switch (e.payload.name) {
        case 'a':
          if (showSkip && currentSeg) skipSegment()
          else togglePlayback()
          break
        case 'b':
          if (get(playerMenuOpen)) {
            window.dispatchEvent(new Event('player-menu-close'))
            break
          }
          // Reveals the page underneath (the series page you launched from), NOT home —
          // the overlay never changed route, so closing is enough.
          close()
          break
        // L1/R1 change episode but only on a DOUBLE press (two quick taps of the same bumper) so a
        // stray press can't jump episodes. The first press arms + shows a hint.
        case 'l1': padEpisode(-1); break
        case 'r1': padEpisode(1); break
      }
    })
  })

  // D-pad Up opens the settings sheet. Controls is mounted only while the bar shows, so this
  // overlay takes the request, reveals the bar and hands it on once Controls is there. Up stays
  // with whatever surface already owns it (the subtitle mover, stats, a prompt, the switching card).
  $effect(() => {
    const onRequest = async () => {
      if (subtitleEditorOpen || get(playerStatsOpen) || get(connecting) || get(debridCaching)
        || get(seriesRatingPrompt) || get(commentsOpen) || get(trackMenuOpen) || get(playerMenuOpen)
        || get(oskOpen) || topNavLayer()) return
      const picker = get(streamPicker)
      if (picker && !picker.hidden) return
      poke()
      await tick()
      window.dispatchEvent(new Event('player-open-settings'))
    }
    window.addEventListener('player-settings-request', onRequest)
    return () => window.removeEventListener('player-settings-request', onRequest)
  })

  // TEMP diagnostic: log mpv's actual render-surface size vs the window on first frame,
  // so a "zoomed" render can be pinned to DPI (osd-width ≫ window×DPR) vs a size mismatch.
  let diagged = false
  $effect(() => {
    if (firstFrame && !diagged) {
      diagged = true
      invoke<string>('player_diag')
        .then((d) => console.log('[izumi diag] mpv:', d, '| window:', JSON.stringify({ iw: window.innerWidth, ih: window.innerHeight, dpr: window.devicePixelRatio, uiScale: get(uiScale) })))
        .catch(() => {})
    }
  })

  // Auto-skip once per segment. A rejected seek is not marked as handled: the manual
  // Skip button becomes available instead of leaving the viewer stuck in the segment.
  $effect(() => {
    const seg = currentSeg
    if (
      !seg
      || !willSkip(seg)
      || autoSkipped.has(seg.start)
      || autoSkipPending.has(seg.start)
      || autoSkipFailed.has(seg.start)
    ) return
    const key = loadedKey
    autoSkipPending = new Set(autoSkipPending).add(seg.start)
    void seekTo(seg.end + 0.5).then((success) => {
      if (key !== loadedKey) return
      const pending = new Set(autoSkipPending)
      pending.delete(seg.start)
      autoSkipPending = pending
      if (success) autoSkipped = new Set(autoSkipped).add(seg.start)
      else autoSkipFailed = new Set(autoSkipFailed).add(seg.start)
    })
  })

  onMount(() => {
    const uns = [
      listen<[number, number]>('player-progress', (e) => {
        pos = e.payload[0]
        dur = e.payload[1]
        if (dpadVisualPos != null && Math.abs(pos - dpadVisualPos) < 0.5) {
          dpadVisualPos = null
          clearTimeout(dpadVisualT)
        }
        reportDirectTorrentBuffer(pos, buffer)
        reportWatchPlayback(pos, dur, paused, buffering)
        // Scrub previews start rendering once the file is loaded, whether or not the controls have
        // appeared yet, so the first scrub already finds most of the bar ready. The seek bar in
        // Game mode shows no previews, and a DRM stream renders its own.
        if (loadedUrl && dur > 1 && $spriteKey && $scrubThumbnails && !gmMode && !$nowPlayingStream.drm) {
          registerThumbTiles($spriteKey, loadedUrl)
        }
        // First real frame shown → stop treating core-idle as "still loading".
        // `core-idle` can miss a false edge (FileLoaded vs overlay reset). On Deck
        // that left the P2P panel up after mpv was already painting. A moving
        // time-pos with a known duration is enough proof the picture is up.
        if (dur > 0 && (pos > 0.05 || !coreIdle)) {
          const becameReady = !firstFrame
          firstFrame = true
          // FileLoaded identifies the URL this progress belongs to. The equality check prevents a
          // late event from the previous source rehabilitating the new source during a switch.
          if (becameReady && loadedUrl && loadedUrl === $nowPlayingStream.url) {
            markAlive({ infoHash: $nowPlayingStream.infoHash ?? undefined, url: loadedUrl })
          }
          if (becameReady) reportDirectTorrentFirstFrame()
        }
        // No MAL id gate: AniSkip/AnimeThemes bail out on their own, and chapter-derived skip
        // segments (plus the seekbar's chapter ticks) work on any file that carries chapters.
        if (!metaLoaded && dur > 0) loadMeta()
      }),
      listen<number>('player-buffer', (e) => {
        buffer = e.payload
        reportDirectTorrentBuffer(pos, buffer)
      }),
      listen<boolean>('player-paused', (e) => { paused = e.payload; reportWatchPlayback(pos, dur, paused, buffering) }),
      // Report the stall immediately rather than on the next progress tick — a cache stall stops
      // progress events, so waiting for one would delay the room's buffer gate by the whole stall.
      listen<boolean>('player-buffering', (e) => { buffering = e.payload; reportWatchPlayback(pos, dur, paused, buffering) }),
      listen<boolean>('player-core-idle', (e) => (coreIdle = e.payload)),
      listen<string>('player-file-loaded', (e) => (loadedUrl = e.payload)),
      listen<boolean>('player-seeking', (e) => (seeking = e.payload)),
      listen<boolean>('player-eof', (e) => (eof = e.payload)),
      listen<string>('player-load-error', (e) => {
        if (!$playing || recoveryBusy || e.payload !== $nowPlayingStream.url) return
        recoveryBusy = true
        void recoverPlaybackSource(pos, !paused, 'Player could not open this source — trying another…')
          .catch((error) => {
            console.warn('automatic playback recovery', error)
            playerNotice.set('Automatic source recovery failed')
          })
          .finally(() => { recoveryBusy = false })
      }),
      listen<NativeMediaAction>('native-media-control', (e) => {
        const value = Number(e.payload.value ?? 0)
        if (e.payload.action === 'play') cmd('set', ['pause', 'no'])
        else if (e.payload.action === 'pause') cmd('set', ['pause', 'yes'])
        else if (e.payload.action === 'toggle') cmd('cycle', ['pause'])
        else if (e.payload.action === 'next') playNext(undefined, !paused)
        else if (e.payload.action === 'previous') playPrev(undefined, !paused)
        else if (e.payload.action === 'stop') void close()
        else if (e.payload.action === 'seekBy') cmd('seek', [String(value), 'relative+exact'])
        else if (e.payload.action === 'setPosition') cmd('seek', [String(value), 'absolute+exact'])
      }),
    ]
    // A saved file can finish loading before these listeners are live (the overlay mounts as playback
    // starts), and its missed file-loaded event left it without scrub previews. Ask mpv instead.
    void Promise.all(uns).then(async () => {
      if (loadedUrl) return
      const path = await playerGetProperty('path').catch(() => '')
      if (!loadedUrl && path && path === get(nowPlayingStream).url) loadedUrl = path
    })
    // Safety net: end any active scrub on a window-level pointer release. If a seekbar drag
    // runs off the element/screen edge, its own pointerup can be missed — leaving the scrub
    // "active" forever, which pins the controls at opacity-0 (they vanish). Ending it here
    // guarantees recovery no matter where the finger lifts.
    const endStuckScrub = () => { if (get(scrub).active) endScrub() }
    window.addEventListener('pointerup', endStuckScrub)
    window.addEventListener('pointercancel', endStuckScrub)
    window.addEventListener('blur', endStuckScrub)

    // The player OWNS these keys while it's open. Handle them in CAPTURE phase with
    // stopImmediatePropagation so they can never also reach the app-wide spatial nav (whose
    // window listener registered first, at app start) — otherwise a seek arrow would ALSO walk
    // focus onto the chrome (the back button, the sidebar logo) while the video plays.
    const onKeyCapture = (e: KeyboardEvent) => {
      // A held modifier whose keyup went elsewhere (the on-screen keyboard took it) shows up as a
      // later keydown without it. Put the speed back instead of staying at 2×. A second modifier makes
      // it a chord: macOS's ⌘⇧4 screenshot crosshair swallows Shift's keyup and never blurs the window.
      if (heldSpeed && holdModifier && (!e[holdModifier] || modifiersDown(e) > 1)) releaseHoldSpeed()
      // A focused text field (e.g. the "Search subtitles…" box) OWNS every key. Otherwise typing a
      // language like "spa[n]ish" / "ja[p]anese" fires n→next / p→prev — which re-resolves the
      // episode and pops the source picker ("change source search") — plus f→fullscreen, space/k→pause.
      // Capture-phase runs before the input's own handler, so this guard (not stopPropagation) is the fix.
      // Synthetic keys never reach the hotkeys either: the controller's d-pad arrows, the subtitle
      // editor's re-dispatched arrows and the Android TV Back bridge are untrusted, and the player
      // takes pad input only through `gamepad-input`. Until now only a TypeError from the typing
      // check on a window target kept them from seeking. The on-screen keyboard owns every key
      // while up.
      if (!playerHotkeyEligible(e, { oskOpen: get(oskOpen), layerOpen: !!topNavLayer() })) return
      // The end-of-series rating prompt owns the keyboard while up: its arrows move the score,
      // Enter saves, Escape dismisses — none of them may seek, pause or close the player under it.
      if (get(seriesRatingPrompt)) return
      // Enter on the card a plugin left for this opening or ending is the card's, not the skip key:
      // focus says the viewer chose it.
      if (e.key === 'Enter' && e.target instanceof Element && e.target.closest('[data-part="player.card"]')) return
      // Escape closes an open player menu (right-click menu, episodes, settings, tracks, Cast) instead
      // of leaving fullscreen under it — the keyboard twin of the pad's B.
      if (e.key === 'Escape' && get(playerMenuOpen)) {
        e.preventDefault(); e.stopImmediatePropagation()
        window.dispatchEvent(new Event('player-menu-close'))
        return
      }
      const action = findHotkey(e, get(hotkeyBindings), 'Player')
      if (!action) return
      if (get(deckKeyboardWarning)) return
      // Outside an opening/ending the skip key is not the player's, so Enter still presses a focused button.
      if (action === 'playerSkipSegment' && !currentSeg) return
      e.preventDefault(); e.stopImmediatePropagation()
      // Back/Escape is an exit command, not player activity. Game-mode arrow seeking is also quiet:
      // the native seek feedback can move without flashing the complete controls over the video.
      const quietSeek = gmMode && (action === 'playerSeekBack' || action === 'playerSeekForward')
      const quietCapture = action === 'playerScreenshot' || action === 'playerGif'
      if (action !== 'playerClose' && !quietSeek && !quietCapture) poke()
      if (action === 'playerClose') {
        if (gmMode) void close()
        else if (get(fullscreen)) exitFullscreen()
      }
      else if (action === 'playerPlayPause') togglePlayback()
      else if (action === 'playerHoldSpeed') { if (!e.repeat && !(isModifierOnly(e) && modifiersDown(e) > 1)) void engageHoldSpeed(e.key) }
      else if (action === 'playerFrameBack') stepFrame(-1)
      else if (action === 'playerFrameForward') stepFrame(1)
      else if (action === 'playerSeekBack') (gmMode ? quietDpadSeekTo : seekTo)(transportPos - get(seekDuration))
      else if (action === 'playerSeekForward') (gmMode ? quietDpadSeekTo : seekTo)(transportPos + get(seekDuration))
      else if (action === 'playerPreviousChapter') {
        // No chapters means no-op, deliberately: a key that silently turns into a plain seek is
        // worse than one that does nothing, because you cannot tell which happened.
        // `chapters` is sorted at the point it is stored (see the load effect above), so it can
        // be passed straight to these binary-search-based lookups.
        const t = prevChapterTarget(chapters, transportPos)
        if (t !== null) seekTo(t)
      }
      else if (action === 'playerNextChapter') {
        const t = nextChapterTarget(chapters, transportPos)
        if (t !== null) seekTo(t)
      }
      else if (action === 'playerSkipSegment' && currentSeg) skipSegment()
      else if (action === 'playerVolumeUp') cmd('add', ['volume', '5'])
      else if (action === 'playerVolumeDown') cmd('add', ['volume', '-5'])
      else if (action === 'playerMute') cmd('cycle', ['mute'])
      else if (action === 'playerSubtitleCycle') cmd('cycle', ['sid'])
      else if (action === 'playerSubDelayDown') cmd('add', ['sub-delay', '-0.1'])
      else if (action === 'playerSubDelayUp') cmd('add', ['sub-delay', '0.1'])
      else if (action === 'playerNextEpisode') playNext(undefined, !paused)
      else if (action === 'playerPreviousEpisode') playPrev(undefined, !paused)
      else if (action === 'playerFullscreen') toggleFullscreen()
      else if (action === 'playerScreenshot') void takeScreenshot()
      else if (action === 'playerBookmark') void bookmarkScene()
      else if (action === 'playerStats') playerStatsOpen.update((value) => !value)
      else if (action === 'playerGif') void capture('gif')
      else if (action === 'playerClip') void capture('clip')
      else if (action === 'playerSleep') {
        const enabled = !get(playerSleep).atEpisodeEnd
        playerSleep.set({ deadline: null, atEpisodeEnd: enabled })
        playerNotice.set(enabled ? 'Sleep after this episode' : 'Sleep timer cleared')
      }
      else if (action === 'playerLoopA') setLoopPoint('a')
      else if (action === 'playerLoopB') setLoopPoint('b')
      else if (action === 'playerLoopClear') clearLoop()
    }
    window.addEventListener('keydown', onKeyCapture, true)
    // The release edge of hold-for-2×. It matches the key that was pressed, so the hold ends even
    // if a modifier of a rebound key was let go first or focus moved. A blur is a release too: the
    // keyup of an unfocused window never arrives.
    const onKeyUp = (e: KeyboardEvent) => { if (heldKey !== null && e.key === heldKey) releaseHoldSpeed() }
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', releaseHoldSpeed)
    // A keyup that never arrives and no blur either (macOS: a system shortcut, or mpv's view taking the
    // keyboard) leaves no key to notice it, but the next mouse move carries the real modifier state.
    const onPointerMove = (e: PointerEvent) => { if (heldSpeed && holdModifier && !e[holdModifier]) releaseHoldSpeed() }
    window.addEventListener('pointermove', onPointerMove, true)
    const recoveryTimer = setInterval(() => {
      if (!$playing || recoveryBusy) return
      const directP2p = !!$nowPlayingStream.infoHash
        && /^http:\/\/127\.0\.0\.1:\d+\/torrents\//.test($nowPlayingStream.url)
      if (!directP2p) {
        directTorrentStats.set(null)
        directTorrentSelectedSize = 0
      }
      if (directP2p && !directTorrentHealthBusy) {
        const playbackId = currentDirectTorrentPlaybackId()
        directTorrentHealthBusy = true
        void directTorrentHealth()
          .then((health) => {
            if (currentDirectTorrentPlaybackId() !== playbackId) return
            directTorrentStats.set(health)
            if (health) {
              directTorrentDelivery = updateTorrentDelivery(
                directTorrentDelivery,
                health.streamRequestCount,
                health.streamBytesServed,
              )
              directTorrentDeliveredBytes = directTorrentDelivery.totalBytes
              directTorrentSelectedSize = health.selectedSize
            }
          })
          .finally(() => { directTorrentHealthBusy = false })
      }
      if (drmActive) return
      const decision = recoveryWatchDecision(recoveryWatch, {
        now: Date.now(),
        position: pos,
        duration: dur,
        // mpv can carry a paused property into a replacement before it has decoded anything.
        // Only a pause after a real frame is deliberate; otherwise this would disable recovery
        // forever on Deck/desktop while the player remains black.
        paused: paused && firstFrame,
        seeking,
        eof,
        firstFrame,
        startTimeoutMs: directP2p ? DIRECT_TORRENT_START_TIMEOUT_MS : undefined,
        networkBytes: directP2p ? directTorrentDeliveredBytes : undefined,
        minimumStartupBytesPerSecond: directP2p && $nowPlayingMedia?.media.duration && directTorrentSelectedSize > 0
          ? directTorrentSelectedSize / ($nowPlayingMedia.media.duration * 60) * 0.5
          : undefined,
      })
      recoveryWatch = decision.state
      if (!decision.recover) return
      recoveryBusy = true
      void recoverPlaybackSource(
        pos,
        // A frameless replacement must be allowed to start even if mpv inherited pause=true from
        // the failed source. Preserve the user's pause only once an actual frame has existed.
        firstFrame ? !paused : true,
        directP2p ? 'P2P source is too slow — trying a healthier torrent…' : undefined,
      )
        .catch((error) => {
          console.warn('automatic playback recovery', error)
          playerNotice.set('Automatic source recovery failed')
        })
        .finally(() => { recoveryBusy = false })
    }, 1_000)
    return () => {
      uns.forEach((u) => u.then((f) => f()))
      window.removeEventListener('pointerup', endStuckScrub)
      window.removeEventListener('pointercancel', endStuckScrub)
      window.removeEventListener('blur', endStuckScrub)
      window.removeEventListener('keydown', onKeyCapture, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', releaseHoldSpeed)
      window.removeEventListener('pointermove', onPointerMove, true)
      clearInterval(recoveryTimer)
      clearTimeout(hideT)
      clearTimeout(quietPadSeekT)
    }
  })
</script>

<!-- Arrow seeks are RELATIVE + EXACT (mpv computes from its OWN live position, so a repeated tap
     advances instead of looping a keyframe). Keys are handled by the CAPTURE-phase listener in
     onMount (above) — NOT here — so they never leak to the spatial nav and move focus. -->
<!-- Keys and presses that poke() never sees (an unbound key, a click on the scrim) still count as input for the paused summary. -->
<svelte:window onmousemove={onWindowMouseMove} onkeydowncapture={() => inputTick++} onpointerdowncapture={() => inputTick++} onwheel={() => inputTick++} />

<!-- Transparent full-window overlay: mpv shows through, controls composite on top.
     z-20 keeps it below the sidebar nav (z-30) and titlebar (z-50), so those stay
     visible and clickable while playing. Cursor hides when the controls auto-hide over the
     video (and always in game mode). cursor-pointer/none are mutually exclusive so neither
     conflicting utility wins by stylesheet order. -->
{#if windowedChrome}
  <!-- Full-viewport probe: the root's edges are measured against it (see the `playerStage` effect). -->
  <div bind:this={viewportProbe} aria-hidden="true" class="pointer-events-none invisible fixed inset-0"></div>
{/if}
<!-- Docked watch layout (theme `player.layout: "docked"`): the browse chrome stays, the video keeps
     to a stage of `dock.width` percent and the episode rail sits beside or below it, with the
     discussion under the stage. Otherwise the wrappers are `display: contents` and the root is the
     whole container: right of the sidebar rail, below a top bar or above a bottom bar.
     The webview is TRANSPARENT over the native video and the root is that hole, so no ancestor of
     the root (and not the root itself) may paint a background — an opaque parent showed a black
     stage with sound. Every other region is an opaque SIBLING: the rail, the panel under the
     stage and the gutters beside a narrower stage.
     Page flow (`flow: "page"`) makes the dock itself the scroller: the stage and the blocks under it
     form one column that scrolls like a web page. Beside a side rail the stage's column is the
     scroller instead, the rail keeping its own list. The scroller and the column are ancestors of
     the stage, so they stay transparent too; instead the stage paints the page background AROUND
     itself with a spread shadow (clipped to the scroller), and the blocks sit a layer above it. -->
{#if pageFlow && $shellNav === 'top'}
  <!-- A scrolled page carries the native video up past the dock's top edge, under the top bar, and
       a theme may paint that bar translucent (it sits over its banners). Back it with the page
       colour so the video stops at the dock's edge like the rest of the page. -->
  <div aria-hidden="true" class="pointer-events-none fixed inset-x-0 top-0 z-20 h-[var(--theme-top-bar)] bg-background"></div>
{/if}
<div
  data-slot="watch" data-layout={docked ? 'docked' : 'full'} data-flow={pageFlow ? 'page' : undefined} style:background|important="transparent"
  bind:this={dockScroller}
  class={pageFlow && !columnFlow ? 'izumi-player-dock fixed z-20 overflow-y-auto overscroll-contain' : docked ? `izumi-player-dock fixed z-20 flex ${dock.episodes === 'below' ? 'flex-col' : 'flex-row'}` : 'contents'}
  style:left={docked ? (sidebarRail ? '3.5rem' : '0') : undefined}
  style:top={docked ? ($shellNav === 'top' ? 'var(--theme-top-bar)' : '0') : undefined}
  style:right={docked ? '0' : undefined}
  style:bottom={docked ? ($shellNav === 'bottom' ? bottomNavInset : '0') : undefined}
>
<div
  data-slot={pageFlow ? 'watch.page' : undefined}
  bind:this={dockColumn}
  style:background|important="transparent"
  class={columnFlow ? 'izumi-player-page flex h-full shrink-0 flex-col overflow-y-auto overscroll-contain' : pageFlow ? 'izumi-player-page flex flex-col pb-8' : docked ? `izumi-player-stage flex min-h-0 ${dock.episodes === 'below' ? 'w-full shrink-0 flex-row' : 'h-full shrink-0 flex-col'}` : 'contents'}
  style:width={pageFlow ? `${dock.width}%` : docked && dock.episodes !== 'below' ? `${dock.width}%` : undefined}
  style:max-width={pageFlow && !columnFlow && dock.maxWidth ? `${dock.maxWidth}px` : undefined}
  style:margin-inline={pageFlow && !columnFlow && dock.align === 'center' ? 'auto' : undefined}
  style:max-height={docked && !pageFlow && dock.episodes === 'below' ? '70%' : undefined}
>
{#if docked && !pageFlow && dock.episodes === 'below' && dock.width < 100 && dock.align === 'center'}
  <div class="min-w-0 flex-1 bg-background" aria-hidden="true"></div>
{/if}
<div
  data-slot="watch.stage" style:background|important="transparent"
  bind:this={overlayRoot}
  tabindex="-1"
  class="izumi-player-root {docked ? 'relative aspect-video shrink-0 overflow-hidden' : 'fixed inset-y-0 right-0'} z-20 select-none outline-none focus:outline-none focus-visible:outline-none"
  class:overscroll-none={!pageFlow}
  class:touch-none={!pageFlow && !$commentsOpen}
  class:touch-pan-y={pageFlow && !$commentsOpen}
  class:touch-auto={$commentsOpen}
  class:cursor-pointer={!gmMode && controlsVisible}
  class:cursor-none={gmMode || !controlsVisible}
  class:left-14={!docked && windowedChrome && sidebarRail}
  class:left-0={docked || !windowedChrome || !sidebarRail}
  style:width={docked ? (!pageFlow && dock.episodes === 'below' ? `${dock.width}%` : '100%') : undefined}
  style:max-height={docked && (!pageFlow || columnFlow) ? '100%' : undefined}
  style:box-shadow={pageFlow ? '0 0 0 200vmax hsl(var(--background))' : undefined}
  style:top={!docked && windowedChrome && $shellNav === 'top' && !$navHiddenForPlayback ? 'var(--theme-top-bar)' : undefined}
  style:bottom={!docked && windowedChrome && $shellNav === 'bottom' ? bottomNavInset : undefined}
  onclick={onOverlayTap}
  oncontextmenu={onOverlayContextMenu}
  onclickcapture={captureOverlayClick}
  ontouchstart={onOverlayTouchStart}
  ontouchmove={onOverlayTouchMove}
  onpointerdown={onOverlayPointerDown}
  onpointerleave={onOverlayPointerLeave}
  onpointermove={pipDragMove}
  onpointerup={endPipDrag}
  onpointercancel={endPipDrag}
  onfocusin={() => { if (gmMode) gmFocusRev += 1 }}
  role="presentation"
>
  {#if gmBitmapMode && $gmFrozenFrame != null}
    <!-- Game-mode menu stage (gm-freeze.ts): the paused frame, full size, standing in for the video
         window while it is unmapped under the live menus. Pixel-identical to the paused picture,
         so neither the swap in nor the swap back shows. -->
    <div data-gm-stage class="pointer-events-none fixed inset-0 z-[25] bg-black" aria-hidden="true">
      {#if $gmFrozenFrame}
        <img bind:this={gmFrameImg} src={$gmFrozenFrame} alt="" draggable="false"
             class="h-full w-full object-contain" />
      {/if}
      {#if gmMenuStage}
        <div data-gm-scrim use:gmPanel={'fade'} out:motion={gmPanelOut('fade')} class="absolute inset-0 bg-black/55"></div>
      {:else if !firstFrame}
        <!-- A source picked from the menu is loading behind the frame; the native spinner is in
             the unmapped video window, so the stage shows its own. -->
        <div class="absolute bottom-8 right-8 flex items-center gap-3 rounded-full bg-black/70 px-5 py-3 text-base font-semibold text-white">
          <span class="size-5 rounded-full border-[3px] border-white/25 border-t-white" style:rotate="{gmSpinnerTurn}deg"></span>
          Loading
        </div>
      {/if}
    </div>
  {/if}

  {#if drmNative && $nowPlayingStream.drm}
    <NativeDrmSurface
      url={$nowPlayingStream.url}
      drm={$nowPlayingStream.drm}
      startSeconds={$nowPlayingStream.startSeconds ?? 0}
      subtitles={$nowPlayingStream.subtitles}
      audioLang={$nowPlayingStream.audioLang ?? ''}
      audioChoices={$nowPlayingStream.audioTracks}
      previewUrl={$nowPlayingStream.previewUrl ?? ''}
      onclose={() => void close()}
    />
  {:else if drmActive && $nowPlayingStream.drm}
    <DrmSurface
      url={$nowPlayingStream.url}
      drm={$nowPlayingStream.drm}
      startSeconds={$nowPlayingStream.startSeconds ?? 0}
      subtitles={$nowPlayingStream.subtitles}
      audioLang={$nowPlayingStream.audioLang ?? ''}
      audioChoices={$nowPlayingStream.audioTracks}
      previewUrl={$nowPlayingStream.previewUrl ?? ''}
      onupdate={onDrmUpdate}
    />
  {/if}

  {#if ($fullscreen || gmMode) && !$pictureInPicture && $gifRecordingStart != null}
    <!-- This lives in the controls-only mirror during protected capture, so it stays visible to the
         viewer without being baked into the GIF. Windowed playback uses the compact titlebar pill. -->
    <button
      data-gif-recording-indicator
      aria-label="Stop GIF recording"
      transition:fade={{ duration: gmMode ? 0 : 150 }}
      class="absolute right-6 top-6 z-40 flex items-center gap-2 rounded-full border border-white/15 bg-black/70 px-3.5 py-2 text-xs font-black tracking-wide text-white shadow-lg backdrop-blur"
      onclick={(event) => { event.stopPropagation(); void capture('gif') }}
    >
      <span class="size-2.5 animate-pulse rounded-full bg-red-500"></span>
      GIF recording
    </button>
  {/if}

  {#if episodeScreen && episodeCover && $nowPlayingMedia}
    <LoadingScreen screen={episodeScreen} episode loading={!firstFrame} variant="player" class="izumi-hud pointer-events-none absolute inset-0 bg-black"
      model={episodeLoadingModel($nowPlayingMedia.media, $nowPlayingMedia.episode)} />
  {/if}

  <!-- Loading/buffering. Black backdrop ONLY before the first frame (covers the
       white webview + the transparent hole). Mid-playback stalls show just the
       spinner over the frozen frame. Stall-show is debounced in DrmSurface
       (~150ms); do not add a second fade delay here or unbuffered seeks feel idle. -->
  {#if loading && !gmBitmapMode}
    <!-- Keep teardown synchronous. WKWebView reports hidden behind macOS's native mpv surface,
         which suspends transition frames and can leave an outro spinner mounted forever. -->
    <div
      class="izumi-hud pointer-events-none absolute inset-0 flex items-center justify-center"
      class:bg-black={!firstFrame && !episodeCover}
    >
      <!-- One ring for every playback wait, the same as the connecting screen's and in the same
           place, so starting playback shows one loader from the press to the picture. -->
      <Spinner size="player" />
    </div>
  {:else if loading && !firstFrame && $gmFrozenFrame == null}
    <!-- Game mode before mpv's window is up (a protected stream fetches its licence first): mpv's
         own spinner cannot draw yet, so the page draws the same ring in the same place, colour and
         turn (Spinner `player`) and the handover to it does not show. -->
    <div class="izumi-hud pointer-events-none absolute inset-0 flex items-center justify-center" class:bg-black={!episodeCover}>
      <Spinner size="player" />
    </div>
  {/if}

  {#if ratingShownAt && ratingLabel && !gmBitmapMode}
    <div data-part="player.rating" class="izumi-hud pointer-events-none absolute right-10 top-8 flex items-center gap-3 transition-opacity duration-700 ease-out" style:opacity={ratingOn ? 1 : 0}>
      <div class="text-right text-sm text-white/70">
        <div class="font-semibold uppercase tracking-wide text-white/90">Rating</div>
        {#if ratingDetail}<div>{ratingDetail}</div>{/if}
      </div>
      <div class="grid h-12 min-w-12 place-items-center rounded-md border-2 border-white/80 px-2 text-2xl font-black text-white">{ratingLabel}</div>
    </div>
  {/if}

  <div class="izumi-hud"><P2PStatusOverlay buffering={loading} firstFrameSeen={firstFrame} /></div>

  <!-- Transient toast (next-episode loading / errors). Snapshotted onto the video in Game mode. -->
  {#if $playerNotice}
    <div
      transition:fade={{ duration: gmMode ? 0 : 150 }}
      class="izumi-hud pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 border border-white/15 bg-black/80 font-medium text-white shadow-lg
        {gmMode ? 'rounded-2xl px-6 py-3 text-lg' : 'rounded-lg px-4 py-2 text-sm'}
        {p2pVisible ? (gmMode ? 'top-[4.5rem]' : 'top-14') : (gmMode ? 'top-8' : 'top-6')}"
    >{$playerNotice}</div>
  {/if}

  <!-- Hold-for-2× (hold Shift): the pill the Android hold gesture shows, under the toast. -->
  {#if heldSpeed}
    <div
      transition:fade={{ duration: gmMode ? 0 : 150 }}
      class="izumi-hud pointer-events-none absolute left-1/2 z-30 -translate-x-1/2 rounded-full bg-black/65 px-4 py-2 text-sm font-black text-white backdrop-blur {holdPillTop}"
    >2× speed</div>
  {/if}

  {#if $playerStatsOpen}<div class="izumi-hud"><StatsOverlay /></div>{/if}
  {#if !$pictureInPicture}<div class="izumi-hud"><PartyPresence floating /></div>{/if}

  <!-- Manual Skip button — shown when the current segment won't auto-skip (auto-skip
       off, or an OP/ED debut we intentionally don't auto-skip). Auto-hides after ~5s
       unless the controls are up. -->
  {#if showSkip && currentSeg}
    <button
      data-part="player.skip" data-kind={currentSeg.type}
      data-focusable data-theme-unthemed={gmMode || undefined} use:protectedSurface={gmMode}
      transition:fade={{ duration: gmMode ? 0 : 150 }}
      class="izumi-hud absolute z-10 font-bold
        {gmMode
          ? 'bottom-36 right-10 rounded-full bg-white px-8 py-3.5 text-2xl tracking-wide text-black shadow-[0_10px_32px_rgba(0,0,0,.45)]'
          : 'bottom-28 right-8 rounded-lg border border-white/20 bg-black/70 px-5 py-2.5 text-sm text-white transition hover:bg-black/90'}"
      onclick={(e) => { e.stopPropagation(); skipSegment() }}
    >
      {skipLabel}
    </button>
  {/if}

  <PluginSongCard kind={cardKind} />

  {#if pausedIdle}
    <PausedSummary media={$nowPlayingMedia?.media} episode={$nowPlayingMedia?.episode ?? np.episode ?? undefined} title={np.animeTitle || np.title} />
  {/if}

  {#if controlsVisible && $pictureInPicture}
    <div class="pointer-events-none absolute inset-0 flex flex-col justify-between bg-gradient-to-b from-black/70 via-transparent to-black/80 p-3 text-white">
      <div class="flex min-w-0 items-start gap-2">
        <div class="min-w-0 flex-1">
          <p class="truncate text-sm font-black">{np.animeTitle}</p>
          <p class="truncate text-xs text-white/65">{np.episode != null ? `Episode ${np.episode}` : np.title}</p>
        </div>
        <button data-focusable onclick={(event) => { event.stopPropagation(); togglePictureInPicture() }}
                class="pointer-events-auto grid size-8 place-items-center rounded-full bg-black/50" aria-label="Exit picture in picture">
          <PictureInPicture size={16} />
        </button>
        <button data-focusable onclick={(event) => { event.stopPropagation(); close() }}
                class="pointer-events-auto grid size-8 place-items-center rounded-full bg-black/50" aria-label="Close player">
          <X size={17} />
        </button>
      </div>
      <div class="flex items-center gap-3">
        <button data-focusable onclick={(event) => { event.stopPropagation(); cmd('cycle', ['pause']) }}
                class="pointer-events-auto grid size-10 shrink-0 place-items-center rounded-full bg-white text-black" aria-label={transportPaused ? 'Play' : 'Pause'}>
          <PlayPauseIcon paused={transportPaused} size={20} />
        </button>
        <div class="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-white/25">
          <div class="h-full bg-theme" style="width:{transportDur > 0 ? Math.min(100, transportPos / transportDur * 100) : 0}%"></div>
        </div>
        <span class="text-[0.65rem] tabular-nums text-white/70">{Math.floor(transportPos / 60)}:{String(Math.floor(transportPos % 60)).padStart(2, '0')}</span>
      </div>
    </div>
  {:else if controlsMounted || hudFadingOut}
    <!-- XWayland measures this bar for Rust's native 60Hz OSD. Native Wayland paints it live. -->
    <div class="izumi-hud" data-player-hud={gmMode ? undefined : ''} data-visible={controlsMounted || undefined} inert={!controlsMounted}
         class:opacity-0={(gmBitmapMode && gmDynamicOwnsChrome || quietDpadScrub) && !$playerSideSheetOpen}>
      <Controls pos={controlsPos} dur={transportDur} buffer={controlsBuffer} paused={transportPaused} {segments} {cmd} onclose={close} gm={gmMode} native={gmBitmapMode} ontoggleplay={togglePlayback} oneditsubtitles={() => (subtitleEditorOpen = true)} onscrubinput={scheduleGmDynamicOverlay} hideBack={hides('back')} hideTitle={hides('title')} />
    </div>
  {/if}

  <!-- Game mode: the ☰-button media menu (audio/subtitles/server). Mounted whenever in
       Game mode so it can catch the ☰ press; it renders its own overlay only while open. -->
  {#if gmMode}
    <TrackMenu {cmd} {pos} />
  {/if}

  <!-- Discussion panel: self-gates on `commentsOpen`. Keyed on the playing episode. -->
  {#if !$pictureInPicture}<div class="izumi-hud"><CommentsPanel /></div>{/if}

  {#if subtitleEditorOpen}
    <SubtitleEditor
      paused={paused && !gmPausedForMenu}
      command={cmd}
      getProperty={(name) => playerGetProperty(name)}
      position={dialogueBottom(effectiveSubtitle, subtitleTrack, $sessionSubtitleAdjustments, subtitleDefaults)}
      authoredPosition={dialogueBottom(effectiveSubtitle, subtitleTrack, { ...$sessionSubtitleAdjustments, position: null }, subtitleDefaults)}
      ass={subtitleTrack.ass}
      onpaint={gmBitmapMode ? bumpPlayerOverlay : undefined}
      onclose={() => { subtitleEditorOpen = false; poke() }}
    />
  {/if}
</div>
{#if docked && !pageFlow && dock.episodes === 'below' && dock.width < 100}
  <div class="min-w-0 flex-1 bg-background" aria-hidden="true"></div>
{/if}
{#if docked && !pageFlow && dock.episodes !== 'below'}
  <!-- Under the stage: the episode discussion (or a plain fill when the theme hides it). -->
  <div data-theme-surface="player-rail" class="izumi-player-under min-h-0 flex-1 border-t border-border bg-background">
    {#if dock.comments === 'below'}<CommentsPanel inline />{/if}
  </div>
{/if}
{#if columnFlow}
  <!-- Beside the rail: the discussion under the video at its full height, scrolling with it. It
       grows to the column's foot while short, like the fixed layout's panel. -->
  <div data-part="watch.block" data-block="comments" data-theme-surface="player-rail" class="izumi-player-under relative z-[21] grow border-t border-border bg-background">
    <CommentsPanel inline expand tiles={false} />
  </div>
{:else if pageFlow}
  <!-- The blocks under the video, in the theme's order, each above the stage's background shadow.
       Their menus open upward over the video, the way a site's player settings bar does. -->
  {#each dock.below as block (block)}
    <div data-part="watch.block" data-block={block} class="relative z-[21]">
      {#if block === 'toolbar'}<WatchToolbar items={dock.toolbar} />
      {:else if block === 'info'}<WatchInfo />
      {:else if block === 'episodes'}<DockEpisodes orientation="below" scroll={false} />
      {:else}<CommentsPanel inline expand />{/if}
    </div>
  {/each}
{/if}
</div>
{#if docked && (!pageFlow || columnFlow)}
  <aside data-slot="watch.rail" data-theme-surface="player-rail" class="izumi-player-rail flex min-h-0 min-w-0 flex-1 flex-col border-border bg-background {dock.episodes === 'below' ? 'w-full border-t' : 'h-full border-l'}">
    {#if dock.episodes === 'below'}
      <div class="min-h-0 flex-1 overflow-y-auto">
        {#each dock.below as block (block)}
          {#if block === 'toolbar'}<WatchToolbar items={dock.toolbar} menus="down" />
          {:else if block === 'info'}<div class="px-4"><WatchInfo /></div>
          {:else if block === 'episodes'}<DockEpisodes orientation="below" scroll={false} />
          {:else}<div class="h-[36rem] border-t border-border"><CommentsPanel inline /></div>{/if}
        {/each}
      </div>
    {:else}
      <DockEpisodes orientation="right" />
    {/if}
  </aside>
{/if}
</div>

<style>
  /* Game-mode menu stage (gm-freeze.ts): menus render live over the paused video's frozen frame,
     which already carries the dim (data-gm-scrim), so the menus' own backdrops stay clear and the
     paused picture reads through them. The HTML control bars belong to the moving video. */
  :global(html.gm-frozen [data-gm-menu-surface]) {
    background: transparent !important;
  }
  :global(html.gm-frozen [data-gm-bar]) {
    visibility: hidden;
  }
  /* Navigator's controls fade: opacity over 200 ms on its ease-out curve (`--ease-out`,
     cubic-bezier(.23,1,.32,1)), 100 ms under reduced motion. The bar fades in from its first frame. */
  :global([data-player-hud]) {
    transition: opacity 200ms cubic-bezier(.23, 1, .32, 1);
  }
  :global([data-player-hud]:not([data-visible])) {
    opacity: 0;
  }
  @starting-style {
    :global([data-player-hud]) {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    :global([data-player-hud]) {
      transition-duration: 100ms;
    }
  }
</style>
