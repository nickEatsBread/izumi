<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import Check from '@lucide/svelte/icons/check'
  import { isOskTarget, openOskForField } from '$lib/nav/osk'
  import { isMobile, isTv } from '$lib/platform'
  import { gameMode } from '$lib/player/session'
  import { controllerMode } from '$lib/nav/input'
  import { navLayer } from '$lib/nav/overlay'
  import { setFocusHint } from '$lib/nav/focus-hint'
  import type { NavLayerCloseReason } from '$lib/nav/layers'
  import { rootZoom } from '$lib/components/cards/preview-pos'
  import { menuPlacement } from '$lib/components/menu-placement'
  import { triggerOpensOnKey } from '$lib/nav'
  import { portal } from '$lib/util/portal'
  import { settingsControllerMode } from '$lib/settings/surface'
  import { centrePickerValue, openingOption, stepMenuOption } from '$lib/settings/controller-picker'

  export type SelectOption = {
    value: string
    label: string
    /** Muted secondary text after the label (a score's descriptor, a unit), also echoed in the trigger. */
    description?: string
    /** Small logo URL before the label, in the trigger too. One that fails to load shows the
     *  label's first letter instead. */
    icon?: string
    disabled?: boolean
  }

  let {
    value = $bindable(),
    open = $bindable(false),
    options,
    onChange,
    onOpen,
    className = '',
    ariaLabel,
    searchable = false,
    searchPlaceholder = 'Search languages…',
    searchEmpty = 'No matching language',
    floating = false,
    separator = '·',
    columns = false,
    filter,
    variant = 'field',
    preview,
  }: {
    value: string
    /** Bindable, so a settings row can open its own picker. */
    open?: boolean
    options: SelectOption[]
    onChange?: (value: string) => void
    /** Called when the menu opens. A list that reads something from the network does so then,
     *  and only then. */
    onOpen?: () => void
    className?: string
    ariaLabel?: string
    searchable?: boolean
    /** What the search box asks for, and what it says when nothing matches. Default: the language lists'. */
    searchPlaceholder?: string
    searchEmpty?: string
    /** Render the desktop menu viewport-fixed instead of absolutely inside the trigger's parent.
     *  For a select that lives inside a scrolling or overflow-clipped container (a dialog body, a
     *  popover), where the absolute menu would be cut off at the container edge. */
    floating?: boolean
    /** Glyph between the selected label and its description in the trigger; '' = just a gap. */
    separator?: string
    /** Short labels (e.g. numbers) in a fixed right-aligned column, with the description at full
     *  size beside them — for menus where the description IS the meaning, not a footnote. */
    columns?: boolean
    /** A search page filter: the trigger is the `search.filter` hook with this name in `data-filter`,
     *  and `data-active` while an option other than the first (the default) is chosen. */
    filter?: string
    /** `field` (default): the filled input-style trigger. `inline`: a borderless, right-aligned muted
     *  value and caret for a settings row (SettingsChoiceRow). Same menu, keys and phone sheet. */
    variant?: 'field' | 'inline'
    /** A 16:10 card beside the open menu showing what the hovered or focused option looks like
     *  (the palette picker's Home preview). Desktop and controller pickers only, never phones. */
    preview?: Snippet<[string]>
  } = $props()

  let root: HTMLDivElement
  let trigger: HTMLButtonElement
  // The controller picker's visible heading names its dialog and listbox (aria-labelledby).
  const pickerTitle = $props.id()
  let query = $state('')
  let searchInput = $state<HTMLInputElement>()
  let brokenIcons = $state<Record<string, boolean>>({})
  const filteredOptions = $derived(options.filter(option => !query || `${option.label} ${option.value}`.toLowerCase().includes(query.toLowerCase())))
  const selected = $derived(options.find((option) => option.value === value) ?? options[0])
  // A controller user opens onto the current option, not the search box: the d-pad walks the list,
  // and typing needs the on-screen keyboard anyway.
  const controllerUi = $derived($gameMode || $isTv || $controllerMode)

  // Placement: a menu anchored below a trigger that sits low on the screen used to run straight off
  // the bottom, unreachable, with no page scroll to bring it back. menuPlacement flips it up and
  // caps its height to the room on whichever side it chose (see that module for the zoom caveat).
  let menu = $state<HTMLDivElement>()
  // The controller picker's dimmed backdrop: a tap on it dismisses on click (see the template).
  let backdrop = $state<HTMLDivElement>()
  let placement = $state<'down' | 'up'>('down')
  let maxHeight = $state(260)
  // Viewport offsets in LOCAL px for the fixed mobile panel (same pattern as MultiSelect): the
  // anchored dropdown reads as a desktop widget on a phone, so mobile gets a near-full-width sheet
  // hanging off the trigger's screen position instead.
  const GAP = 4
  let panelTop = $state(0)
  let panelBottom = $state(0)
  // The floating desktop panel keeps the trigger's own horizontal footprint.
  let panelLeft = $state(0)
  let panelWidth = $state(0)

  /** @param content the menu's natural height in local px, once it has rendered. */
  function measure(content?: number) {
    // The centred controller picker never reads the placement: skip the layout reads.
    if (!trigger || $settingsControllerMode) return
    const rect = trigger.getBoundingClientRect()
    const zoom = rootZoom()
    const fit = menuPlacement({
      top: rect.top,
      bottom: rect.bottom,
      viewport: window.innerHeight,
      zoom,
      content,
    })
    placement = fit.side
    maxHeight = fit.maxHeight
    panelTop = rect.bottom / zoom + GAP
    panelBottom = window.innerHeight / zoom - rect.top / zoom + GAP
    panelLeft = rect.left / zoom
    panelWidth = rect.width / zoom
  }

  // The preview hangs left of the open menu, in local viewport px, only where it fits.
  const PREVIEW_GAP = 12
  let previewValue = $state<string>()
  let previewBox = $state<{ left: number; top: number; width: number }>()
  function placePreview() {
    const rect = menu?.getBoundingClientRect()
    const zoom = rootZoom()
    const width = rect ? Math.min(320, rect.left / zoom - 2 * PREVIEW_GAP) : 0
    if (!rect || $isMobile || width < 160) { previewBox = undefined; return }
    const top = Math.min(rect.top / zoom, window.innerHeight / zoom - width * 0.625 - PREVIEW_GAP)
    previewBox = { left: rect.left / zoom - PREVIEW_GAP - width, top: Math.max(PREVIEW_GAP, top), width }
  }

  async function setOpen(next: boolean) {
    if (next) { query = ''; previewValue = undefined; measure(); onOpen?.() }
    open = next
    if (!next) return
    await tick()
    // Now that it exists, re-decide against the real content height rather than the estimate.
    measure(menu?.scrollHeight)
    // The controller picker is portalled to <body>, so options are looked up in the open panel.
    const list: ParentNode = menu ?? root
    ;(searchable && !controllerUi ? searchInput : openingOption(list, value))?.focus({ preventScroll: true })
    if ($settingsControllerMode) centrePickerValue(list, value)
    // Decision 7: the searchable language menu is a typing-only launcher, so a controller gets the
    // built-in keyboard for its search at once. A no-op for mouse, touch and keyboard users.
    if (searchable && searchInput) openOskForField(searchInput)
    // After the placement above has re-rendered the menu on its final side.
    if (preview) { await tick(); placePreview() }
  }

  function choose(option: SelectOption) {
    if (option.disabled) return
    if (onChange) onChange(option.value)
    else value = option.value
    open = false
    trigger.focus({ preventScroll: true })
  }

  /** The open list is a nav layer (use:navLayer on each panel below): the shared Escape capture, B
   *  and remote Back close it alone, never a dialog around it. Back puts focus on the trigger, as
   *  Escape always did; a navigation or a preempting prompt just closes it. */
  function closeMenu(reason: NavLayerCloseReason) {
    open = false
    if (reason === 'back') trigger.focus({ preventScroll: true })
  }

  function onTriggerKeydown(event: KeyboardEvent) {
    // Owner decision 2: keyboard arrows that just landed on this trigger walk on past it (the nav
    // engine moves focus). Enter, Space or a click opens it; a trigger focused any other way opens
    // on its arrows as before. The decision is shared with CatalogSwitcher ($lib/nav).
    if (triggerOpensOnKey(event)) {
      event.preventDefault()
      void setOpen(true)
    }
  }

  function onMenuKeydown(event: KeyboardEvent) {
    // Escape never gets here: the nav layer's window capture closes this menu first (closeMenu), so
    // an enclosing dialog's own Escape handler never sees it either.
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    // This handler moves focus itself; stop the arrow here so the d-pad engine's window listener
    // does not move it a second time.
    event.stopPropagation()
    // Which is also why the picker's capped list must scroll to the new option itself.
    stepMenuOption(menu ?? root, event.key === 'ArrowDown' ? 1 : -1, $settingsControllerMode)
  }

  onMount(() => {
    const closeOutside = (event: PointerEvent) => {
      // A tap on the on-screen keyboard types into this menu's search; it is not a press outside.
      if (isOskTarget(event.target)) return
      // The picker's backdrop closes on its own click: a touch pointerdown fires at touchstart, and a
      // picker removed then lets the emulated click that follows land on the settings row behind it.
      if (open && !root.contains(event.target as Node) && !backdrop?.contains(event.target as Node)) open = false
    }
    const closeOnBlur = () => { open = false }
    window.addEventListener('pointerdown', closeOutside, true)
    window.addEventListener('blur', closeOnBlur)
    return () => {
      window.removeEventListener('pointerdown', closeOutside, true)
      window.removeEventListener('blur', closeOnBlur)
    }
  })

  // The trigger moves under an open menu when the page scrolls (including the scroll the keyboard
  // shoves the view up by on Android), so re-decide the side rather than leave it stale.
  $effect(() => {
    if (!open || ($settingsControllerMode && !preview)) return
    const remeasure = () => {
      measure(menu?.scrollHeight)
      if (preview) void tick().then(placePreview)
    }
    window.addEventListener('resize', remeasure)
    window.addEventListener('scroll', remeasure, true)
    return () => {
      window.removeEventListener('resize', remeasure)
      window.removeEventListener('scroll', remeasure, true)
    }
  })
</script>

{#snippet searchBox()}
  <input bind:this={searchInput} bind:value={query} type="search" data-focusable aria-label={`Search ${ariaLabel ?? 'options'}`} placeholder={searchPlaceholder} class="sticky top-0 mb-1 w-full rounded-md border border-border bg-background px-3 py-3 text-sm outline-none focus:border-foreground" />
{/snippet}

{#snippet optionIcon(option: SelectOption, icon: string)}
  {#if brokenIcons[icon]}
    <span aria-hidden="true" class="grid size-4 shrink-0 place-items-center self-center rounded-sm bg-muted text-[0.625rem] font-black text-muted-foreground">{option.label.charAt(0)}</span>
  {:else}
    <img src={icon} alt="" class="size-4 shrink-0 self-center rounded-sm object-contain" onerror={() => (brokenIcons[icon] = true)} />
  {/if}
{/snippet}

{#snippet optionList()}
  <!-- The controller picker draws the search box above its capped list instead (see there). -->
  {#if searchable && !$settingsControllerMode}{@render searchBox()}{/if}
  <!-- Conditional listbox is programmatically focusable only; never a positive tab stop. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div role={searchable ? 'listbox' : undefined} aria-label={searchable ? ariaLabel : undefined} tabindex={searchable ? -1 : undefined}>
  {#each filteredOptions as option (option.value)}
    <button
      type="button"
      data-focusable
      data-select-value={option.value}
      role="option"
      aria-selected={option.value === value}
      disabled={option.disabled}
      class="flex w-full items-center justify-between gap-4 whitespace-nowrap rounded px-3 py-3 text-left text-base hover:bg-accent focus:bg-accent disabled:opacity-40 sm:py-2 sm:text-sm"
      onpointerenter={preview ? () => (previewValue = option.value) : undefined}
      onfocus={preview ? () => (previewValue = option.value) : undefined}
      onclick={() => choose(option)}
    >
      <span class="flex min-w-0 items-baseline gap-2">
        {#if option.icon}{@render optionIcon(option, option.icon)}{/if}
        <span class="truncate {columns ? 'w-6 shrink-0 text-right font-bold tabular-nums' : ''}">{option.label}</span>
        {#if option.description}<span class="truncate text-muted-foreground {columns ? 'ml-1' : 'text-xs'}">{option.description}</span>{/if}
      </span>
      {#if option.value === value}<Check size={15} class="shrink-0 text-primary" />{/if}
    </button>
  {/each}
  </div>
  {#if !filteredOptions.length}<p role="status" class="px-3 py-4 text-sm text-muted-foreground">{searchEmpty}</p>{/if}
{/snippet}

<div bind:this={root} class="relative {className}">
  <button
    data-touch-target bind:this={trigger}
    type="button"
    data-part={filter ? 'search.filter' : undefined}
    data-filter={filter}
    data-label={filter ? ariaLabel : undefined}
    data-active={(filter && value !== options[0]?.value) || undefined}
    data-focusable
    data-nav-measure-row={variant === 'inline' || undefined}
    aria-label={ariaLabel}
    aria-haspopup={$settingsControllerMode ? 'dialog' : 'listbox'}
    aria-expanded={open}
    class={variant === 'inline'
      ? 'flex min-h-11 max-w-[16rem] items-center justify-end gap-1.5 rounded-md px-2 py-2 text-right text-sm text-muted-foreground transition-colors hover:text-foreground sm:min-h-0 sm:py-1.5'
      : 'flex min-h-11 w-full items-center justify-between gap-3 rounded-md bg-input px-3 py-2.5 text-left text-base sm:min-h-0 sm:py-2 sm:text-sm'}
    onclick={() => void setOpen(!open)}
    onkeydown={onTriggerKeydown}
  >
    <span class="flex min-w-0 items-center gap-2">
      {#if selected?.icon}{@render optionIcon(selected, selected.icon)}{/if}
      <span class="truncate">{selected?.label ?? value}{#if selected?.description && variant !== 'inline'}<span class="ml-1.5 text-muted-foreground">{#if separator}<span class="mr-1.5">{separator}</span>{/if}{selected.description}</span>{/if}</span>
    </span>
    <ChevronDown size={15} class="shrink-0 transition-transform {open ? 'rotate-180' : ''}" />
  </button>

  {#if open}
    {#if $settingsControllerMode}
      <!-- Controller mode (spec §3.5, NuvioTV's single-choice dialog): a centred picker 420 px wide
           whose list stops at 320 px, opened on the current value. A picks, saves and closes; B
           closes it unchanged (the nav layer). Portalled to <body>, so a section's cross-fade
           transform can never become its containing block. z-[165]: above every dialog that can
           host a SelectMenu (first-run setup is 160), below the native picker sheet (175) and the
           on-screen keyboard (190). data-select-picker-backdrop lets a host that closes on outside
           presses (ListEditor's popover) treat a press on the picker as inside it. A backdrop tap
           leaves the trigger as a focus hint: the next d-pad press resumes there, with no ring
           painted for the touch. -->
      <div use:portal bind:this={backdrop} class="fixed inset-0 z-[165] grid place-items-center bg-black/60 p-4" role="presentation"
           data-select-picker-backdrop
           onclick={(event) => { if (event.target === event.currentTarget) { open = false; setFocusHint(trigger) } }}>
        <div
          bind:this={menu}
          role="dialog"
          aria-modal="true"
          tabindex="-1"
          aria-labelledby={ariaLabel ? pickerTitle : undefined}
          aria-label={ariaLabel ? undefined : 'Options'}
          data-nav-trap
          data-nav-escape
          data-nav-scroll-container
          data-select-picker
          use:navLayer={{ kind: 'select-menu', onClose: closeMenu, initialFocus: 'none', returnFocus: 'none' }}
          class="w-[23.333rem] max-w-full rounded-2xl border border-border bg-card p-3 text-card-foreground shadow-2xl"
          onkeydown={onMenuKeydown}
        >
          {#if ariaLabel}<h2 id={pickerTitle} class="truncate px-3 pb-2 text-base font-bold">{ariaLabel}</h2>{/if}
          <!-- The search box sits above the capped list, not sticky inside it: a row revealed at the
               list's top edge would otherwise scroll in behind it. A searchable list carries its
               own listbox inside the snippet. -->
          {#if searchable}{@render searchBox()}{/if}
          <div data-nav-scroll-container role={searchable ? undefined : 'listbox'} aria-labelledby={searchable || !ariaLabel ? undefined : pickerTitle} class="max-h-[17.778rem] overflow-y-auto overscroll-contain">
            {@render optionList()}
          </div>
        </div>
      </div>
    {:else if $isMobile}
      <!-- Mobile: a viewport-anchored sheet (same pattern as MultiSelect). The absolutely-positioned
           desktop dropdown reads as a desktop widget on a phone and can be clipped by a narrow
           parent; the fixed panel gets the full width minus margins. -->
      <div
        bind:this={menu}
        role={searchable ? 'dialog' : 'listbox'}
        tabindex="-1"
        aria-label={ariaLabel}
        data-nav-trap
        data-nav-escape
        data-nav-scroll-container
        use:navLayer={{ kind: 'select-menu', onClose: closeMenu, initialFocus: 'none', returnFocus: 'none' }}
        class="fixed left-3 right-3 z-[80] overflow-y-auto overscroll-contain rounded-md border border-border bg-background p-1 text-foreground shadow-xl"
        style="{placement === 'down' ? `top:${panelTop}px` : `bottom:${panelBottom}px`};max-height:{maxHeight}px"
        onkeydown={onMenuKeydown}
      >
        {@render optionList()}
      </div>
    {:else if floating}
      <!-- Desktop, but escaping an overflow-clipped parent: same geometry as the absolute menu,
           expressed in viewport coordinates so a dialog body's scroll box cannot cut it off. -->
      <div
        bind:this={menu}
        role={searchable ? 'dialog' : 'listbox'}
        tabindex="-1"
        aria-label={ariaLabel}
        data-nav-trap
        data-nav-escape
        data-nav-scroll-container
        use:navLayer={{ kind: 'select-menu', onClose: closeMenu, initialFocus: 'none', returnFocus: 'none' }}
        class="fixed z-[80] overflow-y-auto overscroll-contain rounded-md border border-border bg-background p-1 text-foreground shadow-xl"
        style="left:{panelLeft}px;min-width:{panelWidth}px;{placement === 'down' ? `top:${panelTop}px` : `bottom:${panelBottom}px`};max-height:{maxHeight}px"
        onkeydown={onMenuKeydown}
      >
        {@render optionList()}
      </div>
    {:else}
      <div
        bind:this={menu}
        role={searchable ? 'dialog' : 'listbox'}
        tabindex="-1"
        aria-label={ariaLabel}
        data-nav-trap
        data-nav-escape
        data-nav-scroll-container
        use:navLayer={{ kind: 'select-menu', onClose: closeMenu, initialFocus: 'none', returnFocus: 'none' }}
        class="absolute {variant === 'inline' ? 'right-0' : 'left-0'} z-[80] min-w-full overflow-y-auto overscroll-contain rounded-md border border-border bg-background p-1 text-foreground shadow-xl
          {placement === 'down' ? 'top-[calc(100%+0.25rem)]' : 'bottom-[calc(100%+0.25rem)]'}"
        style="max-height:{maxHeight}px"
        onkeydown={onMenuKeydown}
      >
        {@render optionList()}
      </div>
    {/if}
    {#if preview && previewValue !== undefined && previewBox}
      <!-- Decorative: the options already name and describe each choice. Portalled, so no menu or
           page container can clip it; above the controller picker's backdrop there. -->
      <div use:portal aria-hidden="true" inert data-select-preview
           class="pointer-events-none fixed overflow-hidden border border-border bg-background {$settingsControllerMode ? 'z-[166] rounded-2xl shadow-2xl' : 'z-[80] rounded-md shadow-xl'}"
           style="left:{previewBox.left}px;top:{previewBox.top}px;width:{previewBox.width}px">
        {@render preview(previewValue)}
      </div>
    {/if}
  {/if}
</div>
