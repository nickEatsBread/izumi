import { beforeEach, describe, expect, it, vi } from 'vitest'
import { get } from 'svelte/store'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(), command: vi.fn(), property: vi.fn(), text: vi.fn(), translate: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
vi.mock('@tauri-apps/api/path', () => ({ tempDir: async () => 'C:/Temp', join: async (...parts: string[]) => parts.join('/') }))
vi.mock('$lib/player/native', () => ({ playerCommand: mocks.command, playerGetProperty: mocks.property }))
vi.mock('$lib/player/subtitle-sync', () => ({ subtitleText: mocks.text }))
vi.mock('$lib/player/session', async () => {
  const { writable } = await import('svelte/store')
  return { lateSubtitleRevision: writable(0), playerLoadId: writable(0), playerNotice: writable('') }
})
vi.mock('$lib/settings/ui', async () => {
  const { writable } = await import('svelte/store')
  return {
    // A server on this device, picked under Playback › AI model.
    aiProvider: writable('ollama'),
    aiProviderName: writable('Ollama'),
    aiProtocol: writable('openai'),
    aiBaseUrl: writable('http://127.0.0.1:11434/v1'),
    aiModel: writable('local-model'),
    aiApiKey: writable(''),
    subtitleTranslationProvider: writable('model'),
    subtitleTranslationDeepLKey: writable(''),
    subtitleTranslationGoogleKey: writable(''),
  }
})
vi.mock('./translate', () => ({ translateDocument: mocks.translate }))

import { lateSubtitleRevision, playerLoadId, playerNotice } from '$lib/player/session'
import { aiProvider, aiProviderName, subtitleTranslationProvider } from '$lib/settings/ui'
import { TranslationError } from './providers'
import { cancelSubtitleTranslation, isTranslatable, isTranslation, subtitleTranslation, translateSubtitleTrack, type TranslatableTrack } from './index'

const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello\n'

beforeEach(() => {
  mocks.invoke.mockReset()
  mocks.command.mockReset().mockResolvedValue(undefined)
  mocks.property.mockReset().mockResolvedValue('')
  mocks.text.mockReset()
  mocks.translate.mockReset()
  playerLoadId.set(0)
  lateSubtitleRevision.set(0)
  playerNotice.set('')
})

function memory() {
  const map = new Map<string, string>()
  const set = vi.fn(async (key: string, text: string) => { map.set(key, text) })
  return { map, cache: { get: async (key: string) => map.get(key), set } }
}

const external: TranslatableTrack = { id: 2, type: 'sub', title: 'English', lang: 'en', selected: true, external: true, externalFilename: '/cache/a.srt' }
const embedded: TranslatableTrack = { id: 3, type: 'sub', title: 'Signs', codec: 'ass' }
const audio: TranslatableTrack = { id: 1, type: 'audio', title: 'Japanese' }

describe('which tracks can be translated', () => {
  it('is any text subtitle that is not already a translation', () => {
    expect(isTranslatable(external)).toBe(true)
    expect(isTranslatable(audio)).toBe(false)
    expect(isTranslatable({ ...external, codec: 'hdmv_pgs_subtitle' })).toBe(false)
    expect(isTranslatable({ ...external, title: 'French (translated)' })).toBe(false)
    expect(isTranslation({ title: 'French (translated)' })).toBe(true)
  })
})

describe('translating a track of the playing file', () => {
  it('reads a file mpv was given, translates it and adds the result as a selected track', async () => {
    const { cache } = memory()
    mocks.text.mockResolvedValue(srt)
    mocks.property.mockResolvedValue('0.5')
    mocks.translate.mockImplementation(async (_document, _config, job) => {
      job.onProgress(1, 1)
      return { translations: ['Bonjour'], untranslated: 0 }
    })
    expect(await translateSubtitleTrack(external, [audio, external], 'fr', cache)).toBe(true)
    // The model is the one set up under Playback › AI model; no key for it is read here.
    expect(mocks.translate.mock.calls[0][1]).toMatchObject({
      provider: 'model', apiKey: '', target: { code: 'fr' },
      model: { protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'local-model' },
    })
    const path = mocks.invoke.mock.calls[0][1].path as string
    expect(path).toMatch(/^C:\/Temp\/izumi-translated-\d+\.srt$/)
    expect(mocks.invoke).toHaveBeenCalledWith('write_text_file', { path, contents: srt.replace('Hello', 'Bonjour') })
    expect(mocks.command.mock.calls).toEqual([['sub-add', [path, 'select', 'French (translated)', 'fr']], ['set', ['sub-delay', '0.5']]])
    expect(get(lateSubtitleRevision)).toBe(1)
    expect(get(playerNotice)).toBe('Translated subtitles added')
    expect(get(subtitleTranslation)).toMatchObject({ status: 'done', message: '', loadId: 0 })
    expect(cache.set).toHaveBeenCalledTimes(1)
  })

  it('adds the translation it saved last time without asking the service again', async () => {
    const { cache } = memory()
    mocks.text.mockResolvedValue(srt)
    mocks.property.mockResolvedValue('0')
    mocks.translate.mockResolvedValue({ translations: ['Bonjour'], untranslated: 0 })
    await translateSubtitleTrack(external, [external], 'fr', cache)
    mocks.translate.mockClear()
    mocks.command.mockClear()
    expect(await translateSubtitleTrack(external, [external], 'fr', cache)).toBe(true)
    expect(mocks.translate).not.toHaveBeenCalled()
    expect(mocks.command).toHaveBeenCalledWith('sub-add', [expect.any(String), 'select', 'French (translated)', 'fr'])
    // Another language is translated afresh.
    expect(await translateSubtitleTrack(external, [external], 'de', cache)).toBe(true)
    expect(mocks.translate).toHaveBeenCalledTimes(1)
  })

  it('adds a translation with lines left over, but does not keep it', async () => {
    const { cache } = memory()
    mocks.text.mockResolvedValue(srt)
    mocks.property.mockResolvedValue('0')
    mocks.translate.mockResolvedValue({ translations: [null], untranslated: 1, failure: 'too long' })
    expect(await translateSubtitleTrack(external, [external], 'fr', cache)).toBe(true)
    expect(cache.set).not.toHaveBeenCalled()
    expect(get(subtitleTranslation)).toMatchObject({ status: 'done', message: '1 of 1 lines could not be translated and were left as they were' })
    expect(get(playerNotice)).toBe('Translated subtitles added, with some lines left as they were')
  })

  it('reads a track inside the video from the file itself', async () => {
    const { cache } = memory()
    mocks.property.mockImplementation(async (name: string) => (name === 'path' ? '/video/x.mkv' : '3'))
    mocks.invoke.mockResolvedValue([{ start: 1, end: 2.5, text: '{\\i1}Hi{\\i0}' }])
    mocks.translate.mockImplementation(async (document) => ({ translations: ['⟦1⟧Salut⟦2⟧'], untranslated: 0 }))
    expect(await translateSubtitleTrack(embedded, [audio, embedded], 'fr', cache)).toBe(true)
    expect(mocks.property).toHaveBeenCalledWith('track-list/1/src-id')
    expect(mocks.invoke).toHaveBeenCalledWith('embedded_subtitle_cues', { source: '/video/x.mkv', track: 3 })
    expect(mocks.invoke).toHaveBeenCalledWith('write_text_file', {
      path: expect.stringMatching(/izumi-translated-\d+\.srt$/),
      contents: '1\n00:00:01,000 --> 00:00:02,500\n{\\i1}Salut{\\i0}\n\n',
    })
    // An unselected track's translation starts with no offset of its own.
    expect(mocks.command.mock.calls).toEqual([['sub-add', [expect.any(String), 'select', 'French (translated)', 'fr']]])
  })

  it('does not take an offset from another track', async () => {
    mocks.text.mockResolvedValue(srt)
    mocks.translate.mockResolvedValue({ translations: ['Bonjour'], untranslated: 0 })
    await translateSubtitleTrack({ ...external, selected: false }, [external], 'fr', memory().cache)
    expect(mocks.property).not.toHaveBeenCalled()
    expect(mocks.command.mock.calls).toEqual([['sub-add', [expect.any(String), 'select', 'French (translated)', 'fr']]])
  })
})

describe('a track that cannot be read', () => {
  const fails = async (arrange: () => void, message: string, track: TranslatableTrack = external, tracks: TranslatableTrack[] = [external]) => {
    mocks.translate.mockClear()
    mocks.command.mockClear()
    arrange()
    expect(await translateSubtitleTrack(track, tracks, 'fr', memory().cache)).toBe(false)
    expect(mocks.translate).not.toHaveBeenCalled()
    expect(mocks.command).not.toHaveBeenCalled()
    expect(get(subtitleTranslation)).toMatchObject({ status: 'error', message })
  }

  it('says why, in the viewer\'s words', async () => {
    await fails(() => mocks.text.mockRejectedValue('subtitle-file-not-utf8'), 'That subtitle file is not UTF-8 text, so it cannot be read here')
    await fails(() => mocks.text.mockRejectedValue('subtitle-file-too-large'), 'That subtitle file is too large to translate')
    await fails(() => mocks.text.mockRejectedValue(new Error('subtitle fetch 403')), 'That subtitle could not be downloaded to translate')
    await fails(() => mocks.text.mockRejectedValue('os error 2'), 'That subtitle file could not be read')
    await fails(() => mocks.text.mockResolvedValue('PK\u0003 an archive'), 'That track has no text subtitles to translate')
    await fails(() => mocks.text.mockResolvedValue('1\n00:00:01,000 --> 00:00:02,000\n♪\n'), 'That track has no lines to translate')
  })

  it('explains a track inside a video the file cannot be opened for', async () => {
    mocks.property.mockImplementation(async (name: string) => (name === 'path' ? '/stream' : '3'))
    mocks.invoke.mockRejectedValue('remote-stream')
    await fails(() => {}, 'Subtitles inside a streamed video cannot be read here', embedded, [audio, embedded])
    mocks.invoke.mockRejectedValue('not-text')
    await fails(() => {}, 'That track is not a text subtitle track', embedded, [audio, embedded])
    mocks.invoke.mockRejectedValue('read-failed')
    await fails(() => {}, 'That track could not be read', embedded, [audio, embedded])
  })

  it('reports a refusal from the service and adds nothing', async () => {
    mocks.text.mockResolvedValue(srt)
    mocks.command.mockClear()
    mocks.translate.mockRejectedValue(new TranslationError('auth', 'The translation service rejected the API key'))
    expect(await translateSubtitleTrack(external, [external], 'fr', memory().cache)).toBe(false)
    expect(mocks.command).not.toHaveBeenCalled()
    expect(get(subtitleTranslation)).toMatchObject({ status: 'error', message: 'The translation service rejected the API key' })
  })

  it('reports a track mpv would not take', async () => {
    mocks.text.mockResolvedValue(srt)
    mocks.translate.mockResolvedValue({ translations: ['Bonjour'], untranslated: 0 })
    mocks.command.mockRejectedValue('no such command')
    expect(await translateSubtitleTrack(external, [external], 'fr', memory().cache)).toBe(false)
    expect(get(subtitleTranslation)).toMatchObject({ status: 'error', message: 'The translated track could not be added' })
  })
})

describe('a translation that does not finish', () => {
  // A service that never answers, and drops the request when it is cancelled, as the real one does.
  const hang = () => mocks.translate.mockImplementation((_document, _config, job) => new Promise((_resolve, reject) => {
    const stop = () => reject(new TranslationError('aborted', 'Translation cancelled'))
    if (job.signal.aborted) return stop()
    job.signal.addEventListener('abort', stop, { once: true })
  }))

  it('sends nothing when the episode changes while the track is being read', async () => {
    let read!: (text: string) => void
    mocks.text.mockReturnValue(new Promise<string>((resolve) => { read = resolve }))
    mocks.command.mockClear()
    hang()
    const pending = translateSubtitleTrack(external, [external], 'fr', memory().cache)
    // Working, though nothing is known about the track yet: a press that does nothing looks broken.
    expect(get(subtitleTranslation)).toMatchObject({ status: 'working', done: 0, total: 0 })
    playerLoadId.set(1)
    read(srt)
    expect(await pending).toBe(false)
    expect(mocks.translate).not.toHaveBeenCalled()
    expect(mocks.command).not.toHaveBeenCalled()
    expect(get(subtitleTranslation)).toMatchObject({ status: 'idle', message: 'Translation cancelled', loadId: 0 })
    playerLoadId.set(0)
  })

  it('ends with the episode it was started for', async () => {
    mocks.text.mockResolvedValue(srt)
    mocks.command.mockClear()
    hang()
    const pending = translateSubtitleTrack(external, [external], 'fr', memory().cache)
    await vi.waitFor(() => expect(mocks.translate).toHaveBeenCalledTimes(1))
    playerLoadId.set(1)
    expect(await pending).toBe(false)
    expect(mocks.command).not.toHaveBeenCalled()
    expect(get(subtitleTranslation)).toMatchObject({ status: 'idle', message: 'Translation cancelled', loadId: 0 })
    playerLoadId.set(0)
  })

  it('ends when the viewer cancels it, and only one runs at a time', async () => {
    mocks.text.mockResolvedValue(srt)
    mocks.command.mockClear()
    hang()
    const pending = translateSubtitleTrack(external, [external], 'fr', memory().cache)
    await vi.waitFor(() => expect(mocks.translate).toHaveBeenCalledTimes(1))
    // A second press while the first is running changes nothing.
    expect(await translateSubtitleTrack(external, [external], 'de', memory().cache)).toBe(false)
    cancelSubtitleTranslation()
    expect(await pending).toBe(false)
    expect(mocks.command).not.toHaveBeenCalled()
    expect(get(subtitleTranslation)).toMatchObject({ status: 'idle', message: 'Translation cancelled' })
    // The menu is free for the next one.
    mocks.translate.mockResolvedValue({ translations: ['Hallo'], untranslated: 0 })
    expect(await translateSubtitleTrack(external, [external], 'de', memory().cache)).toBe(true)
  })

  it('is not started without a service', async () => {
    subtitleTranslationProvider.set('')
    expect(await translateSubtitleTrack(external, [external], 'fr', memory().cache)).toBe(false)
    subtitleTranslationProvider.set('model')
  })

  it('reads nothing and says where to set one up when the service is the model and none is', async () => {
    aiProvider.set('')
    mocks.text.mockClear()
    mocks.command.mockClear()
    expect(await translateSubtitleTrack(external, [external], 'fr', memory().cache)).toBe(false)
    expect(mocks.text).not.toHaveBeenCalled()
    expect(mocks.translate).not.toHaveBeenCalled()
    expect(mocks.command).not.toHaveBeenCalled()
    expect(get(subtitleTranslation)).toMatchObject({ status: 'error', message: 'No AI model is set up. Choose one under Settings → Playback' })
    aiProvider.set('ollama')
  })

  it('asks DeepL or Google with its own key, and never the model', async () => {
    const { cache } = memory()
    mocks.text.mockResolvedValue(srt)
    mocks.translate.mockResolvedValue({ translations: ['Bonjour'], untranslated: 0 })
    const { subtitleTranslationDeepLKey, subtitleTranslationGoogleKey } = await import('$lib/settings/ui')
    for (const [service, store] of [['deepl', subtitleTranslationDeepLKey], ['google', subtitleTranslationGoogleKey]] as const) {
      subtitleTranslationProvider.set(service)
      store.set('service-key')
      mocks.translate.mockClear()
      expect(await translateSubtitleTrack(external, [external], 'fr', cache)).toBe(true)
      expect(mocks.translate.mock.calls[0][1]).toMatchObject({ provider: service, apiKey: 'service-key', model: null })
      store.set('')
    }
    subtitleTranslationProvider.set('model')
  })
})
