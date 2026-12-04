export type HotkeyScope = 'Global' | 'Home' | 'Player'
export type HotkeyId =
  | 'globalSearch'
  | 'globalOpenFile'
  | 'homeNextCatalog'
  | 'homePreviousCatalog'
  | 'playerPlayPause'
  | 'playerClose'
  | 'playerHoldSpeed'
  | 'playerFrameBack'
  | 'playerFrameForward'
  | 'playerSeekBack'
  | 'playerSeekForward'
  | 'playerPreviousChapter'
  | 'playerNextChapter'
  | 'playerSkipSegment'
  | 'playerVolumeUp'
  | 'playerVolumeDown'
  | 'playerMute'
  | 'playerFullscreen'
  | 'playerNextEpisode'
  | 'playerPreviousEpisode'
  | 'playerScreenshot'
  | 'playerBookmark'
  | 'playerSubtitleCycle'
  | 'playerSubDelayDown'
  | 'playerSubDelayUp'
  | 'playerStats'
  | 'playerGif'
  | 'playerClip'
  | 'playerSleep'
  | 'playerLoopA'
  | 'playerLoopB'
  | 'playerLoopClear'

export type HotkeyDefinition = {
  id: HotkeyId
  scope: HotkeyScope
  group: string
  label: string
  description: string
  defaultBinding: string
}

export const HOTKEYS: HotkeyDefinition[] = [
  { id: 'globalSearch', scope: 'Global', group: 'Navigation', label: 'Quick search', description: 'Open the quick-search overlay from anywhere.', defaultBinding: 'ctrl+k' },
  { id: 'globalOpenFile', scope: 'Global', group: 'Navigation', label: 'Open a file or link', description: 'Play a video from this device, add subtitle or audio files, or stream a magnet link.', defaultBinding: 'ctrl+o' },
  { id: 'homeNextCatalog', scope: 'Home', group: 'Catalog platforms', label: 'Next platform', description: 'Switch to the next enabled catalog platform on Home.', defaultBinding: 'ctrl+Tab' },
  { id: 'homePreviousCatalog', scope: 'Home', group: 'Catalog platforms', label: 'Previous platform', description: 'Switch to the previous enabled catalog platform on Home.', defaultBinding: 'ctrl+shift+Tab' },
  { id: 'playerPlayPause', scope: 'Player', group: 'Playback', label: 'Play / pause', description: 'Toggle playback.', defaultBinding: 'Space' },
  { id: 'playerClose', scope: 'Player', group: 'Playback', label: 'Exit fullscreen', description: 'Leave fullscreen playback.', defaultBinding: 'Escape' },
  { id: 'playerHoldSpeed', scope: 'Player', group: 'Playback', label: 'Hold for 2× speed', description: 'Play at twice the speed while this key is held, then return to your own speed.', defaultBinding: 'shift' },
  { id: 'playerFullscreen', scope: 'Player', group: 'Playback', label: 'Toggle fullscreen', description: 'Enter or leave fullscreen.', defaultBinding: 'f' },
  { id: 'playerMute', scope: 'Player', group: 'Playback', label: 'Toggle mute', description: 'Mute or restore player audio.', defaultBinding: 'm' },
  { id: 'playerScreenshot', scope: 'Player', group: 'Playback', label: 'Screenshot', description: 'Save the current frame to Pictures/izumi.', defaultBinding: 'p' },
  { id: 'playerBookmark', scope: 'Player', group: 'Tools', label: 'Save scene bookmark', description: 'Save this exact moment, subtitle line, and episode.', defaultBinding: 'k' },
  { id: 'playerStats', scope: 'Player', group: 'Tools', label: 'Stats overlay', description: 'Show or hide live playback diagnostics.', defaultBinding: 'i' },
  { id: 'playerGif', scope: 'Player', group: 'Tools', label: 'Record GIF', description: 'Start or stop a GIF recording.', defaultBinding: 'o' },
  { id: 'playerClip', scope: 'Player', group: 'Tools', label: 'Save recent clip', description: 'Save the previous 30 seconds as MP4.', defaultBinding: 'c' },
  { id: 'playerSleep', scope: 'Player', group: 'Tools', label: 'Sleep after episode', description: 'Stop autoplay when this episode ends.', defaultBinding: 'l' },
  { id: 'playerLoopA', scope: 'Player', group: 'Tools', label: 'Set loop A', description: 'Set the A/B loop start.', defaultBinding: '[' },
  { id: 'playerLoopB', scope: 'Player', group: 'Tools', label: 'Set loop B', description: 'Set the A/B loop end.', defaultBinding: ']' },
  { id: 'playerLoopClear', scope: 'Player', group: 'Tools', label: 'Clear A/B loop', description: 'Disable the active A/B loop.', defaultBinding: '\\' },
  { id: 'playerSeekBack', scope: 'Player', group: 'Seeking', label: 'Seek back', description: 'Seek by the configured player step.', defaultBinding: 'ArrowLeft' },
  { id: 'playerSeekForward', scope: 'Player', group: 'Seeking', label: 'Seek forward', description: 'Seek by the configured player step.', defaultBinding: 'ArrowRight' },
  { id: 'playerPreviousChapter', scope: 'Player', group: 'Seeking', label: 'Previous chapter', description: 'Restart this chapter, or jump back a chapter if it just started.', defaultBinding: 'PageUp' },
  { id: 'playerNextChapter', scope: 'Player', group: 'Seeking', label: 'Next chapter', description: 'Jump to the start of the next chapter.', defaultBinding: 'PageDown' },
  { id: 'playerFrameBack', scope: 'Player', group: 'Seeking', label: 'Step back one frame', description: 'Pause and go back one frame.', defaultBinding: ',' },
  { id: 'playerFrameForward', scope: 'Player', group: 'Seeking', label: 'Step forward one frame', description: 'Pause and advance one frame.', defaultBinding: '.' },
  { id: 'playerSkipSegment', scope: 'Player', group: 'Seeking', label: 'Skip opening / ending', description: 'Skip the opening, ending, recap or preview playing now.', defaultBinding: 'Enter' },
  { id: 'playerVolumeUp', scope: 'Player', group: 'Audio', label: 'Volume up', description: 'Raise volume five points.', defaultBinding: 'ArrowUp' },
  { id: 'playerVolumeDown', scope: 'Player', group: 'Audio', label: 'Volume down', description: 'Lower volume five points.', defaultBinding: 'ArrowDown' },
  { id: 'playerSubtitleCycle', scope: 'Player', group: 'Subtitles', label: 'Cycle subtitles', description: 'Select the next subtitle track.', defaultBinding: 's' },
  { id: 'playerSubDelayDown', scope: 'Player', group: 'Subtitles', label: 'Subtitle earlier', description: 'Shift subtitles earlier by 0.1 seconds.', defaultBinding: 'z' },
  { id: 'playerSubDelayUp', scope: 'Player', group: 'Subtitles', label: 'Subtitle later', description: 'Shift subtitles later by 0.1 seconds.', defaultBinding: 'x' },
  { id: 'playerNextEpisode', scope: 'Player', group: 'Episodes', label: 'Next episode', description: 'Play the next available episode.', defaultBinding: 'n' },
  { id: 'playerPreviousEpisode', scope: 'Player', group: 'Episodes', label: 'Previous episode', description: 'Play the previous episode.', defaultBinding: 'b' },
]

const definitions = Object.fromEntries(HOTKEYS.map((hotkey) => [hotkey.id, hotkey])) as Record<HotkeyId, HotkeyDefinition>

const MODIFIER_BINDINGS: Record<string, string> = { Shift: 'shift', Control: 'ctrl', Alt: 'alt', Meta: 'meta' }

export function eventToBinding(event: KeyboardEvent) {
  // A held modifier is a binding of its own: hold-for-2× ships on Shift. It is read from the key,
  // not the modifier flags, because the keyup of Shift reports shiftKey as false.
  if (isModifierOnly(event)) return MODIFIER_BINDINGS[event.key]
  const modifiers: string[] = []
  let key = event.key
  const letter = key.length === 1 && /[a-z]/i.test(key)
  if (event.ctrlKey) modifiers.push('ctrl')
  if (event.shiftKey && !letter) modifiers.push('shift')
  if (event.altKey) modifiers.push('alt')
  if (event.metaKey) modifiers.push('meta')
  if (key === ' ') key = 'Space'
  if (letter) key = key.toLowerCase()
  return [...modifiers, key].join('+')
}

export function isModifierOnly(event: KeyboardEvent) {
  return ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)
}

export function effectiveBinding(id: HotkeyId, overrides: Record<string, string>, macOS = false) {
  if (overrides[id]) return overrides[id]
  // Command is the conventional application-shortcut modifier on macOS. Keep Ctrl+K and Ctrl+O as
  // the Windows/Linux defaults and continue to honour an explicit user override on every platform.
  if (macOS && id === 'globalSearch') return 'meta+k'
  if (macOS && id === 'globalOpenFile') return 'meta+o'
  return definitions[id].defaultBinding
}

export function findHotkey(event: KeyboardEvent, overrides: Record<string, string>, scope: HotkeyScope, macOS = false) {
  const binding = eventToBinding(event)
  return HOTKEYS.find((hotkey) => hotkey.scope === scope && effectiveBinding(hotkey.id, overrides, macOS) === binding)?.id ?? null
}

export function conflictingHotkey(id: HotkeyId, binding: string, overrides: Record<string, string>, macOS = false) {
  const source = definitions[id]
  return HOTKEYS.find((hotkey) =>
    hotkey.id !== id
    && hotkey.scope === source.scope
    && effectiveBinding(hotkey.id, overrides, macOS) === binding,
  ) ?? null
}

export function displayBinding(binding: string, macOS = false) {
  const labels: Record<string, string> = {
    ctrl: 'Ctrl', shift: 'Shift', alt: 'Alt', meta: macOS ? '⌘' : 'Meta',
    ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
    PageUp: 'Page Up', PageDown: 'Page Down',
  }
  return binding.split('+').map((part) => labels[part] ?? (part.length === 1 ? part.toUpperCase() : part)).join(' + ')
}

export function isTypingTarget(target: EventTarget | null) {
  const element = target as HTMLElement | null
  return !!element && (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)
    || element.isContentEditable
    || ['textbox', 'searchbox', 'combobox'].includes(element.getAttribute('role') ?? '')
  )
}

export interface PlayerHotkeyContext { oskOpen: boolean; layerOpen: boolean }

/** Whether the desktop player may treat this keydown as one of its hotkeys. False for synthetic keys
 *  (`!isTrusted`: the controller translator's keys, the subtitle editor's re-dispatched arrows, the
 *  Android TV Back bridge; the player takes pad input only through `gamepad-input`), while the
 *  on-screen keyboard or a nav layer is open, and for a key typed into a text field. Unlike
 *  isTypingTarget it never throws on a window target. */
export function playerHotkeyEligible(event: KeyboardEvent, context: PlayerHotkeyContext): boolean {
  if (!event.isTrusted) return false
  if (context.oskOpen || context.layerOpen) return false
  const target = event.target
  if (typeof Element !== 'undefined' && target instanceof Element && isTypingTarget(target)) return false
  return true
}
