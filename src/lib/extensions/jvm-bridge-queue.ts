// The order the extension bridge runs its calls in. The Android bridge creates two native threads
// for every call (worker + watchdog), while the desktop host feeds every request through one
// long-lived JVM process. Letting Home/Search fan out across every enabled source can therefore
// create a thread storm on Android and overload the single runtime on desktop: everything the user
// acts on keeps one cancellable lane. A listing's pages are the exception. One page waits on every
// enabled source's own page, and behind a single lane those round trips added up, so a page may
// overlap one other page and no other kind of call. Stale queued searches are removed at once
// rather than being allowed to delay the user's next selection.

/** Where a call sits in the queue.
 *  `interactive`: a title opened or the playback path. Nothing outranks it, so a listing paging
 *  ahead holds up the video that was pressed from it by no more than the pages already running.
 *  `page`: a page of the listing the user is scrolling.
 *  `background`: Home rows and lookups nothing on screen waits for. */
export type JvmCallPriority = 'interactive' | 'page' | 'background'

export interface JvmQueuedCall {
  signal?: AbortSignal
  run: () => Promise<void>
}

const RANK: Record<JvmCallPriority, number> = { interactive: 0, page: 1, background: 2 }

/** How many calls may be in the bridge at once. Only pages can fill more than one. */
export const JVM_PAGE_LANES = 2

export function createJvmBridgeQueue(lanes = JVM_PAGE_LANES) {
  const queue: { call: JvmQueuedCall; priority: JvmCallPriority }[] = []
  let active = 0
  // True while the calls running are pages. A timeout restarts the desktop runtime and fails every
  // call in it, so a page shares the bridge only with another page, never with a title or a Home row.
  let paging = false

  function pump(): void {
    while (queue.length) {
      const page = queue[0].priority === 'page'
      // The first call waits for its turn rather than letting a lower one start ahead of it.
      if (active && !(page && paging && active < lanes)) return
      const next = queue.shift()!
      paging = page
      active++
      void next.call.run().finally(() => {
        active--
        queueMicrotask(pump)
      })
    }
  }

  return {
    /** Take a call that has not started back out (its request was aborted). */
    remove(entry: JvmQueuedCall): void {
      const index = queue.findIndex((queued) => queued.call === entry)
      if (index >= 0) queue.splice(index, 1)
    },
    /** Queue `entry` behind every call of its own or a higher rank and ahead of the first lower
     *  one, then start whatever can run. */
    add(entry: JvmQueuedCall, priority: JvmCallPriority = 'interactive'): void {
      let index = queue.length
      while (index > 0 && RANK[queue[index - 1].priority] > RANK[priority]) index--
      queue.splice(index, 0, { call: entry, priority })
      pump()
    },
  }
}
