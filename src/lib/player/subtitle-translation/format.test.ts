import { describe, expect, it } from 'vitest'
import { cuesDocument, parseSubtitleDocument, subtitleFormat } from './format'

const srt = [
  '1',
  '00:00:01,000 --> 00:00:03,500',
  'Hello there.',
  '',
  '2',
  '00:00:04,000 --> 00:00:06,000',
  'I was wondering if',
  'you could help me.',
  '',
  '3',
  '00:00:07,000 --> 00:00:08,000',
  '♪',
  '',
].join('\n')

const ass = [
  '[Script Info]',
  'Title: test',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, MarginL, MarginR, MarginV, Encoding',
  'Style: Default,Arial,20,&H00FFFFFF,10,10,10,1',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Hello, there.',
  'Dialogue: 0,0:00:04.00,0:00:06.00,Sign,,0,0,0,,{\\an8\\pos(100,50)}{\\fad(200,200)}Welcome',
  'Dialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,{\\k20}Ka{\\k20}ra{\\k20}o{\\k20}ke',
  'Dialogue: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 0 10 10{\\p0}Drawn',
  'Comment: 0,0:00:11.00,0:00:12.00,Default,,0,0,0,,Not a line',
  '',
].join('\n')

/** Every line of an ASS file up to the comma before a Dialogue line's text. */
const throughFields = (text: string) => text
  .split('\n')
  .map((line) => /^Dialogue: [^,]*,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,/.exec(line)?.[0] ?? line)

describe('subtitle documents', () => {
  it('tells the three formats apart, and nothing else is a subtitle file', () => {
    expect(subtitleFormat('WEBVTT\n\n00:00.000 --> 00:01.000\nHi\n')).toBe('vtt')
    expect(subtitleFormat(ass)).toBe('ass')
    expect(subtitleFormat(srt)).toBe('srt')
    expect(parseSubtitleDocument('PK\u0003\u0004 a zip file')).toBeNull()
    expect(parseSubtitleDocument('[Script Info]\nTitle: no events\n')).toBeNull()
  })

  it('gives a file back unchanged when nothing was translated', () => {
    for (const text of [srt, srt.replace(/\n/g, '\r\n'), srt.trimEnd(), `${srt}\n\n\n`]) {
      const document = parseSubtitleDocument(text)!
      expect(document.format).toBe('srt')
      expect(document.render(document.units.map(() => null))).toBe(text)
    }
    for (const text of [ass, ass.replace(/\n/g, '\r\n'), ass.trimEnd()]) {
      const document = parseSubtitleDocument(text)!
      expect(document.format).toBe('ass')
      expect(document.render(document.units.map(() => null))).toBe(text)
    }
  })

  it('reads SRT cues as one unit each and keeps everything around them', () => {
    const document = parseSubtitleDocument(srt)!
    expect(document.units.map((unit) => unit.input)).toEqual(['Hello there.', 'I was wondering if⟦1⟧you could help me.', '♪'])
    expect(document.units.map((unit) => unit.translatable)).toEqual([true, true, false])
    expect(document.render(['Bonjour.', "Je me demandais si⟦1⟧tu pouvais m'aider.", null])).toBe([
      '1',
      '00:00:01,000 --> 00:00:03,500',
      'Bonjour.',
      '',
      '2',
      '00:00:04,000 --> 00:00:06,000',
      'Je me demandais si',
      "tu pouvais m'aider.",
      '',
      '3',
      '00:00:07,000 --> 00:00:08,000',
      '♪',
      '',
    ].join('\n'))
    // A CRLF file keeps its line breaks inside a cue too.
    const crlf = srt.replace(/\n/g, '\r\n')
    expect(parseSubtitleDocument(crlf)!.render([null, "Je me demandais si⟦1⟧tu pouvais m'aider.", null])).toBe(
      crlf.replace('I was wondering if\r\nyou could help me.', "Je me demandais si\r\ntu pouvais m'aider."),
    )
  })

  it('separates cues in a file that leaves out the blank lines', () => {
    const document = parseSubtitleDocument('1\n00:00:01,000 --> 00:00:02,000\nFirst\n2\n00:00:03,000 --> 00:00:04,000\nSecond\n')!
    expect(document.units.map((unit) => unit.input)).toEqual(['First', 'Second'])
    expect(document.render(['Erster', 'Zweiter'])).toBe('1\n00:00:01,000 --> 00:00:02,000\nErster\n2\n00:00:03,000 --> 00:00:04,000\nZweiter\n')
  })

  it('keeps SRT tags, and a line break a translation drops goes to the end', () => {
    const document = parseSubtitleDocument('1\n00:00:01,000 --> 00:00:02,000\n<i>Hello</i> there.\n')!
    expect(document.units[0].input).toBe('⟦1⟧Hello⟦2⟧ there.')
    // The italic-on tag was lost: it comes back rather than leaving the cue unstyled.
    expect(document.render(['Bonjour⟦2⟧.'])).toContain('Bonjour</i>.<i>')
  })

  it('reads a marker the translation rewrote, and honours one only once', () => {
    const document = parseSubtitleDocument('1\n00:00:01,000 --> 00:00:02,000\n<i>Hello</i> there.\n')!
    expect(document.render(['⟦1⟧Bonjour⟦2⟧.'])).toContain('<i>Bonjour</i>.')
    // Other brackets, and spaces inside the marker.
    expect(document.render(['[1]Bonjour[2].'])).toContain('<i>Bonjour</i>.')
    expect(document.render(['⟦ 1 ⟧Bonjour⟦ 2 ⟧.'])).toContain('<i>Bonjour</i>.')
    expect(document.render(['⟦1⟧⟦1⟧Bonjour⟦2⟧.'])).toContain('<i>Bonjour</i>.')
  })

  it('leaves a bracketed number alone when every marker came back', () => {
    const document = parseSubtitleDocument('1\n00:00:01,000 --> 00:00:02,000\n<i>Part [1]</i>\n')!
    expect(document.render(['⟦1⟧Teil [1]⟦2⟧'])).toContain('<i>Teil [1]</i>')
  })

  it('collapses a line break a translator adds inside one cue', () => {
    const document = parseSubtitleDocument('1\n00:00:01,000 --> 00:00:02,000\nHello there.\n')!
    expect(document.render(['Bonjour,\nthere.'])).toContain('Bonjour, there.')
  })

  it('finds nothing to translate in cues without letters', () => {
    const document = parseSubtitleDocument(['1', '00:00:01,000 --> 00:00:02,000', '...', '2', '00:00:03,000 --> 00:00:04,000', '12', '3', '00:00:05,000 --> 00:00:06,000', 'OK!'].join('\n'))!
    expect(document.units.map((unit) => unit.translatable)).toEqual([false, false, true])
  })

  it('keeps a WebVTT header, notes, cue identifiers and settings', () => {
    const text = [
      'WEBVTT',
      '',
      'NOTE made by hand',
      '',
      'intro',
      '00:01.000 --> 00:02.000 line:0 position:50% align:middle',
      'Hello',
      '',
      'voicemail',
      '00:03.000 --> 00:04.000',
      '<v Bob>Hello</v>',
      '',
    ].join('\n')
    const document = parseSubtitleDocument(text)!
    expect(document.format).toBe('vtt')
    expect(document.units.map((unit) => unit.input)).toEqual(['Hello', '⟦1⟧Hello⟦2⟧'])
    expect(document.render(['Bonjour', '⟦1⟧Bonjour⟦2⟧'])).toBe(
      text.replace('Hello', 'Bonjour').replace('<v Bob>Hello</v>', '<v Bob>Bonjour</v>'),
    )
  })

  it('translates only the text of an ASS Dialogue line', () => {
    const document = parseSubtitleDocument(ass)!
    expect(document.units.map((unit) => unit.input)).toEqual([
      'Hello, there.',
      '⟦1⟧⟦2⟧Welcome',
      '⟦1⟧Ka⟦2⟧ra⟦3⟧o⟦4⟧ke',
      '⟦1⟧Drawn',
    ])
    const rendered = document.render(['Bonjour, là-bas.', null, '⟦1⟧Ka⟦2⟧ra⟦3⟧o⟦4⟧ké', 'Dessiné⟦1⟧'])
    const lines = rendered.split('\n')
    expect(lines[9]).toBe('Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Bonjour, là-bas.')
    expect(lines[10]).toBe('Dialogue: 0,0:00:04.00,0:00:06.00,Sign,,0,0,0,,{\\an8\\pos(100,50)}{\\fad(200,200)}Welcome')
    expect(lines[11]).toBe('Dialogue: 0,0:00:07.00,0:00:08.00,Default,,0,0,0,,{\\k20}Ka{\\k20}ra{\\k20}o{\\k20}ké')
    // The drawing follows the words instead of leading them, and stays a drawing.
    expect(lines[12]).toBe('Dialogue: 0,0:00:09.00,0:00:10.00,Default,,0,0,0,,Dessiné{\\p1}m 0 0 l 10 0 10 10{\\p0}')
    expect(lines[13]).toBe('Comment: 0,0:00:11.00,0:00:12.00,Default,,0,0,0,,Not a line')
    // Fields, styles and everything around the text are as they were.
    expect(throughFields(rendered)).toEqual(throughFields(ass))
  })

  it('finds the text field wherever a Format line puts it', () => {
    const ssa = '[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:01.00,0:00:02.00,Default,,0,0,0,,One, two\n'
    expect(parseSubtitleDocument(ssa)!.render(['Eins, zwei'])).toBe(ssa.replace('One, two', 'Eins, zwei'))
    const bare = '[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:02.00,Top\\NBottom, a\\hb\n'
    const document = parseSubtitleDocument(bare)!
    expect(document.units[0].input).toBe('Top⟦1⟧Bottom, a\u00a0b')
    expect(document.render(['Haut⟦1⟧Bas, a\u00a0b'])).toBe(bare.replace('Top\\NBottom, a\\hb', 'Haut\\NBas, a\u00a0b'))
    // A break the translation dropped comes back at the end of the line.
    expect(document.render(['HautBas, a b'])).toContain('HautBas, a b\\N')
  })

  it('leaves a Dialogue line alone that its Format line cannot place', () => {
    const text = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: broken\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Fine\n'
    const document = parseSubtitleDocument(text)!
    expect(document.units).toHaveLength(1)
    expect(document.render(['Bien reçu'])).toBe(text.replace('Fine', 'Bien reçu'))
  })
})

describe('cues from inside a video file', () => {
  it('writes ASS cues as SRT with their tags and breaks', () => {
    const document = cuesDocument([
      { start: 1, end: 2.5, text: '{\\i1}Hello{\\i0}' },
      { start: 61, end: 62.25, text: 'Top\\NBottom' },
    ], 'ass')
    expect(document.units.map((unit) => unit.input)).toEqual(['⟦1⟧Hello⟦2⟧', 'Top⟦1⟧Bottom'])
    expect(document.render(['⟦1⟧Bonjour⟦2⟧', 'Haut⟦1⟧Bas'])).toBe(
      '1\n00:00:01,000 --> 00:00:02,500\n{\\i1}Bonjour{\\i0}\n\n'
      + '2\n00:01:01,000 --> 00:01:02,250\nHaut\\NBas\n\n',
    )
  })

  it('keeps an SRT track\'s own tags and line breaks', () => {
    const document = cuesDocument([{ start: 3, end: 4, text: 'Line one\n<i>Line two</i>' }], 'keep')
    expect(document.units[0].input).toBe('Line one⟦1⟧⟦2⟧Line two⟦3⟧')
    expect(document.render(['Ligne un⟦1⟧⟦2⟧Ligne deux⟦3⟧'])).toContain('Ligne un\n<i>Ligne deux</i>')
  })

  it('drops a WebVTT track\'s tags, which mean nothing in SRT', () => {
    const document = cuesDocument([{ start: 61, end: 62.25, text: '<c.name>Hello</c> <00:00:00.500>there' }], 'drop')
    expect(document.units[0].input).toBe('Hello there')
    expect(document.render(['Bonjour'])).toBe('1\n00:01:01,000 --> 00:01:02,250\nBonjour\n\n')
  })
})
