import { describe, expect, it } from 'vitest'
import { OWN_COMMENTS_ID, episodePage, shareComments, sourceComments, streamSource, withEpisodePage } from './source'
import type { Stream } from '$lib/stremio/parse'

const comment = (id: string, body = 'A comment', extra: Record<string, unknown> = {}) => ({ id, body, ...extra })

describe('sourceComments', () => {
  it('keeps a plain-text thread and badges it with the source', () => {
    const result = sourceComments({
      title: 'Episode 4', url: 'https://watch.example.com/show/4#comments', count: 42,
      comments: [comment('c1', 'First', { author: 'viewer_one', score: 12, createdAt: 1_765_000_000_000, url: 'https://watch.example.com/c1' })],
    }, 'Example')
    expect(result).toEqual({
      id: 'own:comments', source: 'Example', title: 'Episode 4', url: 'https://watch.example.com/show/4#comments', replyCount: 42,
      comments: [{ id: 'c1', source: 'Example', author: 'viewer_one', body: 'First', score: 12, createdAt: 1_765_000_000_000, url: 'https://watch.example.com/c1' }],
    })
  })

  it('carries the one id the panel knows such a thread by, whatever else it holds', () => {
    // The panel asks before it frames a thread with this id, so it has to be on every one of them.
    for (const raw of [{ comments: [comment('c1')] }, { embedUrl: 'https://watch.example.com/embed' }, { url: 'https://watch.example.com/4' }]) {
      expect(sourceComments(raw, 'Example')?.id).toBe(OWN_COMMENTS_ID)
    }
  })

  it('keeps replies nested, as the panel draws them', () => {
    const thread = sourceComments({ comments: [comment('c1', 'First', { replies: [comment('c2', 'Reply')] })] }, 'Example')
    expect(thread?.comments?.[0].replies?.[0]).toEqual({ id: 'c2', source: 'Example', body: 'Reply' })
  })

  it('keeps a frame of the source own page, and nothing else when it sends only that', () => {
    expect(sourceComments({ embedUrl: 'https://watch.example.com/embed/comments/4' }, 'Example')).toEqual({
      id: 'own:comments', source: 'Example', embedUrl: 'https://watch.example.com/embed/comments/4',
    })
  })

  it('keeps a page to open when the source only links to its comments', () => {
    expect(sourceComments({ url: 'https://watch.example.com/show/4', count: 3 }, 'Example')).toEqual({
      id: 'own:comments', source: 'Example', url: 'https://watch.example.com/show/4', replyCount: 3,
    })
  })

  it('answers nothing for a block with nothing to show, so the usual comments take over', () => {
    expect(sourceComments(undefined, 'Example')).toBeUndefined()
    expect(sourceComments('nope', 'Example')).toBeUndefined()
    expect(sourceComments({}, 'Example')).toBeUndefined()
    expect(sourceComments({ comments: [], title: 'Nothing here' }, 'Example')).toBeUndefined()
    // Everything it named was refused.
    expect(sourceComments({
      comments: [{ id: 'c1' }, { body: 42 }],
      url: 'http://watch.example.com/4', embedUrl: 'javascript:alert(1)',
    }, 'Example')).toBeUndefined()
  })

  it('never keeps an address that is not https or that carries credentials', () => {
    const result = sourceComments({
      url: 'https://user:pass@watch.example.com/4', embedUrl: 'http://watch.example.com/embed',
      comments: [comment('c1', 'A comment', { url: 'https://name:secret@watch.example.com/c1' })],
    }, 'Example')
    expect(result?.url).toBeUndefined()
    expect(result?.embedUrl).toBeUndefined()
    expect(result?.comments?.[0].url).toBeUndefined()
  })

  it('drops comments without text and keeps the rest as plain text of a sane length', () => {
    const result = sourceComments({
      comments: [
        { id: 'empty', body: '   ' },
        { id: 'number', body: 42 },
        { id: 'none' },
        // Control characters are not text; the line break and the tab a comment is written with are.
        { id: 'c1', body: 'line\u0000\u0007 break', author: 'x'.repeat(500) },
        comment('long', 'x'.repeat(10_000)),
      ],
    }, 'Example')
    expect(result?.comments).toHaveLength(2)
    expect(result?.comments?.[0]).toMatchObject({ id: 'c1', body: 'line break', author: 'x'.repeat(80) })
    expect(result?.comments?.[1].body).toHaveLength(4_000)
  })

  it('never cuts a pair of UTF-16 units in two', () => {
    // 3,999 letters and then an emoji, which is two units: a cut at 4,000 would halve it.
    const result = sourceComments({ comments: [comment('c1', `${'a'.repeat(3_999)}🙂tail`)] }, 'Example')
    const body = result?.comments?.[0].body ?? ''
    expect(body).toBe('a'.repeat(3_999))
    const last = body.charCodeAt(body.length - 1)
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false)
  })

  it('gives every comment an id of its own', () => {
    const result = sourceComments({
      comments: [
        comment('', 'One'),
        { body: 'Two' },
        { id: 7, body: 'Three' },
        comment('c1', 'Four'),
        comment('c1', 'Five'),
        comment('', 'Six', { replies: [comment('', 'Seven')] }),
      ],
    }, 'Example')
    const ids = (result?.comments ?? []).flatMap((c) => [c.id, ...(c.replies?.map((r) => r.id) ?? [])])
    expect(ids).toHaveLength(7)
    expect(new Set(ids).size).toBe(7)
    expect(result?.comments?.[2].id).toBe('7')
    expect(result?.comments?.[4].id).toBe('c1~2')
  })

  it('reads a time in seconds as the milliseconds the panel shows', () => {
    const result = sourceComments({
      comments: [
        comment('a', 'A', { createdAt: 1_765_000_000 }),
        comment('b', 'B', { createdAt: 1_765_000_000_000 }),
        comment('c', 'C', { createdAt: 'yesterday' }),
      ],
    }, 'Example')
    expect(result?.comments?.map((c) => c.createdAt)).toEqual([1_765_000_000_000, 1_765_000_000_000, undefined])
  })

  it('keeps text and nothing else a comment was sent with: no avatar, no markup field', () => {
    const result = sourceComments({
      comments: [comment('c1', '<b>bold</b> <img src=x onerror=alert(1)>', { avatar: 'https://cdn.example/a.png', html: '<i>x</i>' })],
    }, 'Example')
    // What was sent as text stays the text it was: the panel draws it as text, never as markup.
    expect(result?.comments?.[0]).toEqual({ id: 'c1', source: 'Example', body: '<b>bold</b> <img src=x onerror=alert(1)>' })
  })

  it('bounds how much a source can put on a stream', () => {
    const many = Array.from({ length: 400 }, (_, n) => comment(`c${n}`, `Comment ${n}`))
    expect(sourceComments({ comments: many }, 'Example')?.comments).toHaveLength(50)

    const nested = (depth: number): Record<string, unknown> => comment(`d${depth}`, `Depth ${depth}`, depth > 0 ? { replies: [nested(depth - 1)] } : {})
    let level = sourceComments({ comments: [nested(8)] }, 'Example')?.comments?.[0]
    let levels = 0
    while (level) { levels += 1; level = level.replies?.[0] }
    expect(levels).toBe(4)

    const crowded = sourceComments({ comments: [comment('top', 'Top', { replies: many.slice(0, 60) })] }, 'Example')
    expect(crowded?.comments?.[0].replies).toHaveLength(50)
  })

  it('shares one budget between a list and its replies', () => {
    const top = Array.from({ length: 50 }, (_, n) => comment(`t${n}`, 'Top', { replies: [comment(`r${n}`, 'Reply'), comment(`r2-${n}`, 'Reply')] }))
    const result = sourceComments({ comments: top }, 'Example')
    let kept = 0
    for (const c of result?.comments ?? []) kept += 1 + (c.replies?.length ?? 0)
    expect(kept).toBe(150)
  })

  it('takes the larger of the count the source names and the comments it kept', () => {
    expect(sourceComments({ count: 42, comments: [comment('c1')] }, 'Example')?.replyCount).toBe(42)
    expect(sourceComments({ count: 1, comments: [comment('c1'), comment('c2')] }, 'Example')?.replyCount).toBe(2)
    expect(sourceComments({ count: -5, comments: [comment('c1')] }, 'Example')?.replyCount).toBe(1)
    expect(sourceComments({ comments: [comment('c1')] }, 'Example')?.replyCount).toBe(1)
  })

  it('leaves the title and the source out when the source named none', () => {
    const result = sourceComments({ comments: [comment('c1')] }, '')
    expect(result?.title).toBeUndefined()
    expect(result?.source).toBe('')
  })
})

describe('shareComments', () => {
  const stream = (url: string, comments?: Stream['__comments']): Stream => ({ url, ...(comments ? { __comments: comments } : {}) })
  const own = sourceComments({ comments: [comment('c1')] }, 'Example')

  it('gives the comments of the first stream that has them to every stream of the answer', () => {
    const shared = shareComments([stream('https://a.example/1'), stream('https://b.example/2', own), stream('https://c.example/3')])
    expect(shared.map((s) => s.__comments)).toEqual([own, own, own])
    // Each keeps what makes it its own stream.
    expect(shared.map((s) => s.url)).toEqual(['https://a.example/1', 'https://b.example/2', 'https://c.example/3'])
  })

  it('returns the answer itself when no stream brings comments', () => {
    const streams = [stream('https://a.example/1'), stream('https://b.example/2')]
    expect(shareComments(streams)).toBe(streams)
  })
})

describe('the page of an episode on its source site, and where a stream comes from', () => {
  it('is kept only when it is an https page with no credentials in it', () => {
    expect(episodePage('https://watch.example/show/4')).toBe('https://watch.example/show/4')
    expect(episodePage('/ep-4')).toBeUndefined()
    expect(episodePage('http://watch.example/show/4')).toBeUndefined()
    expect(episodePage('https://user:pass@watch.example/show/4')).toBeUndefined()
    expect(episodePage(undefined)).toBeUndefined()
  })

  it('is given to every stream of the answer, and nothing changes when there is none', () => {
    const streams: Stream[] = [{ url: 'https://cdn.example/a.mp4' }, { url: 'https://cdn.example/b.mp4', __addonName: 'Example' }]
    const paged = withEpisodePage(streams, 'https://watch.example/show/4')
    expect(paged.map((stream) => stream.__pageUrl)).toEqual(['https://watch.example/show/4', 'https://watch.example/show/4'])
    expect(streams[0]).not.toHaveProperty('__pageUrl')
    expect(withEpisodePage(streams, 'episode-4')).toBe(streams)
  })

  it("is where the stream comes from, as far as a plugin may be told: the source's name and that page, never the stream's own address", () => {
    const link = { url: 'https://cdn.example/a.mp4', __pageUrl: 'https://watch.example/show/4' }
    expect(streamSource({ ...link, __addonName: 'Example' })).toEqual({ name: 'Example', pageUrl: 'https://watch.example/show/4' })
    expect(streamSource({ url: link.url, __origin: { kind: 'online-extension', id: 'example', name: 'Named twice' }, __addonName: 'Example' })).toEqual({ name: 'Named twice' })
    expect(streamSource({ url: 'https://cdn.example/a.mp4', __addonName: 'Example' })).toEqual({ name: 'Example' })
    // A file, or a link the viewer pasted, names no source and tells nothing.
    expect(streamSource(link)).toBeUndefined()
    expect(streamSource({ ...link, __addonName: '   ' })).toBeUndefined()
  })
})
