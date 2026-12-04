// Search results, kept for the session. Opening a title unmounts the results and coming back
// mounts them again, and a grid that starts on an empty first page is too short for the offset the
// page was left at: the search was back at the top every time. Seeded from here it is drawn at once
// with every page it had loaded.
import type { Media } from '$lib/anilist/types'
import type { CatalogSelection } from '$lib/settings/catalog'
import { showAdult } from '$lib/settings/ui'

export interface CachedPage {
  media: Media[]
  /** The next page to ask for (1-based). */
  page: number
  hasNext: boolean
}

// Enough for a search, a few titles and back; a long session of different searches does not hold
// all of them.
const KEPT_SEARCHES = 8

function createResultsCache<Value>() {
  const entries = new Map<string, Value>()
  return {
    get(key: string): Value | undefined {
      const value = entries.get(key)
      // Read again, so it is the last to go.
      if (value) {
        entries.delete(key)
        entries.set(key, value)
      }
      return value
    },
    set(key: string, value: Value) {
      entries.delete(key)
      entries.set(key, value)
      while (entries.size > KEPT_SEARCHES) entries.delete(entries.keys().next().value as string)
    },
    clear() {
      entries.clear()
    },
  }
}

/** AniList's search (`SearchResults`), with the note that close matches were added. */
export const anilistResults = createResultsCache<CachedPage & { closeFor: string }>()
/** One catalog's search (`CatalogSearchPage`). */
export const catalogResults = createResultsCache<CachedPage & { resultTotal?: number }>()
/** The all-catalogs search (`MergedCatalogSearchPage`). */
export const mergedResults = createResultsCache<CachedPage & { failedProviders: CatalogSelection[] }>()

// A list read with 18+ titles on must not come back once they are off, on a profile that hides them.
let adult = false
showAdult.subscribe((value) => {
  if (value === adult) return
  adult = value
  anilistResults.clear()
  catalogResults.clear()
  mergedResults.clear()
})
