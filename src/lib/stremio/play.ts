import { invoke } from '@tauri-apps/api/core'
import { applySeriesSubtitleStyle } from '$lib/settings/subtitle-presets'
import { openUrl } from '@tauri-apps/plugin-opener'
import { playerCommand } from '$lib/player/native'
import { DRM_ENDED_EVENT, DRM_PROGRESS_EVENT } from '$lib/player/drm'
import { usesNativeDrm } from '$lib/player/native-drm'
import { downloadAudioLang, offlineManifestUrl, preferredDrmPresentation, refreshDrmSource } from '$lib/player/preferred-drm'
import { listen, type EventCallback } from '@tauri-apps/api/event'
import { get } from 'svelte/store'
import { addonUrls, enabledAddonUrls } from './sources'
import { getIndex, indexWithin, lookupImdb, lookupKitsu, lookupTvdbSeason } from './idmap'
import { resolveKitsuMapping } from './kitsu-resolution'
import { getStreams, fetchAddonStreams, prefetchAddonStreams, pickBest, pickCandidates, preferDirectStartupCandidates, parseSeasonEp, isWrongSeason, isUncached, isCached, isNotice, describe, type Stream } from './addon'
import { refineStreams, type Rejection } from './refine'
import { sourceTitleAliases } from './title-aliases'
import { buildStreamIds } from './stream-ids'
import { dedupeStreams } from './dedupe'
import { normalizeStreamBehavior } from './stream-behavior'
import { shouldShowCachingScreen } from './caching-screen'
import type { RankOptions } from './addon'
import { swarmSupplied } from './ranking'
import { continuityChoice, scoreInfo } from './score'
import { directMetadataPrefetchKey, directMetadataPrefetchRequest } from './direct-metadata-prefetch'
import { developerConsoleEnabled } from '$lib/debug/log-gate'
import { activeProfile } from '$lib/profiles/store'
import { profileAllowsMedia } from '$lib/profiles/content'

/** Ranking inputs that live in settings rather than on a stream. The non-interactive paths must
 *  use the same ones the picker does, or "best" means two different things depending on whether a
 *  human was looking. */
const directP2pEnabled = () => get(torrentPlaybackMode) === 'direct' || !get(debridKey)
const ALL_ADDONS_DISABLED_MESSAGE = 'All configured stream add-ons are disabled — enable one in Settings → Sources.'
const sourceInventoryError = (enabledAddons: string[]) => (
  !enabledAddons.length && get(addonUrls).length
    ? ALL_ADDONS_DISABLED_MESSAGE
    : 'No sources configured — add an addon URL or install an anime package in Settings.'
)
const emptyStreamsError = (total: number, enabledAddons: string[], rejected = 0) => {
  if (!enabledAddons.length && get(addonUrls).length) return ALL_ADDONS_DISABLED_MESSAGE
  if (rejected > 0) {
    return 'Sources were found, but every candidate appears to be a different title, production, season, or non-episode extra. You can inspect them under Filtered.'
  }
  return total > 0
    ? `Found ${total} torrents but none are usable (all dead or notice entries). Try another source.`
    : 'No streams found for this title/episode yet.'
}
const runtimeSecondsOf = (media: Pick<Media, 'duration'> | undefined): number | undefined =>
  media?.duration && media.duration > 0 ? media.duration * 60 : undefined

const rankOpts = (media: Media, anilistId = anilistIdOf(media)): RankOptions => ({
  runtimeSeconds: runtimeSecondsOf(media),
  ...rankingLanguages(languagesForMedia(media)),
  directP2p: directP2pEnabled(),
  // Synchronous by necessity — this is a settings snapshot, not an async step — so it reads what a
  // previous lookup already learned rather than starting one. A cold title simply ranks without the
  // preference, the same way it did before the annotation existed.
  seadexHashes: get(seadexAnnotations) ? knownBestHashes(anilistId) : undefined,
  cacheCheck: get(debridKey) ? cacheCheckMode(get(debridProvider)) : 'none',
  sourcePriority: get(sourcePriority),
})

/** Apply local adaptive evidence only to automatic decisions. Manual list ordering remains the
 * stable, inspectable baseline, and shadow mode computes previews in the picker without entering
 * this path. */
function activeSourceCandidates(
  baseline: Stream[],
  directP2p: boolean,
  options: RankOptions,
): Stream[] {
  if (get(adaptiveSourceMode) !== 'active') return baseline
  return planSources(baseline, {
    directP2p,
    audioLang: options.audioLang,
    subtitleLang: options.subtitleLang,
    sourcePriority: options.sourcePriority,
    outcomeOf: sourceOutcomeSummary,
  }).planned
}
import { getKitsuId, getEpisodeSeasonMap, getExtensionIds, type ExtIds } from '$lib/anizip'
import { kitsuIdFromLinks } from './kitsu'
import { fetchMediaById } from '$lib/anilist/fetch-media'
import { episodeOffset, fetchSeasonChain, mayListSeasons } from '$lib/anilist/seasons'
import { anilistIdOf, externalIdsOf, kitsuIdOf } from '$lib/catalog/identity'
import { sourceProgressReporter, sourceStreams } from '$lib/catalog/source-streams'
import { streamSource } from '$lib/comments/source'
import { isSourceOrigin } from '$lib/catalog/source-catalogs'
import { phttp } from '$lib/net/http'
import { downloadOf, getDownloadedMedia, type DownloadPreferences } from '$lib/downloads/state'
import { findSource, savedSource } from '$lib/downloads/source'
import { resolveHash, resolveSidecars, providerName, cacheCheckMode, checkCached, isDebridBlocked, type EpisodeWant } from './debrid'
import { annotateCache } from './cache-state'
import { resolveOnlineStreams } from './onlinestream'
import { knownBestHashes } from './seadex'
import { fetchExternalSubtitles } from './subtitles'
import { attachLateSubtitle } from '$lib/player/late-subtitle'
import type { SubtitleCandidate } from './subtitles/types'
import { langsEqual, normalizeLang } from './sublang'
import { catalogOfMedia, languagesFor, languagesForMedia, mpvLanguageList, rankingLanguages, sourceAccountLanguages } from '$lib/settings/catalog-languages'
import { refreshSourceLanguages } from '$lib/extensions/source-languages'
import { hasConfiguredExtensions, queryExtensions } from '$lib/extensions/manager'
import { jvmRuntimeColdStartPending, jvmRuntimeState, JVM_RUNTIME_FAILED_MESSAGE, JVM_RUNTIME_STARTING_MESSAGE, JVM_SOURCES_PLAY_DEADLINE_MS } from '$lib/extensions/jvm-runtime-state'
import { promoteBootWork } from '$lib/util/boot-work'
import { markClientPerformance } from '$lib/performance/client'
import { cancelExtensionFetches } from '$lib/extensions/fetch-registry'
import { queryTorrentProviders, toProviderMedia } from '$lib/extensions/torrentProvider'
import { queryTrackerFeeds } from '$lib/extensions/tracker-feeds'
import { torrentQueryIdFields, type TorrentResult } from '$lib/extensions/types'
import { extToStream } from './ext-stream'
import { markWatched } from '$lib/trackers'
import { savePosition, getPosition, clearPosition, watched, positions, progressKey } from '$lib/player/progress'
import { desktopCastSession, desktopCastStatus } from '$lib/player/desktop-cast'
import { recordPlay, localHistory } from '$lib/player/history'
import { rememberRelease } from '$lib/release-search/recent'
import { maybeAutoEnterIncognito } from '$lib/player/auto-incognito'
import { incognito } from '$lib/stores/incognito'
import { episodeSourceOrigins, rememberSourceOrigin, sourceOrigins, type RememberedSource } from '$lib/player/source-origin'
import { connecting, nextEpisodeReady, playing, playerLoadId, nowPlaying, nowPlayingUrl, nowPlayingStream, streamPicker, playerNotice, spriteKey, bingeSource, nowPlayingMedia, nowPlayingPartySource, debridCaching, onlineSubCandidates, subtitleNotice, torrentSubtitleState, lateSubtitleRevision, playerSleep, playbackRecovery, type StreamPickerState } from '$lib/player/session'
import type { Writable } from 'svelte/store'
import {
  DIRECT_TORRENT_START_TIMEOUT_MS,
  DIRECT_TORRENT_HARD_START_TIMEOUT_MS,
  DIRECT_TORRENT_NO_PROGRESS_TIMEOUT_MS,
  DIRECT_TORRENT_RECOVERY_TIMEOUT_MS,
  implausiblyShortEpisode,
  prematureEof,
  recoveryWatchDecision,
  recoveryStreamKey,
  resetRecoveryWatch,
  resetTorrentDelivery,
  updateTorrentDelivery,
} from '$lib/player/recovery-watchdog'
import { markAlive, markDead, markRouteDead } from './dead-sources'
import { shareableSourceForDevice } from '$lib/watch-together/source'
import {
  autoSelectSource, preferredQuality, skipFiller, seadexAnnotations,
  autoplayNext, enableExternalPlayer, externalPlayerPath, debridKey, debridProvider, bingePreload,
  playerCacheMb, playerCacheBytes, torrentPlaybackMode,
  sourcePriority, sourcePriorityMode, continueSourcePreference, adaptiveSourceMode,
  audioProcessing, dolbyVisionOutputMode, rawMpvOptions, videoQualityPreset,
} from '$lib/settings/ui'
import { userFilterChains } from '$lib/player/quality'
import { applyPriorityFilter } from './source-priority'
import { fillerEpisodes } from '$lib/anime/filler'
import { applyContinuationState } from './continuation'
import { title, banner, cover, airedCount, totalEpisodes } from '$lib/anilist/media'
import { isAndroid } from '$lib/platform'
import { offlineMode } from '$lib/stores/offline'
import {
  beginPlaybackOwner,
  cancelPlaybackOwner,
  currentPlaybackIdentity,
  currentPlaybackOwner,
  invalidatePlaybackOwner,
  ownsPlayback,
  recordPlaybackIdentity,
  type PlaybackOwner,
} from '$lib/player/playback-owner'
import { playViaIntent } from '$lib/player/android-playback'
import { requestSeriesRating } from '$lib/player/series-rating'
import {
  hasEmbeddedPlayer, embeddedCoreFailed, prepareEmbeddedPlayer, mpvLoad, mpvCommand, androidMpvActive, androidMiniPlayer, mpvState, startMpvEvents,
  confirmedNativeAndroidAudioRoute, inspectAndroidMediaSource, nativeAndroidAudioRoute,
  androidStreamInfo, waitForMpvFirstFrame, androidMiniPull,
} from '$lib/player/android-mpv'
import { waitForRecoveryFirstFrame, type RecoveryFirstFrameResult } from '$lib/player/recovery-first-frame'
import { cancelPendingCompanionPlayback, hasPendingCompanionPlayback, startPendingCompanionCast } from '$lib/companion/playback'
import { beginCompanionActivity } from '$lib/companion/client'

function continueToNextEpisode(
  media: Media,
  currentEpisode: number,
  nextEpisode: number,
  onState: (s: PlayState) => void,
): void {
  const active = get(nowPlaying)
  if (active.id !== media.id || active.episode !== currentEpisode) return
  resolveAndPlayBest(media, nextEpisode, onState, true)
}
import { shouldBeginNextEpisodePreload } from '$lib/player/preload-policy'
import type { Media } from '$lib/anilist/types'
import {
  activateDirectTorrentPlayback, cancelDirectTorrentStartup, currentDirectTorrentPlaybackId, directTorrentHealth,
  directTorrentPlayerAttached, discardDirectTorrentPlayback, nextDirectTorrentStartupId, reportDirectTorrentBuffer,
  prepareDirectTorrentNext, stopDirectTorrentPlayback, torrentEngineNetworkOptions,
} from '$lib/player/direct-torrent'
import { torrentioResolverInfoHash } from './resolver-url'
import {
  advancePlaybackStability, beginSourceObservation, cancelSourceObservation, classifyPlaybackFailure, failObservedSource,
  failSourceObservation, markSourceObservation,
  sourceOutcomeSummary,
  type PlaybackObservation, type PlaybackStabilityState, type PlaybackTransport,
} from '$lib/player/source-outcomes'
import { planRecoveryCandidates, planSources } from './source-planner'
import {
  beginResolveTrace,
  currentResolveTrace,
  finishResolveTrace,
  traceResolve,
  traceResolveError,
  type ResolveTrace,
} from '$lib/debug/resolve-trace'

export type PlayState = {
  status: 'idle' | 'resolving' | 'playing' | 'error'
  message?: string
  /** The debrid service refused this release (DMCA/content filter) — the torrent itself may still
   * be fine, so the picker can offer a direct-P2P retry of the same stream. */
  debridBlocked?: boolean
}

export type PlayEpisodeOptions = {
  continuation?: ContinueHint
  /** Keep automatic/manual fallback dormant for this long while a remembered continuation folds
   * in through the normal parallel fan-out. Omitted for ordinary binge continuation. */
  continuationPriorityMs?: number
  forceManual?: boolean
  autoplay?: boolean
  /** Explicit resume point used by Scene Bookmarks. It follows the request through source
   * discovery and overrides the episode's ordinary saved progress only for this play. */
  startSeconds?: number
  /** Resolve invisibly because a paired TV owns the source chooser. */
  hidden?: boolean
  /** A paired TV owns the eventual player load; do not supersede local playback ownership. */
  remoteOnly?: boolean
  /** TV automatic playback is an instruction, not the linked device's local picker preference. */
  forceAuto?: boolean
  /** The eventual source selection belongs to the pending TV request. */
  companion?: boolean
  /** Isolated state used by background TV resolution so it cannot replace the local picker. */
  pickerStore?: Writable<StreamPickerState | null>
  resolveSession?: ResolveSession
  /** An in-place episode advance from inside playback: a docked Android mini-player stays docked. */
  keepMini?: boolean
  /** The picker chooses a source to download instead of one to play (with `forceManual` and
   *  `remoteOnly`, so nothing starts on its own and local playback is left alone). */
  download?: StreamPickerState['download']
}

export type PlayStreamOptions = {
  autoplay?: boolean
  /** See PlayEpisodeOptions.keepMini. */
  keepMini?: boolean
  /** Play this torrent through the local P2P engine even when a debrid key is configured — the
   * picker's "Watch this P2P?" retry after the debrid service blocked the release. */
  forceDirect?: boolean
  /** Override history resume when replacing a failed source in-place. */
  startSeconds?: number
  /** Automatic picks get a bounded native metadata/initialization attempt so one dead hash cannot
   * consume the full manual-source allowance before the picker advances to its next candidate. */
  directStartupTimeoutMs?: number
  /** Route this selection to the pending linked TV instead of local playback. */
  companion?: boolean
  /** Whether the planner/picker chose this route without a user click. Observation only. */
  automatic?: boolean
  /** Internal: a watchdog replacement may retain ownership, but can never claim it after a newer
   * episode/source request has taken over. */
  recoveryOwner?: PlaybackOwner
}

function observationTransport(stream: Stream, options: PlayStreamOptions): PlaybackTransport {
  const resolverHash = torrentioResolverInfoHash(stream.url, stream.__addonName ?? stream.name)
  if ((!stream.url && stream.infoHash) || resolverHash) {
    return options.forceDirect || directP2pEnabled() ? 'direct-p2p' : 'debrid'
  }
  if (stream.__drm) return 'drm'
  if (stream.__manifest === 'dash' || /\.mpd(?:[?#]|$)/i.test(stream.url ?? '')) return 'dash'
  if (stream.__manifest === 'hls' || /\.m3u8(?:[?#]|$)/i.test(stream.url ?? '')) return 'hls'
  if (stream.url) return 'http'
  return 'unknown'
}

function addonTraceName(base: string): string {
  try { return new URL(base).hostname }
  catch { return 'configured-addon' }
}

function streamTraceDetails(stream: Stream, options?: RankOptions) {
  const parsed = describe(stream)
  const ranking = options ? scoreInfo(parsed, options) : undefined
  return {
    provider: stream.__origin?.name ?? stream.__addonName ?? 'unknown',
    kind: stream.__stream ? 'online' : stream.url ? 'resolved-url' : stream.infoHash ? 'torrent' : 'unknown',
    quality: (stream.__quality ?? parsed.quality) || 'unknown',
    cache: parsed.cached,
    cacheSource: parsed.cacheSource,
    audio: stream.__audio ?? (parsed.dualAudio ? 'dual' : undefined),
    seeders: parsed.seeders,
    sizeMiB: parsed.sizeBytes
      ? Math.round(parsed.sizeBytes / 1024 / 1024)
      : undefined,
    rankScore: ranking?.score,
    rankReasons: ranking?.reasons,
  }
}

function batchTraceDetails(streams: Stream[]) {
  const providers = new Map<string, number>()
  let torrents = 0
  let online = 0
  let resolved = 0
  for (const stream of streams) {
    const provider = stream.__origin?.name ?? stream.__addonName ?? 'unknown'
    providers.set(provider, (providers.get(provider) ?? 0) + 1)
    if (stream.__stream) online++
    else if (stream.infoHash) torrents++
    else if (stream.url) resolved++
  }
  return {
    rows: streams.length,
    torrents,
    online,
    resolved,
    providers: Object.fromEntries([...providers.entries()].slice(0, 20)),
  }
}

type DirectTorrentPlayback = {
  url: string
  filename: string
  fileIndex: number
  size: number
  torrentSize: number
  pieceCount: number
  playbackId: number
  subtitles: DirectTorrentSubtitle[]
  engineReadyMs: number
  metadataMs: number
  activeLockWaitMs: number
  initializationMs: number
  totalMs: number
  reusedTorrent: boolean
  metadataPeers: number
  metadataCached: boolean
  metadataCache: string
  trackerCount: number
  incomingPeerPort: number | null
}

type DirectTorrentSubtitle = {
  fileIndex: number
  url: string
  lang: string
  title: string
}

/** Attach bundled torrent sidecars after player_embed returns. Fire-and-forget from playStream:
 *  video state reaches "playing" immediately while these tiny files finish in the background. */
async function attachDirectTorrentSubtitles(playbackId: number, subtitles: DirectTorrentSubtitle[]) {
  if (!subtitles.length) return
  torrentSubtitleState.set({
    playbackId,
    status: 'loading',
    loaded: 0,
    total: subtitles.length,
    revision: 0,
  })
  let loaded = 0
  for (const subtitle of subtitles) {
    try {
      await invoke('torrent_playback_add_subtitle', {
        playbackId,
        fileIndex: subtitle.fileIndex,
        lang: subtitle.lang,
        title: subtitle.title,
      })
      lateSubtitleRevision.update((n) => n + 1)
      loaded++
      torrentSubtitleState.update((state) =>
        state.playbackId === playbackId
          ? { ...state, loaded, revision: state.revision + 1 }
          : state,
      )
    } catch (error) {
      // A playback switch intentionally invalidates the old request in Rust. Do not let that
      // harmless race overwrite the new episode's loading state or interrupt its video.
      if (get(torrentSubtitleState).playbackId !== playbackId) return
      console.warn('direct torrent subtitle failed', error)
    }
  }
  torrentSubtitleState.update((state) =>
    state.playbackId === playbackId
      ? { ...state, status: loaded ? 'ready' : 'error', loaded }
      : state,
  )
}

/** Direct P2P must not wait for online-subtitle discovery before opening its video stream. Apart
 * from adding up to four seconds of startup latency, exact-hash discovery reads the torrent URL
 * while mpv is trying to establish its own initial range. Search without touching the video and
 * attach URL-bearing addon subtitles once mpv has accepted the episode. */
async function attachDirectOnlineSubtitles(
  playbackId: number,
  candidatesP: Promise<SubtitleCandidate[]>,
) {
  const candidates = await candidatesP
  if (currentDirectTorrentPlaybackId() !== playbackId) return

  onlineSubCandidates.set({
    status: 'ready',
    items: candidates.filter((candidate) => candidate.download?.needsFetch),
  })
  for (const candidate of candidates) {
    if (!candidate.url) continue
    if (currentDirectTorrentPlaybackId() !== playbackId) return
    try {
      await attachLateSubtitle(candidate.url, candidate.lang, candidate.release)
    } catch (error) {
      if (currentDirectTorrentPlaybackId() !== playbackId) return
      console.warn('direct torrent online subtitle failed', error)
    }
  }
}

// Finite aired-episode count for player bounds (auto-advance / prefetch) + the in-player Next
// button gate. airedCount() consults the airing schedule — many OVAs/ONAs/adult titles have
// episodes=null AND nextAiringEpisode=null on AniList yet a full schedule (e.g. id 178445) —
// and collapses its "unknown" Infinity to zero. A provider's scalar is the planned total, not
// proof that those episodes aired; using it here queued future Kitsu episodes for autoplay.
const airedTotalOf = (media: Media): number => {
  const a = airedCount(media)
  return Number.isFinite(a) ? a : 0
}

/** The ACTIVE provider's cache-check capability, for pickBest. Collapses to 'none' when there is
 *  no key to ask with: a capability we cannot exercise would make pickBest refuse every 'unknown'
 *  row on the grounds that "a confirmed answer was available", when in fact we never asked. */
const activeCacheCheck = (): 'native' | 'library' | 'none' =>
  get(debridKey) ? cacheCheckMode(get(debridProvider)) : 'none'

/** Resolve debrid sidecar subtitles AFTER playback has started and attach each to the live
 *  player. Deliberately not awaited by the caller: each sidecar costs at least one debrid round
 *  trip, and the episode must start immediately. Every failure is swallowed — a missing subtitle
 *  must never disturb playback. */
async function attachDebridSidecars(provider: string, key: string, torrent: string, want?: EpisodeWant) {
  const sidecars = await resolveSidecars(provider, key, torrent, want ? { want } : undefined)
  for (const s of sidecars) {
    try {
      await attachLateSubtitle(s.url, s.lang, s.title)
    } catch (error) {
      console.warn('debrid sidecar subtitle failed', error)
    }
  }
}

// Filename of the currently-playing stream, captured for on-demand subtitle re-search.
let lastSubFilename: string | undefined

/** Re-run the external-subtitle search for the currently-playing episode (the in-player "Search
 *  again" button). Writes onlineSubCandidates through a searching → ready|error transition. The
 *  optional `query` is reserved for a future provider-side freetext search; v1 ignores it (the menu
 *  filters the fetched list client-side). */
export async function searchOnlineSubtitles(_query?: string): Promise<void> {
  subtitleNotice.set('')
  const np = get(nowPlayingMedia)
  if (!np) return
  onlineSubCandidates.update((s) => ({ status: 'searching', items: s.items }))
  try {
    const cands = await fetchExternalSubtitles(get(enabledAddonUrls), np.media, np.episode ?? undefined, lastSubFilename)
    onlineSubCandidates.set({ status: 'ready', items: cands.filter((c) => c.download?.needsFetch) })
  } catch {
    onlineSubCandidates.set({ status: 'error', items: [] })
  }
}

// Module-level listener handles from the *previous* play. We unlisten these
// before attaching new ones so repeated plays don't stack listeners (this is a
// plain module, not a component — no runes/lifecycle to lean on).
let stop: Array<() => void> = []

// Monotonic play generation. Bumped on every attach() so a stale event handler that survives
// teardown (Tauri delivers events async — one can already be in flight when we unlisten) can tell
// it's been superseded and skip side effects like auto-advance. See attach().
let playGen = 0

// Drop the current episode's listeners WITHOUT registering a replacement set. `attach()` is the
// only other place teardown happens, so any playback path that doesn't call it used to inherit the
// previous episode's handlers — which still close over that episode's `media`/`episode`. Playing an
// untracked file (debrid Cloud library, raw URL) after watching Anime X ep5 therefore wrote
// `savePosition(X, 5, ...)` from the cloud file's clock every 5s, pushed a bogus `markWatched(X, 5)`
// to AniList/MAL at the ~85% mark, and on EOF auto-advanced into X ep6 on top of the cloud video.
// Deliberately NOT called at the top of `playStream`: that would drop the previous episode's
// `player-finalize` listener before the new file is confirmed loaded, so a failed play would lose
// the old resume point. `attach()` handles that case atomically once the new file is live.
function detach() {
  stop.forEach((f) => f())
  stop = []
  playGen++
  // New episode → the prefetch target changes, so a cooldown recorded for the old one is stale.
  resetPrefetchMiss()
}

// Register a Tauri event listener and store its unlisten SYNCHRONOUSLY. `listen()` is an async
// IPC round-trip; awaiting it before pushing the handle to `stop` (as attach() used to) opened a
// window where a second play's teardown ran before this play's handle existed, so the old
// listeners were never removed — duplicate player-progress/player-ended → double save + double
// auto-advance. Here the remover is in `stop` before any await, and if teardown fires before the
// listen resolves, `cancelled` makes the handle unlisten the moment it arrives.
function pushListen<T>(event: string, handler: EventCallback<T>) {
  let unlisten: (() => void) | null = null
  let cancelled = false
  void listen<T>(event, handler).then((fn) => { if (cancelled) fn(); else unlisten = fn })
  stop.push(() => { cancelled = true; unlisten?.(); unlisten = null })
}

// The local picker and a linked TV resolve through the same algorithm but keep independent request
// ownership. A TV request must never close, replace, or cancel the picker a person is using on this
// device. Only the local session owns the global bridged-extension cancellation lane.
export interface ResolveSession {
  abort: AbortController | null
  committed: WeakSet<AbortController>
  local: boolean
}

const localResolveSession: ResolveSession = {
  abort: null,
  committed: new WeakSet<AbortController>(),
  local: true,
}

export function createResolveSession(): ResolveSession {
  return { abort: null, committed: new WeakSet<AbortController>(), local: false }
}

/** Abort the in-flight source resolve — called when the picker is closed (X / click-off / Esc). */
export function cancelResolve(session: ResolveSession = localResolveSession) {
  finishResolveTrace(currentResolveTrace(), 'canceled by user')
  session.abort?.abort()
  session.abort = null
  if (session.local) cancelPendingCompanionPlayback()
  // The fetches were "best-effort background" once; on a click they are contention on the very
  // lanes the picked source needs. Cut them loose — reissued fresh next resolve.
  if (session.local) cancelExtensionFetches()
}

/** Stop source discovery because one of its rows is being handed to playStream. Unlike a user
 * dismissal, this keeps the active resolve trace open so engine startup and first-frame timings
 * remain part of the same click-to-video trace. */
export function commitResolveSelection(session: ResolveSession = localResolveSession) {
  if (session.abort) session.committed.add(session.abort)
  session.abort?.abort()
  session.abort = null
  if (session.local) cancelExtensionFetches()
}

// The in-flight DEBRID resolve (playStream's add/select/poll chain). Owned by the newest
// playStream: starting another play aborts the previous chain so a superseded uncached pick
// cannot keep polling in the background. Distinct from `resolveAbort` (the picker's source
// LISTING), which deliberately lets its fetches finish for reuse.
let activeDebridResolve: AbortController | null = null

// Wire the mpv event stream (emitted from Rust) to progress tracking, resume,
// and auto next-episode. Called once per play, after playback has started.
function attach(media: Media, episode: number, onState: (s: PlayState) => void, observation: PlaybackObservation | null, stream: Stream) {
  // Tear down the previous play's listeners, then register the new set ATOMICALLY — this whole
  // body runs with no `await`, so a second play cannot interleave between teardown and
  // registration. `pushListen` stores each unlisten synchronously; `gen` guards the async
  // auto-advance against a stale player-ended still in flight from a superseded play.
  detach()
  const gen = playGen
  let marked = false
  let lastSave = 0
  let warmed = false
  let wrongDurationHandled = false
  let stability: PlaybackStabilityState = { advancedSeconds: 0 }
  let lastPosition = 0
  let lastDuration = 0
  let sourceAlive = false
  // A source catalog that asked for the playhead gets it back (its own Continue Watching).
  const sourceProgress = sourceProgressReporter(stream)
  if (sourceProgress) stop.push(() => sourceProgress.flush())
  const onProgress = (pos: number, dur: number) => {
    lastPosition = pos
    lastDuration = dur
    sourceProgress?.progress(pos, dur)
    if (dur > 0) {
      if (!sourceAlive) { sourceAlive = true; markAlive(stream) }
      markSourceObservation(observation, 'first-frame')
      const next = advancePlaybackStability(stability, pos)
      stability = next.state
      if (next.stable) markSourceObservation(observation, 'stable')
    }
    if (!wrongDurationHandled && implausiblyShortEpisode(media.duration, dur)) {
      wrongDurationHandled = true
      failSourceObservation(observation, 'Wrong short video detected', 'wrong-content')
      clearPosition(media.id, episode)
      void recoverPlaybackSource(0, true, 'Wrong short video detected — trying a full episode…')
      return
    }
    // Throttle position writes to ~once every 5s to avoid store churn.
    if (Date.now() - lastSave > 5000) {
      savePosition(media.id, episode, pos, dur)
      lastSave = Date.now()
    }
    // Once we cross the watch threshold, mark this episode on the tracker(s)
    // exactly once (guarded by `marked`). markWatched handles local history + the
    // only-increase / complete-on-finish guards.
    if (!marked && watched(pos, dur)) {
      marked = true
      markWatched(media, episode)
    }
    // Binge preload: pre-resolve the next episode in the last stretch so Next /
    // auto-advance starts instantly, then warm the debrid/CDN edge in the final
    // seconds (kept late + small so it can't starve the current episode's tail).
    if ((get(bingePreload) || get(autoplayNext)) && dur > 0) {
      if (shouldBeginNextEpisodePreload(pos, dur)) prefetchNext(media, episode)
      if (!warmed && dur - pos < 20 && prefetched?.mediaId === media.id && prefetched.episode === episode + 1 && prefetched.stream.url) {
        warmed = true
        invoke('player_prefetch', { url: prefetched.stream.url }).catch(() => {})
      }
    }
  }
  // Casting pauses the duplicate local mpv instance, so its player-progress clock stops. Feed the
  // receiver's AVTransport/Tizen clock through the same history and watch-threshold path. This
  // subscription belongs to the playback attachment, not the auto-hiding Cast controls.
  let previousCastState: string | null = null
  const unlistenCastProgress = desktopCastStatus.subscribe((remote) => {
    const cast = get(desktopCastSession)
    const remoteDuration = remote?.durationSeconds
    if (!cast || cast.mediaId !== media.id || cast.episode !== episode
      || !remote || remoteDuration == null
      || !Number.isFinite(remoteDuration) || remoteDuration <= 0) {
      previousCastState = null
      return
    }
    onProgress(remote.positionSeconds, remoteDuration)
    // Renderers commonly reset RelTime as they enter STOPPED; status reconciliation preserves the
    // final useful sample. Leave a completion tombstone so closing the paused local player cannot
    // resurrect a near-end resume point after the TV finishes naturally.
    if (remote.state === 'idle' && previousCastState && previousCastState !== 'idle'
      && watched(remote.positionSeconds, remoteDuration)) {
      clearPosition(media.id, episode)
    }
    previousCastState = remote.state
  })
  stop.push(unlistenCastProgress)
  pushListen<[number, number]>('player-progress', (e) => onProgress(e.payload[0], e.payload[1]))
  const onDrmProgress = (event: Event) => {
    const detail = (event as CustomEvent<{ pos?: number; dur?: number }>).detail
    const pos = Number(detail?.pos)
    const dur = Number(detail?.dur)
    if (Number.isFinite(pos) && Number.isFinite(dur)) onProgress(pos, dur)
  }
  window.addEventListener(DRM_PROGRESS_EVENT, onDrmProgress)
  stop.push(() => window.removeEventListener(DRM_PROGRESS_EVENT, onDrmProgress))
  // Finalize on close: the position write is throttled to 5s and the watch-mark only fires on a
  // live progress event ≥ threshold — so skimming to the end and immediately backing out could
  // save neither. The player dispatches `player-finalize` with its last pos/dur on close; persist
  // the resume point + mark watched here (idempotent — recordProgress maxes, `marked` guards).
  const onFinalize = (ev: Event) => {
    const local = (ev as CustomEvent<{ pos: number; dur: number }>).detail ?? {}
    const cast = get(desktopCastSession)
    const remote = cast?.mediaId === media.id && cast.episode === episode
      ? get(desktopCastStatus)
      : null
    const pos = remote?.positionSeconds ?? local.pos
    const dur = remote?.durationSeconds && remote.durationSeconds > 0
      ? remote.durationSeconds
      : local.dur
    sourceProgress?.flush(pos)
    if (!dur || dur <= 0) return
    // If EOF already tombstoned this episode (cleared), a near-end finalize must NOT resurrect a
    // ~100% resume point — that would reopen the episode seeked to the very end AND destroy the
    // cross-device completion tombstone. Still mark watched; just don't re-save the position.
    const existing = get(positions)[progressKey(media.id, episode)]
    if (existing?.cleared && watched(pos, dur)) {
      if (!marked) {
        marked = true
        markWatched(media, episode)
      }
      requestSeriesRating(media, episode)
      return
    }
    savePosition(media.id, episode, pos, dur)
    if (!marked && watched(pos, dur)) {
      marked = true
      markWatched(media, episode)
    }
    // Backing out during the credits counts as finishing (the tracker just went COMPLETED above),
    // so the finale question follows the viewer to the series page.
    if (watched(pos, dur)) requestSeriesRating(media, episode)
  }
  window.addEventListener('player-finalize', onFinalize)
  stop.push(() => window.removeEventListener('player-finalize', onFinalize))
  let endHandled = false
  const onEnded = async () => {
    if (endHandled) return
    endHandled = true
    if (lastDuration <= 0) {
      failSourceObservation(observation, 'Player ended without readable media', 'player')
    } else if (prematureEof(lastPosition, lastDuration, media.duration)) {
      failSourceObservation(observation, 'Source ended before the episode finished', 'wrong-content')
    } else {
      markSourceObservation(observation, 'completed')
    }
    // Finished: forget the resume point, then auto-advance if there's a next episode (bounded by
    // the known total). Fires when EITHER "Auto-play next" OR "Binge (preload)" is on — preload
    // warms the next episode near the end precisely so it continues automatically, so having it on
    // implies auto-advance. Advance continues the same release seamlessly, else opens the picker.
    clearPosition(media.id, episode)
    // The end of a finished series is the moment to ask for a rating (series-rating.ts gates on a
    // connected tracker and a genuinely finished title). A truncated file is not a finish.
    if (lastDuration > 0 && !prematureEof(lastPosition, lastDuration, media.duration)) requestSeriesRating(media, episode)
    if (get(playerSleep).atEpisodeEnd) {
      playerSleep.set({ deadline: null, atEpisodeEnd: false })
      playerNotice.set('Sleep timer stopped autoplay')
      return
    }
    if (!get(autoplayNext) && !get(bingePreload)) return
    // A picker on screen means the user is mid-choice — most commonly "Change source" for THIS
    // very episode, whose old file can run to EOF while the replacement is still resolving.
    // Auto-advancing here would race the user's pick with the next episode and land the session
    // one episode off. Their choice (or the picker's own continuation) owns what plays next.
    if (get(streamPicker)) return
    const airedTotal = media.release?.pack ? episode + 1 : airedTotalOf(media)
    let next = episode + 1
    // Optionally skip past filler episodes (AnimeFillerList).
    if (get(skipFiller)) {
      const anilistId = anilistIdOf(media)
      const filler = anilistId ? await fillerEpisodes(anilistId) : []
      while (next <= airedTotal && filler.includes(next)) next++
    }
    // Bail if a newer play has since taken over (this ended-event belongs to a superseded
    // episode) — otherwise two overlapping plays both advance and skip an episode.
    if (gen !== playGen) return
    if (next <= airedTotal) continueToNextEpisode(media, episode, next, onState)
  }
  pushListen('player-ended', () => { void onEnded() })
  const onDrmEnded = () => { void onEnded() }
  window.addEventListener(DRM_ENDED_EVENT, onDrmEnded)
  stop.push(() => window.removeEventListener(DRM_ENDED_EVENT, onDrmEnded))
  stop.push(() => cancelSourceObservation(observation))
}

// Android embedded-player tracking: mirrors attach() but driven by the mpv plugin's observed-
// property stream (mpvState) instead of the desktop player-* events. No scrub-prefetch (that's a
// desktop-only command). Re-attaches per episode; the previous episode's subscription is torn down.
let stopAndroid: (() => void) | null = null
function detachAndroid() {
  stopAndroid?.()
  stopAndroid = null
}
function attachAndroid(
  media: Media,
  episode: number,
  onState: (s: PlayState) => void,
  directP2p: boolean,
  observation: PlaybackObservation | null,
  stream: Stream,
) {
  detachAndroid()
  resetPrefetchMiss()
  let marked = false
  let lastSave = 0
  let ended = false
  let wrongDurationHandled = false
  let latest = get(mpvState)
  let recoveryWatch = resetRecoveryWatch(Date.now())
  let deliveredBytes = 0
  let delivery = resetTorrentDelivery()
  let selectedSize = 0
  let healthBusy = false
  let recoveryBusy = false
  let stability: PlaybackStabilityState = { advancedSeconds: 0 }
  let sourceAlive = false
  const onEnded = async () => {
    markSourceObservation(observation, 'completed')
    clearPosition(media.id, episode)
    requestSeriesRating(media, episode)
    if (!get(autoplayNext) && !get(bingePreload)) return
    // Same guard as the desktop handler: an open picker means the user is mid-choice (Change
    // source), and the outgoing file reaching EOF must not race their pick with an auto-advance.
    if (get(streamPicker)) return
    const airedTotal = media.release?.pack ? episode + 1 : airedTotalOf(media)
    let next = episode + 1
    if (get(skipFiller)) {
      const anilistId = anilistIdOf(media)
      const filler = anilistId ? await fillerEpisodes(anilistId) : []
      while (next <= airedTotal && filler.includes(next)) next++
    }
    if (next <= airedTotal) continueToNextEpisode(media, episode, next, onState)
  }
  // mpvState updates on every observed time-pos/duration/pause/eof — same cadence as the desktop
  // player-progress event, so the throttle + watch-threshold logic transfers directly.
  const unsub = mpvState.subscribe((s) => {
    latest = s
    const { pos, dur, eof, cacheEnd } = s
    if (dur > 0 && s.frameReady) {
      if (!sourceAlive) { sourceAlive = true; markAlive(stream) }
      markSourceObservation(observation, 'first-frame')
      const next = advancePlaybackStability(stability, pos)
      stability = next.state
      if (next.stable) markSourceObservation(observation, 'stable')
    }
    reportDirectTorrentBuffer(pos, cacheEnd)
    if (!wrongDurationHandled && implausiblyShortEpisode(media.duration, dur)) {
      wrongDurationHandled = true
      failSourceObservation(observation, 'Wrong short video detected', 'wrong-content')
      clearPosition(media.id, episode)
      void recoverPlaybackSource(0, !s.paused, 'Wrong short video detected — trying a full episode…')
      return
    }
    if (dur > 0 && Date.now() - lastSave > 5000) {
      savePosition(media.id, episode, pos, dur)
      lastSave = Date.now()
    }
    if (!marked && watched(pos, dur)) {
      marked = true
      markWatched(media, episode)
    }
    // Preload the next episode's stream near the end so auto-advance / Next starts instantly.
    if ((get(bingePreload) || get(autoplayNext)) && shouldBeginNextEpisodePreload(pos, dur)) prefetchNext(media, episode)
    if (eof && !ended) {
      ended = true
      if (prematureEof(pos, dur, media.duration)) {
        failSourceObservation(
          observation,
          dur > 0 ? 'Source ended before the episode finished' : 'Player ended without readable media',
          dur > 0 ? 'wrong-content' : 'player',
        )
        recoveryBusy = true
        void recoverPlaybackSource(
          pos,
          !s.paused,
          'Source ended before the episode finished — trying another source…',
        ).catch((error) => {
          console.warn('automatic Android empty-source recovery', error)
          playerNotice.set('Automatic source recovery failed')
        // Always re-arm. This used to latch true on failure, so the FIRST failed recovery
        // permanently disabled the watchdog for the rest of the episode; the watch state machine
        // re-arms with fresh timestamps, so the next attempt is a full timeout window away.
        }).finally(() => { recoveryBusy = false })
      } else {
        onEnded()
      }
    }
  })
  const recoveryTimer = setInterval(() => {
    if (recoveryBusy) return
    if (directP2p && !healthBusy) {
      const playbackId = currentDirectTorrentPlaybackId()
      healthBusy = true
      void directTorrentHealth()
        .then((health) => {
          if (health && currentDirectTorrentPlaybackId() === playbackId) {
            delivery = updateTorrentDelivery(
              delivery,
              health.streamRequestCount,
              health.streamBytesServed,
            )
            deliveredBytes = delivery.totalBytes
            selectedSize = health.selectedSize
          }
        })
        .finally(() => { healthBusy = false })
    }
    const decision = recoveryWatchDecision(recoveryWatch, {
      now: Date.now(),
      position: latest.pos,
      duration: latest.dur,
      // "Paused" only counts once a frame exists: the watchdog deliberately holds off while
      // paused, but a load that never started can BE paused (a ghost tap on the spinner, or a
      // previous episode's pause carried into the replacement) — and that disarmed the
      // never-started clock entirely. That was the "black screen until pause/play is toggled"
      // report: the manual toggle was what re-armed the watchdog.
      paused: latest.paused && latest.frameReady,
      seeking: latest.seeking || latest.seekBusy,
      eof: latest.eof,
      firstFrame: latest.frameReady,
      startTimeoutMs: directP2p ? DIRECT_TORRENT_START_TIMEOUT_MS : undefined,
      networkBytes: directP2p ? deliveredBytes : undefined,
      minimumStartupBytesPerSecond: directP2p && media.duration && selectedSize > 0
        ? selectedSize / (media.duration * 60) * 0.5
        : undefined,
    })
    recoveryWatch = decision.state
    if (!decision.recover) return
    recoveryBusy = true
    void recoverPlaybackSource(
      latest.pos,
      latest.frameReady ? !latest.paused : true,
      directP2p
        ? 'P2P source is too slow — trying a healthier torrent…'
        : 'Source failed to start — trying another source…',
    ).catch((error) => {
      console.warn('automatic Android playback recovery', error)
      playerNotice.set('Automatic source recovery failed')
    // Same re-arm as the premature-EOF path: a failed attempt must not latch the watchdog off.
    }).finally(() => { recoveryBusy = false })
  }, 1_000)
  stopAndroid = () => {
    unsub()
    clearInterval(recoveryTimer)
    cancelSourceObservation(observation)
  }
}

/** Persist the resume point + mark-watched on manual close, then stop tracking. The throttled save
 *  can miss the last few seconds, so the AndroidPlayer calls this with its final pos/dur on close.
 *  Idempotent (savePosition maxes; markWatched has only-increase / complete-on-finish guards). */
export function finalizeAndroidWatch(pos: number, dur: number) {
  const np = get(nowPlaying)
  if (np.id != null && np.episode != null && dur > 0) {
    // Don't let a near-end close resurrect a resume point over an EOF completion tombstone
    // (see onFinalize) — still mark watched, just skip the position write.
    const existing = get(positions)[progressKey(np.id, np.episode)]
    if (existing?.cleared && watched(pos, dur)) {
      if (currentMedia) markWatched(currentMedia, np.episode)
    } else {
      savePosition(np.id, np.episode, pos, dur)
      if (currentMedia && watched(pos, dur)) markWatched(currentMedia, np.episode)
    }
    if (currentMedia && watched(pos, dur)) requestSeriesRating(currentMedia, np.episode)
  }
  detachAndroid()
}

// Enforce the season the user is on (hard-drop). Addons return
// cross-season files: Torrentio overflows TVDB seasons (kitsu:X:17 → S04E01), and
// Comet indexes S1 BluRay batches under a later season's kitsu id — so a S4E1
// request gets both correct S04E01 files AND wrong S01 batches, and a season-blind
// ranker can auto-play the wrong one. We DROP confident wrong-season files (parsed
// season/abs present and contradicting the ground truth), then float confident
// matches above unknown parses. Unknown parses are kept (never drop on uncertainty).
function verifySeason(streams: Stream[], want: EpisodeWant): Stream[] {
  const kept = streams.filter((s) => !isWrongSeason(s, want))
  // Safety net: never empty the list on over-eager parsing of rows an episode id asked for. A
  // tracker title search returns the show's other episodes too, and those really are wrong.
  if (!kept.length) return streams.filter((s) => !s.__origin?.id.startsWith('tracker:'))
  const good: Stream[] = [], unknown: Stream[] = []
  for (const s of kept) {
    const p = parseSeasonEp(s)
    const matches = (want.season != null && p.season === want.season)
      || (want.episode != null && p.episode === want.episode)
      || (want.abs != null && p.abs === want.abs)
    ;(matches ? good : unknown).push(s)
  }
  return [...good, ...unknown]
}

// Resolve the streams for an episode (kitsu id map → addons, plus any enabled
// source extensions). Returns the ranked list (cached first; uncached shown +
// flagged, dead sunk) plus the cached count, with wrong-season files dropped.
// Throws a user-facing message on failure.

// Resolve an episode's streams from the ADDONS ONLY — the fast, playable path.
// Extensions are queried separately (see extToStreams) and merged into the
// picker afterwards, because their results are uncached (never auto-play) and their
// worker-spawn + esm.sh + search latency must NOT sit on the click-to-play path.
// Returns the ranked list (cached first) + cached count + season target + kitsu id.
// Resolve the Kitsu id (addons index by it). AniZip is already requested for this episode's season
// metadata and persists one small title record, so use that first. The old order blocked every cold
// addon query behind a ~6MB bulk download + 30–40k-entry Map build. Keep both independent fallbacks
// for titles missing from AniZip or when that service is unavailable.
async function resolveKitsu(media: Media): Promise<number | undefined> {
  const direct = kitsuIdOf(media)
  if (direct) return direct
  const anilistId = anilistIdOf(media)
  return resolveKitsuMapping(
    () => anilistId ? getKitsuId(anilistId) : Promise.resolve(undefined),
    () => kitsuIdFromLinks({ anilist: anilistId, mal: media.idMal }),
    async () => anilistId ? lookupKitsu(await getIndex(), anilistId) : undefined,
  )
}

const streamKind = (media: Media): 'movie' | 'series' =>
  media.catalog?.type === 'movie' || media.format === 'MOVIE' ? 'movie' : 'series'

const streamResourceType = (media: Media): string => {
  const native = media.catalog?.provider === 'stremio' ? media.catalog.resourceType?.trim() : ''
  return native && /^[A-Za-z0-9._-]{1,80}$/.test(native) ? native : streamKind(media)
}

function mediaVideo(media: Media, episode: number | undefined) {
  if (episode == null) return media.videos?.[0]
  return media.videos?.find((video) => video.number === episode) ?? media.videos?.[episode - 1]
}

export function embeddedVideoStreams(
  media: Media,
  episode: number | undefined,
): { declared: boolean; streams: Stream[] } {
  const video = mediaVideo(media, episode)
  // An empty list declares nothing (as in Stremio): metadata add-ons often write `streams: []` on
  // every video, and treating that as "this video's only sources" left every episode empty.
  if (!video || !Array.isArray(video.streams) || !video.streams.length) return { declared: false, streams: [] }
  const originId = media.catalog?.addonId ?? 'embedded-metadata'
  const originName = media.catalog?.sourceName
  const streams = video.streams.map((stream) => normalizeStreamBehavior({
    ...stream,
    __addonName: stream.__addonName ?? originName,
    __origin: stream.__origin ?? { kind: 'addon' as const, id: originId, name: originName },
  }))
  return {
    declared: true,
    streams: dedupeStreams(streams.filter((stream) => (
      !!stream.url || !!stream.infoHash || !!stream.ytId || !!stream.externalUrl
    ) && !isNotice(stream))),
  }
}

/** A source catalog's own title plays from that source; any other title keeps its embedded streams
 *  (synchronously: the picker's fan-out must not wait a tick for titles that are not a source's). */
function catalogVideoStreams(media: Media, episode: number | undefined): { declared: boolean; streams: Stream[] } | Promise<{ declared: boolean; streams: Stream[] }> {
  return isSourceOrigin(media.catalog?.addonId) ? sourceVideoStreams(media, episode) : embeddedVideoStreams(media, episode)
}

async function sourceVideoStreams(media: Media, episode: number | undefined): Promise<{ declared: boolean; streams: Stream[] }> {
  const video = mediaVideo(media, episode)
  const own = video?.id ? await sourceStreams(media, video.id, video.title) : null
  if (!own) return embeddedVideoStreams(media, episode)
  return embeddedVideoStreams({ ...media, videos: media.videos?.map((item) => (item === video ? { ...item, streams: own } : item)) }, episode)
}

async function mediaSeasonMap(media: Media): Promise<Record<number, { season?: number; abs?: number }>> {
  const native: Record<number, { season?: number; abs?: number }> = {}
  for (const video of media.videos ?? []) {
    native[video.number] = { season: video.season, abs: video.season == null ? video.number : undefined }
  }
  const anilistId = anilistIdOf(media)
  if (!anilistId) return native
  const mapped = await getEpisodeSeasonMap(anilistId).catch(() => ({}))
  return { ...native, ...mapped }
}

// AniZip names no IMDb title for most airing shows, so the aligned IMDb wave and IMDb-keyed sources
// had nothing to ask. The Fribb list usually names it weeks earlier. It is optional enrichment, so a
// list that is not loaded yet only gets a short wait: a stale copy re-downloads the whole list.
const LISTED_IMDB_WAIT_MS = 1_500
async function listedIds(anilistId: number): Promise<{ imdb?: string; season?: number }> {
  const index = await indexWithin(LISTED_IMDB_WAIT_MS)
  return index ? { imdb: lookupImdb(index, anilistId), season: lookupTvdbSeason(index, anilistId) } : {}
}

// AniZip's production ids for an episode. Hover prefetch calls only this: it warms AniZip for the
// click without waiting on, or downloading, the IMDb list.
function mappedExtensionIds(media: Media, episode: number | undefined): Promise<ExtIds> {
  const anilistId = anilistIdOf(media)
  return anilistId ? getExtensionIds(anilistId, episode).catch(() => ({} as ExtIds)) : Promise.resolve({})
}

async function mediaExtensionIds(media: Media, episode: number | undefined): Promise<ExtIds> {
  const anilistId = anilistIdOf(media)
  const mapped = await mappedExtensionIds(media, episode)
  const external = externalIdsOf(media)
  const video = mediaVideo(media, episode)
  // Without a TVDB mapping AniZip numbers no episode into a season, so a new show's aligned IMDb
  // wave never fired; its releases are often indexed under the IMDb episode first.
  const unmapped = !mapped.tvdbId && !video && episode != null
  const listed: { imdb?: string; season?: number } = anilistId && ((!mapped.imdbId && !external.imdb) || unmapped)
    ? await listedIds(anilistId) : {}
  const listedSeason = unmapped ? listed.season : undefined
  return {
    ...mapped,
    imdbId: mapped.imdbId ?? external.imdb ?? listed.imdb,
    tmdbId: mapped.tmdbId ?? (external.tmdb == null ? undefined : String(external.tmdb)),
    tvdbId: mapped.tvdbId ?? external.tvdb,
    season: video?.season ?? mapped.season ?? listedSeason,
    episodeNumber: video?.episode ?? mapped.episodeNumber ?? (listedSeason != null ? episode : undefined),
  }
}

function primaryStreamIds(media: Media, episode: number | undefined, kitsu?: number): string[] {
  const external = externalIdsOf(media)
  const video = mediaVideo(media, episode)
  const direct = media.catalog?.provider === 'stremio' ? video?.id : undefined
  return buildStreamIds({
    type: streamKind(media), direct, kitsu, episode,
    imdb: external.imdb, tmdb: external.tmdb,
    season: video?.season, imdbEpisode: video?.episode,
  })
}

let activeMetadataPrefetch: { key: string; promise: Promise<boolean> } | null = null

/**
 * Warm the native metadata cache for the source the ranker or user is currently targeting.
 * The native side owns cancellation/single-flight; this layer only suppresses duplicate UI events.
 */
export function prefetchSourceMetadata(
  stream: Stream,
  reason: 'ranked' | 'targeted' | 'selected' = 'targeted',
  forceDirect = false,
): Promise<boolean> {
  if (!forceDirect && !directP2pEnabled()) return Promise.resolve(false)
  const request = directMetadataPrefetchRequest(stream)
  if (!request) return Promise.resolve(false)
  const key = directMetadataPrefetchKey(request)
  if (activeMetadataPrefetch?.key === key) return activeMetadataPrefetch.promise

  const trace = currentResolveTrace()
  const startedAt = performance.now()
  traceResolve(trace, 'metadata prefetch start', {
    reason,
    input: request.timeoutMs ? 'torrent-file' : 'magnet',
  })
  const promise = invoke<boolean>('torrent_metadata_prefetch', {
    ...request,
    ...torrentEngineNetworkOptions(),
  }).then((cached) => {
    traceResolve(trace, 'metadata prefetch finish', {
      reason,
      input: request.timeoutMs ? 'torrent-file' : 'magnet',
      durationMs: Math.round(performance.now() - startedAt),
      cached,
    })
    return cached
  }).catch(() => {
    traceResolve(trace, 'metadata prefetch finish', {
      reason,
      input: request.timeoutMs ? 'torrent-file' : 'magnet',
      durationMs: Math.round(performance.now() - startedAt),
      cached: false,
      failed: true,
    })
    return false
  })
  activeMetadataPrefetch = { key, promise }
  void promise.finally(() => {
    if (activeMetadataPrefetch?.key === key && activeMetadataPrefetch.promise === promise) {
      activeMetadataPrefetch = null
    }
  })
  return promise
}

async function resolveStreams(media: Media, episode: number | undefined): Promise<{ streams: Stream[]; cachedCount: number; want?: EpisodeWant; kitsu?: number }> {
  const pending = catalogVideoStreams(media, episode)
  const embedded = pending instanceof Promise ? await pending : pending
  if (embedded.declared) {
    const want = episode != null ? await episodeWant(media, episode) : undefined
    let streams = refineStreams(media, embedded.streams).kept
    if (want) streams = verifySeason(streams, want)
    return { streams, cachedCount: streams.filter(isCached).length, want }
  }
  const bases = get(enabledAddonUrls)
  if (!bases.length) {
    if (await hasConfiguredExtensions()) return { streams: [], cachedCount: 0 }
    throw new Error(sourceInventoryError(bases))
  }
  const kitsu = await resolveKitsu(media)
  const requestIds = primaryStreamIds(media, episode, kitsu)
  // Kitsu is the preferred anime namespace, while general-purpose add-ons commonly index IMDb,
  // TMDB, or the exact id supplied by a Stremio metadata add-on.
  if (!requestIds.length) return { streams: [], cachedCount: 0 }

  // Fetch streams and the season-local verification target CONCURRENTLY. Provider-backed series
  // use an absolute internal video index, while filenames use SxxExx; episodeWant translates once
  // so video 85 (after 40 specials) is verified as S5 E1 rather than the nonexistent S5 E85.
  const wantP = episode != null ? episodeWant(media, episode) : Promise.resolve(undefined)
  const { streams: addonStreams, total, cachedCount } = await getStreams(bases, requestIds, streamResourceType(media))

  const refined = refineStreams(media, addonStreams)
  let streams = refined.kept

  // Season enforcement: pair the requested episode with its AniZip season/absolute
  // number, then hard-drop returned files that contradict it. `want` is threaded to
  // pickBest so auto-select can't re-promote a wrong-season file either.
  let want: EpisodeWant | undefined
  if (episode != null) {
    want = await wantP
    if (want) streams = verifySeason(streams, want)
  }

  // Only hard-fail when there's nothing playable AND no extensions to fall back on;
  // otherwise let the picker fill from extensions asynchronously.
  if (!streams.length && !await hasConfiguredExtensions()) {
    throw new Error(emptyStreamsError(total, bases, refined.rejected.length))
  }
  return { streams, cachedCount, want, kitsu }
}

// Query source extensions for an episode → raw `Stream[]` (extToStream-mapped, NOT
// yet refined — the caller's refine pass dedupes/season-verifies them together with
// the addon streams). Best-effort: [] on failure/none. Results stream through `onBatch`
// PER SOURCE as each settles — one slow/wedged source no longer holds back the rest.
async function extToStreams(
  media: Media,
  episode: number | undefined,
  // A concrete id or an in-flight lookup: the fan-out no longer waits for Kitsu before
  // dispatching this wave, so it hands the promise over and we join it with our own AniZip
  // lookup below — the two run concurrently instead of back-to-back.
  kitsuLike: number | null | undefined | Promise<number | null | undefined>,
  onBatch: (s: Stream[]) => void,
  onlyOriginId?: string,
  signal?: AbortSignal,
): Promise<void> {
  try {
    // Resolve the production-specific AniZip ids (AniDB/TVDB + absolute episode) so ID-based
    // extensions (those keyed by AniDB) hit the RIGHT title + a freshly-aired episode. Cached
    // with the season map, so no extra round-trip. Titles include synonyms for string-search
    // providers. This is what lets extensions resolve new/ambiguous anime the kitsu:id:ep addon
    // path misses.
    const [ids, kitsuResolved] = await Promise.all([mediaExtensionIds(media, episode), Promise.resolve(kitsuLike)])
    const kitsu = kitsuResolved ?? undefined
    // Titles handed to extensions, shaped for how their search runtimes consume them:
    // - ( ) " | are boolean operators on nyaa-style engines, and the extension runtime joins our
    //   titles into (a)|(b) groups VERBATIM — one parenthesized synonym ("… (Seikatsu Nouryoku
    //   Kaimu) …") silently zeroes the whole search, clean groups included. Strip those chars;
    //   release names tokenize identically without them.
    // - Long light-novel titles carry a subtitle tail ("Saijo no Osewa: Takane no …") that release
    //   groups drop; the seeded files use just the short prefix, which AniList synonyms don't
    //   include. Append the before-separator prefix as an extra variant.
    // Sanitized originals stay FIRST — providers that resolve media by trying titles in order
    // (capped at a few attempts) should spend them on the closest-to-canonical forms.
    const sanitize = (t: string) => t.replace(/[()"|]/g, ' ').replace(/\s+/g, ' ').trim()
    const base = sourceTitleAliases(media)
      .filter((t): t is string => !!t && t.length > 3)
    const shortVariants = base.map((t) => t.split(/[:~]/, 1)[0].trim())
    const titles = [...new Set([...base.map(sanitize), ...shortVariants.map(sanitize)])]
      .filter((t) => t.length > 3)
    const query = {
      anilistId: anilistIdOf(media), malId: media.idMal ?? undefined, kitsuId: kitsu,
      // Manifest-v2 and older SDK providers use different names for the same ids. Send both
      // aliases so compatible repositories behave consistently.
      ...torrentQueryIdFields({
        ...ids,
        // Same fallback the reference runtime uses: absolute when mapped, else per-season.
        absoluteEpisodeNumber: ids.absoluteEpisodeNumber ?? ids.episodeNumber,
      }),
      titles,
      // Full media + raw AniZip objects are part of the SDK's TorrentQuery — sources may read
      // production fields we don't distill into ids.
      media, mappingsA: ids.mappingsA, mappingsE: ids.mappingsE,
      // Airing shows often have episodes=null on AniList; derive the aired count like the
      // reference runtime so sources' "is this episodic" gates still work mid-season.
      episode,
      episodeCount: totalEpisodes(media) || undefined,
      // Quality is a PREFERENCE, not a source-side filter: the SDK's `resolution` makes sources
      // hard-EXCLUDE every other tier, so a 4K preference returned zero results for 1080p-only
      // shows (i.e. nearly all anime — the reference client sidesteps this by not offering a 4K
      // tier at all). Query unfiltered; pickBest/ranking target the preferred tier and fall back
      // to the best available, same as the addon path always has.
      resolution: undefined,
      // libmpv decodes everything we throw at it, so no codec-capability exclusions (the SDK field
      // exists for platforms that can't play HEVC/AC3/etc).
      exclusions: [],
      isAndroid: get(isAndroid),
    }
    // Both extension flavours resolve to TorrentResult and share the RD resolve path: the legacy
    // torrent extensions (single/batch/movie) plus the anime-torrent-provider extensions
    // (search/smartSearch). Query both concurrently; each source's batch folds in as it lands.
    const fold = (rs: TorrentResult[]) => onBatch(rs.map((r) => extToStream(r, r.provider ?? 'Community source')))
    await Promise.all([
      queryExtensions(query, fold, onlyOriginId, signal),
      queryTorrentProviders(query, toProviderMedia(media), fold, onlyOriginId, signal),
      queryTrackerFeeds(query, fold, onlyOriginId, signal),
    ])
  } catch { /* best-effort: failed sources contributed nothing */ }
}

// Release-continuity across episodes. A stream continues the last-played release when it
// shares the Stremio bingeGroup, the exact pack infoHash, OR the parsed release group
// (fansub author) — the group match is what continues extension/fansub content, which
// carries no bingeGroup. `describe(s).group` is the same parse the picker heading uses.
export interface ContinueHint {
  bingeGroup?: string
  infoHash?: string
  group?: string
  originId?: string
  online?: boolean
  audio?: 'sub' | 'dub'
  /** This hash belongs to the in-memory torrent session that is playing right now. A persisted
   * remembered hash is useful for release matching, but cannot claim cheap native session reuse. */
  active?: boolean
  /** Persisted Continue Watching memory must match both its release and its exact source. */
  originRequired?: boolean
}
export function matchesRelease(s: Stream, c: ContinueHint): boolean {
  if (c.originRequired && (!c.originId || s.__origin?.id !== c.originId)) return false
  return !!(
    (c.bingeGroup && s.behaviorHints?.bingeGroup === c.bingeGroup)
    || (c.infoHash && s.infoHash === c.infoHash)
    || (c.group && describe(s).group?.toLowerCase() === c.group.toLowerCase())
    // Direct online sources: the provider IS the release identity. They carry no bingeGroup,
    // no infoHash and no parseable release group, so without this nothing ever matched and the
    // picker reopened for every episode of a binge.
    // Flavour is PART of that identity. A provider serves both sub and dub rows under one origin,
    // so matching the origin alone let the next episode silently revert to the flavour the user
    // had just switched away from mid-episode. Compared only when both sides declare one — a
    // provider that reports no flavour behaves exactly as before.
    // Provider identity is continuity only for DIRECT online streams. Torrent addon rows all share
    // the same origin id (for example every Torrentio release), so applying this clause to them
    // made an unrelated first-ranked torrent look like the same release.
    || (s.__stream && c.originId && s.__origin?.id === c.originId
      && (!c.audio || !s.__audio || s.__audio === c.audio))
  )
}

const DIRECT_CONTINUE_UNKNOWN_HEALTH_MAX_BYTES = 1024 ** 3
const DIRECT_CONTINUE_KNOWN_HEALTH_MAX_BYTES = 2 * 1024 ** 3

/** Pick a release-continuity torrent without letting continuity silently commit direct playback to
 * an enormous or explicitly dead per-episode file. Only an actually active infohash bypasses the
 * size gate: native playback can narrow a season pack and reuse its existing peer session. */
export function pickDirectContinuationCandidate(
  streams: Stream[],
  hint: ContinueHint | undefined,
  want?: EpisodeWant,
  quality = 'any',
  opts: RankOptions = {},
): Stream | undefined {
  if (!hint) return undefined
  const eligible = streams.filter((stream) => !(want && isWrongSeason(stream, want)))
  const matching = eligible.filter((stream) => matchesRelease(stream, hint))
  const hashOf = (stream: Stream) => stream.infoHash
    ?? torrentioResolverInfoHash(stream.url, stream.__addonName ?? stream.name)
  const exact = hint.active && hint.infoHash
    ? matching.find((stream) => hashOf(stream)?.toLowerCase() === hint.infoHash!.toLowerCase())
    : undefined
  if (exact) return exact

  const safe = eligible.filter((stream) => {
    if (!hashOf(stream)) return false
    const info = describe(stream)
    if (info.seeders === 0) return false
    if (info.sizeBytes == null) return false
    const max = info.seeders == null
      ? DIRECT_CONTINUE_UNKNOWN_HEALTH_MAX_BYTES
      : DIRECT_CONTINUE_KNOWN_HEALTH_MAX_BYTES
    return info.sizeBytes <= max
  })
  const incumbent = pickBest(safe.filter((stream) => matchesRelease(stream, hint)), quality, want, opts)
  if (!incumbent) return undefined
  const baseline = pickBest(safe, quality, want, opts)
  return continuityChoice(
    describe(incumbent),
    baseline ? describe(baseline) : undefined,
    opts.subtitleLang,
  )?.stream
}

/** Pick a torrent that can continue the active release. Input order is already the addon's
 * ranking order. The exact pack wins; otherwise a per-episode torrent from the same release group
 * is valid. Kept pure/exported so real provider-shaped rows can regression-test the preloader. */
export function pickDirectPreloadCandidate(
  streams: Stream[],
  hint: ContinueHint | undefined,
  want?: EpisodeWant,
): Stream | undefined {
  if (!hint) return undefined
  const eligible = streams.filter((stream) =>
    !!stream.infoHash && !(want && isWrongSeason(stream, want)))
  const exact = eligible.find((stream) =>
    !!hint.infoHash && stream.infoHash?.toLowerCase() === hint.infoHash.toLowerCase())
  if (exact) return exact
  // Several rows can carry the same release (a per-episode file on two indexers, a pack and the
  // single). The preloader used to take the first in addon order, which is how a 0-seeder copy got
  // warmed while an 800-seeder copy of the same release sat one row down. Known-dead rows are out;
  // the best-seeded one leads and the addon's order breaks ties (unreported counts sort last).
  const sameRelease = eligible.filter((stream) =>
    matchesRelease(stream, hint) && describe(stream).seeders !== 0)
  return sameRelease.sort((a, b) => (describe(b).seeders ?? -1) - (describe(a).seeders ?? -1))[0]
}
// The continuity hint for the NEXT episode of `media`: the release identity of what's
// playing now. undefined when continuity is off, nothing is playing, or it's a different
// title — the caller then just opens the picker normally.
function activeReleaseHint(media: Media): ContinueHint | undefined {
  const b = get(bingeSource)
  if (!b || b.mediaId !== media.id || !(b.bingeGroup || b.infoHash || b.group || b.originId)) return undefined
  return {
    bingeGroup: b.bingeGroup,
    infoHash: b.infoHash,
    group: b.group,
    originId: b.originId,
    online: b.online,
    audio: b.audio,
    active: true,
  }
}

function continueHint(media: Media): ContinueHint | undefined {
  if (!get(bingePreload) && !get(autoplayNext)) return undefined
  return activeReleaseHint(media)
}
// A stream mpv can start without a multi-minute debrid cache: a direct online stream, an
// already-resolved url, or a debrid-cached torrent (⚡ — resolves in ~1s).
// `isCached` only reads add-on glyphs. Native/library cache checks stamp `__cache`, which is folded
// by describe(); ignoring it made a provider-confirmed cached torrent look unplayable everywhere
// release continuity used this predicate, including next-episode preload.
const playableNow = (s: Stream) => !!(s.__stream || s.url || describe(s).cached === 'instant')
// The SAME-release source for this episode, ready-to-play only (never a debrid download or
// a wrong-season file). undefined when continuity is off or nothing matches — the caller
// then opens the picker instead of auto-playing an unrelated best-quality file.
function pickSameRelease(media: Media, streams: Stream[], want?: EpisodeWant): Stream | undefined {
  const c = continueHint(media)
  if (!c) return undefined
  return pickReadyContinuationCandidate(
    streams,
    c,
    want,
    get(preferredQuality),
    rankOpts(media),
  )
}

let sourceIntentTimer: ReturnType<typeof setTimeout> | undefined
let sourceIntentKey = ''

/**
 * Turn a sustained episode hover/focus into useful click-to-play work. Only deterministic,
 * short-lived inputs are fetched: AniZip mappings, the Android player core, and exact Stremio
 * stream resources. Online extractor URLs are intentionally excluded because many are one-use or
 * login-backed and would make merely moving across an episode grid expensive.
 */
export function prefetchEpisodeSources(media: Media, episode: number | undefined, delayMs = 120): void {
  if (get(offlineMode)) return
  const intentKey = `${media.id}:${episode ?? 'movie'}`
  if (sourceIntentTimer && sourceIntentKey === intentKey && delayMs > 0) return
  if (sourceIntentTimer) clearTimeout(sourceIntentTimer)
  sourceIntentKey = intentKey
  sourceIntentTimer = setTimeout(() => {
    sourceIntentTimer = undefined
    if (sourceIntentKey !== intentKey) return
    promoteBootWork('player')
    if (get(isAndroid)) void prepareEmbeddedPlayer()
    void (async () => {
      const [kitsu] = await Promise.all([
        resolveKitsu(media),
        episode == null ? Promise.resolve({}) : mediaSeasonMap(media),
        mappedExtensionIds(media, episode),
      ])
      const ids = primaryStreamIds(media, episode, kitsu)
      if (!ids.length) return
      await Promise.allSettled(
        get(enabledAddonUrls).map((base) => prefetchAddonStreams(base, ids, streamResourceType(media))),
      )
    })().catch(() => {})
  }, Math.max(0, delayMs))
}

/** Pick the next episode without ever starting a debrid download. Release continuity is the first
 * choice, but it is not a reason to abandon preloading altogether: per-episode torrents commonly
 * change hash and release group between episodes. In that case the best already-cached source is
 * still a safe, instant fallback and is much better than leaving Next cold. */
export function pickReadyContinuationCandidate(
  streams: Stream[],
  hint: ContinueHint | undefined,
  want?: EpisodeWant,
  quality = 'any',
  opts: RankOptions = { cacheCheck: 'native' },
): Stream | undefined {
  if (!hint) return undefined
  const ready = streams.filter((stream) =>
    playableNow(stream)
    && !isUncached(stream)
    && !(want && isWrongSeason(stream, want)))
  const sameRelease = pickBest(ready.filter((stream) => matchesRelease(stream, hint)), quality, want, opts)
  const baseline = pickBest(ready, quality, want, opts)
  if (!sameRelease) return undefined
  return continuityChoice(
    describe(sameRelease),
    baseline ? describe(baseline) : undefined,
    opts.subtitleLang,
  )?.stream
}

export function pickRankedContinuationCandidate(
  streams: Stream[],
  hint: ContinueHint | undefined,
  want?: EpisodeWant,
  quality = 'any',
  opts: RankOptions = {},
): Stream | undefined {
  if (!hint) return undefined
  const eligible = want ? streams.filter((stream) => !isWrongSeason(stream, want)) : streams
  const options = { ...opts, allowUncached: true }
  const sameRelease = pickBest(
    eligible.filter((stream) => matchesRelease(stream, hint)),
    quality,
    want,
    options,
  )
  if (!sameRelease) return undefined
  const baseline = pickBest(eligible, quality, want, options)
  return continuityChoice(
    describe(sameRelease),
    baseline ? describe(baseline) : undefined,
    opts.subtitleLang,
  )?.stream
}

export function pickCachedPreloadCandidate(
  streams: Stream[],
  hint: ContinueHint | undefined,
  want?: EpisodeWant,
  quality = 'any',
  opts: RankOptions = { cacheCheck: 'native' },
): Stream | undefined {
  return pickReadyContinuationCandidate(streams, hint, want, quality, opts)
    ?? pickBest(streams.filter((stream) =>
      playableNow(stream)
      && !isUncached(stream)
      && !(want && isWrongSeason(stream, want))), quality, want, opts)
}

/** A native cache answer proves the provider can serve this torrent instantly. Preload may create
 * the provider's small account entry in that case so it can mint the CDN URL; every weaker signal
 * remains reuse-only and therefore cannot start a speculative debrid download. */
export function preloadResolveNoAdd(stream: Stream): boolean {
  return describe(stream).cacheSource !== 'native'
}

// Episode-selection context for debrid: tells the provider WHICH file of a (possibly
// batch/season-pack) torrent to play, instead of its legacy largest-file pick. AniZip's
// season/abs pair disambiguates absolute-numbered files and multi-season packs; the
// addon's behaviorHints.filename (batch rows name the exact in-pack file) is an exact
// match hint. Best-effort — an empty want keeps the legacy behavior.
export async function episodeWant(media: Media, episode: number | undefined, stream?: Stream): Promise<EpisodeWant | undefined> {
  if (episode == null) return undefined
  // A search box release has no season map: a pack's episode (and season) came from the search
  // text and must match a file exactly; a single release plays its main video, whatever it is named.
  if (media.release) return media.release.pack
    ? { episode, season: media.release.season, filename: stream?.behaviorHints?.filename, strict: true }
    : undefined
  const map = await mediaSeasonMap(media)
  const sm = map[episode]
  const video = mediaVideo(media, episode)
  const offset = video || Object.values(map).some((entry) => entry.abs != null) ? undefined : await chainEpisodeOffset(media)
  const abs = sm?.abs ?? (offset ? episode + offset : undefined)
  return { episode: video?.episode ?? episode, abs, season: video?.season ?? sm?.season, filename: stream?.behaviorHints?.filename }
}

// Some groups number a later season from the show's first episode (season 2's 28th uploaded as
// "- 87") while AniList numbers it on its own. With no absolute number from AniZip, the lengths of
// the earlier seasons along the AniList chain give it. The walk is cached per session; a slow or
// rate-limited AniList never holds playback, and a late walk still serves the next lookup.
const CHAIN_OFFSET_WAIT_MS = 3_000
async function chainEpisodeOffset(media: Media): Promise<number | undefined> {
  const anilistId = anilistIdOf(media)
  if (!anilistId || !mayListSeasons(media.format)) return undefined
  // Only a record that names a prequel is walked, so a first season never waits on AniList.
  // shortcut: a record without loaded relations (a bare card) is skipped too; fetch them if card plays need this.
  if (!media.relations?.edges.some((edge) => edge.relationType === 'PREQUEL')) return undefined
  const offset = fetchSeasonChain(anilistId, media.catalog ? undefined : media)
    .then((chain) => episodeOffset(chain, anilistId), () => undefined)
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), CHAIN_OFFSET_WAIT_MS) })
  try { return await Promise.race([offset, late]) } finally { clearTimeout(timer) }
}

// Next episode resolved ahead of time (near the end of the current one) so Next /
// auto-advance starts instantly — no addon query or debrid round-trip at the cut.
let prefetched: { mediaId: number; episode: number; stream: Stream; at?: number } | null = null
let prefetching = false
// Negative cache for prefetchNext. `prefetched` is only ever assigned on SUCCESS, so a miss (no
// cached same-release, or a throw) left every guard below false — and the progress handler calls
// this at 4Hz throughout the preload window. A miss therefore re-ran the complete multi-addon
// fan-out plus refineStreams over every returned row, hundreds of times per episode, on the same
// core that is decoding video. That is guaranteed for anyone without debrid, since pickSameRelease
// only ever matches a debrid-cached release.
// A cooldown rather than a permanent tombstone: an uncached release CAN become cached mid-episode
// (another client, or the debrid service finishing), and a tombstone would silently kill the
// feature for the rest of the episode.
const PREFETCH_MISS_MS = 60_000
let prefetchMiss: { key: string; at: number } | null = null
const prefetchKey = (mediaId: number, episode: number) => `${mediaId}:${episode}`
/** Forget the miss cooldown — the episode changed, so the next target is different. */
function resetPrefetchMiss() { prefetchMiss = null }

/** Resolve a direct-P2P continuation progressively. `getStreams()` deliberately waits for every
 * configured source; that is useful for a complete picker, but disastrous for background preload:
 * one unrelated source consuming its full budget can hide a continuity match that arrived quickly.
 * Race addons with the active extension origin and stop at the first continuity-safe torrent. */
export async function resolveDirectPreloadStream(
  media: Media,
  episode: number,
  hint: ContinueHint | undefined,
): Promise<{ stream: Stream; want: EpisodeWant; provider: string; rows: number } | undefined> {
  if (!hint) return undefined
  const bases = get(enabledAddonUrls)
  // Start Kitsu in parallel because addon endpoints require it and some extensions benefit from it,
  // but do not make it a prerequisite: ID-aware extension providers can resolve titles absent from
  // the Kitsu map and were previously excluded from direct-P2P preload entirely.
  const kitsuPromise = resolveKitsu(media)
  const want = (await episodeWant(media, episode))!
  const controller = new AbortController()
  const kind = media.format === 'MOVIE' ? 'movie' : 'series'
  const waitForHedge = (delayMs: number) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, delayMs)
    controller.signal.addEventListener('abort', () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }, { once: true })
  })
  const query = async (base: string, id: string | string[], delayMs = 0) => {
    if (delayMs) await waitForHedge(delayMs)
    const provider = `${addonTraceName(base)}${delayMs ? ' (hedge)' : ''}`
    const startedAt = performance.now()
    const response = await fetchAddonStreams(base, id, kind, undefined, controller.signal)
    const refined = verifySeason(refineStreams(media, response.streams).kept, want)
    const normalized = refined.map((stream) => {
      const hash = torrentioResolverInfoHash(stream.url, stream.__addonName ?? stream.name)
      return hash ? { ...stream, url: undefined, infoHash: hash } : stream
    })
    const stream = pickDirectPreloadCandidate(normalized, hint, want)
    if (developerConsoleEnabled()) console.info(`[binge-preload] ADDON episode ${episode}`, {
      provider,
      durationMs: Math.round(performance.now() - startedAt),
      rawRows: response.total,
      usableRows: normalized.length,
      continuityMatch: !!stream,
    })
    if (!stream) throw new Error(`${provider}: no continuity match`)
    return { stream, want, provider, rows: normalized.length }
  }

  type DirectPreloadResult = { stream: Stream; want: EpisodeWant; provider: string; rows: number }
  const attempts: Promise<DirectPreloadResult>[] = []

  if (bases.length) {
    attempts.push((async () => {
      const kitsu = await kitsuPromise
      const ids = primaryStreamIds(media, episode, kitsu)
      if (!ids.length) throw new Error('addons: no compatible metadata id')
      return await Promise.any(bases.flatMap((base) => [
        query(base, ids.length === 1 ? ids[0] : ids),
        // A delayed duplicate is a standard hedge against a single wedged request. It never runs
        // when the first call is healthy and is aborted with every loser.
        ...(/torrentio/i.test(base) ? [query(base, ids.length === 1 ? ids[0] : ids, 1_200)] : []),
      ]))
    })())
  }

  // Extension torrents use a separate worker/provider runtime from Stremio addons. The old direct
  // preloader only inspected `enabledAddonUrls`, so an extension-only setup logged START then MISS
  // in ~1 ms and never reached `torrent_playback_prepare_next`. Query the origin that is playing
  // now and resolve as soon as that provider emits a season-safe same-release row.
  attempts.push((async () => {
    if (!await hasConfiguredExtensions()) throw new Error('extensions: none configured')
    return await new Promise<DirectPreloadResult>((resolve, reject) => {
      let settled = false
      let rows = 0
      const finish = (result: DirectPreloadResult) => {
        if (settled) return
        settled = true
        resolve(result)
      }
      void extToStreams(media, episode, kitsuPromise, (batch) => {
        if (settled || controller.signal.aborted) return
        const refined = verifySeason(refineStreams(media, batch).kept, want)
        rows += refined.length
        const stream = pickDirectPreloadCandidate(refined, hint, want)
        if (developerConsoleEnabled()) console.info(`[binge-preload] EXTENSION episode ${episode}`, {
          provider: stream?.__origin?.name ?? stream?.__addonName ?? hint.originId,
          rows: refined.length,
          continuityMatch: !!stream,
        })
        if (stream) finish({
          stream,
          want,
          provider: stream.__origin?.name ?? stream.__addonName ?? 'Community source',
          rows,
        })
      }, hint.originId, controller.signal).then(() => {
        if (!settled) reject(new Error('extensions: no continuity match'))
      }, reject)
    })
  })())

  try {
    return await Promise.any(attempts)
  } catch {
    return undefined
  } finally {
    // The winner is enough. Cancel slower addon stream calls so they do not retain native HTTP
    // pool slots while P2P metadata and tracker work begins.
    controller.abort()
  }
}

/** Resolve the next episode's (cached, same-release-preferred) stream in the
 *  background so the transition is instant. Best-effort; cached-only (never
 *  proactively starts a debrid download). */
async function prefetchNext(media: Media, episode: number) {
  // A release's next episode is the next file of the same torrent; there is nothing to look up.
  if (media.release || (!get(bingePreload) && !get(autoplayNext))) return
  const airedTotal = airedTotalOf(media)
  const next = episode + 1
  if (next > airedTotal || prefetching) return
  if (prefetched?.mediaId === media.id && prefetched.episode === next) return
  // Guard BEFORE resolveStreams — the whole point is to skip the fan-out, not just the pick.
  const key = prefetchKey(media.id, next)
  if (prefetchMiss?.key === key && Date.now() - prefetchMiss.at < PREFETCH_MISS_MS) return
  prefetching = true
  let hit = false
  const startedAt = performance.now()
  if (developerConsoleEnabled()) console.info(`[binge-preload] START episode ${next}`, {
    mediaId: media.id,
    directP2p: directP2pEnabled(),
  })
  try {
    // Online-extension binge: the addon path below cannot see these sources at all
    // (resolveStreams is addon-only), so the next episode used to start COLD every time — a full
    // picker resolve per transition. Same-origin pre-resolve instead: search + episode list are
    // memo hits from THIS episode, so this is one background video-list call against the provider
    // already playing. Generated at most eight minutes before the cut — comfortably inside the
    // lifetime of these tokenized URLs; takePrefetched enforces a max age regardless.
    const b = get(bingeSource)
    if (b && b.mediaId === media.id && b.online && b.originId) {
      const rows = await resolveOnlineStreams(media, next, b.originId)
      // Same provider AND same flavour first: warming the sub of an episode the user is watching
      // in dub hands auto-advance a stream that undoes their switch.
      const s = rows.find((r) => r.__origin?.id === b.originId && !!r.url && (!b.audio || r.__audio === b.audio))
        ?? rows.find((r) => r.__origin?.id === b.originId && !!r.url)
        ?? rows.find((r) => !!r.url)
      if (s?.url) {
        prefetched = { mediaId: media.id, episode: next, stream: s, at: Date.now() }
        nextEpisodeReady.set({ mediaId: media.id, episode: next })
        hit = true
        if (developerConsoleEnabled()) console.info(`[binge-preload] READY episode ${next}`, {
          durationMs: Math.round(performance.now() - startedAt),
          mode: 'online-provider',
        })
      }
      return
    }
    const directP2p = directP2pEnabled()
    const activeRelease = get(bingeSource)
    const directHint: ContinueHint | undefined = activeRelease?.mediaId === media.id
      ? {
          bingeGroup: activeRelease.bingeGroup,
          infoHash: activeRelease.infoHash,
          group: activeRelease.group,
          originId: activeRelease.originId,
          online: activeRelease.online,
          audio: activeRelease.audio,
        }
      : undefined
    const directResult = directP2p
      ? await resolveDirectPreloadStream(media, next, directHint)
      : undefined
    const resolved = directP2p
      ? { streams: directResult ? [directResult.stream] : [], want: directResult?.want }
      : await resolveStreams(media, next)
    let { streams } = resolved
    const { want } = resolved
    if (!directP2p && get(debridKey)) {
      // The foreground picker annotates plain torrent rows with the active debrid provider's cache
      // answers. resolveStreams() does not: it only knows cache glyphs an add-on supplied itself.
      // Consequently TorBox could report every next-episode hash cached in the picker while this
      // path saw every row as "unknown" and returned MISS in under 200ms. Ask the same cache API
      // here, stamp the answers, and retain the cached-only guarantee below.
      const hashes = [...new Set(streams
        .filter((stream) => stream.infoHash && describe(stream).cached === 'unknown')
        .map((stream) => stream.infoHash!.toLowerCase()))]
      if (hashes.length) {
        const cacheMode = cacheCheckMode(get(debridProvider))
        const answers = await checkCached(get(debridProvider), get(debridKey), hashes)
        streams = annotateCache(streams, answers, cacheMode === 'library' ? 'library' : 'native')
      }
    }
    const best = directP2p
      ? streams[0]
      : pickCachedPreloadCandidate(
          streams,
          directHint,
          want,
          get(preferredQuality),
          rankOpts(media),
        )
    if (!best) return // no cached source — leave it to the picker rather than force a download
    // Recover the hash from a debrid resolver URL exactly as playStream does. Without this the
    // prefetch stored the resolver URL untouched, playStream then discarded it at play time and
    // ran the whole debrid resolve anyway — so for these rows the preload did nothing at all
    // beyond the addon fan-out, which is most of why "next episode" felt slow.
    const resolverHash = torrentioResolverInfoHash(best.url, best.__addonName ?? best.name)
    let s = resolverHash ? { ...best, url: undefined, infoHash: resolverHash } : best
    if (directP2p) {
      if (!s.infoHash || currentDirectTorrentPlaybackId() == null) return
      const preload = await prepareDirectTorrentNext({
        infoHash: s.infoHash,
        magnet: s.__magnet ?? `magnet:?xt=urn:btih:${s.infoHash}`,
        metadata: s.__torrentUrl ? directMetadataPrefetchRequest(s) : undefined,
        preferredFileIndex: s.fileIdx,
        preferredFilename: s.behaviorHints?.filename,
        seriesTitle: title(media),
        episode: next,
        absoluteEpisode: want?.abs,
        season: want?.season,
      })
      if (!preload) return
      prefetched = { mediaId: media.id, episode: next, stream: s, at: Date.now() }
      nextEpisodeReady.set({ mediaId: media.id, episode: next })
      hit = true
      if (developerConsoleEnabled()) console.info(`[binge-preload] READY episode ${next}`, {
        durationMs: Math.round(performance.now() - startedAt),
        mode: preload.sameTorrent ? 'direct-p2p-season-pack' : 'direct-p2p-next-torrent',
        provider: directResult?.provider,
        candidateRows: directResult?.rows,
        releaseGroup: describe(s).group,
        fileIndex: preload.fileIndex,
        fileSizeMiB: Math.round(preload.size / 1024 / 1024),
        alreadyDownloadedMiB: Math.round(preload.downloadedBytes / 1024 / 1024),
      })
      return
    }
    if (!s.url && s.infoHash) {
      s = { ...s, url: await resolveHash(get(debridProvider), get(debridKey), s.__magnet ?? s.infoHash, {
        want: { episode: next, abs: want?.abs, season: want?.season, filename: s.behaviorHints?.filename },
        noAdd: preloadResolveNoAdd(s),
      }) }
    }
    if (s.url) {
      prefetched = { mediaId: media.id, episode: next, stream: s, at: Date.now() }
      nextEpisodeReady.set({ mediaId: media.id, episode: next })
      hit = true
      if (developerConsoleEnabled()) console.info(`[binge-preload] READY episode ${next}`, {
        durationMs: Math.round(performance.now() - startedAt),
        mode: 'debrid-cdn',
      })
    }
  }
  catch (error) {
    if (import.meta.env.DEV) console.warn(`[binge-preload] FAILED episode ${next}`, {
      durationMs: Math.round(performance.now() - startedAt),
      error: error instanceof Error ? error.message : String(error),
    })
    /* Best-effort: the normal resolve still runs at play time. */
  }
  finally {
    prefetching = false
    prefetchMiss = hit ? null : { key, at: Date.now() }
    if (developerConsoleEnabled() && !hit) console.info(`[binge-preload] MISS episode ${next}`, {
      durationMs: Math.round(performance.now() - startedAt),
      retryAfterMs: PREFETCH_MISS_MS,
    })
  }
}

/** Consume a matching prefetched stream, if one is ready for this exact episode. */
function takePrefetched(mediaId: number, episode: number): Stream | null {
  const pf = prefetched
  if (!pf || pf.mediaId !== mediaId || pf.episode !== episode || !(pf.stream.url || pf.stream.infoHash)) return null
  // Tokenized/time-limited URLs (online extensions, debrid CDN links) must not be replayed long
  // after they were minted — a paused-overnight binge would otherwise consume a dead link and
  // look like a broken player instead of just resolving fresh.
  if (pf.at != null && Date.now() - pf.at > 10 * 60_000) {
    prefetched = null
    nextEpisodeReady.set(null)
    return null
  }
  // Consumption-time same-release check, in case the playStream invalidation raced or never ran
  // (e.g. the source change failed after resetting bingeSource): the release actually on screen is
  // bingeSource, and a prefetch that doesn't continue IT would replay the pre-change release. The
  // comparison is the same predicate pickSameRelease used to select the prefetch, so an unchanged
  // release always passes.
  const b = get(bingeSource)
  if (
    b && b.mediaId === mediaId
    && (b.bingeGroup || b.infoHash || b.group || b.originId)
    && !matchesRelease(pf.stream, { bingeGroup: b.bingeGroup, infoHash: b.infoHash, group: b.group, originId: b.originId })
  ) {
    prefetched = null
    nextEpisodeReady.set(null)
    return null
  }
  prefetched = null
  nextEpisodeReady.set(null)
  return pf.stream
}

function retainRecoveryCandidates(media: Media, episode: number | undefined, streams: Stream[]) {
  playbackRecovery.update((current) => {
    const same = current?.media.id === media.id && current.episode === episode
    return {
      media,
      episode,
      streams,
      current: same ? current.current : null,
      attempted: same ? current.attempted : [],
      recovering: same ? current.recovering : false,
    }
  })
}

// User-initiated play: resolve, then show the source picker. The user picks a source and
// `playStream` starts it. `continuation` (set by auto-advance) carries the previous episode's
// release identity: as sources fold in, a same-release one auto-continues without the user
// touching the picker — a ready one instantly, an uncached one after the list settles.
/** A protected episode saved by izumi's own Widevine module, as a stream: its folder, with the
 *  licence a fresh resolution brought. The saved files are the presentation that plays: no track
 *  refresh, and no subtitle that would switch to another (burned-in) presentation, which would
 *  stream that instead. */
export function savedProtectedStream(path: string, fresh: ResolvedShakaDownload): Stream {
  return {
    // Encoded: a `#`, `?` or `%` in the episode's name would otherwise end or garble the path.
    url: `file://${path.split('/').map(encodeURIComponent).join('/')}`,
    name: '📥 Downloaded',
    __manifest: 'dash',
    __drm: { ...fresh.drm, refreshUrl: undefined },
    __audioLang: fresh.audioLang,
    __subtitles: fresh.subtitles?.filter((track) => track.url && !track.switchUrl),
  } as Stream
}

/** A protected episode the module already decrypted to clear files, as a plain local stream: its
 *  `video.mp4` with `audio.mp4` as a separate audio track. No DRM, no licence, no network — it plays
 *  exactly like any downloaded file, by its plain path. mpv reports a `file://` URL back as a path,
 *  so the audio track and the seek-bar previews, which wait for the URL that was loaded, never
 *  arrived. The two file names inside are fixed (see widevine/save.rs). */
export function clearProtectedStream(folder: string): Stream {
  const base = folder.replace(/[/\\]+$/, '')
  const sep = base.includes('\\') ? '\\' : '/'
  return {
    url: `${base}${sep}video.mp4`,
    name: '📥 Downloaded',
    __audioTracks: [{ url: `${base}${sep}audio.mp4` }],
  } as Stream
}

export async function playEpisode(
  media: Media,
  episode: number | undefined,
  onState: (s: PlayState) => void,
  options: PlayEpisodeOptions = {},
) {
  if (!profileAllowsMedia(media, get(activeProfile))) {
    onState({ status: 'error', message: 'This title is blocked by the active profile’s parental controls.' })
    return
  }
  // A search box release is its own source: there is no title to look other sources up by.
  if (media.release) {
    if (!options.forceManual) return playStream(media, episode ?? 1, media.release.stream, onState, { autoplay: options.autoplay })
    playerNotice.set('To change the release, pick another one from your search.')
    return onState({ status: 'idle' })
  }
  const pickerStore = options.pickerStore ?? streamPicker
  const resolveSession = options.resolveSession ?? localResolveSession
  markClientPerformance('izumi:play-requested', {
    mediaId: media.id,
    episode: episode ?? 0,
    autoplay: options.autoplay ?? true,
  })
  // A play click promotes the expensive boot warmers ahead of purely speculative background work.
  // Their underlying loaders are promise-cached, so foreground consumers share rather than repeat.
  promoteBootWork('extensions')
  promoteBootWork('player')
  promoteBootWork('torrent')
  const trace = beginResolveTrace({
    mediaId: media.id,
    episode,
    title: title(media),
    entry: 'episode click',
  })
  traceResolve(trace, 'resolve configuration', {
    forceManual: !!options.forceManual,
    continuation: !!options.continuation,
    autoplay: options.autoplay ?? true,
    preferredQuality: get(preferredQuality),
    autoSelect: get(autoSelectSource),
    torrentMode: get(torrentPlaybackMode),
    debridProvider: get(debridKey) ? providerName(get(debridProvider)) : 'none',
    cacheCheck: activeCacheCheck(),
  })
  // Cancel a watchdog replacement immediately, before this new episode has even resolved a source.
  if (!options.remoteOnly) invalidatePlaybackOwner()
  // A remembered or same-release continuation is an automatic choice. With automatic selection
  // off the viewer asked to choose every time, so the hint only informs ranking and the picker
  // opens normally instead of hiding behind a start it did not ask for.
  const cont = options.forceAuto || get(autoSelectSource) ? options.continuation : undefined
  const continuationPriorityMs = cont ? Math.max(0, options.continuationPriorityMs ?? 0) : 0
  const autoplay = options.autoplay ?? true
  // Supersede any resolve still running from a previous click (its fetches keep going in the
  // background, but this one owns the picker now). `signal` also lets an explicit close abort us.
  // Done FIRST so even an offline/instant play cancels a stale resolve that's still holding a picker.
  resolveSession.abort?.abort()
  const abort = new AbortController()
  resolveSession.abort = abort
  const { signal } = abort
  if (!options.remoteOnly) retainRecoveryCandidates(media, episode, [])
  // Offline first: a completed local download plays instantly — no resolve, no
  // picker. libmpv opens an absolute local path exactly like a remote URL.
  const local = !options.remoteOnly && episode != null ? downloadOf(media.id, episode) : undefined
  if (local?.status === 'done' && local.kind === 'drm-local' && local.path && local.requiresOnlineLicense === false) {
    // A protected episode the module already decrypted to clear files: it plays like any local file,
    // with no licence and no network. Its video and audio are separate clear tracks in the folder.
    traceResolve(trace, 'completed clear protected download hit; playing it offline')
    return await playStream(media, episode, clearProtectedStream(local.path), onState, { autoplay, startSeconds: options.startSeconds })
  }
  if (local?.status === 'done' && local.kind === 'drm-local' && local.path) {
    // A protected episode saved still-encrypted (older downloads): its files are on this device but
    // its licence comes from the source again, so playing it needs the source to be reachable.
    traceResolve(trace, 'completed protected download hit; licensing it again')
    onState({ status: 'resolving' })
    // The fresh licence takes the source a few seconds: the connecting screen holds from the click
    // (the page sat there as if the press was lost), and playStream takes it over.
    connecting.set({
      title: title(media), art: banner(media) || cover(media), media, episode,
      cancel: () => { connecting.set(null); abort.abort(); onState({ status: 'idle' }) },
    })
    let fresh: Awaited<ReturnType<typeof resolveDownloadUrl>>
    try {
      fresh = await resolveDownloadUrl(media.id, episode!, { ...local.preferences, sourceOriginId: local.sourceOriginId })
      if (fresh.kind !== 'shaka' || !fresh.drm?.licenseUrl) throw new Error('The source no longer provides a licence for this download.')
      // Some sources only accept a licence request for a presentation that was asked for.
      if (!signal.aborted) await phttp(fresh.url, { timeoutMs: 20_000 }).catch(() => undefined)
    } catch (error) {
      if (!signal.aborted) connecting.set(null)
      throw error
    }
    if (signal.aborted) return
    return await playStream(media, episode, savedProtectedStream(local.path, fresh), onState, { autoplay, startSeconds: options.startSeconds })
  }
  if (local?.status === 'done' && (local.path || local.offlineUri)) {
    traceResolve(trace, 'completed download hit; skipping source discovery')
    let offlineDrm: Stream['__drm'] = local.offlineUri
      ? { keySystem: local.drmKeySystem || 'com.widevine.alpha' }
      : undefined
    if (local.offlineUri && local.requiresOnlineLicense) {
      onState({ status: 'resolving' })
      const fresh = await resolveDownloadUrl(media.id, episode!, {
        ...local.preferences,
        sourceOriginId: local.sourceOriginId,
      })
      if (fresh.kind !== 'shaka') throw new Error('The source no longer provides a DRM license for this download.')
      const manifest = await fetch(fresh.url)
      if (!manifest.ok) throw new Error(`Could not refresh the download license (HTTP ${manifest.status}).`)
      offlineDrm = fresh.drm
    }
    const stream = local.offlineUri
      ? {
          url: local.offlineUri,
          name: '📥 Downloaded',
          __drm: offlineDrm,
        } as Stream
      : { url: local.path!, name: '📥 Downloaded' } as Stream
    return await playStream(
      media,
      episode,
      stream,
      onState,
      { autoplay, startSeconds: options.startSeconds },
    )
  }
  onState({ status: 'resolving' })
  // Continuing a binge: keep the picker HIDDEN while we look for the same source. It used to open
  // in its skeleton state for the whole lookup and then close itself the moment continuity landed,
  // so every episode flashed a selector the user never needed to see. Revealed only if the
  // continuation actually fails — see the reveal after the post-settle fallback.
  const remoteHidden = options.hidden === true
  let hideForContinuation = !!cont || remoteHidden
  // Open the picker immediately in a skeleton (resolving) state — no "Resolving
  // stream…" text; it fills in with real sources as EACH addon responds.
  pickerStore.set({
    media,
    episode,
    streams: [],
    cachedCount: 0,
    resolving: true,
    continuationPending: continuationPriorityMs > 0,
    hidden: hideForContinuation,
    continuationOpen: !!cont && hideForContinuation,
    keepMini: options.keepMini,
    manualOnly: options.forceManual,
    forceAuto: options.forceAuto,
    companion: options.companion,
    download: options.download,
    autoplay,
    startSeconds: options.startSeconds,
  })
  markClientPerformance('izumi:source-picker-state-ready', { mediaId: media.id, episode: episode ?? 0 })
  // The picker is the UI from here — unless it is hidden (binge continuation), in which case the
  // connecting screen stays up as the only thing holding the user.
  if (!options.remoteOnly && !hideForContinuation) connecting.set(null)
  const stillCurrent = () => {
    const current = get(pickerStore)
    // Media + episode are not a unique request identity: a closed picker can be reopened for the
    // same episode while this request's uncancelled network work is still settling. Only the latest
    // controller may mutate the picker, otherwise stale batches/errors leak into the new request.
    return resolveSession.abort === abort && !signal.aborted
      && !!current && current.media.id === media.id && current.episode === episode
  }
  // Make a picker hidden for a binge continuation visible again: the continuation is off the table,
  // so the user has to choose (or at least see why nothing played).
  const revealPicker = () => {
    hideForContinuation = remoteHidden
    if (!options.remoteOnly) connecting.set(null)
    if (!stillCurrent()) return
    pickerStore.update((c) => c ? { ...c, hidden: remoteHidden, continuationOpen: false } : c)
  }
  const showPickerError = (message: string) => {
    if (!stillCurrent()) return
    traceResolve(trace, 'picker error', { message })
    finishResolveTrace(trace, 'picker error')
    cacheSettled = true
    pickerStore.update((current) => current ? {
      ...current,
      resolving: false,
      playbackError: message,
      // An error is always shown, even for a single source that was otherwise hidden — a silent
      // failure would look exactly like nothing happening.
      hidden: remoteHidden,
    } : current)
    // The visible picker already owns this copy. Repeating it on the page (series header, episode
    // rail) left a stranded error under the dialog.
    if (remoteHidden) onState({ status: 'error', message })
    else onState({ status: 'idle' })
  }

  // --- debrid cache state ----------------------------------------------------
  // Ask the active provider which of these torrents it can play instantly, and stamp the replies
  // onto the streams so describe() can badge them honestly.
  //
  // Answers accumulate in a MAP rather than being patched into one Stream[] because refresh()
  // rebuilds the row list from `acc` every time a source lands — a one-shot patch would be thrown
  // away by the next fold. Re-applying the map on every refresh also covers a hash that arrives
  // late from a slower addon after we already have its answer.
  //
  // Timing is load-bearing: annotation is applied ONLY while the picker is still resolving, when
  // rows are already appearing and animated-resorting. Once the list settles the user is reading
  // and clicking it, and a late promotion to 'instant' would re-sort a row to the top of its tier
  // out from under their cursor mid-click.
  const cacheAnswers = new Map<string, 'cached' | 'uncached'>()
  const cacheAsked = new Set<string>()
  const cacheChecks: Promise<unknown>[] = []
  const cacheProvider = get(debridProvider)
  const cacheKey = get(debridKey)
  const cacheMode = activeCacheCheck()
  let cacheSettled = false
  /** Ask the provider about every not-yet-asked infoHash in ONE batched call, then hand the new
   *  answers back via `onAnswers`. Deliberately fire-and-forget — a cache badge is a nicety and
   *  must never delay the picker or block playback (checkCached itself never throws). */
  const askCache = (streams: Stream[], onAnswers: () => void) => {
    if (cacheMode === 'none' || cacheSettled) return
    const hashes: string[] = []
    for (const s of streams) {
      // Skip rows the addon already spoke for (its own ⚡/⬇ glyph outranks us in describe() anyway)
      // and rows an earlier wave already asked about.
      if (!s.infoHash || s.__cache || isCached(s) || isUncached(s)) continue
      const h = s.infoHash.toLowerCase()
      if (cacheAsked.has(h)) continue
      cacheAsked.add(h)
      hashes.push(h)
    }
    if (!hashes.length) return
    const cacheStartedAt = performance.now()
    traceResolve(trace, 'debrid cache check start', {
      provider: providerName(cacheProvider), hashes: hashes.length, mode: cacheMode,
    })
    cacheChecks.push(checkCached(cacheProvider, cacheKey, hashes).then((map) => {
      traceResolve(trace, 'debrid cache check finish', {
        durationMs: Math.round(performance.now() - cacheStartedAt),
        answers: map.size,
        cached: [...map.values()].filter((value) => value === 'cached').length,
        uncached: [...map.values()].filter((value) => value === 'uncached').length,
      })
      // Dropped on purpose once the list has settled or the picker moved on: see the timing note.
      if (!map.size || cacheSettled || !stillCurrent()) return
      for (const [h, v] of map) cacheAnswers.set(h, v)
      onAnswers()
    }))
  }
  /** Give checks that are ALREADY in flight a bounded chance to land before the list settles.
   *  Without it a fast single-source resolve finishes before its own check answers and the badges
   *  are discarded by the settle gate — the picker is still visibly resolving here, so this costs
   *  no perceived latency. Hard-capped so a slow provider can never pin the picker open. */
  const CACHE_GRACE_MS = 2000
  const settleCacheChecks = async () => {
    if (!cacheChecks.length) return
    await Promise.race([
      Promise.allSettled(cacheChecks),
      new Promise((resolve) => setTimeout(resolve, CACHE_GRACE_MS)),
    ])
  }
  // Closing the picker aborts and clears the controller, so its caller still needs to leave the
  // resolving state. A newer request replaces the controller; the superseded caller must not emit
  // a late idle/error that can overwrite that newer request's state.
  const settleCancellation = () => {
    // A source selection transfers playback reporting to StreamPicker's own playStream callback,
    // but the original caller (ContinueCard, episode row, hero CTA) still owns its local spinner.
    // Settle that caller before going silent or a home page kept mounted behind the player retains
    // `resolving` forever after Back. This is distinct from a newer play superseding this resolve:
    // that case must remain silent because both requests can share the same local state owner.
    if (resolveSession.committed.delete(abort)) return onState({ status: 'idle' })
    if (resolveSession.abort === null) {
      finishResolveTrace(trace, 'source discovery canceled')
      onState({ status: 'idle' })
    }
  }
  try {
    // Instant path: this episode was prefetched near the end of the previous one
    // (binge continuity) — skip the picker entirely.
    if (!options.remoteOnly && !options.forceManual && (options.forceAuto || get(autoSelectSource)) && episode != null) {
      const pre = takePrefetched(media.id, episode)
      if (pre) {
        pickerStore.set(null)
        return await playStream(media, episode, pre, onState, {
          autoplay,
          automatic: true,
          startSeconds: options.startSeconds,
        })
      }
    }

    const ownStreams = catalogVideoStreams(media, episode)
    const embedded = ownStreams instanceof Promise ? await ownStreams : ownStreams
    const bases = get(enabledAddonUrls)
    const addonBases = embedded.declared ? [] : bases
    const extensionCheckStartedAt = performance.now()
    const hasExt = embedded.declared ? false : await hasConfiguredExtensions()
    traceResolve(trace, 'source inventory ready', {
      durationMs: Math.round(performance.now() - extensionCheckStartedAt),
      addons: bases.map(addonTraceName),
      extensionsEnabled: hasExt,
    })
    if (!bases.length && !hasExt && !embedded.declared) throw new Error(sourceInventoryError(bases))
    // One provider is not one source: AllAnime and similar providers can expose several hosts,
    // qualities, subtitle sets, or audio variants. A manual episode click therefore keeps the
    // chooser visible regardless of provider count; the normal Auto preference may choose later.
    //
    // Addons index by Kitsu id; extensions search by title/MAL/AniDB — so the extension waves do
    // not need this lookup at all. It used to be awaited HERE, serializing the entire fan-out
    // behind up to three network hops (cold Fribb index + two AniZip fallbacks): with extensions
    // installed nothing was dispatched until Kitsu answered. Now only the addon wave awaits it
    // (inside its own barrier slot); the extension waves dispatch immediately. Extensions are the
    // dominant torrent source on Android, so this takes the mapping RTT off the critical path
    // exactly where it hurt most.
    const kitsuStartedAt = performance.now()
    traceResolve(trace, 'Kitsu mapping start')
    const kitsuP = embedded.declared
      ? Promise.resolve(undefined)
      : resolveKitsu(media).catch(() => undefined)
    void kitsuP.then((kitsu) => traceResolve(trace, 'Kitsu mapping finish', {
      durationMs: Math.round(performance.now() - kitsuStartedAt),
      found: kitsu != null,
      kitsuId: kitsu,
    }))
    const primaryIdsP = kitsuP.then((kitsuId) => primaryStreamIds(media, episode, kitsuId))
    // Without an extension, at least one add-on namespace must be addressable. Anime normally uses
    // Kitsu; TMDB and Stremio metadata titles use their native/IMDb identifiers instead.
    const primaryIds = hasExt || embedded.declared ? undefined : await primaryIdsP
    if (!hasExt && !embedded.declared && !primaryIds?.length) throw new Error('No compatible metadata id is available for the configured stream add-ons. Add a community source to find it by title.')

    const type = streamResourceType(media)
    const seasonStartedAt = performance.now()
    const seasonP = episode != null ? episodeWant(media, episode) : Promise.resolve(undefined)

    // Fold each addon's streams into the picker AS IT RESPONDS (one
    // origin loads, the rest stream in, the list re-ranks + animated-sorts live)
    // rather than waiting on the slowest. `want` (season) applies as soon as AniZip
    // answers, concurrent with the addon fetches.
    let acc: Stream[] = embedded.streams
    let want: EpisodeWant | undefined
    let totalRaw = embedded.streams.length
    // A remembered release may be tried automatically, but a matching source is not proof that
    // playback can actually start (the URL/debrid entry/player can still fail). Keep the picker
    // mounted until playStream reports `playing`; on failure it remains available as the fallback.
    let continuationAttempted = false
    let continuationAttempt: Promise<boolean> | null = null
    let continuationPriorityActive = continuationPriorityMs > 0
    let continuationPriorityTimer: ReturnType<typeof setTimeout> | undefined
    let continuationPending = continuationPriorityActive
    let continuationError = ''
    let seasonSettled = false // AniZip season target resolved (or known-absent) — gates auto-continue
    const continuationCanStart = () => continuationPriorityMs === 0 || continuationPriorityActive
    const clearContinuationPriorityTimer = () => {
      if (continuationPriorityTimer) {
        clearTimeout(continuationPriorityTimer)
        continuationPriorityTimer = undefined
      }
    }
    const tryContinuation = (stream: Stream) => {
      clearContinuationPriorityTimer()
      continuationPriorityActive = false
      continuationAttempted = true
      continuationPending = true
      pickerStore.update((current) => current ? { ...current, continuationPending: true } : current)
      continuationAttempt = (async () => {
        let played = false
        await playStream(media, episode, stream, (state) => {
          const result = applyContinuationState(state, () => pickerStore.set(null), onState)
          played ||= result.played
          continuationError ||= result.error
        }, { autoplay, automatic: true, startSeconds: options.startSeconds, keepMini: options.keepMini })
        return played
      })().finally(() => {
        continuationPending = false
        if (stillCurrent()) {
          pickerStore.update((current) => current ? { ...current, continuationPending: false } : current)
        }
      })
    }
    // Autoplay readiness. Three ways to become ready, earliest wins:
    //   * the pick we would actually commit to is cached, in the user's language and past the
    //     season gate, and has HELD that position for 350ms (so a better row arriving mid-hold
    //     restarts it rather than being pre-empted),
    //   * 1.5s after the first result when something instantly playable is on screen, or when
    //     direct P2P owns uncached rows; 4s only when those rows imply a debrid download,
    //   * every source settled, which is the old behaviour and remains the backstop.
    const READY_HELD_MS = 350
    const READY_INSTANT_MS = 1500
    const READY_COLD_MS = directP2pEnabled() ? READY_INSTANT_MS : 4000
    // A held pick that the swarm has to feed, and whose health is weak or unreported, is not worth
    // committing to after 350ms: the sources still in flight are exactly where the well-seeded copy
    // tends to come from (the extension wave lands after the first addon), and the commit aborts
    // discovery. Such a pick waits until this long after the first result, or until every source
    // has settled, whichever is first. A healthy swarm, an instant row and a settled list all still
    // go at the usual pace.
    const READY_WEAK_SWARM_MS = 4000
    const WEAK_SWARM_SEEDERS = 50
    let autoReady = false
    let resolveSettled = false
    let firstResultAt = 0
    let readyAt = 0
    let readyTimer: ReturnType<typeof setTimeout> | undefined
    let heldKey = ''
    let heldSince = 0
    const clearReadyTimer = () => { if (readyTimer) { clearTimeout(readyTimer); readyTimer = undefined } }
    // The hold + countdown in front of an auto-committed torrent pick is dead time the DHT
    // metadata exchange (the dominant direct-P2P startup cost) can spend instead: the moment a
    // torrent row becomes the would-be pick, warm its metadata into the native cache so the commit
    // joins or skips the exchange. Native single-flight keeps only the current candidate alive, so
    // rapid re-ranking cannot stack DHT lookups that contend with the source ultimately selected.
    let prefetchedMetaKey = ''
    const prefetchTopMetadata = (top: Stream | undefined) => {
      if (!top || !directP2pEnabled()) return
      const request = directMetadataPrefetchRequest(top)
      if (!request) return
      const key = directMetadataPrefetchKey(request)
      if (key === prefetchedMetaKey) return
      prefetchedMetaKey = key
      void prefetchSourceMetadata(top, 'ranked')
    }
    const scheduleReady = (s: Stream[]) => {
      if (autoReady || !s.length) return
      const now = Date.now()
      if (!firstResultAt) firstResultAt = now
      // Season correctness outranks speed: until AniZip has answered we cannot know that the top
      // row is even the right episode, so the confident path stays shut (the same gate the
      // same-release continuation uses).
      const directP2p = directP2pEnabled()
      const options = rankOpts(media)
      const ranked = seasonSettled
        ? pickCandidates(s, get(preferredQuality), want, undefined, options)
        : []
      const baseline = directP2p ? preferDirectStartupCandidates(ranked) : ranked
      const top = activeSourceCandidates(baseline, directP2p, options)[0]
      prefetchTopMetadata(top)
      let deadline: number
      if (top) {
        const key = top.url ?? top.infoHash ?? ''
        if (key !== heldKey) { heldKey = key; heldSince = now }
        deadline = heldSince + READY_HELD_MS
        const topInfo = describe(top)
        if (swarmSupplied(topInfo, options) && (topInfo.seeders ?? 0) < WEAK_SWARM_SEEDERS) {
          deadline = Math.max(deadline, firstResultAt + READY_WEAK_SWARM_MS)
        }
      } else {
        heldKey = ''; heldSince = 0
        const instant = s.some((x) => !!x.url && !isUncached(x))
        deadline = firstResultAt + (instant ? READY_INSTANT_MS : READY_COLD_MS)
      }
      if (readyTimer && deadline === readyAt) return
      clearReadyTimer()
      readyAt = deadline
      readyTimer = setTimeout(() => {
        readyTimer = undefined
        autoReady = true
        traceResolve(trace, 'autoplay became ready', {
          waitFromFirstResultMs: firstResultAt ? Date.now() - firstResultAt : 0,
          seasonSettled,
          heldTopCandidate: !!heldKey,
          heldForWeakSwarm: readyAt > heldSince + READY_HELD_MS,
        })
        if (stillCurrent()) paint(true)
      }, Math.max(0, deadline - now))
    }

    let lastPaintTrace = ''
    const paint = (resolving: boolean) => {
      const refined = refineStreams(media, acc)
      let s = refined.kept
      if (want) s = verifySeason(s, want)
      // `strict` means the user excluded the rest deliberately, so an empty list is the correct
      // answer rather than a reason to quietly play something they ruled out. A no-op in `prefer`
      // mode and whenever no trust order has been stated at all.
      s = applyPriorityFilter(s, get(sourcePriority), get(sourcePriorityMode))
      s = annotateCache(s, cacheAnswers, cacheMode === 'library' ? 'library' : 'native')
      if (!options.remoteOnly) retainRecoveryCandidates(media, episode, s)
      const paintTrace = `${acc.length}|${s.length}|${refined.rejected.length}|${resolving}`
      if (paintTrace !== lastPaintTrace) {
        lastPaintTrace = paintTrace
        traceResolve(trace, resolving ? 'picker update' : 'picker settled', {
          rawRows: acc.length,
          usableRows: s.length,
          rejectedRows: refined.rejected.length,
          cachedRows: s.filter((row) => describe(row).cached === 'instant').length,
          ...batchTraceDetails(s),
        })
      }
      if (resolving) scheduleReady(s)
      else { clearReadyTimer(); autoReady = true; resolveSettled = true; cacheSettled = true }
      pickerStore.set({
        media,
        episode,
        streams: s,
        rejected: refined.rejected,
        cachedCount: s.filter((x) => describe(x).cached === 'instant').length,
        resolving,
        autoReady,
        continuationPending,
        hidden: hideForContinuation,
        // Settled with no same-release row means the continuation is off the table; the reveal
        // below follows and the ordinary automatic choice takes over.
        continuationOpen: !!cont && hideForContinuation && !continuationAttempted && resolving,
        keepMini: options.keepMini,
        manualOnly: options.forceManual,
        forceAuto: options.forceAuto,
        companion: options.companion,
        download: options.download,
        autoplay,
        startSeconds: options.startSeconds,
      })
      // Binge continuity: the instant a same-release, ready-to-play source appears, continue on it
      // automatically (close the picker, no interaction). An uncached same-release is handled once
      // the list settles (below), so a late-arriving cached one still wins here. Gated on
      // seasonSettled so a same-group WRONG-season file can't sneak in before AniZip answers, and on
      // no debrid cache being in flight so we never stomp a source the user just picked themselves
      // (an uncached manual pick keeps the picker open while it caches).
      if (cont && continuationCanStart() && !continuationAttempted && seasonSettled && !get(debridCaching)) {
        const directTorrentContinuation = directP2pEnabled() && !cont.online
        const options = rankOpts(media)
        const hit = directTorrentContinuation
          ? pickDirectContinuationCandidate(s, cont, want, get(preferredQuality), options)
          : pickReadyContinuationCandidate(s, cont, want, get(preferredQuality), options)
        if (hit) tryContinuation(hit)
      }
      // Kick off the next batched cache lookup for whatever just folded in. Only while resolving:
      // its answer re-sorts the list, which is only safe while the rows are still moving anyway.
      if (resolving) askCache(s, () => refresh(true))
    }

    // Every addon, extension batch and online provider calls refresh as it lands, so a ~20-source
    // resolve fired ~20 full re-derive + re-render passes, several inside the same frame. Leading
    // edge keeps the first source painting instantly; the trailing flush means the last arrival is
    // never the one that gets dropped. The terminal refresh(false) always bypasses.
    const PAINT_MS = 150
    let lastPaint = 0
    let queuedPaint: ReturnType<typeof setTimeout> | undefined
    const refresh = (resolving: boolean) => {
      if (!stillCurrent()) return
      if (queuedPaint) { clearTimeout(queuedPaint); queuedPaint = undefined }
      if (!resolving) { lastPaint = Date.now(); paint(false); return }
      const waited = Date.now() - lastPaint
      if (waited >= PAINT_MS) { lastPaint = Date.now(); paint(true); return }
      queuedPaint = setTimeout(() => {
        queuedPaint = undefined
        lastPaint = Date.now()
        if (stillCurrent()) paint(true)
      }, PAINT_MS - waited)
    }
    // A superseded or closed picker must not keep timers alive behind it.
    signal.addEventListener('abort', () => {
      clearReadyTimer()
      clearContinuationPriorityTimer()
      if (queuedPaint) { clearTimeout(queuedPaint); queuedPaint = undefined }
    }, { once: true })

    // Resolve the season target, then unblock + re-run auto-continue. `.finally` so a title with
    // no AniZip season data still flips seasonSettled (nothing to wrong-season against).
    const seasonReady = seasonP.then((target) => {
      want = target
    }).catch((error) => {
      traceResolveError(trace, 'episode season mapping failed', error)
    }).finally(() => {
      seasonSettled = true
      traceResolve(trace, 'episode season mapping finish', {
        durationMs: Math.round(performance.now() - seasonStartedAt),
        season: want?.season,
        absoluteEpisode: want?.abs,
      })
      refresh(true)
    })

    // Continue Watching gives its fresh remembered source a short head start, without serializing
    // the work: every alternative below is already resolving in parallel. When the window expires,
    // reveal the populated picker and let its normal auto/manual selection own the request. A late
    // remembered result cannot then replace the fallback the user is already seeing or starting.
    if (continuationPriorityActive) {
      traceResolve(trace, 'remembered source priority start', { budgetMs: continuationPriorityMs })
      continuationPriorityTimer = setTimeout(() => {
        continuationPriorityTimer = undefined
        continuationPriorityActive = false
        continuationPending = false
        traceResolve(trace, 'remembered source priority expired', { budgetMs: continuationPriorityMs })
        revealPicker()
        if (stillCurrent()) {
          pickerStore.update((current) => current ? { ...current, continuationPending: false } : current)
        }
      }, continuationPriorityMs)
    }

    // Each SOURCE (every addon + the extensions as one wave) folds into the picker as
    // it lands — a genuine multi-source trickle + live re-sort, not a
    // late extension dump. `resolving` only flips false once ALL sources settle (so
    // the autoplay countdown targets the FINAL best pick).
    // The extension waves always run if configured; the addon wave is ONE barrier slot that first
    // awaits the Kitsu id it needs (skipping itself when there is none), so extension dispatch is
    // never serialized behind that lookup.
    // +1 slot for the aligned-imdb wave below, which has to be waited on even though it fires
    // late: for a title whose addons are all imdb-only, it is the wave that returns everything,
    // and settling without it would show "no sources found" a moment before they arrive.
    let pending = (addonBases.length ? 2 : 0) + (hasExt ? 2 : 0)
    traceResolve(trace, 'source fan-out start', {
      pendingWaves: pending,
      kitsuAddonRequests: addonBases.length,
      alignedIdWave: addonBases.length > 0,
      torrentExtensions: hasExt,
      onlineExtensions: hasExt,
    })
    // A cold Aniyomi runtime is not a slow provider. Java discovery, host spawn and loadExtensions
    // for every installed package (plus a runtime download on a fresh install) all precede the
    // first search, and the three serialized hops behind it each carry their own 20s cap. The fixed
    // 30s umbrella therefore expired on the FIRST play after installing a package and settled the
    // picker on "No streams found"; the second play, with the runtime and the memoized search warm,
    // then worked in seconds. Widen only the online wave, only while the runtime is cold; the
    // picker labels the wait, and torrent extensions keep the ordinary budget.
    // Decided without awaiting here: the waves below must start on this same tick, so the budget
    // helper resolves the figure itself once its work is already running.
    const onlineWaveBudgetMs: Promise<number> = hasExt
      ? jvmRuntimeColdStartPending().then((cold) => cold ? JVM_SOURCES_PLAY_DEADLINE_MS + 30_000 : 30_000)
      : Promise.resolve(30_000)
    await new Promise<void>((resolve) => {
      // Stop waiting the moment we're superseded/closed — the in-flight fetches keep going and
      // fold in harmlessly (refresh() no-ops once the picker is no longer ours), but we settle now.
      if (signal.aborted) return resolve()
      signal.addEventListener('abort', () => resolve(), { once: true })
      if (!pending) return resolve()
      const done = () => { if (--pending === 0) resolve() }
      if (addonBases.length) {
        void primaryIdsP.then(async (ids) => {
          if (!ids.length || signal.aborted) return
          await Promise.all(addonBases.map(async (base) => {
            const provider = addonTraceName(base)
            const addonStartedAt = performance.now()
            traceResolve(trace, 'add-on request start', { provider, namespace: 'primary-metadata' })
            // An addon that blows its budget is slow, not wrong: its rows still fold into an open
            // picker whenever they land, instead of being dropped on the floor as they used to be.
            try {
              const r = await fetchAddonStreams(base, ids, type, (late) => {
                if (!stillCurrent()) return
                traceResolve(trace, 'add-on late batch', {
                  provider,
                  durationMs: Math.round(performance.now() - addonStartedAt),
                  rawRows: late.total,
                  ...batchTraceDetails(late.streams),
                })
                acc = [...acc, ...late.streams]; totalRaw += late.total
                // A response that outlived the whole resolve must not put a settled picker back
                // into its loading state — the rows just appear.
                refresh(!resolveSettled)
              }, signal)
              traceResolve(trace, 'add-on request finish', {
                provider,
                durationMs: Math.round(performance.now() - addonStartedAt),
                rawRows: r.total,
                ...batchTraceDetails(r.streams),
              })
              acc = [...acc, ...r.streams]; totalRaw += r.total; refresh(true)
            } catch (error) {
              traceResolveError(trace, 'add-on request failed', error, {
                provider, durationMs: Math.round(performance.now() - addonStartedAt),
              })
            }
          }))
        }).finally(done)
      }
      // Second wave, on the id namespace the anime one cannot reach. A stream addon configured
      // for imdb ids returns nothing for `kitsu:` and was previously the entirety of what izumi
      // asked it. This fires only from a mapping that named both the season and the per-season
      // episode number, so the triple is aligned rather than guessed; refineStreams and
      // verifySeason remain the safety net for whatever it brings back.
      if (addonBases.length) {
        const fold = (r: { streams: Stream[]; total: number }) => {
          if (!stillCurrent() || !r.streams.length) return
          traceResolve(trace, 'aligned-id add-on batch', { rawRows: r.total, ...batchTraceDetails(r.streams) })
          acc = [...acc, ...r.streams]; totalRaw += r.total; refresh(!resolveSettled)
        }
        const alignedStartedAt = performance.now()
        traceResolve(trace, 'aligned IMDb/season mapping start')
        mediaExtensionIds(media, episode)
          .then(async (ids) => {
            const extra = buildStreamIds({
              type: streamKind(media), imdb: ids.imdbId, tmdb: ids.tmdbId,
              season: ids.season, imdbEpisode: ids.episodeNumber, episode,
            })
            traceResolve(trace, 'aligned IMDb/season mapping finish', {
              durationMs: Math.round(performance.now() - alignedStartedAt),
              requestIds: extra.length,
            })
            if (!extra.length || !stillCurrent()) return
            await Promise.all(addonBases.map(async (base) => {
              const provider = addonTraceName(base)
              const startedAt = performance.now()
              traceResolve(trace, 'add-on request start', { provider, namespace: 'aligned-imdb' })
              try {
                const result = await fetchAddonStreams(base, extra, type, fold, signal)
                traceResolve(trace, 'add-on request finish', {
                  provider,
                  namespace: 'aligned-imdb',
                  durationMs: Math.round(performance.now() - startedAt),
                  rawRows: result.total,
                  ...batchTraceDetails(result.streams),
                })
                fold(result)
              } catch (error) {
                traceResolveError(trace, 'add-on request failed', error, {
                  provider, namespace: 'aligned-imdb', durationMs: Math.round(performance.now() - startedAt),
                })
              }
            }))
          })
          .catch((error) => traceResolveError(trace, 'aligned IMDb/season mapping failed', error))
          .finally(done)
      }
      // Umbrella budget on both extension waves: the per-call caps BOUND each hop, but a provider
      // with many aliases (or several slow providers) still stacks them serially — recovery and
      // downloads already carry exactly this budget, and the picker (the most user-visible wait of
      // the three) was the only resolve without one. Late results still fold in via the callbacks;
      // the budget only stops the WAIT.
      const EXT_WAVE_BUDGET_MS = 30_000
      const budget = async (label: string, work: Promise<unknown>, budgetMsP: number | Promise<number> = EXT_WAVE_BUDGET_MS) => {
        const startedAt = performance.now()
        let timedOut = false
        let timeout: ReturnType<typeof setTimeout> | undefined
        const budgetMs = await budgetMsP
        traceResolve(trace, `${label} wave start`, { budgetMs })
        await Promise.race([
          work.catch((error) => traceResolveError(trace, `${label} wave failed`, error)),
          new Promise<void>((resolve) => {
            timeout = setTimeout(() => { timedOut = true; resolve() }, Math.max(0, budgetMs - (performance.now() - startedAt)))
          }),
        ])
        if (timeout) clearTimeout(timeout)
        traceResolve(trace, `${label} wave finish`, {
          durationMs: Math.round(performance.now() - startedAt), timedOut,
        })
      }
      if (hasExt) {
        budget('torrent extension', extToStreams(media, episode, kitsuP, (s) => {
          if (s.length) {
            traceResolve(trace, 'torrent extension batch', batchTraceDetails(s))
            acc = [...acc, ...s]; refresh(true)
          }
        }, undefined, signal))
          .finally(done)
      }
      if (hasExt) {
        // Fold each provider in as it settles, exactly like the torrent wave above — otherwise one
        // slow (or wedged, 20s-capped) provider hides every fast one's results until it gives up.
        budget('online extension', resolveOnlineStreams(media, episode, undefined, (s) => {
          if (s.length) {
            traceResolve(trace, 'online extension batch', batchTraceDetails(s))
            acc = [...acc, ...s]; refresh(true)
          }
        }, signal), onlineWaveBudgetMs)
          .finally(done)
      }
    })
    traceResolve(trace, 'source fan-out wait complete', {
      rawRows: totalRaw,
      accumulatedRows: acc.length,
      aborted: signal.aborted,
    })
    await seasonReady
    // If the picker was closed, settle its caller to idle now so the next click works. If a newer
    // play superseded this one, stay silent because that request now owns the caller's state.
    if (signal.aborted) return settleCancellation()
    // A ready-to-play same-release source may have been tried while results streamed in. Wait for
    // its real outcome: success closes the picker; failure finishes populating it for manual choice.
    if (continuationAttempt && await continuationAttempt) return
    // Last chance for an in-flight cache answer to reach the rows while they are still animating.
    const cacheGraceStartedAt = performance.now()
    await settleCacheChecks()
    if (cacheChecks.length) traceResolve(trace, 'cache-check grace complete', {
      durationMs: Math.round(performance.now() - cacheGraceStartedAt),
      checks: cacheChecks.length,
      answers: cacheAnswers.size,
    })
    if (signal.aborted) return settleCancellation()
    refresh(false)
    if (continuationError && stillCurrent()) {
      // A failed continuation must be visible, not swallowed behind the hidden picker.
      revealPicker()
      pickerStore.update((current) => current ? { ...current, playbackError: continuationError } : current)
    }

    // Binge continuity fallback: no ready-to-play same-release appeared, but a same-release
    // source EXISTS (uncached) — continue on it (debrid caches it, with the cancelable
    // overlay) rather than making the user re-pick the same release every episode. Only the
    // "no same release at all" case falls through to leave the picker open for a manual pick.
    // Gated on stillCurrent() so a slow extension wave can't hijack a source the user already
    // picked (which closed this picker) or a different episode they navigated to meanwhile, and on
    // no debrid cache in flight (an uncached manual pick keeps the picker open while it caches, so
    // stillCurrent() alone wouldn't catch it).
    if (cont && continuationCanStart() && !continuationAttempted && stillCurrent() && !get(debridCaching)) {
      let s = refineStreams(media, acc).kept
      if (want) s = verifySeason(s, want)
      const hit = directP2pEnabled() && !cont.online
        ? pickDirectContinuationCandidate(s, cont, want, get(preferredQuality), rankOpts(media))
        : pickRankedContinuationCandidate(s, cont, want, get(preferredQuality), rankOpts(media))
      if (hit) {
        tryContinuation(hit)
        if (continuationAttempt && await continuationAttempt) return
        if (continuationError && stillCurrent()) {
          revealPicker()
          pickerStore.update((current) => current ? { ...current, playbackError: continuationError } : current)
        }
      }
    }

    // Every continuation route is exhausted (none matched, or the attempt failed), so the user has
    // to choose after all — reveal the picker. Up to this point it stayed hidden so a successful
    // binge continuation never flashes a selector on its way to the next episode.
    clearContinuationPriorityTimer()
    continuationPriorityActive = false
    continuationPending = false
    if (stillCurrent()) {
      pickerStore.update((current) => current ? { ...current, continuationPending: false } : current)
    }
    if (hideForContinuation) revealPicker()

    // The user already acted on this picker (picked a source / navigated away) → it's no longer
    // current; settle this resolve neutrally instead of firing a spurious "no streams" error.
    if (!stillCurrent()) return onState({ status: 'idle' })

    // Nothing playable → honest error. A runtime that is still starting (or failed to) is the
    // reason, not "no sources": naming it stops the picker steering the user to Settings to add a
    // package they already installed.
    if (!get(pickerStore)?.streams.length) {
      const runtime = hasExt ? get(jvmRuntimeState) : 'idle'
      if (runtime === 'starting') return showPickerError(JVM_RUNTIME_STARTING_MESSAGE)
      if (runtime === 'failed') return showPickerError(JVM_RUNTIME_FAILED_MESSAGE)
      return showPickerError(emptyStreamsError(totalRaw, bases, get(pickerStore)?.rejected?.length))
    }
    traceResolve(trace, 'picker ready for source selection', {
      rawRows: totalRaw,
      ...batchTraceDetails(get(pickerStore)?.streams ?? []),
    })
    onState({ status: 'idle' })
  }
  catch (e) {
    if (signal.aborted) return settleCancellation()
    traceResolveError(trace, 'source discovery failed', e)
    finishResolveTrace(trace, 'source discovery error')
    showPickerError(e instanceof Error ? e.message : String(e))
  }
}

const CONTINUE_MEDIA_REFRESH_BUDGET_MS = 750
const DAY_MS = 24 * 60 * 60 * 1000
export const REMEMBERED_SOURCE_MAX_AGE_MS = 30 * DAY_MS
export const REMEMBERED_SOURCE_PRIORITY_MS = 1500

/** Commit the connecting-store update before the first native/network await. A microtask is enough
 * for Svelte's state propagation; the following async invoke/fetch yields the actual paint without
 * charging every play two animation frames (or 50 ms in a backgrounded window). */
async function commitConnectingLoader(): Promise<void> {
  await Promise.resolve()
}

function continueRememberedSource(mediaId: number, episode: number): RememberedSource | undefined {
  const preference = get(continueSourcePreference)
  if (preference === 'never') return undefined
  if (preference === 'always') return get(sourceOrigins)[mediaId]
  if (getPosition(mediaId, episode) <= 0) return undefined
  return get(episodeSourceOrigins)[progressKey(mediaId, episode)]
}

/** Convert persisted source memory into the same release identity used by progressive episode
 * resolution. Torrent origins need a release identity; an online origin is itself the identity. */
export function rememberedContinueHint(
  remembered: RememberedSource | undefined,
  now = Date.now(),
): ContinueHint | undefined {
  if (!remembered) return undefined
  if (!Number.isFinite(remembered.updatedAt)
    || now - remembered.updatedAt >= REMEMBERED_SOURCE_MAX_AGE_MS) return undefined
  const release = remembered.release ?? {}
  if (remembered.origin.kind === 'online-extension') {
    return { ...release, originId: remembered.origin.id, online: true, originRequired: true }
  }
  if (!release.infoHash && !release.bingeGroup && !release.group) return undefined
  return { ...release, originId: remembered.origin.id, originRequired: true }
}

async function refreshContinueMedia(media: Media): Promise<Media> {
  const anilistId = anilistIdOf(media)
  if (!anilistId) return media
  let timer: ReturnType<typeof setTimeout> | undefined
  const fallback = new Promise<Media>((resolve) => {
    timer = setTimeout(() => resolve(media), CONTINUE_MEDIA_REFRESH_BUDGET_MS)
  })
  try {
    return await Promise.race([fetchMediaById(anilistId).catch(() => media), fallback])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Resume from Continue Watching / the detail Continue button. Start from the stored home-card
 *  snapshot immediately while refreshing richer metadata in the background. A miss or playback
 *  error falls through to the unrestricted picker without retrying the failed release. */
export async function resumeEpisode(media: Media, episode: number, onState: (s: PlayState) => void) {
  onState({ status: 'resolving' })
  // Nothing is on screen yet: the picker is not open and no source has been chosen, but the media
  // refetch and the remembered-source lookup below are both network round trips. This window used
  // to be covered by a line of text on the detail page; without it the app simply looked frozen.
  connecting.set({
    title: title(media),
    art: banner(media) || cover(media),
    media,
    episode,
    cancel: () => { connecting.set(null); cancelResolve() },
  })
  // A home card can carry a deliberately trimmed Media snapshot, but AniList id + title are enough
  // to start the mapping/source fan-out. Refresh the richer object for future renders without
  // charging this click up to 750 ms before any source request can begin.
  void refreshContinueMedia(media)
  const current = media
  // Use the normal progressive fan-out immediately and carry the remembered release as its hidden
  // continuation target. The old path queried that provider serially, then repeated the complete
  // query after a miss; a slow provider therefore produced an unbounded blank wait before P2P even
  // started. Progressive resolution starts every source once and auto-continues the remembered
  // release if it arrives safely.
  const continuation = rememberedContinueHint(continueRememberedSource(current.id, episode))
  return await playEpisode(current, episode, onState, {
    continuation,
    continuationPriorityMs: continuation ? REMEMBERED_SOURCE_PRIORITY_MS : undefined,
  })
}

// Advance to an episode (auto next-episode + the in-player Prev/Next buttons). Continues
// the SAME release seamlessly when a cached one exists; otherwise opens the picker for the
// episode (auto-continuing an extension/uncached same-release, else leaving it for a pick).
let advanceGeneration = 0
async function resolveAndPlayBest(
  media: Media,
  episode: number | undefined,
  onState: (s: PlayState) => void,
  autoplay = true,
) {
  // A search box release replays its own torrent: the next episode is the next file in the pack.
  if (media.release) return playStream(media, episode, media.release.stream, onState, { autoplay, keepMini: true })
  const generation = ++advanceGeneration
  onState({ status: 'resolving' })
  // Cover the previous file immediately. Resolving the remembered release can take several
  // network round trips; leaving mpv's keep-open frame visible during that work made the old
  // episode/anime look like it was still the thing being loaded.
  connecting.set({
    title: title(media),
    detail: episode != null ? `Episode ${episode}` : undefined,
    art: banner(media) || cover(media),
    media,
    episode,
    cancel: () => {
      if (generation === advanceGeneration) advanceGeneration++
      connecting.set(null)
      cancelResolve()
    },
  })
  // Instant path: use the stream prefetched near the end of the previous episode.
  if (episode != null) {
    const pre = takePrefetched(media.id, episode)
    if (pre) return await playStream(media, episode, pre, onState, { autoplay, automatic: true, keepMini: true })
  }
  // Seamless continuity: if the addons already have a CACHED source from the same release
  // we were watching, play it straight away — no picker between back-to-back episodes.
  // Direct P2P resolves progressively below because its continuation requires explicit size and
  // health gates before an uncached torrent can be committed.
  if (!directP2pEnabled()) {
    try {
      const { streams, want } = await resolveStreams(media, episode)
      if (generation !== advanceGeneration) return onState({ status: 'idle' })
      const same = pickSameRelease(media, streams, want)
      if (same) return await playStream(media, episode, same, onState, { autoplay, automatic: true, keepMini: true })
    }
    catch { /* no addons / nothing yet — the full picker below still queries extensions */ }
  }
  if (generation !== advanceGeneration) return onState({ status: 'idle' })
  // No cached same-release: open the full source picker (addons + extensions) for this
  // episode, carrying the continuity hint so a same-release source auto-continues when it
  // lands (extension/fansub content), and otherwise the user picks. This replaces the old
  // dead-end "no cached source" toast — the next episode always goes somewhere.
  //
  // An explicit Prev/Next request should retain the active release even when automatic binge
  // settings are disabled. Direct torrents pass through pickDirectContinuationCandidate inside
  // playEpisode, so exact season packs are reused and changed hashes remain size/health bounded.
  const hint = directP2pEnabled() ? activeReleaseHint(media) : continueHint(media)
  return await playEpisode(media, episode, onState, {
    continuation: hint,
    autoplay,
    keepMini: true,
  })
}

/** An episode chosen on the Android watch page (its Previous/Next buttons or an episode row) while
 *  this title is already playing. It is an in-place advance like the player's own Next: the same
 *  release is continued when it exists, the connecting rail covers the outgoing file at once and a
 *  paused player stays paused. Before playback has started it is an ordinary play. */
export function playEpisodeFromWatchPage(media: Media, episode: number, onState: (s: PlayState) => void = noticeState) {
  const current = get(nowPlayingMedia)
  if (get(androidMpvActive) && current?.media.id === media.id && currentMedia?.id === media.id) {
    return resolveAndPlayBest(media, episode, onState, !get(mpvState).paused)
  }
  return playEpisode(media, episode, onState)
}

/** Resolve a selected row for a paired TV without touching the phone/desktop player's media,
 * history, track menus, or playback owner. This uses the same torrent/debrid primitives as local
 * playback and hands the final source to the existing companion cast preparation path. */
async function playPendingCompanionStream(
  media: Media,
  episode: number | undefined,
  original: Stream,
  report: (s: PlayState) => void,
  options: PlayStreamOptions,
): Promise<void> {
  const finishActivity = beginCompanionActivity()
  let stream = original
  const resolverHash = torrentioResolverInfoHash(stream.url, stream.__addonName ?? stream.name)
  if (resolverHash) stream = { ...stream, url: undefined, infoHash: resolverHash }
  let directTorrentSubtitles: DirectTorrentSubtitle[] = []
  report({ status: 'resolving' })
  try {
    if (!stream.url && stream.infoHash) {
      const provider = get(debridProvider)
      const key = get(debridKey)
      const torrent = stream.__magnet ?? stream.infoHash
      const want = await episodeWant(media, episode, stream)
      const direct = options.forceDirect || get(torrentPlaybackMode) === 'direct' || !key
      if (direct) {
        const startupId = nextDirectTorrentStartupId()
        if (stream.__torrentUrl) await prefetchSourceMetadata(stream, 'selected', true)
        const playback = await invoke<DirectTorrentPlayback>('torrent_playback_url', {
          magnet: stream.__magnet ?? `magnet:?xt=urn:btih:${torrent}`,
          preferredFileIndex: stream.fileIdx,
          preferredFilename: stream.behaviorHints?.filename,
          seriesTitle: title(media),
          episode: want?.episode,
          absoluteEpisode: want?.abs,
          season: want?.season,
          startupTimeoutMs: options.directStartupTimeoutMs,
          startupId,
          ...torrentEngineNetworkOptions(),
        })
        directTorrentSubtitles = playback.subtitles
        activateDirectTorrentPlayback(playback.playbackId)
        stream = {
          ...stream,
          url: playback.url,
          behaviorHints: { ...stream.behaviorHints, filename: playback.filename, videoSize: playback.size },
        }
      } else {
        const controller = new AbortController()
        stream = {
          ...stream,
          url: await resolveHash(provider, key, torrent, {
            signal: controller.signal,
            timeoutMs: 30 * 60 * 1000,
            priority: true,
            want,
          }),
        }
      }
    }
    if (!stream.url) throw new Error('That source has no playable link.')
    const startSeconds = options.startSeconds ?? (episode != null ? getPosition(media.id, episode) : 0)
    const handled = await startPendingCompanionCast({
      media,
      episode,
      stream,
      startSeconds,
      subtitles: [
        ...(stream.__subtitles ?? []),
        ...directTorrentSubtitles.map((subtitle) => ({
          url: subtitle.url,
          lang: subtitle.lang,
          title: subtitle.title,
        })),
      ],
    })
    if (!handled) throw new Error('The TV source request expired. Refresh sources on the TV and try again.')
    report({ status: 'playing' })
  } catch (error) {
    report({ status: 'error', message: error instanceof Error ? error.message : String(error) })
  } finally {
    finishActivity()
  }
}

// Play a specific chosen stream: embed mpv into the main window + wire progress /
// resume / auto next-episode. Closes the picker.
export async function playStream(
  media: Media,
  episode: number | undefined,
  stream: Stream,
  report: (s: PlayState) => void,
  options: PlayStreamOptions = {},
) {
  if (options.companion && hasPendingCompanionPlayback(media, episode)) {
    return playPendingCompanionStream(media, episode, stream, report, options)
  }
  const external = stream.externalUrl ?? (stream.ytId
    ? `https://www.youtube.com/watch?v=${encodeURIComponent(stream.ytId)}`
    : undefined)
  if (external) {
    try {
      await openUrl(external)
      report({ status: 'idle' })
    } catch (error) {
      report({ status: 'error', message: error instanceof Error ? error.message : String(error) })
    }
    return
  }
  const trace = currentResolveTrace(media.id, episode) ?? beginResolveTrace({
    mediaId: media.id,
    episode,
    title: title(media),
    entry: options.recoveryOwner ? 'watchdog source replacement' : 'source selection',
  })
  traceResolve(trace, 'source selected', streamTraceDetails(stream, rankOpts(media)))
  const playbackOwner = beginPlaybackOwner(options.recoveryOwner)
  if (!playbackOwner) {
    finishResolveTrace(trace, 'stale source selection')
    return
  }
  // Manual picks are not necessarily the row the autoplay ranker prefetched. Start/promote the
  // chosen hash immediately, before platform checks and episode mapping; native single-flight
  // cancels a stale candidate and the playback invoke below joins this exact lookup.
  if (!stream.url && stream.infoHash && directP2pEnabled()) {
    void prefetchSourceMetadata(stream, 'selected')
  }
  const stillOwnsPlayback = () => ownsPlayback(playbackOwner)
  // Before ANY history/tracker write below: an adult title flips incognito on (setting-gated), so
  // the whole play — recordPlay, positions, markWatched — lands in the session overlay.
  maybeAutoEnterIncognito(media)
  const observation = stream.__origin || stream.__candidate
    ? beginSourceObservation(stream, observationTransport(stream, options), options.automatic ?? !!options.recoveryOwner)
    : null
  markSourceObservation(observation, 'resolving')
  const directStartupId = nextDirectTorrentStartupId()
  let directPlaybackId: number | null = null
  const cancelPlaybackStart = () => {
    if (!cancelPlaybackOwner(playbackOwner)) return
    void cancelDirectTorrentStartup(directStartupId)
    activeDebridResolve?.abort()
    activeDebridResolve = null
    debridCaching.set(null)
    connecting.set(null)
    cancelSourceObservation(observation)
    cancelResolve()
    // The owner is deliberately invalid now, so onState would suppress this as stale. Notify the
    // caller directly to re-enable a source picker that was waiting on this exact request.
    report({ status: 'idle' })
  }
  // A newer play supersedes whatever debrid resolve a previous playStream still has in flight.
  // Without this, an abandoned uncached pick kept polling the provider every <=3s for up to 30
  // minutes (its timeout below) — each probe now occupies a pooled-HTTP slot, so zombie resolves
  // were competing with the episode the user actually asked for.
  activeDebridResolve?.abort()
  activeDebridResolve = null
  const autoplay = options.autoplay ?? true
  const recoveryOriginal = stream
  playbackRecovery.update((current) => {
    const same = current?.media.id === media.id && current.episode === episode
    const streams = same ? current.streams : []
    return {
      media,
      episode,
      streams: streams.some((candidate) => recoveryStreamKey(candidate) === recoveryStreamKey(recoveryOriginal))
        ? streams
        : [...streams, recoveryOriginal],
      current: recoveryOriginal,
      attempted: same && current.recovering ? current.attempted : [],
      recovering: same ? current.recovering : false,
    }
  })
  let frameTracePending = false
  // Every exit from this function goes through the state callback, so wrapping it once clears the
  // connecting screen on all of them — including the early returns.
  const onState = (s: PlayState) => {
    if (!stillOwnsPlayback()) return
    if (s.status !== 'resolving') connecting.set(null)
    traceResolve(trace, `playback state: ${s.status}`, s.message ? { message: s.message } : {})
    if (s.status === 'playing') markSourceObservation(observation, 'player-ready')
    else if (s.status === 'error') failSourceObservation(observation, s.message)
    else if (s.status === 'idle') cancelSourceObservation(observation)
    report(s)
    // For local P2P, player_embed only means mpv accepted the loopback URL. Keep the trace alive
    // until an actual duration/progress event so the headline timing is click-to-first-frame,
    // rather than hiding peer/download/probe delay behind an optimistic "playing" result.
    const awaitsMeasuredFirstFrame = frameTracePending && !get(enableExternalPlayer)
    if (s.status === 'playing' && !awaitsMeasuredFirstFrame) {
      finishResolveTrace(trace, 'playing', streamTraceDetails(stream))
    }
    else if (s.status === 'error') finishResolveTrace(trace, 'playback error')
    else if (s.status === 'idle') finishResolveTrace(trace, 'playback canceled')
  }
  connecting.set({
    title: title(media),
    detail: stream.behaviorHints?.filename || stream.title?.split('\n')[0] || '',
    // Carried on the payload rather than read from nowPlayingMedia, which this function sets a few
    // lines later — the overlay would otherwise paint the previous episode's art for a frame.
    art: banner(media) || cover(media),
    media,
    episode,
    cancel: cancelPlaybackStart,
  })
  await commitConnectingLoader()
  if (!stillOwnsPlayback()) return
  const abandonIfStale = async () => {
    if (stillOwnsPlayback()) return false
    cancelSourceObservation(observation)
    if (directPlaybackId != null) {
      await discardDirectTorrentPlayback(directPlaybackId)
      directPlaybackId = null
    }
    return true
  }
  let directTorrentSubtitles: DirectTorrentSubtitle[] = []
  // Set only on the debrid path, so sidecar subtitles can be resolved after playback starts.
  let debridSidecarSource: { provider: string; key: string; torrent: string; want?: EpisodeWant } | null = null
  // Torrentio's debrid `url` contains an account token and can resolve to RD's tiny copyright
  // placeholder while still looking like a valid video to mpv. Recover the public infohash and
  // deliberately discard that private URL: Izumi's resolver has provider-error + filesize guards,
  // and Watch Together may now share the hash without leaking the token embedded in the path.
  const resolverHash = torrentioResolverInfoHash(stream.url, stream.__addonName ?? stream.name)
  if (resolverHash) {
    traceResolve(trace, 'credential-bearing resolver URL converted to local hash resolution')
    stream = { ...stream, url: undefined, infoHash: resolverHash }
  }
  // Remember what's playing so the player's "Change source" can re-open the picker for it.
  nowPlayingMedia.set({ media, episode })
  applySeriesSubtitleStyle(media.id)
  // A source catalog plays in its account's languages. Kept ones are refreshed in the background;
  // with none kept yet, the first play waits briefly so it does not start in the defaults.
  const languageCatalog = catalogOfMedia(media)
  if (languageCatalog.startsWith('source:')) {
    const packageId = languageCatalog.slice('source:'.length)
    const refresh = refreshSourceLanguages(packageId)
    if (!get(sourceAccountLanguages)[packageId]) await Promise.race([refresh, new Promise((resolve) => setTimeout(resolve, 1_500))])
  }
  // Provisional room source, so a guest joining mid-resolve still sees what is starting. It is
  // re-captured from the FINAL stream below, once any debrid resolution has happened.
  nowPlayingPartySource.set(await shareableSourceForDevice(stream))
  lastSubFilename = stream.behaviorHints?.filename
  onlineSubCandidates.set({ status: 'idle', items: [] })
  subtitleNotice.set('')
  torrentSubtitleState.set({ playbackId: null, status: 'idle', loaded: 0, total: 0, revision: 0 })
  // Fetch external subtitles from any subtitle-capable addon (OpenSubtitles etc) CONCURRENTLY with the
  // slow source resolve below, so they're ready by embed time without adding latency. Skipped for the
  // generic external players and Android lite (they own subtitle handling). Best-effort — [] on any failure.
  // Also skipped in offline mode — the external-subtitle addons are network-only, and offline
  // playback is always a local file (any embedded/downloaded subs travel with it).
  const platformStartedAt = performance.now()
  const android = get(isAndroid)
  // Probe for the full Android flavor without constructing libmpv. Core initialization belongs to
  // mpvLoad, where it cannot block source resolution before the P2P startup watchdog exists. A core
  // whose last preparation failed routes to the external player, as it always has.
  const androidEmbedded = android ? (await hasEmbeddedPlayer()) && !embeddedCoreFailed() : false
  traceResolve(trace, 'playback platform ready', {
    durationMs: Math.round(performance.now() - platformStartedAt),
    android, androidEmbedded, externalPlayer: get(enableExternalPlayer),
  })
  if (!stillOwnsPlayback()) return
  // Note: the picker closes itself on the 'playing' state (so an embed error stays
  // visible in it); auto-next calls this with no picker open.
  // Torrent results carry only an infoHash/magnet. Turn that into a player-openable URL
  // through either the local P2P engine or the user's debrid service.
  if (!stream?.url && stream?.infoHash) {
    const provider = get(debridProvider)
    const key = get(debridKey)
    const torrent = stream.__magnet ?? stream.infoHash
    const wantStartedAt = performance.now()
    const want = await episodeWant(media, episode, stream)
    traceResolve(trace, 'torrent episode mapping ready', {
      durationMs: Math.round(performance.now() - wantStartedAt),
      season: want?.season, episode: want?.episode, absoluteEpisode: want?.abs,
    })
    if (!stillOwnsPlayback()) return
    const direct = options.forceDirect || get(torrentPlaybackMode) === 'direct' || !key
    if (direct) {
      onState({ status: 'resolving' })
      const directStartedAt = performance.now()
      traceResolve(trace, 'direct P2P engine start', {
        forced: !!options.forceDirect,
        hasDebridKey: !!key,
        startupTimeoutMs: options.directStartupTimeoutMs ?? 60_000,
      })
      try {
        // A .torrent response already contains the file tree and piece hashes. Cache it before
        // starting the magnet to skip the variable DHT metadata phase.
        if (stream.__torrentUrl) {
          const metadataStartedAt = performance.now()
          const cached = await prefetchSourceMetadata(stream, 'selected', true)
          traceResolve(trace, 'extension torrent metadata fetch finish', {
            durationMs: Math.round(performance.now() - metadataStartedAt), cached,
          })
          if (!stillOwnsPlayback()) return
        }
        const playback = await invoke<DirectTorrentPlayback>('torrent_playback_url', {
          magnet: stream.__magnet ?? `magnet:?xt=urn:btih:${torrent}`,
          preferredFileIndex: stream.fileIdx,
          preferredFilename: stream.behaviorHints?.filename,
          seriesTitle: title(media),
          episode: want?.episode,
          absoluteEpisode: want?.abs,
          season: want?.season,
          startupTimeoutMs: options.directStartupTimeoutMs,
          startupId: directStartupId,
          ...torrentEngineNetworkOptions(),
        })
        if (!stillOwnsPlayback()) {
          await discardDirectTorrentPlayback(playback.playbackId)
          return
        }
        directPlaybackId = playback.playbackId
        directTorrentSubtitles = playback.subtitles
        activateDirectTorrentPlayback(playback.playbackId)
        stream = {
          ...stream,
          url: playback.url,
          behaviorHints: { ...stream.behaviorHints, filename: playback.filename, videoSize: playback.size },
        }
        traceResolve(trace, 'direct P2P engine ready', {
          durationMs: Math.round(performance.now() - directStartedAt),
          fileSizeMiB: Math.round(playback.size / 1024 / 1024),
          selectedFilename: playback.filename,
          torrentSizeMiB: Math.round(playback.torrentSize / 1024 / 1024),
          pieceCount: playback.pieceCount,
          subtitleFiles: playback.subtitles.length,
          engineReadyMs: playback.engineReadyMs,
          metadataMs: playback.metadataMs,
          activeLockWaitMs: playback.activeLockWaitMs,
          initializationMs: playback.initializationMs,
          nativeTotalMs: playback.totalMs,
          reusedTorrent: playback.reusedTorrent,
          metadataPeers: playback.metadataPeers,
          metadataCached: playback.metadataCached,
          metadataCache: playback.metadataCache,
          trackerCount: playback.trackerCount,
          incomingPeerPort: playback.incomingPeerPort,
        })
      } catch (e) {
        if (!stillOwnsPlayback()) return
        traceResolveError(trace, 'direct P2P engine failed', e, {
          durationMs: Math.round(performance.now() - directStartedAt),
        })
        return onState({ status: 'error', message: e instanceof Error ? e.message : String(e) })
      }
    }
    if (!stream.url) {
      const pname = providerName(provider)
      onState({ status: 'resolving' })
      const debridStartedAt = performance.now()
      traceResolve(trace, 'debrid resolution start', { provider: pname })
      // A CACHED (⚡/[RD+]) source resolves in ~1s (debrid already has it), so it plays off the
      // picker's lightweight spinner with no full-screen "downloading to debrid" screen. That
      // screen is only for a genuine multi-minute cache: shown upfront for a known-uncached pick,
      // and escalated to if a supposedly-cached hash turns out stale and actually starts
      // downloading. The AbortController lets Cancel stop the poll (the torrent keeps caching at
      // the service, so a later retry is instant).
      const controller = new AbortController()
      activeDebridResolve = controller
      let overlayShown = false
      const showCaching = () => {
        if (overlayShown || !stillOwnsPlayback()) return
        overlayShown = true
        debridCaching.set({
          provider: pname, title: title(media), episode, cover: cover(media), media, info: { stage: 'queued' },
          // Optimistic cancel: close the screen IMMEDIATELY on the first click, then abort the poll in
          // the background. The eventual AbortError just settles playStream to 'idle' (re-enabling the
          // picker); a late onStatus can't resurrect the screen because the store is already null.
          cancel: cancelPlaybackStart,
        })
      }
      // The caching screen appears only when we are genuinely WAITING ON DEBRID, not merely
      // resolving. Both of its old triggers were proxies for that and both were wrong: a
      // known-uncached row showed it upfront even though most of the resolve is our own lookups,
      // and a wall-clock grace fired on any slow resolve regardless of cause. The source-resolve
      // screen covers that whole period already, and it carries the same Cancel.
      //
      // The honest signal is the provider itself saying "not ready": `poll` only calls onStatus
      // for a queued/downloading probe, and never runs at all for a cached hash. Two of them, so a
      // torrent that finishes on the second probe never flashes a downloading screen on its way to
      // playing.
      // See caching-screen.ts for why this is not simply "it has been a while".
      let notReady = 0
      // Time since the PROVIDER first said not-ready, not since this function began. The clock used
      // to start here, which meant it was counting the AniZip lookup, the debrid account scan, the
      // add and the file selection — all our own work, none of it a download. Six seconds of that
      // elapsed routinely, so the very first probe arrived with the threshold already passed.
      let firstNotReadyAt = 0
      // NOTE: there is deliberately no "show it immediately when the picker is hidden" branch here
      // any more. That existed when the connecting screen lived inside the picker and so did not
      // exist without it — but Continue Watching and binge continuation both run with the picker
      // hidden or closed, so the branch fired unconditionally for them and took over before a
      // single probe had been made. The connecting screen is app-wide now and holds every path.
      try {
        const url = await resolveHash(provider, key, torrent, {
          signal: controller.signal,
          timeoutMs: 30 * 60 * 1000,
          priority: true,
          onStatus: (i) => {
            if (!stillOwnsPlayback()) return
            traceResolve(trace, 'debrid status', {
              provider: pname,
              stage: i.stage,
              progress: i.progress,
              probes: notReady + 1,
            })
            if (!firstNotReadyAt) firstNotReadyAt = Date.now()
            if (!overlayShown && shouldShowCachingScreen({
              probes: ++notReady,
              waitedMs: Date.now() - firstNotReadyAt,
              progress: i.progress,
            })) showCaching()
            if (overlayShown) debridCaching.update((c) => (c ? { ...c, info: i } : c))
          },
          want,
        })
        if (!stillOwnsPlayback()) return
        stream = { ...stream, url }
        debridSidecarSource = { provider, key, torrent, want }
        debridCaching.set(null)
        if (activeDebridResolve === controller) activeDebridResolve = null
        traceResolve(trace, 'debrid resolution finish', {
          provider: pname,
          durationMs: Math.round(performance.now() - debridStartedAt),
          notReadyProbes: notReady,
          cachingOverlayShown: overlayShown,
        })
      }
      catch (e) {
        if (stillOwnsPlayback()) debridCaching.set(null)
        if (activeDebridResolve === controller) activeDebridResolve = null
        if (!stillOwnsPlayback()) return
        traceResolveError(trace, 'debrid resolution failed', e, {
          provider: pname,
          durationMs: Math.round(performance.now() - debridStartedAt),
          notReadyProbes: notReady,
        })
        // User-initiated cancel: quietly return to the picker, no error toast.
        if (e instanceof Error && e.name === 'AbortError') return onState({ status: 'idle' })
        return onState({ status: 'error', message: e instanceof Error ? e.message : String(e), debridBlocked: isDebridBlocked(e) })
      }
    }
  }
  if (!stillOwnsPlayback()) return
  if (!stream?.url) return onState({ status: 'error', message: 'That source has no playable link.' })
  markSourceObservation(observation, 'resolved')
  // Wait until the final byte-addressable URL is known. Direct P2P is the exception: probing its
  // loopback stream for an exact subtitle hash would compete with mpv's startup reads, so search by
  // episode/filename instead and attach the results after player_embed.
  const subtitlesStartedAt = performance.now()
  const skipExternalSubtitles = (get(isAndroid) ? !androidEmbedded : get(enableExternalPlayer)) || get(offlineMode) || !!media.release
  if (skipExternalSubtitles) traceResolve(trace, 'external subtitle search skipped')
  else traceResolve(trace, 'external subtitle search start', { addOnCount: get(enabledAddonUrls).length })
  const subsP: Promise<SubtitleCandidate[]> = (skipExternalSubtitles
    ? Promise.resolve([])
    : fetchExternalSubtitles(
        get(enabledAddonUrls),
        media,
        episode,
        stream.behaviorHints?.filename,
        directPlaybackId == null
          ? {
              url: stream.url,
              size: stream.behaviorHints?.videoSize,
              hash: typeof stream.behaviorHints?.videoHash === 'string' ? stream.behaviorHints.videoHash : undefined,
              headers: stream.__headers,
            }
          : undefined,
      )).then((rows) => {
        traceResolve(trace, 'external subtitle search finish', {
          durationMs: Math.round(performance.now() - subtitlesStartedAt),
          candidates: rows.length,
          directUrls: rows.filter((row) => !!row.url).length,
          needsFetch: rows.filter((row) => !!row.download?.needsFetch).length,
        })
        return rows
      }).catch((error) => {
        traceResolveError(trace, 'external subtitle search failed', error, {
          durationMs: Math.round(performance.now() - subtitlesStartedAt),
        })
        return []
      })
  // Re-capture the room source from the FINAL stream. For a debrid play this is the resolved,
  // account-bound CDN link, and it is shared as-is: guests play the host's exact URL rather than
  // needing a debrid account each. The host is warned about what that means for their account
  // before the room opens (DebridRoomNotice). Direct-P2P resolves to a loopback address, which
  // shareableSource skips in favour of the infohash, so those rooms are unaffected.
  nowPlayingPartySource.set(await shareableSourceForDevice(stream))
  // A newly resolved direct torrent replaces the old one in the native engine. Any other source
  // ends the previous torrent's watch phase before the new player load begins.
  if (directPlaybackId == null && currentDirectTorrentPlaybackId() != null) {
    const stopTorrentStartedAt = performance.now()
    traceResolve(trace, 'stop previous direct torrent start')
    await stopDirectTorrentPlayback()
    traceResolve(trace, 'stop previous direct torrent finish', {
      durationMs: Math.round(performance.now() - stopTorrentStartedAt),
    })
    if (!stillOwnsPlayback()) return
  }
  const rememberSuccess = () => {
    // A release is not a catalog episode, so there is no episode source to remember for it.
    if (media.release) return
    rememberSourceOrigin(media.id, stream.__origin, {
      infoHash: stream.infoHash,
      bingeGroup: stream.behaviorHints?.bingeGroup,
      group: describe(stream).group,
    }, episode)
  }
  try {
    currentMedia = media
    playerLoadId.update((id) => id + 1)
    // Resume from the last saved position for this exact episode, if any.
    const startSeconds = options.startSeconds ?? (episode != null ? getPosition(media.id, episode) : 0)
    const label = episode != null && (!media.release || media.release.pack) ? `${title(media)} — Episode ${episode}` : title(media)
    // Schedule-aware so the Next button + "Ep X / N" work on airing-schedule-only titles
    // (episodes/nextAiringEpisode both null on AniList). null when genuinely unknown, so the
    // Next gate (`airedTotal != null && episode < airedTotal`) stays hidden rather than wrong.
    // shortcut: a pack's size is unknown before playback, so a pack release always offers Next and
    // a missing episode fails closed in the native file matcher; list the pack's files to upgrade.
    const airedTotal = media.release?.pack && episode != null ? episode + 1 : airedTotalOf(media) || null
    const total = media.release ? null : totalEpisodes(media) || airedTotal
    nowPlaying.set({
      title: label, animeTitle: title(media), id: media.id, malId: media.idMal ?? null,
      episode: episode ?? null, total, airedTotal,
    })
    nowPlayingUrl.set(stream.url) // for the dev-only Copy URL tool in the track menu
    // Local watch history: record the open now (covers embedded + external playback), so Continue
    // Watching lists this show even with no AniList/MyAnimeList linked. Also remember this source's
    // release identity so Continue Watching can resume the SAME release later. Progress bumps on watch.
    recordPlay(media, episode, { group: describe(stream).group, bingeGroup: stream.behaviorHints?.bingeGroup })
    if (media.release && episode != null) rememberRelease({ mediaId: media.id, episode, season: media.release.season, title: title(media), stream: recoveryOriginal })

    // Remember this stream's release identity so the next episode can continue from the SAME
    // release without re-picking — by pack infoHash / Stremio bingeGroup, or the parsed release
    // group (fansub author) for extension content that has neither. Set in the COMMON section on
    // purpose: the Android and external-player paths return before the desktop embed, and skipping
    // them left `bingeSource` pointing at whatever release a previous playStream set — so on those
    // paths "Next" continued the pre-change release after a manual source change.
    // `online` distinguishes same-origin web streams from torrents; direct torrent continuation
    // additionally passes through the size/health gate in pickDirectContinuationCandidate.
    const releaseIdentity = { bingeGroup: stream.behaviorHints?.bingeGroup, infoHash: stream.infoHash, group: describe(stream).group, originId: stream.__origin?.id, online: !!stream.__stream, audio: stream.__audio }
    bingeSource.set({ mediaId: media.id, ...releaseIdentity })
    // A prefetched next episode continues the release that was playing when the prefetch ran.
    // Starting a DIFFERENT release now (manual source change) makes that stored stream — and its
    // lit "next is ready" dot — a trap: Next/auto-advance would silently drag the binge back onto
    // the release from BEFORE the change. Drop it the moment the release identity changes.
    if (prefetched && prefetched.mediaId === media.id && !matchesRelease(prefetched.stream, releaseIdentity)) {
      prefetched = null
      nextEpisodeReady.set(null)
    }

    const companionHandled = await startPendingCompanionCast({
      media,
      episode,
      stream,
      startSeconds,
      subtitles: [
        ...(stream.__subtitles ?? []),
        ...directTorrentSubtitles.map((subtitle) => ({
          url: subtitle.url,
          lang: subtitle.lang,
          title: subtitle.title,
        })),
      ],
    })
    if (companionHandled) {
      if (await abandonIfStale()) return
      recordPlaybackIdentity({ media, episode, stream: recoveryOriginal })
      rememberSuccess()
      onState({ status: 'playing' })
      return
    }

    // Encrypted DASH (Widevine etc.) cannot go through plain mpv — it would paint CENC as rainbow
    // scramble. Windows/macOS play it in the webview CDM; Linux (no EME in WebKitGTK) plays it in
    // izumi's own player through NativeDrmSurface. This also wins over Android mpv and the
    // external-player setting: those backends cannot decrypt.
    if (stream.__drm) {
      if (await abandonIfStale()) return
      nowPlayingStream.set({
        url: stream.url,
        headers: stream.__headers ?? {},
        infoHash: stream.infoHash ?? null,
        filename: stream.behaviorHints?.filename,
        drm: stream.__drm,
        startSeconds,
        audioLang: stream.__audioLang,
        audioTracks: (stream.__audioTracks ?? [])
          .filter((track) => track.switchUrl)
          .map((track) => ({
            lang: track.lang,
            title: track.title,
            switchUrl: track.switchUrl,
          })),
        subtitles: (stream.__subtitles ?? []).map((s) => ({
          url: s.url,
          lang: s.lang,
          title: s.title,
          isDefault: s.isDefault,
          kind: s.kind,
          switchUrl: s.switchUrl,
        })),
        previewUrl: stream.__previewUrl,
        skip: stream.__skip,
        rating: stream.__rating,
        comments: stream.__comments,
        source: streamSource(stream),
      })
      spriteKey.set(stream.infoHash ?? `${media.id}-${episode ?? 0}`)
      recordPlaybackIdentity({ media, episode, stream: recoveryOriginal })
      rememberSuccess()
      playing.set(true)
      onState({ status: 'playing' })
      // The native path reuses the player: stop the old file now, the protected one loads once
      // its licence is in. The webview path needs the native player gone.
      if (usesNativeDrm(stream.__drm)) void invoke('player_command', { name: 'stop', args: [] }).catch(() => {})
      else void invoke('close_player').catch(() => {})
      if (episode != null) attach(media, episode, onState, observation, recoveryOriginal)
      return
    }

    // Android full: play through embedded mpv. Android lite falls back to an external player. This
    // returns before the desktop embed below, so nothing libmpv-related runs and `playing` stays
    // false (browse UI stays up, no overlay). The episode is marked watched when the user returns.
    if (get(isAndroid)) {
      // "Full" flavor: embedded libmpv player (renders in-app). The plugin only exists when the
      // app was built with the `android-mpv` feature; on the "lite" build hasEmbeddedPlayer() is
      // false and we fall through to the external-player intent below.
      if (androidEmbedded) {
        // Same short gate as the desktop embed (it was 4s here — pure added latency on every
        // Android episode transition whenever a subtitle addon was slow); late results attach to
        // the live player below instead of being dropped. Direct P2P skips the gate entirely: the
        // torrent's own muxed/companion subs are already in hand, external results attach live via
        // sub-add, and the swarm wait dwarfs anything a 1.5s hold could buy — it was pure latency.
        // External subtitle discovery is never a video-start dependency. Source/torrent tracks are
        // already in hand; add-on results attach live below as soon as they settle.
        const addonSubs: SubtitleCandidate[] = []
        if (await abandonIfStale()) return
        onlineSubCandidates.set({
          status: addonSubs.length ? 'ready' : 'searching',
          items: addonSubs.filter((s) => s.download?.needsFetch),
        })
        const sourceSubs = stream.__stream ? stream.__subtitles ?? [] : []
        const languages = languagesForMedia(media)
        const subs = [
          ...sourceSubs.map((s) => ({
            url: s.url,
            lang: s.lang,
            title: s.title,
            isDefault: s.isDefault,
            kind: s.kind,
            headers: s.headers,
          })),
          ...directTorrentSubtitles.map((s) => ({
            url: s.url,
            lang: s.lang,
            title: s.title,
            isDefault: undefined,
            kind: undefined,
            headers: undefined,
          })),
          ...addonSubs.filter((s) => !!s.url).map((s) => ({
            url: s.url!,
            lang: normalizeLang(s.lang),
            title: s.release ?? s.lang ?? 'Online subtitles',
            isDefault: undefined,
            kind: undefined,
            headers: undefined,
          })),
        ].map((subtitle) => ({ ...subtitle, lang: normalizeLang(subtitle.lang) ?? subtitle.lang, selected: false }))
        // The first subtitle in the first wanted language that has one.
        const preferredSub = languages.subtitle[0] === 'none' ? undefined : languages.subtitle
          .map((lang) => subs.find((subtitle) => langsEqual(subtitle.lang, lang)))
          .find(Boolean)
        if (preferredSub) preferredSub.selected = true
        // Separately served audio (an extension's other-language tracks) — the desktop embed
        // already `audio-add`s these; Android dropped them, so the choice never reached mpv.
        const sourceAudio = (stream.__stream ? stream.__audioTracks ?? [] : [])
          .filter((track): track is typeof track & { url: string } => !!track.url)
        const sidecarHeaders = Object.assign(
          {},
          ...sourceSubs.map((s) => s.headers ?? {}),
          ...sourceAudio.map((track) => track.headers ?? {}),
        )
        const headers = {
          ...sidecarHeaders,
          ...(stream.__stream ? stream.__headers ?? {} : {}),
        }
        nowPlayingStream.set({
          url: stream.url,
          headers,
          infoHash: stream.infoHash ?? null,
          filename: stream.behaviorHints?.filename,
          manifest: stream.__manifest,
          startSeconds,
          audioLang: stream.__audioLang,
          audioTracks: (stream.__audioTracks ?? []).map((track) => ({
            lang: track.lang,
            title: track.title,
            switchUrl: track.switchUrl,
          })),
          subtitles: subs.map((subtitle) => ({
            url: subtitle.url,
            lang: subtitle.lang,
            title: subtitle.title,
            isDefault: subtitle.isDefault,
            kind: subtitle.kind,
            headers: subtitle.headers,
          })),
          skip: stream.__skip,
          rating: stream.__rating,
          comments: stream.__comments,
          source: streamSource(stream),
        })
        await startMpvEvents()
        if (await abandonIfStale()) return
        // The reusable Android core emits the outgoing file's teardown while `loadfile` queues the
        // replacement. Stop its episode tracker first so those events cannot recover/advance the
        // previous episode during a manual Next transition.
        detachAndroid()
        const streamInfo = describe(stream)
        const filterChains = userFilterChains(get(videoQualityPreset), get(rawMpvOptions))
        const nativeTransformsOff = get(audioProcessing) === 'off' && !filterChains.af && !filterChains.vf
        const nativeAudioCandidate = nativeTransformsOff
          ? nativeAndroidAudioRoute(`${streamInfo.audio ?? ''} ${streamInfo.label}`, streamInfo.hdr)
          : undefined
        let nativeAudio: 'ac4' | undefined
        if (nativeAudioCandidate) {
          const inspection = await inspectAndroidMediaSource({
            url: stream.url,
            headers,
            timeoutMs: 1_000,
            byteBudget: 4 * 1024 * 1024,
          }).catch(() => undefined)
          if (await abandonIfStale()) return
          nativeAudio = confirmedNativeAndroidAudioRoute(nativeAudioCandidate, inspection)
        }
        await mpvLoad({
          url: stream.url,
          title: label,
          startPos: startSeconds || 0,
          subtitles: subs,
          audioTracks: sourceAudio.map((track) => ({ url: track.url, title: track.title, lang: track.lang })),
          alang: mpvLanguageList(languages.audio),
          slang: mpvLanguageList(languages.subtitle),
          headers,
          autoplay,
          // Native MediaCodec/SurfaceView playback is Android's HDR-preserving path. Keep libmpv when audio filtering is requested:
          // the native route deliberately bypasses mpv/libavfilter.
          preferNativeHdr: nativeTransformsOff
            ? streamInfo.hdr === 'DV' && get(dolbyVisionOutputMode) === 'auto'
              ? 'dolby-vision'
              : streamInfo.hdr === 'HDR10+' ? 'hdr10-plus'
                : streamInfo.hdr === 'HLG' ? 'hlg' : undefined
            : undefined,
          preferNativeAudio: nativeAudio,
        })
        if (await abandonIfStale()) return
        // This episode+source is now the one on screen, so the watchdog may recover against it.
        recordPlaybackIdentity({ media, episode, stream: recoveryOriginal })
        // Stash the resolved URL + headers so the scrubber's thumbnail grabber can decode frames.
        androidStreamInfo.set({ url: stream.url, headers })
        // A fresh play opens the full watch page; a prior in-app mini-player must not leak into it.
        // An in-place advance (next, previous, auto-advance) is the one exception: a docked
        // mini-player stays docked and changes episode under the bar, as a music app's would.
        // The pull store goes with the flag: one left docked fades the new title's watch page out.
        if (!options.keepMini) {
          androidMiniPlayer.set(false)
          androidMiniPull.set({ progress: 0, shiftY: 0 })
        }
        androidMpvActive.set(true)
        rememberSuccess()
        frameTracePending = true
        onState({ status: 'playing' })
        if (episode != null) attachAndroid(media, episode, onState, directPlaybackId != null, observation, recoveryOriginal)
        const playbackId = directPlaybackId
        traceResolve(trace, 'waiting for Android first video frame')
        void waitForMpvFirstFrame(
          playbackId != null ? DIRECT_TORRENT_HARD_START_TIMEOUT_MS : 30_000,
        ).then((ready) => {
          if (!stillOwnsPlayback()) return
          // The native HTTP request normally retired this cursor already. This remains a safe
          // fallback for players/platform events that reached a frame without the notification.
          if (playbackId != null) void directTorrentPlayerAttached(playbackId)
          frameTracePending = false
          if (ready) {
            markSourceObservation(observation, 'first-frame')
            markClientPerformance('izumi:first-video-frame', {
              mediaId: media.id, episode: episode ?? 0, transport: playbackId != null ? 'p2p' : 'http', platform: 'android',
              ...(trace ? { clickToFirstFrameMs: Math.round(performance.now() - trace.startedAt) } : {}),
            })
          }
          finishResolveTrace(
            trace,
            ready ? 'Android first video frame' : 'Android first video frame timeout',
            streamTraceDetails(stream),
          )
        })
        // Late online subtitles (Android mirror of the desktop path): fold results in once they
        // land without putting subtitle discovery on the video-start path. `androidStreamInfo.url` pins
        // the results to THIS load — a newer episode replaces it before its own mpvLoad.
        if (!addonSubs.length) {
          const loadUrl = stream.url
          void subsP.then(async (cands) => {
            if (get(androidStreamInfo)?.url !== loadUrl || !get(androidMpvActive)) return
            onlineSubCandidates.set({ status: 'ready', items: cands.filter((s) => s.download?.needsFetch) })
            for (const s of cands) {
              if (!s.url) continue
              if (get(androidStreamInfo)?.url !== loadUrl || !get(androidMpvActive)) return
              const lang = normalizeLang(s.lang) ?? s.lang ?? 'und'
              await mpvCommand(['sub-add', s.url, 'auto', s.release ?? s.lang ?? 'Online subtitles', lang])
                .catch(() => { /* a missing subtitle must never disturb playback */ })
            }
          })
        }
        return
      }
      // A completed download resolves to an absolute on-disk path (not an http URL); flag it so the
      // native side exposes it through a FileProvider content:// URI (a raw file path can't be
      // ACTION_VIEW'd across apps since Android 7).
      const isLocalFile = !/^https?:\/\//i.test(stream.url)
      const ok = await playViaIntent(
        media,
        episode ?? null,
        stream.url,
        isLocalFile,
        directPlaybackId == null ? undefined : () => stopDirectTorrentPlayback(directPlaybackId),
      )
      if (await abandonIfStale()) return
      if (!ok && directPlaybackId != null) void stopDirectTorrentPlayback(directPlaybackId)
      if (ok) rememberSuccess()
      return onState(
        ok
          ? { status: 'playing' }
          : { status: 'error', message: 'No video player installed — install mpv-android or VLC.' },
      )
    }

    // External player: hand the stream URL to the user's chosen executable and skip
    // the embedded path. No player-progress comes back, so we can't track/resume
    // while external (documented in the setting's helper text).
    if (get(enableExternalPlayer)) {
      const path = get(externalPlayerPath)
      if (!path) return onState({ status: 'error', message: 'No external player selected — set its path in Settings.' })
      // No embedded playback follows, so `attach()` never runs to replace the previous episode's
      // listeners. Drop them here or they keep tracking against the old episode. See detach().
      detach()
      let unlistenExit: (() => void) | undefined
      if (directPlaybackId != null) {
        const id = directPlaybackId
        unlistenExit = await listen('external-player-exited', () => {
          unlistenExit?.()
          void stopDirectTorrentPlayback(id)
        })
        if (await abandonIfStale()) { unlistenExit?.(); return }
      }
      try {
        await invoke('spawn_external_player', {
          path,
          url: stream.url,
          headers: stream.__headers,
        })
        if (await abandonIfStale()) { unlistenExit?.(); return }
      } catch (error) {
        unlistenExit?.()
        throw error
      }
      rememberSuccess()
      onState({ status: 'playing' })
      return
    }

    // Seed the scrub-preview sprite key (infoHash identifies the exact file; fall
    // back to media-episode). The seekbar kicks off generation once mpv reports the
    // duration. Set BEFORE embed so the seekbar sees it as soon as the overlay mounts.
    spriteKey.set(stream.infoHash ?? `${media.id}-${episode ?? 0}`)

    // Embed mpv FIRST — it renders behind the still-opaque webview — THEN reveal the
    // overlay + punch the transparent hole. Otherwise the window is briefly
    // transparent with nothing behind it and the desktop flashes through.
    // Size the demuxer cache for THIS file before loading it: the preset scales up with the file's
    // bitrate (videoSize ÷ runtime), so a 4K Blu-ray buffers as many seconds as the preset holds for
    // 1080p instead of rebuffering on a fixed byte cap. Applied on the next load (this one).
    const durationSec = media.duration ? media.duration * 60 : undefined
    const cacheBytes = playerCacheBytes(get(playerCacheMb), stream.behaviorHints?.videoSize, durationSec)
    const initialBufferSeconds = directPlaybackId != null ? 1 : /^https?:/i.test(stream.url ?? '') ? 0.25 : 0
    // Await the addon subtitles (bounded — a slow subtitle addon must not hold up playback), and merge
    // them with any the source itself carried (online-stream __subtitles). mpv sub-adds all of them;
    // slang auto-selects the preferred language. The bound used to be 4s, which was the single
    // biggest fixed cost on click-to-video whenever a subtitle addon was having a slow day; late
    // results now attach to the live player below instead of being dropped, so the gate only needs
    // to cover the COMMON fast case (subs land during the debrid resolve and cost nothing here).
    const candidates: SubtitleCandidate[] = []
    traceResolve(trace, 'subtitle startup gate finish', {
      deferred: true,
      candidates: candidates.length,
      skippedForDirectP2p: directPlaybackId != null,
    })
    if (await abandonIfStale()) return
    // Partition: url-bearing candidates (addons) merge into mpv at load exactly as before; needsFetch
    // candidates (OpenSubtitles/SubDL) are menu-only — stashed for manual pick, never sent to
    // player_embed. Set fresh each episode so last episode's rows don't linger. An empty result at
    // this point means the search may still be running (we raced it), so stay 'searching' — the
    // late-attach handler below always settles it to 'ready'.
    onlineSubCandidates.set({
      status: directPlaybackId == null && candidates.length ? 'ready' : 'searching',
      items: candidates.filter((s) => s.download?.needsFetch),
    })
    const subtitles = [
      ...(stream.__stream ? stream.__subtitles ?? [] : []),
      ...candidates.filter((s) => !!s.url).map((s) => ({ url: s.url!, lang: s.lang })),
    ]
    // A saved file's audio track is its only audio (a protected episode is saved as video + audio
    // files), so it is attached and selected.
    const savedFile = !!stream.url && !stream.url.includes('://')
    const audioTracks = stream.__stream
      ? stream.__audioTracks ?? []
      : savedFile ? (stream.__audioTracks ?? []).map((track) => ({ ...track, select: true })) : []
    // mpv applies `http-header-fields` GLOBALLY — there is no per-URL header option — so a
    // Referer-gated sidecar subtitle can only be fetched by folding its headers into the same set
    // the stream uses. Stream headers win on a key clash: breaking the video to fetch a subtitle
    // would be the wrong trade.
    const sidecarHeaders = Object.assign(
      {},
      ...subtitles.map((s) => ('headers' in s && s.headers) || {}),
      ...audioTracks.map((track) => track.headers ?? {}),
    )
    const mergedHeaders = { ...sidecarHeaders, ...(stream.__headers ?? {}) }
    nowPlayingStream.set({
      url: stream.url,
      headers: mergedHeaders ?? {},
      infoHash: stream.infoHash ?? null,
      filename: stream.behaviorHints?.filename,
      manifest: stream.__manifest,
      audioLang: stream.__audioLang,
      audioTracks: (stream.__audioTracks ?? []).map((track) => ({
        lang: track.lang,
        title: track.title,
        switchUrl: track.switchUrl,
      })),
      subtitles: subtitles.map((subtitle) => ({
        url: subtitle.url,
        lang: subtitle.lang,
        title: 'title' in subtitle ? subtitle.title : undefined,
        isDefault: 'isDefault' in subtitle ? subtitle.isDefault : undefined,
        kind: 'kind' in subtitle ? subtitle.kind : undefined,
        headers: 'headers' in subtitle ? subtitle.headers : undefined,
      })),
      skip: stream.__skip,
      rating: stream.__rating,
      comments: stream.__comments,
      source: streamSource(stream),
    })
    // alang/slang drive mpv's preferred-language track auto-selection.
    const embedStartedAt = performance.now()
    traceResolve(trace, 'player embed start', {
      subtitles: subtitles.length,
      audioTracks: audioTracks.length,
      resumeSeconds: Math.round(startSeconds),
      initialBufferSeconds,
    })
    await invoke('player_embed', {
      url: stream.url,
      startSeconds: startSeconds || undefined,
      autoplay,
      initialBufferSeconds,
      cacheBytes,
      alang: mpvLanguageList(languagesForMedia(media).audio),
      slang: mpvLanguageList(languagesForMedia(media).subtitle),
      headers: mergedHeaders && Object.keys(mergedHeaders).length ? mergedHeaders : undefined,
      subtitles: subtitles.length ? subtitles : undefined,
      audioTracks: audioTracks.length ? audioTracks : undefined,
    })
    traceResolve(trace, 'player embed accepted', {
      durationMs: Math.round(performance.now() - embedStartedAt),
    })
    if (!stillOwnsPlayback()) {
      const canceledWithoutReplacement = currentPlaybackOwner() === null
      await abandonIfStale()
      // If Back canceled this load and no replacement exists, undo an embed that crossed the
      // cancellation boundary. Never close here when a newer source owns the player.
      if (canceledWithoutReplacement) await invoke('close_player').catch(() => {})
      return
    }
    // This episode+source is now the one on screen, so the watchdog may recover against it.
    recordPlaybackIdentity({ media, episode, stream: recoveryOriginal })
    if (directPlaybackId != null && directTorrentSubtitles.length) {
      void attachDirectTorrentSubtitles(directPlaybackId, directTorrentSubtitles)
    }
    if (directPlaybackId != null) {
      void attachDirectOnlineSubtitles(directPlaybackId, subsP)
    }
    if (debridSidecarSource) {
      const s = debridSidecarSource
      void attachDebridSidecars(s.provider, s.key, s.torrent, s.want)
    }
    rememberSuccess()
    playing.set(true)
    frameTracePending = true
    onState({ status: 'playing' })
    // Progress now fires on *actual watch* (~85%), not on play — see attach().
    if (episode != null) attach(media, episode, onState, observation, recoveryOriginal)
    const playbackId = directPlaybackId
    traceResolve(trace, 'waiting for first video frame')
    void waitForDesktopFirstFrame(
      stream.url!,
      playbackId != null ? DIRECT_TORRENT_START_TIMEOUT_MS : 30_000,
      trace,
      playbackId != null,
    ).then((result) => {
      if (!stillOwnsPlayback()) return
      // The native localhost server normally releases the synthetic byte-zero cursor on mpv's
      // first real HTTP request. A first frame is the safe fallback; player_embed merely accepting
      // a URL is too early and used to leave a gap with no active range priority at all.
      if (playbackId != null) void directTorrentPlayerAttached(playbackId)
      frameTracePending = false
      if (result === 'ready') {
        markSourceObservation(observation, 'first-frame')
        markClientPerformance('izumi:first-video-frame', {
          mediaId: media.id, episode: episode ?? 0, transport: playbackId != null ? 'p2p' : 'http', platform: 'desktop',
          ...(trace ? { clickToFirstFrameMs: Math.round(performance.now() - trace.startedAt) } : {}),
        })
      }
      else if (result === 'load-error') failSourceObservation(observation, 'Player load error', 'player')
      finishResolveTrace(
        trace,
        result === 'ready' ? 'first video frame'
          : result === 'load-error' ? 'player load error'
            : 'first video frame timeout',
        streamTraceDetails(stream),
      )
    })
    // Late online subtitles: when the embed's short race above lost to a slow subtitle addon, fold
    // the results in once they land — menu entries plus URL tracks attached to the live player —
    // instead of dropping them for the whole episode. `playGen` pins the results to THIS play.
    if (directPlaybackId == null && !candidates.length) {
      const subGen = playGen
      void subsP.then(async (cands) => {
        if (subGen !== playGen) return
        onlineSubCandidates.set({ status: 'ready', items: cands.filter((s) => s.download?.needsFetch) })
        for (const s of cands) {
          if (!s.url) continue
          if (subGen !== playGen) return
          try { await attachLateSubtitle(s.url, s.lang, s.release) }
          catch { /* a missing subtitle must never disturb playback */ }
        }
      })
    }
  }
  catch (e) {
    if (!stillOwnsPlayback()) {
      await abandonIfStale()
      return
    }
    traceResolveError(trace, 'player handoff failed', e)
    if (directPlaybackId != null) void stopDirectTorrentPlayback(directPlaybackId)
    onState({ status: 'error', message: String(e) })
  }
}

/** `player_embed` resolving means mpv accepted the URL, not that the replacement produced video.
 * Direct torrents can sit there downloading indefinitely, so recovery must wait for a real
 * progress or rendered-frame state before declaring a candidate healthy. */
async function waitForDesktopFirstFrame(
  expectedUrl: string,
  timeoutMs: number,
  trace = currentResolveTrace(),
  monitorTorrent = true,
): Promise<RecoveryFirstFrameResult> {
  if (get(enableExternalPlayer)) return 'ready'
  return await new Promise<RecoveryFirstFrameResult>(async (resolve) => {
    let settled = false
    let unlistenProgress: (() => void) | null = null
    let unlistenLoaded: (() => void) | null = null
    let unlistenCoreIdle: (() => void) | null = null
    let unlistenError: (() => void) | null = null
    let fileLoaded = false
    let lastDownloadedBytes = 0
    let lastAdvancedAt = Date.now()
    const startedAt = Date.now()
    let healthTimer: ReturnType<typeof setInterval> | undefined
    const absoluteTimeoutMs = monitorTorrent ? DIRECT_TORRENT_HARD_START_TIMEOUT_MS : timeoutMs
    const hardTimer = setTimeout(() => finish('timeout'), absoluteTimeoutMs)
    const finish = (result: RecoveryFirstFrameResult) => {
      if (settled) return
      settled = true
      clearTimeout(hardTimer)
      if (healthTimer) clearInterval(healthTimer)
      unlistenProgress?.()
      unlistenLoaded?.()
      unlistenCoreIdle?.()
      unlistenError?.()
      resolve(result)
    }
    if (monitorTorrent) {
      healthTimer = setInterval(() => {
        void directTorrentHealth().then((health) => {
          if (settled) return
          const now = Date.now()
          if (health && health.downloadedBytes > lastDownloadedBytes) {
            lastDownloadedBytes = health.downloadedBytes
            lastAdvancedAt = now
          }
          if (now - startedAt >= DIRECT_TORRENT_HARD_START_TIMEOUT_MS
            || (now - startedAt >= timeoutMs
              && now - lastAdvancedAt >= DIRECT_TORRENT_NO_PROGRESS_TIMEOUT_MS)) {
            finish('timeout')
          }
        })
      }, 1_000)
    }
    try {
      const listeners = await Promise.all([
        listen<[number, number]>('player-progress', (event) => {
          if (event.payload[1] > 0) finish('ready')
        }),
        listen<string>('player-file-loaded', (event) => {
          // Direct torrent paths are stable and can be matched exactly. Generic HLS URLs may be
          // rewritten through the native proxy, so the first post-load event owns this play.
          if (monitorTorrent && event.payload !== expectedUrl) return
          fileLoaded = true
          traceResolve(trace, 'desktop mpv FILE_LOADED')
        }),
        listen<boolean>('player-core-idle', (event) => {
          // The native loop re-states core-idle immediately after FileLoaded. False means mpv has
          // a frame on its output; gating on FileLoaded avoids accepting a queued prior-file flag.
          if (fileLoaded && !event.payload) finish('ready')
        }),
        listen<string>('player-load-error', (event) => {
          if (monitorTorrent && event.payload !== expectedUrl) return
          traceResolve(trace, 'desktop mpv load error')
          finish('load-error')
        }),
      ])
      if (settled) {
        listeners.forEach((off) => off())
        return
      }
      ;[unlistenProgress, unlistenLoaded, unlistenCoreIdle, unlistenError] = listeners
    } catch {
      finish('timeout')
    }
  })
}

/** Replace a source that successfully opened but later stopped producing video. This is separate
 * from the picker's startup-error chain: the watchdog calls it minutes into an active session.
 * The current playhead and play/pause intent are explicit inputs so a replacement is genuinely
 * in-place. Returns true once a replacement has been handed to mpv. */
export async function recoverPlaybackSource(
  position: number,
  autoplay: boolean,
  notice = 'Source failed to start — trying another source…',
): Promise<boolean> {
  const owner = currentPlaybackOwner()
  if (!owner) return false
  const stillOwnsPlayback = () => ownsPlayback(owner)
  let context = get(playbackRecovery)
  if (!context || context.recovering) return false
  // The retained pool follows whatever the PICKER last resolved, which is not necessarily what is
  // on screen: opening the picker for another episode and backing out of it leaves the pool
  // pointing at that episode while the old one keeps playing. Recovering into it would swap the
  // file under the user and start saving progress against the wrong episode, so fall back to the
  // file actually loaded and let the re-resolve below rebuild a pool for the right one.
  const loaded = currentPlaybackIdentity()
  if (!loaded) return false
  if (loaded.media.id !== context.media.id || loaded.episode !== context.episode) {
    context = {
      media: loaded.media,
      episode: loaded.episode,
      streams: [],
      current: loaded.stream,
      attempted: [],
      recovering: false,
    }
  }

  const failed = context.current
  const attempted = new Set(context.attempted)
  const failureClass = classifyPlaybackFailure(notice)
  if (failed && stillOwnsPlayback()) {
    attempted.add(recoveryStreamKey(failed))
    failObservedSource(failed, notice)
    if (failureClass === 'wrong-content') markDead(failed)
    else markRouteDead(failed)
  }
  if (!stillOwnsPlayback()) return false
  // A search box release has no title to find a replacement by: re-searching by its file name
  // could swap in an unrelated torrent. Say so and leave the choice to the search screen.
  if (context.media.release) {
    playbackRecovery.set({ ...context, attempted: [...attempted], recovering: false })
    playerNotice.set('This release stopped working. Pick another one from your search.')
    return false
  }
  playbackRecovery.set({ ...context, attempted: [...attempted], recovering: true })
  playerNotice.set(notice)

  // The progressive picker normally leaves us its complete ranked pool. Prefetched/remembered
  // sources bypass that picker, so rebuild the pool only when there is no alternative retained.
  let streams = context.streams
  if (!streams.some((stream) => !attempted.has(recoveryStreamKey(stream)))) {
    try {
      const base = await resolveStreams(context.media, context.episode)
      streams = [...base.streams]
      const fold = (batch: Stream[]) => { streams = [...streams, ...batch] }
      // Bounded: this runs while a broken source is ON SCREEN, and a wedged extension provider
      // used to pin `recovering: true` forever (the resets below never ran), permanently
      // disabling recovery. Whatever folded in before the budget is what the retry works with.
      await Promise.race([
        Promise.all([
          extToStreams(context.media, context.episode, base.kitsu, fold),
          resolveOnlineStreams(context.media, context.episode, undefined, fold).then(fold),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, 25_000)),
      ])
      if (!stillOwnsPlayback()) return false
      const refined = refineStreams(context.media, streams).kept
      streams = base.want ? verifySeason(refined, base.want) : refined
      retainRecoveryCandidates(context.media, context.episode, streams)
      context = get(playbackRecovery) ?? context
      playbackRecovery.set({ ...context, attempted: [...attempted], recovering: true })
    } catch {
      // The retained candidates, even if empty, still lead to the manual recovery picker below.
    }
  }

  const directP2p = directP2pEnabled()
  const options = { ...rankOpts(context.media, context.media.id), allowUncached: true }
  const allowedStreams = applyPriorityFilter(streams, get(sourcePriority), get(sourcePriorityMode))
  const ranked = pickCandidates(
    allowedStreams,
    get(preferredQuality),
    undefined,
    (stream) => attempted.has(recoveryStreamKey(stream)),
    options,
  )
    .filter((stream) => !attempted.has(recoveryStreamKey(stream)))
  const startupRanked = directP2p ? preferDirectStartupCandidates(ranked) : ranked
  const adaptiveRanked = activeSourceCandidates(startupRanked, directP2p, options)
  const candidates = (get(adaptiveSourceMode) === 'active'
    ? planRecoveryCandidates(adaptiveRanked, failed ?? undefined, failureClass, {
        directP2p,
        audioLang: options.audioLang,
        subtitleLang: options.subtitleLang,
        sourcePriority: options.sourcePriority,
      })
    : adaptiveRanked)
    .slice(0, directP2p ? 2 : 3)

  const subDelay = await invoke<string>('player_get_property', { name: 'sub-delay' }).catch(() => '')
  let lastError = ''
  for (const candidate of candidates) {
    if (!stillOwnsPlayback()) return false
    const key = recoveryStreamKey(candidate)
    attempted.add(key)
    playbackRecovery.update((current) => current ? {
      ...current,
      attempted: [...attempted],
      recovering: true,
    } : current)
    let played = false
    await playStream(context.media, context.episode, candidate, (state) => {
      if (state.status === 'playing') played = true
      if (state.status === 'error') lastError = state.message ?? 'The replacement source failed.'
    }, { autoplay, startSeconds: Math.max(0, position), recoveryOwner: owner })
    if (!stillOwnsPlayback()) return false
    const directCandidate = directP2p && !!candidate.infoHash && !candidate.url
    if (played && directCandidate) {
      const firstFrame = await waitForRecoveryFirstFrame({
        // This is the authoritative signal that the embedded Android player owns the screen.
        // It is deliberately stronger than re-reading the boot-time platform flag here.
        androidEmbedded: get(androidMpvActive),
        androidTimeoutMs: DIRECT_TORRENT_HARD_START_TIMEOUT_MS,
        waitForAndroid: waitForMpvFirstFrame,
        waitForDesktop: () => waitForDesktopFirstFrame(
          get(nowPlayingStream).url,
          DIRECT_TORRENT_RECOVERY_TIMEOUT_MS,
        ),
      })
      played = firstFrame === 'ready'
      if (!stillOwnsPlayback()) return false
      if (!played) {
        lastError = firstFrame === 'load-error'
          ? 'The player rejected the replacement source.'
          : 'Replacement torrent also failed to produce video.'
        await stopDirectTorrentPlayback()
      }
    }
    if (played) {
      if (subDelay) {
        await playerCommand('set', ['sub-delay', subDelay]).catch(() => {})
      }
      playbackRecovery.update((current) => current ? { ...current, recovering: false } : current)
      playerNotice.set('Switched to a working source')
      return true
    }
    if (classifyPlaybackFailure(lastError) === 'wrong-content') markDead(candidate)
    else markRouteDead(candidate)
  }

  if (!stillOwnsPlayback()) return false
  playbackRecovery.update((current) => current ? { ...current, recovering: false } : current)
  if (directP2p) await stopDirectTorrentPlayback()
  playerNotice.set(lastError || 'Automatic recovery ran out of sources — choose another source')
  void playEpisode(context.media, context.episode, (state) => {
    if (state.status === 'error') playerNotice.set(state.message ?? 'No replacement source was found.')
  }, { forceManual: true, autoplay })
  return false
}

// The Media currently playing, so the in-player Prev/Next buttons can resolve the
// adjacent episode without the caller threading it back in.
let currentMedia: Media | null = null

// Surface auto-advance / prev-next progress + errors as a transient overlay toast.
const noticeState = (s: PlayState) => {
  // No "Loading episode…" toast: the connecting screen covers the whole resolve now, app-wide, and
  // a small hoverable saying the same thing underneath it was both redundant and the clunkier of
  // the two. Failures still get a toast — those happen once playback has already started, where
  // there is no connecting screen to carry the message.
  if (s.status === 'error') playerNotice.set(s.message ?? 'Playback failed.')
  else playerNotice.set('')
}

/** Play a raw debrid URL that has no AniList Media (the Cloud library). Embeds mpv,
 *  sets nowPlaying with null ids so no progress-tracking / next-episode fires, and
 *  honors the external-player setting exactly like playStream. False when nothing played; onState
 *  has already said why. */
export async function playRawUrl(url: string, label: string, onState: (s: PlayState) => void = noticeState): Promise<boolean> {
  if (!url) { onState({ status: 'error', message: 'That file has no playable link.' }); return false }
  try {
    // External player: hand off and stop (no embed, no tracking).
    if (get(enableExternalPlayer)) {
      const path = get(externalPlayerPath)
      if (!path) { onState({ status: 'error', message: 'No external player selected — set its path in Settings.' }); return false }
      detach()
      await invoke('spawn_external_player', { path, url })
      onState({ status: 'playing' })
      return true
    }
    // These items carry no Media, so Prev/Next must not act on a stale one — and neither must the
    // previous episode's progress/auto-advance listeners, which `attach()` is never called to
    // replace on this path. See detach().
    detach()
    currentMedia = null
    playerLoadId.update((id) => id + 1)
    nowPlayingMedia.set(null)
    nowPlayingPartySource.set({ source: null, error: 'Cloud-library links are private to this device.' })
    nowPlaying.set({ title: label, animeTitle: label, id: null, malId: null, episode: null, total: null, airedTotal: null })
    nowPlayingUrl.set(url) // for the dev-only Copy URL tool in the track menu
    nowPlayingStream.set({ url, headers: {}, infoHash: null })
    spriteKey.set(null)   // no per-file scrub sprites for cloud items
    bingeSource.set(null) // no release-continuity chain
    // A cloud-library file has no catalog: the anime catalog's order, as the library is anime first.
    await invoke('player_embed', { url, alang: mpvLanguageList(languagesFor('anime').audio), slang: mpvLanguageList(languagesFor('anime').subtitle) })
    // No episode identity at all — and the watchdog is live from here, so the previous episode's
    // identity has to go with it or a stall would recover onto that episode's sources.
    recordPlaybackIdentity(null)
    playing.set(true)
    onState({ status: 'playing' })
    return true
  }
  catch (e) { onState({ status: 'error', message: String(e) }); return false }
}

/** A torrent to stream that has no AniList Media: a magnet handed in from outside or dropped on
 *  the window, or a .torrent file on this device. */
export interface RawTorrentSource {
  magnet?: string
  torrentFile?: string
  /** What the engine reported when it listed the torrent, so the player's P2P status matches it. */
  infoHash?: string
  /** The file to play, by the index a listing gave. Without it the engine picks the video. */
  fileIndex?: number
}

/** Stream one file of a torrent from outside the catalog. With no file asked for, the engine picks
 *  the video when the torrent holds one. Playback is the raw-URL path over the engine's local
 *  stream, so nothing is tracked and Prev/Next stay inert. */
export async function playRawTorrent(source: RawTorrentSource, label: string, onState: (s: PlayState) => void = noticeState) {
  const magnet = source.magnet ?? ''
  if (!source.torrentFile && !/^magnet:\?xt=urn:btih:(?:[a-z2-7]{32}|[a-f0-9]{40})(?:[&#]|$)/i.test(magnet)) {
    return onState({ status: 'error', message: 'That is not a magnet link.' })
  }
  const startupId = nextDirectTorrentStartupId()
  try {
    const playback = await invoke<DirectTorrentPlayback>('torrent_playback_url', {
      magnet, torrentFile: source.torrentFile ?? null, preferredFileIndex: source.fileIndex ?? null,
      startupId, ...torrentEngineNetworkOptions(),
    })
    activateDirectTorrentPlayback(playback.playbackId)
    const name = label || playback.filename || 'Torrent'
    // playRawUrl has already said why it failed; the torrent must not keep downloading behind it.
    if (!(await playRawUrl(playback.url, name, onState))) {
      await discardDirectTorrentPlayback(playback.playbackId)
      return
    }
    // The raw path stores no release. Mark the stream so the player's P2P status and stop handling
    // apply to it, as they do to a torrent picked for an episode.
    const infoHash = source.infoHash ?? /urn:btih:([a-z2-7]{32}|[a-f0-9]{40})/i.exec(magnet)?.[1]?.toLowerCase() ?? null
    nowPlayingStream.update((stream) => ({ ...stream, infoHash }))
    void attachDirectTorrentSubtitles(playback.playbackId, playback.subtitles)
  } catch (e) {
    void cancelDirectTorrentStartup(startupId)
    onState({ status: 'error', message: String(e) })
  }
}

/** Play any episode of the playing series from inside the player (a theme's docked episode rail).
 *  Takes the Next button's route: the same release continues without the picker when a cached one
 *  exists, otherwise the picker opens for that episode. */
export function playEpisodeInPlayer(media: Media, episode: number, onState: (s: PlayState) => void = noticeState, autoplay = true) {
  return resolveAndPlayBest(media, episode, onState, autoplay)
}
/** Play the previous episode (in-player button). No-op past episode 1. */
export function playPrev(onState: (s: PlayState) => void = noticeState, autoplay = true) {
  const ep = get(nowPlaying).episode
  if (!currentMedia || ep == null || ep <= 1) return
  resolveAndPlayBest(currentMedia, ep - 1, onState, autoplay)
}
/** Play the next episode (in-player button + keyboard `n`). No-op past the aired total, mirroring
 *  the on-screen Next button's bounds gate — otherwise the keyboard path resolved a non-existent
 *  episode and popped an empty "No streams found" picker. */
export function playNext(onState: (s: PlayState) => void = noticeState, autoplay = true) {
  const ep = get(nowPlaying).episode
  if (!currentMedia || ep == null) return
  if (currentMedia.release && !currentMedia.release.pack) return onState({ status: 'error', message: 'This release has no next episode.' })
  const airedTotal = airedTotalOf(currentMedia)
  // At the newest aired episode there is genuinely nowhere to go — but returning silently is
  // indistinguishable from the button being broken, so say so.
  if (airedTotal > 0 && ep >= airedTotal) {
    return onState({ status: 'error', message: 'No later episode has aired yet.' })
  }
  resolveAndPlayBest(currentMedia, ep + 1, onState, autoplay)
}

interface ResolvedDownloadBase {
  filename: string; quality?: string; provider?: string; infoHash?: string
  /** The stream being saved, so a resume fetches the same file again. Absent for protected
   *  sources, which keep their own source identity (`sourceOriginId`). */
  source?: Stream
}
/** A byte-addressable link (a plain addon url, or a debrid resolve) streamed to disk over HTTP.
 *  `headers` carries an extension source's gate (Referer/Origin) — absent for debrid links. */
export interface ResolvedHttpDownload extends ResolvedDownloadBase {
  kind: 'http'
  url: string
  headers?: Record<string, string>
  /** HLS uses the native HTTP engine too, but it must resolve and assemble media segments instead
   * of saving the manifest response as though it were the episode. */
  hls?: boolean
  preferredHeight?: number
}
/** A torrent fetched from peers by the local P2P engine. Carries the episode identity so the
 *  native side can pick the right file out of a season pack, exactly as playback does. */
export interface ResolvedTorrentDownload extends ResolvedDownloadBase {
  kind: 'torrent'
  magnet: string
  preferredFilename?: string
  episode?: number
  absoluteEpisode?: number
  season?: number
}
/** An adaptive encrypted manifest stored through Shaka's offline engine. This remains a generic
 *  stream contract: any extension can supply DASH + DRM metadata. */
export interface ResolvedShakaDownload extends ResolvedDownloadBase {
  kind: 'shaka'
  url: string
  drm: NonNullable<Stream['__drm']>
  subtitles?: Stream['__subtitles']
  audioLang?: string
  preferredHeight?: number
  /** Subtitle languages to keep, most wanted first; `['none']` keeps none. */
  preferredSubLang?: string[]
  sourceOriginId?: string
}
/** A protected source the native downloader decrypts into ONE clear, offline-watchable file. Unlike
 *  the Shaka path there is no stored ciphertext and no persistent licence: playback needs no CDM and
 *  no network. The source advertises a `planUrl` (segment URLs, byte ranges, Widevine pssh/kid). */
export interface ResolvedDrmDownload extends ResolvedDownloadBase {
  kind: 'drm'
  planUrl: string
  /** The same presentation's manifest, for a save through izumi's own Widevine module, which is
   *  preferred where it is installed (the plan path is the fallback without it). */
  url: string
  licenseUrl: string
  releaseUrl: string
  drm: NonNullable<Stream['__drm']>
  subtitles?: Stream['__subtitles']
  audioLang?: string
  preferredHeight?: number
  sourceOriginId?: string
}
export type ResolvedDownload =
  | ResolvedHttpDownload
  | ResolvedTorrentDownload
  | ResolvedShakaDownload
  | ResolvedDrmDownload

/** The stream a download of this episode saves when izumi chooses: the Settings → Downloads rules
 *  (cached only, audio, codec, quality) over `streams`. Also the row the source picker suggests
 *  when the user chooses a download's source themselves. */
export function pickDownloadStream(streams: Stream[], media: Media, want?: EpisodeWant, preferences?: DownloadPreferences): Stream | undefined {
  let eligible = streams
  if (preferences?.release) {
    const release = preferences.release
    const sameRelease = eligible.filter((stream) => matchesRelease(stream, release))
    if (sameRelease.length) eligible = sameRelease
  }
  if (preferences?.sourceOriginId) {
    const sameSource = eligible.filter((stream) => stream.__origin?.id === preferences.sourceOriginId)
    if (sameSource.length) eligible = sameSource
  }
  if (preferences?.cachedOnly) eligible = eligible.filter((stream) => !isUncached(stream))
  const raw = (stream: Stream) => `${stream.name ?? ''} ${stream.title ?? ''} ${stream.behaviorHints?.filename ?? ''}`.toLowerCase()
  if (preferences?.audio && preferences.audio !== 'any') {
    const wantDub = preferences.audio === 'dub'
    const preferred = eligible.filter((stream) => {
      if (stream.__audio) return wantDub ? stream.__audio === 'dub' : stream.__audio === 'sub'
      if (stream.__audioTracks?.some((track) => track.switchUrl)) return true
      return wantDub
        ? /\b(?:dub|dual[ ._-]?audio|english[ ._-]?audio)\b/i.test(raw(stream))
        : !/\b(?:dub|english[ ._-]?audio)\b/i.test(raw(stream))
    })
    if (preferred.length) eligible = preferred
  }
  if (preferences?.codec && preferences.codec !== 'any') {
    const patterns = {
      h264: /\b(?:h\.?264|x264|avc)\b/i,
      h265: /\b(?:h\.?265|x265|hevc)\b/i,
      av1: /\bav1\b/i,
    }
    const preferred = eligible.filter((stream) => patterns[preferences.codec as 'h264' | 'h265' | 'av1'].test(raw(stream)))
    if (preferred.length) eligible = preferred
  }
  return pickBest(eligible, preferences?.quality ?? get(preferredQuality), want, rankOpts(media)) ?? eligible[0]
}

// Resolve a single episode to something downloadable — no player, no mpv. Reuses the same
// resolveStreams+pickBest path as playback, and honours the SAME torrent-source preference:
// a torrent-only pick goes to the local P2P engine under Direct P2P (or with no debrid
// credential at all), and through debrid otherwise. Uses the persisted Media snapshot first so a
// restart or metadata outage cannot block source resolution; old queues fall back to fetch-by-id.
// `source` is the stream the download already saves (chosen by the user, or picked on its first
// run): its fresh twin from this resolve is used, else the saved stream itself.
export async function resolveDownloadUrl(mediaId: number, episode: number, preferences?: DownloadPreferences, forceShaka = false, source?: Stream): Promise<ResolvedDownload> {
  // A download is queued from a page that already owns this Media object, and enqueue() persists a
  // source-complete snapshot before the pump starts. Prefer it: AniList being slow, rate-limited or
  // offline has no bearing on whether the configured source can provide a file. Older queue items
  // without a snapshot still get the network fallback.
  const media = getDownloadedMedia(mediaId) ?? await fetchMediaById(mediaId).catch(() => {
    throw new Error('This download is missing its saved series details. Open the series once, then retry.')
  })
  // A saved source is fetched again even when nothing lists it today (its twin is only preferred).
  const { streams, want, kitsu } = await resolveStreams(media, episode).catch((error) => {
    if (source) return { streams: [] as Stream[], want: undefined, kitsu: undefined }
    throw error
  })
  let all = streams
  // Extensions are a first-class playback source but were never consulted here, so an
  // extension-only setup played episodes fine and then reported "no source found" the moment a
  // download was queued. Fold both extension flavours in exactly like playback does, then put the
  // merged list through the same refine + season gates.
  // A source catalog's own title has its streams from that source: searching every other
  // extension by its title would only add other providers' copies.
  if (!isSourceOrigin(media.catalog?.addonId) && await hasConfiguredExtensions()) {
    let extra: Stream[] = []
    // Bounded: a download is a queued background job and must survive one wedged provider —
    // whatever folded in before the budget expires is what gets considered.
    const EXT_BUDGET_MS = 25_000
    await Promise.race([
      Promise.all([
        extToStreams(media, episode, kitsu, (batch) => { extra = [...extra, ...batch] }),
        resolveOnlineStreams(media, episode).then((s) => { extra = [...extra, ...s] }),
      ]),
      new Promise<void>((resolve) => setTimeout(resolve, EXT_BUDGET_MS)),
    ])
    if (extra.length) {
      let merged = refineStreams(media, [...all, ...extra]).kept
      if (want) merged = verifySeason(merged, want)
      all = merged
    }
  }
  // HLS is a first-class download source. It used to be filtered out and then put back when it
  // was the provider's only option, which handed the tiny playlist to the progressive downloader
  // and reported ~25 KB as a completed episode. The native path now resolves and joins segments.
  const best = source ? findSource(all, source) ?? source : pickDownloadStream(all, media, want, preferences)
  if (!best) throw new Error('No source found to download.')
  const info = describe(best)
  // The saved name follows the release when it has one; otherwise the title/episode. The extension
  // is only ever guessed for an HTTP link — a torrent's real one is known natively and applied there.
  const named = (url?: string, forcedExt?: string) => {
    const ext = forcedExt ?? url?.split('?')[0].match(/\.(mkv|mp4|avi|mov|webm)$/i)?.[1]?.toLowerCase() ?? 'mkv'
    const base = best.behaviorHints?.filename || `${title(media)} - E${episode}`
    if (/\.(?:mkv|mp4|avi|mov|webm|ts)$/i.test(base)) {
      return forcedExt ? base.replace(/\.[^.]+$/, `.${forcedExt}`) : base
    }
    return `${base}.${ext}`
  }
  const common = {
    quality: info.quality ? `${info.quality}p` : undefined,
    infoHash: best.infoHash,
    source: best.__drm ? undefined : savedSource(best),
  }

  if (best.url) {
    if (best.__drm && /(?:\.mpd(?:$|\?)|\/manifest\.mpd(?:$|\?))/i.test(best.url)) {
      const languages = languagesForMedia(media)
      const wantedHeight = preferences?.quality && preferences.quality !== 'any'
        ? Number(preferences.quality)
        : undefined
      const refreshed = await refreshDrmSource(best.__drm, best.url)
      const presentation = preferredDrmPresentation({
        url: best.url,
        audioLang: refreshed.audioLang ?? best.__audioLang,
        subtitles: refreshed.subtitles ?? best.__subtitles,
        audioTracks: refreshed.audioTracks ?? best.__audioTracks,
        preferredAudio: downloadAudioLang(preferences?.audio, languages.audio),
        preferredSub: languages.subtitle,
      })
      const height = Number.isFinite(wantedHeight) ? wantedHeight : undefined
      // Prefer the decrypting downloader when the source advertises a plan and this is not Android:
      // it produces one clear, offline file (no CDM, no persistent licence). The plan URL carries
      // the same audio/height selection the manifest would, so it follows the resolved presentation.
      // `forceShaka` is the licence-refused fallback (the device blob was rejected with a 403).
      if (best.__drm.planUrl && !get(isAndroid) && !forceShaka) {
        // Derive the plan URL from the resolved presentation so it inherits the same `?audio=`
        // selection, then swap `manifest.mpd` for the plan route and add the height/offline hint.
        const planBase = presentation.url.replace(/\/manifest\.[^/?]+/, '/offline-plan')
        return {
          kind: 'drm',
          planUrl: offlineManifestUrl(planBase, height),
          url: offlineManifestUrl(presentation.url, height),
          licenseUrl: best.__drm.licenseUrl ?? '',
          releaseUrl: best.__drm.releaseUrl ?? '',
          drm: best.__drm,
          subtitles: presentation.subtitles,
          audioLang: presentation.audioLang,
          preferredHeight: height,
          sourceOriginId: best.__origin?.id,
          filename: named(best.url, 'mp4'),
          provider: info.provider,
          ...common,
        }
      }
      // Fallback: store the encrypted manifest through Shaka (no plan, or on Android).
      return {
        kind: 'shaka',
        url: offlineManifestUrl(presentation.url, height),
        drm: best.__drm,
        subtitles: presentation.subtitles,
        audioLang: presentation.audioLang,
        preferredHeight: height,
        preferredSubLang: languages.subtitle,
        sourceOriginId: best.__origin?.id,
        filename: named(best.url),
        provider: info.provider,
        ...common,
      }
    }
    const hls = best.__manifest === 'hls' || /\.m3u8(?:[?#&]|$)/i.test(best.url)
    if (hls) {
      const wantedHeight = preferences?.quality && preferences.quality !== 'any'
        ? Number(preferences.quality)
        : info.quality || undefined
      return {
        kind: 'http',
        url: best.url,
        headers: best.__headers,
        hls: true,
        preferredHeight: Number.isFinite(wantedHeight) ? wantedHeight : undefined,
        filename: named(best.url, 'ts'),
        provider: info.provider,
        ...common,
      }
    }
    return { kind: 'http', url: best.url, headers: best.__headers, filename: named(best.url), provider: info.provider, ...common }
  }
  if (best.infoHash) {
    // Same rule as playback (directP2pEnabled): Direct P2P, or no credential to resolve with.
    if (directP2pEnabled()) {
      return {
        kind: 'torrent',
        magnet: best.__magnet ?? `magnet:?xt=urn:btih:${best.infoHash}`,
        filename: named(),
        preferredFilename: best.behaviorHints?.filename,
        episode,
        absoluteEpisode: want?.abs,
        season: want?.season,
        provider: info.provider,
        ...common,
      }
    }
    const p = get(debridProvider)
    const url = await resolveHash(p, get(debridKey), best.__magnet ?? best.infoHash, {
      want: { episode, abs: want?.abs, season: want?.season, filename: best.behaviorHints?.filename },
    })
    if (!url) throw new Error(`${providerName(p)} returned no link for that source.`)
    return { kind: 'http', url, filename: named(url), provider: providerName(p), ...common }
  }
  throw new Error('That source has no downloadable link.')
}
