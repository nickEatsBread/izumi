// Subtitle files as translatable units. A unit is one cue: the text of an ASS Dialogue line, or
// the body of an SRT or WebVTT cue. The translator never sees a tag: every override block, HTML
// tag, line break and vector drawing becomes a numbered marker (⟦1⟧, ⟦2⟧…), and goes back where
// the translation places it. Everything else in the file is kept byte for byte, so a translated
// ASS track keeps its styles, and SRT and WebVTT keep their numbering, headers and notes.

export type SubtitleFormat = 'ass' | 'srt' | 'vtt'

export interface SubtitleCue {
  start: number
  end: number
  text: string
}

export interface SubtitleUnit {
  /** The cue as a translator reads it: its words with tags as ⟦1⟧, ⟦2⟧… */
  input: string
  /** False when the cue has no letters (a number, "…", a lone ♪): there is nothing to translate. */
  translatable: boolean
  /** The cue again with a translation's markers resolved. `null` gives the original back. */
  apply: (translation: string | null) => string
}

export interface SubtitleDocument {
  format: SubtitleFormat
  /** One per cue, in file order. */
  units: SubtitleUnit[]
  /** The file again with each cue replaced: a translation, or the original where that is null. */
  render: (translations: Array<string | null>) => string
}

type Piece = { kind: 'text'; value: string } | { kind: 'keep'; value: string }

const MARKER = /⟦(\d{1,3})⟧/g
const HAS_LETTER = /\p{L}/u
const ASS_TOKEN = /\{[^}]*\}|\\[Nnh]/g
const MARKUP_TOKEN = /<[^>]+>|\{[^}]*\}|\n/g
// `\p1` starts a vector drawing and `\p0` ends it. `\pbo` is another tag that merely starts with \pb.
const DRAWING_SCALE = /\\p(?![a-z])[+-]?(\d*)/i

/** `text.split('\n')` takes each line's `\n` with it, so every line but the last had one. A line
 *  that ends in `\r` keeps it: that is how a CRLF file stays a CRLF file. */
const closed = (raw: string, index: number, count: number) => raw + (index < count - 1 ? '\n' : '')
/** What followed a line in the file it was split from. */
const endingOf = (raw: string, index: number, count: number) =>
  index >= count - 1 ? '' : raw.endsWith('\r') ? '\r\n' : '\n'

/** `newline` is how a line break inside one cue is written in the file it came from. */
function unit(pieces: Piece[], newline = '\n'): SubtitleUnit {
  const keeps: string[] = []
  let input = ''
  for (const piece of pieces) {
    if (piece.kind === 'text') {
      input += piece.value
      continue
    }
    keeps.push(piece.value)
    input += `⟦${keeps.length}⟧`
  }
  const original = pieces.map((piece) => (piece.value === '\n' ? newline : piece.value)).join('')
  const tag = (number: number) => (keeps[number - 1] === '\n' ? newline : keeps[number - 1])
  return {
    input,
    translatable: HAS_LETTER.test(pieces.filter((piece) => piece.kind === 'text').map((piece) => piece.value).join('')),
    apply(translation) {
      if (translation == null) return original
      const returned = new Set<number>()
      let out = translation
        .replace(/\r?\n/g, ' ')
        .replace(/⟦\s*(\d+)\s*⟧/g, '⟦$1⟧')
        .replace(MARKER, (_match, digits: string) => {
          const number = Number(digits)
          if (!keeps[number - 1] || returned.has(number)) return ''
          returned.add(number)
          return tag(number)
        })
      // A marker the translation rewrote with other brackets still names its tag.
      for (let number = 1; number <= keeps.length; number++) {
        if (returned.has(number)) continue
        const rewritten = new RegExp(`[[{(]\\s*${number}\\s*[\\]})]`)
        if (!rewritten.test(out)) continue
        out = out.replace(rewritten, () => tag(number))
        returned.add(number)
      }
      // One it dropped outright would take its tag with it, so that goes back at the end.
      for (let number = 1; number <= keeps.length; number++) if (!returned.has(number)) out += tag(number)
      return out
    },
  }
}

function scaleOf(block: string): number | null {
  const match = DRAWING_SCALE.exec(block)
  if (!match) return null
  return match[1] === '' ? 1 : Number(match[1])
}

/** ASS text: override blocks, `\N`/`\n` breaks and whole drawings are kept; `\h` is a space. */
function assPieces(text: string): Piece[] {
  const pieces: Piece[] = []
  let words = ''
  let drawing = ''
  let index = 0
  const flush = () => {
    if (!words) return
    pieces.push({ kind: 'text', value: words })
    words = ''
  }
  for (const match of text.matchAll(ASS_TOKEN)) {
    const at = match.index ?? 0
    const literal = text.slice(index, at)
    index = at + match[0].length
    if (drawing) {
      drawing += literal + match[0]
      if (match[0].startsWith('{') && scaleOf(match[0]) === 0) {
        pieces.push({ kind: 'keep', value: drawing })
        drawing = ''
      }
      continue
    }
    words += literal
    const token = match[0]
    if (token === '\\h') {
      words += '\u00a0'
      continue
    }
    const scale = token.startsWith('{') ? scaleOf(token) : null
    if (scale != null && scale > 0) {
      flush()
      drawing = token
      continue
    }
    flush()
    pieces.push({ kind: 'keep', value: token })
  }
  const tail = text.slice(index)
  if (drawing) drawing += tail
  else words += tail
  flush()
  if (drawing) pieces.push({ kind: 'keep', value: drawing })
  return pieces
}

/** SRT and WebVTT text: line breaks are kept, and so are tags unless the caller drops them (a
 *  WebVTT cue's timing and voice tags mean nothing once it is written as SRT). */
function markupPieces(text: string, keepTags: boolean): Piece[] {
  const pieces: Piece[] = []
  let words = ''
  let index = 0
  const flush = () => {
    if (!words) return
    pieces.push({ kind: 'text', value: words })
    words = ''
  }
  for (const match of text.matchAll(MARKUP_TOKEN)) {
    const at = match.index ?? 0
    words += text.slice(index, at)
    index = at + match[0].length
    if (match[0] !== '\n' && !keepTags) continue
    flush()
    pieces.push({ kind: 'keep', value: match[0] })
  }
  words += text.slice(index)
  flush()
  return pieces
}

const TIMING = /^\s*(?:(\d{1,3}:)?\d{1,3}:\d{2}[.,]\d{3})\s*-->\s*(?:(\d{1,3}:)?\d{1,3}:\d{2}[.,]\d{3})/
const isBlank = (line: string) => /^\s*$/.test(line)

type Chunk = string | { unit: number; eol: string }

function render(chunks: Chunk[], units: SubtitleUnit[], translations: Array<string | null>) {
  let out = ''
  for (const chunk of chunks) {
    if (typeof chunk === 'string') {
      out += chunk
      continue
    }
    const translation = translations[chunk.unit]
    out += units[chunk.unit].apply(translation == null ? null : translation) + chunk.eol
  }
  return out
}

/** SRT and WebVTT: a cue is the lines between a timing line and the next blank line. Whatever sits
 *  before the timing line (a number, a cue identifier) stays with it. */
function parseCued(text: string, format: 'srt' | 'vtt', keepTags: boolean): SubtitleDocument | null {
  const lines = text.split('\n')
  const chunks: Chunk[] = []
  const units: SubtitleUnit[] = []
  let verbatim = ''
  for (let index = 0; index < lines.length;) {
    if (!TIMING.test(lines[index])) {
      verbatim += closed(lines[index], index, lines.length)
      index++
      continue
    }
    let end = index + 1
    while (end < lines.length && !isBlank(lines[end]) && !TIMING.test(lines[end])) end++
    // A file that leaves out the blank lines runs the next cue's number straight into this cue.
    if (end < lines.length && TIMING.test(lines[end]) && end > index + 2 && /^\s*\d+\s*$/.test(lines[end - 1])) end--
    verbatim += closed(lines[index], index, lines.length)
    chunks.push(verbatim)
    verbatim = ''
    if (end > index + 1) {
      const body = lines.slice(index + 1, end).map((line) => line.replace(/\r$/, '')).join('\n')
      const lineBreak = lines.slice(index + 1, end - 1).some((line) => line.endsWith('\r')) ? '\r\n' : '\n'
      units.push(unit(markupPieces(body, keepTags), lineBreak))
      chunks.push({ unit: units.length - 1, eol: endingOf(lines[end - 1], end - 1, lines.length) })
    }
    index = end
  }
  chunks.push(verbatim)
  return units.length ? { format, units, render: (translations) => render(chunks, units, translations) } : null
}

/** ASS and SSA: only the Text field of a Dialogue line is translated. `Format:` says which comma
 *  it starts after, and it takes every comma that follows. */
function parseAss(text: string): SubtitleDocument | null {
  const lines = text.split('\n')
  const chunks: Chunk[] = []
  const units: SubtitleUnit[] = []
  let fields: string[] = []
  let verbatim = ''
  for (let index = 0; index < lines.length; index++) {
    const bare = lines[index].replace(/\r$/, '')
    const format = /^Format\s*:/i.exec(bare)
    if (format) fields = bare.slice(format[0].length).split(',').map((field) => field.trim().toLowerCase())
    const dialogue = /^Dialogue\s*:/.exec(bare)
    let cut = -1
    if (dialogue) {
      cut = dialogue[0].length
      for (let field = 0; cut >= 0 && field < fields.indexOf('text'); field++) {
        const comma = bare.indexOf(',', cut)
        cut = comma < 0 ? -1 : comma + 1
      }
    }
    if (cut <= 0) {
      verbatim += closed(lines[index], index, lines.length)
      continue
    }
    verbatim += lines[index].slice(0, cut)
    chunks.push(verbatim)
    verbatim = ''
    units.push(unit(assPieces(bare.slice(cut))))
    chunks.push({ unit: units.length - 1, eol: endingOf(lines[index], index, lines.length) })
  }
  chunks.push(verbatim)
  return units.length ? { format: 'ass', units, render: (translations) => render(chunks, units, translations) } : null
}

export function subtitleFormat(text: string): SubtitleFormat {
  if (/^\uFEFF?WEBVTT/.test(text)) return 'vtt'
  return /^\[Events\]/im.test(text) && /^Dialogue\s*:/im.test(text) ? 'ass' : 'srt'
}

/** A subtitle file. Null when it holds no cue izumi can find: a picture track, an archive, a file
 *  in a format nothing here reads. */
export function parseSubtitleDocument(text: string): SubtitleDocument | null {
  const format = subtitleFormat(text)
  return format === 'ass' ? parseAss(text) : parseCued(text, format, true)
}

function timestamp(seconds: number) {
  const millis = Math.max(0, Math.round(seconds * 1000))
  const hours = Math.floor(millis / 3_600_000)
  const minutes = Math.floor((millis % 3_600_000) / 60_000)
  const secs = Math.floor((millis % 60_000) / 1000)
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(millis % 1000).padStart(3, '0')}`
}

/** The lines of a track inside the video file, written out as SRT. Their own tags survive, as SRT
 *  tags do under libass; the named styles an ASS track leans on do not. */
export function cuesDocument(cues: readonly SubtitleCue[], tags: 'ass' | 'keep' | 'drop'): SubtitleDocument {
  const units = cues.map((cue) => unit(tags === 'ass' ? assPieces(cue.text) : markupPieces(cue.text, tags === 'keep')))
  return {
    format: 'srt',
    units,
    render: (translations) => units.map((entry, index) => {
      const translation = translations[index]
      const text = entry.apply(translation == null ? null : translation)
      return `${index + 1}\n${timestamp(cues[index].start)} --> ${timestamp(cues[index].end)}\n${text}\n\n`
    }).join(''),
  }
}
