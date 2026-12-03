<script lang="ts">
  // Infinite-scroll results. The parent keys this component on the serialized filter
  // string, so a NEW instance is created whenever filters change — page state resets to
  // 1 and results never mix across filter sets. Pages are fetched imperatively and
  // appended.
  //
  // VirtualGrid owns one RAF-throttled scroll path and converts visual coordinates back through
  // the document zoom; IntersectionObserver geometry is unreliable under the app's CSS `zoom`.
  // Fetches `network-only` so the normalized (graphcache) cache — which can't key the
  // unkeyed `Page` type — can't hand back a stale/embedded page for page 2+.
  import { onMount, setContext } from 'svelte'
  import { getContextClient } from '@urql/svelte'
  import { animeCredits, searchQuery, searchVariables, STUDIO_MEDIA_QUERY, STAFF_MEDIA_QUERY, type SearchFilters } from '$lib/anilist/detail-queries'
  import SmallCard from '$lib/components/cards/SmallCard.svelte'
  import { browseLayout, showAdult } from '$lib/settings/ui'
  import { title, cover, format, season } from '$lib/anilist/media'
  import { rememberDetail } from '$lib/anilist/detail-hint'
  import type { Media } from '$lib/anilist/types'
  import { isAndroid } from '$lib/platform'
  import { gameMode } from '$lib/player/session'
  import * as h from '$lib/haptics'
  import VirtualGrid from '$lib/components/VirtualGrid.svelte'
  import { CARD_FAMILY } from '$lib/themes/presentation'
  import { filteredCloseMatches } from '$lib/search/close-matches'
  import { hasStrongMatch } from '$lib/search/global-search'
  import { anilistResults } from '$lib/search/results-cache'

  setContext(CARD_FAMILY, 'search')

  let { filters }: { filters: SearchFilters } = $props()

  const client = getContextClient()
  let media = $state<Media[]>([])
  let page = 1
  let hasNext = true
  let loading = $state(false)
  let error = $state('')
  const seen = new Set<number>()
  // The results this search had when the page was last left this session.
  const cacheKey = $derived(JSON.stringify(filters) + '|' + $showAdult)
  // The query close matches were added for, and whether that lookup is still running.
  let closeFor = $state('')
  let lookingClose = $state(false)
  const lifetime = new AbortController()

  async function loadMore() {
    if (loading || !hasNext) return
    loading = true
    let firstTextPage = false
    try {
      let batch: Media[] = []
      let nextPage = false
      if (filters.studioId) {
        const res = await client
          .query(STUDIO_MEDIA_QUERY, { id: filters.studioId, page, withPreview: !$gameMode }, { requestPolicy: 'network-only' })
          .toPromise()
        if (res.error) { error = res.error.message; hasNext = false; return }
        const conn = res.data?.Studio?.media as { nodes?: Media[]; pageInfo?: { hasNextPage?: boolean } } | undefined
        batch = animeCredits(conn?.nodes ?? [])
        nextPage = !!conn?.pageInfo?.hasNextPage
      } else if (filters.staffId) {
        const res = await client
          .query(STAFF_MEDIA_QUERY, { id: filters.staffId, page, withPreview: !$gameMode }, { requestPolicy: 'network-only' })
          .toPromise()
        if (res.error) { error = res.error.message; hasNext = false; return }
        const staff = res.data?.Staff as {
          staffMedia?: { nodes?: Media[]; pageInfo?: { hasNextPage?: boolean } }
          characterMedia?: { edges?: { node?: Media }[]; pageInfo?: { hasNextPage?: boolean } }
        } | undefined
        const credited = staff?.staffMedia?.nodes ?? []
        const voiced = (staff?.characterMedia?.edges ?? []).map((edge) => edge.node).filter((item): item is Media => !!item)
        batch = animeCredits([...credited, ...voiced])
        nextPage = !!staff?.staffMedia?.pageInfo?.hasNextPage || !!staff?.characterMedia?.pageInfo?.hasNextPage
      } else {
        firstTextPage = page === 1 && !!filters.search?.trim()
        const res = await client
          .query(searchQuery(), { ...searchVariables(filters), page, withPreview: !$gameMode }, { requestPolicy: 'network-only' })
          .toPromise()
        if (res.error) { error = res.error.message; hasNext = false; return }
        const p = res.data?.Page as { media?: Media[]; pageInfo?: { hasNextPage?: boolean } } | undefined
        batch = p?.media ?? []
        nextPage = !!p?.pageInfo?.hasNextPage
      }
      batch = batch.filter((item) => $showAdult || !item.isAdult)
      let added = 0
      for (const m of batch) if (!seen.has(m.id)) { seen.add(m.id); media.push(m); added++ }
      hasNext = nextPage
      page += 1
      remember()
      if (firstTextPage && !hasStrongMatch(batch, filters.search ?? '')) void addCloseMatches()
      // A whole page can consist of adult titles or duplicates shared by production and voice
      // credits. Keep paging rather than mistaking that filtered page for the end of the profile.
      if (hasNext && added === 0) queueMicrotask(() => void loadMore())
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
      hasNext = false
    } finally {
      loading = false
    }
  }

  // A mid-scroll page failure latches `hasNext = false`, which permanently stops the infinite
  // scroll. Before this, that happened with no message and no spinner (the error banner was gated
  // on an EMPTY grid), so the list just silently refused to grow and only a filter change — which
  // re-keys the component — recovered. `page` is not advanced on the error path, so retrying
  // re-requests the page that failed.
  function retry() {
    error = ''
    hasNext = true
    loadMore()
  }

  // AniList's search matches whole words spelled exactly, so a typo ("freiren") or a respaced title
  // ("onepiece") finds nothing, or only something else. When the first page holds nothing that is
  // plainly the title typed, the close matches it missed go first, still under these filters.
  async function addCloseMatches() {
    lookingClose = true
    try {
      const found = (await filteredCloseMatches(filters, { exclude: seen, signal: lifetime.signal, withPreview: !$gameMode }))
        .filter((item) => ($showAdult || !item.isAdult) && !seen.has(item.id))
      if (!found.length) return
      for (const item of found) seen.add(item.id)
      media.unshift(...found)
      closeFor = filters.search?.trim() ?? ''
      remember()
    } catch {
      // Abandoned with this page, or unreachable: AniList's own results stand.
    } finally {
      lookingClose = false
    }
  }

  /** Keep the search as far as it has loaded, for the page it is left for and returned from. */
  function remember() {
    anilistResults.set(cacheKey, { media: $state.snapshot(media), page, hasNext, closeFor })
  }

  function maybeLoad() {
    if (hasNext && !loading) loadMore()
  }
  onMount(() => {
    // Back to this search: every page it had, drawn at once, where a first page fetched again
    // left the page too short for the position it was left at. The grid asks for the page after
    // them when its end comes near.
    const kept = anilistResults.get(cacheKey)
    if (kept) {
      media = [...kept.media]
      page = kept.page
      hasNext = kept.hasNext
      closeFor = kept.closeFor
      for (const item of kept.media) seen.add(item.id)
    } else {
      void loadMore()
    }
    return () => lifetime.abort()
  })
</script>

<div data-slot="search.results">
{#if closeFor}
  <p class="mb-3 text-sm text-muted-foreground">Showing close matches for “{closeFor}”.</p>
{/if}
{#if $browseLayout === 'list'}
  <!-- List: a vertical run of compact rows (small cover + title + meta) — denser, text-forward.
       No `browse-render-*` containment on either variant: the grid is virtualised and draws only
       rows near the viewport, and a contained card stands at its placeholder height for a frame
       after it is drawn, which stretched a search returned to and moved its restored scroll. -->
  <VirtualGrid
    part="search.grid"
    variant="list"
    items={media}
    getKey={(m) => m.id}
    className="grid grid-cols-1 gap-1.5"
    itemClassName="min-w-0"
    onEndReached={maybeLoad}
  >
    {#snippet children(m)}
      <a href={`/app/anime/${m.id}`} data-focusable onclick={() => { rememberDetail(m); h.tap() }}
         class="load-in flex w-full items-center gap-3 rounded-lg p-2 transition-[color,background-color,transform] active:bg-accent hover:bg-secondary {$isAndroid ? 'android-row-press' : ''}">
        <img src={cover(m)} alt="" loading="lazy" decoding="async"
             class="aspect-[2/3] w-12 shrink-0 rounded-md bg-muted object-cover" />
        <div class="min-w-0 flex-1">
          <div class="line-clamp-2 text-sm font-black leading-tight">{title(m)}</div>
          <div class="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
            {#if format(m)}<span>{format(m)}</span>{/if}
            {#if season(m)}<span>{season(m)}</span>{/if}
            {#if m.averageScore}<span>{m.averageScore}%</span>{/if}
          </div>
        </div>
      </a>
    {/snippet}
  </VirtualGrid>
  {#if loading || (lookingClose && !media.length)}
    <div data-part="search.grid" data-variant="list" data-state="loading" class="mt-1.5 flex flex-col gap-1.5">
      {#each Array.from({ length: media.length ? 4 : 8 }) as _}
        <div class="flex items-center gap-3 p-2"><div class="skeloader aspect-[2/3] w-12 shrink-0 rounded-md"></div><div class="skeloader h-4 flex-1 rounded"></div></div>
      {/each}
    </div>
  {/if}
{:else}
  <!-- Grid: cover-art tiles. Three across on phones (fills edge-to-edge, no dead right margin);
       an auto-fill responsive grid on desktop. -->
  <VirtualGrid
    part="search.grid"
    variant="grid"
    items={media}
    getKey={(m) => m.id}
    className="grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(152px,1fr))] sm:gap-3"
    onEndReached={maybeLoad}
  >
    {#snippet children(m)}
      <SmallCard media={m} fill reserveTitleLines />
    {/snippet}
  </VirtualGrid>
  {#if loading || (lookingClose && !media.length)}
    <div data-part="search.grid" data-variant="grid" data-state="loading" class="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(152px,1fr))] sm:gap-3">
      {#each Array.from({ length: media.length ? 6 : 12 }) as _}
        <div class="skeloader aspect-[2/3] w-full rounded-md"></div>
      {/each}
    </div>
  {/if}
{/if}
</div>

{#if error}
  <div class="mt-4 flex flex-wrap items-center gap-3">
    <p class="text-muted-foreground">{media.length ? "Couldn't load more results" : 'Search failed'}: {error}</p>
    <button onclick={retry} data-focusable
            class="rounded-md bg-muted px-3 py-1.5 text-sm font-black hover:bg-muted/70">Try again</button>
  </div>
{:else if !loading && !lookingClose && !media.length}
  <p class="mt-4 text-muted-foreground">No results.</p>
{/if}
