<script lang="ts">
  // A single rich episode card. When `showThumb`, a 16:9 AniZip thumbnail heads
  // the card; otherwise a compact text-forward layout. The outer element is a
  // div[role=button] (not <button>) so the nested Download button is valid HTML.
  import type { Media } from '$lib/anilist/types'
  import type { EpMeta } from '$lib/anizip/types'
  import { episodeRatingPercent } from '$lib/anizip'
  import type { DownloadItem } from '$lib/downloads/state'
  import { cover, ratingBg } from '$lib/anilist/media'
  import { episodeLabels } from '$lib/anilist/episode-labels'
  import { episodeBarPercent, positions, progressKey } from '$lib/player/progress'
  import { absoluteEpisodeNumbers, hideSpoilers } from '$lib/settings/ui'
  import Download from '@lucide/svelte/icons/download'
  import Spinner from '$lib/components/Spinner.svelte'
  import Pause from '@lucide/svelte/icons/pause'
  import Check from '@lucide/svelte/icons/check'
  import ListPlus from '@lucide/svelte/icons/list-plus'
  import { m } from '$lib/paraglide/messages.js'
  import ThemeNode from '$lib/components/themes/ThemeNode.svelte'
  import EpisodeDownload from './EpisodeDownload.svelte'
  import { NO_DISPLAY_MODEL, episodeDisplayModel } from '$lib/themes/host-model'
  import { arrivalDayText, episodeNameText, episodeNoText, episodeRatingText, upcomingText } from '$lib/themes/episode-fields'
  import type { EpisodeTileKind } from './episode-tile'
  import type { ThemeNode as EpisodeThemeNode } from '$lib/themes/presentation'

  let {
    media, ep, meta, showThumb, released, isNext, watchedThrough, filler = false, dl, next, onplay, onintent, onqueue,
    selecting = false, selectedEp = false, numberLabel, navId, navUp, themeCard, hoverScale = false, listRow = false,
    state: tileState, cta = false, download = false,
  }: {
    media: Media
    ep: number
    meta?: EpMeta
    showThumb: boolean
    released: boolean
    isNext: boolean
    watchedThrough: number
    filler?: boolean
    dl?: DownloadItem
    next?: { episode: number; airingAt?: number; timeUntilAiring: number } | null
    onplay: (ep: number, event?: MouseEvent) => void
    onintent?: (ep: number) => void
    onqueue?: (ep: number) => void
    // Download select mode (driven by EpisodeList): a tap toggles selection instead of
    // playing, and the card shows a checkbox instead of the play affordance.
    selecting?: boolean
    selectedEp?: boolean
    numberLabel?: string
    navId?: string
    navUp?: string
    themeCard?: EpisodeThemeNode
    hoverScale?: boolean
    listRow?: boolean
    /** `data-state` for theme stylesheets; EpisodeList derives it with episodeTileState. */
    state?: EpisodeTileKind
    /** This is the episode the series Play button opens (`data-next`). */
    cta?: boolean
    /** API 4 `detail.episodes.download: "button"`: the episode's own download button at its end
     *  (`episode.download`), which also takes over the read-only download status badge. */
    download?: boolean
  } = $props()
  // Outside select mode only: there a press picks the episode.
  const downloadButton = $derived(download && !selecting)
  const shownNumber = $derived(numberLabel ?? String(ep))

  const img = $derived(meta?.image)
  const episodeVariant = $derived(themeCard ? 'template' : showThumb && img ? 'thumb' : 'compact')
  // Progressive image: fade each thumbnail in when it decodes, with
  // a shimmer skeleton behind meanwhile — so thumbnails "come in over time" as they
  // download instead of the whole grid popping at once. Reset when the src changes.
  let imgReady = $state(false)
  $effect(() => { void img; imgReady = false })
  const rating = $derived(episodeRatingPercent(meta?.rating, released))

  const trackedDone = $derived(watchedThrough >= ep)
  const savedPosition = $derived($positions[progressKey(media.id, ep)])
  // Actual saved position wins; the whole-episode "done" flag only fills the bar as a fallback
  // (finished + cleared, or watched elsewhere) — so a counted-but-not-finished episode shows the
  // real fraction instead of snapping to a full 100. See episodeBarPercent.
  const pct = $derived(episodeBarPercent(savedPosition, trackedDone, released))
  const spoiler = $derived($hideSpoilers && !trackedDone)
  const labels = $derived(episodeLabels(ep, meta?.title, spoiler))
  // The day an unaired episode arrives: its airing time from the schedule (or the next-airing record),
  // else the episode metadata's air day.
  const arrival = $derived(released ? undefined : arrivalDayText(
    media.airingSchedule?.nodes?.find((node) => node.episode === ep)?.airingAt ?? (isNext ? next?.airingAt : undefined), meta?.airDate))
  // Built only for a card a theme templates. Without one nothing reads the model, and an episode
  // grid has better uses for the main thread than a display model per card.
  const themeModel = $derived(themeCard ? episodeDisplayModel(media, ep, meta, {
      episodeTitle: labels.primary || `Episode ${ep}`,
      // The real title alone (no "Episode N" stand-in), so a template can tell the two apart.
      episodeName: episodeNameText(ep, meta?.title, spoiler),
      ...(labels.concealSecondary ? { description: '' } : {}),
      still: img || cover(media),
      progress: pct,
      score: rating ?? undefined,
      episodeNo: episodeNoText(ep, meta?.abs, $absoluteEpisodeNumbers),
      watched: trackedDone ? 'Watched' : undefined,
      filler: filler ? 'Filler' : undefined,
      rating: episodeRatingText(meta?.rating, released),
      upcoming: upcomingText(released, arrival),
    }) : NO_DISPLAY_MODEL)

  const dlPct = $derived(dl && dl.bytes ? Math.round((dl.downloaded / dl.bytes) * 100) : 0)
  const dling = $derived(!!dl && (dl.status === 'downloading' || dl.status === 'paused') && !!dl.bytes)
  const dlTip = $derived(
    !dl || dl.status === 'error' ? (dl ? 'Download failed — retry' : 'Download')
    : dl.status === 'done' ? 'Downloaded'
    : dl.status === 'downloading' ? `Downloading ${dlPct}%`
    : dl.status === 'queued' ? 'Queued' : 'Paused',
  )

  function play(event?: MouseEvent) { if (released) onplay(ep, event) }
  function queue(event: MouseEvent) {
    event.stopPropagation()
    if (released) onqueue?.(ep)
  }
  function countdown(sec?: number) {
    if (!sec) return ''
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60)
    return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`
  }
</script>

{#snippet statusBadge(cls: string)}
  {#if selecting && released}
    <!-- Select mode: checkbox (the card tap toggles it — see EpisodeList). -->
    <span class="{cls} z-20 grid size-7 place-items-center rounded-full border-2 transition-colors
      {selectedEp ? 'border-theme bg-theme text-black' : 'border-white/80 bg-black/50 text-transparent'}">
      <Check size={15} />
    </span>
  {:else if dl && !downloadButton}
    <!-- Read-only download status (the trigger lives in EpisodeList's select mode, or in the
         episode's own download button, which then shows the status itself). -->
    <span class="{cls} z-20 grid size-7 place-items-center rounded-full bg-black/70 text-white" title={dlTip}>
      {#if dl.status === 'error'}<Download size={14} class="text-destructive" />
      {:else if dl.status === 'queued'}<Spinner size="xs" inline />
      {:else if dl.status === 'downloading'}<span class="text-[0.55rem] font-black tabular-nums text-blue-300">{dlPct}</span>
      {:else if dl.status === 'paused'}<Pause size={13} class="text-amber-400" />
      {:else}<Check size={14} class="text-green-400" />{/if}
    </span>
  {/if}
{/snippet}

<div
  data-part="episode" data-variant={episodeVariant}
  data-state={tileState}
  data-next={cta || undefined}
  data-filler={filler || undefined}
  data-episode-menu={released && !selecting ? ep : undefined}
  data-hint-start={released && !selecting ? 'Options' : undefined}
  data-focusable
  data-nav-id={navId}
  data-nav-up={navUp}
  role="button"
  tabindex="0"
  aria-disabled={!released}
  onpointerenter={() => { if (released) onintent?.(ep) }}
  onfocus={() => { if (released) onintent?.(ep) }}
  onclick={play}
  onkeydown={(e) => { if (released && e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); play() } }}
  title={selecting ? (released ? (selectedEp ? 'Selected — tap to unselect' : 'Tap to select') : 'Not yet aired') : released ? `Play — ${labels.primary}` : isNext ? `Airing in ${countdown(next?.timeUntilAiring)}` : 'Not yet aired'}
  class="theme-episode group isolate select-none overflow-hidden text-left {listRow ? 'rounded-sm' : 'rounded-xl sm:rounded-lg'} {themeCard ? (listRow ? 'flex w-full min-w-0' : 'flex w-full min-w-0 flex-col') : listRow ? 'flex' : showThumb && img ? 'grid grid-cols-[42%_1fr] sm:flex sm:flex-col' : 'flex flex-col'}
    {released ? 'cursor-pointer' : 'cursor-not-allowed bg-background/40 opacity-60'}
    {released && themeCard?.type === 'overlay' ? 'bg-transparent' : released ? 'bg-secondary' : ''}
    {released && hoverScale && !listRow ? 'transition-transform duration-200 hover:z-10 hover:scale-[1.035]' : released && !themeCard && !listRow ? 'transition-transform hover:scale-[1.02] hover:bg-accent' : ''}
    {selecting && selectedEp ? 'ring-2 ring-theme' : ''}"
>
  {#if themeCard}
    <ThemeNode node={themeCard} model={themeModel} />
    {#if downloadButton}<EpisodeDownload {media} {ep} {dl} {released} numberLabel={shownNumber} />{/if}
  {:else if showThumb && img}
    <div data-part="episode.still" class="relative z-0 aspect-video h-full min-h-24 w-full overflow-hidden bg-muted sm:h-auto sm:min-h-0">
      {#if !imgReady}<div class="absolute inset-0 skeloader"></div>{/if}
      <!-- No `transform-gpu`/`will-change-transform` — same reason as SmallCard: they permanently
           promote every one of the (up to 48) thumbnails to its own retained GPU layer. The
           browser promotes the hovered card on demand. -->
      <img src={img} alt="" loading="lazy" decoding="async" onload={() => (imgReady = true)}
           class="block h-full w-full object-cover transition-[opacity,transform] duration-500 {imgReady ? 'opacity-100' : 'opacity-0'} {released ? 'group-hover:scale-105' : 'grayscale'}" />
      <div class="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent"></div>

      <span data-part="episode.number" class="absolute left-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-xs font-black">{shownNumber}</span>

      <!-- Top-right corner: rating + download status packed together so a missing badge
           leaves NO gap (the rating used to be offset to clear a fixed download-icon slot). -->
      <div class="absolute right-2 top-2 flex items-center gap-1.5">
        {#if rating != null}
          <span data-part="badge" class="rounded px-1.5 py-0.5 text-[0.65rem] font-black text-white {ratingBg(rating)}">{rating}%</span>
        {/if}
        {@render statusBadge('')}
        {#if released && !selecting && onqueue}
          <button data-focusable onclick={queue} aria-label={m.lists_queue_episode({ episode: ep })} title={m.lists_queue_episode({ episode: ep })}
            class="grid size-7 place-items-center rounded-full bg-black/70 text-white hover:bg-black">
            <ListPlus size={14} />
          </button>
        {/if}
      </div>

      {#if filler}
        <span class="absolute bottom-2 right-2 z-10 rounded bg-yellow-400 px-1.5 py-0.5 text-[0.6rem] font-black text-black">FILLER</span>
      {/if}

      {#if released && !selecting}
        <span class="absolute inset-0 grid place-items-center opacity-90 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
          <span class="grid h-11 w-11 place-items-center rounded-full bg-white/90 text-black">▶</span>
        </span>
      {:else if !released}
        <span class="absolute bottom-2 left-2 text-[0.7rem] font-bold text-theme">
          {isNext ? `airing in ${countdown(next?.timeUntilAiring)}` : arrival ? `Coming ${arrival}` : 'Not aired'}
        </span>
      {/if}

      <!-- Download progress (blue) while downloading; otherwise watch progress (theme). -->
      {#if dling}
        <span class="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span class="block h-full bg-blue-400 transition-[width] duration-300 ease-out" style={`width:${dlPct}%`}></span></span>
      {:else if pct > 0}
        <span class="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span class="block h-full bg-theme" style={`width:${pct}%`}></span></span>
      {/if}
    </div>

    <!-- Give the footer an opaque, overlapping surface so the independently scaled thumbnail
         cannot expose a subpixel seam at their boundary during hover. -->
    <div class="relative z-10 flex min-w-0 items-center gap-2 bg-inherit p-3 sm:-mt-px sm:p-2">
      <div class="min-w-0 flex-1">
        <span data-part="episode.title" class="line-clamp-2 text-sm font-bold sm:block sm:truncate">{labels.primary}</span>
        <!-- Spoiler mode hides the real title (shows only "Episode N") — no blur. -->
        {#if !labels.concealSecondary}
          <span data-part="episode.meta" class="block truncate text-[0.7rem] text-muted-foreground">{labels.secondary}{dl?.status === 'done' ? ' · Downloaded' : ''}</span>
        {/if}
      </div>
      {#if downloadButton}<EpisodeDownload {media} {ep} {dl} {released} numberLabel={shownNumber} />{/if}
    </div>
  {:else}
    <div class="relative flex items-center gap-3 p-3">
      <span data-part="episode.number" class="grid h-9 min-w-9 shrink-0 place-items-center rounded bg-background/50 px-1.5 text-xs font-black tabular-nums">{shownNumber}</span>
      <div class="min-w-0 flex-1">
        <span class="flex items-center gap-1.5">
          <span data-part="episode.title" class="truncate text-sm font-bold">{labels.primary}</span>
          {#if filler}<span class="shrink-0 rounded bg-yellow-400 px-1 text-[0.6rem] font-bold text-black">FILLER</span>{/if}
        </span>
        {#if isNext}
          <span data-part="episode.meta" class="block text-[0.7rem] font-bold text-theme">airing in {countdown(next?.timeUntilAiring)}</span>
        {:else if !released}
          <span data-part="episode.meta" class="block text-[0.7rem] text-muted-foreground">{arrival ? `Coming ${arrival}` : 'Not aired'}</span>
        {:else if !labels.concealSecondary}
          <span data-part="episode.meta" class="block truncate text-[0.7rem] text-muted-foreground">{labels.secondary}{dl?.status === 'done' ? ' · Downloaded' : ''}</span>
        {/if}
      </div>

      {#if rating != null}
        <span data-part="badge" class="shrink-0 rounded px-1.5 py-0.5 text-[0.65rem] font-black text-white {ratingBg(rating)}">{rating}%</span>
      {/if}

      {@render statusBadge('shrink-0')}

      {#if released && !selecting && onqueue}
        <button data-focusable onclick={queue} aria-label={m.lists_queue_episode({ episode: ep })} title={m.lists_queue_episode({ episode: ep })}
          class="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-background/60 hover:text-foreground">
          <ListPlus size={15} />
        </button>
      {/if}

      {#if downloadButton}<EpisodeDownload {media} {ep} {dl} {released} numberLabel={shownNumber} />{/if}

      {#if dling}
        <span class="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span class="block h-full bg-blue-400 transition-[width] duration-300 ease-out" style={`width:${dlPct}%`}></span></span>
      {:else if pct > 0}
        <span class="absolute inset-x-0 bottom-0 h-1 bg-white/20"><span class="block h-full bg-theme" style={`width:${pct}%`}></span></span>
      {/if}
    </div>
  {/if}
</div>
