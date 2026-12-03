<script lang="ts">
  // Touch-first UI for the embedded Android libmpv player. Portrait is a watch page with the
  // native SurfaceView aligned to a 16:9 viewport; landscape becomes an immersive player.
  // Reuses izumi's play/track/aniskip plumbing.
  //
  // Interaction model (see docs/superpowers/specs/2026-07-15-android-player-rebuild-design.md):
  //   left/right thirds  — double-tap seek (by the seek-duration setting), vertical swipe = brightness/volume
  //   center             — single tap toggles controls, hold = temporary 2× speed
  //   horizontal drag    — live scrub anywhere over the video
  // A pure recognizer (android-gestures.ts) classifies each pointer stream; this component wires
  // its verdicts to mpv/native calls.
  import { onMount, tick, untrack } from 'svelte'
  import { get } from 'svelte/store'
  import { goto } from '$app/navigation'
  import { addPluginListener, invoke, type PluginListener } from '@tauri-apps/api/core'
  import { fade } from 'svelte/transition'
  import {
    mpvState,
    androidMpvActive,
    androidMiniPlayer,
    androidMiniPull,
    mpvStop,
    mpvCommand,
    mpvGet,
    togglePause,
    setPaused,
    seekAbsolute,
    seekRelative,
    haptic,
    grabThumb,
    androidPipActive,
    androidGifStart,
    androidGifStop,
    androidGifAbort,
    getTracks,
    getChapterList,
    setAudioTrack,
    setSubTrack,
    setPlayerViewport,
    setPlayerFullscreen,
    setPlayerTransform,
    setAndroidAutoPip,
    setAndroidKeepScreenAwake,
    setAndroidMediaSession,
    setAndroidMediaHandler,
    type MpvTrack,
  } from '$lib/player/android-mpv'
  import {
    miniDockGeometry, miniPullTravel, miniPullProgress, miniPullTransform, miniDetailsShift,
    miniPullOutcome, miniDismissOutcome, releaseVelocity, velocityToProgress, stepSpring, springSettled,
    MINI_BAR_HEIGHT, BOTTOM_NAV_HEIGHT, type Rect as MiniRect,
  } from '$lib/player/mini-player'
  import {
    classifyDrag,
    fullscreenPullProgress,
    fullscreenPullTransform,
    shouldEnterFullscreen,
    miniPullRecognized,
    shouldDismissSheet,
    sheetGestureIntent,
    SHEET_SLOP_PX,
    needsExplicitPointerCapture,
    landscapeExitProgress,
    shouldExitFullscreen,
    MOVE_PX,
    HOLD_MS,
    DOUBLE_TAP_MS,
  } from '$lib/player/android-gestures'
  import { nowPlaying, nowPlayingMedia, nowPlayingStream, playerLoadId, streamPicker, connecting, debridCaching, commentsOpen, onlineSubCandidates, subtitleNotice, playerNotice, playbackRecovery, chapters as chapterStore } from '$lib/player/session'
  import { pickSubtitleTrackId, selectedAudioLang } from '$lib/player/track-policy'
  import { languagesForMedia } from '$lib/settings/catalog-languages'
  import { audioFilter } from '$lib/player/enhancements'
  import { activeChapterIndex, chapterRowLabel, sortChapters } from '$lib/player/chapters'
  import type { Chapter } from '$lib/player/chapter-skip'
  import { reportWatchPlayback } from '$lib/watch-together/client'
  import {
    autoSkip, skipPreviews, seekDuration, scrubThumbnails, openSubtitlesToken,
    subtitleStyleEnabled, subtitleOverrideScope, subtitleFont, subtitleBold, subtitleFontSize, subtitleTextColor,
    subtitleBorderColor, subtitleBorderSize, subtitleShadow, subtitlePosition, subtitleAssSnapshot,
    gifIncludeSubtitles, androidAutoPip, keepAwakeWhilePlaying,
    audioProcessing, sceneBookmarksEnabled,
    autoSelectSource, autoSelectCountdown, hideSpoilers,
  } from '$lib/settings/ui'
  import { banner, cover } from '$lib/anilist/media'
  import { MPV_SUBTITLE_DEFAULTS, TEXT_TRACK, dialogueBottom, readSubtitleDefaults, subtitleStyleProps, subtitleTrackFrom, type SubtitleTrack } from '$lib/player/subtitle-style'
  import { captureFromExtradata } from '$lib/player/ass-style-capture'
  import { savedSubtitleStyles, sessionSubtitleAdjustments, sessionSubtitleStyle, pickSessionSubtitleStyle, saveSubtitlePreset, saveSubtitleStyleFonts, effectiveSubtitleStyle, resetSubtitleSession, subtitlePresetSourceName } from '$lib/settings/subtitle-presets'
  import { bingeSource, oskOpen } from '$lib/player/session'
  import { seriesRatingPrompt } from '$lib/player/series-rating'
  import { navLayerOpen } from '$lib/nav/layers'
  import { themePresentation } from '$lib/themes/runtime'
  import { resolvePlayerControls } from '$lib/themes/presentation'
  import { loadEpisodeMeta, episodeName } from '$lib/player/episode-info'
  import type { EpMeta } from '$lib/anizip/types'
  import { SKIP_RETRY_MS, type Segment } from '$lib/stremio/aniskip'
  import { getMediaSkipSegments } from '$lib/stremio/skip-segments'
  import { mergeSkipSegments, segmentsFromChapters } from '$lib/player/chapter-skip'
  import { playNext, playPrev, playEpisode, playStream, finalizeAndroidWatch, searchOnlineSubtitles } from '$lib/stremio/play'
  import { serverSiblings, variantLabel, variantLabels } from '$lib/player/source-variants'
  import type { Stream } from '$lib/stremio/addon'
  import type { SubtitleCandidate } from '$lib/stremio/subtitles/types'
  import { candidateKey, candidateTitle, providerBadge, subtitleErrorNotice, downloadArgs } from './online-subs'
  import { stopDirectTorrentPlayback } from '$lib/player/direct-torrent'
  import { castSourceDecision, castSubtitleFormat, castSubtitleTitle, castTrackPreferences, tvCastSource } from '$lib/player/android-cast'
  import { castSkipSegments, companionMedia } from '$lib/companion/protocol'
  import {
    controlTizenReceiver,
    getTizenReceiverStatus,
    hasActiveTizenReceiverCast,
    setTizenReceiverRelayForeground,
    startTizenReceiverCast,
    stopTizenReceiverCast,
    subscribeTizenReceiverStatus,
    type TizenReceiverStatus,
  } from '$lib/player/tizen-receiver-cast'
  import { discoverCompanionReceivers, type DiscoveredCompanion } from '$lib/companion/client'
  import { BUFFER_SPINNER_DELAY_MS } from '$lib/player/overlay-loading'
  import { setAndroidRelatedHandler } from '$lib/player/android-watch-navigation'
  import ChevronLeft from '@lucide/svelte/icons/chevron-left'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import PlayPauseIcon from './PlayPauseIcon.svelte'
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw'
  import RotateCw from '@lucide/svelte/icons/rotate-cw'
  import SkipBack from '@lucide/svelte/icons/skip-back'
  import SkipForward from '@lucide/svelte/icons/skip-forward'
  import Lock from '@lucide/svelte/icons/lock'
  import Ratio from '@lucide/svelte/icons/ratio'
  import Layers from '@lucide/svelte/icons/layers'
  import List from '@lucide/svelte/icons/list'
  import Server from '@lucide/svelte/icons/server'
  import Film from '@lucide/svelte/icons/film'
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import Gauge from '@lucide/svelte/icons/gauge'
  import Captions from '@lucide/svelte/icons/captions'
  import Volume2 from '@lucide/svelte/icons/volume-2'
  import Cast from '@lucide/svelte/icons/cast'
  import Check from '@lucide/svelte/icons/check'
  import Settings from '@lucide/svelte/icons/settings'
  import Maximize from '@lucide/svelte/icons/maximize'
  import Minimize from '@lucide/svelte/icons/minimize'
  import P2PStatusOverlay from './P2PStatusOverlay.svelte'
  import BufferSpinner from './BufferSpinner.svelte'
  import SubtitleEditor from './SubtitleEditor.svelte'
  import PausedSummary from './PausedSummary.svelte'
  import { matchRememberedTrack, rememberSeriesTrack, rememberedSeriesTrack } from '$lib/player/track-preferences'
  import { addSceneBookmark } from '$lib/player/scene-bookmarks'
  import { incognito } from '$lib/stores/incognito'
  import { isAndroidTv } from '$lib/platform'

  let controlsShown = $state(true)
  let scrubbing = $state(false)
  let scrubPos = $state(0)
  let scrubOwner: 'bar' | 'surface' | null = null
  let scrubPointerId: number | null = null
  let locked = $state(false)
  let hideTimer: ReturnType<typeof setTimeout> | undefined
  let barEl: HTMLElement | undefined = $state()
  let barGesture: 'pending' | 'scrub' | 'fullscreen' | null = null
  let barPointerId: number | null = null
  let barStartSample = { x: 0, y: 0, t: 0 }
  let rootEl: HTMLElement | undefined = $state()
  let landscape = $state(false)
  let safeTop = $state(0)
  let safeRight = $state(0)
  let safeBottom = $state(0)
  let safeLeft = $state(0)
  let portraitVideoHeight: number | null = $state(null)
  let fullscreenPull = $state(0)
  let fullscreenPullDragging = $state(false)
  let pullDim = $state(0) // 0..1 page-dim/scale progress, drives the enlarge + details fade
  let pullScale = $state(1)
  let pullTranslateX = $state(0)
  let pullTranslateY = $state(0)
  let pullDetailsOffset = $state(0)
  let exitDrag = $state(0) // 0..1 landscape swipe-down-to-exit progress → dims the video
  let orientationForced = false
  let miniLayout = $state(false)
  let miniPull = $state(0)
  let miniPullDragging = $state(false)
  let miniCommitting = $state(false)
  /** The docked rectangle, inline-styled onto the frame so the settled layout IS the spring's last
   *  frame (computed by the same function, in the same units). */
  let miniDock = $state<MiniRect | null>(null)
  /** How far (px) the docked bar has been pulled down toward dismissal. */
  let miniDismiss = $state(0)
  const miniDismissOpacity = $derived(Math.max(0, 1 - miniDismiss / (MINI_BAR_HEIGHT * 1.5)))
  let miniSource: MiniRect = { left: 0, top: 0, width: 1, height: 1 }
  let miniTarget: MiniRect = { left: 0, top: 0, width: 1, height: 1 }
  let miniTravel = 1

  const pos = $derived(scrubbing ? scrubPos : $mpvState.pos)
  const dur = $derived($mpvState.dur)
  const paused = $derived($mpvState.paused)
  const atEof = $derived($mpvState.eof)
  // Depend on the four MEMOIZED booleans, never on `$mpvState` itself: the store emits a fresh
  // object per time-pos event (24-60Hz), so an effect reading it directly re-ran — and re-invoked
  // the native keep-awake command — once per video frame. The Kotlin side dispatches a window
  // relayout per call, so that was a main-looper-saturating relayout storm for entire episodes
  // (the "everything gets slower until force-quit" report). Deriveds only propagate on value
  // change, so this now fires on play/pause/EOF edges alone.
  // Deliberately NOT gated on `frameReady`: that goes false on every SEEK (event 20, restored by
  // playback-restart) and while a load buffers, so including it RELEASED the screen lock each time
  // the user scrubbed — handing the display timeout a window mid-episode. Seeking is not "stopped
  // watching". Pause and EOF are the honest edges, and both still release it.
  const activelyWatching = $derived($androidMpvActive && !paused && !atEof)
  $effect(() => {
    void setAndroidKeepScreenAwake($keepAwakeWhilePlaying && activelyWatching)
  })
  // One loading signal, mirroring the desktop overlay. `paused-for-cache` alone only catches a stall
  // during playback — seeking into unfetched data reports `seeking`/`core-idle` instead, plus our own
  // `seekBusy` for the window before the native command is even picked up. `core-idle` is ALSO true
  // whenever playback is merely paused, so it must never be read without the `!paused` guard.
  const stalled = $derived(
    !$mpvState.eof &&
      (!$mpvState.frameReady ||
        dur === 0 ||
        $mpvState.seekBusy ||
        $mpvState.seeking ||
        $mpvState.buffering ||
        (!paused && $mpvState.coreIdle)),
  )
  // Anti-flash: a seek that lands inside the cache resolves in a few frames, and blinking a spinner
  // for it looks broken. Pre-first-frame (no duration yet) there is nothing to flash over, so that
  // case shows immediately.
  const SPINNER_DELAY_MS = BUFFER_SPINNER_DELAY_MS
  // Automatic recovery counts as loading: a dead source's END_FILE clears `stalled` (eof), which
  // used to drop BOTH spinners while recoverPlaybackSource spent up to ~25s re-resolving — black
  // screen, no indicator, no message, then a different source appears. The notice toast below
  // carries the words; this keeps the motion.
  const recovering = $derived($playbackRecovery?.recovering === true && $playbackRecovery.media.id === $nowPlaying.id)
  let loading = $state(false)
  $effect(() => {
    if (!stalled) { loading = false; return }
    if (dur === 0) { loading = true; return }
    const t = setTimeout(() => (loading = true), SPINNER_DELAY_MS)
    return () => clearTimeout(t)
  })
  $effect(() => { reportWatchPlayback($mpvState.pos, $mpvState.dur, $mpvState.paused, $mpvState.buffering) })

  // Subtitle appearance. Same property set the desktop overlay pushes — Android simply never applied
  // it, so every control on Settings → Subtitles was inert here. Re-keyed on the loaded file as well
  // as on the settings themselves: the core is reused across episodes, but a fresh core (player
  // closed and reopened) starts from mpv's defaults.
  // A session style preset picked in the sheet wins over the settings until the player closes.
  // Styles are written in the selected track's own units (an ASS script's PlayResY), so the track is
  // re-read whenever mpv switches it and for every file.
  let subtitleTrack = $state<SubtitleTrack>(TEXT_TRACK)
  let subtitleDefaults = $state<Record<string, string>>({ ...MPV_SUBTITLE_DEFAULTS })
  let subtitleTrackRead = 0
  $effect(() => {
    void np.id, np.episode, $mpvState.sid
    const read = ++subtitleTrackRead
    void Promise.all([
      mpvGet('track-list').catch(() => '[]'),
      mpvGet('sub-ass-extradata').catch(() => ''),
    ]).then(([trackList, extradata]) => {
      if (read === subtitleTrackRead) subtitleTrack = subtitleTrackFrom(trackList, extradata)
    })
  })
  onMount(() => {
    void readSubtitleDefaults(async (name) => (await mpvGet(name)) ?? '').then((defaults) => { subtitleDefaults = defaults })
  })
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
  // Only send what changed (an unchanged override list would rebuild the subtitle renderer), and
  // everything again for each new file.
  const appliedSubtitleProps = new Map<string, string>()
  let appliedSubtitleLoad = -1
  $effect(() => {
    if ($playerLoadId !== appliedSubtitleLoad) {
      appliedSubtitleLoad = $playerLoadId
      appliedSubtitleProps.clear()
    }
    for (const [property, value] of subtitleStyleProps(effectiveSubtitle, subtitleTrack, $sessionSubtitleAdjustments, subtitleDefaults)) {
      if (appliedSubtitleProps.get(property) === value) continue
      appliedSubtitleProps.set(property, value)
      void mpvCommand(['set', property, value]).catch(() => {})
    }
  })
  const playedPct = $derived(dur > 0 ? Math.min(100, (pos / dur) * 100) : 0)
  const cachePct = $derived(dur > 0 ? Math.min(100, ($mpvState.cacheEnd / dur) * 100) : 0)

  const np = $derived($nowPlaying)
  const hasPrev = $derived(np.episode != null && np.episode > 1)
  // Gate on the AIRED count, exactly like the desktop controls: `np.total` is the PLANNED episode
  // count, so on a currently-airing show's newest episode `episode < total` kept Next enabled —
  // an enabled-looking button whose playNext guard then silently refused ("not greyed out" bug).
  const hasNext = $derived(np.episode != null && np.airedTotal != null && np.episode < np.airedTotal)

  // --- System integration: miniplayer on leave + lock-screen transport ---
  //
  // The notification/lock-screen control — including the scrubber the user drags to skim the
  // episode — is drawn by Android from a MediaSession the plugin owns, not by this component. All
  // that happens here is keeping the now-playing identity current and answering the two buttons
  // that need episode logic; play/pause and seek are served natively, so they still work in the
  // window where Android has frozen this WebView.
  const mediaArtwork = $derived(
    $nowPlayingMedia?.media.coverImage?.extraLarge ?? $nowPlayingMedia?.media.coverImage?.medium ?? null,
  )
  // TV launchers own the Home experience. A phone-style floating PiP would partially obscure the
  // next app, so only handheld Android follows the user's auto-PiP preference.
  $effect(() => { void setAndroidAutoPip($androidAutoPip && !$isAndroidTv) })
  $effect(() => {
    void setAndroidMediaSession({
      enabled: true,
      title: np.animeTitle || np.title || 'izumi',
      subtitle: np.episode != null
        ? `Episode ${np.episode}${np.total ? ` / ${np.total}` : ''}`
        : np.title,
      artwork: mediaArtwork,
      hasPrev,
      hasNext,
    })
  })

  // --- AniSkip OP/ED/recap segments + chapters ---
  let segments = $state<Segment[]>([])
  let chapters = $state<Chapter[]>([])
  // Seekbar ticks only need the times; the titles feed the sheet's Chapters page.
  const chapterTimes = $derived(chapters.map((c) => c.time))
  let segKey = ''
  let firstFrameSeen = $state(false)
  let autoSkipped = $state(new Set<number>())
  let autoSkipPending = $state(new Set<number>())
  let autoSkipFailed = $state(new Set<number>())
  const currentSeg = $derived(segments.find((s) => pos >= s.start && pos <= s.end) ?? null)
  // A preview sits after the ending, so auto-skipping it runs off the end of the episode. It opts in
  // separately; every other type follows the one auto-skip toggle.
  const willSkip = (segment: Segment) => $autoSkip && (segment.type !== 'preview' || $skipPreviews)
  // `$playerLoadId` is in the key because a dub/sub or alternate-server swap re-plays the SAME
  // media and episode from a different release: on media+episode alone the guard never fires, so
  // auto-skip stayed armed with the previous release's OP/ED windows (a jump mid-scene) and the
  // scrub cache kept serving frames decoded from a file that is no longer loaded. It bumps on
  // every file load, including the ones no other store can tell apart. (The desktop overlay also
  // folds in `spriteKey`; that store is only ever set on the desktop embed path, so on Android it
  // would contribute nothing that `playerLoadId` does not already carry.)
  //
  // It bumps at the TOP of playStream though — seconds before mpv is handed the replacement, and
  // the outgoing file keeps playing throughout the resolve. Acting on the announcement would fetch
  // AniSkip against the OUTGOING duration and read the OUTGOING file's chapter list, then never
  // re-run once the real duration arrived. So the reset waits for mpv to actually change files,
  // which mpvLoad signals by blanking its state: any change to `dur` (the 0 in between) is the
  // handover. Until then the still-playing file keeps its own segments and preview frames, which
  // are still the correct ones for what is on screen.
  let loadKey = ''
  let handoverDur: number | null = null
  function resetForNewFile() {
    firstFrameSeen = false
    segments = []
    chapters = []
    chapterStore.set([])
    autoSkipped = new Set()
    autoSkipPending = new Set()
    autoSkipFailed = new Set()
    thumbCache.clear() // new file → drop cached preview frames
  }
  $effect(() => {
    const key = `${$playerLoadId}:${np.malId}:${np.episode}`
    if (key !== loadKey) {
      // Nothing to wait for on the first load of this player session (mpv already holds that file)
      // or when the outgoing one never reported a duration to go stale.
      handoverDur = loadKey !== '' && dur > 0 ? dur : null
      loadKey = key
      if (handoverDur == null) resetForNewFile()
    }
    if (handoverDur != null) {
      if (dur === handoverDur) return
      handoverDur = null
      resetForNewFile()
    }
    if (dur > 0 && key !== segKey) {
      segKey = key
      void (async () => {
        // The stream's own markers need no lookup, so they show while AniSkip and IntroDB are asked.
        const own = get(nowPlayingStream).skip ?? []
        if (own.length) segments = own
        const [segs, chapterList] = await Promise.all([
          getMediaSkipSegments($nowPlayingMedia?.media, np.episode, dur, own),
          getChapterList().catch(() => []),
        ])
        if (key !== segKey) return
        chapters = sortChapters(chapterList)
        chapterStore.set(chapters)
        segments = mergeSkipSegments(segs, segmentsFromChapters(chapterList, dur))
        let skipResolved = segs.length > 0
        if (!skipResolved && np.malId && np.episode) {
          for (const delay of SKIP_RETRY_MS.slice(1)) {
            window.setTimeout(() => {
              if (key !== segKey || skipResolved) return
              void getMediaSkipSegments($nowPlayingMedia?.media, np.episode, dur).then((retry) => {
                if (key !== segKey || skipResolved || !retry.length) return
                skipResolved = true
                segments = mergeSkipSegments(retry, segmentsFromChapters(chapterList, dur))
              })
            }, delay)
          }
        }
      })()
    }
  })
  $effect(() => {
    if ($mpvState.frameReady) firstFrameSeen = true
  })
  let subtitlePolicyKey = ''
  $effect(() => {
    const key = segKey
    if (!firstFrameSeen || !key || subtitlePolicyKey === key) return
    subtitlePolicyKey = key
    void getTracks().then(async (list) => {
      if (key !== segKey) return
      const rememberedAudio = matchRememberedTrack(list.filter((track) => track.type === 'audio'), rememberedSeriesTrack(np.id, 'audio'))
      if (rememberedAudio) await setAudioTrack(rememberedAudio.id)
      const subPref = rememberedSeriesTrack(np.id, 'subtitle')
      const rememberedSub = matchRememberedTrack(list.filter((track) => track.type === 'sub'), subPref)
      if (rememberedSub === null) return setSubTrack('no')
      if (rememberedSub) return setSubTrack(rememberedSub.id)
      const languages = languagesForMedia(get(nowPlayingMedia)?.media)
      const id = pickSubtitleTrackId(list, selectedAudioLang(list) ?? languages.audio[0], languages.subtitle)
      if (id !== undefined) return setSubTrack(id)
    }).catch(() => {})
    const af = audioFilter(get(audioProcessing))
    void mpvCommand(['set', 'af', af || '']).catch(() => {})
  })
  $effect(() => {
    const af = audioFilter($audioProcessing)
    if (!firstFrameSeen) return
    void mpvCommand(['set', 'af', af || '']).catch(() => {})
  })
  $effect(() => {
    const seg = currentSeg
    if (
      !seg
      || !willSkip(seg)
      || autoSkipped.has(seg.start)
      || autoSkipPending.has(seg.start)
      || autoSkipFailed.has(seg.start)
    ) return
    const key = segKey
    autoSkipPending = new Set(autoSkipPending).add(seg.start)
    void seekAbsolute(seg.end + 0.5)
      .then(() => {
        if (key === segKey) autoSkipped = new Set(autoSkipped).add(seg.start)
      })
      .catch(() => {
        if (key === segKey) autoSkipFailed = new Set(autoSkipFailed).add(seg.start)
      })
      .finally(() => {
        if (key !== segKey) return
        const pending = new Set(autoSkipPending)
        pending.delete(seg.start)
        autoSkipPending = pending
      })
  })
  // Where an episode follows, the source's credits button goes on to it the way the Next button does;
  // every other segment's button seeks past the segment.
  const skipToNext = $derived(!!currentSeg?.credits && hasNext)
  function skipSegment() {
    if (skipToNext) void playNext(undefined, !paused)
    else if (currentSeg) void seekAbsolute(currentSeg.end + 0.5).catch(() => {})
  }

  // The manual Skip button shows for ~5s after entering a segment, then hides itself unless the
  // controls happen to be up — the same rule the desktop overlay follows. Without the timer the
  // button simply tracked `currentSeg`, and an ED band runs to the end of the episode, so it sat
  // pinned over the video for minutes with no way to dismiss it. Tapping to raise the controls
  // brings it back (that is the `controlsShown` arm below).
  let skipTimer = $state(false)
  let skipT: ReturnType<typeof setTimeout>
  const autoSkipCurrent = $derived(
    !!currentSeg
      && willSkip(currentSeg)
      && !autoSkipped.has(currentSeg.start)
      && !autoSkipFailed.has(currentSeg.start),
  )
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
  const showSkip = $derived(!!currentSeg && !autoSkipCurrent && (skipTimer || controlsShown))

  function fmt(s: number) {
    if (!isFinite(s) || s < 0) s = 0
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = Math.floor(s % 60)
    const mm = h > 0 ? m.toString().padStart(2, '0') : m.toString()
    return `${h > 0 ? h + ':' : ''}${mm}:${sec.toString().padStart(2, '0')}`
  }

  function armHide() { clearTimeout(hideTimer); if (!paused && !scrubbing) hideTimer = setTimeout(() => (controlsShown = false), $isAndroidTv ? 6500 : 3500) }
  // untrack: the handover effect calls this, and must not subscribe to the input counter it bumps.
  function showControls() { untrack(() => { inputTick++ }); controlsShown = true; armHide() }
  function toggleControls() {
    if (scrubbing) { controlsShown = true; return }
    controlsShown = !controlsShown
    if (controlsShown) armHide()
  }
  // Paused pins the controls up, except under the paused summary (theme API 6), which replaces them.
  $effect(() => { if (paused && !pausedIdle) { clearTimeout(hideTimer); controlsShown = true } else if (controlsShown) armHide() })

  function focusTvTransport() {
    requestAnimationFrame(() => {
      // Play first: a selector list matches in document order, which would land on the top bar's Back.
      ;(rootEl?.querySelector<HTMLElement>('[data-tv-primary]') ?? rootEl?.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true })
    })
  }

  function onTvKeydown(event: KeyboardEvent) {
    if (!$isAndroidTv || miniLayout) return

    if (event.key === 'Escape' || event.key === 'BrowserBack' || event.key === 'GoBack') {
      event.preventDefault()
      if (sheet) dismissSettings()
      else void close()
      return
    }

    if (event.key === 'MediaPlayPause'
        || (event.key === 'MediaPlay' && paused)
        || (event.key === 'MediaPause' && !paused)) {
      event.preventDefault()
      pressPause()
      showControls()
      focusTvTransport()
      return
    }

    // OK skips while the Skip prompt is up, as controller A does on desktop, instead of pausing.
    if (!controlsShown && event.key === 'Enter' && showSkip) {
      event.preventDefault()
      skipSegment()
      return
    }

    if (!controlsShown && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) {
      event.preventDefault()
      if (event.key === 'Enter') pressPause()
      else if (event.key === 'ArrowLeft') skip(-$seekDuration)
      else if (event.key === 'ArrowRight') skip($seekDuration)
      showControls()
      focusTvTransport()
      return
    }

    inputTick++
    if (controlsShown) armHide()
  }

  // Phone system Back reaches the player as a window Escape: MainActivity's back bridge runs the
  // layered Back pipeline (nav/back.ts), which closes the topmost trap inside [data-android-player]
  // that way. The video settings sheet is that trap while it is up and not already closing. TV keeps
  // onTvKeydown above.
  function onPhoneSheetKeydown(event: KeyboardEvent) {
    if ($isAndroidTv || miniLayout || !sheet || sheetClosing || event.defaultPrevented || event.key !== 'Escape') return
    event.preventDefault()
    dismissSettings()
  }
  // A component has one svelte:window element: TV remote keys first (unchanged), then the phone sheet.
  function onWindowKeydown(event: KeyboardEvent) {
    onTvKeydown(event)
    onPhoneSheetKeydown(event)
  }

  // --- Seek preview: move the UI thumb while dragging, then issue one exact seek on release ---
  // Bar geometry, measured once per scrub gesture. Reading getBoundingClientRect() on every
  // pointermove was a textbook read→write→read thrash: the move writes `scrubPos`, which drives the
  // thumb and bubble, and the NEXT move's measurement then forces a synchronous layout flush to
  // resolve it — 60-120 forced layouts a second mid-drag on the weakest devices we ship to.
  // Deliberately NOT populated on pointerdown: while `barGesture` is still 'pending' the move
  // handler can promote to the fullscreen-pull gesture, which itself mutates layout. Only cached
  // once the gesture is committed to 'scrub', where the bar is guaranteed to hold still.
  let barRect: { left: number; width: number } | null = null
  function measureBar() {
    const r = barEl?.getBoundingClientRect()
    barRect = r ? { left: r.left, width: r.width } : null
  }
  function fracFromX(clientX: number) {
    let r = barRect
    if (!r) {
      const b = barEl?.getBoundingClientRect()
      if (!b) return 0
      r = { left: b.left, width: b.width }
    }
    if (!r.width) return 0
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width))
  }
  function schedulePreview(sec: number) {
    scrubPos = Math.max(0, dur > 0 ? Math.min(dur, sec) : sec)
  }
  function clearScrub() {
    const owner = scrubOwner
    const pointerId = scrubPointerId
    scrubbing = false
    scrubOwner = null
    scrubPointerId = null
    if (pointerId == null) return
    const el = owner === 'bar' ? barEl : owner === 'surface' ? rootEl : null
    try { if (el?.hasPointerCapture(pointerId)) el.releasePointerCapture(pointerId) } catch { /* ignore */ }
  }
  function cancelScrub() {
    if (!scrubbing && scrubOwner == null) return
    clearScrub()
  }
  function beginScrub(owner: 'bar' | 'surface', pointerId: number, initialPos: number) {
    // A new gesture always invalidates an orphaned preview from a lost/cancelled pointer.
    cancelScrub()
    resetTapSequence()
    scrubOwner = owner
    scrubPointerId = pointerId
    scrubPos = Math.max(0, dur > 0 ? Math.min(dur, initialPos) : initialPos)
    scrubbing = true
    clearTimeout(hideTimer)
    controlsShown = true
  }
  function endScrub(owner: 'bar' | 'surface', pointerId: number) {
    if (!scrubbing || scrubOwner !== owner || scrubPointerId !== pointerId) return false
    const target = scrubPos
    clearScrub()
    void seekAbsolute(target).catch(() => {}) // state must clear even if the native command rejects
    return true
  }
  function onBarDown(e: PointerEvent) {
    if (!e.isPrimary) return
    e.stopPropagation()
    cancelScrub()
    resetTapSequence()
    barGesture = 'pending'
    barPointerId = e.pointerId
    barStartSample = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    const rect = rootEl?.getBoundingClientRect()
    pullPlayerTop = rect?.top ?? 0
    pullPlayerHeight = rect?.height ?? Math.round(window.innerWidth * 9 / 16)
    pullLastY = e.clientY
    pullLastTime = e.timeStamp
    pullVelocityY = 0
    clearTimeout(hideTimer)
    controlsShown = true
    barEl?.setPointerCapture(e.pointerId)
  }
  // The bar delays claiming the pointer until intent is clear. Horizontal movement/taps seek;
  // an upward pull from the bottom edge is handed to the portrait fullscreen gesture.
  function onBarMove(e: PointerEvent) {
    if (barPointerId !== e.pointerId) return
    e.stopPropagation()
    if (barGesture === 'pending') {
      const dx = e.clientX - barStartSample.x
      const dy = e.clientY - barStartSample.y
      if (Math.abs(dx) < MOVE_PX && Math.abs(dy) < MOVE_PX) return
      if (!landscape && dy < -MOVE_PX && Math.abs(dy) > Math.abs(dx)) {
        barGesture = 'fullscreen'
        fullscreenPullDragging = true
        controlsShown = false // clean video while it zooms toward fullscreen
        startSample = barStartSample
        updateFullscreenPull(e)
        return
      }
      barGesture = 'scrub'
      measureBar() // committed to scrubbing — the bar can't move from here, so cache its geometry
      beginScrub('bar', e.pointerId, fracFromX(barStartSample.x) * dur)
    }
    if (barGesture === 'scrub') {
      schedulePreview(fracFromX(e.clientX) * dur)
    } else if (barGesture === 'fullscreen') {
      updateFullscreenPull(e)
    }
  }
  function onBarUp(e: PointerEvent) {
    if (barPointerId !== e.pointerId) return
    e.stopPropagation()
    barPointerId = null
    if (barGesture === 'pending') {
      beginScrub('bar', e.pointerId, fracFromX(e.clientX) * dur)
      endScrub('bar', e.pointerId)
      armHide()
    } else if (barGesture === 'scrub') {
      if (endScrub('bar', e.pointerId)) armHide()
    } else if (barGesture === 'fullscreen') {
      fullscreenPullDragging = false
      if (shouldEnterFullscreen(fullscreenPull, pullVelocityY)) void enterFullscreen()
      else { resetFullscreenPull(); armHide() }
    }
    barGesture = null
    barRect = null // next gesture re-measures; the bar moves with rotation and fullscreen changes
    try { if (barEl?.hasPointerCapture(e.pointerId)) barEl.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
  }
  function onBarCancel(e: PointerEvent) {
    if (barPointerId !== e.pointerId) return
    e.stopPropagation()
    barPointerId = null
    if (barGesture === 'scrub') cancelScrub()
    if (barGesture === 'fullscreen') resetFullscreenPull()
    barGesture = null
    armHide()
    try { if (barEl?.hasPointerCapture(e.pointerId)) barEl.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
  }
  /** `lostpointercapture` BUBBLES, and touch/pen pointers are IMPLICITLY captured by whichever
   *  descendant the gesture started on. So a child handing its implicit capture over — which is
   *  exactly what happens when one of these surfaces calls setPointerCapture on itself — bubbles up
   *  looking identical to the gesture being cancelled out from under us. Only an element losing its
   *  OWN capture means that. Without this check a drag dies before its first rendered frame, which
   *  is what made the settings sheet impossible to pull down on a phone while it worked under a
   *  mouse (a mouse has no implicit capture, so nothing was ever handed over). */
  const isOwnCaptureLoss = (e: PointerEvent) => e.target === e.currentTarget
  function onBarLostCapture(e: PointerEvent) {
    if (isOwnCaptureLoss(e) && barPointerId === e.pointerId) onBarCancel(e)
  }

  function skip(delta: number) {
    cancelScrub()
    resetTapSequence()
    const target = Math.max(0, $mpvState.pos + delta)
    void seekAbsolute(dur > 0 ? Math.min(dur, target) : target)
  }
  function restart() {
    cancelScrub()
    resetTapSequence()
    void seekAbsolute(0)
  }
  function pressPause() {
    // A stream that never produced a frame has nothing to pause — and pausing it anyway disarms
    // the recovery watchdog (it deliberately holds off while "paused"), which was one of the
    // "black screen until I toggle pause/play" reports: the toggle was the accidental UN-pause
    // that re-armed the watchdog. The spinner renders inside this button, so a poke at the
    // spinner used to be exactly this dead pause.
    if (!$mpvState.frameReady && $mpvState.dur === 0) return
    cancelScrub(); resetTapSequence(); void togglePause()
  }

  // --- Ghost-click suppression -------------------------------------------------------------
  // The tap that SHOWS the controls mounts the transport buttons under the finger, and Android's
  // WebView then dispatches its synthesized compat click against the NEW DOM at those coordinates
  // — pausing/seeking from a tap that was only meant to reveal the chrome. A real button press is
  // distinguishable: its own pointerdown lands on the button; the ghost's pointerdown landed on
  // the bare video surface before the button existed. Suppress clicks whose pointerdown did not
  // start inside a button.
  // Auto-clear the transient toast (mirrors the desktop overlay's behavior).
  $effect(() => {
    if (!$playerNotice) return
    const t = setTimeout(() => playerNotice.set(''), 3500)
    return () => clearTimeout(t)
  })

  let downWasOnButton = false
  function noteDownTarget(e: PointerEvent) {
    downWasOnButton = !!(e.target as Element | null)?.closest?.('button')
  }
  // Every touch on the video restarts the paused-summary wait. A touch while the summary shows only
  // takes it away and brings the controls back: it never reaches the tap, seek or drag handlers.
  function onFrameDownCapture(e: PointerEvent) {
    noteDownTarget(e)
    if (!pausedIdle) { inputTick++; return }
    e.stopPropagation()
    showControls()
  }
  function suppressGhostClick(e: MouseEvent) {
    if (!downWasOnButton && (e.target as Element | null)?.closest?.('button')) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  // --- Scrub thumbnail preview (debounced + cached, best-effort; falls back to the time bubble) ---
  let thumbUrl = $state<string | null>(null)
  let thumbDebounce: ReturnType<typeof setTimeout> | undefined
  const thumbCache = new Map<number, string | null>()
  const THUMB_BUCKET = 10 // seconds per cached frame
  function requestThumb(sec: number) {
    if (!$scrubThumbnails || dur <= 0) { thumbUrl = null; return }
    const bucket = Math.floor(sec / THUMB_BUCKET)
    if (thumbCache.has(bucket)) { thumbUrl = thumbCache.get(bucket) ?? null; return }
    clearTimeout(thumbDebounce)
    thumbDebounce = setTimeout(async () => {
      const url = await grabThumb(bucket * THUMB_BUCKET)
      thumbCache.set(bucket, url)
      if (scrubbing) thumbUrl = url
    }, 150)
  }
  $effect(() => { if (scrubbing) requestThumb(scrubPos); else thumbUrl = null })

  // --- Tap → controls toggle / YouTube-style sticky double-tap seek ---
  // A double-tap on a side enters "seek mode"; while it stays open (SEEK_MODE_MS after the last tap)
  // every FURTHER single tap on that side adds another step (10 → 20 → 30…) — you don't re-double-tap.
  // Tapping the other side reverses. A lone side tap toggles controls immediately; the pairing timer
  // only decides whether a following tap should seek, so normal show/hide interactions never feel late.
  // Every recognized seek tap is applied immediately; the visual total remains until seek mode closes.
  const SEEK_MODE_MS = 650 // seek mode stays open this long after the last tap (DoubleTapPlayerView default)
  let seekFlash = $state<{ side: 'l' | 'r'; amt: number } | null>(null)
  let seekActive = false
  let seekSide: 'l' | 'r' | null = null
  let pendingToggle: ReturnType<typeof setTimeout> | undefined
  let firstTapSide: 'l' | 'r' | null = null
  let seekModeTimer: ReturnType<typeof setTimeout> | undefined

  function endSeekMode() {
    seekActive = false; seekSide = null; seekFlash = null
  }
  function resetTapSequence() {
    clearTimeout(pendingToggle); pendingToggle = undefined; firstTapSide = null
    clearTimeout(seekModeTimer); seekModeTimer = undefined
    endSeekMode()
  }
  function armSeekTimer() {
    clearTimeout(seekModeTimer); seekModeTimer = setTimeout(endSeekMode, SEEK_MODE_MS)
  }
  // One seek "tap" while in (or entering) seek mode: accumulate on the same side, reverse on the other.
  function bumpSeek(side: 'l' | 'r') {
    const step = $seekDuration
    // The first tap may have revealed the chrome before the second one established a double-tap.
    // Once this is a seek sequence, keep the video clear through every accumulating tap.
    clearTimeout(hideTimer)
    controlsShown = false
    if (!seekActive || seekSide !== side) {
      seekActive = true; seekSide = side; seekFlash = { side, amt: step }
    } else {
      seekFlash = { side, amt: (seekFlash?.amt ?? 0) + step }
    }
    void seekRelative(side === 'r' ? step : -step)
    haptic(15)
    armSeekTimer()
  }
  function onTap(e: PointerEvent) {
    if (locked) { showLockToggle(); return }
    const w = window.innerWidth
    const side: 'l' | 'c' | 'r' = e.clientX < w / 3 ? 'l' : e.clientX > (2 * w) / 3 ? 'r' : 'c'
    if (side === 'c') { clearTimeout(pendingToggle); pendingToggle = undefined; firstTapSide = null; toggleControls(); return }
    if (seekActive) { bumpSeek(side); return } // already seeking → each single tap keeps accumulating
    if (pendingToggle && firstTapSide === side) { // second tap of a pair → enter seek mode
      clearTimeout(pendingToggle); pendingToggle = undefined; firstTapSide = null
      bumpSeek(side)
    } else { // first side tap → respond now while keeping a short pairing window for seek
      clearTimeout(pendingToggle); firstTapSide = side
      toggleControls()
      pendingToggle = setTimeout(() => { pendingToggle = undefined; firstTapSide = null }, DOUBLE_TAP_MS)
    }
  }

  // --- Whole-surface gesture layer: tap / double-tap / swipe brightness+volume / hold-2× / scrub ---
  type GestureKind = 'scrub' | 'fullscreen' | 'minimize' | 'exit' | 'brightness' | 'volume' | 'hold' | 'none' | null
  let gesture = $state<GestureKind>(null)
  let startSample = { x: 0, y: 0, t: 0 }
  let scrubStartPos = 0
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let heldSpeed = $state(false)
  let rootPointerId: number | null = null
  let pullPlayerTop = 0
  let pullPlayerHeight = 0
  let pullLastY = 0
  let pullLastTime = 0
  let pullVelocityY = 0
  let pullTransformTask: Promise<void> | null = null
  let pullTransformGeneration = 0
  let pendingPullTransform: { scale: number; tx: number; ty: number; floating: boolean; generation: number } | null = null
  let pullAnimFrame = 0
  let exitAnimFrame = 0
  const VIDEO_SCRUB_SPAN = 90 // seconds spanned by a full-width horizontal drag over the video
  // Coalesced native-surface transform: only the latest (scale, translate) is ever in flight, so a
  // fast drag never floods the IPC bridge. Unlike a viewport resize this is a cheap compositor op.
  function queuePullTransform(scale: number, tyCssPx: number, txCssPx = 0, floating = false) {
    const dpr = window.devicePixelRatio || 1
    pendingPullTransform = {
      scale,
      tx: Math.round(txCssPx * dpr),
      ty: Math.round(tyCssPx * dpr),
      floating,
      generation: pullTransformGeneration,
    }
    if (pullTransformTask) return
    const task = (async () => {
      while (pendingPullTransform != null) {
        const t = pendingPullTransform
        pendingPullTransform = null
        if (t.generation !== pullTransformGeneration) continue
        await setPlayerTransform(t.scale, t.ty, t.tx, t.floating).catch(() => {})
      }
    })()
    pullTransformTask = task
    void task.finally(() => { if (pullTransformTask === task) pullTransformTask = null })
  }

  /** Invalidate unsent drag frames and wait for the one IPC already in flight. Viewport/PiP then
   *  becomes the final native layout write instead of an old scale arriving one frame later. */
  async function drainPullTransforms() {
    pullTransformGeneration++
    pendingPullTransform = null
    await pullTransformTask?.catch(() => {})
  }

  // Move the native clipped container and its HTML control frame with identical geometry. YouTube's
  // gesture enlarges the player rectangle modestly; the big transition happens on rotation after
  // release. A surface-only 1.6× zoom is what made the old animation crop and escape the player.
  function applyPull(progress: number) {
    pullDim = progress
    const transform = fullscreenPullTransform(progress, pullPlayerHeight)
    pullScale = transform.scale
    pullTranslateY = transform.translateY
    // Scaling around the player's centre grows its lower edge. Move the watch page by exactly that
    // overlap so the player remains a rectangle in layout instead of ghosting through page content.
    pullDetailsOffset = Math.max(0, pullPlayerHeight * (transform.scale - 1) / 2 + transform.translateY)
    queuePullTransform(transform.scale, transform.translateY)
  }

  // Ease the pull to a target progress (used for the spring-back on cancel).
  function animatePullTo(from: number, to: number) {
    cancelAnimationFrame(pullAnimFrame)
    let startTs = 0
    const DUR = 200
    const step = (ts: number) => {
      if (!startTs) startTs = ts
      const k = Math.min(1, (ts - startTs) / DUR)
      const eased = 1 - Math.pow(1 - k, 3) // easeOutCubic
      applyPull(from + (to - from) * eased)
      if (k < 1) pullAnimFrame = requestAnimationFrame(step)
    }
    pullAnimFrame = requestAnimationFrame(step)
  }

  function updateFullscreenPull(e: PointerEvent) {
    cancelAnimationFrame(pullAnimFrame)
    const dt = Math.max(1, e.timeStamp - pullLastTime)
    const velocity = (e.clientY - pullLastY) / dt
    pullVelocityY = pullVelocityY * 0.65 + velocity * 0.35
    pullLastY = e.clientY
    pullLastTime = e.timeStamp
    fullscreenPull = fullscreenPullProgress(
      startSample,
      { x: e.clientX, y: e.clientY, t: e.timeStamp },
      pullPlayerTop,
      pullPlayerHeight,
    )
    applyPull(fullscreenPull)
  }

  function resetFullscreenPull() {
    fullscreenPullDragging = false
    const from = fullscreenPull
    fullscreenPull = 0
    animatePullTo(from, 0) // eases scale/lift/dim back to the resting 16:9 box
  }

  // --- In-app mini-player: YouTube-style direct manipulation ---
  // The video is a sheet the finger holds: its centre moves with the finger 1:1 for the whole trip
  // from the resting portrait band to the dock, shrinking in proportion, and the watch page
  // underneath travels and fades with it. Release hands the finger's velocity to a spring
  // (mini-player.ts), so a fling lands fast and a gentle release settles gently. Geometry is CSS
  // px, computed once per trip from the same numbers the docked layout is inline-styled with, so
  // the transform's last frame and the settled layout are the same pixels.
  function safeAreaBottomCss(): number {
    const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-area-inset-bottom'))
    return Number.isFinite(value) ? value : 0
  }
  // The bar rests on the bottom navigation, whose reserved height a theme can change
  // (`--theme-bottom-nav`, published by theme.ts); the stock bar keeps the 4rem default.
  function bottomNavCss(): number {
    const value = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--theme-bottom-nav'))
    return Number.isFinite(value) && value > 0 ? value : BOTTOM_NAV_HEIGHT
  }
  function dockRect(): MiniRect {
    return miniDockGeometry({ width: window.innerWidth, height: window.innerHeight }, safeAreaBottomCss(), bottomNavCss())
  }
  function restingRect(): MiniRect {
    const height = portraitVideoHeight ?? Math.round(window.innerWidth * 9 / 16)
    return { left: 0, top: safeTop, width: window.innerWidth, height }
  }
  function beginMiniTrip(source: MiniRect) {
    miniSource = source
    miniTarget = miniDock ?? dockRect()
    miniTravel = miniPullTravel(miniSource, miniTarget)
  }

  /** Put the DOM frame, the watch page underneath and (coalesced) the native surface at `progress`. */
  function applyMiniPull(progress: number, native = true) {
    const p = Math.max(0, Math.min(1, progress))
    const t = miniPullTransform(p, miniSource, miniTarget)
    miniPull = p
    pullScale = t.scale
    pullTranslateX = t.tx
    pullTranslateY = t.ty
    pullDim = p
    pullDetailsOffset = 0
    androidMiniPull.set({ progress: p, shiftY: miniDetailsShift(p, miniSource, miniTarget) })
    // Once browse is visible the native surface must move above the WebView or its cards cover the
    // video during the drag. The identity frame at p=0 lowers it again after a cancelled pull.
    if (native) queuePullTransform(t.scale, t.ty, t.tx, p > 0)
  }

  function trackVelocity(e: PointerEvent) {
    const dt = Math.max(1, e.timeStamp - pullLastTime)
    const velocity = (e.clientY - pullLastY) / dt
    pullVelocityY = pullVelocityY * 0.65 + velocity * 0.35
    pullLastY = e.clientY
    pullLastTime = e.timeStamp
  }

  function updateMiniPull(e: PointerEvent) {
    cancelAnimationFrame(pullAnimFrame)
    trackVelocity(e)
    applyMiniPull(miniPullProgress(e.clientY - startSample.y, miniTravel))
  }

  /** Spring the sheet to `to`, carrying the finger's velocity, then `done`. */
  function springMiniTo(from: number, to: number, velocity: number, done?: () => void) {
    cancelAnimationFrame(pullAnimFrame)
    let state = { x: from, v: velocity }
    let last = 0
    const step = (ts: number) => {
      const dt = last ? ts - last : 16
      last = ts
      state = stepSpring(state, to, dt)
      if (springSettled(state, to)) { applyMiniPull(to); done?.(); return }
      applyMiniPull(state.x)
      pullAnimFrame = requestAnimationFrame(step)
    }
    pullAnimFrame = requestAnimationFrame(step)
  }

  /** The finger's velocity at lift-off, zero when it rested first (a pause is not a throw). */
  const liftVelocity = () => releaseVelocity(pullVelocityY, performance.now() - pullLastTime)

  function undockMiniPlayer(velocityPxPerMs = 0) {
    miniPullDragging = false
    miniCommitting = true
    springMiniTo(miniPull, 0, velocityToProgress(velocityPxPerMs, miniTravel), () => {
      miniCommitting = false
      androidMiniPlayer.set(false)
      androidMiniPull.set({ progress: 0, shiftY: 0 })
      armHide()
    })
  }

  async function settleMiniPlayer() {
    miniPullDragging = false
    controlsShown = false
    sheet = null
    commentsOpen.set(false)
    miniDock = miniTarget
    miniDismiss = 0
    miniLayout = true
    await tick()
    // The layout write resizes the native surface down to the docked rectangle (cheaper to keep
    // rendering while browsing) — on the very pixels the transform already had it on.
    await syncViewport()
    miniCommitting = false
  }

  /** Commit the collapse over whatever page the viewer came from — the series page, a search —
   *  which has been visible under the sheet since the pull was recognized. That is YouTube's
   *  rule; the old navigation to Home mounted a whole new page in the middle of the animation. */
  function dockMiniPlayer(velocityPxPerMs = 0) {
    miniPullDragging = false
    miniCommitting = true
    androidMiniPlayer.set(true)
    springMiniTo(miniPull, 1, velocityToProgress(velocityPxPerMs, miniTravel), () => { void settleMiniPlayer() })
  }

  /** The portrait top-bar chevron: like YouTube's, it minimizes rather than stops. */
  function minimizeFromButton() {
    if (landscape || miniLayout || miniCommitting) return
    cancelScrub()
    resetTapSequence()
    const rect = rootEl?.getBoundingClientRect()
    beginMiniTrip({
      left: 0, top: rect?.top ?? safeTop, width: window.innerWidth,
      height: rect?.height ?? Math.round(window.innerWidth * 9 / 16),
    })
    controlsShown = false
    miniPull = 0
    dockMiniPlayer(0.9) // a nudge so the spring does not sit still for its first frames
  }

  /** Leave the docked layout for the transform that describes the same rectangle, then put the
   *  native surface back on its full portrait layout ALREADY scaled and translated onto the dock in
   *  one native write — so an expanding player never flashes full-size between the two. */
  let expandPreparing = false
  async function prepareExpand() {
    if (!miniLayout || expandPreparing) return
    miniCommitting = true
    expandPreparing = true
    beginMiniTrip(restingRect())
    pullPlayerTop = miniSource.top
    pullPlayerHeight = miniSource.height
    const t = miniPullTransform(1, miniSource, miniTarget)
    const dpr = window.devicePixelRatio || 1
    miniLayout = false
    miniDock = null
    applyMiniPull(1, false)
    await tick()
    await drainPullTransforms()
    viewportGeneration++ // an in-flight resize sync must not reset the pull state under us
    try {
      await setPlayerViewport(0, miniSource.height * dpr, false, 0, 0, true, {
        scale: t.scale, translateX: t.tx * dpr, translateY: t.ty * dpr,
      })
    } finally {
      expandPreparing = false
    }
  }

  function finishExpand() {
    miniCommitting = false
    androidMiniPlayer.set(false)
    androidMiniPull.set({ progress: 0, shiftY: 0 })
    void syncViewport().then(() => showControls())
  }

  async function expandFromMini(velocityPxPerMs = 0) {
    if (!miniLayout || miniCommitting) return
    await prepareExpand()
    springMiniTo(1, 0, velocityToProgress(velocityPxPerMs, miniTravel), finishExpand)
  }

  /** Someone else cleared the mini flag (play.ts starts every fresh play with it false — e.g. an
   *  episode tapped on the page behind the bar). Drop the docked layout at once, no animation:
   *  the new episode's watch page is already taking over. */
  $effect(() => {
    if ($androidMiniPlayer || !miniLayout || !$androidMpvActive || closing) return
    cancelAnimationFrame(pullAnimFrame)
    cancelAnimationFrame(dismissFrame)
    miniLayout = false
    miniDock = null
    miniCommitting = false
    miniDismiss = 0
    miniPull = 0; pullDim = 0; pullScale = 1; pullTranslateX = 0; pullTranslateY = 0
    androidMiniPull.set({ progress: 0, shiftY: 0 })
    void syncViewport()
  })

  // --- Docked bar gestures: a swipe up expands (the same sheet in reverse), a swipe down
  // dismisses, a tap on the video or the title expands. ---
  let dockPointerId: number | null = null
  let dockGesture: 'expand' | 'dismiss' | null = null
  let dockStart = { x: 0, y: 0 }
  let dockDragged = false
  let dismissFrame = 0
  function onDockDown(e: PointerEvent) {
    if (!e.isPrimary || dockPointerId != null || miniCommitting) return
    dockPointerId = e.pointerId
    dockGesture = null
    dockDragged = false
    dockStart = { x: e.clientX, y: e.clientY }
    pullLastY = e.clientY; pullLastTime = e.timeStamp; pullVelocityY = 0
    if (needsExplicitPointerCapture(e.pointerType)) (e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
  }
  function onDockMove(e: PointerEvent) {
    if (dockPointerId !== e.pointerId) return
    const dy = e.clientY - dockStart.y
    const dx = e.clientX - dockStart.x
    if (dockGesture === null) {
      if (Math.abs(dy) < SHEET_SLOP_PX || Math.abs(dy) <= Math.abs(dx)) return
      dockDragged = true
      if (dy < 0) { dockGesture = 'expand'; void prepareExpand() }
      else dockGesture = 'dismiss'
    }
    trackVelocity(e)
    if (dockGesture === 'expand') {
      // Until the native surface is back on its full layout (prepareExpand's one write), a queued
      // transform would land BEFORE that write and be overridden by it — a visible hop. The finger
      // is measured from its start, so the sheet catches up on the first move after.
      if (expandPreparing) return
      applyMiniPull(1 - miniPullProgress(-dy, miniTravel, SHEET_SLOP_PX))
    } else {
      miniDismiss = Math.max(0, dy - SHEET_SLOP_PX)
      queuePullTransform(1, miniDismiss, 0, true)
    }
  }
  function onDockUp(e: PointerEvent) {
    if (dockPointerId !== e.pointerId) return
    dockPointerId = null
    const velocity = liftVelocity()
    if (dockGesture === 'expand') {
      // The collapse rule mirrored: a downward fling re-docks, an upward one (or most of the trip) expands.
      if (miniPullOutcome(miniPull, velocity) === 'dock') {
        springMiniTo(miniPull, 1, velocityToProgress(velocity, miniTravel), () => { void settleMiniPlayer() })
      } else {
        springMiniTo(miniPull, 0, velocityToProgress(velocity, miniTravel), finishExpand)
      }
    } else if (dockGesture === 'dismiss') {
      if (miniDismissOutcome(miniDismiss, velocity) === 'close') void dismissMiniPlayer()
      else springDismissTo(0)
    } else if (!dockDragged && !(e.target instanceof Element && e.target.closest('button'))) {
      void expandFromMini()
    }
    dockGesture = null
    try { (e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
  }
  function onDockCancel(e: PointerEvent) {
    if (dockPointerId !== e.pointerId) return
    dockPointerId = null
    if (dockGesture === 'expand') springMiniTo(miniPull, 1, 0, () => { void settleMiniPlayer() })
    else if (dockGesture === 'dismiss') springDismissTo(0)
    dockGesture = null
  }
  function onDockLostCapture(e: PointerEvent) {
    if (isOwnCaptureLoss(e) && dockPointerId === e.pointerId) onDockCancel(e)
  }
  /** A drag must not also fire the click of whatever button the finger lifted on. */
  function onDockClickCapture(e: MouseEvent) {
    if (dockDragged) { e.stopPropagation(); e.preventDefault(); dockDragged = false }
  }
  function springDismissTo(to: number, done?: () => void) {
    cancelAnimationFrame(dismissFrame)
    let state = { x: miniDismiss, v: 0 }
    let last = 0
    const step = (ts: number) => {
      const dt = last ? ts - last : 16
      last = ts
      state = stepSpring(state, to, dt)
      const settled = springSettled(state, to, 0.5)
      miniDismiss = settled ? to : Math.max(0, state.x)
      queuePullTransform(1, miniDismiss, 0, true)
      if (settled) { done?.(); return }
      dismissFrame = requestAnimationFrame(step)
    }
    dismissFrame = requestAnimationFrame(step)
  }
  async function dismissMiniPlayer() {
    // Slide the bar the rest of the way off before stopping: closing mid-air reads as a crash.
    await new Promise<void>((resolve) => springDismissTo((miniDock?.height ?? MINI_BAR_HEIGHT) + 96, resolve))
    await close()
  }

  // Landscape swipe-DOWN to exit fullscreen — mirror of the pull-up. Dims the video as the finger
  // drags, commits to portrait past a threshold/fling, springs back otherwise. A pure DOM dim (no
  // native surface transform) so it can't interact badly with the landscape→portrait rotation.
  function updateExitDrag(e: PointerEvent) {
    cancelAnimationFrame(exitAnimFrame)
    const dt = Math.max(1, e.timeStamp - pullLastTime)
    const velocity = (e.clientY - pullLastY) / dt
    pullVelocityY = pullVelocityY * 0.65 + velocity * 0.35
    pullLastY = e.clientY
    pullLastTime = e.timeStamp
    exitDrag = landscapeExitProgress(
      startSample,
      { x: e.clientX, y: e.clientY, t: e.timeStamp },
      window.innerHeight,
    )
  }

  function animateExitTo(from: number, to: number) {
    cancelAnimationFrame(exitAnimFrame)
    let startTs = 0
    const DUR = 200
    const step = (ts: number) => {
      if (!startTs) startTs = ts
      const k = Math.min(1, (ts - startTs) / DUR)
      const eased = 1 - Math.pow(1 - k, 3)
      exitDrag = from + (to - from) * eased
      if (k < 1) exitAnimFrame = requestAnimationFrame(step)
    }
    exitAnimFrame = requestAnimationFrame(step)
  }

  function resetExitDrag() {
    animateExitTo(exitDrag, 0)
  }

  async function enterFullscreen() {
    cancelAnimationFrame(pullAnimFrame)
    orientationForced = true
    controlsShown = false
    // Let the pull zoom ride the rotation into fullscreen instead of un-zooming first (that reads as
    // a hiccup). The orientation change runs syncViewport → viewport(), which resets the surface to
    // identity as it fills the screen; pullDim is likewise zeroed there once landscape settles.
    try {
      await setPlayerFullscreen(true)
    } catch {
      orientationForced = false
      resetFullscreenPull()
      flashToast('Could not enter fullscreen')
    }
  }

  async function exitAndroidFullscreen() {
    orientationForced = false
    await setPlayerFullscreen(false).catch(() => {})
    showControls()
  }

  function toggleAndroidFullscreen() {
    cancelScrub()
    resetTapSequence()
    if (landscape) void exitAndroidFullscreen()
    else void enterFullscreen()
  }

  function onRootDown(e: PointerEvent) {
    // NOTE: deliberately does not bail on `locked`. Bailing here meant onRootUp never ran, so
    // onTap never ran, so onTap's `if (locked) showLockToggle()` branch was dead code — and in
    // landscape immersive there is no top bar, no chevron and no other way back, making the lock a
    // one-way trap that could only be escaped by force-quitting (losing the unfinalized position).
    if (miniLayout) { onDockDown(e); return }
    if (!e.isPrimary || rootPointerId != null) return
    // Blank areas of visible chrome are still part of the video gesture surface. Actual controls
    // remain ordinary taps, so a pull-up can begin beside them without stealing a button press.
    const target = e.target
    if (target instanceof Element && target.closest('button, a, input, select, textarea, [role="slider"]')) return
    cancelScrub()
    rootPointerId = e.pointerId
    rootEl?.setPointerCapture?.(e.pointerId)
    startSample = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    const rect = rootEl?.getBoundingClientRect()
    pullPlayerTop = rect?.top ?? 0
    pullPlayerHeight = rect?.height ?? Math.round(window.innerWidth * 9 / 16)
    pullLastY = e.clientY
    pullLastTime = e.timeStamp
    pullVelocityY = 0
    gesture = null
    // Locked = taps only (to reveal the unlock button). onRootMove already early-returns on
    // `locked`, so this is the one gesture that still needs suppressing.
    if (locked) return
    holdTimer = setTimeout(() => { // press-and-hold anywhere on unobstructed video → temporary 2×
      if (gesture === null) {
        gesture = 'hold'; heldSpeed = true; mpvCommand(['set', 'speed', '2']); haptic(15)
      }
    }, HOLD_MS)
  }
  function onRootMove(e: PointerEvent) {
    if (dockPointerId != null) { onDockMove(e); return }
    if (locked || gesture === 'hold' || rootPointerId !== e.pointerId) return
    const cur = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    if (gesture === null) {
      const pull = !landscape
        ? fullscreenPullProgress(startSample, cur, pullPlayerTop, pullPlayerHeight)
        : 0
      if (pull > 0) {
        clearTimeout(holdTimer)
        gesture = 'fullscreen'
        fullscreenPullDragging = true
        controlsShown = false // clean video while it zooms toward fullscreen
        resetTapSequence()
        updateFullscreenPull(e)
        return
      }
      if (!landscape && miniPullRecognized(startSample, cur)) {
        clearTimeout(holdTimer)
        gesture = 'minimize'
        miniPullDragging = true
        beginMiniTrip({ left: 0, top: pullPlayerTop, width: window.innerWidth, height: pullPlayerHeight })
        // Reveal the route beneath the watch page for the duration of the pull — the page the
        // viewer came from. A cancelled gesture hides it again after the spring-back; a committed
        // one docks the bar over it.
        androidMiniPlayer.set(true)
        controlsShown = false
        resetTapSequence()
        updateMiniPull(e)
        return
      }
      const exit = landscape
        ? landscapeExitProgress(startSample, cur, window.innerHeight)
        : 0
      if (exit > 0) {
        clearTimeout(holdTimer)
        gesture = 'exit'
        controlsShown = false // clean video while it slides toward the inline player
        resetTapSequence()
        updateExitDrag(e)
        return
      }
      const g = classifyDrag(startSample, cur, window.innerWidth, window.innerHeight)
      if (g.kind === 'pending') return
      clearTimeout(holdTimer)
      gesture = g.kind === 'scrub' ? 'scrub' : 'none'
      if (gesture === 'scrub') {
        scrubStartPos = $mpvState.pos
        beginScrub('surface', e.pointerId, scrubStartPos)
      }
    }
    if (gesture === 'scrub') {
      schedulePreview(scrubStartPos + ((cur.x - startSample.x) / window.innerWidth) * VIDEO_SCRUB_SPAN)
    } else if (gesture === 'fullscreen') {
      updateFullscreenPull(e)
    } else if (gesture === 'minimize') {
      updateMiniPull(e)
    } else if (gesture === 'exit') {
      updateExitDrag(e)
    }
  }
  function onRootUp(e: PointerEvent) {
    if (dockPointerId != null) { onDockUp(e); return }
    if (rootPointerId !== e.pointerId) return
    rootPointerId = null
    clearTimeout(holdTimer)
    if (heldSpeed) { heldSpeed = false; mpvCommand(['set', 'speed', String(speed)]) }
    if (gesture === 'scrub') { endScrub('surface', e.pointerId); armHide() }
    else if (gesture === 'fullscreen') {
      fullscreenPullDragging = false
      if (shouldEnterFullscreen(fullscreenPull, pullVelocityY)) void enterFullscreen()
      else { resetFullscreenPull(); armHide() }
    }
    else if (gesture === 'minimize') {
      const velocity = liftVelocity()
      if (miniPullOutcome(miniPull, velocity) === 'dock') dockMiniPlayer(velocity)
      else undockMiniPlayer(velocity)
    }
    else if (gesture === 'exit') {
      if (shouldExitFullscreen(exitDrag, pullVelocityY)) void exitAndroidFullscreen()
      else { resetExitDrag(); armHide() }
    }
    else if (gesture === null) onTap(e) // no drag happened → treat as a tap
    gesture = null
    try { rootEl?.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
  }
  function onRootCancel(e: PointerEvent) {
    if (dockPointerId != null) { onDockCancel(e); return }
    if (rootPointerId !== e.pointerId) return
    rootPointerId = null
    clearTimeout(holdTimer)
    if (heldSpeed) { heldSpeed = false; void mpvCommand(['set', 'speed', String(speed)]) }
    if (scrubOwner === 'surface' && scrubPointerId === e.pointerId) cancelScrub()
    if (gesture === 'fullscreen') resetFullscreenPull()
    if (gesture === 'minimize') undockMiniPlayer()
    if (gesture === 'exit') resetExitDrag()
    gesture = null
    armHide()
    try { rootEl?.releasePointerCapture?.(e.pointerId) } catch { /* ignore */ }
  }
  function onRootLostCapture(e: PointerEvent) {
    if (dockPointerId != null) { onDockLostCapture(e); return }
    if (isOwnCaptureLoss(e) && rootPointerId === e.pointerId) onRootCancel(e)
  }

  // --- Lock ---
  let lockToggleShown = $state(false)
  let lockToggleTimer: ReturnType<typeof setTimeout> | undefined
  function showLockToggle() { lockToggleShown = true; clearTimeout(lockToggleTimer); lockToggleTimer = setTimeout(() => (lockToggleShown = false), 2500) }
  // Surface the unlock affordance immediately on locking, so the way back is never a secret.
  function toggleLock() { locked = !locked; lockToggleShown = false; if (locked) showLockToggle(); else showControls() }

  // --- Resize (video fit) ---
  const FITS = ['Fit', 'Crop', 'Stretch']
  let fitIdx = $state(0)
  let toast = $state('')
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  function flashToast(t: string) { toast = t; clearTimeout(toastTimer); toastTimer = setTimeout(() => (toast = ''), 1400) }
  function setFit(index: number) {
    fitIdx = index
    if (fitIdx === 0) { mpvCommand(['set', 'keepaspect', 'yes']); mpvCommand(['set', 'panscan', '0']) }
    else if (fitIdx === 1) { mpvCommand(['set', 'keepaspect', 'yes']); mpvCommand(['set', 'panscan', '1.0']) }
    else { mpvCommand(['set', 'keepaspect', 'no']); mpvCommand(['set', 'panscan', '0']) }
    flashToast(`Resize: ${FITS[fitIdx]}`)
  }

  // --- Sheets ---
  type Sheet = null | 'settings'
  type SettingsPage = 'main' | 'speed' | 'display' | 'subtitles' | 'audio' | 'capture' | 'servers' | 'chapters' | 'cast'
  let sheet = $state<Sheet>(null)
  let subtitleEditorOpen = $state(false)
  let subtitleEditorFrame = $state({ top: 0, height: 0 })
  let settingsPage = $state<SettingsPage>('main')
  let tracks = $state<MpvTrack[]>([])
  const audioTracks = $derived(tracks.filter((t) => t.type === 'audio'))
  const subTracks = $derived(tracks.filter((t) => t.type === 'sub'))
  const subOff = $derived(!subTracks.some((t) => t.selected))
  // Gated on the sheet actually showing the Chapters page: `pos` updates at tick rate, so an
  // ungated derived would recompute on every mpv position event even while the sheet is shut.
  const activeChapter = $derived(
    sheet === 'settings' && settingsPage === 'chapters' ? activeChapterIndex(chapters, pos) : -1,
  )
  async function openSettings() {
    clearTimeout(hideTimer)
    clearTimeout(sheetCloseTimer)
    cancelAnimationFrame(sheetOpenFrame)
    sheetDragging = false
    sheetClosing = false
    sheetDrag = window.innerHeight
    sheetBackdropOpacity = 0
    sheet = 'settings'
    settingsPage = 'main'
    // Two frames guarantee the off-screen transform is painted before the animated resting state.
    // Landscape uses the same bottom sheet as portrait (the phone-video convention) — it is not a
    // side drawer, so the slide-up/drag-to-dismiss behaviour is orientation-independent.
    sheetOpenFrame = requestAnimationFrame(() => {
      sheetOpenFrame = requestAnimationFrame(() => {
        if (!sheet || sheetClosing) return
        sheetDrag = 0
        sheetBackdropOpacity = 1
      })
    })
    tracks = await getTracks()
  }
  function trackLabel(t: MpvTrack) { return [t.lang?.toUpperCase(), t.title].filter(Boolean).join(' · ') || `Track ${t.id}` }
  function selectedTrackLabel(type: 'audio' | 'sub'): string {
    const selected = tracks.find((track) => track.type === type && track.selected)
    return selected ? trackLabel(selected)
      : type === 'sub' ? (subTracks.length ? 'Off' : 'Unavailable')
        : 'Default'
  }
  function settingsTitle(): string {
    return settingsPage === 'speed' ? 'Playback speed'
      : settingsPage === 'display' ? 'Resize'
      : settingsPage === 'subtitles' ? 'Subtitles'
      : settingsPage === 'audio' ? 'Audio track'
      : settingsPage === 'cast' ? 'Play on another device'
      : settingsPage === 'capture' ? 'Capture'
      : settingsPage === 'servers' ? 'Server'
      : settingsPage === 'chapters' ? 'Chapters'
      : 'Video settings'
  }
  async function pickAudio(id: number) {
    const selected = tracks.find((track) => track.type === 'audio' && track.id === id) ?? null
    rememberSeriesTrack(np.id, 'audio', selected)
    await setAudioTrack(id); tracks = await getTracks()
  }
  async function pickSub(id: number | 'no') {
    const selected = id === 'no' ? null : tracks.find((track) => track.type === 'sub' && track.id === id) ?? null
    rememberSeriesTrack(np.id, 'subtitle', selected)
    await setSubTrack(id); tracks = await getTracks()
  }
  function openSubtitleEditor() {
    clearTimeout(sheetCloseTimer)
    cancelAnimationFrame(sheetOpenFrame)
    sheet = null
    resetSheetState()
    subtitleEditorFrame = landscape
      ? { top: 0, height: window.innerHeight }
      : { top: safeTop, height: portraitVideoHeight ?? window.innerWidth * 9 / 16 }
    subtitleEditorOpen = true
  }
  type AndroidReceiverDevice = DiscoveredCompanion
  let receiverDevices = $state<AndroidReceiverDevice[]>([])
  let receiverScanning = $state(false)
  let receiverConnecting = $state('')
  let receiverDeviceName = $state('')
  let receiverStatus = $state<TizenReceiverStatus | null>(null)

  function castStyle() {
    return effectiveSubtitleStyle($sessionSubtitleStyle, {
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
    })
  }

  async function openCastDevices() {
    settingsPage = 'cast'
    if (hasActiveTizenReceiverCast()) {
      try { receiverStatus = getTizenReceiverStatus() } catch { receiverStatus = null }
    }
    receiverScanning = true
    try {
      receiverDevices = await discoverCompanionReceivers()
    } catch (error) {
      playerNotice.set(error instanceof Error ? error.message : String(error))
      receiverDevices = []
    } finally {
      receiverScanning = false
    }
  }

  async function castToDevice(receiver?: AndroidReceiverDevice) {
    const source = get(nowPlayingStream)
    const [liveTracks, fileFormat] = await Promise.all([getTracks(), mpvGet('file-format')])
    const castSource = receiver ? tvCastSource(source, liveTracks) : source
    const decision = castSourceDecision(castSource, liveTracks, fileFormat, receiver ? 'tv' : 'googleCast')
    if (!decision.ok) {
      playerNotice.set(decision.error)
      return
    }
    try {
      const selectedSubtitle = liveTracks.find((track) => track.type === 'sub' && track.selected)
      const selectedExternal = selectedSubtitle?.externalFilename
      const availableSubtitles = (source.subtitles ?? []).filter((candidate) => {
        const format = castSubtitleFormat(candidate.url)
        return !!format && (receiver != null || format !== 'ass')
      })
      const subtitle = availableSubtitles.find((candidate) => {
        if (selectedExternal) return candidate.url === selectedExternal
        return !!selectedSubtitle && (
          (!!candidate.title && candidate.title === selectedSubtitle.title)
          || (!!candidate.lang && candidate.lang === selectedSubtitle.lang)
        )
      })
      const prepared = await invoke<{
        url: string
        relayed: boolean
        subtitles: { url: string; lang?: string; title?: string; contentType: string }[]
      }>('cast_prepare_source', {
        request: {
          url: decision.url,
          headers: castSource.headers,
          manifest: castSource.manifest,
          // Izumi casting transfers the source to the TV; it is not screen mirroring. The native
          // bridge is selected later only for a source the TV cannot fetch directly.
          forceRelay: false,
          contentType: decision.contentType,
          subtitleDelivery: receiver ? 'tizenReceiver' : 'web',
          subtitles: (receiver
            ? (subtitle ? [subtitle, ...availableSubtitles.filter((item) => item.url !== subtitle.url)] : availableSubtitles).slice(0, 8)
            : subtitle ? [subtitle] : []).map((item, index) => ({
              url: item.url,
              lang: item.lang,
              title: castSubtitleTitle(item, index),
              format: castSubtitleFormat(item.url),
              headers: item.headers ?? {},
            })),
        },
      })
      if (receiver) {
        receiverConnecting = receiver.id
        const activeTrackIds = subtitle ? [1] : []
        const castTitle = np.animeTitle ?? np.title
        receiverStatus = await startTizenReceiverCast(receiver, {
          url: prepared.url,
          title: castTitle,
          contentRating: $nowPlayingMedia?.media.contentRating || ($nowPlayingMedia?.media.isAdult ? '18' : undefined),
          contentType: decision.contentType,
          positionSeconds: get(mpvState).pos,
          subtitles: prepared.subtitles,
          activeTrackIds,
          media: $nowPlayingMedia ? companionMedia($nowPlayingMedia.media, { episode: $nowPlayingMedia.episode }) : undefined,
          skipSegments: castSkipSegments(segments),
          trackPreferences: castTrackPreferences(castSource, liveTracks),
          subtitleStyle: castStyle(),
        }, 'Izumi Android')
        if (prepared.relayed) await setTizenReceiverRelayForeground(true, castTitle)
        receiverDeviceName = receiver.name
        await setPaused(true)
        playerNotice.set(`Casting to ${receiver.name}`)
        return
      }
      playerNotice.set(decision.warnings[0] ?? 'Choose a Cast device…')
      await invoke('plugin:extplayer|cast_media', {
        payload: {
          url: prepared.url,
          title: np.animeTitle ?? np.title,
          contentType: decision.contentType,
          positionMs: Math.round(get(mpvState).pos * 1000),
          subtitlesJson: JSON.stringify(prepared.subtitles),
        },
      })
    } catch (error) {
      playerNotice.set(error instanceof Error ? error.message : String(error))
    } finally {
      receiverConnecting = ''
    }
  }

  async function receiverControl(action: 'play' | 'pause') {
    try { receiverStatus = controlTizenReceiver({ action }) }
    catch (error) { playerNotice.set(error instanceof Error ? error.message : String(error)) }
  }

  async function stopReceiver(resumeHere: boolean) {
    try {
      const position = receiverStatus?.positionSeconds ?? getTizenReceiverStatus().positionSeconds
      await stopTizenReceiverCast()
      receiverStatus = null
      receiverDeviceName = ''
      if (resumeHere) {
        await seekAbsolute(position)
        await setPaused(false)
        playerNotice.set('Playback continued on this device')
        sheet = null
      } else playerNotice.set('Casting stopped')
    } catch (error) { playerNotice.set(error instanceof Error ? error.message : String(error)) }
  }
  // Subtitle style presets: capture the active ASS track's fonting when the subtitles page opens,
  // save it under the release group's name, or apply a saved preset for this session only.
  let styleSaveName = $state('')
  let capturedStyle = $state<ReturnType<typeof captureFromExtradata>>(null)
  $effect(() => {
    if (settingsPage !== 'subtitles') return
    void mpvGet('sub-ass-extradata').then((extradata) => {
      capturedStyle = captureFromExtradata(extradata)
      styleSaveName = subtitlePresetSourceName({
        group: get(bingeSource)?.group,
        title: np.animeTitle ?? np.title,
      })
    })
  })
  function saveCapturedStyle() {
    if (!capturedStyle) return
    const preset = saveSubtitlePreset(styleSaveName, capturedStyle, {
      group: get(bingeSource)?.group,
      title: np.animeTitle ?? np.title ?? undefined,
    })
    pickSessionSubtitleStyle(preset)
    void mpvGet('path').catch(() => '')
      .then((path) => saveSubtitleStyleFonts(path, preset.style))
      .then((fonts) => { if (fonts.length) playerNotice.set(`Saved subtitle style “${preset.name}” with its fonts (${fonts.join(', ')})`) })
  }

  let downloadingSubtitle = $state<string | null>(null)
  async function addOnlineSub(candidate: SubtitleCandidate) {
    const key = candidateKey(candidate)
    downloadingSubtitle = key
    try {
      const path = await invoke<string>('player_add_subtitle', downloadArgs(candidate, $openSubtitlesToken))
      await mpvCommand([
        'sub-add',
        path,
        'select',
        candidateTitle(candidate),
        candidate.lang ?? 'und',
      ])
      tracks = await getTracks()
      subtitleNotice.set('')
    } catch (error) {
      subtitleNotice.set(subtitleErrorNotice(candidate.provider, error))
    } finally {
      downloadingSubtitle = null
    }
  }
  async function refreshOnlineSubtitles() {
    await searchOnlineSubtitles()
  }
  function changeSource() {
    sheet = null
    const m = $nowPlayingMedia
    // autoplay always: picking a replacement source is an explicit "play this" (see Controls).
    if (m) playEpisode(m.media, m.episode, () => {}, { forceManual: true, autoplay: true })
  }

  // --- Sibling sources (audio flavour / server) ---
  // The desktop player offers these from Controls.svelte, which Android never mounts — the phone
  // renders this component instead. Same helpers, same pool: the episode's ranked candidates are
  // already retained in playbackRecovery for the stall watchdog, so switching costs no re-resolve.
  const currentStream = $derived($playbackRecovery?.current ?? null)
  const variantPool = $derived($playbackRecovery?.streams ?? [])
  const altServers = $derived(currentStream ? serverSiblings(currentStream, variantPool) : [])
  // Labelled as a SET: two unnamed mirrors of one site can reduce to the same text, and a menu of
  // identical rows gives no basis to choose. Includes the playing row so its label is numbered
  // consistently with the alternatives it sits above.
  const serverMenuLabels = $derived(variantLabels(currentStream ? [currentStream, ...altServers] : []))
  let swapping = $state(false)

  /** Replace the playing source with a sibling, resuming where we are. */
  async function swapTo(target: Stream) {
    const m = $nowPlayingMedia
    if (!m || swapping) return
    swapping = true
    sheet = null
    // Captured at tap time, not from a derived: `pos` tracks the scrubber and must not be re-read
    // after the await.
    const startSeconds = pos
    flashToast('Switching source…')
    await playStream(m.media, m.episode, target, (s) => {
      if (s.status === 'error') playerNotice.set(s.message ?? 'Could not switch source.')
      if (s.status !== 'resolving') swapping = false
    }, { autoplay: true, startSeconds })
    // playStream can return without reporting a state at all when a newer play took ownership;
    // clearing here keeps the rows from staying disabled for the rest of the episode.
    swapping = false
  }

  let speed = $state(1)
  const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
  function setSpeed(v: number) { speed = v; mpvCommand(['set', 'speed', String(v)]) }
  // In picture-in-picture the WebView is scaled down to the miniplayer window with it. Every pixel it
  // paints — the watch page's opaque background above all — lands on top of the video surface, so the
  // whole shell goes away and the transparent WebView leaves nothing but the video.
  //
  // A picker that shows a real choice screen (manual selection, or an automatic chain that ran out)
  // and the debrid caching screen are opaque pages of their own, so the shell goes away under them.
  // An automatic picker on Android draws nothing but its status rail; that, and the connecting
  // rail, are an episode HANDOVER, which the shell stays up for: hiding it only removed the
  // controls (`display:none` on HTML cannot hide the native surface behind the transparent
  // page), so the outgoing episode kept playing, uncontrollable, for the whole resolve and then
  // the shell popped back over a black surface. The veil below covers the surface instead.
  // Mirrors StreamPicker's own `autoImmediate` gate on its Android choice screen.
  const pickerAutoImmediate = $derived(!!$streamPicker?.forceAuto
    || ($autoSelectSource && !$autoSelectCountdown && !$streamPicker?.manualOnly && !$streamPicker?.continuationPending))
  const pickerDialog = $derived($streamPicker != null && !$streamPicker.hidden
    && (!pickerAutoImmediate || !!$streamPicker.playbackError))
  const resolvingNext = $derived($androidMpvActive && ($connecting != null || ($streamPicker != null && !pickerDialog)))
  const overlayHidden = $derived(pickerDialog || $debridCaching != null || $commentsOpen || $androidPipActive)
  // The handover runs from the moment the next episode starts resolving until the first frame of
  // the file that replaces this one — never merely until `loadfile` is queued, which is when the
  // resolve flow reports "playing" and is seconds before anything is on the surface. A resolve
  // that is cancelled ends it at once, resuming the file that was paused for it.
  let handover = $state(false)
  let handoverLoadId = 0
  let handoverPausedOutgoing = false
  const HANDOVER_FRAME_MAX_MS = 20_000
  $effect(() => {
    const resolving = resolvingNext
    const loadId = $playerLoadId
    const frameSeen = firstFrameSeen
    if (!handover) {
      if (!resolving || overlayHidden) return
      handover = true
      handoverLoadId = loadId
      // The outgoing file stops at once, as it would in YouTube; nothing it plays from here on is
      // the thing the user asked for.
      if (!paused && !atEof && $mpvState.frameReady) {
        handoverPausedOutgoing = true
        void setPaused(true)
      }
      return
    }
    if (overlayHidden) { handover = false; handoverPausedOutgoing = false; return }
    if (resolving) return
    if (loadId === handoverLoadId) {
      // Nothing replaced the file: the resolve was cancelled or failed. Give the episode back.
      handover = false
      if (handoverPausedOutgoing) { handoverPausedOutgoing = false; void setPaused(false) }
      return
    }
    if (frameSeen) {
      handover = false
      handoverPausedOutgoing = false
      showControls()
      return
    }
    const cap = setTimeout(() => { handover = false; handoverPausedOutgoing = false }, HANDOVER_FRAME_MAX_MS)
    return () => clearTimeout(cap)
  })
  // The sheet, subtitle editor and a GIF recording describe the file that is going away; they
  // used to survive the handover and reappear over the next episode with the old track list.
  $effect(() => {
    if (!handover) return
    if (sheet) finishSheetClose()
    subtitleEditorOpen = false
    if (gifRecording) { gifRecording = false; void androidGifAbort().catch(() => {}) }
  })

  // --- Theme API 6 player choices (`player.time`, `.title`, `.paused`; Rewind and Forward always exist here) ---
  const playerControls = $derived(resolvePlayerControls($themePresentation))
  let episodeMeta = $state<EpMeta | undefined>()
  // Keyed on the title and episode, not the wrapper object: a source swap re-sets `nowPlayingMedia`
  // for the same episode and must not blank the name while the lookup lands.
  const episodeKey = $derived(playerControls.title === 'episode' && $nowPlayingMedia?.episode ? `${$nowPlayingMedia.media.id}|${$nowPlayingMedia.episode}` : '')
  $effect(() => {
    const key = episodeKey
    episodeMeta = undefined
    const target = get(nowPlayingMedia)
    if (!key || !target?.episode) return
    return loadEpisodeMeta(target.media, target.episode, (meta) => { episodeMeta = meta })
  })
  const episodeTitle = $derived(np.episode != null ? episodeName(np.episode, episodeMeta, $hideSpoilers) : undefined)
  // Paused summary: five seconds after the last input while paused on the full-screen player (landscape;
  // TV is always landscape), never while loading, at the end of the file, locked, docked, in PiP, during
  // a handover or under an open sheet, editor, picker, prompt, keyboard or layer. `inputTick` is bumped
  // by showControls(), every touch on the video and every remote key, so any input restarts the wait
  // and hides it. While it shows, the controls give way (`controlsShown` is false).
  let inputTick = $state(0)
  let pausedIdle = $state(false)
  $effect(() => {
    const armed = playerControls.paused === 'summary' && paused && landscape && firstFrameSeen && !loading && !recovering
      && !atEof && !locked && !scrubbing && !miniLayout && !handover && !resolvingNext && !overlayHidden
      && !sheet && !subtitleEditorOpen && !$seriesRatingPrompt && !$oskOpen && !$navLayerOpen
    pausedIdle = false
    if (!armed) return
    void inputTick
    const t = setTimeout(() => { pausedIdle = true; controlsShown = false }, 5000)
    return () => clearTimeout(t)
  })
  // The summary's first key only takes it away and brings the controls back: ahead of every other
  // handler (window capture, and the TV's Back is dispatched on window itself), so a D-pad or OK press
  // never also seeks, moves focus or pauses. Back and the media keys keep their meaning (leave, play) and
  // also restart the wait, since onTvKeydown only bumps it on TV.
  const SUMMARY_PASS_KEYS = new Set(['Escape', 'BrowserBack', 'GoBack', 'MediaPlayPause', 'MediaPlay', 'MediaPause'])
  $effect(() => {
    if (!pausedIdle) return
    const dismiss = (event: KeyboardEvent) => {
      if (SUMMARY_PASS_KEYS.has(event.key)) { inputTick++; return }
      event.preventDefault()
      event.stopImmediatePropagation()
      showControls()
      if ($isAndroidTv) focusTvTransport()
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  })
  const handoverArt = $derived.by(() => {
    const target = $connecting?.media ?? $streamPicker?.media ?? $nowPlayingMedia?.media
    return target ? banner(target) || cover(target) : ''
  })

  async function bookmarkScene() {
    if (!$sceneBookmarksEnabled) {
      flashToast('Enable Scene bookmarks in Settings → Interface')
      return
    }
    if ($incognito) {
      flashToast('Scene bookmarks are unavailable in incognito mode')
      return
    }
    const current = $nowPlayingMedia
    if (!current) {
      flashToast('No episode is available to bookmark')
      return
    }
    if (current.media.release) {
      flashToast('Scene bookmarks need a catalog title')
      return
    }
    const quote = (await mpvGet('sub-text').catch(() => '')) ?? ''
    const result = addSceneBookmark({ media: current.media, episode: current.episode, position: pos, duration: dur, quote })
    haptic(15)
    flashToast(result.created ? 'Scene bookmark saved' : 'This scene is already bookmarked')
  }

  // --- GIF recording ---
  // Same 30s bound the desktop recorder uses. The native worker stops itself there too; the UI stop
  // keeps the badge honest instead of counting up forever against a capture that already ended.
  const GIF_MAX_SECONDS = 30
  let gifRecording = $state(false)
  let gifBusy = $state(false)
  let gifElapsed = $state(0)
  let gifStartedAt = 0
  $effect(() => {
    if (!gifRecording) { gifElapsed = 0; return }
    const tick = () => {
      gifElapsed = Math.min(GIF_MAX_SECONDS, Math.round((Date.now() - gifStartedAt) / 1000))
      if (gifElapsed >= GIF_MAX_SECONDS) void toggleGifRecording()
    }
    const timer = setInterval(tick, 250)
    tick()
    return () => clearInterval(timer)
  })
  async function toggleGifRecording() {
    if (gifBusy) return
    if (!gifRecording) {
      gifBusy = true
      try {
        await androidGifStart($gifIncludeSubtitles)
        gifStartedAt = Date.now()
        gifRecording = true
        sheet = null
        haptic(15)
        flashToast('Recording GIF…')
      } catch {
        flashToast('GIF recording failed to start')
      } finally {
        gifBusy = false
      }
      return
    }
    gifBusy = true
    gifRecording = false
    flashToast('Encoding GIF…')
    try {
      const saved = await androidGifStop()
      haptic(15)
      flashToast(`GIF saved to ${saved.location}`)
    } catch (error) {
      flashToast(String(error).includes('gif-no-frames') ? 'GIF captured no frames' : 'GIF recording failed')
    } finally {
      gifBusy = false
    }
  }

  // Leaving picture-in-picture returns the activity to a full-size window, so the native surface has
  // to be given the watch-page geometry again. The plugin restores its last viewport immediately;
  // this re-measures from the (now correct) CSS layout.
  let wasPip = false
  $effect(() => {
    if ($androidPipActive) {
      wasPip = true
      // Native PiP resets the container to identity. Invalidate every queued drag frame so none can
      // resize that system-owned surface after the reset.
      void drainPullTransforms()
      return
    }
    if (!wasPip) return
    wasPip = false
    void (async () => { await drainPullTransforms(); await syncViewport() })()
  })

  // Pull-down sheet: follow the finger exactly, then animate either home or fully off-screen.
  // The gesture lives on the WHOLE sheet, not just the grab handle — every other app on the phone
  // lets you flick a sheet away from anywhere on it, and aiming for a 4px pill was the complaint.
  // The list still scrolls: a touch only becomes a pull once it clears the slop going DOWN with the
  // scroller already at the top (sheetGestureIntent), and the pointer is captured only at that
  // moment, so up to that point the native scroller owns the touch untouched.
  let sheetDrag = $state(0)
  let sheetBackdropOpacity = $state(1)
  let sheetDragging = $state(false)
  let sheetClosing = $state(false)
  // The open Video settings sheet is a legacy trap: phone system Back (nav/back.ts step 5) closes it
  // with a window Escape. On a phone it stops being a trap once it starts sliding closed, so a second
  // Back inside the 280 ms animation reaches the player instead of being absorbed by a sheet that is
  // already leaving. TV keeps the trap until the sheet unmounts, as before.
  const sheetTrap = $derived(sheetClosing && !$isAndroidTv ? undefined : '')
  let sheetPointerId: number | null = null
  let sheetStartY = 0
  let sheetLastY = 0
  let sheetLastTime = 0
  let sheetVelocityY = 0
  let sheetCloseTimer: ReturnType<typeof setTimeout> | undefined
  let sheetOpenFrame = 0
  // Scroller the touch started in (null = handle/header), and what the touch resolved to.
  let sheetScroller: HTMLElement | null = null
  let sheetEl = $state<HTMLElement>()

  // Why a raw touch listener when the drag itself is pointer-driven:
  //
  // `.settings-body` is `touch-action: pan-y`, so the BROWSER owns vertical panning inside it. The
  // moment a finger moves down, it claims the gesture and fires `pointercancel` — which lands in
  // handleCancel and kills the drag before sheetGestureIntent ever gets to classify it. That is why
  // pulling down on the settings list did nothing: the intent logic was right, it was simply never
  // reached. `touch-action` cannot be changed after `pointerdown`, so pointer events alone cannot
  // express "drag the sheet, unless the list still has somewhere to scroll up into".
  //
  // A non-passive `touchmove` can: preventDefault() exactly the downward-at-top case stops the
  // browser taking the gesture, so the pointer stream survives and the existing drag runs. Every
  // other case (scrolling up, or dragging down mid-list) is left to native scrolling.
  function onSheetTouchMove(e: TouchEvent) {
    // Not cancelable once the browser has already committed to scrolling — preventDefault would
    // only earn an [Intervention] warning.
    if (!e.cancelable || sheetPointerId == null) return
    const touch = e.touches[0]
    if (!touch) return
    const pullingDown = touch.clientY - sheetStartY > 0
    const atTop = !sheetScroller || sheetScroller.scrollTop <= 0
    if (pullingDown && atTop) e.preventDefault()
  }
  $effect(() => {
    const el = sheetEl
    if (!el) return
    // Explicitly non-passive: a passive listener's preventDefault() is a no-op, which is the whole
    // mechanism here.
    el.addEventListener('touchmove', onSheetTouchMove, { passive: false })
    return () => el.removeEventListener('touchmove', onSheetTouchMove)
  })
  let sheetIntent: 'drag' | 'scroll' | null = null
  // A pull that passes over a settings row still fires a click on release; swallow exactly one.
  let sheetSuppressClick = false
  function resetSheetState() {
    sheetDrag = 0
    sheetBackdropOpacity = 1
    sheetDragging = false
    sheetClosing = false
    sheetPointerId = null
    sheetStartY = 0
    sheetVelocityY = 0
    sheetScroller = null
    sheetIntent = null
  }
  function finishSheetClose() { sheet = null; resetSheetState() }
  function dismissSettings() {
    if (!sheet || sheetClosing) return
    cancelAnimationFrame(sheetOpenFrame)
    sheetDragging = false
    sheetClosing = true
    sheetBackdropOpacity = 0
    sheetDrag = Math.max(sheetDrag, window.innerHeight)
    clearTimeout(sheetCloseTimer)
    sheetCloseTimer = setTimeout(finishSheetClose, 280)
  }
  function handleDown(e: PointerEvent) {
    e.stopPropagation()
    if (!e.isPrimary || sheetClosing) return
    sheetPointerId = e.pointerId
    sheetStartY = e.clientY
    sheetLastY = e.clientY
    sheetLastTime = e.timeStamp
    sheetVelocityY = 0
    sheetIntent = null
    sheetDragging = false
    sheetSuppressClick = false
    const target = e.target as Element | null
    sheetScroller = (target?.closest?.('.settings-body') as HTMLElement | null) ?? null
  }
  function handleMove(e: PointerEvent) {
    // Unconditionally swallowed: once the sheet is up, NOTHING under it may see a pointer, including
    // the moves of a gesture we decided is a list scroll (that leak is the "interferes with the
    // video" bug), so this must run before any early return.
    e.stopPropagation()
    if (sheetPointerId !== e.pointerId) return
    if (sheetIntent === null) {
      const intent = sheetGestureIntent(e.clientY - sheetStartY, sheetScroller ? sheetScroller.scrollTop : null)
      if (!intent) return
      if (intent === 'scroll') { sheetPointerId = null; sheetIntent = 'scroll'; return }
      sheetIntent = 'drag'
      // Rebase to where the pull was recognized so the sheet doesn't jump by the slop distance.
      sheetStartY = e.clientY
      sheetLastY = e.clientY
      sheetLastTime = e.timeStamp
      sheetDragging = true
      // Touch already has implicit capture; taking it again here retargets the pointer and fires
      // `lostpointercapture` at the element that held it, which bubbles into handleLostCapture and
      // cancels the pull we just started. That is the "drag does nothing" bug — the sheet never
      // moved a pixel on a phone while behaving perfectly under a mouse.
      if (needsExplicitPointerCapture(e.pointerType)) {
        try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch { /* ignore */ }
      }
      return
    }
    const dt = Math.max(1, e.timeStamp - sheetLastTime)
    const instantaneousVelocity = (e.clientY - sheetLastY) / dt
    sheetVelocityY = sheetVelocityY * 0.65 + instantaneousVelocity * 0.35
    sheetLastY = e.clientY
    sheetLastTime = e.timeStamp
    sheetDrag = Math.max(0, e.clientY - sheetStartY)
    sheetBackdropOpacity = Math.max(0, 1 - sheetDrag / Math.max(320, window.innerHeight * 0.55))
  }
  function releaseSheetPointer(e: PointerEvent) {
    sheetPointerId = null
    try {
      const el = e.currentTarget as HTMLElement
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    } catch { /* ignore */ }
  }
  function handleUp(e: PointerEvent) {
    e.stopPropagation()
    if (sheetPointerId !== e.pointerId) return
    const idleMs = Math.max(0, e.timeStamp - sheetLastTime)
    const releaseVelocity = sheetVelocityY * Math.max(0, 1 - idleMs / 160)
    releaseSheetPointer(e)
    const dragged = sheetIntent === 'drag'
    sheetIntent = null
    sheetDragging = false
    if (!dragged) return
    sheetSuppressClick = true
    if (shouldDismissSheet(sheetDrag, releaseVelocity, window.innerHeight)) dismissSettings()
    else { sheetDrag = 0; sheetBackdropOpacity = 1 }
  }
  function handleCancel(e: PointerEvent) {
    e.stopPropagation()
    if (sheetPointerId !== e.pointerId) return
    releaseSheetPointer(e)
    sheetIntent = null
    sheetDragging = false
    sheetDrag = 0
    sheetBackdropOpacity = 1
  }
  function handleLostCapture(e: PointerEvent) {
    if (!isOwnCaptureLoss(e)) { e.stopPropagation(); return }
    handleCancel(e)
  }
  // Capture phase: a pull that started on a row must not also activate that row on release.
  function handleSheetClick(e: MouseEvent) {
    if (!sheetSuppressClick) return
    sheetSuppressClick = false
    e.preventDefault()
    e.stopPropagation()
  }

  // Cap a teardown await: the promise's outcome stops mattering after the deadline (the native op
  // finishes whenever it finishes), but close() must never be strandable by one wedged bridge call.
  const bounded = (p: Promise<unknown>, ms: number) =>
    Promise.race([p.catch(() => {}), new Promise<void>((r) => setTimeout(r, ms))])
  let closing = false
  async function close() {
    // Re-entrancy guard: a second tap on the close chevron used to launch a concurrent teardown
    // (two mpv stops, two torrent stops) against the same core.
    if (closing) return
    closing = true
    try {
      if (gifRecording) { gifRecording = false; await bounded(androidGifAbort(), 6000) }
      // Tracker/history writes must never block or abort the close path.
      try { finalizeAndroidWatch($mpvState.pos, $mpvState.dur) } catch { /* best-effort */ }
      // Independent teardowns, concurrently, each with a deadline. mpv_stop can legitimately take
      // seconds (it joins a live GIF worker, and its teardown queues behind the main looper), and
      // the torrent stop performs its own bridge round-trips.
      await Promise.all([bounded(mpvStop(), 7000), bounded(stopDirectTorrentPlayback(), 4000)])
      if (orientationForced) await bounded(setPlayerFullscreen(false), 2000)
    } finally {
      // UNCONDITIONAL: this is the only `androidMpvActive.set(false)` in the app, and while the
      // flag is true the shell renders nothing (transparent body, <main> hidden, BottomNav
      // unmounted) over a black native container. Any teardown failure above used to strand that
      // state until a force-quit — the "black app with dead navigation" bug.
      closing = false
      androidMiniPlayer.set(false)
      // Closed while docked, the pull store is still at its docked value. The watch page kept it:
      // with the mini flag gone it was no longer display:none, only faded to opacity 0 and shifted
      // down, so the next video opened on a player with black where its details should be, until a
      // drag down and back up rewrote the store.
      androidMiniPull.set({ progress: 0, shiftY: 0 })
      androidMpvActive.set(false)
      // Session-scoped by contract: the user's settings style, and the player's own position and
      // size, return on the next play.
      resetSubtitleSession()
    }
  }
  let viewportGeneration = 0
  async function syncViewport() {
    // The miniplayer window is its own resize, and re-measuring the watch-page layout inside it is
    // exactly what used to push the video out of frame. The native side ignores viewport calls while
    // in PiP as well; this just avoids the pointless round trip.
    await drainPullTransforms()
    if (get(androidPipActive)) return
    const generation = ++viewportGeneration
    if (miniLayout) {
      const rect = rootEl?.getBoundingClientRect()
      if (!rect) return
      const dpr = window.devicePixelRatio || 1
      await setPlayerViewport(
        Math.max(0, rect.top - safeTop) * dpr,
        rect.height * dpr,
        false,
        rect.left * dpr,
        rect.width * dpr,
        true,
      )
      return
    }
    const nextLandscape = window.matchMedia('(orientation: landscape)').matches
    landscape = nextLandscape
    const ratioHeight = Math.round(window.innerWidth * 9 / 16)
    const dpr = window.devicePixelRatio || 1
    const insets = await setPlayerViewport(0, nextLandscape ? 0 : ratioHeight * dpr, nextLandscape)
    if (generation !== viewportGeneration) return
    cancelAnimationFrame(pullAnimFrame)
    cancelAnimationFrame(exitAnimFrame)
    fullscreenPullDragging = false
    fullscreenPull = 0
    pullDim = 0 // the viewport call above already reset the native surface transform to identity
    pullScale = 1
    pullTranslateX = 0
    pullTranslateY = 0
    pullDetailsOffset = 0
    exitDrag = 0
    portraitVideoHeight = nextLandscape ? null : ratioHeight
    safeTop = insets.top / dpr
    safeRight = insets.right / dpr
    safeBottom = insets.bottom / dpr
    safeLeft = insets.left / dpr
  }

  onMount(() => {
    let destroyed = false
    let castListener: PluginListener | undefined
    const stopReceiverStatus = subscribeTizenReceiverStatus((status) => {
      receiverStatus = status
    })
    void addPluginListener('extplayer', 'cast', (event: unknown) => {
      const { action, error, device } = event as { action?: unknown; error?: unknown; device?: unknown }
      if (action === 'playing') {
        void setPaused(true)
        playerNotice.set(`Playing on ${typeof device === 'string' && device ? device : 'Cast device'}.`)
      } else if (action === 'error') {
        playerNotice.set(typeof error === 'string' ? error : 'Could not start Cast playback.')
      } else if (action === 'suspended') {
        playerNotice.set('Cast connection interrupted.')
      } else if (action === 'ended') {
        playerNotice.set('Cast session ended.')
      }
    }).then((listener) => {
      if (destroyed) void listener.unregister()
      else castListener = listener
    }).catch(() => {})
    armHide()
    setAndroidMediaHandler((action) => {
      if (action === 'next') { if (hasNext) void playNext(undefined, !paused) }
      else if (action === 'prev') { if (hasPrev) void playPrev(undefined, !paused) }
      else void close()
    })
    setAndroidRelatedHandler(async (href) => {
      await close()
      await goto(href)
    })
    const orientation = window.matchMedia('(orientation: landscape)')
    let viewportFrame = 0
    const scheduleViewportSync = () => {
      cancelAnimationFrame(viewportFrame)
      viewportFrame = requestAnimationFrame(syncViewport)
    }
    orientation.addEventListener('change', scheduleViewportSync)
    window.addEventListener('resize', scheduleViewportSync)
    scheduleViewportSync()
    return () => {
      destroyed = true
      stopReceiverStatus()
      void castListener?.unregister()
      clearTimeout(hideTimer); clearTimeout(pendingToggle); clearTimeout(seekModeTimer)
      clearTimeout(lockToggleTimer); clearTimeout(toastTimer)
      clearTimeout(holdTimer); clearTimeout(thumbDebounce); clearTimeout(sheetCloseTimer)
      cancelAnimationFrame(sheetOpenFrame)
      cancelAnimationFrame(pullAnimFrame)
      cancelAnimationFrame(exitAnimFrame)
      pendingPullTransform = null
      pullTransformGeneration++
      cancelScrub()
      cancelAnimationFrame(viewportFrame)
      orientation.removeEventListener('change', scheduleViewportSync)
      window.removeEventListener('resize', scheduleViewportSync)
      setAndroidMediaHandler(null)
      setAndroidRelatedHandler(null)
      void setAndroidKeepScreenAwake(false)
      // `mpv_stop` already drops the session natively; this covers an unmount without a stop
      // (the overlay being torn down while the core is reused for the next episode).
      void setAndroidMediaSession({ enabled: false })
      // The chapter list belongs to the file that just closed — leaving it set would let a menu
      // from a future play session offer timestamps for a file that is no longer loaded. This
      // cleanup only ever runs via close() (the sole thing that unmounts this component on
      // Android), but the store must not outlive it regardless of which teardown path got here.
      chapterStore.set([])
    }
  })
</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="player-shell fixed inset-0 z-50 select-none overflow-hidden text-white" data-android-player class:hidden={overlayHidden} data-slot="player.controls" data-variant="android"
  class:pulling-fullscreen={fullscreenPullDragging || miniPullDragging || pullDim > 0} class:mini-shell={miniLayout}
  class:mini-transitioning={miniCommitting}
  style={`--player-safe-top:${safeTop}px;--player-safe-right:${safeRight}px;--player-safe-bottom:${safeBottom}px;--player-safe-left:${safeLeft}px;--portrait-player-height:${portraitVideoHeight == null ? 'calc(100vw * 9 / 16)' : `${portraitVideoHeight}px`}`}>
  <section bind:this={rootEl} class="video-frame relative touch-none bg-transparent"
    data-nav-trap={$isAndroidTv && controlsShown && !sheet ? '' : undefined}
    style:transform={miniLayout ? `translate3d(0, ${miniDismiss}px, 0)` : `translate3d(${pullTranslateX}px, ${pullTranslateY}px, 0) scale(${pullScale})`}
    style:left={miniLayout && miniDock ? `${miniDock.left}px` : null}
    style:top={miniLayout && miniDock ? `${miniDock.top}px` : null}
    style:width={miniLayout && miniDock ? `${miniDock.width}px` : null}
    style:height={miniLayout && miniDock ? `${miniDock.height}px` : null}
    onpointerdown={onRootDown} onpointermove={onRootMove} onpointerup={onRootUp} onpointercancel={onRootCancel} onlostpointercapture={onRootLostCapture}
    oncontextmenu={(e) => e.preventDefault()}
    onpointerdowncapture={onFrameDownCapture} onclickcapture={suppressGhostClick} role="presentation">
  <!-- Loading with the controls hidden (or locked): the spinner is the only thing on screen, so it
       still reads as "working on it" without a tap. With controls up it moves into the transport
       button below instead, so the play/pause target is never taken away. -->
  {#if (loading || recovering) && (!controlsShown || locked) && !handover}
    <div transition:fade={{ duration: 150 }} class="pointer-events-none absolute inset-0 grid place-items-center">
      <BufferSpinner size={48} />
    </div>
  {/if}
  <!-- Episode handover: an opaque cover over the native surface from the moment the next episode
       starts resolving until its first frame. The connecting rail (SourceConnecting / the picker's
       rail) sits on this rectangle's lower edge with the words and the cancel button; this carries
       the artwork and the motion, so the transition reads as one thing loading rather than the old
       episode freezing, going black, then the new one popping in. -->
  {#if handover}
    <div transition:fade={{ duration: 180 }} class="handover-veil pointer-events-none absolute inset-0 z-20 overflow-hidden bg-[#0a0a0b]">
      {#if handoverArt}<img src={handoverArt} alt="" class="absolute inset-0 h-full w-full scale-[1.03] object-cover opacity-50" />{/if}
      <div class="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-black/40"></div>
      <div class="absolute inset-0 grid place-items-center"><BufferSpinner size={48} /></div>
    </div>
  {/if}
  <P2PStatusOverlay buffering={loading || recovering} {firstFrameSeen} variant="android" />
  <!-- Transient toast (auto-advance failures, recovery progress, "no later episode yet"). The
       desktop overlay renders $playerNotice; Android never did, so every one of those messages
       was written into the void and failures looked like silent no-ops. -->
  {#if $playerNotice}
    <div transition:fade={{ duration: 150 }} class="pointer-events-none absolute inset-x-0 top-[calc(var(--player-safe-top,0px)+12px)] z-40 flex justify-center px-6">
      <span class="max-w-full truncate rounded-full bg-black/75 px-4 py-1.5 text-sm font-bold">{$playerNotice}</span>
    </div>
  {/if}

  {#if exitDrag > 0}
    <!-- Landscape swipe-down-to-exit: dim the video as the finger pulls it toward the inline player. -->
    <div class="pointer-events-none absolute inset-0 z-10 bg-black" style:opacity={exitDrag * 0.6}></div>
  {/if}

  {#if seekFlash}
    <!-- YouTube-style curved pulse: the side third with a rounded (arc) inner edge, a pulse that
         re-fires on each accumulated tap, and the direction arrow + running total. -->
    <div class="pointer-events-none absolute inset-y-0 flex w-2/5 items-center justify-center overflow-hidden {seekFlash.side === 'l' ? 'left-0 rounded-r-[50%]' : 'right-0 rounded-l-[50%]'}">
      {#key seekFlash.amt}
        <div class="absolute inset-0 animate-[seekpulse_0.5s_ease-out] bg-white/90 opacity-0"></div>
      {/key}
      <div class="relative flex flex-col items-center gap-1 text-white drop-shadow-lg">
        {#if seekFlash.side === 'l'}<RotateCcw size={34} />{:else}<RotateCw size={34} />{/if}
        <span class="text-base font-black">{seekFlash.amt}s</span>
      </div>
    </div>
  {/if}

  {#if toast}
    <div class="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/60 px-5 py-2.5 text-sm font-bold backdrop-blur">{toast}</div>
  {/if}

  {#if heldSpeed}
    <div class="pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2 rounded-full bg-black/65 px-4 py-2 text-sm font-black backdrop-blur landscape:top-[max(1rem,var(--player-safe-top))]">
      2× speed
    </div>
  {/if}

  {#if gifRecording}
    <!-- The sheet closes when recording starts, so this is the only thing telling you a capture is
         running — and the only way to end it without reopening the menu. -->
    <button transition:fade={{ duration: 150 }} onpointerdown={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()}
            onclick={(e) => { e.stopPropagation(); void toggleGifRecording() }}
            class="absolute bottom-14 left-3 z-20 flex items-center gap-2 rounded-full bg-black/65 px-3 py-1.5 text-xs font-black tabular-nums backdrop-blur landscape:left-[max(0.75rem,var(--player-safe-left))]"
            aria-label="Stop GIF recording">
      <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500"></span>
      GIF {gifElapsed}s
    </button>
  {/if}

  {#if showSkip && currentSeg}
    <button transition:fade={{ duration: 180 }} data-part="player.skip" data-kind={currentSeg.type} onpointerdown={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); skipSegment() }} class="absolute bottom-14 right-3 z-10 rounded-lg bg-white/90 px-4 py-2 text-sm font-bold text-black shadow-lg">{skipToNext ? 'Next episode' : `Skip ${currentSeg.label}`}</button>
  {/if}

  {#if pausedIdle}
    <PausedSummary media={$nowPlayingMedia?.media} episode={$nowPlayingMedia?.episode ?? np.episode ?? undefined} title={np.animeTitle || np.title} />
  {/if}

  <!-- Locked: only an unlock affordance -->
  {#if locked}
    {#if lockToggleShown}
      <button onpointerdown={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); toggleLock() }} class="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 grid h-14 w-14 place-items-center rounded-full bg-black/50 backdrop-blur" aria-label="Unlock"><Lock size={24} /></button>
    {/if}
  {:else if controlsShown && !handover}
    <div in:fade={{ duration: 180 }} data-part="player.scrim" class="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/75"></div>

    <!-- Top bar -->
    <div in:fade={{ duration: 180 }} data-part="player.top" class="player-top-bar absolute inset-x-0 top-0 flex items-center gap-2 p-2 landscape:p-3" onclick={(e) => e.stopPropagation()} role="presentation">
      <!-- Portrait: the chevron collapses to the mini-player, as YouTube's does; stopping is the
           bar's ✕. Landscape keeps its back arrow as the way out of fullscreen playback. -->
      <button data-part="player.control" data-control="back" onclick={() => { if (landscape) void close(); else minimizeFromButton() }} class="grid h-10 w-10 shrink-0 place-items-center active:scale-90" aria-label={landscape ? 'Close player' : 'Minimize player'}>
        {#if landscape}<ChevronLeft size={27} />{:else}<ChevronDown size={29} />{/if}
      </button>
      {#if landscape}
        <div data-part="player.heading" class="min-w-0 flex-1">
          <div data-part="player.title" class="truncate text-base font-bold">{np.animeTitle ?? np.title}</div>
          {#if np.episode != null}
            <div data-part="player.episode" data-episode={np.episode} data-season={episodeMeta?.season || undefined} data-season-episode={episodeMeta?.season ? episodeMeta.seasonEpisode ?? np.episode : undefined} class="truncate text-[11px] text-white/70">
              {#if playerControls.title === 'episode'}
                <span data-part="player.episode.number">E{np.episode}</span>{#if episodeTitle}{' '}<span data-part="player.episode.name">{episodeTitle}</span>{/if}
              {:else}
                Episode {np.episode}{np.total ? ` / ${np.total}` : ''}
              {/if}
            </div>
          {/if}
        </div>
      {:else}
        <div class="flex-1"></div>
      {/if}
      <button data-part="player.control" data-control="options" onclick={openSettings} class="grid h-10 w-10 shrink-0 place-items-center active:scale-90" aria-label="Video settings"><Settings size={24} /></button>
    </div>

    <!-- Center transport (morphing play/pause). While loading the centre glyph becomes a spinner in
         place — the row itself never disappears, so rewind/forward stay usable and the button keeps
         its hit target (you can still pause a stream that is still buffering). -->
    <div in:fade|global={{ duration: 180 }} data-part="player.transport" class="pointer-events-none absolute inset-0 flex items-center justify-center gap-10">
      {#if playerControls.buttons.includes('restart')}
        <button data-part="player.control" data-control="restart" onpointerdown={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); restart() }} class="pointer-events-auto grid h-12 w-12 place-items-center" aria-label="Restart"><SkipBack size={30} /></button>
      {/if}
      <button data-part="player.control" data-control="rewind" onpointerdown={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); skip(-$seekDuration) }} class="pointer-events-auto grid h-12 w-12 place-items-center" aria-label="Rewind"><RotateCcw size={30} /></button>
      <button data-tv-primary data-part="player.control" data-control="play" onpointerdown={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); pressPause() }} class="transport-button pointer-events-auto grid h-[68px] w-[68px] place-items-center rounded-full transition-transform active:scale-90" aria-label={loading || recovering ? 'Loading' : paused ? 'Play' : 'Pause'} aria-busy={loading || recovering}>
        {#if loading || recovering}
          <span in:fade={{ duration: 120 }} class="grid place-items-center">
            <BufferSpinner size={40} />
          </span>
        {:else}
          <!-- The transport row already fades with the rest of the controls; the glyph crossfade only
               runs on a toggle, never on that reveal, so the two opacities do not multiply. -->
          <PlayPauseIcon {paused} size={38} playClass="translate-x-0.5" />
        {/if}
      </button>
      <button data-part="player.control" data-control="forward" onpointerdown={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); skip($seekDuration) }} class="pointer-events-auto grid h-12 w-12 place-items-center" aria-label="Forward"><RotateCw size={30} /></button>
      {#if playerControls.buttons.includes('next')}
        <button data-part="player.control" data-control="next" onpointerdown={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); if (hasNext) void playNext(undefined, !paused) }} disabled={!hasNext} class="pointer-events-auto grid h-12 w-12 place-items-center disabled:opacity-40" aria-label="Next episode"><SkipForward size={30} /></button>
      {/if}
    </div>

    <!-- Timeline sits on the actual bottom edge of the video, matching native mobile players. -->
    <div in:fade={{ duration: 180 }} data-part="player.bottom" class="player-timeline absolute inset-x-0 bottom-0 h-14" onclick={(e) => e.stopPropagation()} role="presentation">
      <div class="timeline-controls absolute inset-x-0 bottom-3 flex items-center justify-between px-3 text-xs tabular-nums text-white/90">
        {#if playerControls.time === 'default'}
          <span data-part="player.time" data-variant="default" class="pointer-events-none">{fmt(pos)} / {fmt(dur)}</span>
        {:else}
          {#if playerControls.time === 'split'}<span data-part="player.time" data-variant="elapsed" class="pointer-events-none">{fmt(pos)}</span>{/if}
          <!-- The time left (or the total, after the elapsed time) sits at the row's end, beside full screen. -->
          {#if dur > 0}<span data-part="player.time" data-variant={playerControls.time === 'split' ? 'total' : 'remaining'} class="pointer-events-none ml-auto">{fmt(playerControls.time === 'split' ? dur : Math.max(0, dur - pos))}</span>{/if}
        {/if}
        <button
          data-part="player.control" data-control="fullscreen"
          class="grid h-9 w-9 place-items-center active:scale-90"
          onpointerdown={(e) => e.stopPropagation()}
          onpointerup={(e) => e.stopPropagation()}
          onclick={(e) => { e.stopPropagation(); toggleAndroidFullscreen() }}
          aria-label={landscape ? 'Exit fullscreen' : 'Enter fullscreen'}
        >
          {#if landscape}<Minimize size={22} />{:else}<Maximize size={22} />{/if}
        </button>
      </div>
      <div bind:this={barEl} data-part="player.seekbar" class="timeline-hitbox absolute inset-x-0 bottom-0 h-5 w-full cursor-pointer touch-none" onpointerdown={onBarDown} onpointermove={onBarMove} onpointerup={onBarUp} onpointercancel={onBarCancel} onlostpointercapture={onBarLostCapture}
             role="slider" tabindex="0" aria-label="Seek" aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(pos)}>
        <!-- YouTube-style edge timeline: the track is flush with the video bottom and the centred
             thumb crosses that boundary. Portrait video overflow stays visible so it is not cut. -->
        <div data-part="player.seekbar.track" class="absolute inset-x-0 bottom-0 h-1 overflow-hidden bg-white/25">
          <!-- Fills scale on the compositor (transform), not via width: a width change is a layout
               plus paint on every position tick while the controls are up. -->
          <div data-part="player.seekbar.buffer" class="absolute inset-y-0 left-0 w-full origin-left bg-white/40" style="transform:scaleX({cachePct / 100})"></div>
          {#each segments as s (s.type + s.start)}
            <div class="absolute inset-y-0 {s.type === 'op' ? 'bg-sky-400/60' : s.type === 'ed' ? 'bg-fuchsia-400/60' : 'bg-amber-400/60'}" style="left:{(s.start / dur) * 100}%;width:{((s.end - s.start) / dur) * 100}%"></div>
          {/each}
          <div data-part="player.seekbar.fill" class="absolute inset-y-0 left-0 w-full origin-left bg-theme" style="transform:scaleX({playedPct / 100})"></div>
        </div>
        {#each chapterTimes as t (t)}<div class="absolute bottom-0 h-1 w-[3px] -translate-x-1/2 rounded-full bg-black/70" style="left:{(t / dur) * 100}%"></div>{/each}
        <div data-part="player.seekbar.knob" class="absolute -bottom-[5px] h-3.5 w-3.5 -translate-x-1/2 rounded-full bg-theme shadow-md" style="left:clamp(7px, {playedPct}%, calc(100% - 7px))"></div>
        {#if scrubbing}
          <div data-part="player.seekbar.preview" class="pointer-events-none absolute bottom-8 flex -translate-x-1/2 flex-col items-center gap-1" style="left:{playedPct}%">
            {#if thumbUrl}<img src={thumbUrl} alt="" class="h-20 w-36 rounded-md border border-white/20 object-cover shadow-lg" />{/if}
            <span class="rounded bg-black/80 px-2 py-0.5 text-xs font-bold tabular-nums">{fmt(pos)}</span>
          </div>
        {/if}
      </div>
    </div>
  {/if}

  </section>

  {#if miniLayout && miniDock}
    <!-- YouTube-style docked bar: [video][title · episode][play/pause][close], full width, resting
         on the bottom navigation, with the playhead as a hairline along its bottom edge. The native
         surface sits over the empty slot on the left. The whole bar is a gesture surface: swipe up
         to expand, swipe down to dismiss, tap to expand. -->
    <div class="mini-bar pointer-events-auto fixed inset-x-0 flex items-stretch bg-neutral-950 text-white"
         style="top:{miniDock.top}px;height:{miniDock.height}px;transform:translate3d(0,{miniDismiss}px,0);opacity:{miniDismissOpacity}"
         role="group" aria-label="Mini player"
         onpointerdown={onDockDown} onpointermove={onDockMove} onpointerup={onDockUp} onpointercancel={onDockCancel}
         onlostpointercapture={onDockLostCapture} onclickcapture={onDockClickCapture}>
      <div class="shrink-0" style="width:{miniDock.width}px" aria-hidden="true"></div>
      <button class="min-w-0 flex-1 px-3 text-left" onclick={() => void expandFromMini()} aria-label="Return to player">
        <span class="block truncate text-sm font-extrabold">{np.animeTitle ?? np.title}</span>
        <span class="block truncate text-xs text-white/55">{np.episode != null ? `Episode ${np.episode}${np.total ? ` of ${np.total}` : ''}` : np.title}</span>
      </button>
      <button onclick={pressPause} class="grid w-12 shrink-0 place-items-center active:bg-white/10" aria-label={paused ? 'Play' : 'Pause'}>
        <PlayPauseIcon {paused} size={22} />
      </button>
      <button onclick={() => void dismissMiniPlayer()} class="grid w-12 shrink-0 place-items-center active:bg-white/10" aria-label="Close mini player">✕</button>
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/15" aria-hidden="true">
        <div class="h-full w-full origin-left bg-theme" style="transform:scaleX({playedPct / 100})"></div>
      </div>
    </div>
  {/if}

  {#if !landscape && !miniLayout}
    <!-- The watch page is displaced by the expanded player's exact lower-edge growth. It dims only
         slightly; the player stays a bounded rectangle instead of bleeding through faded content. -->
    <section class="watch-details overflow-y-auto" class:watch-details-fallback={!$nowPlayingMedia}
      style:transform={`translate3d(0, ${pullDetailsOffset}px, 0)`}
      style:opacity={(miniPullDragging || miniCommitting || miniPull > 0) ? 1 - miniPull : 1 - pullDim * 0.35}
      style:pointer-events={pullDim > 0 ? 'none' : null}>
      {#if !$nowPlayingMedia}
        <div class="px-4 py-5"><h1 class="text-xl font-extrabold">{np.animeTitle ?? np.title}</h1></div>
      {/if}
    </section>
  {/if}

  <!-- Sheets -->
  {#if sheet && !miniLayout}
    <div class="settings-backdrop absolute inset-0 z-30 bg-black/60" style:opacity={sheetBackdropOpacity} onpointerdown={(e) => e.stopPropagation()} onpointermove={(e) => e.stopPropagation()} onpointerup={(e) => e.stopPropagation()} onclick={(e) => { e.stopPropagation(); dismissSettings() }} role="presentation"></div>
    <!-- The pointer handlers sit on the sheet ROOT so a pull anywhere on it dismisses. They also
         stopPropagation on move+up (not just down) so swiping the sheet / scrolling the list never
         leaks to the video's gesture layer underneath (the "interferes with the video" bug). -->
    <div bind:this={sheetEl} class="settings-sheet absolute z-40 bg-neutral-900 shadow-2xl" class:sheet-dragging={sheetDragging} class:sheet-closing={sheetClosing} style="transform:translateY({sheetDrag}px)" onpointerdown={handleDown} onpointermove={handleMove} onpointerup={handleUp} onpointercancel={handleCancel} onlostpointercapture={handleLostCapture} onclickcapture={handleSheetClick} role="dialog" aria-modal="true" aria-label="Video settings" tabindex="-1" data-nav-trap={sheetTrap} data-nav-escape={sheetTrap}>
      <!-- Grab affordance only — the whole sheet is draggable, so this is decoration, not the target. -->
      <div class="sheet-handle py-4 touch-none">
        <div class="mx-auto h-1 w-10 rounded-full bg-white/25"></div>
      </div>
      <div class="flex items-center gap-2 px-4 pb-3">
        {#if settingsPage !== 'main'}
          <button onclick={() => (settingsPage = 'main')} class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/10" aria-label="Back to video settings"><ChevronLeft size={21} /></button>
        {/if}
        <div class="min-w-0 flex-1"><h2 class="truncate text-lg font-extrabold">{settingsTitle()}</h2></div>
      </div>
      <div class="settings-body overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
        {#if settingsPage === 'main'}
          <div class="overflow-hidden rounded-2xl bg-white/[0.07]">
            <button onclick={changeSource} class="settings-row"><Layers size={20} /><span class="flex-1 font-bold">Change source</span><ChevronRight size={18} class="text-white/35" /></button>
            {#if altServers.length}
              <button onclick={() => (settingsPage = 'servers')} disabled={swapping} class="settings-row disabled:opacity-40">
                <Server size={20} /><span class="flex-1 font-bold">Server</span>
                <span class="max-w-28 truncate text-sm text-white/50">{currentStream ? variantLabel(currentStream) : ''}</span>
                <ChevronRight size={18} class="text-white/35" />
              </button>
            {/if}
            <button onclick={() => (settingsPage = 'speed')} class="settings-row"><Gauge size={20} /><span class="flex-1 font-bold">Playback speed</span><span class="text-sm text-white/50">{speed}×</span><ChevronRight size={18} class="text-white/35" /></button>
            <button onclick={() => (settingsPage = 'display')} class="settings-row"><Ratio size={20} /><span class="flex-1 font-bold">Resize</span><span class="text-sm text-white/50">{FITS[fitIdx]}</span><ChevronRight size={18} class="text-white/35" /></button>
            <button onclick={() => (settingsPage = 'subtitles')} class="settings-row"><Captions size={20} /><span class="flex-1 font-bold">Subtitles</span><span class="max-w-28 truncate text-sm text-white/50">{selectedTrackLabel('sub')}</span><ChevronRight size={18} class="text-white/35" /></button>
            <button onclick={() => (settingsPage = 'audio')} class="settings-row"><Volume2 size={20} /><span class="flex-1 font-bold">Audio track</span><span class="max-w-28 truncate text-sm text-white/50">{selectedTrackLabel('audio')}</span><ChevronRight size={18} class="text-white/35" /></button>
            <button onclick={() => void openCastDevices()} class="settings-row"><Cast size={20} /><span class="flex-1 font-bold">Play on another device</span><span class="text-sm text-white/50">{receiverDeviceName || 'Cast'}</span><ChevronRight size={18} class="text-white/35" /></button>
            <button onclick={() => (settingsPage = 'capture')} class="settings-row"><Film size={20} /><span class="flex-1 font-bold">Capture</span><span class="text-sm text-white/50">Scenes &amp; GIF</span><ChevronRight size={18} class="text-white/35" /></button>
            {#if chapters.length}
              <button onclick={() => (settingsPage = 'chapters')} class="settings-row">
                <List size={20} /><span class="flex-1 font-bold">Chapters</span>
                <span class="text-sm text-white/50">{chapters.length}</span>
                <ChevronRight size={18} class="text-white/35" />
              </button>
            {/if}
          </div>
          <button onclick={toggleLock} class="mt-3 flex w-full items-center gap-3 rounded-2xl bg-white/[0.07] px-4 py-3.5 text-left"><Lock size={20} /><span class="text-sm font-bold">{locked ? 'Unlock controls' : 'Lock controls'}</span></button>
        {:else if settingsPage === 'speed'}
          <div class="space-y-1">
            {#each SPEEDS as v (v)}
              <button onclick={() => setSpeed(v)} class="settings-choice {speed === v ? 'settings-choice-selected' : ''}"><span>{v}×</span>{#if speed === v}<Check size={18} />{/if}</button>
            {/each}
          </div>
        {:else if settingsPage === 'servers'}
          <div class="space-y-1">
            <!-- The row that is playing, then its alternatives. Keyed by url: the pool is url-deduped
                 upstream (dedupeStreams), so these cannot collide. -->
            {#if currentStream}
              <button disabled class="settings-choice settings-choice-selected"><span class="truncate">{serverMenuLabels[0]}</span><Check size={18} /></button>
            {/if}
            {#each altServers as alt, i (alt.url)}
              <button onclick={() => swapTo(alt)} disabled={swapping} class="settings-choice disabled:opacity-40"><span class="truncate">{serverMenuLabels[i + 1]}</span></button>
            {/each}
          </div>
        {:else if settingsPage === 'chapters'}
          {#each chapters as c, i (i)}
            <button onclick={() => { void seekAbsolute(c.time); sheet = null }}
                    class="settings-choice" class:settings-choice-selected={i === activeChapter}>
              <span class="min-w-0 truncate">{chapterRowLabel(c)}</span>
            </button>
          {/each}
        {:else if settingsPage === 'display'}
          <div class="space-y-1">
            {#each FITS as fit, i (fit)}
              <button onclick={() => setFit(i)} class="settings-choice {fitIdx === i ? 'settings-choice-selected' : ''}"><span>{fit}</span>{#if fitIdx === i}<Check size={18} />{/if}</button>
            {/each}
          </div>
        {:else if settingsPage === 'cast'}
          {#if receiverStatus}
            <div class="mb-3 rounded-2xl bg-theme/15 p-4">
              <span class="block text-xs font-bold uppercase tracking-wide text-theme">Casting now</span>
              <strong class="mt-1 block truncate">{receiverDeviceName || 'Samsung TV'}</strong>
              <span class="mt-1 block text-sm capitalize text-white/55">{receiverStatus.state} · {fmt(receiverStatus.positionSeconds)}</span>
              <div class="mt-3 grid grid-cols-3 gap-2">
                <button onclick={() => void receiverControl(receiverStatus?.state === 'paused' ? 'play' : 'pause')} class="rounded-xl bg-white/10 px-3 py-3 text-sm font-bold">{receiverStatus.state === 'paused' ? 'Play' : 'Pause'}</button>
                <button onclick={() => void stopReceiver(true)} class="rounded-xl bg-white/10 px-3 py-3 text-sm font-bold">Play here</button>
                <button onclick={() => void stopReceiver(false)} class="rounded-xl bg-red-500/15 px-3 py-3 text-sm font-bold text-red-300">Stop</button>
              </div>
            </div>
          {/if}
          <p class="mb-2 text-xs font-bold uppercase tracking-wide text-white/50">izumi Companion</p>
          {#if receiverScanning}
            <p class="rounded-2xl bg-white/[0.07] px-4 py-4 text-sm text-white/55">Searching this Wi-Fi network for Samsung TVs…</p>
          {:else}
            {#each receiverDevices as device (device.address)}
              <button disabled={!!receiverConnecting} onclick={() => void castToDevice(device)} class="settings-choice disabled:opacity-50">
                <span class="min-w-0"><span class="block truncate">{device.name}</span><span class="block truncate text-xs text-white/45">{device.model || device.address}</span></span>
                {#if receiverConnecting === device.id}<span class="text-xs text-theme">Connecting…</span>{/if}
              </button>
            {:else}
              <p class="rounded-2xl bg-white/[0.07] px-4 py-4 text-sm text-white/55">No Samsung TVs found. Open izumi Companion on the TV and make sure both devices use the same Wi-Fi.</p>
            {/each}
          {/if}
          <button onclick={() => void openCastDevices()} disabled={receiverScanning} class="mt-2 w-full rounded-xl bg-white/10 px-4 py-3 text-sm font-bold disabled:opacity-50">Scan again</button>
          <p class="mb-2 mt-5 text-xs font-bold uppercase tracking-wide text-white/50">Other displays</p>
          <button onclick={() => void castToDevice()} class="settings-choice"><span>Google Cast device</span><Cast size={18} /></button>
        {:else if settingsPage === 'subtitles'}
          <button onclick={openSubtitleEditor} class="mb-3 flex w-full items-center gap-3 rounded-2xl bg-theme/20 px-4 py-3.5 text-left text-theme">
            <Captions size={20} /><span class="min-w-0 flex-1"><span class="block font-bold">Move subtitles</span><span class="block text-xs opacity-70">Pause on this frame and adjust position without changing the subtitle style.</span></span><ChevronRight size={18} />
          </button>
          <button onclick={() => pickSub('no')} class="settings-choice {subOff ? 'settings-choice-selected' : ''}"><span>Off</span>{#if subOff}<Check size={18} />{/if}</button>
          {#each subTracks as track (track.id)}
            <button onclick={() => pickSub(track.id)} class="settings-choice {track.selected ? 'settings-choice-selected' : ''}"><span>{trackLabel(track)}</span>{#if track.selected}<Check size={18} />{/if}</button>
          {/each}
          <p class="mb-2 mt-5 text-xs font-bold uppercase tracking-wide text-white/50">Subtitle style</p>
          {#if capturedStyle}
            <div class="mb-1 flex items-center gap-2">
              <input bind:value={styleSaveName} placeholder="Preset name" class="min-w-0 flex-1 rounded-xl bg-white/10 px-3 py-2.5 text-sm outline-none placeholder:text-white/40" />
              <button onclick={saveCapturedStyle} class="shrink-0 rounded-full bg-white/10 px-3 py-2 text-xs font-bold">Save fonting</button>
            </div>
          {:else}
            <p class="mb-1 px-1 text-xs text-white/45">This track has no readable ASS styling to capture.</p>
          {/if}
          <button onclick={() => pickSessionSubtitleStyle(null)} class="settings-choice {!$sessionSubtitleStyle ? 'settings-choice-selected' : ''}"><span>Your settings</span>{#if !$sessionSubtitleStyle}<Check size={18} />{/if}</button>
          {#each $savedSubtitleStyles as p (p.id)}
            <button onclick={() => pickSessionSubtitleStyle(p)} class="settings-choice {$sessionSubtitleStyle?.id === p.id ? 'settings-choice-selected' : ''}">
              <span class="min-w-0"><span class="block truncate">{p.name}</span><span class="block truncate text-xs text-white/45">{p.style.font}</span></span>
              {#if $sessionSubtitleStyle?.id === p.id}<Check size={18} />{/if}
            </button>
          {/each}
          <div class="mb-2 mt-5 flex items-center justify-between gap-3">
            <p class="text-xs font-bold uppercase tracking-wide text-white/50">Find more subtitles</p>
            <button disabled={$onlineSubCandidates.status === 'searching'} onclick={refreshOnlineSubtitles} class="rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold disabled:opacity-50">{$onlineSubCandidates.status === 'searching' ? 'Searching…' : 'Search again'}</button>
          </div>
          {#if $subtitleNotice}<p class="mb-2 rounded-lg bg-white/5 px-3 py-2 text-xs text-white/60">{$subtitleNotice}</p>{/if}
          {#each $onlineSubCandidates.items as candidate (candidateKey(candidate))}
            <button disabled={downloadingSubtitle === candidateKey(candidate)} onclick={() => addOnlineSub(candidate)} class="mb-1 flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left hover:bg-white/10 disabled:opacity-50">
              <span class="min-w-0"><span class="block font-bold">{candidate.lang ?? 'und'} · {providerBadge(candidate.provider)}</span>{#if candidate.release}<span class="block truncate text-xs text-white/45">{candidate.release}</span>{/if}</span>
              <span class="shrink-0 text-xs text-white/50">{downloadingSubtitle === candidateKey(candidate) ? 'Loading…' : 'Add'}</span>
            </button>
          {:else}
            {#if $onlineSubCandidates.status === 'ready'}<p class="px-3 py-2 text-sm text-white/40">No additional subtitles found.</p>{/if}
          {/each}
        {:else if settingsPage === 'audio'}
          {#each audioTracks as track (track.id)}
            <button onclick={() => pickAudio(track.id)} class="settings-choice {track.selected ? 'settings-choice-selected' : ''}"><span>{trackLabel(track)}</span>{#if track.selected}<Check size={18} />{/if}</button>
          {:else}
            <p class="rounded-xl bg-white/[0.07] px-4 py-4 text-sm text-white/50">This stream only has its default audio track.</p>
          {/each}
        {:else if settingsPage === 'capture'}
          {#if $sceneBookmarksEnabled}
            <button onclick={() => void bookmarkScene()} class="mb-2 flex w-full items-center gap-3 rounded-2xl bg-theme/20 px-4 py-4 text-left text-theme">
              <Bookmark size={20} />
              <span class="min-w-0"><span class="block text-sm font-bold">Save scene bookmark</span><span class="block text-xs opacity-70">Keep this timestamp and the current subtitle line.</span></span>
            </button>
          {/if}
          <button onclick={() => void toggleGifRecording()} disabled={gifBusy} class="flex w-full items-center gap-3 rounded-2xl bg-white/[0.07] px-4 py-4 text-left disabled:opacity-50">
            {#if gifRecording}<span class="grid h-5 w-5 place-items-center"><span class="h-2.5 w-2.5 rounded-full bg-red-500"></span></span>{:else}<Film size={20} />{/if}
            <span class="text-sm font-bold">{gifBusy ? 'Working…' : gifRecording ? `Stop recording (${gifElapsed}s)` : 'Record GIF'}</span>
          </button>
          <button onclick={() => ($gifIncludeSubtitles = !$gifIncludeSubtitles)} class="mt-2 flex w-full items-center gap-3 rounded-2xl bg-white/[0.07] px-4 py-4 text-left">
            <span class="grid h-5 w-5 shrink-0 place-items-center rounded border {$gifIncludeSubtitles ? 'border-theme bg-theme text-white' : 'border-white/30'}">{#if $gifIncludeSubtitles}<Check size={14} />{/if}</span>
            <span class="min-w-0"><span class="block text-sm font-bold">Include subtitles</span><span class="block text-xs text-white/45">Record up to {GIF_MAX_SECONDS}s and save it to your gallery.</span></span>
          </button>
        {/if}
      </div>
    </div>
  {/if}

  {#if subtitleEditorOpen}
    <SubtitleEditor
      {paused}
      command={(name, args = []) => mpvCommand([name, ...args])}
      getProperty={(name) => mpvGet(name)}
      position={dialogueBottom(effectiveSubtitle, subtitleTrack, $sessionSubtitleAdjustments, subtitleDefaults)}
      authoredPosition={dialogueBottom(effectiveSubtitle, subtitleTrack, { ...$sessionSubtitleAdjustments, position: null }, subtitleDefaults)}
      ass={subtitleTrack.ass}
      frameTop={subtitleEditorFrame.top}
      frameHeight={subtitleEditorFrame.height}
      onclose={() => { subtitleEditorOpen = false; showControls() }}
    />
  {/if}
</div>

<style>
  .player-shell { touch-action: auto; background: transparent; pointer-events: none; }
  .player-shell > :not(.watch-details) { pointer-events: auto; }
  .video-frame { width: 100%; height: var(--portrait-player-height); margin-top: var(--player-safe-top); overflow: visible; z-index: 1; transform-origin: center; transition: height 220ms cubic-bezier(0.2, 0.8, 0.2, 1); }
  .watch-details { height: calc(100% - var(--player-safe-top) - var(--portrait-player-height)); touch-action: pan-y; background: transparent; transition: height 220ms cubic-bezier(0.2, 0.8, 0.2, 1); }
  .watch-details-fallback { pointer-events: auto; background: #0a0a0b; }
  .pulling-fullscreen .video-frame { will-change: transform; }
  .pulling-fullscreen .video-frame, .pulling-fullscreen .watch-details { transition: none; }
  .mini-shell { pointer-events: none; overflow: visible; }
  .mini-transitioning { pointer-events: none; }
  /* Docked: the frame's rectangle comes from inline styles (the same numbers the spring aimed at),
     so there is no CSS geometry here to disagree with. Only the dismiss translate moves it. */
  .mini-shell .video-frame {
    position: fixed; margin: 0; overflow: hidden; border-radius: 0; pointer-events: auto;
    transition: none; will-change: transform;
  }
  .mini-shell .video-frame > * { display: none !important; }
  .mini-bar {
    box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.45);
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    will-change: transform, opacity;
    touch-action: none;
  }
  .settings-backdrop { transition: opacity 240ms ease-out; }
  .settings-sheet { left: 0; right: 0; bottom: 0; max-height: 86%; border-radius: 1.25rem 1.25rem 0 0; transition: transform 280ms cubic-bezier(0.2, 0.8, 0.2, 1); will-change: transform; }
  .settings-sheet.sheet-dragging { transition: none; }
  .settings-body { max-height: calc(86vh - 5.25rem); touch-action: pan-y; }
  .settings-row { display: flex; width: 100%; align-items: center; gap: 0.75rem; border-bottom: 1px solid rgb(255 255 255 / 0.08); padding: 0.9rem 1rem; text-align: left; font-size: 0.875rem; }
  .settings-row:last-child { border-bottom: 0; }
  .settings-row:active, .settings-choice:active { background: rgb(255 255 255 / 0.1); }
  .settings-choice { display: flex; width: 100%; align-items: center; justify-content: space-between; border-radius: 0.75rem; padding: 0.8rem 1rem; text-align: left; font-size: 0.875rem; }
  .settings-choice-selected { background: rgb(var(--theme-rgb, 239 42 89) / 0.18); color: var(--theme, #ef2a59); font-weight: 700; }
  /* backdrop-filter over Android's native video Surface can invalidate a full compositor strip
     when controls remount. An opaque composited fill gives the same contrast without the flash. */
  .transport-button { background: rgb(0 0 0 / 0.58); box-shadow: 0 8px 24px rgb(0 0 0 / 0.35), inset 0 0 0 1px rgb(255 255 255 / 0.14); contain: paint; }

  @media (orientation: landscape) {
    .video-frame { width: 100%; height: 100%; margin-top: 0; aspect-ratio: auto; overflow: hidden; }
    .player-top-bar { padding-top: max(0.75rem, var(--player-safe-top)); padding-right: max(0.75rem, var(--player-safe-right)); padding-left: max(0.75rem, var(--player-safe-left)); }
    .player-timeline { left: max(3rem, calc(var(--player-safe-left) + 1.5rem), 6vw); right: max(3rem, calc(var(--player-safe-right) + 1.5rem), 6vw); bottom: max(2.5rem, calc(var(--player-safe-bottom) + 1.25rem)); height: 3.5rem; padding: 0; }
    .timeline-controls { padding: 0; }
    /* Landscape keeps the SAME bottom sheet as portrait — a full-width slide-up panel, not a side
       drawer. Only the height budget changes, because a landscape viewport is short. The side insets
       clear the display cutout, which sits on a long edge once the phone is rotated. */
    .settings-sheet { left: max(0px, var(--player-safe-left)); right: max(0px, var(--player-safe-right)); max-height: 90%; }
    .settings-body { max-height: calc(90vh - 5.25rem); padding-bottom: max(1rem, env(safe-area-inset-bottom)); }
  }
</style>
