import { invoke } from '@tauri-apps/api/core'
import { join, tempDir } from '@tauri-apps/api/path'
import { m } from '$lib/paraglide/messages.js'
import { get } from 'svelte/store'
import { writable } from 'svelte/store'
import { currentModel } from '$lib/ai/model'
import { playerCommand, playerGetProperty } from '$lib/player/native'
import { lateSubtitleRevision, playerLoadId, playerNotice } from '$lib/player/session'
import { subtitleText, type SyncableTrack } from '$lib/player/subtitle-sync'
import { subtitleTranslationDeepLKey, subtitleTranslationGoogleKey, subtitleTranslationProvider } from '$lib/settings/ui'
import { cuesDocument, parseSubtitleDocument, type SubtitleCue, type SubtitleDocument, type SubtitleFormat } from './format'
import { defaultTranslationLanguage, findLanguage, languageName, trackLanguage, type TranslationLanguage } from './languages'
import { deviceTranslationCache, translationCacheKey, type TranslationCache } from './cache'
import { translateDocument } from './translate'
import { TranslationError, abortedError, usesModel, type TranslationConfig } from './providers'

export { defaultTranslationLanguage, findLanguage, languageName, sameLanguage, TRANSLATION_LANGUAGES } from './languages'
export { usesModel }

// The player's "Translate subtitles" menu. It reads one of the file's subtitle tracks, has a
// service translate it, and hands the result to mpv as another track that is selected at once.
// The job lives here rather than in the menu's component, because that unmounts whenever the bar
// hides: a translation started with the menu open carries on with it closed.

export type TranslatableTrack = SyncableTrack & { codec?: string }

/** What a translation is written to. A track is known by it whatever language it was named in. */
const TRANSLATED_FILE = /[\\/]izumi-translated-\d+\.\w+$/

/** Codecs whose lines are pictures: there is no text in them to translate. */
const PICTURE_CODECS: ReadonlySet<string> = new Set([
  'hdmv_pgs_subtitle', 'pgssub', 'dvb_subtitle', 'dvbsub', 'dvd_subtitle', 'dvdsub', 'xsub', 'arib_caption',
])

/** A translation this menu added, so that translating one again is not offered. */
export const isTranslation = (track: { title?: string; externalFilename?: string }) =>
  !!track.title?.endsWith(m.player_translation_track_suffix()) || TRANSLATED_FILE.test(track.externalFilename ?? '')

export const isTranslatable = (track: TranslatableTrack) =>
  track.type === 'sub' && !PICTURE_CODECS.has((track.codec ?? '').toLowerCase()) && !isTranslation(track)

export type TranslationStatus = 'idle' | 'working' | 'done' | 'error'

export const subtitleTranslation = writable<{
  status: TranslationStatus
  /** Cues translated so far, and how many there are. */
  done: number
  total: number
  /** How the last translation ended: nothing, a refusal, or how many lines were left as they were. */
  message: string
  /** The file it belongs to, so that a new episode does not show the last one's result. */
  loadId: number
}>({ status: 'idle', done: 0, total: 0, message: '', loadId: 0 })

let running: { abort: () => void } | null = null

/** Stops the track being translated now. Lines already back are not added. */
export function cancelSubtitleTranslation() {
  running?.abort()
}

interface ReadTrack {
  document: SubtitleDocument
  /** What a saved translation is keyed by: the file's own text, or the track's lines. */
  source: string
}

/** Why a track inside the video could not be read, in Rust's words. */
const READ_FAILURES: Readonly<Record<string, () => string>> = {
  'remote-stream': m.player_translation_err_streamed,
  'not-matroska': m.player_translation_err_container,
  'not-text': m.player_translation_err_not_text_track,
  encrypted: m.player_translation_err_encrypted,
}

/** The lines of one of the file's subtitle tracks: a file mpv was given (on disk or at an
 *  address), or a track inside the video, which Rust reads from the file itself. */
export async function readTrack(track: TranslatableTrack, tracks: readonly TranslatableTrack[]): Promise<ReadTrack> {
  if (track.external && track.externalFilename) {
    let text: string
    try { text = await subtitleText(track.externalFilename) } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new Error(
        reason.includes('subtitle-file-not-utf8') ? m.player_translation_err_not_utf8()
          : reason.includes('subtitle-file-too-large') ? m.player_translation_err_too_large()
            : reason.startsWith('subtitle fetch') ? m.player_translation_err_download()
              : m.player_translation_err_read(),
      )
    }
    const document = parseSubtitleDocument(text)
    if (!document) throw new Error(m.player_translation_err_no_text())
    return { document, source: text }
  }
  const index = tracks.findIndex((candidate) => candidate.type === 'sub' && candidate.id === track.id)
  // mpv's src-id is the track's own number in the file, which Rust reads by.
  const sourceId = await playerGetProperty(`track-list/${index}/src-id`).catch(() => '')
  const number = Number(sourceId)
  if (index < 0 || !sourceId.trim() || !Number.isInteger(number) || number < 1) throw new Error(m.player_translation_err_track())
  let cues: SubtitleCue[]
  try {
    cues = await invoke<SubtitleCue[]>('embedded_subtitle_cues', { source: await playerGetProperty('path'), track: number })
  } catch (error) {
    throw new Error((READ_FAILURES[String(error)] ?? m.player_translation_err_track)())
  }
  const codec = (track.codec ?? '').toLowerCase()
  const tags = codec === 'webvtt' ? 'drop' : codec === 'ass' ? 'ass' : 'keep'
  return { document: cuesDocument(cues, tags), source: JSON.stringify(cues) }
}

/** Writes the translation next to the other files mpv was given and selects it. */
async function addTrack(text: string, format: SubtitleFormat, language: TranslationLanguage, delay: string) {
  try {
    const name = `izumi-translated-${Date.now()}.${format}`
    const path = await join(await tempDir(), name)
    await invoke('write_text_file', { path, contents: text })
    await playerCommand('sub-add', [path, 'select', `${languageName(language)}${m.player_translation_track_suffix()}`, trackLanguage(language)])
    // The track it was made from may carry its own offset: the translation follows that sync.
    if (Number(delay)) await playerCommand('set', ['sub-delay', delay])
  } catch {
    throw new Error(m.player_translation_err_add())
  }
  // The menus read the track list again, as they do for any subtitle that arrives late.
  lateSubtitleRevision.update((count) => count + 1)
}

/** Translates `track` into the language `targetCode` names and adds it to the file that is
 *  playing. False when nothing was added: another translation is running, the viewer left the
 *  episode, or the service refused. What went wrong is in `subtitleTranslation`. */
export async function translateSubtitleTrack(
  track: TranslatableTrack,
  tracks: readonly TranslatableTrack[],
  targetCode: string,
  cache: TranslationCache = deviceTranslationCache,
): Promise<boolean> {
  if (running) return false
  const choice = get(subtitleTranslationProvider)
  if (!choice) return false
  // The model is the one set up under Settings › Playback › AI model; its key stays with the
  // shared client and is not read here.
  const byModel = usesModel(choice)
  const settings: TranslationConfig = {
    provider: byModel ? 'model' : choice as TranslationConfig['provider'],
    apiKey: byModel ? '' : get(choice === 'deepl' ? subtitleTranslationDeepLKey : subtitleTranslationGoogleKey).trim(),
    model: byModel ? currentModel() : null,
    target: findLanguage(targetCode) ?? defaultTranslationLanguage(),
  }
  const loadId = get(playerLoadId)
  const controller = new AbortController()
  // Another episode, or another source for this one, ends the job: its track would land on the wrong file.
  const stop = playerLoadId.subscribe((id) => { if (id !== loadId) controller.abort() })
  running = { abort: () => controller.abort() }
  const settle = (status: TranslationStatus, message: string) => {
    running = null
    stop()
    subtitleTranslation.set({ status, done: 0, total: 0, message, loadId })
  }
  try {
    // Nothing is read or sent while there is no model to ask: the viewer is told where to set one up.
    if (byModel && !settings.model) throw new TranslationError('unset', m.player_translation_err_model_unset())
    // Said to be working from the first moment: reading the track and looking for a saved
    // translation can take a beat, and a press that does nothing looks like a broken button.
    subtitleTranslation.set({ status: 'working', done: 0, total: 0, message: '', loadId })
    const read = await readTrack(track, tracks)
    // Left for another episode while the track was being read: its lines are not worth sending.
    if (controller.signal.aborted) throw abortedError()
    const total = read.document.units.filter((unit) => unit.translatable).length
    if (!total) throw new Error(m.player_translation_err_empty())
    subtitleTranslation.update((state) => ({ ...state, total }))
    const key = await translationCacheKey(read.source, read.document, settings)
    let text = await cache.get(key)
    let untranslated = 0
    if (text == null) {
      const outcome = await translateDocument(read.document, settings, {
        signal: controller.signal,
        onProgress: (done, count) => subtitleTranslation.update((state) => ({ ...state, done, total: count })),
      })
      text = read.document.render(outcome.translations)
      untranslated = outcome.untranslated
      // A complete translation is worth keeping; one with lines left over gets another chance.
      if (!untranslated) await cache.set(key, text)
    }
    if (controller.signal.aborted) throw abortedError()
    const delay = track.selected ? await playerGetProperty('sub-delay').catch(() => '') : ''
    await addTrack(text, read.document.format, settings.target, delay)
    const left = untranslated ? m.player_translation_partial({ untranslated, total }) : ''
    settle('done', left)
    playerNotice.set(left ? m.player_translation_added_partial() : m.player_translation_added())
    return true
  } catch (error) {
    const cancelled = controller.signal.aborted
    settle(cancelled ? 'idle' : 'error', cancelled ? m.player_translation_cancelled()
      : error instanceof Error ? error.message : m.player_translation_failed())
    return false
  }
}
