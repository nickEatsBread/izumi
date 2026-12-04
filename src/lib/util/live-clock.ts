import { get } from 'svelte/store'
import { playing } from '$lib/player/session'
import { androidMiniPlayer, androidMpvActive } from '$lib/player/android-mpv'

/** True while nothing on screen can be reading a clock: the window is hidden, or a video covers the
 *  shell. The page under a player stays mounted (only hidden), so its timers would otherwise keep
 *  spending main-thread time on DOM nobody sees. A docked mini-player leaves the shell in view. */
const stalled = (): boolean =>
  (typeof document !== 'undefined' && document.visibilityState !== 'visible')
  || get(playing) || (get(androidMpvActive) && !get(androidMiniPlayer))

/** `setInterval` for work that only matters on screen (a countdown, the airing clock). It skips its
 *  ticks while `stalled()` and runs `tick` as soon as that ends, so a clock is never a whole pause
 *  behind. Returns the teardown. */
export function liveInterval(tick: () => void, ms: number): () => void {
  let wasStalled = stalled()
  const timer = setInterval(() => {
    wasStalled = stalled()
    if (!wasStalled) tick()
  }, ms)
  // A pause that began and ended between two ticks (a short video) is still caught up on the way out.
  const check = () => {
    const nowStalled = stalled()
    const resumed = wasStalled && !nowStalled
    wasStalled = nowStalled
    if (resumed) tick()
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', check)
  const unsubscribers = [playing.subscribe(check), androidMpvActive.subscribe(check), androidMiniPlayer.subscribe(check)]
  return () => {
    clearInterval(timer)
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', check)
    for (const unsubscribe of unsubscribers) unsubscribe()
  }
}
