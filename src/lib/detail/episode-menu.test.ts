import { describe, expect, it } from 'vitest'
import { episodeMenuRows, type EpisodeMenuState } from './episode-menu'

const base: EpisodeMenuState = { watched: false, resumeAt: 0, offline: false, queue: false, download: 'queue', linkable: false }
const ids = (state: Partial<EpisodeMenuState>) => episodeMenuRows({ ...base, ...state }).map((group) => group.map((row) => row.id))

describe('episodeMenuRows', () => {
  it('offers play, the source picker, mark watched and download for a new episode', () => {
    expect(ids({})).toEqual([['play', 'source'], ['watched'], ['download']])
  })
  it('resumes from the saved spot and offers to clear it', () => {
    expect(episodeMenuRows({ ...base, resumeAt: 754 })[0][0].label).toContain('12:34')
    expect(ids({ resumeAt: 754 })[1]).toEqual(['watched', 'clear'])
  })
  it('offers mark unwatched once the episode is watched', () => {
    expect(ids({ watched: true })[1]).toEqual(['unwatched'])
  })
  it('drops the source picker offline and opens Downloads for a saved episode', () => {
    expect(ids({ offline: true, download: 'manage' })).toEqual([['play'], ['watched'], ['downloads']])
  })
  it('adds the queue and the link when they apply', () => {
    expect(ids({ queue: true, linkable: true })).toEqual([['play', 'source'], ['watched'], ['queue', 'download'], ['link']])
  })
})
