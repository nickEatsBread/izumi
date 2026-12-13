<script lang="ts">
  import { invoke } from '@tauri-apps/api/core'
  import { open } from '@tauri-apps/plugin-dialog'
  import { playerCommand, playerGetProperty, playerGifStart, playerGifStop, playerScreenshot, playerTracks } from '$lib/player/native'
  import { nativeDrmPlayback, usesNativeDrm } from '$lib/player/native-drm'
  import { listen } from '@tauri-apps/api/event'
  import { onMount, tick } from 'svelte'
  import type { Segment } from '$lib/stremio/aniskip'
  import Seekbar from './Seekbar.svelte'
  import PlayPauseIcon from './PlayPauseIcon.svelte'
  import Volume2 from '@lucide/svelte/icons/volume-2'
  import VolumeX from '@lucide/svelte/icons/volume-x'
  import Captions from '@lucide/svelte/icons/captions'
  import MessageSquare from '@lucide/svelte/icons/message-square'
  import Maximize from '@lucide/svelte/icons/maximize'
  import Minimize from '@lucide/svelte/icons/minimize'
  import Settings from '@lucide/svelte/icons/settings-2'
  import Pause from '@lucide/svelte/icons/pause'
  import Play from '@lucide/svelte/icons/play'
  import SkipBack from '@lucide/svelte/icons/skip-back'
  import SkipForward from '@lucide/svelte/icons/skip-forward'
  import Camera from '@lucide/svelte/icons/camera'
  import Download from '@lucide/svelte/icons/download'
  import { downloadOf, enqueue } from '$lib/downloads/store'
  import { currentDownloadPreferences } from '$lib/downloads/rules'
  import { savableStream } from '$lib/downloads/source'
  import Bookmark from '@lucide/svelte/icons/bookmark'
  import Gauge from '@lucide/svelte/icons/gauge'
  import Ratio from '@lucide/svelte/icons/ratio'
  import Scan from '@lucide/svelte/icons/scan'
  import Crop from '@lucide/svelte/icons/crop'
  import RectangleHorizontal from '@lucide/svelte/icons/rectangle-horizontal'
  import Sparkles from '@lucide/svelte/icons/sparkles'
  import PluginPanel from './PluginPanel.svelte'
  import { openPluginPanel, pluginRuns } from '$lib/plugins/host'
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import ChevronLeft from '@lucide/svelte/icons/chevron-left'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import Check from '@lucide/svelte/icons/check'
  import Languages from '@lucide/svelte/icons/languages'
  import FileUp from '@lucide/svelte/icons/file-up'
  import Search from '@lucide/svelte/icons/search'
  import RefreshCw from '@lucide/svelte/icons/refresh-cw'
  import ServerIcon from '@lucide/svelte/icons/server'
  import PictureInPicture from '@lucide/svelte/icons/picture-in-picture-2'
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw'
  import RotateCw from '@lucide/svelte/icons/rotate-cw'
  import DesktopCastButton from './DesktopCastButton.svelte'
  import PlayerContextMenu, { type PlayerMenuItem } from './PlayerContextMenu.svelte'
  import PlayerEpisodes from './PlayerEpisodes.svelte'
  import { openDetail as openSeriesPage } from '$lib/anilist/detail-hint'
  import type { Media } from '$lib/anilist/types'
  import ListVideo from '@lucide/svelte/icons/list-video'
  import Activity from '@lucide/svelte/icons/activity'
  import Cast from '@lucide/svelte/icons/cast'
  import { displayBinding, effectiveBinding, type HotkeyId } from '$lib/hotkeys'
  import { get } from 'svelte/store'
  import { fullscreen, toggleFullscreen, togglePictureInPicture, nowPlaying, nowPlayingUrl, nowPlayingStream, playerNotice, playerMenuOpen, playerSideSheetOpen, nowPlayingMedia, commentsOpen, subtitleNotice, onlineSubCandidates, torrentSubtitleState, lateSubtitleRevision, nextEpisodeReady, playerStatsOpen, playerSleep, playerAbLoop, gifRecordingStart, playbackRecovery, bumpPlayerOverlay, playerTopBarUnderTitlebar } from '$lib/player/session'
  import { isMacOS, isMobile, isTv, macOSMajor } from '$lib/platform'
  import { playerCoversWindow, shellNav, themePresentation } from '$lib/themes/runtime'
  import { navHiddenForPlayback } from '$lib/shell/chrome'
  import { resolvePlayerControls } from '$lib/themes/presentation'
  import { protectedSurface } from '$lib/themes/safe-mode'
  import { loadEpisodeMeta, episodeName } from '$lib/player/episode-info'
  import type { EpMeta } from '$lib/anizip/types'
  import { listenSafe } from '$lib/util/listen'
  import { deckKeyboardWarning } from '$lib/deck/keyboard-warning'
  import { copyToClipboard } from '$lib/util/clipboard'
  import Wrench from '@lucide/svelte/icons/wrench'
  import { discussionExpanded } from '$lib/comments'
  import { videoFit, VIDEO_FITS, VIDEO_FIT_MPV, type VideoFit, seekDuration, hideSpoilers, playerTitleTop, openSubtitlesToken, subtitleAutoSync, secondarySubtitles, subtitleLineNavigation, gifIncludeSubtitles, sceneBookmarksEnabled, playerHiddenControls, hotkeyBindings } from '$lib/settings/ui'
  import { playPrev, playNext, playEpisode, playStream, searchOnlineSubtitles } from '$lib/stremio/play'
  import { serverSiblings, variantLabels } from '$lib/player/source-variants'
  import type { Stream } from '$lib/stremio/addon'
  import type { SubtitleCandidate } from '$lib/stremio/subtitles/types'
  import { trackLabel } from '$lib/player/track-label'
  import { providerBadge, candidateKey, isCandidateLoaded, subtitleErrorNotice, downloadArgs } from './online-subs'
  import { autoSyncSelectedSubtitle } from '$lib/player/subtitle-sync'
  import { cancelSubtitleTranslation, defaultTranslationLanguage, findLanguage, isTranslatable, languageName, sameLanguage, subtitleTranslation, translateSubtitleTrack, TRANSLATION_LANGUAGES, usesModel } from '$lib/player/subtitle-translation'
  import { aiBaseUrl, aiProvider, subtitleTranslationProvider, subtitleTranslationTarget } from '$lib/settings/ui'
  import { playerLoadId } from '$lib/player/session'
  import { m } from '$lib/paraglide/messages.js'
  import ALargeSmall from '@lucide/svelte/icons/a-large-small'
  import { captureFromExtradata } from '$lib/player/ass-style-capture'
  import { savedSubtitleStyles, sessionSubtitleAdjustments, sessionSubtitleStyle, pickSessionSubtitleStyle, saveSubtitlePreset, saveSubtitleStyleFonts, subtitlePresetSourceName } from '$lib/settings/subtitle-presets'
  import { bingeSource } from '$lib/player/session'
  import { gmPanel, gmPanelOut } from '$lib/player/gm-freeze'
  import { motion } from '$lib/motion/gm-motion'
  import Glyph from '$lib/components/shell/Glyph.svelte'
  import Brush from '@lucide/svelte/icons/brush'
  import { chapters as chapterStore } from '$lib/player/session'
  import { activeChapterIndex, formatChapterTime, isGenericChapterTitle } from '$lib/player/chapters'
  import { rememberSeriesTrack } from '$lib/player/track-preferences'
  import { addSceneBookmark } from '$lib/player/scene-bookmarks'
  import { incognito } from '$lib/stores/incognito'

  const np = $derived($nowPlaying)
  const hasPrev = $derived(np.episode != null && np.episode > 1)
  const hasNext = $derived(np.episode != null && np.airedTotal != null && np.episode < np.airedTotal)
  // Ready means THIS show's next episode specifically — a stale entry from another title must not
  // light the dot.
  const nextReady = $derived(
    !!$nextEpisodeReady && $nextEpisodeReady.mediaId === np.id && $nextEpisodeReady.episode === (np.episode ?? 0) + 1,
  )
  // Settings › Playback › Player buttons. The Episodes switcher needs a series with more than one episode.
  const hiddenControls = $derived(new Set($playerHiddenControls))
  const hasEpisodes = $derived(np.episode != null && Math.max(np.airedTotal ?? 0, np.total ?? 0) > 1)

  // `cmd` runs an mpv command; the page owns the invoke plumbing + live state.
  let {
    pos,
    dur,
    buffer,
    paused,
    segments,
    cmd,
    onclose,
    gm = false,
    native = false,
    ontoggleplay,
    oneditsubtitles,
    onscrubinput,
    hideBack = false,
    hideTitle = false,
  }: {
    pos: number
    dur: number
    buffer: number
    paused: boolean
    segments: Segment[]
    cmd: (name: string, args?: string[]) => void
    onclose: () => void | Promise<void>
    // Game mode (Deck/gamescope touch player): no windowed/fullscreen toggle, and the
    // play button must swap the fullscreen video back in (not just unpause under a black
    // screen). `ontoggleplay` overrides the default cycle-pause when provided.
    gm?: boolean
    // Gamescope/XWayland paints these Game-mode controls through native ASS/bitmap chrome.
    // Native Wayland keeps the same Deck layout but renders this HTML live.
    native?: boolean
    ontoggleplay?: () => void
    oneditsubtitles?: () => void
    onscrubinput?: () => void
    // A theme's docked watch page that shows the title and its own navigation beside the video
    // (`player.dock.hide`) drops the player's copies.
    hideBack?: boolean
    hideTitle?: boolean
  } = $props()
  const togglePlay = () => (ontoggleplay ? ontoggleplay() : cmd('cycle', ['pause']))
  // API 6 player choices; Game mode keeps its own player (its native HUD draws icons by name).
  const controls = $derived(gm ? resolvePlayerControls(undefined) : resolvePlayerControls($themePresentation))
  // API 7 words for Audio and Subtitles, read in Game mode too: its native HUD draws `data-gm-text`.
  const trackWords = $derived($themePresentation?.player?.trackButtons === 'text')
  const wantsEpisodeTitle = $derived(controls.title === 'episode')
  let episodeMeta = $state<EpMeta | undefined>()
  // Keyed on the title and episode, not the wrapper object: a source swap re-sets `nowPlayingMedia`
  // for the same episode and must not blank the name while the lookup lands. A derived string only
  // notifies when it changes, so the effect (and its reset) runs once per episode.
  const episodeKey = $derived(wantsEpisodeTitle && $nowPlayingMedia?.episode ? `${$nowPlayingMedia.media.id}|${$nowPlayingMedia.episode}` : '')
  $effect(() => {
    const key = episodeKey
    episodeMeta = undefined
    const target = get(nowPlayingMedia)
    if (!key || !target?.episode) return
    return loadEpisodeMeta(target.media, target.episode, (meta) => { episodeMeta = meta })
  })
  const episodeTitle = $derived(np.episode != null ? episodeName(np.episode, episodeMeta, $hideSpoilers) : undefined)
  const seekBy = (seconds: number) => cmd('seek', [String(seconds), 'relative+exact'])
  function toggleComments() {
    const opening = !$commentsOpen
    // The docked desktop sheet is too narrow at handheld distance. Open directly into the large
    // centered view on Steam Deck; desktop keeps the user's current expanded/docked preference.
    if (opening && gm) discussionExpanded.set(true)
    commentsOpen.set(opening)
    showOptions = false
    showTracks = false
  }

  // Game mode (Deck) scales the controls up for a touchscreen at arm's length: bigger
  // secondary icon buttons + icons, and the title can move to the top of the player.
  const iconBtn = $derived(gm
    ? 'grid size-12 place-items-center rounded-full bg-white/10 transition-[transform,background-color] duration-150 ease-out hover:bg-white/20'
    : 'grid size-10 place-items-center rounded-full transition hover:bg-white/15')
  // The same pills sized to a word, for those Audio and Subtitles buttons.
  const textBtn = $derived(gm
    ? 'h-12 select-none rounded-full bg-white/10 px-5 text-lg font-semibold transition-[transform,background-color] duration-150 ease-out hover:bg-white/20'
    : 'h-10 select-none rounded-full px-3 text-sm font-semibold transition hover:bg-white/15')
  const icSize = $derived(gm ? 24 : 20)
  const titleTop = $derived(gm && $playerTitleTop)

  // Windowed desktop playback starts the player at the window's top edge, under the transparent
  // 32px titlebar (unless a navigation bar stays on top). Back shares the top row with the P2P
  // readout, so while this bar is up the titlebar yields its pointer events and the bar carries
  // the window-drag strip instead.
  const underTitlebar = $derived(!gm && !$fullscreen && !$isMobile && !$isTv && ($shellNav !== 'top' || $playerCoversWindow || $navHiddenForPlayback))
  const playerLeft = $derived($shellNav === 'sidebar' && !$navHiddenForPlayback && !$playerCoversWindow ? 3.5 : 0)
  // macOS: beside the traffic lights, Back is a bare arrow the size of the lights, centred on their row
  // and 25px past the green one, as in Discord's titlebar. Measured with tao's (12, 10) inset: Tahoe's
  // 14px lights end 71px in, centred 7.5px down; earlier releases' 12px lights end 64px in, 11.5px down.
  // Tahoe reports 16 to a binary built against an older SDK.
  const macBack = $derived.by(() => {
    if (!underTitlebar || !$isMacOS) return null
    const [lightsEnd, centre] = $macOSMajor >= 26 || $macOSMajor === 16 ? [71, 7.5] : [64, 11.5]
    // While recording, the GIF chip fills the titlebar slot after the lights up to 104px.
    const glyphLeft = $gifRecordingStart != null ? 120 : lightsEnd + 25
    // The 16px arrow's glyph starts 6.6px into its 24px button.
    return { left: `${glyphLeft - 6.6 - playerLeft * 16}px`, top: `${centre - 12}px` }
  })
  // Elsewhere, keep Back clear of the titlebar's GIF indicator while it records at the window's left
  // edge. Otherwise Back keeps the bar's own 16px edge, as Navigator's does.
  const backInset = $derived(underTitlebar && !$isMacOS && $gifRecordingStart != null ? `${Math.max(1, 4 - playerLeft)}rem` : undefined)
  $effect(() => {
    if (!underTitlebar) return
    playerTopBarUnderTitlebar.set(true)
    return () => playerTopBarUnderTitlebar.set(false)
  })

  const fmt = (s: number) => {
    if (!Number.isFinite(s) || s < 0) s = 0
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = Math.floor(s % 60)
    const mm = h ? String(m).padStart(2, '0') : `${m}`
    return `${h ? `${h}:` : ''}${mm}:${String(sec).padStart(2, '0')}`
  }

  // Commit a single EXACT absolute seek — lands where the user clicked instead of
  // snapping back to the previous keyframe (the "seeks a bit backwards" bug). One
  // seek, not a stream, so mpv doesn't loop over the cached window.
  const seekTo = (t: number) => {
    cmd('seek', [t.toFixed(3), 'absolute+exact'])
    if (native) bumpPlayerOverlay()
  }

  // Game mode: changing episode needs a DOUBLE press (touch double-tap, or two quick A presses on
  // the controller) so a stray tap can't jump episodes. The first press arms + shows a hint; a
  // second in the same direction within the window commits. Desktop keeps single-click.
  let epArm = 0
  let epArmDir: 1 | -1 = 1
  function episodeStep(dir: 1 | -1) {
    const now = performance.now()
    if (epArm && epArmDir === dir && now - epArm < 1400) {
      epArm = 0
      if (dir > 0) playNext(undefined, !paused); else playPrev(undefined, !paused)
    } else {
      epArm = now
      epArmDir = dir
      playerNotice.set(dir > 0 ? 'Press again for the next episode' : 'Press again for the previous episode')
    }
  }

  // Playback options menu (speed / fit / delays / subtitle size).
  let showOptions = $state(false)
  type DesktopOptionsPage = 'root' | 'speed' | 'quality' | 'fit' | 'tools' | 'timing'
  let optionsPage = $state<DesktopOptionsPage>('root')
  let optionsRootH = $state(0)
  let optionsDetailH = $state(0)
  let speed = $state(1)
  const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2]
  function setSpeed(v: number) { speed = v; cmd('set', ['speed', String(v)]) }
  type QualityInfo = { mode: 'auto' | number; activeHeight: number; heights: number[] }
  let qualityInfo = $state<QualityInfo>({ mode: 'auto', activeHeight: 0, heights: [] })
  function applyQualityInfo(value: unknown) {
    if (!value || typeof value !== 'object') return
    const raw = value as Partial<QualityInfo>
    const heights = Array.isArray(raw.heights)
      ? raw.heights.map(Number).filter((height) => Number.isFinite(height) && height > 0).sort((a, b) => b - a)
      : []
    if (!heights.length) return
    const selected = raw.mode === 'auto' ? 'auto' : Number(raw.mode)
    qualityInfo = {
      mode: selected === 'auto' || heights.includes(selected) ? selected : 'auto',
      activeHeight: Number(raw.activeHeight) || 0,
      heights,
    }
  }
  async function readVideoQualities() {
    try { applyQualityInfo(JSON.parse(await playerGetProperty('video-quality-options'))) }
    catch { qualityInfo = { mode: 'auto', activeHeight: 0, heights: [] } }
  }
  let gmSettingsPage = $state<'root' | 'audio' | 'subs' | 'speed' | 'quality' | 'fit' | 'tools'>('root')
  let gmSetIdx = $state(0)
  function toggleOptions() {
    showOptions = !showOptions
    showTracks = false
    showEpisodes = false
    optionsPage = 'root'
    gmSettingsPage = 'root'
    gmSetIdx = 0
    bumpPlayerOverlay()
    if (showOptions) {
      readDelays()
      void readVideoQualities()
      if (gm) void refreshTracks()
    }
  }
  function closePlayerMenus() {
    showOptions = false
    showTracks = false
    showEpisodes = false
    menuAt = null
    optionsPage = 'root'
    gmSettingsPage = 'root'
    gmSetIdx = 0
  }
  // API 9 `player.menu.closeOnSelect`: a chosen option (a track, speed, quality, framing, sleep timer or
  // subtitle style) closes its popup, the Game-mode settings sheet included, instead of staying on its page.
  const closeOnSelect = $derived($themePresentation?.player?.menu?.closeOnSelect === true)
  function chosen() {
    if (!closeOnSelect) return
    closePlayerMenus()
    bumpPlayerOverlay()
  }
  function openSubtitleEditor() {
    closePlayerMenus()
    oneditsubtitles?.()
  }
  function gmRowCount() {
    if (gmSettingsPage === 'root') return gmRootKeys.length
    if (gmSettingsPage === 'audio') return 1 + audios.length
    if (gmSettingsPage === 'subs') return 2 + gmSubTracks.length
    if (gmSettingsPage === 'speed') return 1 + speeds.length
    if (gmSettingsPage === 'quality') return 2 + qualityInfo.heights.length
    if (gmSettingsPage === 'fit') return 1 + VIDEO_FITS.length
    return 6 + ($sceneBookmarksEnabled ? 1 : 0)
  }
  function gmMove(delta: number) {
    const n = gmRowCount()
    if (!n) return
    gmSetIdx = (gmSetIdx + delta + n) % n
    bumpPlayerOverlay()
  }
  function gmOpenPage(page: typeof gmSettingsPage) {
    gmSettingsPage = page
    gmSetIdx = 0
    bumpPlayerOverlay()
  }
  function gmBack() {
    if (gmSettingsPage !== 'root') {
      gmOpenPage('root')
      return
    }
    closePlayerMenus()
    bumpPlayerOverlay()
  }
  function gmActivate() {
    if (gmSettingsPage === 'root') {
      const key = gmRootKeys[gmSetIdx]
      if (key === 'audio' || key === 'subs') gmOpenPage(key)
      else if (key === 'source') changeSource()
      else if (key === 'speed') gmOpenPage('speed')
      else if (key === 'quality') gmOpenPage('quality')
      else if (key === 'fit') gmOpenPage('fit')
      else if (key === 'position') openSubtitleEditor()
      else if (key === 'tools') gmOpenPage('tools')
      return
    }
    if (gmSetIdx === 0) { gmBack(); return }
    const i = gmSetIdx - 1
    if (gmSettingsPage === 'audio') { if (audios[i]) gmPickTrack(audios[i]) }
    else if (gmSettingsPage === 'subs') {
      if (i === 0) gmPickTrack(null)
      else if (gmSubTracks[i - 1]) gmPickTrack(gmSubTracks[i - 1])
    } else if (gmSettingsPage === 'speed') { setSpeed(speeds[i] ?? 1); chosen() }
    else if (gmSettingsPage === 'quality') {
      if (i === 0) void setVideoQuality('auto')
      else void setVideoQuality(qualityInfo.heights[i - 1] ?? 'auto')
      chosen()
    } else if (gmSettingsPage === 'fit') { setFit(VIDEO_FITS[i]?.id ?? 'best'); chosen() }
    else if (gmSettingsPage === 'tools') {
      if ($sceneBookmarksEnabled && i === 0) void bookmarkScene()
      else {
        const tool = i - ($sceneBookmarksEnabled ? 1 : 0)
        if (tool === 0) playerStatsOpen.update((value) => !value)
        else if (tool === 1) setSleep('off')
        else if (tool === 2) setSleep('15')
        else if (tool === 3) setSleep('30')
        else setSleep('end')
      }
    }
    bumpPlayerOverlay()
  }
  async function setVideoQuality(mode: 'auto' | number) {
    qualityInfo = { ...qualityInfo, mode }
    await playerCommand('set', ['video-quality', String(mode)]).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 100))
    await readVideoQualities()
  }
  // Subtitle/audio delay + subtitle scale, adjusted from the options popover. mpv holds the real
  // values; we read them so the menu shows a live number — otherwise a press looks like a no-op.
  // After a press we await the `add`, then re-read, so the number reflects what mpv actually applied
  // (a stuck value would expose a real failure instead of hiding it). Read on popover open too.
  let delays = $state<Record<string, number>>({ 'sub-delay': 0, 'audio-delay': 0, 'sub-scale': 1 })
  async function readProp(prop: string) {
    try {
      const v = parseFloat(await playerGetProperty(prop))
      if (!Number.isNaN(v)) delays[prop] = v
    } catch { /* no player / not loaded — keep the last value */ }
  }
  const readDelays = () => {
    for (const p of ['sub-delay', 'audio-delay']) readProp(p)
    delays['sub-scale'] = get(sessionSubtitleAdjustments).scale
  }
  // Subtitle size is a session adjustment rather than a raw mpv value: the player applies it with the
  // override mode that lets it reach ASS subtitles too, and it ends with the player session instead
  // of carrying into the next one on the reused mpv core.
  function setSubtitleScale(scale: number) {
    const next = Math.round(Math.min(3, Math.max(0.5, scale)) * 100) / 100
    sessionSubtitleAdjustments.update((current) => ({ ...current, scale: next }))
    delays['sub-scale'] = next
  }
  async function adjust(prop: string, delta: number) {
    if (prop === 'sub-scale') return setSubtitleScale(get(sessionSubtitleAdjustments).scale + delta)
    await playerCommand('add', [prop, String(delta)]).catch(() => {})
    await readProp(prop)
  }
  async function resetProp(prop: string) {
    if (prop === 'sub-scale') return setSubtitleScale(1)
    await playerCommand('set', [prop, '0']).catch(() => {})
    await readProp(prop)
  }
  // sub-delay/audio-delay show as signed seconds (+0.3s / 0.0s); sub-scale as a multiplier (1.20×).
  const fmtDelay = (prop: string, v: number) =>
    prop === 'sub-scale' ? `${v.toFixed(2)}×` : `${v > 0 ? '+' : ''}${v.toFixed(1)}s`

  // Change source: re-open the source picker for the CURRENTLY-playing episode. Picking a new
  // source swaps the stream in place (playStream loads it into the running player).
  function changeSource() {
    showOptions = false
    const np = get(nowPlayingMedia)
    if (np) {
      playEpisode(np.media, np.episode, () => {}, {
        forceManual: true,
        // Picking a replacement source is an explicit "play this": always start it. Carrying the
        // old pause state over meant a source changed while paused loaded a file that just sat
        // there — read-ahead filling the buffer bar while nothing ever started.
        autoplay: true,
      })
    }
  }

  // Sibling-source switching (online providers): the candidate pool retained for watchdog
  // recovery (playbackRecovery.streams) holds the OTHER rows this site resolved for the same
  // episode — the opposite audio flavour and alternate servers/qualities. Swapping loads the
  // sibling in place and resumes at the click-time position; no re-resolve, no picker.
  const recovery = $derived($playbackRecovery)
  const currentStream = $derived(recovery?.current ?? null)
  const variantPool = $derived(recovery?.streams ?? [])
  const altServers = $derived(currentStream ? serverSiblings(currentStream, variantPool) : [])
  // Labelled as one set, including the playing row, so unnamed mirrors receive stable suffixes and
  // the Server detail page can show an unambiguous checked current selection.
  const serverMenuLabels = $derived(variantLabels(currentStream ? [currentStream, ...altServers] : []))
  let swapping = $state(false)
  async function swapTo(target: Stream) {
    const ctx = get(nowPlayingMedia)
    if (!ctx || swapping) return
    swapping = true
    showTracks = false
    menuLevel = 'root'
    const startSeconds = pos // position at CLICK time, not a stale derived
    await playStream(ctx.media, ctx.episode, target, (s) => {
      if (s.status === 'error') playerNotice.set(s.message ?? 'Could not switch source.')
      if (s.status !== 'resolving') swapping = false
    }, { autoplay: true, startSeconds })
    // playStream's ownership guard can return without ever reporting a state; never strand the
    // buttons disabled.
    swapping = false
  }

  // Video fit: 'best' = letterbox, 'fill' = crop to fill (panscan 1), 'stretch' = drop the aspect
  // ratio (keepaspect no). Persisted + applied live.
  function setFit(f: VideoFit) {
    videoFit.set(f)
    const [keepaspect, panscan] = VIDEO_FIT_MPV[f]
    cmd('set', ['keepaspect', keepaspect])
    cmd('set', ['panscan', panscan])
  }
  const fitIndex = $derived(Math.max(0, VIDEO_FITS.findIndex((fit) => fit.id === $videoFit)))
  const fitLabel = $derived(VIDEO_FITS[fitIndex].label)
  // Theme API 7 `buttons: ["fit"]`: one button cycles the framing, as Navigator's does (Scan, Crop and
  // RectangleHorizontal are its icons for Fit, Fill / crop and Stretch).
  const FIT_ICONS = { best: Scan, fill: Crop, stretch: RectangleHorizontal }
  const FitIcon = $derived(FIT_ICONS[VIDEO_FITS[fitIndex].id])
  const nextFit = $derived(VIDEO_FITS[(fitIndex + 1) % VIDEO_FITS.length])
  // Theme API 7 `endTime`: when the episode ends at normal speed, in Navigator's wording and 12-hour clock.
  const endsAt = $derived(controls.endTime && !gm && dur > 0 && pos >= 0
    ? new Date(Date.now() + Math.max(0, dur - pos) * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })
    : '')

  // Screenshot the current frame (with subtitles) → app Pictures/izumi folder.
  async function screenshot() {
    try { await playerScreenshot(); playerNotice.set('Screenshot saved to Pictures/izumi') }
    catch { playerNotice.set('Screenshot failed') }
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
    const result = addSceneBookmark({
      media: current.media,
      episode: current.episode,
      position: pos,
      duration: dur,
      quote,
    })
    playerNotice.set(result.created ? `Scene saved at ${fmt(pos)}` : 'This scene is already bookmarked')
  }

  async function navigateSubtitleLine(skip: -1 | 0 | 1) {
    const before = parseFloat(await playerGetProperty('time-pos').catch(() => ''))
    try {
      await playerCommand('sub-seek', [String(skip)])
    } catch {
      playerNotice.set('Subtitle navigation is unavailable for this track')
      return
    }

    // mpv can seek anywhere in a fully-loaded external subtitle file. Embedded tracks are
    // demuxed with the video, so a cue beyond the rolling cache is unknowable until it loads.
    // Surface that boundary instead of leaving a click looking broken.
    if (skip !== 0 && Number.isFinite(before)) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      const after = parseFloat(await playerGetProperty('time-pos').catch(() => ''))
      if (Number.isFinite(after) && Math.abs(after - before) < 0.05) {
        playerNotice.set(skip > 0
          ? 'No next subtitle line is available in the loaded range'
          : 'No previous subtitle line is available')
      }
    }
  }

  let captureBusy = $state(false)
  function setSleep(value: string) {
    if (value === 'off') playerSleep.set({ deadline: null, atEpisodeEnd: false })
    else if (value === 'end') playerSleep.set({ deadline: null, atEpisodeEnd: true })
    else playerSleep.set({ deadline: Date.now() + Number(value) * 60_000, atEpisodeEnd: false })
    playerNotice.set(value === 'off' ? 'Sleep timer cleared' : value === 'end' ? 'Sleep after this episode' : `Sleep timer set for ${value} minutes`)
  }
  function markLoopA() {
    playerAbLoop.set({ a: pos, b: null })
    cmd('set', ['ab-loop-a', pos.toFixed(3)])
    cmd('set', ['ab-loop-b', 'no'])
    playerNotice.set(`Loop start set at ${fmt(pos)}`)
  }
  function markLoopB() {
    const a = $playerAbLoop.a
    if (a == null || pos <= a + 0.25) {
      playerNotice.set('Set loop A before loop B')
      return
    }
    playerAbLoop.set({ a, b: pos })
    cmd('set', ['ab-loop-b', pos.toFixed(3)])
    playerNotice.set(`Looping ${fmt(a)} – ${fmt(pos)}`)
  }
  function clearLoop() {
    playerAbLoop.set({ a: null, b: null })
    cmd('set', ['ab-loop-a', 'no'])
    cmd('set', ['ab-loop-b', 'no'])
    playerNotice.set('A/B loop cleared')
  }
  async function toggleGifRecording() {
    // Recording (or stopping) from a menu is the menu's last word: it gets out of the way.
    closePlayerMenus()
    if ($gifRecordingStart == null) {
      captureBusy = true
      try {
        await playerGifStart($gifIncludeSubtitles)
        gifRecordingStart.set(pos)
        playerNotice.set(`GIF recording started · press ${gm ? 'R4' : 'O'} to stop`)
      } catch {
        playerNotice.set('GIF recording failed to start')
      } finally { captureBusy = false }
      return
    }
    const startedAt = $gifRecordingStart
    gifRecordingStart.set(null)
    captureBusy = true
    playerNotice.set('Encoding GIF…')
    try {
      const background = await playerGifStop({ startSec: startedAt ?? Math.max(0, pos - 3), endSec: pos })
      playerNotice.set(background ? 'Saving GIF in background…' : 'GIF saved to Pictures/izumi')
    } catch (error) {
      playerNotice.set(
        String(error).includes('ffmpeg-unavailable')
          ? 'GIF recording needs ffmpeg installed'
          : String(error).includes('gif-no-frames')
            ? `GIF was too short — hold ${gm ? 'R4' : 'O'} a bit longer`
            : 'GIF recording failed',
      )
    } finally { captureBusy = false }
  }
  async function saveRecentClip() {
    if (pos < 0.5) return
    captureBusy = true
    playerNotice.set('Encoding recent clip…')
    try {
      await invoke('player_capture_segment', { kind: 'clip', startSec: Math.max(0, pos - 30), endSec: pos })
      playerNotice.set('Recent clip saved to Pictures/izumi')
    } catch (error) {
      playerNotice.set(String(error).includes('ffmpeg-unavailable') ? 'Clip capture needs ffmpeg installed' : 'Clip capture failed')
    } finally { captureBusy = false }
  }

  let volume = $state(100)
  let muted = $state(false)
  // Dragging the range fires oninput per integer step (0–130), so pushing the IPC synchronously
  // queued ~130 back-to-back player_command round-trips per drag; mpv only needs the final value.
  // rAF-coalesce to one set/frame (mirrors scrub.ts). Visual state updates synchronously so the
  // slider still tracks the cursor; the trailing oninput always schedules a flush of the last value.
  let volPending = false
  let volLatest = 100
  function flushVolume() {
    volPending = false
    cmd('set', ['volume', String(volLatest)])
    // `toggleMute` used to be the only writer of mpv's `mute`, while the slider inferred `muted`
    // locally — so dragging up from a muted player showed an unmuted speaker at the new volume
    // with the audio still fully silent (and dragging to 0 showed a muted icon on an unmuted core).
    // The slider owns both properties now, so what you see is what mpv is doing.
    cmd('set', ['mute', volLatest === 0 ? 'yes' : 'no'])
  }
  function setVolume(e: Event) {
    applyVolume(Number((e.target as HTMLInputElement).value))
  }
  function applyVolume(value: number) {
    volume = value
    muted = volume === 0
    volLatest = volume
    if (!volPending) { volPending = true; requestAnimationFrame(flushVolume) }
  }
  // The range input's own drag ignores a finger (Chromium jumps to the touch point, then drops the
  // moves). Capture the pointer and follow it, as the seek bar does, for every pointer type.
  function volumeAtPointer(e: PointerEvent) {
    const input = e.currentTarget as HTMLInputElement
    const box = input.getBoundingClientRect()
    if (box.width <= 0) return
    const value = Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * Number(input.max))
    input.value = String(value)
    applyVolume(value)
  }
  function onVolumePointerDown(e: PointerEvent) {
    try { (e.currentTarget as HTMLInputElement).setPointerCapture(e.pointerId) } catch { /* pointer already gone */ }
    volumeAtPointer(e)
  }
  function onVolumePointerMove(e: PointerEvent) {
    if ((e.currentTarget as HTMLInputElement).hasPointerCapture(e.pointerId)) volumeAtPointer(e)
  }
  function toggleMute() {
    muted = !muted
    cmd('set', ['mute', muted ? 'yes' : 'no'])
  }

  // Controls is conditionally mounted (it unmounts on the 3s auto-hide) but mpv's speed/volume/mute
  // are global and persist across the session — so a fresh mount otherwise showed the $state defaults
  // (1× / 100 / unmuted) while playback ran at the real values, and the next click snapped mpv to the
  // wrong displayed value. Seed local state from mpv on (re)mount. `mute` is a yes/no flag, not a float.
  onMount(() => {
    // Keyboard shortcuts are handled by PlayerOverlay, outside this conditionally-mounted
    // component. Follow mpv's observed property so every mute path updates this icon.
    const unlistenMuted = listen<boolean>('player-muted', (event) => {
      muted = event.payload
    })
    const onQuality = (event: Event) => applyQualityInfo((event as CustomEvent<QualityInfo>).detail)
    window.addEventListener('izumi-drm-quality', onQuality)
    window.addEventListener('player-menu-close', closePlayerMenus)
    const onMenuNav = (event: Event) => {
      if (!gm || !showOptions || get(deckKeyboardWarning)) return
      const dir = (event as CustomEvent<'up' | 'down' | 'left' | 'right'>).detail
      if (dir === 'up') gmMove(-1)
      else if (dir === 'down') gmMove(1)
      else if (dir === 'right') gmActivate()
      else if (dir === 'left') gmBack()
    }
    window.addEventListener('player-menu-nav', onMenuNav)
    const onOpenSettings = () => { if (!showOptions) toggleOptions() }
    window.addEventListener('player-open-settings', onOpenSettings)
    // Right-click on the video (PlayerOverlay reveals the bar, then hands the point on).
    const onContextMenu = (event: Event) => {
      window.dispatchEvent(new Event('player-menu-close'))
      menuAt = (event as CustomEvent<{ x: number; y: number }>).detail
    }
    window.addEventListener('player-context-menu', onContextMenu)
    const unPad = listenSafe<{ name: string; pressed: boolean }>('gamepad-input', (e) => {
      if (!gm || !showOptions || !e.payload.pressed || get(deckKeyboardWarning)) return
      // Directions are owned by the app-wide repeat translator, which dispatches
      // `player-menu-nav`. Handling the same raw edge here moved two rows per press.
      switch (e.payload.name) {
        case 'a':
          gmActivate(); break
        case 'b': gmBack(); break
      }
    })
    void (async () => {
      try {
        const sp = parseFloat(await invoke<string>('player_get_property', { name: 'speed' }))
        if (!Number.isNaN(sp)) speed = sp
      } catch { /* no player yet — keep default */ }
      try {
        const vol = parseFloat(await invoke<string>('player_get_property', { name: 'volume' }))
        if (!Number.isNaN(vol)) { volume = vol; volLatest = vol }
      } catch { /* no player yet — keep default */ }
      try {
        muted = (await invoke<string>('player_get_property', { name: 'mute' })) === 'yes'
      } catch { /* no player yet — keep default */ }
    })()
    return () => {
      unPad()
      window.removeEventListener('izumi-drm-quality', onQuality)
      window.removeEventListener('player-menu-close', closePlayerMenus)
      window.removeEventListener('player-menu-nav', onMenuNav)
      window.removeEventListener('player-open-settings', onOpenSettings)
      window.removeEventListener('player-context-menu', onContextMenu)
      void unlistenMuted.then((unlisten) => unlisten())
      playerMenuOpen.set(false)
      playerSideSheetOpen.set(false)
    }
  })

  // Track menu (subtitle/audio) — populated lazily from mpv's track-list.
  type Track = {
    id: number; type: string; title?: string; lang?: string; selected?: boolean
    codec?: string; channels?: number; default?: boolean; forced?: boolean
    external?: boolean; externalFilename?: string
  }
  let tracks = $state<Track[]>([])
  let secondaryId = $state('no')
  let showTracks = $state(false)
  // Desktop track menu is a two-level drill-down (root [Audio, Subtitles] → the chosen
  // category's list) with a Miller-column slide. `menuLevel`/`detailCat` drive the slide;
  // `rootH`/`detailH` are the measured column heights so the panel morphs to fit.
  let menuLevel = $state<'root' | 'detail'>('root')
  let detailCat = $state<'audio' | 'subs' | 'server' | 'captions' | 'secondary' | 'dev' | 'online' | 'translate' | 'style' | 'chapters'>('audio')

  // Subtitle style presets: capture the active ASS track's fonting (mpv sub-ass-extradata) and
  // save it under the release group's name; picking a saved preset overrides styling for THIS
  // session only (PlayerOverlay's style effect prefers `sessionSubtitleStyle`; settings untouched).
  let styleSaveName = $state('')
  let capturedStyle = $state<ReturnType<typeof captureFromExtradata>>(null)
  async function openStyleDetail() {
    openDetail('style')
    capturedStyle = null
    try {
      capturedStyle = captureFromExtradata(await invoke<string>('player_get_property', { name: 'sub-ass-extradata' }))
    }
    catch { capturedStyle = null }
    styleSaveName = subtitlePresetSourceName({
      group: get(bingeSource)?.group,
      title: get(nowPlayingMedia)?.media.title?.userPreferred,
    })
  }
  function saveCapturedStyle() {
    if (!capturedStyle) return
    const preset = saveSubtitlePreset(styleSaveName, capturedStyle, {
      group: get(bingeSource)?.group,
      title: get(nowPlayingMedia)?.media.title?.userPreferred ?? undefined,
    })
    pickSessionSubtitleStyle(preset) // hearing is believing — show the saved look right away
    playerNotice.set(`Saved subtitle style “${preset.name}”`)
    void invoke<string>('player_get_property', { name: 'path' }).catch(() => '')
      .then((path) => saveSubtitleStyleFonts(path, preset.style))
      .then((fonts) => { if (fonts.length) playerNotice.set(`Saved subtitle style “${preset.name}” with its fonts (${fonts.join(', ')})`) })
  }

  // Dev-only tools, reached through the track menu (Subtitles/Audio) as a third "Dev tools"
  // category. import.meta.env.DEV is compiled to a literal false in production, so both the row
  // and this whole block are tree-shaken out of a release build. Copy URL is the first tool;
  // the list is an array so more can be dropped in later.
  const dev = import.meta.env.DEV
  function copyUrl() {
    const url = get(nowPlayingUrl)
    const ok = !!url && copyToClipboard(url)
    playerNotice.set(ok ? 'Video URL copied' : 'No video URL to copy')
  }
  const devTools: { label: string; run: () => void }[] = [{ label: 'Copy URL', run: copyUrl }]
  let rootH = $state(0), detailH = $state(0)
  async function refreshTracks() {
    try {
      const raw = await playerTracks()
      tracks = JSON.parse(raw) as Track[]
      // Game mode draws the bar's words and the sheet's rows from the page: have it look again.
      if (native) bumpPlayerOverlay()
      secondaryId = await playerGetProperty('secondary-sid').catch(() => 'no')
    }
    catch (e) {
      console.warn('track-list unavailable', e)
      tracks = []
    }
  }
  async function loadTracks() {
    showOptions = false
    showEpisodes = false
    if (gm) {
      window.dispatchEvent(new Event('gm-open-tracks'))
      return
    }
    showTracks = !showTracks
    menuLevel = 'root'
    if (showTracks) await refreshTracks()
  }
  // A sidecar or add-on subtitle can finish while this menu is already open. Refresh its live mpv
  // snapshot after every successful sub-add so "Loading subtitles…" turns into selectable tracks in
  // place. The settings sheet and the bar's Audio and Subtitles words read the same list.
  $effect(() => {
    const revision = $torrentSubtitleState.revision + $lateSubtitleRevision
    if ((showTracks || showOptions || trackWords) && revision > 0) void refreshTracks()
  })
  // The words show only for a page that exists, so the bar needs the list as soon as it mounts.
  $effect(() => { if (trackWords) void refreshTracks() })
  const subs = $derived(tracks.filter((t) => t.type === 'sub'))
  const captions = $derived(tracks.filter((t) => t.type === 'caption'))
  const audios = $derived(tracks.filter((t) => t.type === 'audio'))
  // Settings sheet pages: Audio only for a real choice (a protected stream's presentations count),
  // Subtitles for any subtitle track or closed caption, listed together after Off.
  const hasAudioPage = $derived(audios.length > 1)
  const gmSubTracks = $derived([...subs, ...captions])
  const hasSubPage = $derived(gmSubTracks.length > 0)
  // The sheet's root rows. The highlight and gmActivate both index this list: a new row needs its key
  // here, its own `gmRootKeys.indexOf` highlight in the sheet and a branch in gmActivate.
  // shortcut: a track list that lands while the sheet is open shifts the rows under a held index;
  // key the highlight by row if that is ever noticeable.
  const gmRootKeys = $derived([...(hasAudioPage ? ['audio'] : []), ...(hasSubPage ? ['subs'] : []), 'source', 'speed', ...(qualityInfo.heights.length ? ['quality'] : []), 'fit', 'position', 'tools'] as string[])

  // Language-forward, deduped track labels — shared with the Game-mode picker so the two
  // never diverge. Leads with the language name (a multi-language Blu-ray's subtitle tracks
  // are only told apart by language, not their identical "Full Subtitles"/codec title). See
  // track-label.ts.
  const label = (track: Track, group: Track[]) =>
    trackLabel(track, group, { filename: $nowPlayingStream.filename })
  function pick(kind: 'sid' | 'aid' | 'secondary-sid' | 'ccid', id: number) {
    cmd('set', [kind, id < 0 ? 'no' : String(id)]) // -1: the settings sheet's subtitles Off
    if (kind === 'secondary-sid') { secondaryId = String(id); return }
    const type = kind === 'sid' ? 'sub' : kind === 'ccid' ? 'caption' : 'audio'
    const selected = tracks.find((track) => track.type === type && track.id === id) ?? null
    rememberSeriesTrack($nowPlaying.id, type === 'audio' ? 'audio' : 'subtitle', selected)
    tracks = tracks.map((t) => {
      if (t.type === type) return { ...t, selected: t.id === id }
      if ((kind === 'sid' || kind === 'ccid') && (t.type === 'sub' || t.type === 'caption')) {
        return { ...t, selected: false }
      }
      return t
    })
    if (kind === 'sid' && $subtitleAutoSync) void autoSyncSelectedSubtitle(tracks, dur, true)
  }
  // A settings sheet pick, on the ☰ menu's own path: playerTracks lists a protected stream's
  // presentations and playerCommand switches to one on `set aid|sid`. Off clears closed captions
  // too (only a webview player has them).
  function gmPickTrack(track: Track | null) {
    if (!track && captions.length) cmd('set', ['ccid', 'no'])
    pick(track?.type === 'audio' ? 'aid' : track?.type === 'caption' ? 'ccid' : 'sid', track?.id ?? -1)
    gmOpenPage('root')
    chosen()
  }
  // The theme's Audio and Subtitles words open straight on their page: the settings sheet's in Game
  // mode, the tracks menu's on desktop (Closed captions when a stream has no subtitles).
  function openTrackPage(page: 'audio' | 'subs') {
    if (gm) {
      if (!showOptions) toggleOptions()
      gmOpenPage(page)
      return
    }
    const cat = page === 'subs' && !subs.length ? 'captions' : page
    showTracks = !(showTracks && menuLevel === 'detail' && detailCat === cat)
    showOptions = false
    showEpisodes = false
    openDetail(cat)
    if (showTracks) void refreshTracks()
  }
  // Index-driven like the rest of the sheet, so a long track list scrolls its highlight into view.
  let gmListEl = $state<HTMLElement>()
  $effect(() => {
    gmListEl?.querySelectorAll('.gm-set-row')[gmSetIdx]?.scrollIntoView({ block: 'nearest' })
  })

  // Desktop drill-down helpers. `detailItems` is the chosen category's track list;
  // `curLabel` is what shows on the collapsed root row for each category (the active
  // track, or "Off"). `pickLeaf` sets the track then slides back to the root.
  const detailItems = $derived(detailCat === 'audio' ? audios : detailCat === 'captions' ? captions : subs)
  const detailTitle = $derived(detailCat === 'audio' ? 'Audio' : detailCat === 'server' ? 'Server' : detailCat === 'captions' ? 'Closed captions' : detailCat === 'secondary' ? 'Secondary subtitles' : detailCat === 'dev' ? 'Dev tools' : detailCat === 'online' ? 'Online subtitles' : detailCat === 'translate' ? m.player_translation_title() : detailCat === 'style' ? 'Subtitle style' : detailCat === 'chapters' ? 'Chapters' : 'Subtitles')
  // Controls unmounts entirely when the bar is hidden (PlayerOverlay only mounts it while its
  // `controlsVisible` is true), so this only runs while the bar is actually on screen — one lookup
  // shared by the track-menu highlight below and the overlay label further down.
  const chapterIdx = $derived(activeChapterIndex($chapterStore, pos))
  // The menu highlight only needs to mean anything while the chapters detail pane is open — showing
  // a "current" row for a closed menu would be pointless, so this stays -1 otherwise.
  const activeChapter = $derived(showTracks && detailCat === 'chapters' ? chapterIdx : -1)
  // Generic titles ("Chapter 1", a bare number — see isGenericChapterTitle) are suppressed rather
  // than shown: they cost screen space and tell the user nothing the seekbar doesn't already.
  const activeChapterTitle = $derived.by(() => {
    const c = $chapterStore[chapterIdx]
    if (!c || isGenericChapterTitle(c.title ?? '')) return ''
    return c.title.trim()
  })
  const leafKind = $derived<'aid' | 'sid' | 'secondary-sid' | 'ccid'>(
    detailCat === 'audio' ? 'aid' : detailCat === 'secondary' ? 'secondary-sid' : detailCat === 'captions' ? 'ccid' : 'sid',
  )
  const detailOff = $derived(detailCat === 'secondary' ? secondaryId === 'no' : !detailItems.some((t) => t.selected)) // nothing selected ⇒ "Off" is active
  const curLabel = (group: Track[]) => {
    const on = group.find((t) => t.selected)
    return on ? label(on, group) : 'Off'
  }
  const curAudioLabel = $derived(curLabel(audios))
  const curSubLabel = $derived(
    !subs.length && $torrentSubtitleState.status === 'loading'
      ? 'Loading…'
      : !subs.length
        ? 'Unavailable'
        : curLabel(subs),
  )
  const curCaptionLabel = $derived(curLabel(captions))
  const gmSubLabel = $derived(subs.some((t) => t.selected) ? curSubLabel : curCaptionLabel)
  const curServerLabel = $derived(serverMenuLabels[0] ?? 'Current server')
  const curSecondaryLabel = $derived.by(() => {
    const track = subs.find((item) => String(item.id) === secondaryId)
    return track ? label(track, subs) : 'Off'
  })
  function openDetail(cat: 'audio' | 'subs' | 'server' | 'captions' | 'secondary' | 'dev' | 'online' | 'translate' | 'style' | 'chapters') {
    detailCat = cat
    menuLevel = 'detail'
  }
  // Disable the category (mpv uses aid/sid = "no"; 0 isn't a valid track id).
  function pickOff() {
    if (detailCat === 'secondary') { cmd('set', ['secondary-sid', 'no']); secondaryId = 'no'; return }
    const type = detailCat === 'audio' ? 'audio' : detailCat === 'captions' ? 'caption' : 'sub'
    cmd('set', [leafKind, 'no'])
    if (type !== 'audio') rememberSeriesTrack($nowPlaying.id, 'subtitle', null)
    tracks = tracks.map((t) => (t.type === type ? { ...t, selected: false } : t))
  }

  // Online subtitles (OpenSubtitles / SubDL): candidates are searched on play and stashed in
  // `onlineSubCandidates`; picking a row hands the byte work to Rust, which downloads + normalizes
  // + live `sub-add`s it, after which we re-read the track-list so the new sub shows selected.
  let subQuery = $state('')
  let downloadingKey = $state<string | null>(null)
  // Titles of the currently-selected sub tracks — a candidate shows its Check when a selected
  // track carries the exact title we passed to `sub-add`.
  const loadedSubTitles = $derived(subs.filter((s) => s.selected).map((s) => s.title ?? ''))
  function reSearchOnline() { void searchOnlineSubtitles() }
  function onSubQueryKey(e: KeyboardEvent) { if (e.key === 'Enter') { e.preventDefault(); reSearchOnline() } }
  // The manual box filters the already-fetched candidates client-side (release/lang substring); the
  // refresh button / Enter re-fetches from the providers (id-based) for the current episode.
  const filteredCandidates = $derived(
    subQuery.trim()
      ? $onlineSubCandidates.items.filter((c) => `${c.lang ?? ''} ${c.release ?? ''}`.toLowerCase().includes(subQuery.trim().toLowerCase()))
      : $onlineSubCandidates.items,
  )
  async function addOnlineSub(c: SubtitleCandidate) {
    downloadingKey = candidateKey(c)
    try {
      await invoke('player_add_subtitle', downloadArgs(c, get(openSubtitlesToken)))
      tracks = JSON.parse(await playerTracks()) as Track[]
      subtitleNotice.set('')
      if ($subtitleAutoSync) void autoSyncSelectedSubtitle(tracks, dur, true)
      chosen()
    }
    catch (e) {
      console.warn('add online subtitle failed', e)
      subtitleNotice.set(subtitleErrorNotice(c.provider, e))
    }
    finally { downloadingKey = null }
  }

  // A subtitle file from disk: mpv reads the path itself and shows it at once.
  async function addSubtitleFile() {
    const path = await open({ filters: [{ name: 'Subtitles', extensions: ['srt', 'ass', 'ssa', 'vtt'] }] }).catch(() => null)
    if (typeof path !== 'string') return
    try {
      await playerCommand('sub-add', [path, 'select'])
      tracks = JSON.parse(await playerTracks()) as Track[]
    }
    catch (e) {
      console.warn('add subtitle file failed', e)
      playerNotice.set('That subtitle file could not be loaded')
    }
  }

  // Translate subtitles. The job lives in $lib/player/subtitle-translation, not here: this
  // component unmounts whenever the bar hides, and a translation outlasts that.
  let translateSourceId = $state<number | null>(null)
  const translateSources = $derived(subs.filter(isTranslatable))
  const translateTarget = $derived(findLanguage($subtitleTranslationTarget) ?? defaultTranslationLanguage())
  const translateSource = $derived(translateSources.find((t) => t.id === translateSourceId) ?? null)
  // Before any language is picked, the one the interface is in is offered, and the track may be in
  // it already: translating that would only cost the viewer a request for the same lines.
  const translateSameLanguage = $derived(!!translateSource && sameLanguage(translateSource.lang, translateTarget.code))
  const translation = $derived($subtitleTranslation.loadId === $playerLoadId
    ? $subtitleTranslation
    : { status: 'idle' as const, done: 0, total: 0, message: '', loadId: $playerLoadId })
  // The service is the shared AI model and the viewer has not set one up: said here, rather than
  // after a press that would read the track for nothing.
  const translateNoModel = $derived(usesModel($subtitleTranslationProvider) && !($aiProvider && $aiBaseUrl.trim()))
  function openTranslate() {
    openDetail('translate')
    // The track showing now is offered first; a choice outlives the menu.
    if (!translateSources.some((t) => t.id === translateSourceId)) {
      translateSourceId = (subs.find((t) => t.selected && isTranslatable(t)) ?? translateSources[0])?.id ?? null
    }
    if (!$subtitleTranslationTarget) $subtitleTranslationTarget = translateTarget.code
  }
  async function startTranslation() {
    const track = translateSources.find((t) => t.id === translateSourceId) ?? translateSources[0]
    if (!track) return
    if (await translateSubtitleTrack(track, tracks, $subtitleTranslationTarget || translateTarget.code)) chosen()
  }

  // Episode switcher (Player buttons › Episodes, or the right-click menu).
  let showEpisodes = $state(false)
  // Its series title leaves the player the way Back does, then opens the series page.
  async function openSeries(media: Media) {
    await onclose()
    await openSeriesPage(media)
  }
  function toggleEpisodes() {
    const opening = !showEpisodes
    closePlayerMenus()
    showEpisodes = opening
  }

  // Right-click menu: each item runs its control-bar button's handler; hints are the user's hotkeys.
  let menuAt = $state<{ x: number; y: number } | null>(null)
  let root = $state<HTMLElement>()
  let castButton = $state<{ toggle: () => void }>()
  const hint = (id: HotkeyId) => displayBinding(effectiveBinding(id, $hotkeyBindings, $isMacOS), $isMacOS)
  // Download saves this episode from the source playing it. Not offered for a saved file or a
  // search box release (no title to download by).
  const downloadable = $derived(recovery && recovery.episode != null && !recovery.media.release ? savableStream(recovery.current) : undefined)
  function downloadPlaying() {
    if (!recovery || recovery.episode == null || !downloadable) return
    const had = downloadOf(recovery.media.id, recovery.episode)
    enqueue(recovery.media, recovery.episode, currentDownloadPreferences(), undefined, downloadable)
    playerNotice.set(had && had.status !== 'error' ? 'This episode is already in Downloads' : `Downloading episode ${recovery.episode}`)
  }
  const contextItems = $derived.by((): PlayerMenuItem[] => [
    { label: paused ? 'Play' : 'Pause', icon: paused ? Play : Pause, hint: hint('playerPlayPause'), run: togglePlay },
    ...(hasPrev ? [{ label: 'Previous episode', icon: SkipBack, hint: hint('playerPreviousEpisode'), run: () => playPrev(undefined, !paused) }] : []),
    ...(hasNext ? [{ label: 'Next episode', icon: SkipForward, hint: hint('playerNextEpisode'), run: () => playNext(undefined, !paused) }] : []),
    ...(hasEpisodes ? [{ label: 'Episodes', icon: ListVideo, run: toggleEpisodes }] : []),
    { label: 'Speed', icon: Gauge, value: `${speed}×`, divider: true, submenu: speeds.map((s) => ({ label: `${s}×`, checked: speed === s, run: () => setSpeed(s) })) },
    { label: 'Audio and subtitles', icon: Captions, run: () => void loadTracks() },
    // After the flush: the closing menu's playerMenuOpen write must not land after the Cast list's.
    { label: 'Cast', icon: Cast, run: () => void tick().then(() => castButton?.toggle()) },
    { label: 'Screenshot', icon: Camera, hint: hint('playerScreenshot'), divider: true, run: screenshot },
    ...(downloadable ? [{ label: 'Download', icon: Download, run: downloadPlaying }] : []),
    { label: 'Miniplayer', icon: PictureInPicture, run: togglePictureInPicture },
    { label: $fullscreen ? 'Exit fullscreen' : 'Fullscreen', icon: $fullscreen ? Minimize : Maximize, hint: hint('playerFullscreen'), run: toggleFullscreen },
    { label: $playerStatsOpen ? 'Hide stats' : 'Show stats', icon: Activity, hint: hint('playerStats'), run: () => playerStatsOpen.update((value) => !value) },
  ])

  // Keep Controls mounted (and the overlay full-viewport) while a popover is open. Reset on
  // unmount so the flag cannot stick true after the player closes.
  $effect(() => {
    playerMenuOpen.set(showOptions || showTracks || showEpisodes || !!menuAt || !!$openPluginPanel)
    playerSideSheetOpen.set(native && (showOptions || showTracks))
  })
  // A closed player never reopens with a plugin panel up.
  $effect(() => () => openPluginPanel.set(null))
</script>

<!-- Now-playing title, reused above the seek bar (default) or at the top (Game-mode option). -->
{#snippet titleBlock(big: boolean)}
  {#if np.animeTitle && !hideTitle}
    <div data-part="player.heading" class="min-w-0 pt-0.5 [text-shadow:0_1px_4px_rgba(0,0,0,.7)]">
      <div data-part="player.title" data-gm-title class="line-clamp-1 text-white {big ? 'text-3xl font-black leading-tight drop-shadow' : 'text-lg font-semibold'}">{np.animeTitle}</div>
      {#if np.episode != null}
        <div data-part="player.episode" data-episode={np.episode} data-season={episodeMeta?.season || undefined} data-season-episode={episodeMeta?.season ? episodeMeta.seasonEpisode ?? np.episode : undefined} data-gm-episode class="line-clamp-1 {big ? 'text-lg font-semibold leading-snug text-white/75' : 'text-sm font-normal text-white/60'}">
          {#if controls.title === 'episode'}
            <span data-part="player.episode.number">E{np.episode}</span>{#if episodeTitle}{' '}<span data-part="player.episode.name">{episodeTitle}</span>{/if}
          {:else}
            Episode {np.episode}{np.total ? ` / ${np.total}` : ''}
          {/if}
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

<!-- stopPropagation: control clicks must not bubble to the video click-to-pause. -->
<div bind:this={root} data-slot="player.controls" data-variant={gm ? 'game' : 'desktop'} data-gm-control-root data-theme-unthemed={gm || undefined} use:protectedSurface={gm} class="pointer-events-none absolute inset-0" onclick={(e) => e.stopPropagation()} role="presentation">
  <!-- Top bar: Back button (Desktop only — Game mode uses the B button to leave, so no
       redundant on-screen Back) and, when the Game-mode "title at top" option is on, the
       title. Rendered only when it has something to show. -->
  {#if (!gm && !hideBack) || titleTop}
    <!-- Back sits on the player's top row, vertically centred with the P2P readout: `pt-2` + the
         36px pill puts its centre 26px down, the same as the readout's `pt-3` + 28px line.
         Windowed playback keeps the custom titlebar (a fixed top-0 z-50 drag strip, 32px tall)
         ABOVE this z-20 overlay, which used to swallow clicks on the top of the pill. While this bar
         is up (`underTitlebar`), the titlebar turns pointer-transparent except for its own buttons,
         and the strip below takes over window dragging (and double-click maximise) over the video;
         Back paints above the strip, and Tauri never drags from a button. -->
    <!-- Same reasoning as the bottom bar: this bar spans the full width for the sake of one Back
         button, so leaving it pointer-events-auto made the entire top of the video a click-to-pause
         dead zone. The button and the 32px drag strip opt back in; the rest falls through. -->
    <div data-part="player.top" data-gm-bar class="pointer-events-none absolute inset-x-0 top-0 flex items-center gap-4 bg-gradient-to-b from-black/70 to-transparent {gm ? 'px-8 py-6' : 'px-4 pb-3 pt-2'} {macBack ? 'h-14' : ''}"
         style:padding-left={backInset}>
      {#if underTitlebar}
        <div data-tauri-drag-region class="pointer-events-auto absolute inset-x-0 top-0 h-8"></div>
      {/if}
      {#if macBack && !hideBack}
        <!-- Discord's macOS titlebar arrow: no container, its measured #bebec3, white on hover. -->
        <button data-part="button" data-variant="ghost" data-control="back" data-focusable onclick={onclose} aria-label="Back" title="Back"
                style:left={macBack.left} style:top={macBack.top}
                class="pointer-events-auto absolute grid size-6 select-none place-items-center text-[#bebec3] transition-colors duration-[120ms] ease-[cubic-bezier(.23,1,.32,1)] hover:text-white">
          <ArrowLeft size={16} strokeWidth={2.25} />
        </button>
      {:else if !gm && !hideBack}
        <!-- Navigator's Back: a 36px filled near-black circle with a 20px white arrow and no label; the
             hover lightens it on Navigator's 120ms ease-out. -->
        <button data-part="button" data-variant="ghost" data-control="back" data-focusable onclick={onclose} aria-label="Back" title="Back"
                class="pointer-events-auto relative grid size-9 shrink-0 select-none place-items-center rounded-full bg-[#1a1a1a] text-white transition-colors duration-[120ms] ease-[cubic-bezier(.23,1,.32,1)] hover:bg-[color-mix(in_oklab,#1a1a1a_85%,white_15%)]">
          <ArrowLeft size={20} />
        </button>
      {/if}
      {#if titleTop}<div class="min-w-0 flex-1">{@render titleBlock(true)}</div>{/if}
    </div>
  {/if}

  <!-- Bottom control bar: a gradient that floats over the video. Works identically on Desktop
       (subsurface below the webview) and Game mode (gamescope layer-shell surface below the
       webview) — the compositor blends the transparent webview over the video either way. -->
  <!-- The CONTAINER is pointer-events-none on purpose. It is `inset-x-0 bottom-0` with `pt-20`, so
       it reaches ~80px above the seek bar plus the side gutters and the title — and while it was
       pointer-events-auto, every click in that band was swallowed by the root's stopPropagation
       and did nothing at all. Click-to-pause only worked once you got clear of the whole gradient.
       Only the rows that actually ARE controls opt back in below; the gradient, the padding and the
       title now fall through to the overlay's click-to-pause. The Seekbar keeps its own `py-3` grab
       padding, so there is still a forgiving band that seeks rather than pausing. -->
  <div data-part="player.bottom" data-gm-bar class="pointer-events-none absolute inset-x-0 bottom-0 {gm ? 'bg-gradient-to-t from-black/80 via-black/40 to-transparent px-8 pb-6 pt-14' : 'bg-gradient-to-t from-black/85 via-black/45 to-transparent px-6 pb-5 pt-20'}">
    <!-- Now-playing title above the seek bar (unless it's been moved to the top). Scales up
         in Game mode to match the enlarged controls. -->
    {#if !titleTop}
      {#if endsAt}
        <div class="mb-2 flex min-w-0 items-center justify-between gap-4">
          <div class="min-w-0 flex-1">{@render titleBlock(gm)}</div>
          <span data-part="player.endtime" class="shrink-0 whitespace-nowrap text-sm text-white/70">Ends at {endsAt}</span>
        </div>
      {:else}
        <div class="mb-2">{@render titleBlock(gm)}</div>
      {/if}
    {/if}

    <!-- Game mode: flank the bar with current + total time (Crunchy-Deck style) so the bar itself
         is narrower; Desktop keeps the full-width bar with the time in the button row. -->
    {#if gm}
      <div class="pointer-events-auto flex items-center gap-3">
        <!-- XWayland's visible time/bar pixels come from mpv's live OSD, so these HTML elements
             become transparent measurement/hit targets there. Native Wayland paints them live. -->
        <span data-part="player.time" data-variant="elapsed" class="w-16 shrink-0 select-none text-right font-mono text-base tabular-nums" class:opacity-0={native}>{fmt(pos)}</span>
        <div class="min-w-0 flex-1"><Seekbar {pos} {dur} {buffer} {segments} chapters={$chapterStore} {gm} {native} onseek={seekTo} {onscrubinput} /></div>
        <span data-part="player.time" data-variant="total" class="w-16 shrink-0 select-none font-mono text-base tabular-nums" class:opacity-0={native}>{fmt(dur)}</span>
      </div>
    {:else if controls.time === 'default'}
      <div class="pointer-events-auto"><Seekbar {pos} {dur} {buffer} {segments} chapters={$chapterStore} {gm} {native} onseek={seekTo} {onscrubinput} /></div>
    {:else}
      <div class="pointer-events-auto flex items-center gap-3">
        {#if controls.time === 'split'}<span data-part="player.time" data-variant="elapsed" class="w-16 shrink-0 select-none font-mono text-sm tabular-nums">{fmt(pos)}</span>{/if}
        <div class="min-w-0 flex-1"><Seekbar {pos} {dur} {buffer} {segments} chapters={$chapterStore} {gm} {native} onseek={seekTo} {onscrubinput} /></div>
        {#if dur > 0}<span data-part="player.time" data-variant={controls.time === 'split' ? 'total' : 'remaining'} class="w-16 shrink-0 select-none text-right font-mono text-sm tabular-nums">{fmt(controls.time === 'split' ? dur : Math.max(0, dur - pos))}</span>{/if}
      </div>
    {/if}

    <div data-part="player.row" class="pointer-events-auto mt-1 flex items-center gap-3 text-white {gm ? 'gap-4' : ''}">
      <div data-part="player.transport" class="flex items-center gap-3 {gm ? 'gap-4' : ''}">
      {#if controls.buttons.includes('restart')}
        <button data-part="player.control" data-control="restart" data-focusable class={iconBtn} onclick={() => cmd('seek', ['0', 'absolute'])} aria-label="Restart"><RotateCcw size={icSize} /></button>
      {/if}
      {#if hasPrev && !hiddenControls.has('episode-nav')}
        <button data-part="player.control" data-control="previous" data-focusable class={iconBtn} onclick={() => (gm ? episodeStep(-1) : playPrev(undefined, !paused))} aria-label="Previous episode"><SkipBack size={icSize} fill="currentColor" /></button>
      {/if}
      {#if controls.seekButtons && !gm}
        <button data-part="player.control" data-control="rewind" data-focusable class="{iconBtn} relative" onclick={() => seekBy(-$seekDuration)} aria-label={`Back ${$seekDuration} seconds`}>
          <RotateCcw size={icSize} /><span data-part="player.control.step" class="pointer-events-none absolute inset-0 grid place-items-center pt-[3px] text-[0.55rem] font-bold">{$seekDuration}</span>
        </button>
      {/if}
      <!-- Play/pause: Game mode gets a filled white circle (no outline) — the primary,
           thumb-sized touch target; Desktop keeps the subtle hover-only button. -->
      <button data-part="button" data-variant="icon" data-control="play" data-focusable onclick={togglePlay} aria-label={paused ? 'Play' : 'Pause'}
              class="grid place-items-center rounded-full focus-ring-inset {gm ? 'gm-play size-16 bg-white text-black shadow-lg' : 'size-10 transition hover:bg-white/15'}">
        <PlayPauseIcon {paused} size={gm ? 30 : 22} />
      </button>
      {#if controls.seekButtons && !gm}
        <button data-part="player.control" data-control="forward" data-focusable class="{iconBtn} relative" onclick={() => seekBy($seekDuration)} aria-label={`Forward ${$seekDuration} seconds`}>
          <RotateCw size={icSize} /><span data-part="player.control.step" class="pointer-events-none absolute inset-0 grid place-items-center pt-[3px] text-[0.55rem] font-bold">{$seekDuration}</span>
        </button>
      {/if}
      {#if hasNext && !hiddenControls.has('episode-nav')}
        <!-- A dot when the next episode is already resolved and will start instantly. Shown only
             when true: under the noAdd contract most episodes are NOT preloaded, so a persistent
             "not ready" state would be noise rather than information. -->
        <button
          data-part="player.control"
          data-control="next"
          data-focusable
          class="{iconBtn} relative"
          onclick={() => (gm ? episodeStep(1) : playNext(undefined, !paused))}
          aria-label={nextReady ? 'Next episode (ready to play)' : 'Next episode'}
          title={nextReady ? 'Next episode is ready — starts instantly' : undefined}
        >
          <SkipForward size={icSize} fill="currentColor" />
          {#if nextReady}
            <span class="pointer-events-none absolute right-0.5 top-0.5 size-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]"></span>
          {/if}
        </button>
      {/if}
      </div>

      <!-- Desktop shows the time here; Game mode moved it to flank the bar (above). The active
           chapter title rides along, Desktop-only — Game mode's bar is already tight on a Deck,
           and confining the experiment to one surface keeps a revert clean either way. -->
      {#if !gm}
        {#if controls.time === 'default'}
          <span data-part="player.time" data-variant="default" class="ml-1 select-none font-mono tabular-nums text-sm">{fmt(pos)} / {fmt(dur)}</span>
        {/if}
        {#if activeChapterTitle}
          <span class="hidden min-w-0 max-w-[16rem] truncate text-xs text-white/50 sm:inline">{activeChapterTitle}</span>
        {/if}
      {/if}

      <!-- relative: the Episodes panel, and the Cast list when its button is hidden, open above this row. -->
      <div data-part="player.actions" class="relative ml-auto flex items-center gap-3 {gm ? 'gap-4' : ''}">
        <!-- Volume — Desktop only; Game mode uses the Deck's hardware volume. -->
        {#if !gm}
        <div class="group/vol flex items-center gap-1">
          <button data-part="player.control" data-control="volume" data-focusable class={iconBtn} onclick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'}>
            {#if muted}<VolumeX size={icSize} />{:else}<Volume2 size={icSize} />{/if}
          </button>
          <input
            data-part="player.volume"
            data-focusable
            type="range"
            class="h-1 w-0 cursor-pointer touch-none accent-white opacity-0 transition-all duration-200 group-focus-within/vol:w-20 group-focus-within/vol:opacity-100 group-hover/vol:w-20 group-hover/vol:opacity-100"
            min="0" max="130" step="1" value={muted ? 0 : volume}
            oninput={setVolume}
            onpointerdown={onVolumePointerDown}
            onpointermove={onVolumePointerMove}
            aria-label="Volume"
          />
        </div>
        {/if}

        <!-- Plugin panels (permission player.panel): one button per running plugin that has one. -->
        {#if !gm}
          {#each $pluginRuns.filter((run) => run.panel) as run (run.id)}
            <button data-part="player.control" data-control="plugin" data-plugin={run.id} data-focusable class={iconBtn}
                    onclick={() => openPluginPanel.update((open) => (open === run.id ? null : run.id))}
                    title={run.panel?.label} aria-label={run.panel?.label} aria-expanded={$openPluginPanel === run.id}><Sparkles size={icSize} /></button>
          {/each}
        {/if}

        {#if controls.buttons.includes('fit') && !gm}
          <button data-part="player.control" data-control="fit" data-focusable class={iconBtn} onclick={() => setFit(nextFit.id)}
                  title="Video framing: {fitLabel}" aria-label="Video framing: {fitLabel}. Switch to {nextFit.label}"><FitIcon size={icSize} /></button>
        {/if}

        <!-- Playback options: speed, audio/subtitle delay, subtitle size. In Game mode it sits to
             the RIGHT of the Subtitles button (Crunchy-Deck order) via order-last. -->
        <div class="relative {gm ? 'order-last' : ''}">
          <button data-part="player.control" data-control="options" data-focusable class={iconBtn} onclick={toggleOptions} aria-label="Playback options"><Settings size={icSize} /></button>
          {#if showOptions && !gm}
            <!-- Match the subtitle picker: a compact summary column drills into one focused list
                 instead of exposing every control in one tall wall. -->
            <div data-options-menu data-part="player.menu" data-variant="options" class="absolute bottom-full right-0 z-30 mb-2 w-72 overflow-hidden rounded-xl border border-white/10 bg-neutral-900 text-sm text-white shadow-2xl [transform:translateZ(0)] [will-change:transform]">
              <div class="overflow-hidden transition-[height] duration-200 ease-out" style="height:{optionsPage === 'root' ? optionsRootH : optionsDetailH}px">
                <div class="flex w-[200%] [transition:transform_200ms_cubic-bezier(.25,1,.5,1)]" style="transform:translateX({optionsPage === 'root' ? '0' : '-50%'})">
                  <div class="w-1/2 p-2" bind:clientHeight={optionsRootH}>
                    <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={changeSource}>
                      <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                        <ServerIcon size={16} class="row-span-2 shrink-0 text-white/55" />
                        <span class="text-xs uppercase tracking-wide text-white/45">Source</span>
                        <span class="truncate">Change source</span>
                      </span>
                      <ChevronRight size={18} class="shrink-0 text-white/40" />
                    </button>
                    <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => (optionsPage = 'speed')}>
                      <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                        <Gauge size={16} class="row-span-2 shrink-0 text-white/55" />
                        <span class="text-xs uppercase tracking-wide text-white/45">Speed</span>
                        <span class="truncate tabular-nums">{speed}×</span>
                      </span>
                      <ChevronRight size={18} class="shrink-0 text-white/40" />
                    </button>
                    {#if qualityInfo.heights.length}
                      <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => (optionsPage = 'quality')}>
                        <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                          <Gauge size={16} class="row-span-2 shrink-0 text-white/55" />
                          <span class="text-xs uppercase tracking-wide text-white/45">Quality</span>
                          <span class="truncate">{qualityInfo.mode === 'auto' ? `Auto${qualityInfo.activeHeight ? ` · ${qualityInfo.activeHeight}p` : ''}` : `${qualityInfo.mode}p`}</span>
                        </span>
                        <ChevronRight size={18} class="shrink-0 text-white/40" />
                      </button>
                    {/if}
                    <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => (optionsPage = 'fit')}>
                      <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                        <Ratio size={16} class="row-span-2 shrink-0 text-white/55" />
                        <span class="text-xs uppercase tracking-wide text-white/45">Video fit</span>
                        <span class="truncate">{fitLabel}</span>
                      </span>
                      <ChevronRight size={18} class="shrink-0 text-white/40" />
                    </button>
                    <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={openSubtitleEditor}>
                      <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                        <Captions size={16} class="row-span-2 shrink-0 text-white/55" />
                        <span class="text-xs uppercase tracking-wide text-white/45">Subtitle position</span>
                        <span class="truncate">Move up or down</span>
                      </span>
                      <ChevronRight size={18} class="shrink-0 text-white/40" />
                    </button>
                    <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => (optionsPage = 'timing')}>
                      <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                        <SlidersHorizontal size={16} class="row-span-2 shrink-0 text-white/55" />
                        <span class="text-xs uppercase tracking-wide text-white/45">Sync &amp; size</span>
                        <span class="truncate">Delays and subtitle scale</span>
                      </span>
                      <ChevronRight size={18} class="shrink-0 text-white/40" />
                    </button>
                    <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => (optionsPage = 'tools')}>
                      <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2">
                        <Wrench size={16} class="row-span-2 shrink-0 text-white/55" />
                        <span class="text-xs uppercase tracking-wide text-white/45">Tools</span>
                        <span class="truncate">Sleep, loops &amp; capture</span>
                      </span>
                      <ChevronRight size={18} class="shrink-0 text-white/40" />
                    </button>
                  </div>

                  <div class="w-1/2 p-2" bind:clientHeight={optionsDetailH}>
                    <button data-part="player.menu.back" data-focusable class="mb-1 flex w-full items-center gap-1 rounded-lg px-2 py-1.5 text-left font-semibold transition hover:bg-white/10" onclick={() => (optionsPage = 'root')}>
                      <ChevronLeft size={18} class="shrink-0 text-white/60" />
                      {optionsPage === 'speed' ? 'Speed' : optionsPage === 'quality' ? 'Quality' : optionsPage === 'fit' ? 'Video fit' : optionsPage === 'timing' ? 'Sync & size' : 'Tools'}
                    </button>
                    <div class="max-h-72 overflow-y-auto">
                      {#if optionsPage === 'speed'}
                        {#each speeds as s}
                          <button data-part="player.menu.item" data-state={speed === s ? 'active' : undefined} data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left tabular-nums transition hover:bg-white/10" onclick={() => { setSpeed(s); optionsPage = 'root'; chosen() }}>
                            <span>{s}×</span>{#if speed === s}<Check size={18} class="shrink-0 text-primary" />{/if}
                          </button>
                        {/each}
                      {:else if optionsPage === 'quality'}
                        <button data-part="player.menu.item" data-state={qualityInfo.mode === 'auto' ? 'active' : undefined} data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => { void setVideoQuality('auto'); optionsPage = 'root'; chosen() }}>
                          <span>Auto{#if qualityInfo.activeHeight} · {qualityInfo.activeHeight}p{/if}</span>{#if qualityInfo.mode === 'auto'}<Check size={18} class="shrink-0 text-primary" />{/if}
                        </button>
                        {#each qualityInfo.heights as height}
                          <button data-part="player.menu.item" data-state={qualityInfo.mode === height ? 'active' : undefined} data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => { void setVideoQuality(height); optionsPage = 'root'; chosen() }}>
                            <span>{height}p</span>{#if qualityInfo.mode === height}<Check size={18} class="shrink-0 text-primary" />{/if}
                          </button>
                        {/each}
                      {:else if optionsPage === 'fit'}
                        {#each VIDEO_FITS as fit (fit.id)}
                          <button data-part="player.menu.item" data-state={$videoFit === fit.id ? 'active' : undefined} data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => { setFit(fit.id); optionsPage = 'root'; chosen() }}>
                            <span>{fit.label}</span>{#if $videoFit === fit.id}<Check size={18} class="shrink-0 text-primary" />{/if}
                          </button>
                        {/each}
                      {:else if optionsPage === 'timing'}
                        {#each ($nowPlayingStream.drm && !usesNativeDrm($nowPlayingStream.drm, $nativeDrmPlayback) ? [['Subtitle delay', 'sub-delay'], ['Subtitle size', 'sub-scale']] : [['Subtitle delay', 'sub-delay'], ['Audio delay', 'audio-delay'], ['Subtitle size', 'sub-scale']]) as [label, prop]}
                          <div data-part="player.menu.item" class="flex items-center justify-between gap-2 rounded-lg px-3 py-2.5">
                            <span>{label}</span>
                            <span class="flex shrink-0 items-center gap-1">
                              <button data-focusable onclick={() => adjust(prop, -0.1)} class="grid size-7 place-items-center rounded-lg bg-white/10 hover:bg-white/20" aria-label="Decrease {label}">−</button>
                              <button data-focusable onclick={() => resetProp(prop)} title="Reset {label}" class="w-12 text-center text-xs tabular-nums text-white/70 transition-colors hover:text-white" aria-label="Reset {label}">{fmtDelay(prop, delays[prop] ?? 0)}</button>
                              <button data-focusable onclick={() => adjust(prop, 0.1)} class="grid size-7 place-items-center rounded-lg bg-white/10 hover:bg-white/20" aria-label="Increase {label}">+</button>
                            </span>
                          </div>
                        {/each}
                      {:else if optionsPage === 'tools'}
                        {#if $sceneBookmarksEnabled}
                          <button data-part="player.menu.item" data-focusable onclick={() => void bookmarkScene()} class="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10"><span>Save scene bookmark</span></button>
                        {/if}
                        <button data-part="player.menu.item" data-focusable onclick={() => playerStatsOpen.update((value) => !value)} class="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10"><span>{$playerStatsOpen ? 'Hide stats' : 'Show stats'}</span></button>
                        <label data-part="player.menu.item" class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2">
                          <span>Sleep timer</span>
                          <select data-focusable aria-label="Sleep timer" onchange={(event) => { setSleep((event.currentTarget as HTMLSelectElement).value); chosen() }} class="max-w-36 rounded-lg bg-white/10 px-2 py-1.5 text-xs">
                            <option value="off">Off</option>
                            <option value="15">15 minutes</option>
                            <option value="30">30 minutes</option>
                            <option value="45">45 minutes</option>
                            <option value="end">Episode end</option>
                          </select>
                        </label>
                        <button data-part="player.menu.item" data-focusable onclick={markLoopA} class="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10"><span>Set loop A</span>{#if $playerAbLoop.a != null}<Check size={18} class="text-primary" />{/if}</button>
                        <button data-part="player.menu.item" data-focusable onclick={markLoopB} class="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10"><span>Set loop B</span>{#if $playerAbLoop.b != null}<Check size={18} class="text-primary" />{/if}</button>
                        {#if $playerAbLoop.a != null}<button data-part="player.menu.item" data-focusable onclick={clearLoop} class="flex w-full items-center rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10">Clear loop</button>{/if}
                        {#if !$nowPlayingStream.drm}
                          <!-- Frame stepping pauses the video; each press then moves one frame. -->
                          <button data-part="player.menu.item" data-focusable onclick={() => cmd('frame-back-step')} class="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10"><span>Step back one frame</span><span class="text-xs text-white/50">{hint('playerFrameBack')}</span></button>
                          <button data-part="player.menu.item" data-focusable onclick={() => cmd('frame-step')} class="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10"><span>Step forward one frame</span><span class="text-xs text-white/50">{hint('playerFrameForward')}</span></button>
                        {/if}
                        <button data-part="player.menu.item" data-focusable disabled={captureBusy} onclick={toggleGifRecording} class="flex w-full items-center rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10 disabled:opacity-40">{$gifRecordingStart == null ? 'Record GIF' : 'Stop GIF'}</button>
                        {#if !$nowPlayingStream.drm}
                          <button data-part="player.menu.item" data-focusable disabled={captureBusy} onclick={saveRecentClip} class="flex w-full items-center rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10 disabled:opacity-40">Save last 30s</button>
                        {/if}
                      {/if}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          {/if}
        </div>

        <!-- Discussion / comments panel toggle (keyed on the playing episode). -->
        {#if !hiddenControls.has('discussion')}
          <button data-part="player.control" data-control="comments" data-focusable class={iconBtn} onclick={toggleComments}
                  aria-label="Discussion" aria-pressed={$commentsOpen}>
            <MessageSquare size={icSize} class={$commentsOpen ? 'text-theme' : ''} />
          </button>
        {/if}

        <!-- Audio, subtitle and server menu. Server selection lives here so the control strip has
             one predictable media-options entry point rather than a second, unlabeled arrows icon.
             A theme can ask for the words Audio and Subtitles instead (API 7 `player.trackButtons`),
             each opening its own page; they then take the row's own gaps (`contents`), and the
             desktop menu opens over the row's end. The menu never opens in Game mode (☰ owns it). -->
        <div class={trackWords ? 'contents' : 'relative'}>
          {#if !trackWords}
            <button data-part="player.control" data-control="tracks" data-focusable class={iconBtn} onclick={loadTracks} aria-label="Audio, subtitles and server"><Captions size={icSize} /></button>
          {:else}
            {#if hasAudioPage}<button data-part="player.control" data-control="audio" data-focusable data-gm-text="Audio" class={textBtn} onclick={() => openTrackPage('audio')} aria-label="Audio">Audio</button>{/if}
            {#if hasSubPage}<button data-part="player.control" data-control="subtitles" data-focusable data-gm-text="Subtitles" class={textBtn} onclick={() => openTrackPage('subs')} aria-label="Subtitles">Subtitles</button>{/if}
          {/if}
          {#if showTracks}
              <!-- Desktop: a two-level drill-down. Root shows the two categories with their
                   active track; picking one slides (Miller-column) into just that category's
                   list — not one flat wall. The port height morphs between the two columns'
                   measured heights so the panel resizes with the slide. -->
              <div data-part="player.menu" data-variant="tracks" class="absolute bottom-full right-0 z-30 mb-2 w-72 overflow-hidden rounded-xl border border-white/10 bg-neutral-900 text-sm text-white shadow-2xl [transform:translateZ(0)] [will-change:transform]">
                <div class="overflow-hidden transition-[height] duration-200 ease-out" style="height:{menuLevel === 'root' ? rootH : detailH}px">
                  <div class="flex w-[200%] [transition:transform_200ms_cubic-bezier(.25,1,.5,1)]" style="transform:translateX({menuLevel === 'root' ? '0' : '-50%'})">
                    <!-- ROOT: media track and source categories -->
                    <div class="w-1/2 p-2" bind:clientHeight={rootH}>
                      <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => openDetail('audio')}>
                        <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2" data-track-summary="audio">
                          <Volume2 size={16} class="shrink-0 text-white/55" />
                          <span class="block text-xs uppercase tracking-wide text-white/45">Audio</span>
                          <span class="col-start-2 block truncate">{curAudioLabel}</span>
                        </span>
                        <ChevronRight size={18} class="shrink-0 text-white/40" />
                      </button>
                      <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => openDetail('subs')}>
                        <span class="grid min-w-0 flex-1 grid-cols-[1rem_minmax(0,1fr)] items-center gap-x-2" data-track-summary="subtitles">
                          <Captions size={16} class="shrink-0 text-white/55" />
                          <span class="block text-xs uppercase tracking-wide text-white/45">Subtitles</span>
                          <span class="col-start-2 block truncate">{curSubLabel}</span>
                        </span>
                        <ChevronRight size={18} class="shrink-0 text-white/40" />
                      </button>
                      {#if altServers.length}
                        <button data-part="player.menu.item" data-focusable disabled={swapping} class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10 disabled:opacity-40" onclick={() => openDetail('server')}>
                          <ServerIcon size={18} class="shrink-0 text-white/55" />
                          <span class="min-w-0 flex-1">
                            <span class="block text-xs uppercase tracking-wide text-white/45">Server</span>
                            <span class="block truncate">{curServerLabel}</span>
                          </span>
                          <ChevronRight size={18} class="shrink-0 text-white/40" />
                        </button>
                      {/if}
                      {#if captions.length}
                        <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => openDetail('captions')}>
                          <span class="min-w-0">
                            <span class="block text-xs uppercase tracking-wide text-white/45">Closed captions</span>
                            <span class="block truncate">{curCaptionLabel}</span>
                          </span>
                          <ChevronRight size={18} class="shrink-0 text-white/40" />
                        </button>
                      {/if}
                      <!-- Hidden entirely (not just empty) when the file has no chapters: most anime
                           web releases ship none, and an empty category is worse than no category. -->
                      {#if $chapterStore.length}
                        <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => openDetail('chapters')}>
                          <span class="min-w-0">
                            <span class="block text-xs uppercase tracking-wide text-white/45">Chapters</span>
                            <span class="block truncate">{$chapterStore.length} chapters</span>
                          </span>
                          <ChevronRight size={18} class="shrink-0 text-white/40" />
                        </button>
                      {/if}
                      {#if $secondarySubtitles}
                        <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => openDetail('secondary')}>
                          <span class="min-w-0">
                            <span class="block text-xs uppercase tracking-wide text-white/45">Secondary subtitles</span>
                            <span class="block truncate">{curSecondaryLabel}</span>
                          </span>
                          <ChevronRight size={18} class="shrink-0 text-white/40" />
                        </button>
                      {/if}
                      <!-- Online subtitles (OpenSubtitles / SubDL): searched on play, picked here. -->
                      <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => openDetail('online')}>
                        <span class="flex min-w-0 items-center gap-2">
                          <Languages size={15} class="shrink-0 text-white/45" />
                          <span class="block truncate text-white/80">Online subtitles</span>
                        </span>
                        <ChevronRight size={18} class="shrink-0 text-white/40" />
                      </button>
                      <!-- Translate one of the file's subtitle tracks. Only with a service set up in Settings. -->
                      {#if $subtitleTranslationProvider}
                        <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={openTranslate}>
                          <span class="flex min-w-0 items-center gap-2">
                            <ALargeSmall size={15} class="shrink-0 text-white/45" />
                            <span class="block truncate text-white/80">{m.player_translation_title()}</span>
                          </span>
                          <ChevronRight size={18} class="shrink-0 text-white/40" />
                        </button>
                      {/if}
                      <button data-part="player.menu.item" data-focusable class="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={addSubtitleFile}>
                        <FileUp size={15} class="shrink-0 text-white/45" />
                        <span class="block truncate text-white/80">Subtitle file…</span>
                      </button>
                      <!-- Saved fonting presets: capture this release's look / override this session. -->
                      <button data-part="player.menu.item" data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition hover:bg-white/10" onclick={openStyleDetail}>
                        <span class="flex min-w-0 items-center gap-2">
                          <Brush size={15} class="shrink-0 text-white/45" />
                          <span class="block truncate text-white/80">Subtitle style</span>
                        </span>
                        <span class="flex min-w-0 items-center gap-1">
                          <span class="max-w-24 truncate text-xs text-white/45">{$sessionSubtitleStyle?.name ?? 'Default'}</span>
                          <ChevronRight size={18} class="shrink-0 text-white/40" />
                        </span>
                      </button>
                      {#if dev}
                        <!-- Dev-only (tree-shaken from release): tools like Copy URL. -->
                        <button data-part="player.menu.item" data-focusable class="mt-1 flex w-full items-center justify-between gap-2 rounded-lg border-t border-white/10 px-3 py-2.5 text-left transition hover:bg-white/10" onclick={() => openDetail('dev')}>
                          <span class="flex min-w-0 items-center gap-2">
                            <Wrench size={15} class="shrink-0 text-white/45" />
                            <span class="block truncate text-white/80">Dev tools</span>
                          </span>
                          <ChevronRight size={18} class="shrink-0 text-white/40" />
                        </button>
                      {/if}
                    </div>
                    <!-- DETAIL: the chosen category's list -->
                    <div class="w-1/2 p-2" bind:clientHeight={detailH}>
                      <div class="mb-1 flex items-center gap-1">
                        <button data-part="player.menu.back" data-focusable class="flex flex-1 items-center gap-1 rounded-lg px-2 py-1.5 text-left font-semibold transition hover:bg-white/10" onclick={() => (menuLevel = 'root')}>
                          <ChevronLeft size={18} class="shrink-0 text-white/60" />
                          {detailTitle}
                        </button>
                        {#if detailCat === 'online'}
                          <button data-focusable onclick={reSearchOnline} aria-label="Search again"
                                  class="grid size-8 shrink-0 place-items-center rounded-lg text-white/60 transition hover:bg-white/10">
                            <RefreshCw size={16} class={$onlineSubCandidates.status === 'searching' ? 'animate-spin' : ''} />
                          </button>
                        {/if}
                      </div>
                      {#if detailCat === 'chapters'}
                        <div class="max-h-64 overflow-y-auto">
                          <!-- Keyed on index, not `c.time`: activeChapterIndex's own doc notes a
                               zero-length chapter can share a timestamp with its neighbour, and the
                               store is always replaced wholesale (never spliced), so index is stable. -->
                          {#each $chapterStore as c, i (i)}
                            <button data-part="player.menu.item" data-state={i === activeChapter ? 'active' : undefined} data-focusable onclick={() => { seekTo(c.time); showTracks = false }}
                                    class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-white/10">
                              <span class="min-w-0">
                                <span class="block truncate">{c.title?.trim() || 'Chapter'}</span>
                                <span class="block text-xs tabular-nums text-white/45">{formatChapterTime(c.time)}</span>
                              </span>
                              {#if i === activeChapter}<Check size={18} class="shrink-0 text-primary" />{/if}
                            </button>
                          {/each}
                        </div>
                      {:else if detailCat === 'online'}
                        <label class="mb-2 flex items-center gap-2 rounded-lg bg-white/10 px-3 py-1.5">
                          <Search size={15} class="shrink-0 text-white/50" />
                          <input data-focusable bind:value={subQuery} onkeydown={onSubQueryKey} placeholder="Search subtitles…" class="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
                        </label>
                        {#if $subtitleNotice}
                          <p class="mb-2 rounded-lg bg-white/5 px-3 py-2 text-xs text-white/55">{$subtitleNotice}</p>
                        {/if}
                        <div class="max-h-56 overflow-y-auto">
                          {#if $onlineSubCandidates.status === 'searching'}
                            <div class="flex items-center gap-2 px-3 py-2 text-white/60">
                              <span class="size-3 shrink-0 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground"></span>
                              Searching…
                            </div>
                          {:else if filteredCandidates.length}
                            {#each filteredCandidates as c (candidateKey(c))}
                              <button data-part="player.menu.item" data-state={isCandidateLoaded(c, loadedSubTitles) ? 'active' : undefined} data-focusable disabled={downloadingKey === candidateKey(c)} onclick={() => addOnlineSub(c)}
                                      class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-white/10 disabled:opacity-50">
                                <span class="min-w-0">
                                  <span class="flex items-center gap-1.5">
                                    <span class="truncate font-bold">{c.lang ?? 'und'}</span>
                                    <span class="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-xs font-medium text-muted-foreground">{providerBadge(c.provider)}</span>
                                  </span>
                                  {#if c.release}<span class="block truncate text-xs text-white/45">{c.release}</span>{/if}
                                </span>
                                {#if downloadingKey === candidateKey(c)}
                                  <span class="size-3 shrink-0 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground"></span>
                                {:else if isCandidateLoaded(c, loadedSubTitles)}
                                  <Check size={18} class="shrink-0 text-primary" />
                                {/if}
                              </button>
                            {/each}
                          {:else}
                            <p class="px-3 py-2 text-white/40">No online subtitles found</p>
                          {/if}
                        </div>
                      {:else if detailCat === 'translate'}
                        <div class="max-h-[calc(7_*_var(--theme-player-menu-row-height)_+_4px)] overflow-y-auto">
                          {#if translation.status === 'working'}
                            <div class="space-y-2 px-3 py-2">
                              <p class="text-white/80">{m.player_translation_translating({ language: languageName(translateTarget) })}</p>
                              <p class="text-xs tabular-nums text-white/45">{translation.total ? m.player_translation_progress({ done: translation.done, total: translation.total }) : m.player_translation_reading()}</p>
                              <div class="h-1 overflow-hidden rounded-full bg-white/15" role="progressbar" aria-label={m.player_translation_progress_label()} aria-valuemin="0" aria-valuemax={translation.total} aria-valuenow={translation.done}>
                                <div class="h-full rounded-full bg-primary transition-[width] duration-200" style:width={`${translation.total ? Math.round(100 * translation.done / translation.total) : 0}%`}></div>
                              </div>
                              <button data-part="player.menu.item" data-focusable class="flex w-full items-center rounded-lg px-3 py-2 text-left text-white/70 transition hover:bg-white/10" onclick={cancelSubtitleTranslation}>{m.player_translation_cancel()}</button>
                            </div>
                          {:else}
                            <label class="mb-1 flex items-center justify-between gap-2 rounded-lg bg-white/10 px-3 py-1.5 text-xs text-white/60">
                              <span class="shrink-0">{m.player_translation_from()}</span>
                              <select data-focusable bind:value={translateSourceId} aria-label={m.player_translation_source_label()} class="max-w-48 rounded-lg bg-white/10 px-2 py-1.5 text-xs text-white">
                                {#each translateSources as t (t.id)}
                                  <option value={t.id}>{label(t, translateSources)}</option>
                                {/each}
                              </select>
                            </label>
                            <label class="mb-1 flex items-center justify-between gap-2 rounded-lg bg-white/10 px-3 py-1.5 text-xs text-white/60">
                              <span class="shrink-0">{m.player_translation_to()}</span>
                              <select data-focusable bind:value={$subtitleTranslationTarget} aria-label={m.player_translation_target_label()} class="max-w-48 rounded-lg bg-white/10 px-2 py-1.5 text-xs text-white">
                                {#each TRANSLATION_LANGUAGES as language (language.code)}
                                  <option value={language.code}>{languageName(language)}</option>
                                {/each}
                              </select>
                            </label>
                            {#if translateSameLanguage}
                              <p class="px-3 py-2 text-xs text-white/55">{m.player_translation_same_language({ language: languageName(translateTarget) })}</p>
                            {/if}
                            {#if translateNoModel}
                              <p class="px-3 py-2 text-xs text-white/55">{m.player_translation_err_model_unset()}</p>
                            {/if}
                            {#if translation.message}<p class="px-3 py-2 text-xs text-white/55">{translation.message}</p>{/if}
                            {#if !translateSources.length}
                              <p class="px-3 py-2 text-white/40">{m.player_translation_no_tracks()}</p>
                            {/if}
                            <button data-part="player.menu.item" data-focusable disabled={!translateSources.length || translateNoModel} onclick={startTranslation} class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-primary transition hover:bg-white/10 disabled:opacity-40 disabled:hover:bg-transparent">
                              <span class="truncate">{m.player_translation_start()}</span>
                            </button>
                          {/if}
                        </div>
                      {:else if detailCat === 'style'}
                        <div class="max-h-[calc(7_*_var(--theme-player-menu-row-height)_+_4px)] overflow-y-auto">
                          {#if capturedStyle}
                            <!-- Capture row: name (prefilled with the release group) + save. -->
                            <label class="mb-1 flex items-center gap-2 rounded-lg bg-white/10 px-3 py-1.5">
                              <input data-focusable bind:value={styleSaveName} placeholder="Preset name" class="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
                            </label>
                            <button data-part="player.menu.item" data-focusable class="mb-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-primary transition hover:bg-white/10" onclick={saveCapturedStyle}>
                              <span class="truncate">Save this release’s fonting ({capturedStyle.font})</span>
                            </button>
                          {:else}
                            <p class="px-3 py-2 text-xs text-white/45">The current subtitle track has no readable ASS styling to capture.</p>
                          {/if}
                          <!-- Session override picker: "Your settings" = no override. -->
                          <button data-part="player.menu.item" data-state={!$sessionSubtitleStyle ? 'active' : undefined} data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-white/10" onclick={() => { pickSessionSubtitleStyle(null); chosen() }}>
                            <span class="truncate text-white/70">Your settings</span>
                            {#if !$sessionSubtitleStyle}<Check size={18} class="shrink-0 text-primary" />{/if}
                          </button>
                          {#each $savedSubtitleStyles as p (p.id)}
                            <button data-part="player.menu.item" data-state={$sessionSubtitleStyle?.id === p.id ? 'active' : undefined} data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-white/10" onclick={() => { pickSessionSubtitleStyle(p); chosen() }}>
                              <span class="min-w-0">
                                <span class="block truncate">{p.name}</span>
                                <span class="block truncate text-xs text-white/45">{p.style.font}</span>
                              </span>
                              {#if $sessionSubtitleStyle?.id === p.id}<Check size={18} class="shrink-0 text-primary" />{/if}
                            </button>
                          {/each}
                        </div>
                      {:else if detailCat === 'server'}
                        <div class="max-h-[calc(7_*_var(--theme-player-menu-row-height)_+_4px)] overflow-y-auto">
                          {#if currentStream}
                            <button data-part="player.menu.item" data-state="active" data-focusable disabled class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left opacity-80">
                              <span class="truncate">{serverMenuLabels[0]}</span>
                              <Check size={18} class="shrink-0 text-primary" />
                            </button>
                          {/if}
                          {#each altServers as alt, i (alt.url)}
                            <button data-part="player.menu.item" data-focusable disabled={swapping} class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-white/10 disabled:opacity-40" onclick={() => swapTo(alt)}>
                              <span class="truncate">{serverMenuLabels[i + 1]}</span>
                            </button>
                          {/each}
                        </div>
                      {:else}
                        <!-- Seven options before it scrolls: 256 px at izumi's 36 px rows, taller with a theme's taller rows. -->
                        <div class="max-h-[calc(7_*_var(--theme-player-menu-row-height)_+_4px)] overflow-y-auto">
                          {#if detailCat === 'dev'}
                            {#each devTools as tool (tool.label)}
                              <button data-part="player.menu.item" data-focusable class="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-white/10" onclick={tool.run}>
                                <span class="truncate">{tool.label}</span>
                              </button>
                            {/each}
                          {:else}
                            <!-- Subs/CC can be disabled. Audio cannot — turning the soundtrack
                                 "off" would keep playing it with no way to get it back. -->
                            {#if detailCat !== 'audio'}
                              <button data-part="player.menu.item" data-state={detailOff ? 'active' : undefined} data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-white/10" onclick={() => { pickOff(); chosen() }}>
                                <span class="truncate text-white/70">Off</span>
                                {#if detailOff}<Check size={18} class="shrink-0 text-primary" />{/if}
                              </button>
                            {/if}
                            {#if detailItems.length}
                              {#each detailItems as t (t.id)}
                                <button data-part="player.menu.item" data-state={(detailCat === 'secondary' ? String(t.id) === secondaryId : t.selected) ? 'active' : undefined} data-focusable class="flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition hover:bg-white/10" onclick={() => { pick(leafKind, t.id); chosen() }}>
                                  <span class="truncate">{label(t, detailItems)}</span>
                                  {#if detailCat === 'secondary' ? String(t.id) === secondaryId : t.selected}<Check size={18} class="shrink-0 text-primary" />{/if}
                                </button>
                              {/each}
                            {/if}
                            {#if detailCat === 'subs' && $torrentSubtitleState.status === 'loading'}
                              <div class="flex items-center gap-2 px-3 py-2 text-white/55">
                                <span class="size-3 shrink-0 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground"></span>
                                <span>Loading subtitles…</span>
                              </div>
                            {:else if detailCat === 'subs' && $torrentSubtitleState.status === 'error' && !detailItems.length}
                              <p class="px-3 py-2 text-white/40">Bundled subtitles failed to load</p>
                            {:else if !detailItems.length}
                              <p class="px-3 py-2 text-white/40">No {detailTitle.toLowerCase()} tracks</p>
                            {/if}
                          {/if}
                        </div>
                      {/if}
                    </div>
                  </div>
                </div>
              </div>
          {/if}
        </div>

        {#if !gm && hasEpisodes && !hiddenControls.has('episodes')}
          <button data-focusable class={iconBtn} onclick={toggleEpisodes} aria-label="Episodes" aria-expanded={showEpisodes}><ListVideo size={icSize} /></button>
        {/if}
        {#if showEpisodes && !gm}<PlayerEpisodes onclose={() => (showEpisodes = false)} onseries={openSeries} />{/if}

        {#if $subtitleLineNavigation}
          <div class="hidden items-center gap-1 sm:flex" aria-label="Subtitle line navigation">
            <button data-part="player.control" data-control="subtitle-previous" data-focusable class={iconBtn} onclick={() => navigateSubtitleLine(-1)} aria-label="Previous subtitle line" title="Previous subtitle line">
              <span class="relative grid place-items-center">
                <Captions size={icSize} />
                <ChevronLeft size={11} strokeWidth={3} class="absolute -bottom-1 -left-1 rounded-full bg-black/80" />
              </span>
            </button>
            <button data-part="player.control" data-control="subtitle-replay" data-focusable class={iconBtn} onclick={() => navigateSubtitleLine(0)} aria-label="Replay subtitle line" title="Replay subtitle line">
              <span class="relative grid place-items-center">
                <Captions size={icSize} />
                <RefreshCw size={10} strokeWidth={3} class="absolute -bottom-1 -right-1 rounded-full bg-black/80" />
              </span>
            </button>
            <button data-part="player.control" data-control="subtitle-next" data-focusable class={iconBtn} onclick={() => navigateSubtitleLine(1)} aria-label="Next subtitle line" title="Next subtitle line">
              <span class="relative grid place-items-center">
                <Captions size={icSize} />
                <ChevronRight size={11} strokeWidth={3} class="absolute -bottom-1 -right-1 rounded-full bg-black/80" />
              </span>
            </button>
          </div>
        {/if}

        <!-- Screenshot the current frame → Pictures/izumi. Game mode keeps this off the visual
             bar because Izumi maps its own screenshot action to L4 (R4 is Izumi's GIF recorder). -->
        {#if !gm}
          <DesktopCastButton bind:this={castButton} hidden={hiddenControls.has('cast')} {pos} {dur} buttonClass={iconBtn} iconSize={icSize} {cmd} onopen={closePlayerMenus} />
          {#if $sceneBookmarksEnabled}<button data-focusable class={iconBtn} data-part="player.control" data-control="bookmark" onclick={() => void bookmarkScene()} aria-label="Save scene bookmark" title="Save scene bookmark"><Bookmark size={icSize} /></button>{/if}
          {#if !hiddenControls.has('screenshot')}<button data-part="player.control" data-control="screenshot" data-focusable class={iconBtn} onclick={screenshot} aria-label="Screenshot"><Camera size={icSize} /></button>{/if}
          {#if !hiddenControls.has('miniplayer')}<button data-part="player.control" data-control="pip" data-focusable class={iconBtn} onclick={togglePictureInPicture} aria-label="Picture in picture"><PictureInPicture size={icSize} /></button>{/if}
        {/if}

        <!-- Fullscreen (user-initiated; player opens windowed). Hidden in game mode —
             the Deck player is always fullscreen, there is no windowed state. -->
        {#if !gm}
          <button data-part="player.control" data-control="fullscreen" data-focusable class={iconBtn} onclick={toggleFullscreen} aria-label="Toggle fullscreen">
            {#if $fullscreen}<Minimize size={icSize} />{:else}<Maximize size={icSize} />{/if}
          </button>
        {/if}
      </div>
    </div>
  </div>

  {#if gm && showOptions}
    <!-- A TV-style side panel over the paused video's frozen frame (gm-freeze.ts); pages push in
         place and B steps back. -->
    <div data-gm-menu-surface class="gm-sheet-backdrop pointer-events-auto fixed inset-0 z-40 bg-black/50" onclick={closePlayerMenus} role="presentation">
    <div data-gm-side-sheet data-gm-tv-panel use:gmPanel out:motion={gmPanelOut()} class="gm-sheet absolute inset-y-0 right-0 z-40 flex w-[min(26rem,42vw)] flex-col border-l border-white/10 bg-[#101012]/95 text-white" onclick={(e) => e.stopPropagation()} role="presentation">
    {#key gmSettingsPage}
    <div bind:this={gmListEl} class="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 pb-3 pt-6"
         in:motion={{ gameModeOnly: true, opacity: [0, 1], x: [gmSettingsPage === 'root' ? -40 : 40, 0], duration: 180 }}>
      {#if gmSettingsPage === 'root'}
        <p class="px-4 pb-3 text-2xl font-bold">Settings</p>
        {#if hasAudioPage}
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === gmRootKeys.indexOf('audio')} class:text-black={gmSetIdx === gmRootKeys.indexOf('audio')} onclick={() => gmOpenPage('audio')}><span>Audio</span><span class="flex min-w-0 gap-1 opacity-50"><span class="truncate">{curAudioLabel}</span>›</span></button>
        {/if}
        {#if hasSubPage}
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === gmRootKeys.indexOf('subs')} class:text-black={gmSetIdx === gmRootKeys.indexOf('subs')} onclick={() => gmOpenPage('subs')}><span>Subtitles</span><span class="flex min-w-0 gap-1 opacity-50"><span class="truncate">{gmSubLabel}</span>›</span></button>
        {/if}
        <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === gmRootKeys.indexOf('source')} class:text-black={gmSetIdx === gmRootKeys.indexOf('source')} onclick={changeSource}><span>Change source</span><span class="opacity-50">›</span></button>
        <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === gmRootKeys.indexOf('speed')} class:text-black={gmSetIdx === gmRootKeys.indexOf('speed')} onclick={() => gmOpenPage('speed')}><span>Speed</span><span class="opacity-50">{speed}× ›</span></button>
        {#if qualityInfo.heights.length}
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === gmRootKeys.indexOf('quality')} class:text-black={gmSetIdx === gmRootKeys.indexOf('quality')} onclick={() => gmOpenPage('quality')}>
            <span>Quality</span>
            <span class="opacity-50">{qualityInfo.mode === 'auto' ? `Auto${qualityInfo.activeHeight ? ` (${qualityInfo.activeHeight}p)` : ''}` : `${qualityInfo.mode}p`} ›</span>
          </button>
        {/if}
        <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === gmRootKeys.indexOf('fit')} class:text-black={gmSetIdx === gmRootKeys.indexOf('fit')} onclick={() => gmOpenPage('fit')}><span>Video fit</span><span class="opacity-50">{fitLabel} ›</span></button>
        <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === gmRootKeys.indexOf('position')} class:text-black={gmSetIdx === gmRootKeys.indexOf('position')} onclick={openSubtitleEditor}><span>Move subtitles</span><span class="opacity-50">Position ›</span></button>
        <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === gmRootKeys.indexOf('tools')} class:text-black={gmSetIdx === gmRootKeys.indexOf('tools')} onclick={() => gmOpenPage('tools')}><span>Tools</span><span class="opacity-50">›</span></button>
      {:else}
        <button data-focusable class="gm-set-row mb-1 font-bold" class:bg-white={gmSetIdx === 0} class:text-black={gmSetIdx === 0} onclick={gmBack}>
          <span>‹ {gmSettingsPage === 'audio' ? 'Audio' : gmSettingsPage === 'subs' ? 'Subtitles' : gmSettingsPage === 'speed' ? 'Speed' : gmSettingsPage === 'quality' ? 'Quality' : gmSettingsPage === 'fit' ? 'Video fit' : 'Tools'}</span>
        </button>
        {#if gmSettingsPage === 'audio'}
          {#each audios as t, i (t.id)}
            <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === i + 1} class:text-black={gmSetIdx === i + 1} onclick={() => gmPickTrack(t)}><span class="line-clamp-2">{label(t, audios)}</span>{#if t.selected}<Check size={26} class="shrink-0" />{/if}</button>
          {/each}
        {:else if gmSettingsPage === 'subs'}
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === 1} class:text-black={gmSetIdx === 1} onclick={() => gmPickTrack(null)}><span>Off</span>{#if !gmSubTracks.some((t) => t.selected)}<Check size={26} class="shrink-0" />{/if}</button>
          {#each gmSubTracks as t, i (`${t.type}${t.id}`)}
            <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === i + 2} class:text-black={gmSetIdx === i + 2} onclick={() => gmPickTrack(t)}><span class="line-clamp-2">{label(t, t.type === 'caption' ? captions : subs)}</span>{#if t.selected}<Check size={26} class="shrink-0" />{/if}</button>
          {/each}
        {:else if gmSettingsPage === 'speed'}
          {#each speeds as s, i}
            <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === i + 1} class:text-black={gmSetIdx === i + 1} onclick={() => { setSpeed(s); chosen() }}>{s}×</button>
          {/each}
        {:else if gmSettingsPage === 'quality'}
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === 1} class:text-black={gmSetIdx === 1} onclick={() => { void setVideoQuality('auto'); chosen() }}>Auto</button>
          {#each qualityInfo.heights as height, i}
            <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === i + 2} class:text-black={gmSetIdx === i + 2} onclick={() => { void setVideoQuality(height); chosen() }}>{height}p</button>
          {/each}
        {:else if gmSettingsPage === 'fit'}
          {#each VIDEO_FITS as fit, i (fit.id)}
            <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === i + 1} class:text-black={gmSetIdx === i + 1} onclick={() => { setFit(fit.id); chosen() }}>{fit.label}</button>
          {/each}
        {:else}
          {#if $sceneBookmarksEnabled}
            <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === 1} class:text-black={gmSetIdx === 1} onclick={() => void bookmarkScene()}>Save scene bookmark</button>
          {/if}
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === 1 + ($sceneBookmarksEnabled ? 1 : 0)} class:text-black={gmSetIdx === 1 + ($sceneBookmarksEnabled ? 1 : 0)} onclick={() => playerStatsOpen.update((value) => !value)}>{$playerStatsOpen ? 'Hide stats' : 'Show stats'}</button>
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === 2 + ($sceneBookmarksEnabled ? 1 : 0)} class:text-black={gmSetIdx === 2 + ($sceneBookmarksEnabled ? 1 : 0)} onclick={() => setSleep('off')}>Sleep: off</button>
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === 3 + ($sceneBookmarksEnabled ? 1 : 0)} class:text-black={gmSetIdx === 3 + ($sceneBookmarksEnabled ? 1 : 0)} onclick={() => setSleep('15')}>Sleep: 15 min</button>
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === 4 + ($sceneBookmarksEnabled ? 1 : 0)} class:text-black={gmSetIdx === 4 + ($sceneBookmarksEnabled ? 1 : 0)} onclick={() => setSleep('30')}>Sleep: 30 min</button>
          <button data-focusable class="gm-set-row" class:bg-white={gmSetIdx === 5 + ($sceneBookmarksEnabled ? 1 : 0)} class:text-black={gmSetIdx === 5 + ($sceneBookmarksEnabled ? 1 : 0)} onclick={() => setSleep('end')}>Sleep: episode end</button>
        {/if}
      {/if}
    </div>
    {/key}
    <div class="flex shrink-0 items-center gap-6 border-t border-white/10 px-6 py-3.5 text-base font-semibold text-white/65">
      <span class="flex items-center gap-2"><Glyph family="deck" button="a" />Select</span>
      <span class="flex items-center gap-2"><Glyph family="deck" button="b" />{gmSettingsPage === 'root' ? 'Close' : 'Back'}</span>
    </div>
    </div>
    </div>
  {/if}

  {#if menuAt && root && !gm}
    <PlayerContextMenu at={menuAt} {root} items={contextItems} onclose={() => (menuAt = null)} />
  {/if}

  <!-- An open plugin panel floats centred over the bottom of the video, as Navigator's Ask panel does. -->
  {#if !gm}
    {#each $pluginRuns as run (run.id)}
      {#if $openPluginPanel === run.id}<PluginPanel {run} />{/if}
    {/each}
  {/if}
</div>
