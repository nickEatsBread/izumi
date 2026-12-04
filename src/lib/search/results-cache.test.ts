import { describe, expect, it, vi } from 'vitest'

// A plain store stands in for the setting, so the test says when 18+ titles go off.
const mocks = vi.hoisted(() => {
  const listeners = new Set<(value: boolean) => void>()
  let value = false
  return {
    adult: {
      subscribe(run: (value: boolean) => void) {
        listeners.add(run)
        run(value)
        return () => listeners.delete(run)
      },
      set(next: boolean) {
        value = next
        for (const run of listeners) run(next)
      },
    },
  }
})

vi.mock('$lib/settings/ui', () => ({ showAdult: mocks.adult }))

const { anilistResults, catalogResults, mergedResults } = await import('./results-cache')
const empty = { media: [], page: 1, hasNext: false }

describe('search results cache', () => {
  it('hands a search back the pages it had loaded, and only to its own request', () => {
    anilistResults.set('dune, page 4', { ...empty, page: 4, hasNext: true, closeFor: 'dune' })

    expect(anilistResults.get('dune, page 4')).toEqual({ ...empty, page: 4, hasNext: true, closeFor: 'dune' })
    expect(anilistResults.get('frieren')).toBeUndefined()
    expect(catalogResults.get('dune, page 4')).toBeUndefined()
  })

  it('keeps the last eight searches, the one read longest ago going first', () => {
    catalogResults.clear()
    for (let search = 0; search < 8; search++) catalogResults.set(`search ${search}`, { ...empty, page: 2 })
    catalogResults.get('search 0')
    catalogResults.set('search 8', empty)

    expect(catalogResults.get('search 8')).toBeDefined()
    expect(catalogResults.get('search 0')).toBeDefined()
    expect(catalogResults.get('search 1')).toBeUndefined()
  })

  it('drops every list once 18+ titles are switched off, so none of them comes back on screen', () => {
    anilistResults.set('a', { ...empty, closeFor: '' })
    mergedResults.set('b', { ...empty, failedProviders: [] })
    mocks.adult.set(true)

    expect(anilistResults.get('a')).toBeUndefined()
    expect(mergedResults.get('b')).toBeUndefined()
  })
})
