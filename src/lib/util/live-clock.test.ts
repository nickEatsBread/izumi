import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { playing } from '$lib/player/session'
import { androidMiniPlayer, androidMpvActive } from '$lib/player/android-mpv'
import { liveInterval } from './live-clock'

// No DOM here: just enough of `document` for the helper's visibility listener.
let visibilityState: DocumentVisibilityState
const listeners = new Set<() => void>()

beforeEach(() => {
  visibilityState = 'visible'
  listeners.clear()
  vi.stubGlobal('document', {
    get visibilityState() { return visibilityState },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  })
  vi.useFakeTimers()
})

afterEach(() => {
  playing.set(false)
  androidMpvActive.set(false)
  androidMiniPlayer.set(false)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('liveInterval', () => {
  it('ticks on its clock, waits out a player, and catches up the moment playback ends', () => {
    const tick = vi.fn()
    const stop = liveInterval(tick, 1000)
    vi.advanceTimersByTime(3000)
    expect(tick).toHaveBeenCalledTimes(3)

    playing.set(true)
    vi.advanceTimersByTime(10_000)
    expect(tick).toHaveBeenCalledTimes(3)

    playing.set(false)
    expect(tick).toHaveBeenCalledTimes(4)
    vi.advanceTimersByTime(1000)
    expect(tick).toHaveBeenCalledTimes(5)

    stop()
    vi.advanceTimersByTime(5000)
    expect(tick).toHaveBeenCalledTimes(5)
  })

  it('keeps ticking under a docked mini-player, and waits while it is expanded over the shell', () => {
    const tick = vi.fn()
    liveInterval(tick, 1000)
    androidMpvActive.set(true)
    vi.advanceTimersByTime(3000)
    expect(tick).not.toHaveBeenCalled()

    androidMiniPlayer.set(true)
    expect(tick).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2000)
    expect(tick).toHaveBeenCalledTimes(3)

    androidMiniPlayer.set(false)
    vi.advanceTimersByTime(2000)
    expect(tick).toHaveBeenCalledTimes(3)
  })

  it('waits out a hidden window, then catches up as it is shown again', () => {
    const tick = vi.fn()
    liveInterval(tick, 1000)
    visibilityState = 'hidden'
    vi.advanceTimersByTime(5000)
    expect(tick).not.toHaveBeenCalled()

    visibilityState = 'visible'
    for (const listener of listeners) listener()
    expect(tick).toHaveBeenCalledTimes(1)
  })

  it('does not tick for the stores’ first reading, and stops listening once torn down', () => {
    const tick = vi.fn()
    const stop = liveInterval(tick, 1000)
    expect(tick).not.toHaveBeenCalled()
    expect(listeners.size).toBe(1)

    stop()
    expect(listeners.size).toBe(0)
    playing.set(true)
    playing.set(false)
    expect(tick).not.toHaveBeenCalled()
  })
})
