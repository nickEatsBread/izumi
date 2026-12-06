<script lang="ts">
  import { get } from 'svelte/store'
  import { onDestroy, onMount, type ComponentProps } from 'svelte'
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import { CATALOGUE_MAX_AGE_MS, loadCatalogue, savedCatalogue, type Catalogue } from '$lib/ai/catalogue'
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

  // Nothing here asks anything of the network on its own. Playback is often opened for something
  // else, so on arrival only what the device already has is read. models.dev is read when the
  // provider list is opened and the copy on the device is over a day old, or when Update is pressed.
  // The service behind the provider is asked for its models only once this section has been used.
  let catalogue = $state<Catalogue | null>(null)
  /** Whether the last read of models.dev failed. What is shown is then the copy on the device. */
  let unreachable = $state(false)
  let reading = $state(false)
  let choices = $state<ModelChoices | null>(null)
  let asking = $state(false)
  /** Whether the viewer has used this section since the page arrived. */
  let inUse = $state(false)
  /** A server of the viewer's own is taken by its address once the viewer has finished typing it:
   *  a half-typed address is nobody's, and is sent nothing. Only a server of the viewer's own keeps
   *  one here, and it starts empty when one is picked: an address held from the provider before
   *  would be asked, as if it were typed. */
  let server = $state(get(aiProvider) === CUSTOM_PROVIDER ? get(aiBaseUrl).trim() : '')
  let typingName = $state(false)
  let check = $state<{ status: 'idle' | 'working' | 'done'; text: string }>({ status: 'idle', text: '' })
  /** Which check is the current one: a service changed while a question was out makes its answer moot. */
  let checkRun = 0

  const custom = $derived($aiProvider === CUSTOM_PROVIDER)
  /** The provider as the list knows it; null for a server whose address was typed, or one the list has lost. */
  const listed = $derived(catalogue?.providers.find((provider) => provider.id === $aiProvider) ?? null)
  const address = $derived(custom ? server : $aiBaseUrl.trim())
  const endpoint = $derived<ModelEndpoint | null>($aiProvider && address
    ? { protocol: $aiProtocol, baseUrl: address, apiKey: $aiApiKey.trim() }
    : null)
  const providerName = $derived($aiProviderName.trim() || listed?.name || $aiProvider)
  /** A plan its maker limits to the coding tools it lists. The registry names such plans with a
   *  `-coding-plan` id, and their service answers a request from anywhere else with a refusal, so
   *  the row for one says that before a key is tried. */
  const planForTools = $derived(listed?.id.endsWith('-coding-plan') ?? false)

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

  function use() {
    inUse = true
  }

  function chooseProvider(value: string) {
    // Picking the provider already picked changes nothing: not the model, and not its key.
    if (value === $aiProvider) return
    use()
    server = ''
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

  /** Opening the provider list reads models.dev again, but only when the copy on the device is over a
   *  day old or there is none. What the device has is shown meanwhile. */
  function openProviders() {
    if (!catalogue || Date.now() - catalogue.at >= CATALOGUE_MAX_AGE_MS) void refresh()
  }

  /** A server with no name of its own is called by its address. */
  function nameServer() {
    if (custom) aiProviderName.set(addressName($aiBaseUrl))
  }

  /** The address counts once the viewer has left its field. Leaving it as it was is no use of
   *  this section: passing through on the way to another row sends nothing. */
  function settleServer() {
    const typed = $aiBaseUrl.trim()
    if (typed === server) return
    server = typed
    use()
  }

  // A key saved or removed is use of this section too. The key field says nothing itself, so the
  // store is watched for a change after the one the page arrived with.
  let keyOnArrival: string | undefined
  $effect(() => {
    const key = $aiApiKey
    const before = keyOnArrival
    keyOnArrival = key
    if (before !== undefined && before !== key) use()
  })

  // The service is asked for its models once the viewer has used this section, and again whenever
  // the provider, its address or its key changes, and when the list is read afresh.
  const SETTLE_MS = 400
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: AbortController | undefined
  /** The service the rows are about. `endpoint` is a new object only when the service behind it changes. */
  let shown: ModelEndpoint | null = null
  $effect(() => {
    const service = endpoint
    const known = listed
    const ready = catalogue
    const used = inUse
    clearTimeout(timer)
    pending?.abort()
    asking = false
    if (service !== shown) {
      shown = service
      choices = null
      // What was found out about the last service says nothing about this one.
      checkRun++
      check = { status: 'idle', text: '' }
    }
    if (!service || !ready || !used) return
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
    // Before the service is asked, and until it answers, what the registry knows of the provider is
    // offered, so that the model in use is named from the copy on the device.
    for (const model of choices?.models ?? listed?.models ?? []) {
      options.push({ value: model.id, label: model.name || model.id, ...(model.name ? { description: model.id } : {}) })
    }
    // The model in use stays among them, though the service no longer lists it.
    if ($aiModel && !options.some((option) => option.value === $aiModel)) options.push({ value: $aiModel, label: $aiModel })
    options.push({ value: TYPE_A_NAME, label: m.settings_ai_model_type() })
    return options
  })

  const modelHint = $derived.by(() => {
    if (!endpoint) return m.settings_ai_off()
    if (!endpoint.apiKey && listed?.needsKey && !choices?.listed) return m.settings_ai_model_registry()
    // Nothing is read until the list is opened.
    if (!inUse) return m.settings_ai_model_unasked()
    if (asking || !choices) return m.settings_ai_model_loading()
    if (choices.listed) return choices.models.length ? m.settings_ai_model_listed() : m.settings_ai_model_none()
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
    // The last read failed, so what is shown is what there was.
    if (unreachable) return catalogue.from === 'saved' ? m.settings_ai_list_saved() : m.settings_ai_list_builtin()
    // models.dev has never been read: only the well-known providers are listed.
    if (catalogue.from === 'builtin') return m.settings_ai_list_never()
    const days = Math.floor((Date.now() - catalogue.at) / DAY_MS)
    return days ? m.settings_ai_list_days({ days }) : m.settings_ai_list_today()
  })

  const keyLink = $derived.by(() => {
    // Where the provider says its keys are made. That is the registry's own text, so only an address is followed.
    const doc = listed?.doc
    return doc && /^https?:\/\//i.test(doc) ? doc : ''
  })

  /** Reads the list from models.dev, when the provider list is opened with no copy from the last day,
   *  or when Update is pressed. The service's models are read again with it. */
  async function refresh(force = false) {
    reading = true
    try {
      catalogue = await loadCatalogue({ force })
      unreachable = catalogue.from !== 'registry'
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

  // On arrival only what the device already has is read.
  onMount(() => { void savedCatalogue().then((saved) => (catalogue = saved)) })
</script>

<SettingsChoiceRow settingKey="ai-provider" title={m.settings_ai_title()} ariaLabel={m.settings_ai_provider_label()} description={planForTools ? m.settings_ai_coding_plan() : endpoint ? m.settings_ai_on() : m.settings_ai_off()} learnMore={m.settings_ai_learn_more()} value={$aiProvider} onChange={chooseProvider} onOpen={openProviders} options={providerOptions} searchable searchPlaceholder={m.settings_ai_search_providers()} searchEmpty={m.settings_ai_search_none()} />

{#snippet keyHelp()}
  {#if keyLink}<a href={keyLink} target="_blank" rel="noopener noreferrer" data-focusable class="inline-flex min-h-9 items-center gap-2 font-semibold underline underline-offset-4">{m.settings_ai_get_key()} <ExternalLink size={12} /></a>{/if}
{/snippet}

{#if custom}
  <SettingsRow settingKey="ai-server" title={m.settings_ai_server()} description={m.settings_ai_server_hint()} controlLayout="stack">
    {#snippet control()}
      <input type="text" bind:value={$aiBaseUrl} oninput={nameServer} onblur={settleServer} data-focusable aria-label={m.settings_ai_server_label()} placeholder="http://127.0.0.1:11434/v1" spellcheck="false" autocomplete="off" class="h-10 w-full rounded-md bg-input px-3 text-sm sm:w-72" />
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

  <SettingsChoiceRow settingKey="ai-model" title={m.settings_ai_model()} ariaLabel={m.settings_ai_model_label()} description={modelHint} value={$aiModel} onChange={chooseModel} onOpen={use} options={modelOptions} searchable searchPlaceholder={m.settings_ai_search_models()} searchEmpty={m.settings_ai_search_none()} />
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
