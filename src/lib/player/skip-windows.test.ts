import { describe, expect, it } from 'vitest'
import type { Segment } from '$lib/stremio/aniskip'
import { toSkipWindows } from './skip-windows'

describe('skip windows', () => {
  it('keeps the opening and the ending, each as a window on the timeline', () => {
    const segments: Segment[] = [
      { start: 0, end: 85.5, type: 'op', label: 'Opening' },
      { start: 1370.25, end: 1439, type: 'ed', label: 'Ending' },
    ]
    expect(toSkipWindows(segments)).toEqual([{ kind: 'op', start: 0, end: 85.5 }, { kind: 'ed', start: 1370.25, end: 1439 }])
  })

  it('leaves a recap or a preview out, and is empty when the episode has none', () => {
    const segments: Segment[] = [{ start: 0, end: 20, type: 'recap', label: 'Recap' }, { start: 1400, end: 1430, type: 'preview', label: 'Preview' }]
    expect(toSkipWindows(segments)).toEqual([])
    expect(toSkipWindows([])).toEqual([])
  })
})
