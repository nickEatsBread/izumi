<script lang="ts">
  import { open } from '@tauri-apps/plugin-dialog'
  import FolderOpen from '@lucide/svelte/icons/folder-open'
  import Link from '@lucide/svelte/icons/link'
  import X from '@lucide/svelte/icons/x'
  import { navLayer } from '$lib/nav/overlay'
  import { AUDIO_EXTENSIONS, SUBTITLE_EXTENSIONS, TORRENT_EXTENSIONS, VIDEO_EXTENSIONS, openDroppedPaths, openMagnet, openFileDialogOpen } from '$lib/open-file'

  let link = $state('')
  let error = $state('')
  let busy = $state(false)

  function close() {
    openFileDialogOpen.set(false)
  }

  // Focus the dialog's main action when it comes up, and give focus back when it goes. The app
  // shell mounts this component once and leaves it mounted; it is up only while its flag is.
  function focusDialog(node: HTMLElement) {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const first = () =>
      node.querySelector<HTMLElement>('[data-autofocus]') ?? node.querySelector<HTMLElement>('[data-focusable]')
    requestAnimationFrame(() => first()?.focus())
    return {
      destroy() {
        if (previous?.isConnected) requestAnimationFrame(() => previous.focus())
      },
    }
  }

  async function choose(kind: 'video' | 'tracks' | 'torrent') {
    const filters = {
      video: [{ name: 'Videos', extensions: VIDEO_EXTENSIONS }],
      tracks: [{ name: 'Subtitles and audio', extensions: [...SUBTITLE_EXTENSIONS, ...AUDIO_EXTENSIONS] }],
      torrent: [{ name: 'Torrents', extensions: TORRENT_EXTENSIONS }],
    }[kind]
    const picked = await open({ multiple: true, filters }).catch(() => null)
    if (!picked) return
    const paths = Array.isArray(picked) ? picked : [picked]
    close()
    // Any problem is said in the app shell by the opening code itself.
    await openDroppedPaths(paths).catch(() => {})
  }

  async function stream(event: SubmitEvent) {
    event.preventDefault()
    error = ''
    busy = true
    try {
      if (await openMagnet(link)) close()
      else error = 'That is not a magnet link.'
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause)
    } finally {
      busy = false
    }
  }
</script>

<!-- Up only while its flag is set. A nav layer: Escape (the shared capture), B and remote Back
     close only this dialog. The backdrop click is a pointer shortcut; keys close it through the
     layer. -->
{#if $openFileDialogOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    use:focusDialog
    role="dialog"
    aria-modal="true"
    aria-labelledby="open-file-title"
    aria-describedby="open-file-description"
    tabindex="-1"
    data-nav-trap
    data-nav-escape
    use:navLayer={{ kind: 'open-file', onClose: () => close(), initialFocus: 'none', returnFocus: 'none' }}
    class="fixed inset-0 z-[150] grid h-[100dvh] place-items-end overflow-hidden bg-black/75 sm:place-items-center sm:p-4"
    onclick={(event) => { if (event.target === event.currentTarget) close() }}
  >
    <section class="flex max-h-[100dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:rounded-2xl">
      <header class="flex shrink-0 items-start gap-4 border-b border-border px-5 py-5 sm:px-6">
        <span class="grid size-11 shrink-0 place-items-center rounded-full bg-theme/15 text-theme">
          <FolderOpen size={22} aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1">
          <h2 id="open-file-title" class="text-xl font-black sm:text-2xl">Open a file or link</h2>
          <p id="open-file-description" class="mt-1 text-sm text-muted-foreground">Plays without tracking, so nothing is saved to your history.</p>
        </div>
        <button
          type="button"
          data-focusable
          onclick={close}
          aria-label="Close"
          class="grid size-10 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        ><X size={20} /></button>
      </header>

      <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6 sm:py-6" data-nav-scroll-container>
        <p class="text-sm leading-6 text-muted-foreground">
          Drop a video anywhere in izumi, or choose one here. Subtitle and audio files dropped beside it are added to it;
          dropped while a video plays, they are added to that one. A torrent file asks which of its videos to play.
        </p>

        <div class="mt-4 flex flex-wrap gap-3">
          <button type="button" data-focusable data-autofocus onclick={() => void choose('video')} class="inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-black text-primary-foreground transition-opacity hover:opacity-90">
            Choose a video <FolderOpen size={17} aria-hidden="true" />
          </button>
          <button type="button" data-focusable onclick={() => void choose('tracks')} class="inline-flex min-h-11 items-center gap-2 rounded-lg bg-secondary px-4 text-sm font-black transition-colors hover:bg-accent">
            Add subtitles or audio
          </button>
          <button type="button" data-focusable onclick={() => void choose('torrent')} class="inline-flex min-h-11 items-center gap-2 rounded-lg bg-secondary px-4 text-sm font-black transition-colors hover:bg-accent">
            Open a torrent file
          </button>
        </div>

        <form onsubmit={stream} class="mt-6 border-t border-border pt-5">
          <label for="open-file-link" class="block text-sm font-black">Or stream a magnet link</label>
          <p class="mb-2 text-xs leading-5 text-muted-foreground">The torrent's video plays through izumi's torrent engine. A torrent with several videos asks which one to play.</p>
          <div class="flex gap-2">
            <input
              id="open-file-link"
              data-focusable
              type="text"
              inputmode="url"
              autocomplete="off"
              spellcheck="false"
              placeholder="magnet:?xt=urn:btih:…"
              bind:value={link}
              class="min-h-11 min-w-0 flex-1 rounded-lg border border-border bg-input px-3 font-mono text-base sm:text-sm"
            />
            <button type="submit" data-focusable disabled={busy || !link.trim()} class="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-secondary px-4 text-sm font-black transition-colors hover:bg-accent disabled:opacity-50">
              <Link size={17} aria-hidden="true" /> Stream
            </button>
          </div>
          {#if error}
            <p role="alert" class="mt-3 text-sm text-destructive">{error}</p>
          {/if}
        </form>
      </div>

      <footer class="flex shrink-0 justify-end border-t border-border px-5 py-4 sm:px-6">
        <button type="button" data-focusable onclick={close} class="min-h-10 rounded-lg px-3 text-sm font-bold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">Close</button>
      </footer>
    </section>
  </div>
{/if}
