import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetScroll, instantScrollUntil, rememberScroll, restoreScroll } from './scroll-restoration'

class TestWindow extends EventTarget {
  scrollTo = vi.fn()
}

let testWindow: TestWindow
let stored: string | null
let frames: FrameRequestCallback[]

const flushFrames = () => {
  while (frames.length) frames.shift()?.(0)
}

beforeEach(() => {
  testWindow = new TestWindow()
  stored = null
  frames = []
  vi.stubGlobal('window', testWindow)
  vi.stubGlobal('sessionStorage', { getItem: () => stored })
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback)
    return frames.length
  })
})

afterEach(() => vi.unstubAllGlobals())

describe('scroll restoration', () => {
  it('restores a new route instantly instead of leaving a smooth scroll fighting a Deck swipe', () => {
    restoreScroll(new URL('https://izumi.test/app/home'))

    expect(testWindow.scrollTo).toHaveBeenCalledOnce()
    expect(testWindow.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' })
  })

  it('yields a delayed stored restoration when the user starts touching the page', () => {
    stored = '420'
    restoreScroll(new URL('https://izumi.test/app/browse'))
    testWindow.dispatchEvent(new Event('pointerdown'))
    flushFrames()

    expect(testWindow.scrollTo).not.toHaveBeenCalled()
  })

  it('keeps the anchor scroll of a `#id` the page renders, even over a stored position', () => {
    stored = '420'
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'storage' ? {} : null) })
    restoreScroll(new URL('https://izumi.test/app/settings/downloads#storage'))
    flushFrames()

    expect(testWindow.scrollTo).not.toHaveBeenCalled()
  })

  it('still resets a page whose `#id` names nothing on it', () => {
    vi.stubGlobal('document', { getElementById: () => null })
    restoreScroll(new URL('https://izumi.test/app/settings/downloads#missing'))

    expect(testWindow.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' })
  })

  it('cancels an older delayed restore when a new route wins', () => {
    stored = '420'
    restoreScroll(new URL('https://izumi.test/app/browse'))
    stored = null
    restoreScroll(new URL('https://izumi.test/app/schedule'))
    flushFrames()

    expect(testWindow.scrollTo).toHaveBeenCalledOnce()
    expect(testWindow.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'instant' })
  })

  it('restores a stored position in the navigation frame when the page is already long enough', () => {
    stored = '420'
    vi.stubGlobal('document', { documentElement: { scrollHeight: 2000 } })
    Object.assign(testWindow, { innerHeight: 640 })
    restoreScroll(new URL('https://izumi.test/app/browse'))

    expect(testWindow.scrollTo).toHaveBeenCalledWith({ top: 420, behavior: 'instant' })
    expect(frames).toHaveLength(0)
  })

  it('waits for a page still too short for its stored position', () => {
    stored = '1800'
    vi.stubGlobal('document', { documentElement: { scrollHeight: 1200 } })
    Object.assign(testWindow, { innerHeight: 640 })
    restoreScroll(new URL('https://izumi.test/app/browse'))
    expect(testWindow.scrollTo).not.toHaveBeenCalled()
    flushFrames()

    expect(testWindow.scrollTo).toHaveBeenCalledWith({ top: 1800, behavior: 'instant' })
  })

  it('keeps waiting while a page is still growing into its stored position', () => {
    stored = '1800'
    let scrollHeight = 1200
    vi.stubGlobal('document', { documentElement: { get scrollHeight() { return scrollHeight } } })
    Object.assign(testWindow, { innerHeight: 640 })
    restoreScroll(new URL('https://izumi.test/app/search?search=frieren'))
    // Two frames on, and a few more: still bare, so nothing has been scrolled.
    for (let frame = 0; frame < 6; frame++) frames.shift()?.(0)
    expect(testWindow.scrollTo).not.toHaveBeenCalled()

    // The results arrive several frames after the navigation landed.
    scrollHeight = 3000
    flushFrames()

    expect(testWindow.scrollTo).toHaveBeenCalledOnce()
    expect(testWindow.scrollTo).toHaveBeenCalledWith({ top: 1800, behavior: 'instant' })
  })

  it('lands as far as a page goes that never grows, and then stops asking', () => {
    stored = '1800'
    vi.stubGlobal('document', { documentElement: { scrollHeight: 1200 } })
    Object.assign(testWindow, { innerHeight: 640 })
    restoreScroll(new URL('https://izumi.test/app/browse'))
    let painted = 0
    while (frames.length && painted < 100) { frames.shift()?.(0); painted++ }

    // Two frames on, then one attempt per frame up to the limit.
    expect(testWindow.scrollTo).toHaveBeenCalledOnce()
    expect(painted).toBe(41)
  })

  it('keeps window scrolls instant until every overlapping navigation settles', async () => {
    const style = new Map<string, string>()
    const root = { style: {
      set scrollBehavior(value: string) { style.set('scroll-behavior', value) },
      removeProperty: (name: string) => { style.delete(name) },
    } }
    vi.stubGlobal('document', { documentElement: root })
    let finishFirst!: () => void
    let failSecond!: () => void
    instantScrollUntil(new Promise<void>((resolve) => { finishFirst = resolve }))
    instantScrollUntil(new Promise<void>((_, reject) => { failSecond = () => reject(new Error('aborted')) }))
    expect(style.get('scroll-behavior')).toBe('auto')
    failSecond()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(style.get('scroll-behavior')).toBe('auto')
    finishFirst()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(style.has('scroll-behavior')).toBe(false)
  })

  it('forgets a remembered position, so the next visit to that URL starts at the top', () => {
    const removeItem = vi.fn()
    vi.stubGlobal('sessionStorage', { getItem: () => stored, removeItem })
    forgetScroll(new URL('https://izumi.test/app/settings/subtitles?x=1'))

    expect(removeItem).toHaveBeenCalledWith('izumi-scroll:/app/settings/subtitles?x=1')
  })

  it('keeps a position under the address bar, when a page rewrote its own address behind the router', () => {
    // A search shows its query in the address bar as it is typed, without the router: the URL the
    // router still holds names the query the page arrived with. Back returns to the address bar's.
    const positions = new Map<string, string>()
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => positions.get(key) ?? null,
      setItem: (key: string, value: string) => positions.set(key, value),
    })
    vi.stubGlobal('document', { documentElement: { scrollHeight: 4000 } })
    Object.assign(testWindow, { scrollY: 900, innerHeight: 640 })
    vi.stubGlobal('location', { pathname: '/app/search', search: '?search=go' })
    rememberScroll(new URL('https://izumi.test/app/search?search=go&preview=android'))
    expect([...positions.keys()]).toEqual(['izumi-scroll:/app/search?search=go'])

    restoreScroll(new URL('https://izumi.test/app/search?search=go'))
    expect(testWindow.scrollTo).toHaveBeenCalledWith({ top: 900, behavior: 'instant' })
  })

  it('keeps a Back’s position under the page being left, when the address bar already shows the one it returns to', () => {
    const positions = new Map<string, string>([['izumi-scroll:/app/search?search=go', '1500']])
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => positions.get(key) ?? null,
      setItem: (key: string, value: string) => positions.set(key, value),
    })
    Object.assign(testWindow, { scrollY: 0 })
    // Back from the bare search page to the search it came from: the browser has already moved.
    vi.stubGlobal('location', { pathname: '/app/search', search: '?search=go' })
    rememberScroll(new URL('https://izumi.test/app/search'), 'popstate')

    expect(positions.get('izumi-scroll:/app/search')).toBe('0')
    expect(positions.get('izumi-scroll:/app/search?search=go')).toBe('1500')
  })
})
