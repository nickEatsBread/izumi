import { describe, expect, it } from 'vitest'
import { createJvmBridgeQueue, type JvmQueuedCall } from './jvm-bridge-queue'

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Calls that start when told and finish only when released, so overlap can be seen. */
function harness() {
  const started: string[] = []
  const releases = new Map<string, () => void>()
  const call = (id: string): JvmQueuedCall => ({
    run: () => new Promise<void>((resolve) => {
      started.push(id)
      releases.set(id, resolve)
    }),
  })
  const release = async (id: string) => {
    releases.get(id)?.()
    await settle()
  }
  return { started, call, release }
}

describe('JVM bridge queue', () => {
  it('keeps everything the user acts on in one lane, first in first out', async () => {
    const h = harness()
    const queue = createJvmBridgeQueue()
    queue.add(h.call('detail'))
    queue.add(h.call('videos'))

    expect(h.started).toEqual(['detail'])
    await h.release('detail')
    expect(h.started).toEqual(['detail', 'videos'])
  })

  it('lets a listing wait on two pages at once, and on no more', async () => {
    const h = harness()
    const queue = createJvmBridgeQueue()
    for (const id of ['page one', 'page two', 'page three']) queue.add(h.call(id), 'page')

    expect(h.started).toEqual(['page one', 'page two'])
    await h.release('page one')
    expect(h.started).toEqual(['page one', 'page two', 'page three'])
  })

  it('runs a title the user opened ahead of pages that were queued before it', async () => {
    const h = harness()
    const queue = createJvmBridgeQueue()
    queue.add(h.call('page one'), 'page')
    queue.add(h.call('page two'), 'page')
    queue.add(h.call('detail'))
    queue.add(h.call('page three'), 'page')

    // Both slots hold pages, so the detail page waits for the first of them, and no longer.
    expect(h.started).toEqual(['page one', 'page two'])
    await h.release('page one')
    expect(h.started).toEqual(['page one', 'page two', 'detail'])
  })

  it('runs a page ahead of a Home row that was queued before it', async () => {
    const h = harness()
    const queue = createJvmBridgeQueue()
    queue.add(h.call('page one'), 'page')
    queue.add(h.call('page two'), 'page')
    // Both slots are taken, so these wait; a slot opens for only one of them.
    queue.add(h.call('home row'), 'background')
    queue.add(h.call('page three'), 'page')
    expect(h.started).toEqual(['page one', 'page two'])

    await h.release('page one')
    expect(h.started).toEqual(['page one', 'page two', 'page three'])
    await h.release('page two')
    expect(h.started).toEqual(['page one', 'page two', 'page three', 'home row'])
  })

  it('takes an aborted call back out of the queue', async () => {
    const h = harness()
    const queue = createJvmBridgeQueue()
    queue.add(h.call('detail'))
    const stale = h.call('stale search')
    queue.add(stale)
    queue.add(h.call('fresh search'))
    queue.remove(stale)

    await h.release('detail')
    expect(h.started).toEqual(['detail', 'fresh search'])
  })
})
