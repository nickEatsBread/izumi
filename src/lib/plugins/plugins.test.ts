import { describe, expect, it } from 'vitest'
import { PLUGIN_API, SCOPE_TEXT, cardSearchUrl, grantText, parseManifest } from './manifest'
import { checkPluginUrl, isLocalHost } from './network'
import { classifyStorageKey } from '$lib/storage/key-policy'

// A plugin shaped like Jump to a moment (now published in the plugin marketplace): a panel, the
// subtitles, seeking, and a network grant taken from a url setting.
const example = () => ({
  app: 'izumi', kind: 'plugin', schemaVersion: 1, pluginApi: 1,
  id: 'watch.izumi.jump-to-moment', name: 'Jump to a moment', version: '1.0.0', author: 'Izumi',
  description: 'Describe a scene and the player jumps to it.',
  main: { path: 'main.js', sha256: 'a'.repeat(64) },
  permissions: {
    scopes: ['network', 'player.events', 'player.subtitles', 'player.control', 'player.panel'],
    network: { domains: [], fromSetting: 'endpoint', reason: 'Sends your question to the model address you enter.' },
  },
  settings: [
    { id: 'endpoint', type: 'url', label: 'Model address', placeholder: 'http://localhost:11434/v1' },
    { id: 'apiKey', type: 'secret', label: 'API key' },
    { id: 'watchedOnly', type: 'toggle', label: "Only search what I've watched", default: false },
  ],
  panel: { label: 'Jump to a moment', placeholder: 'Describe a moment…' },
})

describe('plugin manifest', () => {
  it('accepts a plugin with a panel and a network grant from a setting', () => {
    const manifest = parseManifest(example())
    expect(manifest.permissions.network).toMatchObject({ domains: [], fromSetting: 'endpoint' })
    expect(manifest.panel?.label).toBe('Jump to a moment')
    expect(manifest.settings.map((setting) => setting.id)).toEqual(['endpoint', 'apiKey', 'watchedOnly'])
  })

  it('refuses what izumi would not run', () => {
    const base = example()
    expect(() => parseManifest({ ...base, pluginApi: PLUGIN_API + 1 })).toThrow('different version')
    expect(() => parseManifest({ ...base, pluginApi: 0 })).toThrow('different version')
    expect(() => parseManifest({ ...base, id: 'Bad Id' })).toThrow('id')
    expect(() => parseManifest({ ...base, permissions: { scopes: ['library.write'] } })).toThrow('Unknown plugin permission')
    expect(() => parseManifest({ ...base, permissions: { ...base.permissions, scopes: ['player.panel'] } })).toThrow('network')
    expect(() => parseManifest({ ...base, permissions: { scopes: ['network'], network: { domains: [], reason: 'x' } } })).toThrow('list domains')
    expect(() => parseManifest({ ...base, permissions: { scopes: ['network'], network: { domains: ['http://x'], reason: 'x' } } })).toThrow('not a domain')
    expect(() => parseManifest({ ...base, settings: [...base.settings, { id: 'k', type: 'secret', label: 'K', default: 'x' }] })).toThrow('default')
    expect(() => parseManifest({ ...base, panel: { label: 'x', placeholder: 'y' }, permissions: { scopes: [] } })).toThrow('player.panel')
  })

  it('takes API 2 browser sign-in only with fixed domains, and https key links', () => {
    const signin = { ...example(), pluginApi: 2, permissions: {
      scopes: ['network', 'signin', 'player.panel'],
      network: { domains: ['auth.openai.com', 'api.openai.com'], fromSetting: 'endpoint', reason: 'Sign-in and questions.' },
    } }
    expect(parseManifest(signin).permissions.scopes).toContain('signin')
    expect(() => parseManifest({ ...signin, permissions: { ...signin.permissions, network: { domains: [], fromSetting: 'endpoint', reason: 'x' } } })).toThrow('signin')
    const key = (links: unknown) => ({ ...signin, settings: [signin.settings[0], { id: 'apiKey', type: 'secret', label: 'API key', links }] })
    expect(parseManifest(key([{ label: 'OpenAI keys', url: 'https://platform.openai.com/api-keys' }])).settings[1].links).toEqual([{ label: 'OpenAI keys', url: 'https://platform.openai.com/api-keys' }])
    expect(() => parseManifest(key([{ label: 'x', url: 'http://example.com/' }]))).toThrow('https')
    expect(() => parseManifest(key([{ label: 'x', url: 'javascript:alert(1)' }]))).toThrow('https')
  })

  it('takes API 4 AI questions with the ai permission alone, which needs no address of its own', () => {
    const scopes = ['player.events', 'player.subtitles', 'player.control', 'player.panel', 'ai']
    const asks = { ...example(), pluginApi: 4, permissions: { scopes }, settings: [] }
    const manifest = parseManifest(asks)
    expect(manifest.permissions.scopes).toContain('ai')
    expect(manifest.permissions.network).toBeUndefined()
    // Being able to spend the viewer's key is a change the viewer is asked about again.
    const without = parseManifest({ ...asks, permissions: { scopes: scopes.filter((scope) => scope !== 'ai') } })
    expect(grantText(manifest)).not.toBe(grantText(without))
  })

  it('takes API 5 comments with the comments permission and a label, and the source only on top of it', () => {
    const scopes = ['network', 'comments', 'comments.source']
    const network = { domains: ['watch.example'], reason: 'Reads the episode page.' }
    const brings = { ...example(), pluginApi: 5, panel: undefined, permissions: { scopes, network }, settings: [] }
    const manifest = parseManifest({ ...brings, comments: { label: 'Example' } })
    expect(manifest.comments).toEqual({ label: 'Example' })
    // The label is the thread's tab: it comes with the permission, and it is short.
    expect(() => parseManifest(brings)).toThrow('The "comments" permission needs comments.label')
    expect(() => parseManifest({ ...brings, comments: { label: '' } })).toThrow('comments.label')
    expect(() => parseManifest({ ...brings, comments: { label: 'x'.repeat(41) } })).toThrow('comments.label')
    expect(() => parseManifest({ ...brings, comments: { label: 'Example' }, permissions: { scopes: [] } })).toThrow('"comments" permission')
    expect(() => parseManifest({ ...brings, permissions: { scopes: ['comments.source'] } })).toThrow('needs "comments"')
    // Being told the source is a change the viewer is asked about again.
    const untold = parseManifest({ ...brings, permissions: { scopes: ['comments'] }, comments: { label: 'Example' } })
    expect(grantText(manifest)).not.toBe(grantText(untold))
  })

  it('hashes the grant independently of order, so only a real permission change asks again', () => {
    const a = parseManifest(example())
    const b = parseManifest({ ...example(), permissions: { ...example().permissions, scopes: [...example().permissions.scopes].reverse() } })
    expect(grantText(a)).toBe(grantText(b))
    const c = parseManifest({ ...example(), permissions: { scopes: ['player.panel'] } })
    expect(grantText(c)).not.toBe(grantText(a))
  })
})

// A plugin shaped like a song-name card (API 3): it looks the song up on one host, and a click
// searches on the platform the viewer picked.
const songbird = () => ({
  app: 'izumi', kind: 'plugin', schemaVersion: 1, pluginApi: 3,
  id: 'watch.izumi.songbird', name: 'Songbird', version: '1.0.0', author: 'Izumi',
  description: 'Names the opening that plays.',
  main: { path: 'main.js', sha256: 'a'.repeat(64) },
  permissions: {
    scopes: ['network', 'player.events', 'player.card'],
    network: { domains: ['api.theme.example', '*.music.example'], reason: 'Looks the song up, and opens the search you pick.' },
  },
  settings: [
    { id: 'platform', type: 'select', label: 'Search on', default: 'tune', options: [{ value: 'tune', label: 'Tune' }, { value: 'note', label: 'Note' }] },
  ],
  card: { setting: 'platform', search: { tune: 'https://tune.music.example/search?q={q}', note: 'https://note.music.example/find/{q}' } },
})

describe('plugin card (API 3)', () => {
  it('takes a card with its permission, a select setting that picks the platform, and pages on approved hosts', () => {
    const manifest = parseManifest(songbird())
    expect(manifest.card).toEqual({ setting: 'platform', search: songbird().card.search })
    expect(SCOPE_TEXT['player.card']).not.toBe('')
  })

  it('refuses a card that could open a page the viewer did not approve', () => {
    const base = songbird()
    const card = (patch: Record<string, unknown>) => ({ ...base, card: { ...base.card, ...patch } })
    const search = (value: string) => card({ search: { tune: value } })
    expect(() => parseManifest({ ...base, card: base.card, permissions: { ...base.permissions, scopes: ['network', 'player.events'] } })).toThrow('player.card')
    expect(() => parseManifest({ ...base, card: { ...base.card, setting: 'missing' } })).toThrow('select')
    expect(() => parseManifest({ ...base, card: { ...base.card, setting: base.settings[0].id }, settings: [{ id: 'platform', type: 'text', label: 'Where' }] })).toThrow('select')
    expect(() => parseManifest(card({ search: {} }))).toThrow('between 1 and 20')
    expect(() => parseManifest(search('https://tune.music.example/search'))).toThrow('{q}')
    expect(() => parseManifest(search('https://tune.music.example/{q}/{q}'))).toThrow('{q}')
    expect(() => parseManifest(search('http://tune.music.example/search?q={q}'))).toThrow('https')
    expect(() => parseManifest(search('https://u:p@tune.music.example/search?q={q}'))).toThrow('credentials')
    expect(() => parseManifest(search('https://evil.test/search?q={q}'))).toThrow('approved domain')
    expect(() => parseManifest(search('https://music.example/search?q={q}'))).toThrow('approved domain')
    // A viewer-entered endpoint is no approval for a card: the host has to be a fixed domain.
    expect(() => parseManifest({
      ...base, permissions: { scopes: ['network', 'player.events', 'player.card'], network: { domains: [], fromSetting: 'where', reason: 'x' } },
      settings: [...base.settings, { id: 'where', type: 'url', label: 'Server' }], card: { setting: 'platform', search: { tune: 'https://tune.music.example/search?q={q}' } },
    })).toThrow('approved domain')
  })

  it('asks again for the new permission, and still accepts the two older APIs', () => {
    const raw = songbird()
    const withCard = parseManifest(raw)
    const without = parseManifest({ ...raw, card: undefined, permissions: { ...raw.permissions, scopes: ['network', 'player.events'] } })
    expect(grantText(withCard)).not.toBe(grantText(without))
    expect(parseManifest(example()).card).toBeUndefined()
    expect(parseManifest({ ...example(), pluginApi: 2 }).card).toBeUndefined()
  })

  it('builds the search page from the template, with the text encoded once', () => {
    const domains = songbird().permissions.network.domains
    const url = cardSearchUrl(songbird().card.search.tune, '青く光る / 美波', domains)
    expect(url).toBeInstanceOf(URL)
    expect(String(url)).toBe('https://tune.music.example/search?q=%E9%9D%92%E3%81%8F%E5%85%89%E3%82%8B%20%2F%20%E7%BE%8E%E6%B3%A2')
    expect(String(cardSearchUrl(songbird().card.search.note, 'x{y}', domains))).toBe('https://note.music.example/find/x%7By%7D')
    expect(String(cardSearchUrl('https://tune.music.example/?q={q}', 'a&b', domains))).toBe('https://tune.music.example/?q=a%26b')
    for (const bad of ['https://tune.music.example/', 'https://music.example/?q={q}', 'https://evil.test/?q={q}']) expect(cardSearchUrl(bad, 'x', domains)).toBeInstanceOf(Error)
  })
})

describe('plugin network guard', () => {
  it('allows listed https domains only', () => {
    expect(checkPluginUrl('https://api.example.com/v1', ['api.example.com'])).toBeInstanceOf(URL)
    expect(checkPluginUrl('https://x.example.com/', ['*.example.com'])).toBeInstanceOf(URL)
    expect(String(checkPluginUrl('https://example.com/', ['*.example.com']))).toContain('not allowed')
    expect(String(checkPluginUrl('http://api.example.com/', ['api.example.com']))).toContain('https')
    expect(String(checkPluginUrl('https://evil.test/', ['api.example.com']))).toContain('not allowed')
    expect(String(checkPluginUrl('https://u:p@api.example.com/', ['api.example.com']))).toContain('credentials')
  })

  it('refuses local and private addresses unless they are the endpoint the viewer typed', () => {
    for (const host of ['localhost', '127.0.0.1', '10.0.0.2', '192.168.1.5', '172.20.0.1', '169.254.1.1', '[::1]', '[fd00::1]', 'nas.local']) {
      expect(isLocalHost(new URL(`http://${host}/`).hostname)).toBe(true)
      expect(String(checkPluginUrl(`https://${host}/x`, ['example.com']))).toContain('blocked')
    }
    expect(checkPluginUrl('http://localhost:11434/v1/chat/completions', [], 'http://localhost:11434/v1')).toBeInstanceOf(URL)
    expect(String(checkPluginUrl('http://localhost:8080/', [], 'http://localhost:11434/v1'))).toContain('blocked')
    expect(String(checkPluginUrl('http://models.example.com/v1', [], 'http://models.example.com/v1'))).toContain('https')
    expect(checkPluginUrl('https://models.example.com/v1/chat/completions', [], 'https://models.example.com/v1')).toBeInstanceOf(URL)
  })

  it('keeps plugin secrets out of backups without secrets and the list on this device', () => {
    expect(classifyStorageKey('plugin-secret-watch.izumi.jump-to-moment')).toBe('secret')
    expect(classifyStorageKey('installed-plugins-v1')).toBe('device')
    expect(classifyStorageKey('plugins-enabled-v1')).toBe('device')
  })
})
