import { describe, expect, it } from 'vitest'
import { get } from 'svelte/store'
import { agreeToEmbed, agreedEmbedOrigins, DISQUS_EMBED_ORIGIN, embedAgreed, embedOrigin, isDisqusEmbed } from './embed'

const page = (path: string) => `https://watch.example.com${path}`

describe('isDisqusEmbed', () => {
  it('knows the comments frame of Disqus, on https and disqus.com only', () => {
    expect(isDisqusEmbed('https://disqus.com/embed/comments/?f=other&t_i=4')).toBe(true)
    expect(isDisqusEmbed('http://disqus.com/embed/comments/?f=other')).toBe(false)
    expect(isDisqusEmbed('https://disqus.com.evil.example/embed/comments/')).toBe(false)
    expect(isDisqusEmbed(page('/embed/comments/4'))).toBe(false)
    expect(isDisqusEmbed(undefined)).toBe(false)
  })
})

describe('embedOrigin', () => {
  it('is the origin of the page a frame loads from', () => {
    expect(embedOrigin(`${page('/embed/comments/4')}?x=1#y`)).toBe('https://watch.example.com')
    expect(embedOrigin('https://watch.example.com:8443/embed')).toBe('https://watch.example.com:8443')
  })

  it('is disqus.com for Disqus comments, whatever page they are for', () => {
    const url = `https://disqus.com/embed/comments/?f=other&t_u=${encodeURIComponent(page('/4'))}`
    expect(embedOrigin(url)).toBe(DISQUS_EMBED_ORIGIN)
  })

  it('is nothing without a page, or with one that is not https', () => {
    expect(embedOrigin(undefined)).toBeNull()
    expect(embedOrigin('http://watch.example.com/embed')).toBeNull()
    expect(embedOrigin('javascript:alert(1)')).toBeNull()
    expect(embedOrigin('not a page')).toBeNull()
  })
})

describe('embedAgreed', () => {
  const agreed = ['https://watch.example.com']

  it('is true only for an origin that was agreed to', () => {
    expect(embedAgreed(agreed, page('/embed/comments/4'))).toBe(true)
    expect(embedAgreed(agreed, 'https://other.example.com/embed')).toBe(false)
    expect(embedAgreed([], page('/embed/comments/4'))).toBe(false)
    expect(embedAgreed(agreed, undefined)).toBe(false)
  })

  it('does not take a look-alike for the origin', () => {
    expect(embedAgreed(agreed, 'https://watch.example.com.evil.example/embed')).toBe(false)
    expect(embedAgreed(agreed, 'https://watch.example.com:8443/embed')).toBe(false)
  })

  it('covers every forum at once, since all Disqus comments load from disqus.com', () => {
    const disqus = [DISQUS_EMBED_ORIGIN]
    expect(embedAgreed(disqus, 'https://disqus.com/embed/comments/?f=one')).toBe(true)
    expect(embedAgreed(disqus, 'https://disqus.com/embed/comments/?f=two')).toBe(true)
    expect(embedAgreed(disqus, page('/embed'))).toBe(false)
  })
})

describe('agreeToEmbed', () => {
  it('remembers the origin of a frame once, so it is not asked for again', () => {
    agreedEmbedOrigins.set([])
    agreeToEmbed(page('/embed/comments/4'))
    agreeToEmbed(page('/embed/comments/5'))
    agreeToEmbed('https://disqus.com/embed/comments/?f=other')
    expect(get(agreedEmbedOrigins)).toEqual(['https://watch.example.com', DISQUS_EMBED_ORIGIN])
    expect(embedAgreed(get(agreedEmbedOrigins), page('/embed/comments/9'))).toBe(true)
  })

  it('remembers nothing for a page that is not https', () => {
    agreedEmbedOrigins.set([])
    agreeToEmbed('http://watch.example.com/embed')
    agreeToEmbed('javascript:alert(1)')
    expect(get(agreedEmbedOrigins)).toEqual([])
  })
})
