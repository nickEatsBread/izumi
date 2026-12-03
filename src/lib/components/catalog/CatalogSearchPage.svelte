<script module lang="ts">
  import type { JvmSourceFilter } from '$lib/extensions/manager'
  // The filters each source was last given, and the defaults they change, for the session. Opening
  // a title and coming back remounts this page, and filters read from the extension again arrive a
  // bridge round trip after the results kept for them are looked up: the page came back unfiltered.
  const jvmFilterMemory = new Map<string, { defaults: JvmSourceFilter[]; applied: JvmSourceFilter[] }>()
</script>

<script lang="ts">
  import { setContext, untrack } from 'svelte'
  import { page } from '$app/state'
  import { mirrorUrl } from '$lib/navigation/mirror-url'
  import Search from '@lucide/svelte/icons/search'
  import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal'
  import X from '@lucide/svelte/icons/x'
  import SelectMenu from '$lib/components/settings/SelectMenu.svelte'
  import SmallCard from '$lib/components/cards/SmallCard.svelte'
  import TmdbAdvancedFilters from './TmdbAdvancedFilters.svelte'
  import StremioAdvancedFilters from './StremioAdvancedFilters.svelte'
  import JvmSourceFilters from './JvmSourceFilters.svelte'
  import { catalogProvider, type CatalogSelection } from '$lib/settings/catalog'
  import { isSourceSelection } from '$lib/catalog/source-catalogs'
  import { loadCatalogProvider } from '$lib/catalog/registry'
  import type { CatalogContentType } from '$lib/catalog/identity'
  import { mediaKey } from '$lib/catalog/identity'
  import { CatalogConfigurationError, type CatalogAdvancedSearchFilters, type CatalogSearchOptions } from '$lib/catalog/types'
  import {
    installedJvmCatalogSources,
    jvmCatalogSourceFilters,
    type JvmCatalogSource,
  } from '$lib/extensions/manager'
  import { changedJvmFilters } from '$lib/extensions/jvm-filters'
  import type { Media } from '$lib/anilist/types'
  import VirtualGrid from '$lib/components/VirtualGrid.svelte'
  import { m } from '$lib/paraglide/messages.js'
  import { CARD_FAMILY } from '$lib/themes/presentation'
  import { searchGridKeyboard } from '$lib/themes/runtime'
  import { catalogResults } from '$lib/search/results-cache'

  setContext(CARD_FAMILY, 'search')

  let { selection, embedded = false, onQueryChange }: {
    selection?: CatalogSelection
    embedded?: boolean
    onQueryChange?: (query: string) => void
  } = $props()
  const activeSelection = $derived(selection ?? $catalogProvider)

  type CatalogSort = 'popular' | 'rating' | 'recent' | 'oldest' | 'title' | 'trending'

  let query = $state(page.url.searchParams.get('search') ?? page.url.searchParams.get('q') ?? '')
  let type = $state<CatalogContentType | 'all'>((page.url.searchParams.get('type') as CatalogContentType | null) ?? 'all')
  let genre = $state(page.url.searchParams.get('genre') ?? '')
  let year = $state(page.url.searchParams.get('year') ?? '')
  let sort = $state<CatalogSort>((page.url.searchParams.get('sort') as CatalogSort | null) ?? 'popular')
  let minScore = $state<number | undefined>(Number(page.url.searchParams.get('score')) || undefined)
  let maxScore = $state<number | undefined>(Number(page.url.searchParams.get('maxScore')) || undefined)
  let minVotes = $state<number | undefined>(Number(page.url.searchParams.get('votes')) || undefined)
  let language = $state(page.url.searchParams.get('language') ?? '')
  let country = $state(page.url.searchParams.get('country') ?? '')
  let releaseDateFrom = $state(page.url.searchParams.get('releaseFrom') ?? '')
  let releaseDateTo = $state(page.url.searchParams.get('releaseTo') ?? '')
  let runtimeMin = $state<number | undefined>(Number(page.url.searchParams.get('runtimeMin')) || undefined)
  let runtimeMax = $state<number | undefined>(Number(page.url.searchParams.get('runtimeMax')) || undefined)
  let excludedGenres = $state<string[]>((page.url.searchParams.get('excludeGenres') ?? '').split(',').filter(Boolean))
  let withPoster = $state(page.url.searchParams.get('withPoster') === '1')
  let sourceAddonId = $state(page.url.searchParams.get('addon') ?? '')
  let watchProvider = $state<number | undefined>(Number(page.url.searchParams.get('watchProvider')) || undefined)
  let watchProviderName = $state(page.url.searchParams.get('watchProviderName') ?? '')
  let jvmSourceId = $state(page.url.searchParams.get('source') ?? '')
  let settled = $state(page.url.searchParams.get('search') ?? page.url.searchParams.get('q') ?? '')
  let debounce: ReturnType<typeof setTimeout>
  let media = $state<Media[]>([])
  let loading = $state(false)
  let error = $state('')
  let tmdbNeedsConfiguration = $state(false)
  let availableGenres = $state<string[]>([])
  let filterOptions = $state<CatalogSearchOptions>({})
  let showAdvanced = $state(false)
  let jvmSources = $state<JvmCatalogSource[]>([])
  let jvmFilters = $state<JvmSourceFilter[]>([])
  let jvmFilterDefaults = $state<JvmSourceFilter[]>([])
  let jvmFiltersLoading = $state(false)
  let showJvmFilters = $state(false)
  let resultTotal = $state<number | undefined>()
  let hasNext = true
  let pageNumber = 1
  let requestGeneration = 0
  let requestAbort: AbortController | null = null
  let emptyPageStreak = 0
  const seen = new Set<string>()

  const animeOnly = $derived(activeSelection === 'kitsu' || activeSelection === 'jvm')
  const isTmdb = $derived(activeSelection === 'tmdb')
  // A source's own catalog speaks the Stremio add-on protocol.
  const isStremio = $derived(activeSelection === 'stremio' || isSourceSelection(activeSelection))
  const isJvm = $derived(activeSelection === 'jvm')
  const typeOptions = $derived(animeOnly
    ? [{ value: 'all', label: 'Anime' }]
    : [
        { value: 'all', label: 'Movies and series' },
        { value: 'anime', label: 'Anime' },
        { value: 'movie', label: 'Movies' },
        { value: 'series', label: 'Series' },
      ])
  const sortOptions = $derived(activeSelection === 'jvm'
    ? [{ value: 'popular', label: 'Popular' }, { value: 'recent', label: 'Latest' }]
    : activeSelection === 'tmdb' || isStremio
    ? [
        { value: 'popular', label: 'Most popular' }, { value: 'rating', label: 'Highest rated' },
        { value: 'recent', label: 'Newest releases' }, { value: 'oldest', label: 'Oldest releases' },
        { value: 'title', label: 'Title A–Z' },
      ]
    : [
        { value: 'popular', label: 'Popular' }, { value: 'rating', label: 'Rating' },
        { value: 'recent', label: 'Recent' }, { value: 'trending', label: 'Trending' },
      ])
  const genreOptions = $derived([
    { value: '', label: 'All genres' },
    ...availableGenres.map((name) => ({ value: name, label: name })),
  ])
  const advancedFilters = $derived<CatalogAdvancedSearchFilters>({
    minScore,
    maxScore,
    minVotes,
    language: language || undefined,
    country: country || undefined,
    releaseDateFrom: releaseDateFrom || undefined,
    releaseDateTo: releaseDateTo || undefined,
    runtimeMin,
    runtimeMax,
    excludedGenres: excludedGenres.length ? excludedGenres : undefined,
    withPoster: withPoster || undefined,
    sourceAddonId: sourceAddonId || undefined,
  })
  const advancedCount = $derived(
    (minScore ? 1 : 0) + (maxScore ? 1 : 0) + (isTmdb && minVotes ? 1 : 0) +
    (language ? 1 : 0) + (country ? 1 : 0) + (releaseDateFrom || releaseDateTo ? 1 : 0) +
    (excludedGenres.length ? 1 : 0) + (withPoster ? 1 : 0) +
    (isStremio && (runtimeMin != null || runtimeMax != null) ? 1 : 0) +
    (isStremio && sourceAddonId ? 1 : 0),
  )
  const jvmSourceOptions = $derived([
    { value: '', label: 'All enabled sources' },
    ...jvmSources.map((source) => ({ value: source.id, label: source.name })),
  ])
  const selectedJvmSource = $derived(jvmSources.find((source) => source.id === jvmSourceId))
  const jvmFilterCount = $derived(jvmFilters.reduce((count, filter, index) =>
    count + (JSON.stringify(filter.state) === JSON.stringify(jvmFilterDefaults[index]?.state) ? 0 : 1), 0))

  $effect(() => {
    const selection = activeSelection
    if (selection === 'auto' || selection === 'anilist') return
    if ((selection === 'kitsu' || selection === 'jvm') && type !== 'all' && type !== 'anime') type = 'all'
    if (selection === 'jvm' && sort !== 'popular' && sort !== 'recent') sort = 'popular'
    if (selection !== 'tmdb' && selection !== 'stremio' && (sort === 'oldest' || sort === 'title')) sort = 'popular'
    if (selection !== 'tmdb' && selection !== 'stremio') {
      minScore = undefined
      maxScore = undefined
      language = ''
      country = ''
      releaseDateFrom = ''
      releaseDateTo = ''
      excludedGenres = []
      withPoster = false
      showAdvanced = false
    }
    if (selection !== 'tmdb') {
      minVotes = undefined
      watchProvider = undefined
      watchProviderName = ''
    }
    if (selection !== 'stremio') {
      runtimeMin = undefined
      runtimeMax = undefined
      sourceAddonId = ''
    }
    const abort = new AbortController()
    availableGenres = []
    filterOptions = {}
    void loadCatalogProvider(selection).then(async (provider) => {
      const [genres, options] = await Promise.allSettled([
        provider.genres?.(abort.signal) ?? [],
        provider.searchOptions?.(abort.signal) ?? {},
      ])
      if (!abort.signal.aborted) {
        if (genres.status === 'fulfilled') availableGenres = genres.value
        if (options.status === 'fulfilled') filterOptions = options.value
      }
    })
      .catch(() => {})
    return () => abort.abort()
  })

  $effect(() => {
    void query
    if (embedded) onQueryChange?.(query)
    clearTimeout(debounce)
    debounce = setTimeout(() => (settled = query.trim()), 300)
    return () => clearTimeout(debounce)
  })

  $effect(() => {
    if (!isJvm) {
      jvmSources = []
      jvmSourceId = ''
      return
    }
    const abort = new AbortController()
    void installedJvmCatalogSources().then((sources) => {
      if (abort.signal.aborted) return
      jvmSources = sources
      if (jvmSourceId && !sources.some((source) => source.id === jvmSourceId)) jvmSourceId = ''
    }).catch(() => {})
    return () => abort.abort()
  })

  $effect(() => {
    const sourceId = isJvm ? jvmSourceId : ''
    showJvmFilters = false
    jvmFilters = []
    jvmFilterDefaults = []
    if (!sourceId) return
    const abort = new AbortController()
    const remembered = jvmFilterMemory.get(sourceId)
    const take = (defaults: JvmSourceFilter[], applied: JvmSourceFilter[]) => {
      jvmFilterDefaults = structuredClone(defaults)
      jvmFilters = structuredClone(applied)
      jvmFilterMemory.set(sourceId, { defaults: structuredClone(defaults), applied: structuredClone(applied) })
    }
    // The filters this source was last given go straight back, so the results kept for them are
    // found at once. The extension's own list is still read again, in case it changed under us.
    if (remembered) take(remembered.defaults, remembered.applied)
    jvmFiltersLoading = !remembered
    void jvmCatalogSourceFilters(sourceId, abort.signal).then((filters) => {
      if (abort.signal.aborted || (remembered && JSON.stringify(remembered.defaults) === JSON.stringify(filters))) return
      take(filters, filters)
    }).catch(() => {}).finally(() => {
      if (!abort.signal.aborted) jvmFiltersLoading = false
    })
    return () => abort.abort()
  })

  const requestKey = $derived(JSON.stringify([
    activeSelection, settled, type, genre, year, sort, minScore, maxScore, minVotes, language, country,
    releaseDateFrom, releaseDateTo, runtimeMin, runtimeMax, excludedGenres, withPoster,
    sourceAddonId, watchProvider,
    jvmSourceId, jvmFilters, jvmFiltersLoading,
  ]))
  $effect(() => {
    void requestKey
    const abort = new AbortController()
    // The results this request had when the page was last left this session.
    const kept = catalogResults.get(requestKey)
    // loadMore reads and writes loading/hasNext. Keep those reads outside this effect's dependency
    // graph or the initial request invalidates itself, repeatedly discarding slower TMDB results.
    untrack(() => {
      requestAbort?.abort()
      requestAbort = abort
      media = kept ? [...kept.media] : []
      seen.clear()
      for (const item of kept?.media ?? []) seen.add(mediaKey(item))
      loading = false
      pageNumber = kept?.page ?? 1
      hasNext = kept?.hasNext ?? true
      error = ''
      tmdbNeedsConfiguration = false
      resultTotal = kept?.resultTotal
      emptyPageStreak = 0
      requestGeneration++
      // Kept results are drawn at once; the grid asks for the page after them at its end. A kept
      // search with nothing to show yet (its first page was all filtered out) carries on from there.
      if (!kept || !kept.media.length) void loadMore()
    })
    return () => abort.abort()
  })

  $effect(() => {
    const params = new URLSearchParams()
    if (embedded) params.set('provider', activeSelection)
    if (settled) params.set('search', settled)
    if (type !== 'all') params.set('type', type)
    if (genre) params.set('genre', genre)
    if (year) params.set('year', year)
    if (sort !== 'popular') params.set('sort', sort)
    if (minScore) params.set('score', String(minScore))
    if (maxScore) params.set('maxScore', String(maxScore))
    if (minVotes) params.set('votes', String(minVotes))
    if (language) params.set('language', language)
    if (country) params.set('country', country)
    if (releaseDateFrom) params.set('releaseFrom', releaseDateFrom)
    if (releaseDateTo) params.set('releaseTo', releaseDateTo)
    if (isStremio && runtimeMin != null) params.set('runtimeMin', String(runtimeMin))
    if (isStremio && runtimeMax != null) params.set('runtimeMax', String(runtimeMax))
    if (excludedGenres.length) params.set('excludeGenres', excludedGenres.join(','))
    if (withPoster) params.set('withPoster', '1')
    if (isStremio && sourceAddonId) params.set('addon', sourceAddonId)
    if (isTmdb && watchProvider) params.set('watchProvider', String(watchProvider))
    if (isTmdb && watchProviderName) params.set('watchProviderName', watchProviderName)
    if (isJvm && jvmSourceId) params.set('source', jvmSourceId)
    const next = params.size ? `${page.url.pathname}?${params}` : page.url.pathname
    mirrorUrl(next)
  })

  async function loadMore() {
    if (loading || !hasNext) return
    if (isJvm && jvmSourceId && jvmFiltersLoading) return
    const selection = activeSelection
    if (selection === 'auto' || selection === 'anilist') return
    const generation = requestGeneration
    const abort = requestAbort
    const key = requestKey
    let seekNextFilteredPage = false
    loading = true
    try {
      const provider = await loadCatalogProvider(selection)
      const result = await provider.search({
        query: settled || undefined,
        type,
        genre: genre || undefined,
        year: Number(year) || undefined,
        sort,
        minScore,
        maxScore,
        minVotes,
        language: language || undefined,
        country: country || undefined,
        releaseDateFrom: releaseDateFrom || undefined,
        releaseDateTo: releaseDateTo || undefined,
        runtimeMin,
        runtimeMax,
        excludedGenres: excludedGenres.length ? excludedGenres : undefined,
        withPoster: withPoster || undefined,
        sourceAddonId: sourceAddonId || undefined,
        watchProvider,
        sourceId: isJvm ? jvmSourceId || undefined : undefined,
        // Only what the user changed: untouched filters keep the source's Popular/Latest browse.
        jvmFilters: isJvm && jvmSourceId ? changedJvmFilters(jvmFilters, jvmFilterDefaults) : undefined,
        page: pageNumber,
        signal: abort?.signal,
      })
      if (generation !== requestGeneration) return
      resultTotal = result.total
      let added = 0
      for (const item of result.media) {
        const key = mediaKey(item)
        if (seen.has(key)) continue
        seen.add(key)
        media.push(item)
        added++
      }
      emptyPageStreak = added ? 0 : emptyPageStreak + 1
      hasNext = result.hasNextPage
      // Some provider filters are applied locally after catalog metadata arrives. If filtering
      // empties a page, quietly inspect a few more rather than claiming there are no matches while
      // later result pages still exist. The cap prevents a narrow filter from crawling the API.
      seekNextFilteredPage = advancedCount > 0 && !added && hasNext && emptyPageStreak < 4
      pageNumber++
      remember(key)
    } catch (reason) {
      if (generation === requestGeneration && !abort?.signal.aborted) {
        error = reason instanceof Error ? reason.message : String(reason)
        tmdbNeedsConfiguration = selection === 'tmdb' && reason instanceof CatalogConfigurationError
        hasNext = false
      }
    } finally {
      if (generation === requestGeneration) {
        loading = false
        if (seekNextFilteredPage && !abort?.signal.aborted) queueMicrotask(() => void loadMore())
      }
    }
  }

  /** Keep the search as far as it has loaded, for the page it is left for and returned from. */
  function remember(key: string) {
    catalogResults.set(key, { media: $state.snapshot(media) as Media[], page: pageNumber, hasNext, resultTotal })
  }

  function applyJvmFilters(filters: JvmSourceFilter[]) {
    jvmFilterMemory.set(jvmSourceId, {
      defaults: $state.snapshot(jvmFilterDefaults),
      applied: $state.snapshot(filters),
    })
    jvmFilters = filters
    showJvmFilters = false
  }

  function applyAdvanced(filters: CatalogAdvancedSearchFilters) {
    minScore = filters.minScore
    maxScore = filters.maxScore
    minVotes = filters.minVotes
    language = filters.language ?? ''
    country = filters.country ?? ''
    releaseDateFrom = filters.releaseDateFrom ?? ''
    releaseDateTo = filters.releaseDateTo ?? ''
    runtimeMin = filters.runtimeMin
    runtimeMax = filters.runtimeMax
    excludedGenres = filters.excludedGenres ?? []
    withPoster = !!filters.withPoster
    sourceAddonId = filters.sourceAddonId ?? ''
    showAdvanced = false
  }

  function tmdbMetadata(item: Media): string {
    const kind = item.catalog?.type === 'movie' ? 'Movie' : item.catalog?.type === 'series' ? 'Series' : ''
    const rating = item.averageScore != null ? `${(item.averageScore / 10).toFixed(1)} ★` : ''
    return [item.startDate?.year, kind, rating].filter(Boolean).join(' · ')
  }

  function jvmMetadata(item: Media): string {
    const sourceCount = 1 + (item.catalogAlternatives?.length ?? 0)
    return sourceCount > 1 ? `${sourceCount} sources` : item.catalog?.sourceName ?? ''
  }

  function stremioMetadata(item: Media): string {
    const rating = item.averageScore != null ? `${(item.averageScore / 10).toFixed(1)} ★` : ''
    const runtime = item.duration ? `${item.duration} min` : ''
    return [item.startDate?.year, rating, runtime].filter(Boolean).join(' · ')
  }

  const loadAtEnd = () => { void loadMore() }
</script>

<div class="pb-20 {embedded ? 'px-4 pt-4 sm:px-8' : 'p-4 sm:p-8'}" data-slot="search" data-variant="catalog">
  <!-- The page header (`search.header`, `display: contents` until a theme gives it a box): the
       title, the streaming service and the filter bar. Embedded in the all-catalogs page, that
       page's heading is the title. -->
  <div data-slot="search.header" class="contents">
  {#if !embedded}<h1 data-part="search.title" class="sr-only">{m.nav_search()}</h1>{/if}
  {#if isTmdb && watchProvider}
    <div class="mb-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
      <div><p class="text-xs font-semibold text-muted-foreground">Streaming service</p><p class="font-black">{watchProviderName || 'Selected provider'}</p></div>
      <button type="button" data-focusable onclick={() => { watchProvider = undefined; watchProviderName = '' }} aria-label="Clear streaming service" class="grid size-9 place-items-center rounded-full text-muted-foreground transition hover:bg-secondary hover:text-foreground"><X size={17} /></button>
    </div>
  {/if}
  <div class="mb-6 flex flex-col gap-3" data-part="search.filters">
    <label class="relative min-w-0 flex-1">
      <Search size={19} class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input data-part="search.field" bind:value={query} data-focusable data-search-input inputmode={$searchGridKeyboard ? 'none' : undefined} placeholder="Search {animeOnly ? 'anime' : 'movies and series'}…"
        class="h-11 w-full rounded-lg bg-input pl-10 pr-3 text-base" />
    </label>
    <div class="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
      <SelectMenu bind:value={type} ariaLabel="Content type" filter="type" options={typeOptions} className="w-48 shrink-0" />
      <SelectMenu bind:value={sort} ariaLabel="Sort results" filter="sort" className="w-40 shrink-0" options={sortOptions} />
      {#if isJvm}
        <SelectMenu bind:value={jvmSourceId} ariaLabel="Aniyomi source" filter="source" className="w-52 shrink-0" options={jvmSourceOptions} />
        {#if jvmSourceId}
          <button
            type="button"
            data-part="search.filter"
            data-filter="source-filters"
            data-active={jvmFilterCount > 0 || undefined}
            data-focusable
            disabled={jvmFiltersLoading || !jvmFilters.length}
            onclick={() => (showJvmFilters = true)}
            class="flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-bold transition-colors disabled:opacity-45 {jvmFilterCount ? 'bg-theme/20 text-theme hover:bg-theme/30' : 'bg-secondary hover:bg-accent'}"
          >
            <SlidersHorizontal size={16} /> {jvmFiltersLoading ? 'Loading filters…' : `Source filters${jvmFilterCount ? ` · ${jvmFilterCount}` : ''}`}
          </button>
        {/if}
      {/if}
      {#if availableGenres.length}
        <SelectMenu bind:value={genre} ariaLabel="Genre" filter="genre" className="w-44 shrink-0" options={genreOptions} />
      {:else if isStremio}
        <input data-part="search.filter" data-filter="genre" data-label="Genre" data-active={!!genre || undefined} bind:value={genre} data-focusable placeholder="Genre" aria-label="Genre"
          class="h-11 w-32 shrink-0 rounded-lg bg-input px-3 text-base" />
      {/if}
      {#if activeSelection !== 'jvm'}
        <input data-part="search.filter" data-filter="year" data-label="Year" data-active={!!year || undefined} bind:value={year} inputmode="numeric" maxlength="4" data-focusable placeholder="Year" aria-label="Release year"
          class="h-11 w-24 shrink-0 rounded-lg bg-input px-3 text-base" />
      {/if}
      {#if isTmdb || isStremio}
        <button
          type="button"
          data-part="search.filter"
          data-filter="advanced"
          data-active={advancedCount > 0 || undefined}
          data-focusable
          onclick={() => (showAdvanced = true)}
          class="flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-bold transition-colors {advancedCount ? 'bg-theme/20 text-theme hover:bg-theme/30' : 'bg-secondary hover:bg-accent'}"
        >
          <SlidersHorizontal size={16} /> More filters{advancedCount ? ` · ${advancedCount}` : ''}
        </button>
      {/if}
    </div>
  </div>
  </div>

  {#if (isTmdb || isStremio) && (media.length || resultTotal != null)}
    <p class="mb-3 text-xs font-semibold text-muted-foreground">
      {settled && advancedCount ? `${media.length} filtered title${media.length === 1 ? '' : 's'} loaded` : `${resultTotal?.toLocaleString() ?? media.length} title${resultTotal === 1 ? '' : 's'}`}
    </p>
  {/if}

  {#if media.length}
    <div data-slot="search.results">
      <VirtualGrid
        part="search.grid"
        variant="grid"
        items={media}
        getKey={mediaKey}
        className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(140px,1fr))] sm:gap-5"
        onEndReached={loadAtEnd}
      >
        {#snippet children(item)}
          <SmallCard media={item} fill reserveTitleLines subline={isTmdb ? tmdbMetadata(item) : isStremio ? stremioMetadata(item) : isJvm ? jvmMetadata(item) : undefined} />
        {/snippet}
      </VirtualGrid>
    </div>
  {:else if !loading && !error}
    <!-- A catalog that lists nothing without a query (a source's own search) asks for one instead. -->
    <div data-part="search.empty" data-state={query.trim() ? 'none' : 'idle'} class="rounded-xl bg-secondary/40 p-8 text-center text-muted-foreground">{query.trim() ? 'No results.' : 'Type to search.'}</div>
  {/if}

  {#if loading}
    <div data-part="search.grid" data-variant="grid" data-state="loading" class="mt-5 grid grid-cols-3 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(140px,1fr))]">
      {#each Array.from({ length: 9 }) as _}<div class="aspect-[2/3] rounded-md skeloader"></div>{/each}
    </div>
  {/if}
  {#if error}
    <div class="mt-5 rounded-xl border border-destructive/30 bg-destructive/10 p-5">
      <p class="text-sm">{error}</p>
      {#if tmdbNeedsConfiguration}
        <a href="/app/settings/library" data-focusable class="mt-3 inline-flex min-h-10 items-center rounded-md bg-primary px-4 text-sm font-bold text-primary-foreground">Add TMDB token</a>
      {:else}
        <button data-focusable onclick={() => { error = ''; hasNext = true; void loadMore() }} class="mt-3 rounded-md bg-primary px-4 py-2 text-sm font-bold text-primary-foreground">Retry</button>
      {/if}
    </div>
  {/if}
</div>

{#if showAdvanced && isTmdb}
  <TmdbAdvancedFilters
    filters={advancedFilters}
    options={filterOptions}
    genres={availableGenres}
    queryActive={!!settled}
    onApply={applyAdvanced}
    onClose={() => (showAdvanced = false)}
  />
{:else if showAdvanced && isStremio}
  <StremioAdvancedFilters
    filters={advancedFilters}
    options={filterOptions}
    genres={availableGenres}
    onApply={applyAdvanced}
    onClose={() => (showAdvanced = false)}
  />
{/if}

{#if showJvmFilters && isJvm && selectedJvmSource && jvmFilters.length}
  <JvmSourceFilters
    sourceName={selectedJvmSource.name}
    filters={jvmFilters}
    onApply={applyJvmFilters}
    onClose={() => (showJvmFilters = false)}
  />
{/if}
