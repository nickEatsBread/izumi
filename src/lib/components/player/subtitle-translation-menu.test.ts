import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
const controls = read('./Controls.svelte')
const pane = controls.slice(controls.indexOf("{:else if detailCat === 'translate'}"), controls.indexOf("{:else if detailCat === 'style'}"))
const row = controls.slice(controls.indexOf('<!-- Translate one of the file'), controls.indexOf('onclick={addSubtitleFile}'))

describe('translating a subtitle track from the player', () => {
  it('is offered only once a service is set up in Settings', () => {
    expect(row).toContain('{#if $subtitleTranslationProvider}')
    expect(row).toContain('data-part="player.menu.item" data-focusable')
    expect(row).toContain('onclick={openTranslate}')
    expect(row).toContain('{m.player_translation_title()}')
    // Its pane's heading is the row's own.
    expect(controls).toContain("detailCat === 'translate' ? m.player_translation_title()")
  })

  it('asks which track and which language, with a stop for a remote at each', () => {
    expect(pane).toContain('{#each translateSources as t (t.id)}')
    expect(pane).toContain('{#each TRANSLATION_LANGUAGES as language (language.code)}')
    expect(controls).toMatch(/<select data-focusable bind:value=\{translateSourceId\}[^>]*aria-label=\{m\.player_translation_source_label\(\)\}/)
    expect(controls).toMatch(/<select data-focusable bind:value=\{\$subtitleTranslationTarget\}[^>]*aria-label=\{m\.player_translation_target_label\(\)\}/)
    expect(pane).toContain('disabled={!translateSources.length || translateNoModel}')
    expect(pane).toContain('onclick={startTranslation}')
  })

  it('offers the track that is showing now first', () => {
    expect(controls).toContain('subs.find((t) => t.selected && isTranslatable(t)) ?? translateSources[0]')
  })

  it('names the languages in the language the interface is in', () => {
    // The catalogue's names are English, and are what a model is told; the menu shows the browser's.
    expect(pane).toContain('<option value={language.code}>{languageName(language)}</option>')
    expect(pane).toContain('m.player_translation_translating({ language: languageName(translateTarget) })')
  })

  it('says when the track is already in the language offered, without standing in the way', () => {
    expect(controls).toContain('sameLanguage(translateSource.lang, translateTarget.code)')
    expect(pane).toContain('{#if translateSameLanguage}')
    expect(pane).toContain('m.player_translation_same_language({ language: languageName(translateTarget) })')
  })

  it('says when the service is the AI model and none is set up, and offers nothing to press', () => {
    expect(controls).toContain('const translateNoModel = $derived(usesModel($subtitleTranslationProvider) && !($aiProvider && $aiBaseUrl.trim()))')
    expect(pane).toContain('{#if translateNoModel}')
    expect(pane).toContain('{m.player_translation_err_model_unset()}')
    expect(pane).toContain('disabled={!translateSources.length || translateNoModel}')
    // The key for that model is not the menu's to read.
    expect(controls).not.toContain('$aiApiKey')
  })

  it('shows how far a translation has got and lets it be stopped', () => {
    expect(pane).toContain("{#if translation.status === 'working'}")
    expect(pane).toContain('m.player_translation_progress({ done: translation.done, total: translation.total })')
    // Until the track is read there is no count yet, and the pane says that instead.
    expect(pane).toContain('m.player_translation_reading()')
    expect(pane).toContain('aria-label={m.player_translation_progress_label()}')
    expect(pane).toContain('aria-valuenow={translation.done}')
    expect(pane).toContain('onclick={cancelSubtitleTranslation}>{m.player_translation_cancel()}</button>')
  })

  it('keeps the job out of the component, which unmounts whenever the bar hides', () => {
    expect(controls).toContain('await translateSubtitleTrack(track, tracks,')
    for (const detail of ['requestTranslation', 'write_text_file', 'embedded_subtitle_cues', 'translationCacheKey']) {
      expect(controls, detail).not.toContain(detail)
    }
  })

  it('does not show the last episode\'s result on the next one', () => {
    expect(controls).toContain('$subtitleTranslation.loadId === $playerLoadId')
    expect(pane).toContain('{#if translation.message}')
  })
})
