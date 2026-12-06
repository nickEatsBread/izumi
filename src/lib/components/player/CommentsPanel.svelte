<script lang="ts">
  // In-player discussion panel: a right-side sheet of the playing episode's discussion threads, keyed
  // on nowPlayingMedia.{media,episode}. Aggregates AniList forum threads (per-series, link-out) + the
  // r/anime episode thread found by search (inline comment bodies) + an optional configured mapper.
  // Read-only for now — posting (AniList free, Reddit OAuth) is a later phase.
  import { fade } from 'svelte/transition'
  import { invoke } from '@tauri-apps/api/core'
  import { openUrl } from '@tauri-apps/plugin-opener'
  import MessageSquare from '@lucide/svelte/icons/message-square'
  import X from '@lucide/svelte/icons/x'
  import Maximize2 from '@lucide/svelte/icons/maximize-2'
  import Minimize2 from '@lucide/svelte/icons/minimize-2'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import ArrowBigUp from '@lucide/svelte/icons/arrow-big-up'
  import { nowPlayingMedia, nowPlayingStream, commentsOpen, gameMode, fullscreen } from '$lib/player/session'
  import { isAndroid } from '$lib/platform'
  import { fetchDiscussion, defaultDiscussionPlatform, discussionExpanded, discussionKey, type DiscussionThread, type DiscussionComment, type ScriptEmbed } from '$lib/comments'
  import { askPluginComments } from '$lib/plugins/host'
  import { pluginComments, pluginThreads, sourceKey } from '$lib/plugins/comments'
  import { loadDiscussAnimeEmbedTheme } from '$lib/comments/embed-theme'
  import { embedResizeHeight, mobileEmbedSrc } from '$lib/comments/mobile'
  import { agreedEmbedOrigins, agreeToEmbed, embedAgreed, embedOrigin, isDisqusEmbed } from '$lib/comments/embed'
  import { ownThread, withOwnComments } from '$lib/comments/own'
  import { OWN_COMMENTS_ID } from '$lib/comments/source'
  import { m } from '$lib/paraglide/messages.js'
  import { warnBeforeThirdPartyLogin } from '$lib/deck/keyboard-warning'
  import { restoreGmTouchAfterTransition } from '$lib/player/gm-touch-watchdog'

  // `inline`: the panel is part of the page (a theme's docked watch layout puts the discussion under
  // the video) — always open, no sheet chrome, no close/expand controls, and it fills its container.
  // `expand` (inline only): the page scrolls instead of the panel (`flow: "page"`), so the panel takes
  // its content's height — no scroller of its own, and the Disqus loader reports its height to size
  // its frame, the way the phone watch page does.
  // `tiles`: the reactions strip as big tiles (default: with `expand`). The column beside a side
  // rail keeps the compact chips of the fixed panel it replaces: same width, same place.
  let { inline = false, expand = false, tiles }: { inline?: boolean; expand?: boolean; tiles?: boolean } = $props()
  // The usual threads, found for the title and episode. The list the panel shows is `threads` below:
  // these, behind the comments the playing stream's own source brings with it.
  let fetched = $state<DiscussionThread[]>([])
  let loading = $state(false)
  // The tab the viewer picked. Empty until then, so `active` below follows wherever the panel opens.
  let filter = $state('')
  let tacReload = $state(0)
  let tacReady = $state(false)
  let tacVerifying = $state(false)
  let tacTimedOut = $state(false)
  let tacPopup: Window | null = null
  let tacPopupPoll: number | undefined
  // Once the embed's source tab has been selected for this episode, its iframe stays mounted (hidden
  // via CSS) across tab switches, expand/dock toggles and panel close — remounting an iframe reboots
  // the whole third-party embed (script re-exec + every no-store API call again), which is seconds.
  let embedEverShown = $state(false)
  // Dedup guard — NON-reactive on purpose. If this were `$state`, the effect below (which reads AND
  // writes it) would re-trigger itself, cancel its own in-flight fetch, and leave `loading` stuck true.
  let loadedKey = ''

  // Closing can make a focused cross-origin iframe inert before its touch release reaches the
  // parent webview. Blur that frame and explicitly clear/reassert Gamescope touch routing.
  let commentsWereOpen = false
  $effect(() => {
    const open = $commentsOpen
    if ($gameMode && open !== commentsWereOpen) {
      const focused = document.activeElement as HTMLElement | null
      if (!open && focused?.closest?.('[data-comments-panel]')) focused.blur()
      if (!open) window.dispatchEvent(new Event('osk-close'))
      restoreGmTouchAfterTransition()
    }
    commentsWereOpen = open
  })

  // (Re)fetch when the panel opens or the episode changes; cached by media+episode.
  // `$nowPlayingMedia` is REPLACED on every source change, so this effect re-runs each time the user
  // steps through a dead release — the key compare is what makes that free. It deliberately has no
  // teardown: a teardown fires on those same re-runs, and the old one cancelled the request it had
  // just started and cleared `loadedKey`, so nine failed sources meant nine identical aggregations.
  // The panel stays mounted while closed, so a late result is simply kept for the next open.
  $effect(() => {
    if (!inline && !$commentsOpen) return
    const np = $nowPlayingMedia
    if (!np) return
    const key = `${np.media.id}:${np.episode ?? ''}`
    if (key === loadedKey) return
    loadedKey = key
    loading = true
    filter = ''
    embedEverShown = false
    const applyThreads = (t: DiscussionThread[]) => {
      if (key !== loadedKey) return
      fetched = t
      loading = false
    }
    fetchDiscussion(np.media, np.episode, applyThreads).then(applyThreads)
  })

  // Plugins that bring comments (Plugin API 5) are asked when the discussion is looked for, and again
  // when the playing stream's source changes under an open panel: their answer can depend on it. A
  // latch like `loadedKey`: nothing asks a plugin twice for one discussion and source, and a closed
  // panel asks nothing at all.
  let askedFor = ''
  $effect(() => {
    if (!inline && !$commentsOpen) return
    const np = $nowPlayingMedia
    if (!np) return
    const source = $nowPlayingStream?.source
    const asking = `${discussionKey(np.media, np.episode)}|${sourceKey(source)}`
    if (asking === askedFor) return
    askedFor = asking
    askPluginComments(np.media, np.episode, source)
  })

  // SDK platform slug → the badge/filter label (mirrors comments/index.ts).
  const platLabel = (p: string) => p === 'anilist' ? 'AniList' : p === 'mal' ? 'MAL' : p === 'youtube' ? 'YouTube' : p === 'animecommunity' ? 'Anime Community' : p === 'forum' ? 'Disqus' : p.charAt(0).toUpperCase() + p.slice(1)

  // The stream's own comments come with the stream that is playing, so they are here the moment it
  // is and follow a change of source; `nowPlayingStream` is replaced on every load. A plugin that
  // brings comments can stand in for a source that brings none (plugins/comments.ts): the first
  // thread it marks as the stream's own is shown as those, and its other threads follow them.
  const fromPlugins = $derived.by(() => {
    const np = $nowPlayingMedia
    return np ? pluginThreads($pluginComments[discussionKey(np.media, np.episode)], $nowPlayingStream?.source, !!$nowPlayingStream?.comments) : undefined
  })
  const ownComments = $derived($nowPlayingStream?.comments ?? fromPlugins?.own)
  const own = $derived(ownThread(ownComments))
  const threads = $derived(withOwnComments(ownComments, [...(fromPlugins?.extra ?? []).flatMap((comments) => ownThread(comments) ?? []), ...fetched]))
  const sources = $derived([...new Set(threads.map((t) => t.source))])
  const sourceTabs = $derived(['All', ...sources])
  // The tab in view: the one the viewer picked, else where the panel opens — the stream's own
  // comments when it has them, else the preferred platform when it is among the threads, else the
  // list of all of them. Derived rather than stored: the stream's own comments and the usual threads
  // arrive apart, and whichever lands has to be able to decide it.
  const active = $derived.by(() => {
    // 'All' is a pick too (the way out of the question about a frame); the rest name a thread's source.
    if (filter === 'All' || (filter && sources.includes(filter))) return filter
    if (own) return own.source
    const want = $defaultDiscussionPlatform
    const lbl = want !== 'auto' ? platLabel(want) : 'All'
    return lbl !== 'All' && threads.some((x) => x.source === lbl) ? lbl : 'All'
  })
  const ownActive = $derived(!!own && active === own.source)
  // Only the usual threads are ever waited for: the stream's own comments are shown at once.
  const settling = $derived(loading && !ownActive)
  const shown = $derived(active === 'All' ? threads : threads.filter((t) => t.source === active))
  // Where the threads list (and the question about a frame, in its place) sits: the panel's own
  // scroller when docked, or the page's flow when expanded.
  const listClass = $derived(expand ? 'px-3 py-3' : 'flex-1 touch-pan-y overflow-y-auto overscroll-contain px-3 py-3')
  // The episode's embeddable thread (Disqus/forum/TAC), independent of the selected tab — the iframe
  // mounts once and is only *shown* when its source tab is selected (see embedActive below).
  const embedThread = $derived(threads.find((t) => t.embedUrl || t.scriptEmbed))
  const embedUrl = $derived(embedThread?.embedUrl)
  // The frame shows the stream's own comments when its source brings a page for them. That page is
  // the site's own content, so it loads from its origin once the viewer has agreed to that origin
  // (comments/embed.ts); until then its place holds the question, and nothing is requested from it.
  // Known by the id every such thread carries, not by the object: the list builds its own copy.
  const embedIsOwn = $derived(embedThread?.id === OWN_COMMENTS_ID)
  const embedNeedsOk = $derived(embedIsOwn && !embedAgreed($agreedEmbedOrigins, embedUrl))
  const embedFrom = $derived(embedOrigin(embedUrl) ?? '')
  const ep = $derived($nowPlayingMedia?.episode)
  const TAC_ORIGIN = 'https://theanimecommunity.com'
  const TAC_WIDGET = `${TAC_ORIGIN}/embed-widget`
  const directTacEmbed = $derived(Boolean($gameMode && embedThread?.scriptEmbed))
  const tacWidgetSrc = $derived(`${TAC_WIDGET}?izumi_retry=${tacReload}`)
  // The provider requires at least one of these exact keys. Keep the SDK descriptor intact, but
  // source the IDs from the playing media as an authoritative fallback so a stale/partial SDK
  // thread can never boot TAC without its anime identity.
  const tacConfig = $derived.by(() => {
    const config: Record<string, string | number> = { ...(embedThread?.scriptEmbed?.config ?? {}) }
    const media = $nowPlayingMedia?.media
    if (!config.AniList_ID && media?.id) config.AniList_ID = media.id
    if (!config.MAL_ID && media?.idMal) config.MAL_ID = media.idMal
    return config
  })

  // A bare `https://disqus.com/embed/comments/?…` URL is the INNER iframe that Disqus' embed.js
  // creates — iframing it directly (no embed.js parent + our untrusted origin) renders blank. Instead
  // we point the iframe at our own same-origin loader page (static/disqus-embed.html), which runs
  // embed.js in a REAL document with no-referrer so Disqus mounts the comments. A real `forum`
  // embed_url is already a normal page → embed its URL directly. See static/disqus-embed.html.
  const isDisqusInner = isDisqusEmbed
  const isDiscussAnimeEmbed = (u?: string) => {
    if (!u) return false
    try { const x = new URL(u); return x.hostname === 'discussanime.moe' && x.pathname.startsWith('/embed/') }
    catch { return false }
  }
  // `plain` leaves out the loader's reactions strip, which belongs to one forum: the stream's own
  // comments are another site's.
  function disqusEmbedSrc(embed: string, plain = false): string {
    const q = new URL(embed).searchParams
    const out = new URLSearchParams()
    for (const k of ['f', 't_i', 't_u', 't_t']) { const v = q.get(k); if (v != null) out.set(k, v) }
    if (plain) out.set('izumi_plain', '1')
    return `/disqus-embed.html?${out.toString()}`
  }
  // A script embed (TAC) has no iframe URL — the SDK hands a scriptEmbed descriptor. Point the iframe
  // at our generic loader page (static/script-embed.html), which sets the config global + mounts the
  // provider's embed.js into its container. See static/script-embed.html.
  function scriptEmbedSrc(se: ScriptEmbed): string {
    const p = new URLSearchParams({
      src: se.scriptSrc, sid: se.scriptId, cid: se.containerId, cv: se.configVar, cfg: JSON.stringify(se.config),
    })
    return `/script-embed.html?${p.toString()}`
  }
  const embedSrc = $derived(
    embedThread?.scriptEmbed ? (directTacEmbed ? tacWidgetSrc : scriptEmbedSrc(embedThread.scriptEmbed))
      : !embedUrl ? undefined
        : isDisqusInner(embedUrl) ? (expand ? mobileEmbedSrc(disqusEmbedSrc(embedUrl, embedIsOwn)) : disqusEmbedSrc(embedUrl, embedIsOwn))
          : embedUrl,
  )
  const archiveEmbed = $derived(isDiscussAnimeEmbed(embedUrl))
  // Visible only while its source tab is selected; mounted from the moment the thread list arrives so
  // URL embeds pre-boot in the background and the tab is warm on first click. Script embeds (TAC) wait
  // for first selection instead — loading TAC can kick off interactive Cloudflare verification.
  const embedActive = $derived(!settling && !!embedSrc && active !== 'All' && embedThread?.source === active)
  const embedMounted = $derived(!!embedSrc && !embedNeedsOk && (!embedThread?.scriptEmbed || embedEverShown))
  $effect(() => { if (embedActive) embedEverShown = true })
  $effect(() => { if (archiveEmbed && embedMounted) void loadDiscussAnimeEmbedTheme() })
  // Reaction bridge: the Disqus loader page (same-origin) can't post reactions itself (CORS blocks
  // POST + it has no forum session), so it postMessages a request here. We post it through the native
  // `da_react` command — which reads the httpOnly `da_session` cookie from WebView2 + bypasses CORS —
  // and hand the authoritative counts back. `needsLogin` → run `da_login` (a discussanime OAuth window)
  // once, then retry. Non-Windows / no-session just returns needsLogin and nothing changes.
  let embedIframe = $state<HTMLIFrameElement>()
  let archiveScroller = $state<HTMLElement>()
  let listScroller = $state<HTMLElement>()
  let archiveHeight = $state<number | null>(null)
  // The Disqus loader's reported content height while `expand` sizes its frame (null until known).
  let disqusHeight = $state<number | null>(null)
  let archiveTouchDelta = 0
  let archiveTouchVelocity = 0
  let archiveTouchFrame = 0
  let archiveMomentumFrame = 0
  function stopArchiveMomentum() {
    if (archiveMomentumFrame) window.cancelAnimationFrame(archiveMomentumFrame)
    archiveMomentumFrame = 0
  }
  function resetArchiveTouch() {
    stopArchiveMomentum()
    if (archiveTouchFrame) window.cancelAnimationFrame(archiveTouchFrame)
    archiveTouchFrame = 0
    archiveTouchDelta = 0
    archiveTouchVelocity = 0
  }
  function flushArchiveTouch() {
    archiveTouchFrame = 0
    if (!archiveTouchDelta) return
    archiveScroller?.scrollBy(0, archiveTouchDelta)
    archiveTouchDelta = 0
  }
  function archiveTouchScroll(phase?: string, rawDy?: number, rawDt?: number) {
    if (phase === 'start') { resetArchiveTouch(); return }
    if (phase === 'move') {
      const dy = Number(rawDy)
      const dt = Math.max(1, Number(rawDt) || 16)
      if (!Number.isFinite(dy) || Math.abs(dy) > 300) return
      stopArchiveMomentum()
      archiveTouchDelta += dy
      const nextVelocity = Math.max(-3, Math.min(3, dy / dt))
      archiveTouchVelocity = archiveTouchVelocity && nextVelocity
        && Math.sign(archiveTouchVelocity) !== Math.sign(nextVelocity)
        ? nextVelocity
        : archiveTouchVelocity * 0.6 + nextVelocity * 0.4
      if (!archiveTouchFrame) archiveTouchFrame = window.requestAnimationFrame(flushArchiveTouch)
      return
    }
    if (phase !== 'end' || Math.abs(archiveTouchVelocity) < 0.15) return
    stopArchiveMomentum()
    const started = performance.now()
    let last = started
    function step(now: number) {
      const dt = Math.min(32, Math.max(1, now - last))
      const before = archiveScroller?.scrollTop
      last = now
      archiveTouchVelocity *= Math.pow(0.92, dt / 16.67)
      if (now - started > 420 || Math.abs(archiveTouchVelocity) < 0.15) { archiveMomentumFrame = 0; return }
      archiveScroller?.scrollBy(0, archiveTouchVelocity * dt)
      if (before != null && archiveScroller?.scrollTop === before) { archiveMomentumFrame = 0; return }
      archiveMomentumFrame = window.requestAnimationFrame(step)
    }
    archiveMomentumFrame = window.requestAnimationFrame(step)
  }
  function finishTacVerification() {
    if (tacPopupPoll != null) window.clearInterval(tacPopupPoll)
    tacPopupPoll = undefined
    tacVerifying = false
    tacTimedOut = false
    tacReady = false
    tacReload += 1
  }
  async function startTacVerification() {
    if (!$gameMode || tacVerifying) return
    if (!tacConfig.MAL_ID && !tacConfig.AniList_ID) {
      tacTimedOut = true
      return
    }
    tacVerifying = true
    tacTimedOut = false
    try {
      // Cloudflare navigates the first-party popup while verifying the browser. Store the exact
      // config natively before opening it so those navigations cannot discard the IDs.
      await invoke('set_tac_verification_config', { config: tacConfig })
    } catch (error) {
      console.warn('[izumi comments] could not prepare TAC verification:', error)
      tacVerifying = false
      tacTimedOut = true
      return
    }
    tacPopup = window.open(TAC_WIDGET, '_blank', 'popup,width=1200,height=760')
    if (!tacPopup) {
      tacVerifying = false
      tacTimedOut = true
      return
    }
    // The popup normally notifies us when TAC's real widget boots. Polling covers a user closing
    // it after manually completing the challenge, or a compositor which drops opener messaging.
    tacPopupPoll = window.setInterval(() => {
      if (!tacPopup?.closed) return
      finishTacVerification()
      tacPopup = null
    }, 250)
  }
  function selectSource(source: string) {
    filter = source
    if (source === 'Anime Community' && $gameMode && !tacReady) void startTacVerification()
  }
  const postTacConfig = () => {
    if (!directTacEmbed || !embedThread?.scriptEmbed) return
    embedIframe?.contentWindow?.postMessage({
      type: 'anime-community:init', config: tacConfig,
    }, TAC_ORIGIN)
  }
  function openDisqusKeyboard(frame: Window) {
    const send = (action: 'insert' | 'backspace' | 'submit' | 'close', text?: string) => {
      try { frame.postMessage({ type: 'izumi-comments-key', action, text }, '*') } catch { /* stale frame */ }
    }
    window.dispatchEvent(new CustomEvent('osk-remote-open', { detail: {
      insert: (text: string) => send('insert', text),
      backspace: () => send('backspace'),
      submit: () => send('submit'),
      close: () => send('close'),
    } }))
  }
  // A new archive starts at the viewport height until it reports its actual content height.
  $effect(() => { void embedSrc; archiveHeight = null; disqusHeight = null })
  $effect(() => {
    function onMsg(e: MessageEvent) {
      const m = e.data as { type?: string; base?: string; identifier?: string; key?: string | null; height?: number; url?: string; phase?: string; dy?: number; dt?: number; mode?: number; rect?: { left?: number; top?: number; width?: number; height?: number } } | null
      // Focus events inside Disqus never reach the app-level OSK listener because the composer is
      // in a cross-origin descendant frame. Its narrowly-scoped all-frame bridge reports the field
      // geometry so Steam's floating keyboard can be summoned while focus remains in the composer.
      const disqusOrigin = e.origin === 'https://disqus.com' || /^https:\/\/[a-z0-9-]+\.disqus\.com$/i.test(e.origin)
      if ($gameMode && $commentsOpen && embedThread?.source === 'Disqus'
          && disqusOrigin && m?.type === 'izumi-comments-focus-input') {
        const composerWindow = e.source as Window | null
        const frame = embedIframe?.getBoundingClientRect()
        const rect = m.rect
        const scale = window.devicePixelRatio || 1
        const number = (value: unknown, fallback: number) => Number.isFinite(Number(value)) ? Number(value) : fallback
        void invoke<boolean>('steam_show_osk', {
          x: Math.round(((frame?.left ?? 0) + number(rect?.left, 0)) * scale),
          y: Math.round(((frame?.top ?? 0) + number(rect?.top, 0)) * scale),
          w: Math.max(1, Math.round(number(rect?.width, frame?.width ?? 640) * scale)),
          h: Math.max(1, Math.round(number(rect?.height, 48) * scale)),
          mode: Math.max(0, Math.min(3, Math.round(number(m.mode, 1)))),
        }).then((shown) => {
          void invoke('gm_log', { message: `disqus-composer: keyboard requested shown=${shown}` })
          if (!shown && composerWindow) openDisqusKeyboard(composerWindow)
        })
          .catch((error) => invoke('gm_log', { message: `disqus-composer: keyboard request failed ${String(error)}` }).catch(() => {}))
        return
      }
      // Profile links in the live Disqus embed are rewritten to the forum's profile-redirect
      // endpoint by a frame init script (DISQUS_PROFILE_SCRIPT, lib.rs). The INNER disqus.com
      // frame asks us to open them — window.open in that sandboxed frame has nowhere good to go.
      // Origin + fixed URL prefix bound what can be opened.
      if (e.origin === 'https://disqus.com' && m?.type === 'izumi-open-external') {
        if (typeof m.url === 'string' && m.url.startsWith('https://discussanime.moe/api/profile-redirect/')) void openUrl(m.url)
        return
      }
      if (e.origin === TAC_ORIGIN && m?.type === 'izumi-tac-verified') {
        if (tacPopupPoll != null) window.clearInterval(tacPopupPoll)
        tacPopupPoll = undefined
        tacPopup = null
        finishTacVerification()
        return
      }
      // On Deck, host TAC's official widget as the panel iframe itself instead of wrapping its
      // embed.js-created iframe. Complete the provider's documented ready/init handshake directly.
      if (directTacEmbed && e.origin === TAC_ORIGIN && e.source === embedIframe?.contentWindow
          && m?.type === 'anime-community:ready') {
        tacReady = true
        tacTimedOut = false
        tacVerifying = false
        postTacConfig()
        return
      }
      // The cross-origin discussanime archive deliberately hides its own overflow and sends its
      // content height to its host. Size that iframe to the content; the padded wrapper below scrolls.
      if (archiveEmbed && e.origin === 'https://discussanime.moe' && e.source === embedIframe?.contentWindow
          && m?.type === 'discussanime-archive-embed:resize') {
        const height = Number(m.height)
        if (Number.isFinite(height) && height > 0) archiveHeight = Math.min(height, 100_000)
        return
      }
      // WebKitGTK/SteamOS does not scroll-chain touch movement out of this cross-origin, auto-sized
      // archive iframe. Its injected frame bridge forwards drag deltas to the padded parent which
      // actually owns overflow; origin + exact contentWindow keep unrelated frames out.
      if (archiveEmbed && e.origin === 'https://discussanime.moe' && e.source === embedIframe?.contentWindow
          && m?.type === 'izumi-comments-touch-scroll') {
        archiveTouchScroll(m.phase, m.dy, m.dt)
        return
      }
      if (expand && e.source === embedIframe?.contentWindow) {
        const height = embedResizeHeight(e.origin, m, location.origin)
        if (height != null) { disqusHeight = height; return }
      }
      if (e.origin !== location.origin) return
      if (!m || !m.base || !m.identifier) return
      // Reactions are one forum's, asked for by its loader. The stream's own comments are another
      // site's: their loader is plain and never asks, and a message that says it does is not answered.
      if (embedIsOwn) return
      if (m.type === 'izumi-reaction-state') void handleReactionState(m.base, m.identifier)
      else if (m.type === 'izumi-react') void handleReact(m.base, m.identifier, m.key ?? null)
    }
    window.addEventListener('message', onMsg)
    return () => {
      window.removeEventListener('message', onMsg)
      if (archiveTouchFrame) window.cancelAnimationFrame(archiveTouchFrame)
      archiveTouchFrame = 0
      stopArchiveMomentum()
    }
  })
  // A Cloudflare interstitial never emits TAC's `ready` message. Replace the otherwise permanent
  // black frame with a recovery action that opens the first-party verification view.
  $effect(() => {
    void tacReload
    // Not mounted yet (TAC mounts on first tab selection) → no widget to time out on.
    if (!directTacEmbed || !embedMounted) { tacTimedOut = false; return }
    tacReady = false
    tacTimedOut = false
    const timer = window.setTimeout(() => { if (!tacReady) tacTimedOut = true }, 5_000)
    return () => window.clearTimeout(timer)
  })
  $effect(() => {
    if ($commentsOpen) return
    if (tacPopup && !tacPopup.closed) tacPopup.close()
    if (tacPopupPoll != null) window.clearInterval(tacPopupPoll)
    tacPopup = null
    tacPopupPoll = undefined
    tacVerifying = false
  })
  // Deck controller navigation: left/right switches the source pills immediately; up/down scrolls
  // whichever surface is visible. Same-origin loader frames scroll internally, while the cross-origin
  // discussanime archive scrolls in its sized parent wrapper.
  $effect(() => {
    if (!$commentsOpen) return
    function onNav(event: Event) {
      const dir = (event as CustomEvent<'up' | 'down' | 'left' | 'right'>).detail
      if (dir === 'left' || dir === 'right') {
        if (sourceTabs.length < 2) return
        const current = Math.max(0, sourceTabs.indexOf(active))
        selectSource(sourceTabs[(current + (dir === 'right' ? 1 : -1) + sourceTabs.length) % sourceTabs.length])
        return
      }
      const amount = dir === 'down' ? 180 : -180
      // The embed's scroller stays bound while hidden on another tab — pick by what's visible.
      if (!embedActive) { listScroller?.scrollBy(0, amount); return }
      if (archiveScroller) { archiveScroller.scrollBy(0, amount); return }
      try { embedIframe?.contentWindow?.scrollBy(0, amount) } catch { /* Cross-origin uses archiveScroller. */ }
    }
    window.addEventListener('comments-nav', onNav)
    return () => window.removeEventListener('comments-nav', onNav)
  })
  async function handleReactionState(base: string, identifier: string) {
    try {
      const state = await invoke<{ counts?: unknown; selectedKey?: string | null }>('da_reaction_state', { base, identifier })
      embedIframe?.contentWindow?.postMessage({
        type: 'izumi-reaction-state-result', counts: state.counts, reaction: state.selectedKey ?? null,
      }, location.origin)
    }
    catch { /* Public counts still render; only authenticated highlighting is unavailable. */ }
  }
  async function handleReact(base: string, identifier: string, key: string | null) {
    const back = (ok: boolean, counts?: unknown) =>
      embedIframe?.contentWindow?.postMessage({ type: 'izumi-react-result', ok, counts, reaction: ok ? key : null }, location.origin)
    try {
      let res = await invoke<{ ok: boolean; needsLogin: boolean; counts: unknown }>('da_react', { base, identifier, key })
      if (res.needsLogin) {
        if (!(await warnBeforeThirdPartyLogin('DiscussAnime'))) { back(false); return }
        const signedIn = await invoke<boolean>('da_login', { base }).catch(() => false)
        if (!signedIn) { back(false); return }
        res = await invoke('da_react', { base, identifier, key })
      }
      back(res.ok, res.counts)
    }
    catch { back(false) }
  }

  // Tell the Disqus loader page which layout to use so its reactions strip switches between the compact
  // chips (side) and the big Hayami-style tiles (expanded). Posted on mode change + on iframe load.
  const postMode = () => embedIframe?.contentWindow?.postMessage({
    type: 'izumi-mode',
    expanded: (tiles ?? expand) || $discussionExpanded || $gameMode || ($fullscreen && !$isAndroid),
    gameMode: $gameMode,
  }, location.origin)
  const postIframeState = () => { postMode(); postTacConfig() }
  $effect(() => {
    void $discussionExpanded; void $gameMode; void $fullscreen; void $isAndroid
    void embedIframe; void embedThread; postIframeState()
  })

  const ago = (ms?: number) => {
    if (!ms) return ''
    const s = Math.floor((Date.now() - ms) / 1000)
    if (s < 3600) return `${Math.max(1, Math.floor(s / 60))}m`
    if (s < 86400) return `${Math.floor(s / 3600)}h`
    if (s < 2592000) return `${Math.floor(s / 86400)}d`
    return `${Math.floor(s / 2592000)}mo`
  }

</script>

{#snippet commentTree(c: DiscussionComment, depth: number)}
  <div class="py-1.5 {depth ? 'ml-2 border-l border-white/10 pl-2' : ''}">
    <div class="flex items-center gap-1.5 text-[0.65rem] text-muted-foreground">
      <span class="font-bold text-foreground/80">{c.author ?? 'anon'}</span>
      {#if c.score != null}<span class="inline-flex items-center gap-0.5"><ArrowBigUp size={11} />{c.score}</span>{/if}
      {#if c.createdAt}<span>· {ago(c.createdAt)}</span>{/if}
    </div>
    <p class="mt-0.5 whitespace-pre-wrap break-words text-xs text-foreground/90">{c.body}</p>
    {#if c.replies?.length}
      {#each c.replies as r (r.id)}{@render commentTree(r, depth + 1)}{/each}
    {/if}
  </div>
{/snippet}

{#snippet panelBody()}
  <header data-part="comments.header" class="flex items-center gap-2 border-b border-white/10 px-4 py-3">
    <MessageSquare size={18} class="text-theme" />
    <h2 class="flex items-baseline gap-1.5 text-sm font-black"><span>Discussion</span>{#if ep}<span class="font-semibold text-muted-foreground">· Ep {ep}</span>{/if}</h2>
    <div class="ml-auto flex items-center gap-1">
      <button data-focusable onclick={() => discussionExpanded.set(!$discussionExpanded)}
              class:hidden={$gameMode || inline}
              aria-label={$discussionExpanded ? 'Dock to side' : 'Expand'}
              class="grid h-8 w-8 place-items-center rounded-md hover:bg-accent">
        {#if $discussionExpanded}<Minimize2 size={16} />{:else}<Maximize2 size={16} />{/if}
      </button>
      <button data-focusable onclick={() => commentsOpen.set(false)} aria-label="Close discussion"
              class:hidden={inline}
              class="grid h-8 w-8 place-items-center rounded-md hover:bg-accent"><X size={18} /></button>
    </div>
  </header>

  {#if !settling && sources.length > 1}
    <div data-part="comments.tabs" class="flex flex-wrap gap-1.5 border-b border-white/10 px-3 py-2">
      {#each sourceTabs as s (s)}
        <button data-part="comments.tab" data-active={active === s || undefined} data-focusable onclick={() => selectSource(s)}
                class="rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors
                  {active === s ? 'bg-primary text-primary-foreground' : 'bg-secondary text-muted-foreground hover:text-foreground'}">{s}</button>
      {/each}
    </div>
  {/if}

  {#if embedMounted}
    <!-- Embeddable source: our same-origin Disqus loader page (which renders its own reactions strip
         above the comments), or a forum's own embed page. onload posts the current mode so the loader
         styles its reactions compact (side) vs Hayami-tiles (expanded). Kept mounted (display:none)
         while other tabs are selected or the panel is closed — detaching an iframe reboots the embed
         from scratch, so it boots once per episode instead of on every tab switch/expand/reopen. -->
    {#if archiveEmbed}
      <div bind:this={archiveScroller} class={!embedActive ? 'hidden' : expand ? 'p-2.5' : 'discussion-scrollbar min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain p-2.5'}>
        <iframe title="Discussion" src={embedSrc} bind:this={embedIframe} scrolling="no"
                style:height={archiveHeight ? `${archiveHeight}px` : expand ? '480px' : '100%'}
                class="block min-h-full w-full border-0"
                sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-popups-to-escape-sandbox"></iframe>
      </div>
    {:else}
      {#if directTacEmbed}
        <div class={embedActive ? 'relative min-h-0 flex-1' : 'hidden'}>
          <iframe title="Discussion" src={embedSrc} bind:this={embedIframe} onload={postIframeState} class="block h-full w-full border-0"
                  sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-popups-to-escape-sandbox"></iframe>
          {#if tacTimedOut && !tacReady}
            <div class="absolute inset-0 grid place-items-center bg-background px-6 text-center">
              <div>
                <p class="text-sm font-bold">Anime Community needs browser verification</p>
                <p class="mt-1 text-xs text-muted-foreground">Complete the short check, then you'll return to the official comments.</p>
                <button data-focusable disabled={tacVerifying} onclick={startTacVerification}
                        class="mt-3 rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground disabled:opacity-50">
                  {tacVerifying ? 'Verifying…' : 'Verify and load'}
                </button>
              </div>
            </div>
          {/if}
        </div>
      {:else}
        <!-- Expanded, the frame takes the loader's reported height; a script embed never reports
             one, so it keeps a tall default and scrolls inside. -->
        <iframe title="Discussion" src={embedSrc} bind:this={embedIframe} onload={postIframeState}
                style:height={expand ? `${disqusHeight ?? 720}px` : undefined}
                class="{embedActive ? 'block' : 'hidden'} w-full border-0 {expand ? '' : 'min-h-0 flex-1'}"
                sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-popups-to-escape-sandbox"></iframe>
      {/if}
    {/if}
  {/if}
  {#if embedActive && embedNeedsOk}
    <!-- The frame of the stream's own comments waits here for the viewer's OK to its origin. It is
         not in the page until then, so nothing has been asked of that site. -->
    <div class={listClass}>
      <div class="rounded-lg bg-secondary/60 p-3" data-part="comments.embedAsk">
        <h3 class="text-sm font-bold leading-snug">{m.comments_embed_ask({ origin: embedFrom })}</h3>
        <p class="mt-1 text-xs text-muted-foreground">{m.comments_embed_ask_body()}</p>
        <div class="mt-3 flex flex-wrap gap-2">
          <button data-focusable onclick={() => agreeToEmbed(embedUrl!)}
                  class="rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground">{m.comments_embed_allow()}</button>
          <button data-focusable onclick={() => (filter = 'All')}
                  class="rounded-md bg-secondary px-3 py-1.5 text-xs font-bold hover:bg-accent">{m.comments_embed_decline()}</button>
        </div>
      </div>
    </div>
  {/if}
  {#if !embedActive}
    <div bind:this={listScroller} class={listClass}>
      {#if settling}
        <!-- Keep the Deck placeholder static (sweep paused) so initial network work gets the compositor budget. -->
        <div class:deferred-skeleton={$gameMode}>{#each Array.from({ length: 5 }) as _}<div class="skeloader mb-2 h-20 rounded-lg"></div>{/each}</div>
      {:else if !shown.length}
        <div class="grid place-items-center px-6 text-center {expand ? 'min-h-40' : 'h-full'}">
          <div>
            <p class="text-sm font-bold">No discussions found</p>
            <p class="mt-1 text-xs text-muted-foreground">No threads for this episode yet.</p>
          </div>
        </div>
      {:else}
        {#each shown as t (t.id)}
          <article class="mb-2 rounded-lg bg-secondary/60 p-3">
            <div class="mb-1 flex items-center gap-2 text-[0.65rem] font-bold uppercase tracking-wide text-muted-foreground">
              <span class="rounded bg-theme/15 px-1.5 py-0.5 text-theme">{t.source}</span>
              {#if t.author}<span class="normal-case tracking-normal">{t.author}</span>{/if}
              {#if t.createdAt}<span>· {ago(t.createdAt)}</span>{/if}
              {#if t.replyCount != null}<span class="ml-auto normal-case tracking-normal">{t.replyCount} {t.replyCount === 1 ? 'reply' : 'replies'}</span>{/if}
            </div>
            <h3 class="text-sm font-bold leading-snug">{t.title}</h3>

            {#if t.comments?.length}
              <div class="mt-2 divide-y divide-white/5">
                {#each t.comments as c (c.id)}{@render commentTree(c, 0)}{/each}
              </div>
            {:else if t.body}
              <p class="mt-1 line-clamp-3 text-xs text-muted-foreground">{t.body}</p>
            {/if}

            {#if t.url}
              <button data-focusable onclick={() => openUrl(t.url!)}
                      class="mt-2 inline-flex items-center gap-1 rounded-md bg-secondary px-2.5 py-1 text-xs font-bold hover:bg-accent">
                Open thread<ExternalLink size={12} />
              </button>
            {/if}
          </article>
        {/each}
      {/if}
    </div>
  {/if}
{/snippet}

<!-- data-comments-panel: the player's overlay-tap handler ignores clicks originating in the panel (and
     the backdrop) so taps on pills/links/backdrop don't toggle play/pause. The window titlebar hides
     itself while the discussion is open — see Titlebar.svelte. -->
{#if $commentsOpen && $discussionExpanded}
  <!-- Expanded: clicking the backdrop closes the discussion; the panel is a separate, higher-level
       pointer target, so interaction inside it never reaches this handler. -->
  <!-- No backdrop-filter: the video behind is a separate native surface the webview compositor
       can't sample, so the blur only ever blurred transparent pixels — while forcing an expensive
       render surface that janked scrolling in the embed. The dim alone reads identically. -->
  <button type="button" data-comments-panel aria-label="Close discussion" transition:fade={{ duration: $gameMode ? 0 : 150 }}
          onclick={() => commentsOpen.set(false)}
          class="absolute inset-0 z-40 {$gameMode ? 'bg-transparent' : 'bg-black/60'}"></button>
{/if}
<!-- Always mounted: open/close and docked/expanded are pure CSS state so the embed iframe inside is
     never reparented or destroyed (either reboots the third-party embed). Closed = visibility:hidden
     after the exit animation — no paint cost, and Deck nav's checkVisibility filter skips it. -->
<!-- OPAQUE bg + NO backdrop-blur: `backdrop-filter` on an ancestor of the embed iframe forces the
     whole panel subtree (incl. the cross-origin Disqus surface) through an intermediate texture +
     blur every scroll frame, off the direct compositing fast path — the main Windows scroll-jank
     source. And the blur bought nothing: behind the panel is the transparent video hole (mpv is a
     sibling native window the compositor can't sample). Opaque also restores blend-skipping.
     While the embed tab is showing in expanded mode, the rounded clip is dropped too — a rounded
     overflow clip intersecting the iframe surface forces another render surface (kRoundedCorner);
     the iframe's square bottom corners on the near-identical dark panel are imperceptible. -->
{#if inline}
<div data-slot="watch.comments" data-variant="inline" data-comments-panel data-comments-inline class="flex flex-col bg-background text-foreground {expand ? '' : 'h-full min-h-0'}">
  {@render panelBody()}
</div>
{:else}
<div data-slot="watch.comments" data-variant="sheet" data-comments-panel data-gm-comments-surface data-capture-exclude-when-inert inert={!$commentsOpen}
     class="dq-panel absolute z-40 flex flex-col border-white/10 bg-background text-foreground {$gameMode ? 'inset-0 h-full w-full max-w-none border-0 shadow-none' : 'shadow-2xl'}
       {$gameMode
         ? ''
         : $discussionExpanded
         ? `inset-0 m-auto h-[85vh] w-[94vw] max-w-[920px] rounded-2xl border ${embedActive ? '' : 'overflow-hidden'}`
         : 'inset-y-0 right-0 w-full max-w-md border-l'}
       {$commentsOpen ? '' : $gameMode ? 'dq-gm-hide' : $discussionExpanded ? 'dq-closed-pop' : 'dq-closed-slide'}">
  {@render panelBody()}
</div>
{/if}

<style>
  /* The app hides scrollbars globally. The archive has to scroll in this parent because its
     cross-origin document auto-sizes with overflow hidden, so explicitly restore the Disqus look. */
  .discussion-scrollbar { scrollbar-width: thin; scrollbar-color: rgba(255, 255, 255, 0.16) transparent; }
  .discussion-scrollbar::-webkit-scrollbar { display: block; width: 8px; height: 8px; }
  .discussion-scrollbar::-webkit-scrollbar-track { background: transparent; }
  .discussion-scrollbar::-webkit-scrollbar-thumb { background: rgba(255, 255, 255, 0.16); border-radius: 8px; }
  .discussion-scrollbar::-webkit-scrollbar-thumb:hover { background: rgba(255, 255, 255, 0.28); }
  /* Open/close animates via classes (not {#if} transitions) so the panel — and the embed iframe in
     it — stays in the DOM. Visibility flips only after the exit transform/fade finishes. */
  .dq-panel { transition: transform 200ms ease, opacity 160ms ease, visibility 0s 0s; }
  /* A Game-mode panel is captured into mpv immediately. An entrance transition makes that first
     bitmap half-transparent and keeps the hidden WebView busy while it should accept touch. */
  :global(.gamemode) .dq-panel { transition: none; }
  .dq-closed-slide { visibility: hidden; transform: translateX(105%); transition: transform 200ms ease, opacity 160ms ease, visibility 0s 200ms; }
  .dq-closed-pop { visibility: hidden; opacity: 0; transform: scale(0.96); transition: transform 160ms ease, opacity 160ms ease, visibility 0s 160ms; }
  /* Game mode snapshots the webview the instant comments close. A 200ms outro leaves
     the panel in the bitmap so it lingers on the video after mpv remaps. */
  .dq-gm-hide {
    visibility: hidden !important;
    opacity: 0 !important;
    pointer-events: none !important;
    transition: none !important;
  }
</style>
