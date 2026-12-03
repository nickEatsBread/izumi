import { addPluginListener, invoke, type PluginListener } from '@tauri-apps/api/core'
import { get, writable, type Readable } from 'svelte/store'
import {
  audioExclusive,
  audioOutputDevice,
  audioOutputMode,
  audioPassthroughAc3,
  audioPassthroughEac3,
  audioPassthroughTruehd,
  audioPassthroughDts,
  audioPassthroughDtsHd,
  audioProcessing,
  dolbyVisionOutputMode,
  rawMpvOptions,
  videoQualityPreset,
  type AudioOutputMode,
  type DolbyVisionOutputMode,
} from '$lib/settings/ui'
import { userFilterChains } from './quality'

export type CapabilityConfidence = 'reported' | 'inferred' | 'unknown'

export interface DolbyCapabilities {
  platform: string
  engine: string
  mpvVersion: string
  ffmpegVersion: string
  libplaceboVersion: string
  audioConfidence: CapabilityConfidence
  audio: {
    ac3: boolean
    eac3: boolean
    eac3Joc: boolean
    truehd: boolean
    mat: boolean
    dts: boolean
    dtsHd: boolean
    dtsHdMa: boolean
    dtsX: boolean
  }
  audioDevices: { id: string; name: string; encodings?: string[]; selectable?: boolean }[]
  receiverDetected: boolean
  recommendedAudioDevice: string
  displays: {
    id: string
    name: string
    connection: string
    hdrSupported: boolean | null
    hdrEnabled: boolean | null
    bitsPerColor: number | null
    maxLuminance?: number | null
    source: 'os' | 'driver' | 'inferred'
  }[]
  video: {
    hdr10Display: boolean
    hdr10PlusDisplay: boolean
    hlgDisplay: boolean
    dolbyVisionDisplay: boolean
    dolbyVisionDecoder: boolean
    dolbyVisionNativePath: boolean
    hdr10PlusNativePath: boolean
    hlgNativePath: boolean
    nativeHdrType: string
    dolbyVisionAwareRenderer: boolean
  }
  codecs: {
    dolbyVisionProfiles: string[]
    hevcMain10: boolean
    av1Main10: boolean
    vp9Profile2: boolean
    currentCodecString: string
    currentSupported: boolean | null
    currentReason: string
  }
  current: {
    ao: string
    vo: string
    audioDevice: string
    audioCodec: string
    audioFormat: string
    videoFormat: string
    videoProfile: string
    videoPrimaries: string
    videoTransfer: string
    videoTargetPrimaries: string
    videoTargetTransfer: string
    dolbyVisionProfile: string
    dolbyVisionLevel: string
  }
  limitations: string[]
}

export const UNKNOWN_DOLBY_CAPABILITIES: DolbyCapabilities = {
  platform: 'unknown',
  engine: 'unknown',
  mpvVersion: '',
  ffmpegVersion: '',
  libplaceboVersion: '',
  audioConfidence: 'unknown',
  audio: {
    ac3: false, eac3: false, eac3Joc: false, truehd: false, mat: false,
    dts: false, dtsHd: false, dtsHdMa: false, dtsX: false,
  },
  audioDevices: [],
  receiverDetected: false,
  recommendedAudioDevice: '',
  displays: [],
  video: {
    hdr10Display: false,
    hdr10PlusDisplay: false,
    hlgDisplay: false,
    dolbyVisionDisplay: false,
    dolbyVisionDecoder: false,
    dolbyVisionNativePath: false,
    hdr10PlusNativePath: false,
    hlgNativePath: false,
    nativeHdrType: '',
    dolbyVisionAwareRenderer: false,
  },
  codecs: {
    dolbyVisionProfiles: [], hevcMain10: false, av1Main10: false, vp9Profile2: false,
    currentCodecString: '', currentSupported: null, currentReason: '',
  },
  current: {
    ao: '', vo: '', audioDevice: '', audioCodec: '', audioFormat: '',
    videoFormat: '', videoProfile: '', videoPrimaries: '', videoTransfer: '',
    videoTargetPrimaries: '', videoTargetTransfer: '', dolbyVisionProfile: '', dolbyVisionLevel: '',
  },
  limitations: ['Playback capabilities have not been probed yet.'],
}

export const dolbyCapabilities = writable<DolbyCapabilities>(UNKNOWN_DOLBY_CAPABILITIES)
export const dolbyCapabilityError = writable('')

export interface AudioOutputSettings {
  mode: AudioOutputMode
  device: string
  exclusive: boolean
  ac3: boolean
  eac3: boolean
  truehd: boolean
  dts: boolean
  dtsHd: boolean
  hasAudioFilter: boolean
  playbackSpeed: number
}

export interface AudioPassthroughDecision {
  codecs: string[]
  blockedBy: string[]
  opts: [string, string][]
}

/** Resolve the user-facing transport into mpv options. Optical is intentionally restricted to
 * AC-3 and DTS core; E-AC3/TrueHD/DTS-HD need a suitable HDMI path. Auto is conservative when a platform cannot report the
 * routed sink — users can explicitly select HDMI after verifying their receiver. */
export function resolveAudioPassthrough(
  settings: AudioOutputSettings,
  capabilities: DolbyCapabilities = UNKNOWN_DOLBY_CAPABILITIES,
): AudioPassthroughDecision {
  const blockedBy: string[] = []
  if (settings.mode === 'pcm') blockedBy.push('PCM output selected')
  if (settings.hasAudioFilter) blockedBy.push('audio processing/filter is active')
  if (Math.abs(settings.playbackSpeed - 1) > 0.001) blockedBy.push('playback speed is not 1×')

  let codecs: string[] = []
  if (!blockedBy.length) {
    if (settings.mode === 'optical') {
      if (settings.ac3) codecs.push('ac3')
      if (settings.dts) codecs.push('dts')
    } else if (settings.mode === 'hdmi') {
      if (settings.ac3) codecs.push('ac3')
      if (settings.eac3) codecs.push('eac3')
      if (settings.truehd) codecs.push('truehd')
      // mpv's dts-hd selector covers DTS-HD MA and preserves DTS:X carried by its extension.
      if (settings.dtsHd) codecs.push('dts-hd')
      else if (settings.dts) codecs.push('dts')
    } else if (settings.mode === 'auto') {
      if (capabilities.audioConfidence === 'unknown') {
        blockedBy.push('the routed device did not report encoded-audio support')
      } else {
        if (settings.ac3 && capabilities.audio.ac3) codecs.push('ac3')
        if (settings.eac3 && (capabilities.audio.eac3 || capabilities.audio.eac3Joc)) codecs.push('eac3')
        // MAT can carry PCM/object audio as well as TrueHD. A MAT-only route report does not
        // establish that this backend can send TrueHD; require the actual encoded format.
        if (settings.truehd && capabilities.audio.truehd) codecs.push('truehd')
        if (settings.dtsHd && (capabilities.audio.dtsHd || capabilities.audio.dtsHdMa)) {
          codecs.push('dts-hd')
        } else if (settings.dts && capabilities.audio.dts) {
          codecs.push('dts')
        }
      }
    }
  }
  if (!codecs.length && !blockedBy.length) blockedBy.push('no compatible passthrough codecs selected')

  const enabled = codecs.length > 0
  return {
    codecs,
    blockedBy,
    opts: [
      ['audio-device', settings.device.trim() || 'auto'],
      ['audio-exclusive', enabled && settings.exclusive ? 'yes' : 'no'],
      ['audio-spdif', enabled ? codecs.join(',') : ''],
    ],
  }
}

let runtimePlaybackSpeed = 1

/** Encoded IEC-61937 frames cannot be time-stretched. Disable passthrough before leaving 1× and
 * restore the selected policy only after returning to 1×. Player command wrappers await this so
 * an Atmos bitstream is never briefly fed through mpv's speed filter. Only a speed change that
 * flips the passthrough decision pushes anything: PCM output (the default), Auto without an
 * encoded route and every other blocked state leave the output alone, so the speed command goes
 * out without waiting on IPC. It still waits for a push already queued, whose decision the new
 * speed relies on. */
export async function setDolbyPlaybackSpeed(speed: number): Promise<void> {
  const normalized = Number.isFinite(speed) && speed > 0 ? speed : 1
  if (Math.abs(normalized - runtimePlaybackSpeed) <= 0.001) return pushTail
  const before = passthroughOpts()
  runtimePlaybackSpeed = normalized
  if (passthroughOpts() === before) return pushTail
  await applyDolbySettings()
}

function passthroughOpts(): string {
  return JSON.stringify(resolveAudioPassthrough(currentAudioSettings(), get(dolbyCapabilities)).opts)
}

/** Complete option set so switching modes also clears the target primaries/transfer from the
 * preceding mode. mpv/libplacebo consumes Dolby Vision RPU metadata; these modes describe the
 * display signal Izumi asks it to produce, not Dolby certification. */
export function dolbyVisionOpts(mode: DolbyVisionOutputMode): [string, string][] {
  if (mode === 'hdr10') {
    return [
      ['target-colorspace-hint', 'yes'],
      ['target-colorspace-hint-mode', 'source-dynamic'],
      ['target-prim', 'bt.2020'],
      ['target-trc', 'pq'],
      ['target-peak', '1000'],
    ]
  }
  if (mode === 'sdr') {
    return [
      ['target-colorspace-hint', 'yes'],
      ['target-colorspace-hint-mode', 'source-dynamic'],
      ['target-prim', 'bt.709'],
      ['target-trc', 'bt.1886'],
      ['target-peak', '203'],
    ]
  }
  return [
    ['target-colorspace-hint', 'auto'],
    ['target-colorspace-hint-mode', 'source-dynamic'],
    ['target-prim', 'auto'],
    ['target-trc', 'auto'],
    ['target-peak', 'auto'],
  ]
}

function currentAudioSettings(): AudioOutputSettings {
  const userFilters = userFilterChains(get(videoQualityPreset), get(rawMpvOptions))
  return {
    mode: get(audioOutputMode),
    device: get(audioOutputDevice),
    exclusive: get(audioExclusive),
    ac3: get(audioPassthroughAc3),
    eac3: get(audioPassthroughEac3),
    truehd: get(audioPassthroughTruehd),
    dts: get(audioPassthroughDts),
    dtsHd: get(audioPassthroughDtsHd),
    hasAudioFilter: get(audioProcessing) !== 'off' || !!userFilters.af,
    playbackSpeed: runtimePlaybackSpeed,
  }
}

/** The command that applied the last push. Android has no `player_set_dolby_opts`, so trying it
 * first there costs a failing IPC round trip on every push, which a passthrough user's hold
 * waits on before 2× starts. */
let dolbyBackend: 'player' | 'plugin' | undefined

async function pushDolbyOpts(opts: [string, string][], reload: boolean): Promise<void> {
  if (dolbyBackend !== 'plugin') {
    try {
      await invoke('player_set_dolby_opts', { opts, reload })
      dolbyBackend = 'player'
      return
    } catch {
      // Not the desktop player: fall through to the Android plugin.
    }
  }
  try {
    await invoke('plugin:mpv|mpv_set_dolby_opts', {
      payload: { opts: opts.map(([key, value]) => ({ key, value })), reload },
    })
    dolbyBackend = 'plugin'
  } catch {}
}

let pushTail: Promise<void> = Promise.resolve()

/** Push the complete output policy. Pushes run one at a time and each resolves its decision
 * when its turn comes, so a hold's 2× push still in flight can never land after the release's
 * 1× push and leave passthrough off. mpv already reopens the audio output when the device,
 * exclusive mode or encoded formats really change, and re-setting an unchanged value is a no-op,
 * so a push never drops audio by itself. `reload` forces the reopen anyway: only a re-detected
 * route or an explicit Recheck asks for it, to retry an encoded open that failed before. */
export function applyDolbySettings(
  { reload = false }: { reload?: boolean } = {},
): Promise<AudioPassthroughDecision> {
  const turn = pushTail.then(async () => {
    const decision = resolveAudioPassthrough(currentAudioSettings(), get(dolbyCapabilities))
    await pushDolbyOpts([...decision.opts, ...dolbyVisionOpts(get(dolbyVisionOutputMode))], reload)
    return decision
  })
  pushTail = turn.then(() => undefined, () => undefined)
  return turn
}

function normalizeCapabilities(value: Partial<DolbyCapabilities> | null | undefined): DolbyCapabilities {
  return {
    ...UNKNOWN_DOLBY_CAPABILITIES,
    ...value,
    audio: { ...UNKNOWN_DOLBY_CAPABILITIES.audio, ...value?.audio },
    video: { ...UNKNOWN_DOLBY_CAPABILITIES.video, ...value?.video },
    codecs: {
      ...UNKNOWN_DOLBY_CAPABILITIES.codecs,
      ...value?.codecs,
      dolbyVisionProfiles: Array.isArray(value?.codecs?.dolbyVisionProfiles)
        ? value.codecs.dolbyVisionProfiles : [],
    },
    current: { ...UNKNOWN_DOLBY_CAPABILITIES.current, ...value?.current },
    audioDevices: Array.isArray(value?.audioDevices) ? value.audioDevices : [],
    displays: Array.isArray(value?.displays) ? value.displays : [],
    limitations: Array.isArray(value?.limitations) ? value.limitations : [],
  }
}

export async function refreshDolbyCapabilities(): Promise<DolbyCapabilities> {
  try {
    let value: DolbyCapabilities
    try {
      value = await invoke<DolbyCapabilities>('player_dolby_capabilities')
    } catch {
      value = await invoke<DolbyCapabilities>('plugin:mpv|mpv_dolby_capabilities')
    }
    const normalized = normalizeCapabilities(value)
    dolbyCapabilities.set(normalized)
    dolbyCapabilityError.set('')
    return normalized
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    dolbyCapabilityError.set(message)
    // A failed re-probe must not keep a disconnected receiver's formats enabled in Auto.
    const unknownRoute = {
      ...get(dolbyCapabilities),
      audioConfidence: 'unknown' as const,
      audio: { ...UNKNOWN_DOLBY_CAPABILITIES.audio },
      audioDevices: [], receiverDetected: false, recommendedAudioDevice: '',
    }
    dolbyCapabilities.set(unknownRoute)
    return unknownRoute
  }
}

let started = false
let androidRouteListener: PluginListener | undefined
/** Probe first so Auto never enables a codec from a filename guess, then keep the complete output
 * policy synchronized. The Android plugin emits another probe request when the routed device
 * changes. The probe is not free (it walks the audio routes, and rebuilds MediaCodecList on the
 * Android UI thread), so between those requests it repeats only while `active`: a player is live,
 * whose output fields the poll refreshes and the only time a re-detected route can be acted on. A
 * player starting probes once more, so a route change since the last probe is caught at the moment
 * it matters. Only a re-detected route and an explicit Recheck reopen the audio output; a settings
 * change relies on mpv's own reopen. Returns the teardown. */
export function startDolbySync(active: Readable<boolean>): () => void {
  if (started) return () => {}
  started = true
  void refreshDolbyCapabilities().then(() => applyDolbySettings())
  let first = true
  const stores = [
    audioOutputMode, audioOutputDevice, audioExclusive,
    audioPassthroughAc3, audioPassthroughEac3, audioPassthroughTruehd,
    audioPassthroughDts, audioPassthroughDtsHd,
    audioProcessing, videoQualityPreset, rawMpvOptions, dolbyVisionOutputMode,
  ]
  const unsubscribers = stores.map((store) => store.subscribe(() => {
    if (!first) void applyDolbySettings()
  }))
  first = false
  const poll = async () => {
    // In the background (screen off, another app in front) nothing it could learn can be acted on.
    // The route-change listener below still catches a device change once the app is visible again.
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
    const before = get(dolbyCapabilities)
    const after = await refreshDolbyCapabilities()
    if (before.audioConfidence !== after.audioConfidence
      || JSON.stringify(before.audio) !== JSON.stringify(after.audio)) {
      await applyDolbySettings({ reload: true })
    }
  }
  let timer: number | undefined
  // The store's first reading is not an edge: the probe above has just run.
  let wasActive: boolean | undefined
  unsubscribers.push(active.subscribe(($active) => {
    const rising = wasActive === false && $active
    wasActive = $active
    // No clock at all while nothing plays: the wake-up itself is what a battery pays for.
    if ($active && timer == null && typeof window !== 'undefined') timer = window.setInterval(poll, 10_000)
    if (!$active && timer != null) { window.clearInterval(timer); timer = undefined }
    if (rising) void refreshDolbyCapabilities().then(() => applyDolbySettings())
  }))
  if (typeof window !== 'undefined' && !androidRouteListener) {
    void addPluginListener<{ reason?: string }>('mpv', 'dolby', async (event) => {
      const capabilities = await refreshDolbyCapabilities()
      dolbyCapabilities.set(capabilities)
      // The native HDR/audio path asks for a re-probe too when it starts, falls back or is
      // unavailable, just as mpv opens the file; only a routed-device change needs the reopen.
      await applyDolbySettings({ reload: event?.reason === 'audio-route-changed' })
    }).then((listener) => { androidRouteListener = listener }).catch(() => {})
  }
  return () => {
    for (const unsubscribe of unsubscribers) unsubscribe()
    if (timer != null) window.clearInterval(timer)
    const listener = androidRouteListener
    androidRouteListener = undefined
    void listener?.unregister().catch(() => {})
    started = false
  }
}

export type DolbyAudioOutput = 'pcm' | 'ac3' | 'eac3' | 'truehd' | 'dts' | 'dts-hd' | 'unknown'
export type DolbyVideoOutput = 'sdr' | 'hlg' | 'hdr10' | 'hdr10-plus' | 'dolby-vision' | 'unknown'

export function classifyAudioOutput(current: DolbyCapabilities['current']): DolbyAudioOutput {
  // This is audio-out-params/format, not the source codec or decoder format. Missing output
  // evidence must stay unknown, including while the audio device is being reopened.
  const value = current.audioFormat.trim().toLowerCase()
  if (/^spdif-dts-?hd$/.test(value)) return 'dts-hd'
  if (value === 'spdif-dts') return 'dts'
  if (value === 'spdif-truehd') return 'truehd'
  if (value === 'spdif-eac3') return 'eac3'
  if (value === 'spdif-ac3') return 'ac3'
  // Media3 exposes the source MIME but not whether its internal AudioSink opened an encoded or
  // PCM AudioTrack. Leave this unknown; only the receiver or an explicit sink callback can prove
  // passthrough. libmpv's Android path still reports spdif-* above when it is encoded.
  if (/audiotrack/i.test(current.ao) && /^audio\//i.test(current.audioFormat)) return 'unknown'
  if (/^(?:u8|s16|s32|s64|float|double)p?$/.test(value)) return 'pcm'
  return 'unknown'
}

export function classifyVideoOutput(
  current: DolbyCapabilities['current'],
  nativeHdrPath: boolean | string = false,
): DolbyVideoOutput {
  if (nativeHdrPath === 'hdr10-plus' && /pq|smpte2084/i.test(current.videoTransfer)) return 'hdr10-plus'
  if (nativeHdrPath === 'hlg' && /arib-std-b67|\bhlg\b/i.test(current.videoTransfer)) return 'hlg'
  if ((nativeHdrPath === true || nativeHdrPath === 'dolby-vision')
    && /dolby|dovi|dvhe/i.test(`${current.videoFormat} ${current.videoProfile}`)) {
    return 'dolby-vision'
  }
  // An HDR source can be tone-mapped to SDR. Only the VO target describes rendered output;
  // neither decoder parameters nor the requested target options establish the actual target.
  if (/arib-std-b67|\bhlg\b/i.test(current.videoTargetTransfer)) return 'hlg'
  if (/pq|smpte2084/i.test(current.videoTargetTransfer) && /2020/i.test(current.videoTargetPrimaries)) return 'hdr10'
  if (/^(?:bt\.1886|srgb|gamma(?:1\.8|2\.0|2\.2|2\.4|2\.6|2\.8)|bt\.709)$/i.test(current.videoTargetTransfer)) return 'sdr'
  return 'unknown'
}
