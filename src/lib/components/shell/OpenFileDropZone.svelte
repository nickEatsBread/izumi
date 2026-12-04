<script lang="ts">
  // Files dragged onto the window play like ones chosen in the Open dialog. The listener is light,
  // so it is always mounted; what it shows is only up while a drag is over the window.
  import { onMount } from 'svelte'
  import { fade } from 'svelte/transition'
  import { fileDragActive, initFileDrop, openDroppedPaths } from '$lib/open-file'

  onMount(() => {
    let unlisten: (() => void) | undefined
    void initFileDrop(
      (paths) => { void openDroppedPaths(paths).catch(() => {}) },
      (active) => fileDragActive.set(active),
    ).then((stop) => { unlisten = stop })
    return () => { unlisten?.(); fileDragActive.set(false) }
  })
</script>

<!-- Pointer events stay with the page: the drop itself is read by the window, not by this layer. -->
{#if $fileDragActive}
  <div transition:fade={{ duration: 100 }} aria-hidden="true" class="pointer-events-none fixed inset-0 z-[140] grid place-items-center bg-black/70">
    <p class="rounded-2xl border-2 border-dashed border-white/60 px-10 py-6 text-center text-lg font-black text-white">
      Drop to play
      <span class="mt-1 block text-sm font-medium text-white/70">A video opens here. Subtitles and audio beside it are added.</span>
    </p>
  </div>
{/if}
