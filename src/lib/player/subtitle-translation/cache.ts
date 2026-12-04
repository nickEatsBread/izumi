import { createStore, del, get, keys, set } from 'idb-keyval'
import type { SubtitleDocument } from './format'
import type { TranslationConfig } from './providers'

// A translated track is kept and offered again instead of asking the service a second time. The
// key names the content of the original and everything that changes the answer, so another
// language, model or release is translated afresh. Only a complete translation is kept: one with
// lines left over gets another chance.

export interface TranslationCache {
  get(key: string): Promise<string | undefined>
  set(key: string, text: string): Promise<void>
}

export async function translationCacheKey(source: string, document: SubtitleDocument, config: TranslationConfig): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  // The model is named by which service it is asked of and which model, never by the key that
  // asked: a viewer who changes a key is answered by the same model.
  const service = config.provider === 'model'
    ? ['model', config.model?.protocol ?? '', config.model?.baseUrl ?? '', config.model?.model.trim().toLowerCase() ?? '']
    : [config.provider]
  return ['izumi-subtitle-translation-v1', document.format, ...service, config.target.code, hash].join('|')
}

const DATABASE = 'izumi-subtitle-translations'
/** Tracks at a time. A subtitle file is tens of kilobytes, so this stays well under a few tens of MB. */
const MAX_ENTRIES = 150

let store: ReturnType<typeof createStore> | undefined
const entries = () => (store ??= createStore(DATABASE, 'tracks'))

/** This device's IndexedDB. Storage that cannot be read or written is not worth stopping a
 *  translation for: the track is shown either way and simply translated again next time. */
export const deviceTranslationCache: TranslationCache = {
  async get(key) {
    try { return (await get<{ text: string; at: number }>(key, entries()))?.text } catch { return undefined }
  },
  async set(key, text) {
    try {
      await set(key, { text, at: Date.now() }, entries())
      void prune()
    } catch { /* full or unavailable: nothing to keep */ }
  },
}

/** Drops the oldest tracks once there are more than the limit. */
async function prune() {
  try {
    const all = (await keys(entries())) as string[]
    if (all.length <= MAX_ENTRIES) return
    const dated = await Promise.all(all.map(async (key) => ({ key, at: (await get<{ at: number }>(key, entries()))?.at ?? 0 })))
    await Promise.all(dated.sort((left, right) => left.at - right.at).slice(0, dated.length - MAX_ENTRIES).map((entry) => del(entry.key, entries())))
  } catch { /* the next translation prunes again */ }
}
