import { get } from 'svelte/store'
import { describe, expect, it } from 'vitest'
import type { Media } from '$lib/anilist/types'
import { manualProgressOverrides, recordProgress, setLocalProgress } from './history'

describe('a watched count set by hand', () => {
  const media = { id: 41, title: { romaji: 'Example' }, format: 'TV', episodes: 12 } as Media

  it('stands until a later watch passes it', () => {
    setLocalProgress(media, 4)
    recordProgress(media, 3)
    expect(get(manualProgressOverrides)[41]).toBe(4)
    recordProgress(media, 6)
    expect(get(manualProgressOverrides)[41]).toBe(6)
  })
})
