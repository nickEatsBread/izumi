import type { Media } from '$lib/anilist/types'

/**
 * Identity of the DISCUSSION, not of the object that carried it. `nowPlaying`/`nowPlayingMedia` are
 * replaced wholesale on every source change — "Change source", and above all the recovery watchdog
 * cycling through releases that fail to start — and Svelte 5 props are lazy getters, so every
 * consumer effect re-runs on each of those. Keyed on ids + episode, a re-run is a cache hit.
 */
export const discussionKey = (media: Media, episode: number | null | undefined) =>
  `${media.id}:${media.idMal ?? ''}:${episode ?? ''}`
