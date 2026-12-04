<script lang="ts">
  import { onDestroy, onMount, type ComponentProps } from 'svelte'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import { loadCatalogue, type Catalogue } from '$lib/ai/catalogue'
  import { AiError } from '$lib/ai/errors'
  import {
    addressName, clearModel, currentModel, CUSTOM_PROVIDER, modelChoices, pickCustomServer, pickProvider, type ModelChoices,
  } from '$lib/ai/model'
  import { askModel } from '$lib/ai/ask'
  import type { ModelEndpoint } from '$lib/ai/protocols'
  import { aiApiKey, aiBaseUrl, aiModel, aiProtocol, aiProvider, aiProviderName } from '$lib/settings/ui'
  import { aiFailureText } from '$lib/settings/ai-wording'
  import { m } from '$lib/paraglide/messages.js'
  import CredentialField from './CredentialField.svelte'
  import SettingsChoiceRow from './SettingsChoiceRow.svelte'
  import SettingsRow from './SettingsRow.svelte'
  import type SelectMenu from './SelectMenu.svelte'

  // Settings › Playback › AI model. One model is set up here for every feature that needs one and
  // for every plugin allowed to ask. The providers and their models come from models.dev, an open
  // registry, and each service is asked for the models this key can use.

  type Option = ComponentProps<typeof SelectMenu>['options'][number]
  /** The choice that shows a field for a model the service did not list. A model id is never this. */
  const TYPE_A_NAME = '\u0000type'
  const DAY_MS = 24 * 60 * 60 * 1000

  let catalogue = $state<Catalogue | null>(null)
  let reading = $state(false)
  let choices = $state<ModelChoices | null>(null)
  let asking = $state(false)
  let typingName = $state(false)
  let check = $state<{ status: 'idle' | 'working' | 'done'; text: string }>({ status: 'idle', text: '' })
  /** Which check is the current one: a service changed while a question was out makes its answer moot. */
  let checkRun = 0

  const custom = $derived($aiProvider === CUSTOM_PROVIDER)
  /** The provider as the list knows it; null for a server whose address was typed, or one the list has lost. */
  const listed = $derived(catalogue?.providers.find((provider) => provider.id === $aiProvider) ?? null)
  const endpoint = $derived<ModelEndpoint | null>($aiProvider && $aiBaseUrl.trim()
    ? { protocol: $aiProtocol, baseUrl: $aiBaseUrl.trim(), apiKey: $aiApiKey.trim() }
    : null)
  const providerName = $derived($aiProviderName.trim() || listed?.name || $aiProvider)

  const providerOptions = $derived.by(() => {
    const options: Option[] = (catalogue?.providers ?? []).map((provider) => ({
      value: provider.id, label: provider.name, description: new URL(provider.baseUrl).host,
    }))
    // The provider in use stays among them, whatever the list knows of it.
    if ($aiProvider && !custom && !options.some((option) => option.value === $aiProvider)) {
      options.unshift({ value: $aiProvider, label: providerName, description: $aiBaseUrl.trim() })
    }
    return [
      { value: '', label: m.settings_ai_provider_none(), description: m.settings_ai_off() },
      ...options,
      { value: CUSTOM_PROVIDER, label: m.settings_ai_custom(), description: m.settings_ai_custom_hint() },
    ]
  })

  function chooseProvider(value: string) {
    // Picking the provider already picked changes nothing: not the model, and not its key.
    if (value === $aiProvider) return
    typingName = false
    check = { status: 'idle', text: '' }
    if (!value) clearModel()
    // A server of the viewer's own starts with no address.
    else if (value === CUSTOM_PROVIDER) pickCustomServer('', '')
    else {
      const provider = catalogue?.providers.find((candidate) => candidate.id === value)
      if (provider) pickProvider(provider)
    }
  }

  /** A server with no name of its own is called by its address. */
  function nameServer() {
    if (custom) aiProviderName.set(addressName($aiBaseUrl))
  }

  // The service is asked for its models whenever the provider, its address or its key changes, and
  // again when the list is read afresh. Nothing is asked until a provider is picked.
  const SETTLE_MS = 400
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: AbortController | undefined
  $effect(() => {
    const service = endpoint
    const known = listed
    const ready = catalogue
    clearTimeout(timer)
    pending?.abort()
    choices = null
    // What was found out about the last service says nothing about this one.
    checkRun++
    check = { status: 'idle', text: '' }
    if (!service || !ready) return
    pending = new AbortController()
    const signal = pending.signal
    timer = setTimeout(async () => {
      asking = true
      try {
        const next = await modelChoices(known, service, signal)
        if (!signal.aborted) choices = next
      } catch {
        // Stopped by a newer change: that one reports instead.
      } finally {
        if (!signal.aborted) asking = false
      }
    }, SETTLE_MS)
  })
  onDestroy(() => { clearTimeout(timer); pending?.abort() })

  const modelOptions = $derived.by(() => {
    const options: Option[] = []
    // A server with one model loaded takes none. The other two formats name one in their route.
    if ($aiProtocol === 'openai') options.push({ value: '', label: m.settings_ai_model_default(), description: m.settings_ai_model_default_hint() })
    for (const model of choices?.models ?? []) {
      options.push({ value: model.id, label: model.name || model.id, ...(model.name ? { description: model.id } : {}) })
    }
    // The model in use stays among them, though the service no longer lists it.
    if ($aiModel && !options.some((option) => option.value === $aiModel)) options.push({ value: $aiModel, label: $aiModel })
    options.push({ value: TYPE_A_NAME, label: m.settings_ai_model_type() })
    return options
  })

  const modelHint = $derived.by(() => {
    if (!endpoint) return m.settings_ai_off()
    if (asking || !choices) return m.settings_ai_model_loading()
    if (choices.listed) return choices.models.length ? m.settings_ai_model_listed() : m.settings_ai_model_none()
    if (!endpoint.apiKey && listed?.needsKey) return m.settings_ai_model_registry()
    return choices.models.length ? m.settings_ai_model_unlisted() : m.settings_ai_model_none()
  })

  function chooseModel(value: string) {
    if (value === TYPE_A_NAME) {
      typingName = true
      return
    }
    typingName = false
    aiModel.set(value)
  }

  const listHint = $derived.by(() => {
    if (reading) return m.settings_ai_list_refreshing()
    if (!catalogue) return m.settings_ai_list_never()
    if (catalogue.from === 'saved') return m.settings_ai_list_saved()
    if (catalogue.from === 'builtin') return m.settings_ai_list_builtin()
    const days = Math.floor((Date.now() - catalogue.at) / DAY_MS)
    return days ? m.settings_ai_list_days({ days }) : m.settings_ai_list_today()
  })

  const keyLink = $derived.by(() => {
    // Where the provider says its keys are made. That is the registry's own text, so only an address is followed.
    const doc = listed?.doc
    return doc && /^https?:\/\//i.test(doc) ? doc : ''
  })

  /** Reads the list. A copy less than a day old is already on the device and is used as it is,
    *  unless the viewer asked for a fresh one; the service's models are read again with it. */
  async function refresh(force = false) {
    reading = true
    try {
      catalogue = await loadCatalogue({ force })
      // The registry may have moved a provider or renamed it since it was picked.
      const provider = catalogue.providers.find((candidate) => candidate.id === $aiProvider)
      if (provider) {
        aiProviderName.set(provider.name)
        aiProtocol.set(provider.protocol)
        aiBaseUrl.set(provider.baseUrl)
      }
    } finally {
      reading = false
    }
  }

  /** Asks one short question, so a key, an address and a model are shown to work together. */
  async function checkModel() {
    const run = ++checkRun
    if (!currentModel()) {
      check = { status: 'done', text: m.settings_ai_err_unset() }
      return
    }
    check = { status: 'working', text: m.settings_ai_check_working() }
    try {
      const answer = (await askModel({ prompt: 'Reply with one word: ready.', maxTokens: 256 })).trim().slice(0, 120)
      // The service was changed while the question was out: its answer is not about what is set up now.
      if (run !== checkRun) return
      check = { status: 'done', text: answer ? m.settings_ai_check_ok({ answer }) : m.settings_ai_err_unreadable() }
    } catch (error) {
      if (run !== checkRun) return
      check = { status: 'done', text: error instanceof AiError ? aiFailureText(error) : m.settings_ai_err_unreadable() }
    }
  }

  onMount(() => { void refresh() })
</script>

<SettingsChoiceRow settingKey="ai-provider" title={m.settings_ai_title()} ariaLabel={m.settings_ai_provider_label()} description={endpoint ? m.settings_ai_on() : m.settings_ai_off()} learnMore={m.settings_ai_learn_more()} value={$aiProvider} onChange={chooseProvider} options={providerOptions} searchable searchPlaceholder={m.settings_ai_search_providers()} searchEmpty={m.settings_ai_search_none()} />

{#snippet keyHelp()}
  {#if keyLink}<a href={keyLink} target="_blank" rel="noopener noreferrer" data-focusable class="inline-flex min-h-9 items-center gap-2 font-semibold underline underline-offset-4">{m.settings_ai_get_key()} <ExternalLink size={12} /></a>{/if}
{/snippet}

{#if custom}
  <SettingsRow settingKey="ai-server" title={m.settings_ai_server()} description={m.settings_ai_server_hint()} controlLayout="stack">
    {#snippet control()}
      <input type="text" bind:value={$aiBaseUrl} oninput={nameServer} data-focusable aria-label={m.settings_ai_server_label()} placeholder="http://127.0.0.1:11434/v1" spellcheck="false" autocomplete="off" class="h-10 w-full rounded-md bg-input px-3 text-sm sm:w-72" />
    {/snippet}
  </SettingsRow>
{/if}

{#if $aiProvider}
  <!-- Keyed by the provider and whether its key is wanted, so that each opens its editor afresh:
       the list may say a key is wanted only after it has been read. -->
  {#key `${$aiProvider}:${listed?.needsKey === true}`}
    <SettingsRow settingKey="ai-api-key" title={m.settings_ai_api_key()} description={listed?.needsKey ? m.settings_ai_api_key_hint() : m.settings_ai_api_key_optional()} value={$aiApiKey.trim() ? m.settings_ai_key_saved() : m.settings_ai_key_not_set()}>
      <CredentialField bind:value={$aiApiKey} startOpen={listed?.needsKey === true} label={m.settings_ai_key_field()} description={m.settings_ai_key_description()} help={keyLink ? keyHelp : undefined} />
    </SettingsRow>
  {/key}

  <SettingsChoiceRow settingKey="ai-model" title={m.settings_ai_model()} ariaLabel={m.settings_ai_model_label()} description={modelHint} value={$aiModel} onChange={chooseModel} options={modelOptions} searchable searchPlaceholder={m.settings_ai_search_models()} searchEmpty={m.settings_ai_search_none()} />
  {#if typingName}
    <SettingsRow settingKey="ai-model-name" title={m.settings_ai_model_name()} description={m.settings_ai_model_name_hint()} controlLayout="stack">
      {#snippet control()}
        <input type="text" bind:value={$aiModel} data-focusable aria-label={m.settings_ai_model_name_label()} spellcheck="false" autocomplete="off" class="h-10 w-full rounded-md bg-input px-3 text-sm sm:w-72" />
      {/snippet}
    </SettingsRow>
  {/if}
{/if}

<SettingsRow settingKey="ai-model-list" title={m.settings_ai_list()} description={listHint}>
  {#snippet control()}
    <button type="button" data-focusable onclick={() => void refresh(true)} disabled={reading} class="min-h-9 rounded-md bg-secondary px-3 text-xs font-bold disabled:opacity-40">{m.settings_ai_list_refresh()}</button>
  {/snippet}
</SettingsRow>

{#if $aiProvider}
  <SettingsRow settingKey="ai-model-check" title={m.settings_ai_check()} description={check.text || m.settings_ai_check_idle()}>
    {#snippet control()}
      <button type="button" data-focusable onclick={() => void checkModel()} disabled={check.status === 'working'} class="min-h-9 rounded-md bg-secondary px-3 text-xs font-bold disabled:opacity-40">{m.settings_ai_check_ask()}</button>
    {/snippet}
  </SettingsRow>
{/if}
