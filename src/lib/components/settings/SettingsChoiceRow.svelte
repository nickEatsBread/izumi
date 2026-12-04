<script lang="ts">
  import type { ComponentProps } from 'svelte'
  import SettingsRow from './SettingsRow.svelte'
  import SelectMenu from './SelectMenu.svelte'

  // A value row: every card grid, chip group, native <select> and bordered SelectMenu in Settings
  // becomes one of these, printing its current value at the right.
  let {
    title,
    description,
    learnMore,
    settingKey,
    value,
    options,
    onChange,
    searchable = false,
    searchPlaceholder,
    searchEmpty,
    ariaLabel,
    preview,
  }: {
    title: string
    description?: string
    learnMore?: string
    settingKey?: string
    value: string
    options: ComponentProps<typeof SelectMenu>['options']
    onChange: (value: string) => void
    searchable?: boolean
    /** SelectMenu's search box: what it asks for, and what it says when nothing matches. */
    searchPlaceholder?: string
    searchEmpty?: string
    /** Default: the row title. */
    ariaLabel?: string
    /** SelectMenu's hover/focus preview card. */
    preview?: ComponentProps<typeof SelectMenu>['preview']
  } = $props()
</script>

{#snippet control()}
  <SelectMenu variant="inline" {value} {options} {onChange} {searchable} {searchPlaceholder} {searchEmpty} ariaLabel={ariaLabel ?? title} {preview} />
{/snippet}

<SettingsRow {title} {description} {learnMore} {settingKey} {control} />
