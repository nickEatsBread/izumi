import { describe, expect, it } from 'vitest'
import { ownThread, withOwnComments } from './own'
import { OWN_COMMENTS_ID } from './source'
import type { DiscussionThread } from './types'

const text = { id: OWN_COMMENTS_ID, source: 'Example', title: 'Episode 4', comments: [{ id: 'c1', source: 'Example', body: 'First' }] }
const frame = { id: OWN_COMMENTS_ID, source: 'Example', title: 'Episode 4', embedUrl: 'https://watch.example.com/embed/comments/4' }
const thread = (source: string, extra: Partial<DiscussionThread> = {}): DiscussionThread => ({ id: source, source, title: source, ...extra })

describe('withOwnComments', () => {
  it('gives the list a thread the panel still knows as the stream own one', () => {
    // The list builds a copy of it, so the panel knows the thread by its id and never by the object.
    const [merged] = withOwnComments(frame, [thread('Reddit')])
    expect(merged).not.toBe(frame)
    expect(merged?.id).toBe(OWN_COMMENTS_ID)
    // Found as the embeddable thread, it is still the stream's own.
    expect(withOwnComments(frame, [thread('Reddit')]).find((t) => t.embedUrl)?.id).toBe(OWN_COMMENTS_ID)
  })

  it('leaves the usual list itself alone when the stream source brings no comments', () => {
    const usual = [thread('Disqus'), thread('Reddit')]
    expect(withOwnComments(undefined, usual)).toBe(usual)
  })

  it('puts the stream own comments in front of the usual ones', () => {
    const usual = [thread('Disqus', { embedUrl: 'https://disqus.com/embed/comments/?f=anime' }), thread('Reddit')]
    const list = withOwnComments(text, usual)
    expect(list.map((t) => t.source)).toEqual(['Example', 'Disqus', 'Reddit'])
    expect(list[0]).toEqual(text)
  })

  it('lets a frame of the stream own comments take the place of the usual embeddable thread', () => {
    // The panel shows one frame at a time.
    const usual = [
      thread('Disqus', { embedUrl: 'https://disqus.com/embed/comments/?f=anime' }),
      thread('Anime Community', { scriptEmbed: { scriptSrc: 'https://tac.example/embed.js', scriptId: 'tac', containerId: 'tac', configVar: 'tac', config: {} } }),
      thread('Reddit'),
      thread('AniList'),
    ]
    const list = withOwnComments(frame, usual)
    expect(list.map((t) => t.source)).toEqual(['Example', 'Reddit', 'AniList'])
  })

  it('keeps the usual embeddable thread when the stream own comments are text', () => {
    const usual = [thread('Disqus', { embedUrl: 'https://disqus.com/embed/comments/?f=anime' })]
    expect(withOwnComments(text, usual).map((t) => t.source)).toEqual(['Example', 'Disqus'])
  })
})

describe('ownThread', () => {
  it('is nothing without comments', () => {
    expect(ownThread(undefined)).toBeUndefined()
  })

  it('gives the thread a tab and a heading when the source named none', () => {
    expect(ownThread({ id: 'own:comments', source: '' })).toEqual({ id: 'own:comments', source: 'Source', title: 'Comments' })
  })

  it('keeps what the source named', () => {
    expect(ownThread(text)).toEqual(text)
  })
})
