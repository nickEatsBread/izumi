<script lang="ts">
  import ThemeNode from '$lib/components/themes/ThemeNode.svelte'
  import { themePresentation } from '$lib/themes/runtime'
  import { resolveDetail, themeColorCss, type DisplayModel, type HeroIndicator, type ThemeAction } from '$lib/themes/presentation'
  import { mediaDisplayModel } from '$lib/themes/host-model'
  import { seriesCompletion } from '$lib/themes/series-progress'
  import { artNeeds, loadTitleExtras, metaNeeds, primeTitleExtras, templateNeeds, type TitleExtra, type TitleExtras } from '$lib/themes/title-extras'
  import { sampleAmbient } from '$lib/themes/ambient'
  import { themeCssStatus } from '$lib/theme'
  import { motionPreference } from '$lib/settings/ui'
  import type { Media } from '$lib/anilist/types'
  import { banner, cover, title, format, status, season, totalEpisodes } from '$lib/anilist/media'
  import { baseImageSrc, isPlaceholderThumb, washBackground, type DetailArt } from '$lib/detail/backdrop'
  import { headerImage } from '$lib/detail/header-image'
  import { rememberDetail } from '$lib/anilist/detail-hint'
  import Play from '@lucide/svelte/icons/play'
  import Info from '@lucide/svelte/icons/info'
  import Heart from '@lucide/svelte/icons/heart'
  import Clock3 from '@lucide/svelte/icons/clock-3'
  import ChevronLeft from '@lucide/svelte/icons/chevron-left'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import TrendingUp from '@lucide/svelte/icons/trending-up'
  import Award from '@lucide/svelte/icons/award'
  import * as h from '$lib/haptics'
  import { isAndroid, isMobile, isWebKitGtk } from '$lib/platform'
  import { get } from 'svelte/store'
  import { liveInterval } from '$lib/util/live-clock'
  import { linear, quintOut } from 'svelte/easing'
  import { motion, type MotionParams } from '$lib/motion/gm-motion'
  import { gameMode, playing } from '$lib/player/session'
  import { controllerMode } from '$lib/nav/input'
  import { bumperTabs } from '$lib/nav/bumpers'
  import { androidMpvActive } from '$lib/player/android-mpv'
  import { airingCountdown, airingCountdownAccessible } from '$lib/anime/airing-labels'
  import { dragCarousels, wheelScrollAcross } from '$lib/settings/ui'
  import { tick, untrack } from 'svelte'
  import { animeAwardHref, findTopAnimeAward } from '$lib/catalog/anime-awards'
  import { createSlideScheduler } from './hero-slides'
  import { heroBackdrop, heroNeedsKeyart, type HeroKeyart } from './hero-art'
  import BackdropTrailer from '$lib/components/cards/BackdropTrailer.svelte'
  import { DETAIL_TRAILER_DWELL, HERO_TRAILER_DWELL } from '$lib/components/cards/backdrop-trailer'
  import { youtubeTrailerId } from '$lib/components/cards/youtube-embed'

  // Bottom-left content column + clean linear scrims. Discovery facts stay deliberately compact:
  // format/runtime/production/score, then one context line for next-airing + genres. Detail pages
  // pass one media with showOverlay=false (backdrop only).
  let {
    medias,
    onplay,
    oninfo,
    onfav,
    onlist,
    showOverlay = true,
    artworkMode = 'backdrop',
    artwork,
    onartworkfailed,
  }: {
    medias: Media[]
    onplay?: (m: Media) => void
    oninfo?: (m: Media) => void
    onfav?: (m: Media) => void
    /** A hero template's `list` action: the host opens its list editor for the slide's title. */
    onlist?: (m: Media) => void
    showOverlay?: boolean
    /** Desktop Home can retain portrait cover art instead of cropping it into a wide backdrop. */
    artworkMode?: 'backdrop' | 'cover'
    /** The series page's header art (src/lib/detail/backdrop.ts), chosen there for every layout. The
     *  page renders this hero while its record still loads, so the slide (keyed by id) and the art it
     *  painted carry over to the loaded page. */
    artwork?: DetailArt
    /** The chosen art failed after its retries; the series page moves to its next candidate. */
    onartworkfailed?: (src: string) => void
  } = $props()

  let i = $state(0)
  let loadedArtworkId = $state<number | null>(null)
  let cycle = $state(0)
  let scrolled = $state(false)
  let navDirection = $state<1 | -1>(1)
  let clock = $state(Date.now())
  let countdownOrigin = $state(Date.now())
  let failedLogos = $state<string[]>([])
  const KEYART_ONLY: ReadonlySet<TitleExtra> = new Set(['keyart'])
  const controllerUi = $derived($gameMode || $controllerMode)
  const heroTheme = $derived(showOverlay ? $themePresentation?.hero : undefined)
  const seriesTheme = $derived(!showOverlay ? resolveDetail($themePresentation) : undefined)
  const seriesBannerHeight = $derived(seriesTheme?.bannerHeight)
  const bannerScale = $derived(showOverlay ? heroTheme?.scale === 'banner' : seriesTheme?.bannerScale === 'banner')
  const DURATION = $derived((heroTheme?.interval ?? 15) * 1000)
  // A theme's `hero.indicator` replaces the stock slide marker in every hero layout (progress bars,
  // dots, pills, an "n / N" counter, or nothing) and picks its side and colour. Without one each
  // layout keeps its own default: timed bars on desktop and custom templates, dots on a phone.
  const indicator = $derived<HeroIndicator>(heroTheme?.indicator ?? {})
  const indicatorColor = $derived(themeColorCss(indicator.color))

  // The artwork a slide paints: the custom theme hero binds both artworks, the stock layouts one.
  // A template also paints the key art and logo it binds, once they have loaded for that slide.
  function slideArtwork(m: Media | undefined): string[] {
    if (!m) return []
    if (heroTheme?.template) {
      const art = heroArt[extrasKey(m.id)]
      return [templateBackdrop(m) ?? banner(m), cover(m), ...[art?.keyart, art?.logo, art?.posterHd].filter((src): src is string => !!src)]
    }
    return [artworkMode === 'cover' || ($isMobile && showOverlay) ? cover(m) : showOverlay ? homeBackdrop(m) : banner(m)]
  }
  // A slide is committed only once its artwork has decoded (see hero-slides.ts): swapping first and
  // decoding second painted a skeleton, then popped to the image a few frames later — on the Deck's
  // zoomed WebKitGTK page that pop was the "random" flicker on every L1/R1 press and auto-advance
  // whose banner was not already hot in the cache. Decoded images are pinned in this small map so
  // WebKit's memory cache keeps the bitmap the incoming <img> is about to reuse.
  const heldArtwork = new Map<string, HTMLImageElement>()
  const slides = createSlideScheduler({
    decode(src) {
      if (typeof Image === 'undefined') return Promise.resolve(false)
      const img = new Image()
      img.decoding = 'async'
      img.src = src
      const decoded = typeof img.decode === 'function'
        ? img.decode()
        : new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('image failed')) })
      return decoded.then(() => {
        heldArtwork.set(src, img)
        if (heldArtwork.size > 12) heldArtwork.delete(heldArtwork.keys().next().value as string)
        return true
      }, () => false)
    },
    commit: commitSlide,
  })
  function commitSlide(n: number, direction: 1 | -1, ready: boolean) {
    if (!medias[n]) return
    if (fadeTransition && n !== i && medias[i] && motionAllowed()) startFade(() => applySlide(n, direction, ready))
    else applySlide(n, direction, ready)
  }
  function applySlide(n: number, direction: 1 | -1, ready: boolean) {
    if (!medias[n]) return
    navDirection = direction
    // Ready artwork settles BEFORE the swap, so the first paint of the new slide is the image
    // itself, never the skeleton. A slow or broken image keeps the old path: skeleton until the
    // <img> reports load/error.
    if (ready) loadedArtworkId = medias[n].id
    // A new slide never inherits the trailer hold of the one it replaces.
    if (n !== i) trailerFor = null
    i = n
    cycle += 1
    scheduleWarm()
  }
  // Decode the neighbouring slides a beat after each settle, so L1/R1 and the auto-advance land on
  // artwork that is already hot instead of paying the decode on the step itself.
  let warmTimer: ReturnType<typeof setTimeout> | undefined
  function scheduleWarm() {
    clearTimeout(warmTimer)
    const n = medias.length
    if (n < 2) return
    warmTimer = setTimeout(() => {
      slides.warm([...slideArtwork(medias[(i + 1) % n]), ...slideArtwork(medias[(i - 1 + n) % n])])
    }, 400)
  }
  $effect(() => () => { slides.cancel(); clearTimeout(warmTimer); clearTimeout(fadeTimer) })

  // API 4 `transition: "fade"`: the outgoing slide stays drawn while the incoming one comes in, a
  // 650 ms cross-fade. A template hero lays its outgoing copy over the incoming one and fades it out
  // (its buttons inert); the built-in layouts keep the outgoing artwork under the incoming slide,
  // which fades in. Reduced motion swaps at once, like the slide entrance. Every layer that animates
  // keeps a static translateZ(0) for its whole life in Game mode (the WebKitGTK layer-drop blink,
  // see the styles below).
  const FADE_MS = 650
  // Game mode runs the slide and copy entrances from script (gm-motion): their CSS animations
  // dropped a compositor layer as they ended and the banner blinked once per step. The outgoing
  // slide stays under the incoming one and fades with it, so a step is a crossfade rather than a
  // dip to the page colour. Everywhere else the slides keep their CSS animations (gameModeOnly).
  const slideIn = (carousel: boolean, shown: number): MotionParams => !carousel
    ? { gameModeOnly: true, duration: 0 }
    : fadeTransition
      ? { gameModeOnly: true, opacity: [0, shown], duration: FADE_MS, easing: linear }
      : { gameModeOnly: true, opacity: [0, shown], xPercent: [navDirection * 3, 0], scale: [1.015, 1], duration: 480, easing: quintOut }
  const slideOut = (carousel: boolean, shown: number): MotionParams =>
    ({ gameModeOnly: true, opacity: [0, shown], duration: carousel && !fadeTransition ? 480 : 0, easing: quintOut })
  // A template hero's outgoing copy fades out over the incoming one (`.running`). In Game mode its
  // keyframes ended with the same layer-drop blink, so there it fades from script instead.
  function fadeOutWhen(node: HTMLElement, running: boolean) {
    let frame = 0
    const run = (on: boolean) => {
      if (!on || frame || node.classList.contains('running')) return
      if (!get(gameMode)) { node.classList.add('running'); return }
      const start = performance.now()
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / FADE_MS)
        node.style.opacity = String(1 - t)
        frame = t < 1 ? requestAnimationFrame(step) : 0
      }
      frame = requestAnimationFrame(step)
    }
    run(running)
    return { update: run, destroy: () => cancelAnimationFrame(frame) }
  }
  const copyIn = (): MotionParams => fadeTransition
    ? { gameModeOnly: true, opacity: [0, 1], duration: FADE_MS, easing: linear }
    : { gameModeOnly: true, opacity: [0, 1], xPercent: [navDirection * 1.5, 0], y: [8, 0], duration: 360, easing: quintOut }
  const fadeTransition = $derived(showOverlay && heroTheme?.transition === 'fade')
  // `shown` once the outgoing copy's artwork is decoded (hidden until then, or its scrims drew over
  // the live slide for a frame without their image), `running` once it fades.
  let fadeFrom = $state<{ key: number; model: DisplayModel; art?: string; shown: boolean; running: boolean } | null>(null)
  let fadeGen = 0
  let pendingSlide: (() => void) | null = null
  let fadeTimer: ReturnType<typeof setTimeout> | undefined
  const motionAllowed = () => {
    const motion = get(motionPreference)
    return motion !== 'reduce' && (motion === 'full' || !matchMedia('(prefers-reduced-motion: reduce)').matches)
  }
  function startFade(apply: () => void) {
    clearTimeout(fadeTimer)
    // A step while the previous one still waits lands that one first, so quick presses all count.
    pendingSlide?.()
    pendingSlide = apply
    // The built-in layouts' outgoing artwork: the phone card's cover, the desktop banner (a desktop
    // hero showing covers just fades its incoming slide in).
    const art = !current ? undefined : get(isMobile) ? cover(current) : artworkMode === 'cover' ? undefined : backdropSrc || undefined
    fadeFrom = { key: (fadeFrom?.key ?? 0) + 1, model: themeModel, art, shown: false, running: false }
    // The outgoing slide is drawn again over the live one, still showing the same slide, and the swap
    // waits until that copy's artwork has painted: on the Deck a new layer's image can take a few
    // frames, and the incoming slide showed through it meanwhile.
    const gen = ++fadeGen
    void tick().then(outgoingDecoded).then(async () => {
      if (gen !== fadeGen) return
      if (fadeFrom) fadeFrom = { ...fadeFrom, shown: true }
      await nextFrames()
      if (gen !== fadeGen) return
      pendingSlide = null
      apply()
      if (fadeFrom) fadeFrom = { ...fadeFrom, running: true }
      fadeTimer = setTimeout(() => (fadeFrom = null), FADE_MS)
    })
  }
  const OUTGOING_PAINT_MS = 300
  async function outgoingDecoded() {
    const images = [...document.querySelectorAll<HTMLImageElement>('[data-slot="home.hero"] :is(.hero-fade-out, [data-state="leaving"]) img')]
    const decoded = Promise.all(images.map((img) => img.decode().catch(() => {})))
    await Promise.race([decoded, new Promise((resolve) => setTimeout(resolve, OUTGOING_PAINT_MS))])
  }
  // Decoded is not yet painted: two frames put the shown copy on screen before the slide changes under it.
  function nextFrames(): Promise<void> {
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  }

  // `now` (a finger swipe) moves at once: waiting for the incoming artwork to decode made a quick run
  // of phone swipes lag by an image fetch each. The skeleton shows until that cover lands.
  function go(n: number, direction?: 1 | -1, now = false) {
    if (n === i) { slides.cancel(); return }
    if (now) { slides.cancel(); commitSlide(n, direction ?? (n > i ? 1 : -1), slides.ready(slideArtwork(medias[n]))); return }
    slides.request(n, direction ?? (n > i ? 1 : -1), slideArtwork(medias[n]))
  }

  function step(direction: 1 | -1, now = false) {
    const n = medias.length
    // Rapid presses chain from the slide already on its way, not the one still on screen.
    if (n > 1) go(((slides.pending() ?? i) + direction + n) % n, direction, now)
  }

  // Swipe left/right to change the featured slide (only when there's more than one). `touch-pan-y`
  // on the container lets the browser own vertical scroll while horizontal swipes reach here.
  let touchX = 0
  let swiped = false
  let swipeResetFrame = 0
  function onTouchStart(e: TouchEvent) {
    touchX = e.touches[0].clientX
    swiped = false
    cancelAnimationFrame(swipeResetFrame)
  }
  function onTouchEnd(e: TouchEvent) {
    const n = medias.length
    if (n < 2) return
    const dx = e.changedTouches[0].clientX - touchX
    if (Math.abs(dx) < 40) return
    swiped = true
    // Suppress only the synthetic click generated by this swipe. Some WebViews omit that click;
    // leaving a boolean armed until the next real tap made the newly-arrived slide feel disabled.
    swipeResetFrame = requestAnimationFrame(() => (swiped = false))
    h.tap()
    // Game mode keeps the decode wait: it is what stops the Deck banner flicker (hero-slides.ts).
    step(dx < 0 ? 1 : -1, !$gameMode)
  }

  // Desktop counterpart to touch swiping. It is intentionally release-to-step rather than a
  // continuously moving DOM tree: the banner, scrims and controls remain compositor-stable while
  // held, then the existing directional entrance animation performs the previous/next transition.
  let heroPointer: number | null = null
  let heroDragX = 0
  let heroDragging = $state(false)
  function onHeroPointerDown(e: PointerEvent) {
    if (!$dragCarousels || e.pointerType !== 'mouse' || e.button !== 0 || medias.length < 2) return
    if ((e.target as HTMLElement | null)?.closest('button, a, input, select, textarea')) return
    heroPointer = e.pointerId
    heroDragX = e.clientX
    heroDragging = false
  }
  function onHeroPointerMove(e: PointerEvent) {
    if (heroPointer !== e.pointerId) return
    if (Math.abs(e.clientX - heroDragX) <= 5) return
    heroDragging = true
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch { /* optional */ }
    e.preventDefault()
  }
  function endHeroPointer(e: PointerEvent, navigate: boolean) {
    if (heroPointer !== e.pointerId) return
    const dx = e.clientX - heroDragX
    heroPointer = null
    try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId) } catch { /* optional */ }
    const didDrag = heroDragging
    heroDragging = false
    if (navigate && didDrag && Math.abs(dx) >= 48) {
      h.tap()
      step(dx < 0 ? 1 : -1)
    }
  }

  // A trackpad emits a burst of wheel events plus momentum for one two-finger swipe. Accumulate the
  // small opening deltas and step once. A fresh swipe can begin before macOS momentum has gone fully
  // quiet, so also re-arm when its new acceleration is clearly larger than the decaying tail.
  let heroWheelTotal = 0
  let heroWheelStepped = false
  let heroWheelSteppedAt = 0
  let heroWheelLastMagnitude = 0
  let heroWheelReset: ReturnType<typeof setTimeout> | undefined
  // Not in Game mode: WebKitGTK turns a finger swipe into wheel events, and the swipe already steps.
  function onHeroWheel(e: WheelEvent) {
    if (!$wheelScrollAcross || $gameMode || medias.length < 2 || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return
    e.preventDefault()
    const now = performance.now()
    const magnitude = Math.abs(e.deltaX)
    clearTimeout(heroWheelReset)
    heroWheelReset = setTimeout(() => {
      heroWheelTotal = 0
      heroWheelStepped = false
      heroWheelSteppedAt = 0
      heroWheelLastMagnitude = 0
    }, 180)
    if (heroWheelStepped) {
      const freshGesture = now - heroWheelSteppedAt > 160
        && magnitude >= Math.max(10, heroWheelLastMagnitude * 1.8)
      heroWheelLastMagnitude = magnitude
      if (!freshGesture) return
      heroWheelTotal = 0
      heroWheelStepped = false
    } else {
      heroWheelLastMagnitude = magnitude
    }
    heroWheelTotal += e.deltaX
    if (Math.abs(heroWheelTotal) < 24) return
    heroWheelStepped = true
    heroWheelSteppedAt = now
    h.tap()
    step(heroWheelTotal < 0 ? -1 : 1)
  }

  function openCurrent() {
    // A horizontal swipe ends with a synthetic click on some Android WebViews. Consume it so
    // changing slides never also opens the title underneath the finger.
    if (swiped) { swiped = false; return }
    h.tap()
    rememberDetail(current)
    oninfo?.(current)
  }

  // Auto-advance + scroll fade, only when there's an overlay (Home).
  $effect(() => {
    const n = medias.length
    if (!n || !showOverlay || heroTheme?.hidden) return
    // Track manual navigation too: changing `cycle` tears down/re-arms this one-shot timer and
    // restarts the compositor-only progress animation below.
    void cycle
    let timer: ReturnType<typeof setTimeout> | undefined
    // The home route is HIDDEN, not unmounted, while the player is up (see app/+layout.svelte's
    // `class:hidden={$playing || $androidMpvActive}`). Do not advance underneath mpv; restart a full
    // interval when the home page becomes visible again.
    const stalled = () => document.hidden || get(playing) || get(androidMpvActive)
    const arm = () => {
      if (timer) clearTimeout(timer)
      timer = undefined
      if (!stalled() && !trailerHeld && heroTheme?.rotate !== false && $motionPreference !== 'reduce' && ($motionPreference === 'full' || !matchMedia('(prefers-reduced-motion: reduce)').matches)) timer = setTimeout(() => step(1), DURATION)
    }
    arm()
    const onWake = () => arm()
    document.addEventListener('visibilitychange', onWake)
    const stopPlaying = playing.subscribe(onWake)
    const stopAndroidMpv = androidMpvActive.subscribe(onWake)
    const onScroll = () => (scrolled = (window.scrollY ?? 0) > 100)
    window.addEventListener('scroll', onScroll)
    // Steam Deck: L1/R1 step through the featured banners (dispatched by the gamepad translator
    // while on the home screen), unless a theme's bumper tabs own L1/R1. detail = -1 / +1; wraps.
    const onHeroNav = (e: Event) => { if (!get(bumperTabs)) step((e as CustomEvent<number>).detail < 0 ? -1 : 1) }
    window.addEventListener('hero-nav', onHeroNav)
    return () => {
      if (timer) clearTimeout(timer)
      cancelAnimationFrame(swipeResetFrame)
      clearTimeout(heroWheelReset)
      document.removeEventListener('visibilitychange', onWake)
      stopPlaying()
      stopAndroidMpv()
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('hero-nav', onHeroNav)
    }
  })

  // Game mode on WebKitGTK: the bar's 15 s compositor tween made it composite the whole Deck screen at
  // 60 Hz, which was nearly all of Home's idle cost (~40% CPU, ~20% GPU). A timer stepping it at
  // 15 fps jittered visibly on the Deck. The fill follows the display's frames from the slide clock.
  // WebKitGTK puts a scaled or translated layer's edge on whole pixels, so a fill growing ~8 px a
  // second jumped a pixel every 7 frames (measured on the Deck), and a layer plus a faded edge pixel
  // drifted a frame apart at each pixel. The fill is one gradient with a one-pixel soft edge instead,
  // which draws between pixels in a single paint. Quarter pixels: WebKitGTK repaints it ~30 times a
  // second here anyway, so finer writes only cost CPU. Like the auto-advance above, it restarts when
  // Home comes back from under the player. Chromium (WebView2, Android, CEF) keeps the CSS scaleX
  // keyframe on its compositor: this loop repainted the fill on the page's main thread every frame
  // (the CEF spike's Home idle). The WebKitGTK branch goes with the Linux CEF port.
  const scriptedBar = isWebKitGtk()
  $effect(() => {
    if (!$gameMode || !scriptedBar || !medias.length || !showOverlay || heroTheme?.hidden) return
    void cycle
    let start = 0
    let frame = 0
    const painted = new WeakMap<HTMLElement, number>()
    const colors = new WeakMap<HTMLElement, string>()
    const paint = () => {
      const progress = Math.min(1, (performance.now() - start) / DURATION)
      // Searched inside the banner only: a whole-document search each frame grew with every Home row.
      for (const bar of document.querySelector('[data-slot="home.hero"]')?.querySelectorAll<HTMLElement>('.hero-progress') ?? []) {
        // Scrolled out of view: a write would still cost a full-screen composite.
        if (bar.getBoundingClientRect().bottom <= 0) continue
        const edge = Math.round(progress * bar.offsetWidth * 4) / 4
        if (painted.get(bar) === edge) continue
        painted.set(bar, edge)
        // The template's or theme's fill colour, read before the gradient replaces it.
        if (!colors.has(bar)) colors.set(bar, getComputedStyle(bar).backgroundColor)
        bar.style.translate = '0 0'
        bar.style.background = `linear-gradient(90deg, ${colors.get(bar)} ${edge}px, transparent ${edge + 1}px)`
      }
      frame = progress < 1 ? requestAnimationFrame(paint) : 0
    }
    const restart = () => {
      cancelAnimationFrame(frame)
      start = performance.now()
      if (document.hidden || get(playing) || get(androidMpvActive)) return
      // On the next frame, not now: Home is still being built here, and the bar's measuring forced a
      // whole layout of it in the middle (143 ms of a 0.4 s Back to Home on the Deck).
      frame = requestAnimationFrame(paint)
    }
    restart()
    document.addEventListener('visibilitychange', restart)
    const stopPlaying = playing.subscribe(restart)
    const stopAndroidMpv = androidMpvActive.subscribe(restart)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', restart)
      stopPlaying()
      stopAndroidMpv()
    }
  })

  // Countdown targets are absolute in current AniList responses. Keep a response-time fallback for
  // an older cached object that only has timeUntilAiring, and update the compact badge once a second.
  $effect(() => {
    void medias
    countdownOrigin = Date.now()
  })
  const current = $derived(medias[Math.min(i, Math.max(0, medias.length - 1))])
  // API 6 `hero.preview` / `detail.preview: "trailer"`. The slide whose trailer is playing holds the
  // rotation (`arm` above) until the trailer ends. A width-scaled series banner gets none: the page's
  // content layer covers it (AnimeDetail), so its mute button could never be clicked.
  const trailerOn = $derived(showOverlay ? heroTheme?.preview === 'trailer' : seriesTheme?.preview === 'trailer' && !bannerScale)
  let trailerFor = $state<number | null>(null)
  const trailerHeld = $derived(trailerFor !== null && trailerFor === current?.id)
  // Slides whose trailer ran to its end during this Home visit: each plays at most once, so an idle
  // Home ends up rotating artwork only. Plain on purpose: it is read when a slide's trailer mounts,
  // and the trailer that just ended fades out undisturbed (its own `finished` keeps it from replaying).
  const played = new Set<number>()
  const currentLogo = $derived(current?.logoImage && !failedLogos.includes(current.logoImage) ? current.logoImage : '')
  function logoFailed(event: Event) {
    const src = (event.currentTarget as HTMLImageElement).src
    if (!failedLogos.includes(src)) failedLogos = [...failedLogos, src]
  }
  // API 3 extras the hero template binds (key art, a logo, the age rating, audio): loaded for every
  // slide, the current one first, and nothing at all for a template that binds none. The artwork
  // and the rate-limited rating and audio lookups load separately, so a slide never waits on those.
  const heroNeeds = $derived(templateNeeds(heroTheme?.template))
  // The loader keys on primitives. Home builds a new slide array on every catalog emission and
  // `heroNeeds` is a new Set whenever the theme recomputes; re-running on those identities asked
  // for every slide again.
  const heroNeedsKey = $derived([...heroNeeds].sort().join(','))
  const heroIds = $derived(medias.map((media) => media.id).join(','))
  // Results per extras set and title, so a theme that binds more extras loads them again.
  const extrasKey = (id: number) => `${heroNeedsKey}|${id}`
  let heroArt = $state<Record<string, TitleExtras>>({})
  let heroMeta = $state<Record<string, TitleExtras>>({})
  // What has been asked for. A plain Set, not $state: the effect below both reads and writes it.
  // Nothing drops a result on teardown: one for a slide no longer shown is simply unused.
  const requestedExtras = new Set<string>()
  $effect(() => {
    const needsKey = heroNeedsKey
    void heroIds
    if (!needsKey) return
    const needs = untrack(() => heroNeeds)
    const list = untrack(() => medias)
    const first = Math.min(untrack(() => i), Math.max(0, list.length - 1))
    const fresh: Media[] = []
    for (const media of [...list.slice(first), ...list.slice(0, first)]) {
      const key = `${needsKey}|${media.id}`
      if (requestedExtras.has(key)) continue
      requestedExtras.add(key)
      fresh.push(media)
    }
    if (!fresh.length) return
    // Before the per-slide loads: their audio lookups wait for this batch.
    primeTitleExtras(fresh, needs)
    const art = artNeeds(needs)
    const meta = metaNeeds(needs)
    for (const media of fresh) {
      const key = `${needsKey}|${media.id}`
      if (art.size) {
        void loadTitleExtras(media, art).then((value) => {
          heroArt = { ...heroArt, [key]: value }
          // The neighbours' warm-up picks up artwork that arrived after it ran.
          scheduleWarm()
        })
      }
      if (meta.size) void loadTitleExtras(media, meta).then((value) => { heroMeta = { ...heroMeta, [key]: value } })
    }
  })
  const currentArt = $derived(current ? heroArt[extrasKey(current.id)] : undefined)
  const currentExtras = $derived(current ? { ...heroMeta[extrasKey(current.id)], ...currentArt } : undefined)
  // A template that shows key art or a logo waits up to 1.5 s for them, so the slide does not
  // flash the catalog banner and the text title before swapping.
  const heroArtNeeded = $derived(heroNeeds.has('keyart') || heroNeeds.has('logo') || heroNeeds.has('posterHd'))
  let extrasWaitOver = $state(false)
  $effect(() => {
    void current?.id
    extrasWaitOver = false
    const timer = setTimeout(() => (extrasWaitOver = true), 1500)
    return () => clearTimeout(timer)
  })
  // Key art for slides without a catalog banner, wherever a Home hero shows wide artwork: izumi's own
  // desktop banner (key art before a trailer still, see hero-art.ts) and a template with API 4
  // `hero.art: "banner-cover"`. Asked for every such slide at once (ani.zip answers from its cache
  // for later visits), so a step rarely waits; the current slide waits for it as long as a
  // template waits for its extras, then does without.
  const backdropLookups = $derived(showOverlay && !artwork && (heroTheme?.template ? heroTheme.art === 'banner-cover' : !$isMobile && artworkMode === 'backdrop'))
  let backdropKeyart = $state<Record<number, string | null>>({})
  // A plain Set, not $state: the effect below both reads and writes it.
  const requestedKeyart = new Set<number>()
  $effect(() => {
    void heroIds
    if (!backdropLookups) return
    for (const media of untrack(() => medias)) {
      if (!heroNeedsKeyart(media) || requestedKeyart.has(media.id)) continue
      requestedKeyart.add(media.id)
      void loadTitleExtras(media, KEYART_ONLY).then((value) => {
        backdropKeyart = { ...backdropKeyart, [media.id]: value.keyart ?? null }
        scheduleWarm()
      })
    }
  })
  /** A slide's key art for its backdrop; the current slide stops waiting with the extras wait. */
  function keyartOf(m: Media): HeroKeyart {
    const found = backdropKeyart[m.id]
    if (found !== undefined) return found
    return m.id === current?.id && extrasWaitOver ? null : undefined
  }
  /** izumi's own desktop banner on Home (`hero.art` may drop the trailer still). */
  const homeBackdrop = (m: Media) => heroBackdrop(m, keyartOf(m), heroTheme?.art ?? 'banner', failedArtwork)
  /** A template's `backdrop` under `hero.art: "banner-cover"`; undefined keeps izumi's own `banner()`. */
  const templateBackdrop = (m: Media) => (heroTheme?.art === 'banner-cover' ? heroBackdrop(m, keyartOf(m), 'banner-cover') : undefined)
  // API 4 `hero.art: "banner-cover"`: a template's `backdrop` waits for the key art of a slide without
  // a banner as it waits for the artwork it binds, then takes the cover rather than a trailer still.
  const backdropPending = $derived(!!heroTheme?.template && heroTheme.art === 'banner-cover' && !!current && keyartOf(current) === undefined && heroNeedsKeyart(current))
  const extrasPending = $derived(((heroArtNeeded && !!current && !currentArt) || backdropPending) && !extrasWaitOver)
  // API 3 `scale: "wide"` and `bleed` shape a template hero on wider windows; phones keep `mobileHeight`.
  const wideScale = $derived(!$isMobile && heroTheme?.scale === 'wide')
  // Bleed belongs to the wide scale: the other scales do not add it to their height, so lifting the
  // content above it would clip them.
  const heroBleed = $derived(wideScale && heroTheme?.template ? heroTheme.bleed ?? 0 : 0)
  const artworkReady = $derived(loadedArtworkId === current?.id)
  const artworkSettled = () => { loadedArtworkId = current.id; scheduleWarm() }
  // The wide artwork. Home paints the banner and steps to the cover when the banner fails after its
  // retries or is YouTube's placeholder still; the series page paints what it chose and asks it for
  // the next candidate. A failure never counts as settled: WebKitGTK fires `error` on a 404, which
  // left an empty hero.
  let failedArtwork = $state<string[]>([])
  const backdropSrc = $derived.by(() => {
    if (!current) return ''
    if (artwork) return 'src' in artwork ? artwork.src : ''
    // Home: the banner, key art, then a trailer still or the cover (hero-art.ts); '' while the key
    // art of a slide without a banner is still on its way.
    if (showOverlay) return homeBackdrop(current)
    const wide = banner(current)
    return wide && !failedArtwork.includes(wide) ? wide : cover(current)
  })
  // izumi's own desktop banner: a slide still waiting for its key art has nothing to show, however it
  // was committed, so it keeps its placeholder until the artwork it gets has loaded (the <img> settles it).
  $effect(() => {
    if (backdropLookups && !heroTheme?.template && current && !backdropSrc && loadedArtworkId === current.id) loadedArtworkId = null
  })
  function backdropFailed(src: string) {
    if (artwork) { onartworkfailed?.(src); return }
    // Nothing further to step to: settle on what is there rather than hold the skeleton forever.
    if (src === cover(current) || failedArtwork.includes(src)) { artworkSettled(); return }
    failedArtwork = [...failedArtwork, src]
  }
  function backdropLoaded(event: Event) {
    const image = event.currentTarget as HTMLImageElement
    const src = baseImageSrc(image.getAttribute('src'))
    if (isPlaceholderThumb(src, image.naturalWidth)) backdropFailed(src)
    else artworkSettled()
  }
  // A series page without a banner or key art shows a wash, which has nothing to wait for.
  $effect(() => { if (artwork?.kind === 'wash' && current) loadedArtworkId = current.id })
  // Accent: tint everything off the cover's dominant color; theme fallback.
  const accent = $derived(current?.coverImage?.color || 'hsl(346.6 79.12% 51.18%)')
  const nextAiring = $derived(current?.nextAiringEpisode)
  const nextAiringAt = $derived(
    nextAiring?.airingAt ?? (nextAiring ? countdownOrigin / 1000 + nextAiring.timeUntilAiring : 0),
  )
  const nextAiringLabel = $derived(
    nextAiring?.episode && nextAiringAt
      ? `Episode ${nextAiring.episode} in ${airingCountdown(nextAiringAt, clock)}`
      : '',
  )
  const nextAiringAccessibleLabel = $derived(
    nextAiring?.episode && nextAiringAt
      ? `Episode ${nextAiring.episode} airs in ${airingCountdownAccessible(nextAiringAt, clock)}`
      : '',
  )
  // The compact badge only shows seconds inside the last minute; beyond that its text is
  // minute-granular, so a 1 s tick just recomputed two labels 60×/min for nothing (measurable on
  // the Deck iGPU while idling on Home). Tick fast only when the countdown is nearly over, and not
  // at all under a player or in the background (live-clock.ts).
  const heroClockTickMs = $derived(nextAiringAt && nextAiringAt - clock / 1000 < 90 ? 1_000 : 15_000)
  $effect(() => {
    if (!showOverlay) return
    return liveInterval(() => (clock = Date.now()), heroClockTickMs)
  })
  const productionLabel = $derived(current?.studios?.nodes?.[0]?.name || season(current))
  const featuredRankLabel = $derived(current?.featuredRank
    ? `#${current.featuredRank.position} in ${current.featuredRank.label}` : '')
  const featuredAward = $derived(current ? findTopAnimeAward(title(current)) : null)
  const scoreColor = (s?: number) =>
    s == null ? 'text-white/70' : s >= 75 ? 'text-green-400' : s >= 65 ? 'text-orange-400' : 'text-red-400'
  const cleanDesc = (d?: string) => (d ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
  // Only a template reads the finished mark, so izumi's own hero never subscribes to its stores.
  const themeModel = $derived(current ? mediaDisplayModel(current, {
    description: cleanDesc(current.description), rank: featuredRankLabel,
    rankPosition: current.featuredRank?.position, poster: cover(current), backdrop: heroTheme?.art === 'banner-cover' ? templateBackdrop(current) || undefined : banner(current),
    logo: currentLogo || currentExtras?.logo || undefined,
    keyart: currentExtras?.keyart, ageRating: currentExtras?.ageRating, audio: currentExtras?.audio,
    ...(currentArt?.posterHd ? { posterHd: currentArt.posterHd } : {}),
    ...(heroTheme?.template || heroTheme?.rank ? { completed: $seriesCompletion(current) ? 'Completed' : undefined } : {}),
    slide: i + 1, slides: medias.length,
  }, 0, clock) : {})
  const templateActions = $derived<Partial<Record<ThemeAction, () => void>>>(current ? {
    details: oninfo ? () => themeAction(() => { rememberDetail(current); oninfo?.(current) }) : undefined,
    play: onplay ? () => themeAction(() => { rememberDetail(current); onplay?.(current) }) : undefined,
    favorite: onfav ? () => themeAction(() => onfav?.(current)) : undefined,
    list: onlist ? () => themeAction(() => onlist?.(current)) : undefined,
    previous: medias.length > 1 ? () => themeAction(() => step(-1)) : undefined, next: medias.length > 1 ? () => themeAction(() => step(1)) : undefined,
  } : {})
  // The fading copy draws the same buttons, inert: they do nothing and take no focus.
  const fadeActions = $derived(Object.fromEntries(Object.entries(templateActions).filter(([, action]) => action).map(([name]) => [name, () => {}])) as Partial<Record<ThemeAction, () => void>>)
  // Home hero only, and only while a theme stylesheet is applied: publish the current artwork's colour so the theme can tint the page behind it.
  $effect(() => {
    if (!showOverlay || !current || $themeCssStatus.state !== 'applied') return
    const src = banner(current) || cover(current)
    let cancelled = false
    void sampleAmbient(src, current.coverImage?.color).then((rgb) => {
      if (cancelled) return
      // An unreadable image clears the value, so the stylesheet's var() fallback applies instead of
      // the previous slide's colour.
      if (rgb) document.documentElement.style.setProperty('--hero-ambient-rgb', rgb)
      else document.documentElement.style.removeProperty('--hero-ambient-rgb')
    })
    return () => { cancelled = true }
  })
  $effect(() => () => { if (showOverlay) document.documentElement.style.removeProperty('--hero-ambient-rgb') })
  function themeAction(action: () => void) {
    if (swiped) { swiped = false; return }
    action()
  }
</script>

<!-- Themed slide indicator shared by the three hero layouts. `fallback` is the stock colour of the
     layout it replaces; `place` positions the row. Buttons keep a finger-sized hit area via ::before,
     which is why the drawn shape lives on an inner span (overflow:hidden on the button would clip
     the hit area too). -->
{#snippet slideIndicator(kind: NonNullable<HeroIndicator['style']>, fallback: string, place: string, defaultPosition: NonNullable<HeroIndicator['position']>)}
  {@const position = indicator.position ?? defaultPosition}
  {#if kind !== 'none' && medias.length > 1}
    <div data-part="hero.indicator" data-variant={kind} data-hero-indicator={kind} class="hero-indicator pointer-events-none z-20 items-center gap-1.5 {position === 'start' ? 'justify-start' : position === 'center' ? 'justify-center' : 'justify-end'} {place}" style:--hero-ind={indicatorColor ?? fallback}>
      {#if kind === 'counter'}
        <span data-part="hero.counter" class="rounded-full border border-white/15 bg-black/55 px-2.5 py-1 text-[0.68rem] tabular-nums font-black text-white shadow-lg backdrop-blur"><span style="color:var(--hero-ind)">{i + 1}</span><span class="text-white/60"> / {medias.length}</span></span>
      {:else}
        {#each medias as _, idx (idx)}
          <button data-part="hero.dot" data-active={idx === i || undefined} data-past={idx < i || undefined} type="button" data-focusable={controllerUi ? undefined : ''} tabindex={controllerUi ? -1 : undefined} onclick={() => go(idx)} aria-label={`Slide ${idx + 1}`} aria-current={idx === i ? 'true' : undefined}
                  class="pointer-events-auto relative block before:absolute before:-inset-x-1.5 before:-inset-y-3 before:content-['']">
            <span data-part="hero.dot.track" class="block overflow-hidden rounded-full transition-all duration-300
              {kind === 'bars' ? `h-1 bg-white/25 ${idx === i ? 'w-10' : 'w-5'}` : ''}
              {kind === 'dots' ? `size-1.5 ${idx === i ? '' : 'bg-white/40'}` : ''}
              {kind === 'pills' ? `h-1.5 ${idx === i ? 'w-5' : 'w-1.5 bg-white/40'}` : ''}"
              style:background={kind !== 'bars' && idx === i ? 'var(--hero-ind)' : undefined}>
              {#if kind === 'bars'}
                {#if idx === i}
                  {#key cycle}<span data-part="hero.dot.fill" class="hero-progress block h-full" style="background:var(--hero-ind)"></span>{/key}
                {:else}
                  <span data-part="hero.dot.fill" class="block h-full origin-left" style="transform:scaleX({idx < i && indicator.past !== 'empty' ? 1 : 0});background:var(--hero-ind)"></span>
                {/if}
              {/if}
            </span>
          </button>
        {/each}
      {/if}
    </div>
  {/if}
{/snippet}

<!-- Snippet arguments are getters: `media` is whichever slide is current when it is read, even in a
     callback from a leaving slide. The keyed each remounts the trailer per slide and hands its callbacks
     that slide's id as a plain value, so a late report from a leaving slide only ever names that slide.
     On Home the mute button sits top right: the copy layer spans the bottom. izumi's banner reaches up
     under the top bar by --theme-shell-top, hence twice that; a template's trailer box starts at its own top. -->
{#snippet slideTrailer(media: Media)}
  {#each [media.id] as slide (slide)}
    <BackdropTrailer id={youtubeTrailerId(media.trailer)} title={title(media)} enabled={trailerOn && !played.has(slide)}
      dwell={showOverlay ? HERO_TRAILER_DWELL : DETAIL_TRAILER_DWELL}
      part={showOverlay ? 'hero.video' : 'detail.video'} mutePart={showOverlay ? 'hero.mute' : 'detail.mute'}
      muteClass={!showOverlay ? 'right-8 top-24 z-30' : heroTheme?.template ? 'right-4 top-[calc(var(--theme-shell-top,2rem)+0.75rem)] z-30' : 'right-[4vw] top-[calc(var(--theme-shell-top,2rem)*2+0.75rem)] z-30'}
      onplaying={() => (trailerFor = slide)}
      onended={(natural) => {
        if (trailerFor === slide) trailerFor = null
        // Stopped early, the auto-advance restarts a full interval: bumping `cycle` restarts its marker too.
        if (!natural && slide === current?.id) cycle += 1
        if (natural) played.add(slide)
        if (natural && showOverlay && slide === current?.id && medias.length > 1 && heroTheme?.rotate !== false) step(1)
      }} />
  {/each}
{/snippet}
{#snippet heroTrailer()}{@render slideTrailer(current)}{/snippet}

{#if current && !heroTheme?.hidden}
  {#if heroTheme?.template}
    <section data-slot="home.hero" data-variant="template" data-nav-row data-theme-hero aria-label="Featured" class="theme-custom-hero select-none" class:theme-banner-scale={bannerScale} class:theme-wide-scale={wideScale} class:theme-hero-bleed={heroBleed > 0} data-pending={extrasPending || undefined} class:cursor-grab={$dragCarousels && medias.length > 1} class:cursor-grabbing={heroDragging} style:height={bannerScale || wideScale ? undefined : `${($isMobile ? heroTheme.mobileHeight : heroTheme.height) ?? 46}vh`} style:--hero-bleed={heroBleed > 0 ? `${heroBleed}px` : undefined} style:--theme-hero-interval={`${DURATION}ms`} ontouchstart={onTouchStart} ontouchend={onTouchEnd} onpointerdown={onHeroPointerDown} onpointermove={onHeroPointerMove} onpointerup={(e) => endHeroPointer(e, true)} onpointercancel={(e) => endHeroPointer(e, false)} onwheel={onHeroWheel}>
      <ThemeNode node={heroTheme.template} model={themeModel} eager titleHeading actions={templateActions} trailer={trailerOn ? heroTrailer : undefined} />
      {#if fadeFrom}
        {#key fadeFrom.key}
          <!-- The same markup as the live slide (its title an h1 too), so heading styles never change
               as the fade starts; aria-hidden keeps the copy's heading out of the page outline. -->
          <div class="hero-fade-out" class:hero-fade-pending={!fadeFrom.shown} aria-hidden="true" inert use:fadeOutWhen={fadeFrom.running}><ThemeNode node={heroTheme.template} model={fadeFrom.model} eager titleHeading actions={fadeActions} /></div>
        {/key}
      {/if}
      {#if medias.length > 1}
        <button type="button" data-focusable={controllerUi ? undefined : ''} tabindex={controllerUi ? -1 : undefined}
                data-part="hero.edge" data-dir="previous" aria-label="Previous featured title" onclick={() => step(-1)}
                class="hero-edge group absolute left-0 top-1/2 z-20 hidden h-28 w-16 -translate-y-1/2 place-items-center sm:grid">
          <span class="grid size-10 -translate-x-2 place-items-center rounded-full border border-white/15 bg-black/65 text-white opacity-0 shadow-xl backdrop-blur transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100">
            <ChevronLeft size={23} />
          </span>
        </button>
        <button type="button" data-focusable={controllerUi ? undefined : ''} tabindex={controllerUi ? -1 : undefined}
                data-part="hero.edge" data-dir="next" aria-label="Next featured title" onclick={() => step(1)}
                class="hero-edge group absolute right-0 top-1/2 z-20 hidden h-28 w-16 -translate-y-1/2 place-items-center sm:grid">
          <span class="grid size-10 translate-x-2 place-items-center rounded-full border border-white/15 bg-black/65 text-white opacity-0 shadow-xl backdrop-blur transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100">
            <ChevronRight size={23} />
          </span>
        </button>
        {#if indicator.style}
          {@render slideIndicator(indicator.style, '#ffffff', 'absolute inset-x-8 bottom-3 flex', 'start')}
        {:else}
        <div data-part="hero.indicator" data-variant="default" class="hero-pips absolute bottom-3 left-8 z-20 flex items-center gap-2">
          {#each medias as _, idx (idx)}
            <button data-part="hero.dot" data-active={idx === i || undefined} type="button" data-focusable={controllerUi ? undefined : ''} tabindex={controllerUi ? -1 : undefined} onclick={() => go(idx)} aria-label={`Featured title ${idx + 1}`}
                    class="hero-pip overflow-hidden rounded-sm bg-white/20 transition-[width] duration-300"
                    style="width:{idx === i ? '5rem' : '2.7rem'}">
              {#if idx === i}
                {#key cycle}
                  <div class="hero-progress h-full bg-white"></div>
                {/key}
              {/if}
            </button>
          {/each}
        </div>
        {/if}
      {/if}
    </section>
  {:else if $isMobile && showOverlay}
    <!-- Mobile Home: a CONTAINED poster block (not a full-bleed banner) — reads far better on a
         phone (Netflix-style). Portrait cover art, dark bottom scrim, title/meta/genres + Watch,
         swipeable with dot pips. -->
    <!-- Height in vh (not a portrait aspect ratio): stays bounded + usable in landscape, where a
         3/4 aspect on a wide viewport overflowed the screen. A touch smaller than before. -->
    <div
      data-slot="home.hero"
      data-variant="phone"
      class="relative mx-4 mb-6 h-[46vh] touch-pan-y overflow-hidden rounded-2xl shadow-xl {$isAndroid ? 'android-hero-press' : ''}"
      class:hero-fade={fadeTransition}
      style="--accent:{accent}"
      style:height={heroTheme?.mobileHeight ? `${heroTheme.mobileHeight}vh` : undefined}
      role="group"
      aria-label="Featured"
      ontouchstart={onTouchStart}
      ontouchend={onTouchEnd}
    >
      {#if fadeFrom?.art}
        {#key fadeFrom.key}
          <div data-part="hero.slide" data-state="leaving" aria-hidden="true" class="absolute inset-0">
            <img data-part="hero.art" src={fadeFrom.art} alt="" draggable="false" class="relative h-full w-full object-cover" />
          </div>
        {/key}
      {/if}
      {#key current.id}
        <div data-part="hero.slide" class="hero-slide-in hero-carousel-slide absolute inset-0" style="--hero-enter-x:{navDirection * 3}%"
             in:motion={slideIn(true, 1)} out:motion={slideOut(true, 1)}>
          {#if !artworkReady}<div class="absolute inset-0 skeloader"></div>{/if}
          <img data-part="hero.art" src={cover(current)} alt="" draggable="false" loading="eager" decoding="async" fetchpriority="high"
               onload={artworkSettled} onerror={artworkSettled}
               class="hero-artwork relative h-full w-full object-cover transition-opacity duration-200 {artworkReady ? 'opacity-100' : 'opacity-0'}" />
        </div>
      {/key}
      <div data-part="hero.scrim" class="absolute inset-0 bg-gradient-to-t from-black/95 via-black/25 to-transparent"></div>
      {#if $isAndroid && oninfo}
        <!-- Whole-card Android hit target. It sits above the artwork but below the explicit
             actions, so Watch/Details/pips retain their own behaviour. -->
        <button type="button" data-focusable class="android-hero-hit absolute inset-0 z-10"
                onclick={openCurrent} aria-label={`View details for ${title(current)}`}></button>
      {/if}
      <!-- Copy and rank share one layer. The copy fills the card from the bottom. The rank says where
           the carousel placed this title, so it takes the free top-right corner, as the desktop
           chip does, rather than a row under the actions. The layer wraps: when the card is too
           short for both (a phone in landscape), the chip moves to a second column past the right
           edge, which the card clips, instead of landing on the title. -->
      <div class="pointer-events-none absolute inset-0 z-20 flex flex-col-reverse flex-wrap justify-between">
        <div class="flex w-full flex-col gap-2 p-4">
          {#if featuredAward}
            <div class="flex flex-wrap gap-1.5">
              <a href={animeAwardHref(featuredAward)} data-focusable class="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-orange-300/20 bg-black/65 px-2.5 py-1 text-[0.68rem] font-black text-white shadow-lg backdrop-blur transition-colors hover:border-orange-300/50 hover:bg-black/80">
                <Award size={12} class="text-orange-300" aria-hidden="true" />Crunchyroll · {featuredAward.year} {featuredAward.category}
              </a>
            </div>
          {/if}
          {#if currentLogo}
            <h1 data-part="hero.logo" aria-label={title(current)} class="h-16 w-[82%]">
              <img src={currentLogo} alt="" loading="eager" decoding="async"
                   onerror={logoFailed}
                   class="h-full w-full object-contain object-left drop-shadow-[2px_2px_5px_rgba(0,0,0,.9)]" />
            </h1>
          {:else}
            <h1 data-part="hero.title" class="line-clamp-2 text-2xl font-black leading-tight text-white drop-shadow-[2px_2px_4px_rgba(0,0,0,.9)]">{title(current)}</h1>
          {/if}
          <div data-part="hero.meta" class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-white/90
                      [&>span:not(:first-child)]:before:mr-2 [&>span:not(:first-child)]:before:text-white/40 [&>span:not(:first-child)]:before:content-['•']">
            {#if format(current)}<span>{format(current)}</span>{/if}
            {#if totalEpisodes(current) > 1}<span>{totalEpisodes(current)} eps</span>{/if}
            {#if current.duration}<span>{current.duration} min</span>{/if}
            {#if current.averageScore}<span class={scoreColor(current.averageScore)}>{current.averageScore}% score</span>{/if}
            {#if !nextAiringLabel && status(current)}<span>{status(current)}</span>{/if}
          </div>
          {#if nextAiringLabel || current.genres?.length}
            <div class="flex flex-wrap items-center gap-1.5">
              {#if nextAiringLabel}
                <span aria-label={nextAiringAccessibleLabel} class="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-2.5 py-1 text-[0.7rem] font-black tabular-nums text-white shadow-lg backdrop-blur">
                  <Clock3 size={12} aria-hidden="true" />{nextAiringLabel}
                </span>
              {/if}
              {#each current.genres?.slice(0, 3) ?? [] as g (g)}
                <span class="rounded-full border border-white/10 bg-white/15 px-2.5 py-0.5 text-[0.7rem] font-bold text-white/90">{g}</span>
              {/each}
            </div>
          {/if}
          <div data-part="hero.actions" class="mt-1 flex items-center gap-2">
            <button data-focusable onclick={() => { rememberDetail(current); onplay?.(current) }}
                    class="pointer-events-auto flex flex-1 items-center justify-center gap-2 rounded-lg py-2.5 font-bold text-black shadow-lg"
                    style="background:var(--accent)">
              <Play size={18} fill="currentColor" /> Watch
            </button>
            <button data-focusable onclick={() => { rememberDetail(current); oninfo?.(current) }}
                    class="pointer-events-auto flex items-center gap-2 rounded-lg bg-white/15 px-4 py-2.5 font-bold text-white backdrop-blur">
              <Info size={18} /> Details
            </button>
          </div>
          {#if indicator.style}
            {@render slideIndicator(indicator.style, '#ffffff', 'mt-1.5 flex', 'center')}
          {:else if medias.length > 1}
            <div data-part="hero.indicator" data-variant="default" class="mt-1.5 flex justify-center gap-1.5">
              {#each medias as _, idx (idx)}
                <!-- The dots are 6px tall; a finger needs more than that. The pseudo-element grows each
                     hit area to ~30px without changing what is drawn or spacing the row apart. -->
                <button data-part="hero.dot" data-active={idx === i || undefined} type="button" onclick={() => go(idx)} aria-label={`Slide ${idx + 1}`}
                        class="pointer-events-auto relative h-1.5 rounded-full transition-all duration-300 before:absolute before:-inset-x-1.5 before:-inset-y-3 before:content-[''] {idx === i ? 'w-5 bg-white' : 'w-1.5 bg-white/40'}"></button>
              {/each}
            </div>
          {/if}
        </div>
        {#if featuredRankLabel && !heroTheme?.rankHidden}
          <div class="mr-3 mt-3 flex max-w-[calc(100%-1.5rem)] self-end">
            {#if heroTheme?.rank}<ThemeNode node={heroTheme.rank} model={themeModel} />{:else}
            <span class="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-white/15 bg-black/65 px-2.5 py-1 text-[0.68rem] font-black text-white shadow-lg backdrop-blur">
              <TrendingUp size={12} class="shrink-0 text-orange-300" aria-hidden="true" /><span class="truncate">{featuredRankLabel}</span>
            </span>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  {:else}
  <div
    data-slot={showOverlay ? 'home.hero' : 'detail.banner'}
    data-variant="desktop"
    data-nav-row
    data-art={showOverlay ? undefined : artwork?.kind}
    class="hero-root relative mb-6 h-[40vh] touch-pan-y select-none transition-opacity duration-500 {bannerScale ? 'theme-banner-scale mb-0' : seriesBannerHeight ? '' : showOverlay ? 'sm:h-[50vh]' : controllerUi ? 'sm:h-[42vh]' : 'sm:h-[48vh]'} {scrolled ? 'opacity-40' : 'opacity-100'}"
    class:cursor-grab={$dragCarousels && medias.length > 1}
    class:cursor-grabbing={heroDragging}
    class:game-home-hero={controllerUi && showOverlay}
    class:hero-fade={fadeTransition}
    style="--accent:{accent}"
    style:height={bannerScale ? undefined : seriesBannerHeight ? `${seriesBannerHeight}vh` : heroTheme?.height ? `${heroTheme.height}vh` : undefined}
    style:--theme-hero-interval={`${DURATION}ms`}
    role="group"
    aria-label="Featured"
    ontouchstart={onTouchStart}
    ontouchend={onTouchEnd}
    onpointerdown={onHeroPointerDown}
    onpointermove={onHeroPointerMove}
    onpointerup={(e) => endHeroPointer(e, true)}
    onpointercancel={(e) => endHeroPointer(e, false)}
    onwheel={onHeroWheel}
  >
    <!-- Full-bleed banner: on desktop it breaks out of main's left margin (behind the sidebar
         rail, `--theme-shell-left`) and up under the frameless titlebar, or under the whole top
         bar (`--theme-shell-top`): a theme can leave that bar transparent, and a 2rem reach left
         a band of page background above the artwork. With a top or bottom navigation bar the
         left margin is 0, so the offset follows the variable: a fixed -left-14 left a 56px band
         of page background at the right. On mobile there's no sidebar/titlebar, so it sits flush
         with the viewport edge. Keyed for a crossfade. -->
    <div class="pointer-events-none absolute left-[calc(-1*var(--theme-shell-left,0px))] top-0 h-[calc(100%+2rem)] w-screen overflow-hidden sm:top-[calc(-1*var(--theme-shell-top,2rem))] sm:h-[calc(100%+var(--theme-shell-top,2rem))]">
      {#if fadeFrom?.art}
        {#key fadeFrom.key}
          <div data-part="hero.slide" data-state="leaving" aria-hidden="true" class="absolute inset-0" style="opacity:.7">
            <img data-part="hero.art" src={fadeFrom.art} alt="" draggable="false" class="relative h-full w-full object-cover" style="object-position:center 20%" />
          </div>
        {/key}
      {/if}
      {#key current.id}
        <div data-part="hero.slide" class="hero-slide-in absolute inset-0" class:hero-carousel-slide={showOverlay} style="--hero-enter-x:{navDirection * 3}%;--hero-final-opacity:{bannerScale && !showOverlay ? .5 : .7}"
             in:motion={slideIn(showOverlay, .7)} out:motion={slideOut(showOverlay, .7)}>
          {#if !artworkReady}<div class="absolute inset-0 skeloader"></div>{/if}
          {#if artworkMode === 'cover'}
            <img src={cover(current)} alt="" aria-hidden="true" draggable="false" loading="eager" decoding="async"
                 class="absolute inset-0 h-full w-full scale-110 object-cover opacity-30 blur-2xl" />
            <img data-part="hero.art" src={cover(current)} alt="" draggable="false" loading="eager" decoding="async" fetchpriority="high"
                 onload={artworkSettled} onerror={artworkSettled}
                 class="hero-artwork relative ml-auto h-full w-[min(50vw,36rem)] object-contain object-right py-7 pr-[5vw] transition-opacity duration-200 {artworkReady ? 'opacity-100' : 'opacity-0'}" />
          {:else if backdropSrc}
            <img data-part="hero.art" data-art={artwork?.kind} use:headerImage={{ src: backdropSrc, onfailed: backdropFailed }} alt="" draggable="false" loading="eager" decoding="async" fetchpriority="high"
                 onload={backdropLoaded}
                 class="hero-artwork relative h-full w-full object-cover transition-opacity duration-200 {artworkReady ? 'opacity-100' : 'opacity-0'}"
                 style="object-position:center 20%" />
          {:else if artwork?.kind === 'wash'}
            <!-- No banner and no key art: a wash of the cover's colour. The cover stays here, hidden,
                 for a theme to show (`[data-part="detail.backdrop"][data-art="cover"]`). -->
            <div class="absolute inset-0" style:background-image={washBackground(artwork.rgb)}></div>
            <img data-part="detail.backdrop" data-art="cover" src={cover(current)} alt="" aria-hidden="true"
                 class="absolute inset-0 h-full w-full object-cover opacity-0" style="object-position:center 30%" />
          {/if}
          {@render slideTrailer(current)}
        </div>
      {/key}
      <!-- Dual linear scrims: bright top-right, dark bottom-left. -->
      <div data-part="hero.scrim" class="absolute inset-0 bg-gradient-to-t from-background via-background/40 to-transparent"></div>
      <div data-part="hero.scrim" class="absolute inset-y-0 left-0 w-[45%] bg-gradient-to-r from-background/85 via-background/40 to-transparent"></div>
    </div>

    {#if showOverlay && medias.length > 1}
      <!-- Miruro-style edge navigation: entering an edge reveals the control, while an explicit
           click changes the slide. Hover alone never replaces what the viewer was reading. -->
      <button type="button" data-focusable={controllerUi ? undefined : ''} tabindex={controllerUi ? -1 : undefined}
              data-part="hero.edge" data-dir="previous" aria-label="Previous featured title" onclick={() => step(-1)}
              class="hero-edge group absolute left-0 top-1/2 z-20 hidden h-28 w-16 -translate-y-1/2 place-items-center sm:grid">
        <span class="grid size-10 -translate-x-2 place-items-center rounded-full border border-white/15 bg-black/65 text-white opacity-0 shadow-xl backdrop-blur transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100">
          <ChevronLeft size={23} />
        </span>
      </button>
      <button type="button" data-focusable={controllerUi ? undefined : ''} tabindex={controllerUi ? -1 : undefined}
              data-part="hero.edge" data-dir="next" aria-label="Next featured title" onclick={() => step(1)}
              class="hero-edge group absolute right-0 top-1/2 z-20 hidden h-28 w-16 -translate-y-1/2 place-items-center sm:grid">
        <span class="grid size-10 translate-x-2 place-items-center rounded-full border border-white/15 bg-black/65 text-white opacity-0 shadow-xl backdrop-blur transition-all duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100">
          <ChevronRight size={23} />
        </span>
      </button>
    {/if}

    {#if showOverlay && featuredRankLabel && !heroTheme?.rankHidden}
      {#if heroTheme?.rank}
        <div class="pointer-events-none absolute bottom-16 right-8 z-20"><ThemeNode node={heroTheme.rank} model={themeModel} /></div>
      {:else}
      <span
        class="pointer-events-none absolute right-8 z-20 hidden items-center gap-2 rounded-md border border-white/15 bg-black/65 px-3 py-1.5 text-sm font-black text-white shadow-lg backdrop-blur sm:inline-flex"
        class:bottom-16={medias.length > 1}
        class:bottom-8={medias.length <= 1}
      >
        <TrendingUp size={15} class="text-orange-300" aria-hidden="true" />{featuredRankLabel}
      </span>
      {/if}
    {/if}

    {#if showOverlay}
      <div class="absolute inset-x-0 bottom-0 flex flex-col gap-3 px-4 pb-6 sm:px-8 sm:pb-8">
        {#key current.id}
        <div data-part="hero.slide" class="hero-copy max-w-2xl" style="--hero-enter-x:{navDirection * 1.5}%" in:motion={copyIn()}>
          {#if featuredAward}
            <div class="mb-4 flex flex-wrap gap-2">
              <a href={animeAwardHref(featuredAward)} data-focusable class="pointer-events-auto inline-flex items-center gap-2 rounded-lg border border-orange-300/20 bg-black/55 px-3 py-1.5 text-sm font-black text-white shadow-lg backdrop-blur transition-colors hover:border-orange-300/50 hover:bg-black/75">
                <Award size={15} class="text-orange-300" aria-hidden="true" />Crunchyroll · {featuredAward.year} {featuredAward.category} winner
              </a>
            </div>
          {/if}
          {#if currentLogo}
            <h1 data-part="hero.logo" aria-label={title(current)} class="h-24 w-[min(34rem,70vw)]">
              <img src={currentLogo} alt="" loading="eager" decoding="async"
                   onerror={logoFailed}
                   class="h-full w-full object-contain object-left drop-shadow-[2px_2px_6px_rgba(0,0,0,.9)]" />
            </h1>
          {:else}
            <h1 data-part="hero.title" class="truncate text-2xl font-black text-white drop-shadow-[2px_2px_4px_rgba(0,0,0,.9)] sm:text-4xl">{title(current)}</h1>
          {/if}

          <!-- High-signal discovery facts only. Airing context and genres share the next line. -->
          <div data-part="hero.meta" class="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-white/90
                      [&>span:not(:first-child)]:before:mr-2 [&>span:not(:first-child)]:before:text-white/40 [&>span:not(:first-child)]:before:content-['•']">
            {#if format(current)}<span>{format(current)}</span>{/if}
            {#if totalEpisodes(current) > 1}<span>{totalEpisodes(current)} episodes</span>{/if}
            {#if current.duration}<span>{current.duration} min</span>{/if}
            {#if productionLabel}<span>{productionLabel}</span>{/if}
            {#if current.averageScore}<span class={scoreColor(current.averageScore)}>{current.averageScore}% score</span>{/if}
            {#if !nextAiringLabel && status(current)}<span>{status(current)}</span>{/if}
          </div>

          {#if nextAiringLabel || current.genres?.length}
            <div class="mt-3 flex flex-wrap items-center gap-2">
              {#if nextAiringLabel}
                <span aria-label={nextAiringAccessibleLabel} class="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/50 px-3 py-1.5 text-xs font-black tabular-nums text-white shadow-lg backdrop-blur">
                  <Clock3 size={14} aria-hidden="true" />{nextAiringLabel}
                </span>
              {/if}
              {#each current.genres?.slice(0, 3) ?? [] as g}
                <span class="rounded-full border border-white/10 bg-white/15 px-3 py-1 text-xs font-bold text-white/90 shadow-sm">{g}</span>
              {/each}
            </div>
          {/if}

          {#if current.description}
            <p data-part="hero.synopsis" class="mt-3 line-clamp-2 max-w-xl text-sm text-white/70 drop-shadow sm:line-clamp-3">{cleanDesc(current.description)}</p>
          {/if}

          <div data-part="hero.actions" data-nav-row-items class="mt-4 flex items-center gap-2">
            <button data-part="button" data-variant="primary" data-focusable data-nav-row-default data-nav-scroll-top onclick={() => { rememberDetail(current); onplay?.(current) }}
                    class="flex items-center gap-2 rounded-md px-5 py-2 font-bold text-black shadow-lg transition-transform hover:scale-105"
                    style="background:var(--accent)">
              <Play size={18} fill="currentColor" /> Watch Now
            </button>
            <button data-part="button" data-variant="secondary" data-focusable onclick={() => { rememberDetail(current); oninfo?.(current) }}
                    class="flex items-center gap-2 rounded-md bg-white/10 px-4 py-2 font-bold text-white backdrop-blur transition-colors hover:bg-white/20">
              <Info size={18} /> Details
            </button>
            {#if onfav}
              <button data-part="button" data-variant="icon" data-focusable onclick={() => onfav?.(current)} aria-label="Favorite"
                      class="rounded-md bg-white/10 p-2.5 text-white backdrop-blur transition-colors hover:bg-white/20">
                <Heart size={18} fill={current.isFavourite ? 'currentColor' : 'transparent'}
                       style={current.isFavourite ? 'color:var(--accent)' : ''} />
              </button>
            {/if}
          </div>
        </div>
        {/key}

        {#if indicator.style}
          {@render slideIndicator(indicator.style, 'var(--accent)', 'absolute inset-x-8 bottom-8 hidden sm:flex', 'end')}
        {:else if medias.length > 1}
          <!-- Slide pips: hover/click targets are a desktop affordance; on mobile the row
               auto-advances (and would collide with the Watch/Details buttons), so hide them. -->
          <div data-part="hero.indicator" data-variant="default" class="absolute bottom-8 right-8 hidden gap-1.5 sm:flex">
            {#each medias as _, idx}
              <button data-part="hero.dot" data-active={idx === i || undefined} data-focusable={controllerUi ? undefined : ''} tabindex={controllerUi ? -1 : undefined}
                      onclick={() => go(idx)} aria-label={`Slide ${idx + 1}`}
                      class="h-1 overflow-hidden rounded-full bg-white/25 transition-all duration-700"
                      style="width:{idx === i ? '3rem' : '1.5rem'}">
                {#if idx === i}
                  {#key cycle}
                    <div class="hero-progress h-full" style="background:var(--accent)"></div>
                  {/key}
                {:else}
                  <div class="h-full origin-left" style="transform:scaleX({idx < i ? 1 : 0});background:var(--accent)"></div>
                {/if}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </div>
  {/if}
{/if}

<style>
  .theme-custom-hero { position: relative; margin: 0 0 1.5rem; overflow: hidden; min-height: 24vh; }
  .theme-custom-hero.theme-banner-scale {
    height: auto !important;
    aspect-ratio: 5 / 1;
    min-height: 25rem;
    max-height: 30rem;
  }
  .theme-banner-scale:not(.theme-custom-hero) {
    height: auto !important;
    aspect-ratio: 5 / 1;
    min-height: 20rem;
    max-height: none;
  }
  .theme-custom-hero :global(.theme-template),
  .theme-custom-hero :global(.theme-overlay) { height: 100%; min-height: inherit; }
  .theme-custom-hero :global(.theme-overlay > .theme-artwork),
  .theme-custom-hero :global(.theme-overlay > img) { width: 100%; height: 100%; object-fit: cover; }
  .theme-custom-hero :global(.theme-overlay)::after {
    content: '';
    grid-area: 1 / 1;
    z-index: 1;
    pointer-events: none;
    background: linear-gradient(to top, hsl(var(--background)) 0%, hsl(var(--background) / 0.4) 28%, transparent 58%),
      linear-gradient(to right, hsl(var(--background) / 0.94) 0%, hsl(var(--background) / 0.5) 18rem, transparent 36rem);
  }
  .theme-custom-hero :global(.theme-overlay > :not(img):not(.theme-artwork)) { position: relative; z-index: 2; padding-bottom: 1.75rem; }
  .theme-custom-hero :global(h1.theme-text) {
    max-width: 100%;
    text-shadow: 2px 2px 4px hsl(0 0% 0%);
  }
  /* A light theme sets ink-dark titles on a paper caption; a hard black drop shadow smears them. */
  :global(html[data-scheme='light']) .theme-custom-hero :global(h1.theme-text) {
    text-shadow: 0 1px 2px hsl(0 0% 100% / 0.45);
  }
  .theme-custom-hero :global(.theme-action) { min-height: 36px; padding: 6px 16px; }
  .theme-custom-hero :global(.hero-pip) {
    display: block;
    height: 3px;
    min-height: 0 !important;
    min-width: 0 !important;
    padding: 0 !important;
    border: 0;
    line-height: 0;
  }
  /* API 3 `scale: "wide"`: the banner is the 16:9 artwork box, as streaming sites size their
     carousels; short or very wide windows are capped. */
  .theme-custom-hero.theme-wide-scale {
    height: auto !important;
    aspect-ratio: 16 / 9;
    min-height: calc(24rem + var(--hero-bleed, 0px));
    max-height: calc(85vh + var(--hero-bleed, 0px));
  }
  /* API 3 `bleed`: the bottom of the artwork runs under the rows that follow. The section keeps
     its full height for the artwork and pulls the next rows up over its bottom `--hero-bleed`;
     its content, arrows and markers sit above that strip. Positioning the following siblings
     makes them paint over the artwork, which z-index 0 keeps in a stacking context of its own. */
  .theme-hero-bleed { z-index: 0; margin-bottom: calc(1.5rem - var(--hero-bleed)); }
  /* Zero specificity: a following sibling that positions itself (sticky, absolute) keeps its own. */
  :global(:where(.theme-hero-bleed ~ *)) { position: relative; }
  /* Only the template's top overlay is lifted, not overlays nested inside it. */
  .theme-hero-bleed :global(.theme-template > .theme-overlay > :not(img):not(.theme-artwork)) { padding-bottom: calc(1.75rem + var(--hero-bleed)); }
  .theme-hero-bleed .hero-edge { top: calc((100% - var(--hero-bleed)) / 2); }
  .theme-hero-bleed .hero-indicator, .theme-hero-bleed .hero-pips { bottom: calc(0.75rem + var(--hero-bleed)); }
  .theme-custom-hero[data-pending] :global(.theme-template) { visibility: hidden; }
  @keyframes hero-progress-fill {
    from { transform: scaleX(0); }
    to { transform: scaleX(1); }
  }
  .hero-progress {
    width: 100%;
    transform-origin: left;
    animation: hero-progress-fill var(--theme-hero-interval, 15s) linear forwards;
  }
  /* API 6: the marker holds with the timer while the slide's trailer plays. */
  :global([data-slot='home.hero']:has([data-part='hero.video'][data-state='playing'])) .hero-progress { animation-play-state: paused; }
  @keyframes hero-slide-in {
    from { opacity: 0; transform: translate3d(var(--hero-enter-x), 0, 0) scale(1.015); }
    to { opacity: var(--hero-final-opacity, 1); transform: translate3d(0, 0, 0) scale(1); }
  }
  @keyframes hero-copy-in {
    from { opacity: 0; transform: translate3d(var(--hero-enter-x), 8px, 0); }
    to { opacity: 1; transform: translate3d(0, 0, 0); }
  }
  /* The resting opacity is declared statically as well as in the keyframes, so a surface that
     drops the entrance animation (a Game-mode detail banner, below) still settles at the same level. */
  .hero-slide-in { opacity: var(--hero-final-opacity, 1); animation: hero-slide-in 480ms cubic-bezier(.22, 1, .36, 1) both; }
  .hero-copy { animation: hero-copy-in 360ms cubic-bezier(.22, 1, .36, 1) both; }
  /* API 4 `transition: "fade"`. Opacity only, so the static translateZ(0) the layers carry in Game
     mode is never touched; the outgoing template copy holds its layer until it is removed. */
  @keyframes hero-fade-in {
    from { opacity: 0; }
    to { opacity: var(--hero-final-opacity, 1); }
  }
  @keyframes hero-fade-out {
    from { opacity: 1; }
    to { opacity: 0; }
  }
  .hero-fade .hero-slide-in,
  .hero-fade .hero-copy { animation: hero-fade-in 650ms ease both; }
  .hero-fade-out { position: absolute; inset: 0; z-index: 1; pointer-events: none; transform: translateZ(0); }
  .hero-fade-out:global(.running) { animation: hero-fade-out 650ms ease both; }
  .hero-fade-pending { visibility: hidden; }
  /* Game mode (the Deck's WebKitGTK 2.52). A transform or opacity tween lifts its element onto a
     compositor layer for the tween only. When the tween ends the layer is dropped and its pixels are
     repainted into the page's tiles, and since 2.52 WebKit composites without waiting for that
     repaint: the frame in between can go out without them. That was the random blink of the banner,
     its title or the bar on L1/R1 presses and auto-advances. Home slides, their copy and the progress
     bar keep their tweens, but on a layer for their whole life: a static translateZ(0) the keyframes
     never touch. They animate `translate`, `scale` and `opacity` instead. A `transform` tween would
     override the anchor, and translate3d(x, 0, 0) → translate3d(0, 0, 0) blends down to a 2D
     translate that drops the layer anyway. A layer created with its element and removed with it
     never hands pixels back to the page. The incoming slide still waits for its decoded artwork
     (hero-slides.ts), so its first frame is the image. */
  :global(html.gamemode) .hero-carousel-slide,
  :global(html.gamemode) .hero-copy,
  :global(html.gamemode) .hero-progress { transform: translateZ(0); }
  /* Even an element-lifetime layer still blinked when its keyframes ended (measured on WebKitGTK
     2.52: one frame without the artwork ~480 ms after each step), so in Game mode the slides and
     their copy carry no CSS animation at all: `slideIn`/`copyIn` drive them from script. */
  :global(html.gamemode) .hero-carousel-slide,
  :global(html.gamemode) .hero-copy,
  :global(html.gamemode) .hero-fade-out { animation: none; }
  /* On WebKitGTK the bar keeps its layer but no tween: the script above shows it and paints the fill as
     a gradient. Chromium keeps the scaleX keyframe (`webkitgtk` is set by initPlatform). */
  :global(html.gamemode.webkitgtk) .hero-progress { animation: none; translate: -100% 0; }
  /* A one-off tween or transition would hand its layer back when it ends, so these stay static in
     Game mode: a detail banner (a single slide, nothing to animate between), artwork that arrives
     after the decode deadline, and the dim when Home scrolls. */
  :global(html.gamemode) .hero-slide-in:not(.hero-carousel-slide) { animation: none; }
  :global(html.gamemode) .hero-artwork,
  :global(html.gamemode) .hero-root { transition: none; }
  @media (min-width: 640px) {
    .game-home-hero { height: 54vh; }
  }
  :global(html[data-motion='reduced']) .hero-slide-in,
  :global(html[data-motion='reduced']) .hero-copy,
  :global(html[data-motion='reduced']) .hero-fade-out { animation-duration: 1ms; }
</style>
