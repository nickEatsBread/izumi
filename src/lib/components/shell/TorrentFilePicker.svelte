<script lang="ts">
  import { tick } from 'svelte'
  import Film from '@lucide/svelte/icons/film'
  import LoaderCircle from '@lucide/svelte/icons/loader-circle'
  import CircleX from '@lucide/svelte/icons/circle-x'
  import X from '@lucide/svelte/icons/x'
  import { navLayer } from '$lib/nav/overlay'
  import { formatBytes } from '$lib/util/format'
  import { baseName, closeTorrentPicker, torrentPicker } from '$lib/open-file'

  let dialog = $state<HTMLElement>()

  // The folder before a file's name, shown dimmed, and the name itself.
  function splitPath(name: string): [string, string] {
    const cut = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'))
    return cut >= 0 ? [name.slice(0, cut + 1), name.slice(cut + 1)] : ['', name]
  }

  // Focus the dialog's first control when it comes up (the first video when there is one to
  // choose from), and give focus back when it goes.
  function focusDialog(node: HTMLElement) {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    // The close button comes first in the document, so the videos are asked for on their own.
    const first = () =>
      node.querySelector<HTMLElement>('[data-torrent-file]') ?? node.querySelector<HTMLElement>('[data-focusable]')
    requestAnimationFrame(() => first()?.focus())
    return {
      destroy() {
        if (previous?.isConnected) requestAnimationFrame(() => previous.focus())
      },
    }
  }

  const title = $derived($torrentPicker?.status === 'looking' ? 'Looking for the torrent' : $torrentPicker?.status === 'failed' ? 'Torrent not opened' : 'Choose what to play')
  const name = $derived($torrentPicker?.status === 'looking' ? $torrentPicker.name : $torrentPicker?.status === 'choosing' ? $torrentPicker.list.name ?? '' : '')
  const videos = $derived($torrentPicker?.status === 'choosing' ? $torrentPicker.list.files.filter((file) => file.video) : [])

  // A keyboard or remote starts on the first video, not on Close.
  $effect(() => {
    if ($torrentPicker?.status !== 'choosing') return
    void tick().then(() => dialog?.querySelector<HTMLElement>('[data-torrent-file]')?.focus())
  })
</script>

{#if $torrentPicker}
  <!-- A nav layer: Escape (the shared capture), B and remote Back close only this dialog and play
       nothing. The backdrop click is a pointer shortcut; keys close it through the layer. -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    bind:this={dialog}
    use:focusDialog
    role="dialog"
    aria-modal="true"
    aria-labelledby="torrent-picker-title"
    tabindex="-1"
    data-nav-trap
    data-nav-escape
    use:navLayer={{ kind: 'torrent-picker', onClose: () => closeTorrentPicker(), initialFocus: 'none', returnFocus: 'none' }}
    class="fixed inset-0 z-[150] grid h-[100dvh] place-items-end overflow-hidden bg-black/75 sm:place-items-center sm:p-4"
    onclick={(event) => { if (event.target === event.currentTarget) closeTorrentPicker() }}
  >
    <section class="flex max-h-[100dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:rounded-2xl">
      <header class="flex shrink-0 items-start gap-4 border-b border-border px-5 py-5 sm:px-6">
        <span class="grid size-11 shrink-0 place-items-center rounded-full bg-theme/15 text-theme">
          {#if $torrentPicker.status === 'choosing'}
            <Film size={22} aria-hidden="true" />
          {:else if $torrentPicker.status === 'failed'}
            <CircleX size={22} class="text-destructive" aria-hidden="true" />
          {:else}
            <LoaderCircle size={22} class="animate-spin" aria-hidden="true" />
          {/if}
        </span>
        <div class="min-w-0 flex-1">
          <h2 id="torrent-picker-title" class="text-xl font-black sm:text-2xl">{title}</h2>
          {#if name}
            <p class="mt-1 truncate text-sm text-muted-foreground">{name}</p>
          {/if}
        </div>
        <button
          type="button"
          data-focusable
          onclick={closeTorrentPicker}
          aria-label="Close"
          class="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        ><X size={20} /></button>
      </header>

      {#if $torrentPicker.status === 'choosing'}
        <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2" data-nav-scroll-container role="group" aria-label="Videos in this torrent">
          {#each videos as file (file.index)}
            {@const [folder, fileName] = splitPath(file.name)}
            <button
              type="button"
              data-focusable
              data-torrent-file
              onclick={() => $torrentPicker.choose(file)}
              class="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent"
            >
              <Film size={18} class="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-bold">{fileName}</span>
                {#if folder}<span class="block truncate text-xs text-muted-foreground">{folder}</span>{/if}
              </span>
              <span class="shrink-0 text-xs tabular-nums text-muted-foreground">{formatBytes(file.length)}</span>
            </button>
          {/each}
        </div>
      {:else if $torrentPicker.status === 'failed'}
        <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6" data-nav-scroll-container>
          <!-- The reason is the whole point of this state, so it is ordinary text: the title and
               the icon say it failed, and this stays readable on any theme. -->
          <p role="alert" class="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-foreground">{$torrentPicker.message}</p>
        </div>
      {:else}
        <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6" data-nav-scroll-container aria-busy="true">
          <p class="text-sm leading-6 text-muted-foreground">
            The file list comes from the people sharing this torrent, which can take a moment. Nothing is downloaded until you choose.
          </p>
        </div>
      {/if}

      <footer class="flex shrink-0 justify-end border-t border-border px-5 py-4 sm:px-6">
        <button type="button" data-focusable onclick={closeTorrentPicker} class="min-h-10 rounded-lg px-3 text-sm font-bold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
          {$torrentPicker.status === 'failed' ? 'Close' : 'Cancel'}
        </button>
      </footer>
    </section>
  </div>
{/if}
