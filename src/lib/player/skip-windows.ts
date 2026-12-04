import { writable } from 'svelte/store'

/** The opening and the ending of the episode being played, as windows on its timeline. The player
 *  sets them for whatever reports on playback: today a plugin's `player.status`. Empty between
 *  episodes, and empty for a video that has no skip times. */
export interface SkipWindow { kind: 'op' | 'ed'; start: number; end: number }

export const skipWindows = writable<SkipWindow[]>([])

/** Only an opening or an ending counts: a recap or a preview is nobody's song. */
export function toSkipWindows(segments: readonly { start: number; end: number; type: string }[]): SkipWindow[] {
  return segments.flatMap((segment) => (segment.type === 'op' || segment.type === 'ed' ? [{ kind: segment.type, start: segment.start, end: segment.end }] : []))
}
