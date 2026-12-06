import { beforeEach, describe, expect, it } from 'vitest'
import { get } from 'svelte/store'
import { parseManifest, type PluginManifest } from './manifest'
import {
  COMMENTS_TTL_MS, beginComments, commentsAsk, cleanPluginComments, forgetPluginComments, pluginComments, pluginThreads,
  resetPluginComments, sourceKey, takeCommentsAnswer,
} from './comments'
import { OWN_COMMENTS_ID } from '$lib/comments/source'
import type { Media } from '$lib/anilist/types'

// A plugin that brings the comments of the site an episode plays from (API 5), as it stands once installed.
const raw = {
  app: 'izumi', kind: 'plugin', schemaVersion: 1, pluginApi: 5,
  id: 'example.comments', name: 'Example Comments', version: '1.0.0', author: 'Tester',
  description: 'Brings the comments of the page an episode plays from.',
  main: { path: 'main.js', sha256: 'a'.repeat(64) },
  permissions: {
    scopes: ['network', 'comments', 'comments.source'],
    network: { domains: ['watch.example', '*.notes.example'], reason: 'Reads the comments of the episode page.' },
  },
  settings: [],
  comments: { label: 'Example' },
}
const manifest = parseManifest(raw)
// The same plugin without being told the source, under another name.
const plain = parseManifest({ ...raw, id: 'example.plain', permissions: { scopes: ['comments'] } })

const media = {
  id: 7, idMal: 70, format: 'TV',
  title: { romaji: 'Made Up Show', english: 'Made Up Show EN', userPreferred: 'Made Up Show' },
} as unknown as Media
const site = { name: 'Example Extension', pageUrl: 'https://watch.example/show/3' }
const thread = { title: 'Episode 3', comments: [{ id: 'c1', author: 'viewer_one', body: 'First' }] }

beforeEach(resetPluginComments)

describe('what izumi asks a plugin', () => {
  it('names the title, its ids and the episode, under an id the answer is sent back with', () => {
    expect(commentsAsk(media, 3, site, manifest, 'r1')).toEqual({
      request: 'r1', anilistId: 7, malId: 70, titles: ['Made Up Show', 'Made Up Show EN'], episode: 3, isMovie: false,
      source: { name: 'Example Extension', url: 'https://watch.example/show/3' },
    })
  })

  it('tells the source only to a plugin with the permission for it, and only what izumi knows', () => {
    expect(commentsAsk(media, 3, site, plain, 'r1')).not.toHaveProperty('source')
    expect(commentsAsk(media, 3, { name: 'Example Extension' }, manifest, 'r1').source).toEqual({ name: 'Example Extension' })
    expect(commentsAsk(media, 3, undefined, manifest, 'r1')).not.toHaveProperty('source')
  })

  it('says so for a film, and leaves the episode out when there is none', () => {
    const film = { ...media, format: 'MOVIE', idMal: null } as unknown as Media
    expect(commentsAsk(film, null, undefined, plain, 'r2')).toMatchObject({ malId: null, episode: null, isMovie: true })
  })
})

describe('what a plugin sends to ui.setComments', () => {
  it('takes nothing for an answer, and one thread or a short list otherwise', () => {
    expect(cleanPluginComments(null, manifest)).toEqual({ threads: [], dropped: [] })
    expect(cleanPluginComments(undefined, manifest).threads).toEqual([])
    expect(cleanPluginComments(thread, manifest).threads).toEqual([{ own: false, comments: { source: 'Example', title: 'Episode 3', replyCount: 1, comments: [{ id: 'c1', source: 'Example', author: 'viewer_one', body: 'First' }] } }])
    expect(cleanPluginComments([thread, thread, thread, thread, thread], manifest)).toMatchObject({
      threads: [{ own: false }, { own: false }, { own: false }, { own: false }],
      dropped: ['1 threads over the 4 kept were not kept'],
    })
  })

  it('takes the first thread marked own as the stream own discussion, and a second as an ordinary one', () => {
    const [first, second, third] = cleanPluginComments([{ ...thread, own: true }, { ...thread, own: true }, { ...thread, own: 'yes' }], manifest).threads
    expect([first?.own, second?.own, third?.own]).toEqual([true, false, false])
    expect(cleanPluginComments([{ ...thread, own: true }, { ...thread, own: true }], manifest).dropped).toEqual([])
  })

  it('keeps plain text only, as a source own comments are kept, and badges the thread with the manifest label', () => {
    const [kept] = cleanPluginComments({ ...thread, url: 'https://watch.example/show/3#comments', count: 40, embedUrl: 'https://watch.example/embed/3', own: true,
      comments: [{ id: 'c1', body: '<b>Not markup</b>', avatar: 'https://cdn.example/a.png', score: 3, createdAt: 1765000000, url: 'https://watch.example/c1' }] }, manifest).threads
    expect(kept).toEqual({ own: true, comments: {
      source: 'Example', title: 'Episode 3', replyCount: 40, url: 'https://watch.example/show/3#comments', embedUrl: 'https://watch.example/embed/3',
      comments: [{ id: 'c1', source: 'Example', body: '<b>Not markup</b>', score: 3, createdAt: 1765000000000, url: 'https://watch.example/c1' }],
    } })
    // `source` is the label, whatever the plugin wrote for it.
    expect(cleanPluginComments({ ...thread, source: 'Something else' }, manifest).threads[0]?.comments.source).toBe('Example')
  })

  it('lets a frame be the stream own thread only, since the panel shows one frame at a time', () => {
    const answer = cleanPluginComments([{ ...thread, embedUrl: 'https://watch.example/embed/3' }], manifest)
    expect(answer.threads[0]?.comments).not.toHaveProperty('embedUrl')
    expect(answer.dropped).toEqual(['thread 1: only the stream\'s own thread (own: true) can be a frame'])
  })

  it('keeps an address only when it is a page on a domain the viewer approved, and says which went', () => {
    const off = { ...thread, own: true,
      url: 'https://other.example/show/3',
      embedUrl: 'https://elsewhere.example/embed/3',
      comments: [{ id: 'c1', body: 'First', url: 'https://cdn.example/c1' }, { id: 'c2', body: 'Second', url: 'https://watch.example/c2' }],
    }
    const answer = cleanPluginComments(off, manifest)
    expect(answer.threads[0]?.comments).toEqual({ source: 'Example', title: 'Episode 3', replyCount: 2, comments: [{ id: 'c1', source: 'Example', body: 'First' }, { id: 'c2', source: 'Example', body: 'Second', url: 'https://watch.example/c2' }] })
    expect(answer.dropped).toEqual([
      'thread 1: its page is not on an approved domain',
      'thread 1: its frame is not on an approved domain',
      '1 comment link is not on an approved domain',
    ])
    // A subdomain of an approved one, and the page of a reply.
    const on = cleanPluginComments({ ...thread, own: true, embedUrl: 'https://forum.notes.example/embed/3',
      comments: [{ id: 'c1', body: 'First', url: 'https://forum.notes.example/c1', replies: [{ id: 'c2', body: 'A reply.', url: 'https://watch.example/c2' }] }] }, manifest)
    expect(on.threads[0]?.comments).toMatchObject({ embedUrl: 'https://forum.notes.example/embed/3', comments: [{ url: 'https://forum.notes.example/c1', replies: [{ url: 'https://watch.example/c2' }] }] })
    expect(on.dropped).toEqual([])
  })

  it('refuses a local address even when the manifest lists its name, as every fetch is refused', () => {
    const local = parseManifest({ ...raw, permissions: { scopes: raw.permissions.scopes, network: { domains: ['nas.local'], reason: 'x' } } })
    const answer = cleanPluginComments({ ...thread, own: true, url: 'https://nas.local/show/3' }, local)
    expect(answer.threads[0]?.comments).not.toHaveProperty('url')
    expect(answer.dropped).toEqual(['thread 1: its page is not on an approved domain'])
  })

  it('drops a thread with nothing to show, or nothing left once its addresses went', () => {
    expect(cleanPluginComments([{ title: 'Only a title' }, { ...thread, comments: [], url: 'https://other.example/3' }, 'text'], manifest)).toEqual({
      threads: [], dropped: ['thread 1 has nothing to show', 'thread 2: its page is not on an approved domain', 'thread 2 has nothing left to show', 'thread 3 has nothing to show'],
    })
    expect(cleanPluginComments({ ...thread, comments: [{ id: 'c1', body: '   ' }] }, manifest).threads).toEqual([])
  })

  it('refuses an answer that is too large to be comments, and one it cannot read', () => {
    expect(() => cleanPluginComments({ ...thread, comments: [{ id: 'c1', body: 'x'.repeat(512 * 1024 + 1) }] }, manifest)).toThrow('ui.setComments: the answer is longer than 524288 characters')
    const loop: Record<string, unknown> = { ...thread }
    loop.self = loop
    expect(() => cleanPluginComments(loop, manifest)).toThrow('ui.setComments: the answer is longer than')
  })
})

describe("where a plugin's threads go among the others", () => {
  it('is nowhere until a plugin has answered', () => {
    expect(pluginThreads(undefined, site)).toEqual({ extra: [] })
  })

  it('puts the thread a plugin marked own where the stream own comments go, known by their id', () => {
    beginComments(media, 3, site, [{ id: 'example.comments', seesSource: true }], 'r1')
    takeCommentsAnswer('example.comments', manifest, 'r1', [{ ...thread, own: true }, { ...thread, title: 'A forum thread' }])
    const placed = pluginThreads(get(pluginComments)['7:70:3'], site)
    expect(placed.own).toMatchObject({ id: OWN_COMMENTS_ID, source: 'Example', title: 'Episode 3' })
    expect(placed.extra).toEqual([{ id: 'izumi:plugin:example.comments:1', source: 'Example', title: 'A forum thread', replyCount: 1, comments: [{ id: 'c1', source: 'Example', author: 'viewer_one', body: 'First' }] }])
  })

  it('lets the first plugin asked that marked a thread own stand in, and keeps the other one ordinary', () => {
    const second = parseManifest({ ...raw, id: 'example.second', comments: { label: 'Second' } })
    beginComments(media, 3, site, [{ id: 'example.second', seesSource: true }, { id: 'example.comments', seesSource: true }], 'r1')
    takeCommentsAnswer('example.comments', manifest, 'r1', { ...thread, own: true, embedUrl: 'https://watch.example/embed/3' })
    takeCommentsAnswer('example.second', second, 'r1', { ...thread, own: true, embedUrl: 'https://watch.example/embed/second' })
    const placed = pluginThreads(get(pluginComments)['7:70:3'], site)
    // Asked first, answered second: the plugin asked first has the place, whatever answered first.
    expect(placed.own).toMatchObject({ id: OWN_COMMENTS_ID, source: 'Second', embedUrl: 'https://watch.example/embed/second' })
    // A second frame cannot show, so the other one loses its.
    expect(placed.extra).toEqual([{ id: 'izumi:plugin:example.comments:0', source: 'Example', title: 'Episode 3', replyCount: 1, comments: [{ id: 'c1', source: 'Example', author: 'viewer_one', body: 'First' }] }])
  })

  it('is an ordinary thread behind the stream own comments when the source brings its own', () => {
    beginComments(media, 3, site, [{ id: 'example.comments', seesSource: true }], 'r1')
    takeCommentsAnswer('example.comments', manifest, 'r1', { ...thread, own: true, embedUrl: 'https://watch.example/embed/3' })
    const entry = get(pluginComments)['7:70:3']
    expect(pluginThreads(entry, site, true)).toEqual({ extra: [{ id: 'izumi:plugin:example.comments:0', source: 'Example', title: 'Episode 3', replyCount: 1, comments: [{ id: 'c1', source: 'Example', author: 'viewer_one', body: 'First' }] }] })
    expect(pluginThreads(entry, site).own).toMatchObject({ id: OWN_COMMENTS_ID, embedUrl: 'https://watch.example/embed/3' })
  })

  it('shows a plugin told the source only while that source plays, and one never told whatever plays', () => {
    const both = [{ id: 'example.comments', seesSource: true }, { id: 'example.plain', seesSource: false }]
    beginComments(media, 3, site, both, 'r1')
    takeCommentsAnswer('example.comments', manifest, 'r1', thread)
    takeCommentsAnswer('example.plain', plain, 'r1', thread)
    const entry = get(pluginComments)['7:70:3']
    expect(pluginThreads(entry, site).extra.map((t) => t.id)).toEqual(['izumi:plugin:example.comments:0', 'izumi:plugin:example.plain:0'])
    expect(pluginThreads(entry, { ...site, pageUrl: 'https://watch.example/show/4' }).extra.map((t) => t.id)).toEqual(['izumi:plugin:example.plain:0'])
    expect(pluginThreads(entry, undefined).extra.map((t) => t.id)).toEqual(['izumi:plugin:example.plain:0'])
  })

  it('gives the threads of different plugins different ids, as the panel keys each by its id', () => {
    beginComments(media, 3, site, [{ id: 'example.comments', seesSource: true }, { id: 'example.plain', seesSource: false }], 'r1')
    takeCommentsAnswer('example.comments', manifest, 'r1', [thread, thread])
    takeCommentsAnswer('example.plain', plain, 'r1', thread)
    const ids = pluginThreads(get(pluginComments)['7:70:3'], site).extra.map((t) => t.id)
    expect(ids).toEqual(['izumi:plugin:example.comments:0', 'izumi:plugin:example.comments:1', 'izumi:plugin:example.plain:0'])
    expect(new Set(ids).size).toBe(3)
  })

  it('tells one source from another by its name and its page', () => {
    expect(sourceKey(site)).not.toBe(sourceKey({ name: site.name }))
    expect(sourceKey({ ...site, pageUrl: 'https://watch.example/show/4' })).not.toBe(sourceKey(site))
    expect(sourceKey(undefined)).toBe('')
  })
})

describe('a round of asks', () => {
  const both = [{ id: 'example.comments', seesSource: true }, { id: 'example.plain', seesSource: false }]
  const T0 = 1_700_000_000_000

  it('asks every plugin once, and keeps their places in the order they were asked', () => {
    expect(beginComments(media, 3, site, both, 'r1', T0)).toEqual(['example.comments', 'example.plain'])
    expect(get(pluginComments)['7:70:3']).toEqual({ source: sourceKey(site), answers: { 'example.comments': [], 'example.plain': [] }, round: { 'example.comments': sourceKey(site), 'example.plain': '' } })
  })

  it('asks nothing again while the answers stand, and again once they are stale', () => {
    beginComments(media, 3, site, both, 'r1', T0)
    expect(beginComments(media, 3, site, both, 'r2', T0 + 1000)).toEqual([])
    expect(beginComments(media, 3, site, both, 'r3', T0 + COMMENTS_TTL_MS)).toEqual(['example.comments', 'example.plain'])
  })

  it('asks a plugin told the source again when the source changes, and only that plugin', () => {
    beginComments(media, 3, site, both, 'r1', T0)
    takeCommentsAnswer('example.plain', plain, 'r1', thread, T0 + 5)
    expect(beginComments(media, 3, { name: 'Another Extension' }, both, 'r2', T0 + 1000)).toEqual(['example.comments'])
    const entry = get(pluginComments)['7:70:3']
    // What was answered about the first source does not stand for the second.
    expect(entry.answers['example.comments']).toEqual([])
    expect(entry.answers['example.plain']).toHaveLength(1)
    expect(entry.round['example.comments']).toBe(sourceKey({ name: 'Another Extension' }))
  })

  it('asks a plugin that is new here, and leaves the others alone', () => {
    beginComments(media, 3, site, [both[1]], 'r1', T0)
    expect(beginComments(media, 3, site, both, 'r2', T0 + 1000)).toEqual(['example.comments'])
  })

  it('keeps discussions apart, and no more than a few of them', () => {
    beginComments(media, 3, site, both, 'r1', T0)
    beginComments(media, 4, site, both, 'r2', T0)
    expect(Object.keys(get(pluginComments))).toEqual(['7:70:3', '7:70:4'])
    for (let n = 5; n < 40; n++) beginComments(media, n, site, both, `r${n}`, T0 + n)
    expect(Object.keys(get(pluginComments))).not.toContain('7:70:3')
    expect(Object.keys(get(pluginComments))).toHaveLength(32)
  })

  it('files an answer under the discussion it was asked for, once', () => {
    beginComments(media, 3, site, both, 'r1', T0)
    beginComments(media, 4, site, both, 'r2', T0)
    expect(takeCommentsAnswer('example.comments', manifest, 'r1', [{ ...thread, own: true }], T0 + 5)).toEqual([])
    expect(get(pluginComments)['7:70:4'].answers['example.comments']).toEqual([])
    expect(takeCommentsAnswer('example.comments', manifest, 'r1', thread, T0 + 6)).toBeNull()
    expect(get(pluginComments)['7:70:3'].answers['example.comments'][0]?.own).toBe(true)
    // What was left out is said, for the plugin's log.
    expect(takeCommentsAnswer('example.plain', manifest, 'r2', { ...thread, embedUrl: 'https://watch.example/e' }, T0 + 7)).toEqual(["thread 1: only the stream's own thread (own: true) can be a frame"])
  })

  it('ignores an answer to a request that was never made, is too late, or was asked again', () => {
    beginComments(media, 3, site, both, 'r1', T0)
    expect(takeCommentsAnswer('example.comments', manifest, 'nope', thread, T0 + 5)).toBeNull()
    expect(takeCommentsAnswer('example.comments', manifest, 'r1', thread, T0 + 2 * 60 * 1000 + 1)).toBeNull()
    expect(get(pluginComments)['7:70:3'].answers['example.comments']).toEqual([])
    // Asked again for another source: the plugin answers the last request it was asked.
    beginComments(media, 3, { name: 'Another Extension' }, both, 'r2', T0 + 1000)
    expect(takeCommentsAnswer('example.comments', manifest, 'r1', thread, T0 + 1001)).toBeNull()
    expect(takeCommentsAnswer('example.comments', manifest, 'r2', thread, T0 + 1002)).toEqual([])
    // The other plugin was not asked again, so its first request is still open.
    expect(takeCommentsAnswer('example.plain', plain, 'r1', thread, T0 + 1003)).toEqual([])
  })

  it('takes a stopped plugin threads away, and asks it again when it is back', () => {
    beginComments(media, 3, site, both, 'r1', T0)
    takeCommentsAnswer('example.comments', manifest, 'r1', { ...thread, own: true })
    forgetPluginComments('example.comments')
    expect(pluginThreads(get(pluginComments)['7:70:3'], site)).toEqual({ extra: [] })
    expect(beginComments(media, 3, site, both, 'r2', T0 + 1000)).toEqual(['example.comments'])
  })
})
