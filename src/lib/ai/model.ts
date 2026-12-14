import { get } from 'svelte/store'
import { aiApiKey, aiBaseUrl, aiModel, aiProtocol, aiProvider, aiProviderName } from '$lib/settings/ui'
import { mergeModels, type CatalogueModel, type CatalogueProvider } from './catalogue'
import { AiError } from './errors'
import { listModels, type ModelEndpoint, type ModelService } from './protocols'

// The one model the viewer has set up, under Settings > Playback > AI model. Features ask it, and a
// plugin with the `ai` permission asks it through the host. Neither ever sees the key.

/** The id of a server whose address the viewer typed, as against one from the model list. */
export const CUSTOM_PROVIDER = 'custom'

/** The model features ask. Null until the viewer has picked a provider. A model left unnamed is the
 *  service's to choose: a server with one model loaded takes none. */
export function currentModel(): ModelService | null {
  const provider = get(aiProvider).trim()
  const baseUrl = get(aiBaseUrl).trim()
  if (!provider || !baseUrl) return null
  return { protocol: get(aiProtocol) || 'openai', baseUrl, apiKey: get(aiApiKey).trim(), model: get(aiModel).trim() }
}

/** Who answers, as a feature or a plugin may say it: never the key, never the address. */
export function modelSummary(): { provider: string; model: string } | null {
  if (!currentModel()) return null
  return { provider: get(aiProviderName).trim() || get(aiProvider).trim(), model: get(aiModel).trim() }
}

// Changing provider clears the model, which belonged to another, and the key. The key is the one
// given for the provider last picked: kept, it would be sent to whichever server is picked next.
function forgetWhatWasAsked() {
  aiModel.set('')
  aiApiKey.set('')
}

/** Picks a provider from the list, and clears the model and the key: they belonged to another. */
export function pickProvider(provider: CatalogueProvider) {
  aiProvider.set(provider.id)
  aiProviderName.set(provider.name)
  aiProtocol.set(provider.protocol)
  aiBaseUrl.set(provider.baseUrl)
  forgetWhatWasAsked()
}

/** Picks a server whose address was typed. It speaks OpenAI's format, as local servers do. */
export function pickCustomServer(address: string, name: string) {
  aiProvider.set(CUSTOM_PROVIDER)
  aiProviderName.set(name)
  aiProtocol.set('openai')
  aiBaseUrl.set(address.trim())
  forgetWhatWasAsked()
}

/** Unsets the model, key and all. Features that need one say so until another is picked. */
export function clearModel() {
  aiProvider.set('')
  aiProviderName.set('')
  aiBaseUrl.set('')
  forgetWhatWasAsked()
}

export interface ModelChoices {
  models: Array<CatalogueModel & { listed: boolean }>
  /** Whether the service itself answered with its list. */
  listed: boolean
  /** Why it did not, when it was asked. */
  failure?: AiError
}

const unlisted = (models: readonly CatalogueModel[]): ModelChoices['models'] => models.map((model) => ({ ...model, listed: false }))

/** The models to offer for a provider: those its service lists for this key, then the rest the
 *  catalogues know. `provider` is null for one the list does not know, which then offers what its
 *  service lists alone. A service that needs a key and has none is not asked. */
export async function modelChoices(provider: CatalogueProvider | null, endpoint: ModelEndpoint, signal?: AbortSignal): Promise<ModelChoices> {
  const known = provider?.models ?? []
  if (provider?.needsKey && !endpoint.apiKey) return { models: unlisted(known), listed: false }
  try {
    return { models: mergeModels(await listModels(endpoint, signal), known), listed: true }
  } catch (error) {
    if (signal?.aborted) throw error
    return { models: unlisted(known), listed: false, failure: error instanceof AiError ? error : undefined }
  }
}

/** A host's own name for the picker: an address is a name on a server that has none. */
export function addressName(address: string): string {
  try { return new URL(address.trim()).host } catch { return address.trim() }
}
