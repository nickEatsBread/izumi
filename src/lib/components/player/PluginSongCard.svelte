<script lang="ts">
  import { fly } from 'svelte/transition'
  import { openUrl } from '@tauri-apps/plugin-opener'
  import Disc3 from '@lucide/svelte/icons/disc-3'
  import { installedPlugins } from '$lib/plugins/registry'
  import { pluginCards } from '$lib/plugins/host'
  import { activeCard, type PluginCardKind } from '$lib/plugins/card'

  // A plugin's card over the opening or the ending that plays (Plugin API 3): a disc, the song's
  // name and what comes under it, and a search on the platform the viewer picked in the plugin's
  // settings. The plugin sent text only. The player keeps this mounted and says which part of the
  // episode plays, or null when the card must not show (the controls are down, a menu is up, the
  // small player): the card then comes and goes through its own block below, which is what makes
  // its way in and out play. Mounted and unmounted by a block of the player's, it would just appear.
  let { kind }: { kind: PluginCardKind | null } = $props()

  const card = $derived(kind ? activeCard($installedPlugins, $pluginCards, kind) : null)

  // It rolls in from the left and leaves the same way. A viewer who asked for less motion gets none.
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const roll = { x: -56, duration: still ? 0 : 320, opacity: 0 }
  function open(url: URL) {
    void openUrl(url.href).catch(() => {})
  }
</script>

{#if card}
  {@const hint = card.platform ? `Search on ${card.platform}` : ''}
  {#snippet face()}
    <span class="disc grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white" aria-hidden="true"><Disc3 size={26} /></span>
    <span class="min-w-0">
      <!-- The name runs to two lines: song titles are long, and the card is narrow. -->
      <span class="line-clamp-2 text-sm font-semibold text-white">{card.text.title}</span>
      {#if card.text.subtitle}<span class="block truncate text-xs text-white/70">{card.text.subtitle}</span>{/if}
      {#if hint}<span class="mt-0.5 block truncate text-[11px] text-white/50">{hint}</span>{/if}
    </span>
  {/snippet}
  <div class="izumi-hud absolute left-6 top-20 z-10 max-w-[18rem]" transition:fly={roll}>
    {#if card.url}
      <button
        type="button" data-part="player.card" data-kind={card.kind}
        class="flex w-full items-center gap-3 rounded-xl border border-white/15 bg-black/75 px-3.5 py-3 text-left shadow-lg backdrop-blur-md transition-colors hover:bg-black/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
        onclick={(event) => { event.stopPropagation(); if (card.url) open(card.url) }}
        aria-label={hint ? `${card.text.title}: ${hint}` : card.text.title}
      >
        {@render face()}
      </button>
    {:else}
      <div data-part="player.card" data-kind={card.kind} class="flex items-center gap-3 rounded-xl border border-white/15 bg-black/75 px-3.5 py-3 shadow-lg backdrop-blur-md">
        {@render face()}
      </div>
    {/if}
  </div>
{/if}

<style>
  /* The disc turns while the card is up. */
  .disc :global(svg) { animation: turn 2.4s linear infinite; }
  @keyframes turn { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) {
    .disc :global(svg) { animation: none; }
  }
</style>
