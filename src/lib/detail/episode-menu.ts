// The rows of an episode's menu (a right-click or hold on desktop, the options sheet under a
// controller), picked from the episode's state. EpisodeList turns each id into its action. Groups
// are drawn with a divider (desktop) or as separate sheet groups between them.
import { formatChapterTime } from '$lib/player/chapters'
import { m } from '$lib/paraglide/messages.js'

export type EpisodeMenuId = 'play' | 'source' | 'watched' | 'unwatched' | 'clear' | 'queue' | 'download' | 'downloads' | 'link'

export interface EpisodeMenuState {
  /** The watched count reaches this episode. */
  watched: boolean
  /** Seconds in where play picks the episode up again; 0 when it starts from the top. */
  resumeAt: number
  offline: boolean
  /** The episode queue is on (Settings). */
  queue: boolean
  /** What the episode's download button would do: queue it, or open Downloads. */
  download: 'queue' | 'manage'
  /** The title has an AniList id for a link to name. */
  linkable: boolean
}

export interface EpisodeMenuRow { id: EpisodeMenuId; label: string }

export function episodeMenuRows(state: EpisodeMenuState): EpisodeMenuRow[][] {
  return [
    [
      { id: 'play', label: state.resumeAt > 0 ? m.episode_menu_resume({ time: formatChapterTime(state.resumeAt) }) : m.episode_menu_play() },
      ...(state.offline ? [] : [{ id: 'source' as const, label: m.episode_menu_source() }]),
    ],
    [
      state.watched ? { id: 'unwatched', label: m.episode_menu_unwatched() } : { id: 'watched', label: m.episode_menu_watched() },
      ...(state.resumeAt > 0 ? [{ id: 'clear' as const, label: m.episode_menu_clear() }] : []),
    ],
    [
      ...(state.queue ? [{ id: 'queue' as const, label: m.episode_menu_queue() }] : []),
      state.download === 'queue' ? { id: 'download', label: m.episode_menu_download() } : { id: 'downloads', label: m.episode_menu_downloads() },
    ],
    ...(state.linkable ? [[{ id: 'link' as const, label: m.episode_menu_link() }]] : []),
  ]
}
