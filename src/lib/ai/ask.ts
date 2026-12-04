import { currentModel } from './model'
import { AiError } from './errors'
import { complete, type Question } from './protocols'

// Asking the model the viewer set up, for a feature and for a plugin.

/** Asks the model. Throws AiError, `unset` when the viewer has not set one up. */
export function askModel(question: Question): Promise<string> {
  const service = currentModel()
  if (!service) return Promise.reject(new AiError('unset', 'No AI model has been set up'))
  return complete(service, question)
}

/** How many questions a plugin may ask in a minute. The key is the viewer's, so a loop in a plugin
 *  must not go through the viewer's quota without end. A viewer's own questions come a few at a time. */
export const PLUGIN_ASKS_PER_MINUTE = 30
const MINUTE = 60_000
const asked = new Map<string, number[]>()

/** Asks the model for a plugin, within its allowance. Throws AiError; `rate` when it is spent. */
export function askForPlugin(plugin: string, question: Question): Promise<string> {
  const now = Date.now()
  const recent = (asked.get(plugin) ?? []).filter((at) => now - at < MINUTE)
  if (recent.length >= PLUGIN_ASKS_PER_MINUTE) {
    return Promise.reject(new AiError('rate', `This plugin has asked ${PLUGIN_ASKS_PER_MINUTE} questions this minute`))
  }
  asked.set(plugin, [...recent, now])
  return askModel(question)
}
