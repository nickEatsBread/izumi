import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n/g, '\n')
const overlay = read('./PlayerOverlay.svelte')
const controls = read('./Controls.svelte')
const bindings = read('../settings/HotkeyBindings.svelte')

describe('hold for 2× speed and frame stepping', () => {
  it('gives the hold a release edge: the keyup, a blur, the on-screen keyboard and a closed player', () => {
    expect(overlay).toContain("window.addEventListener('keyup', onKeyUp, true)")
    expect(overlay).toContain("window.addEventListener('blur', releaseHoldSpeed)")
    expect(overlay).toContain('if ($oskOpen || $navLayerOpen || !$playing) releaseHoldSpeed()')
    // A held modifier whose keyup went elsewhere shows up as a later keydown without it, or as a
    // second modifier joining it (a chord).
    expect(overlay).toContain('if (heldSpeed && holdModifier && (!e[holdModifier] || modifiersDown(e) > 1)) releaseHoldSpeed()')
    // macOS can lose the keyup with no blur and no later key: the next mouse move still ends it.
    expect(overlay).toContain("const onPointerMove = (e: PointerEvent) => { if (heldSpeed && holdModifier && !e[holdModifier]) releaseHoldSpeed() }")
    expect(overlay).toContain("window.addEventListener('pointermove', onPointerMove, true)")
    expect(overlay).toContain("window.removeEventListener('pointermove', onPointerMove, true)")
  })

  it('puts the speed back only when it was the hold that doubled it', () => {
    expect(overlay).toContain('if (!doubledByHold) return')
    expect(overlay).toContain("void holdSet.then(() => cmd('set', ['speed', String(speedBeforeHold)]))")
  })

  it('engages once per press, not again on auto-repeat, not in a chord such as ⌘⇧4, and never while casting', () => {
    expect(overlay).toContain("else if (action === 'playerHoldSpeed') { if (!e.repeat && !(isModifierOnly(e) && modifiersDown(e) > 1)) void engageHoldSpeed(e.key) }")
    expect(overlay).toContain('const modifiersDown = (e: KeyboardEvent | PointerEvent) => Object.values(HOLD_MODIFIERS).filter((flag) => e[flag]).length')
    expect(overlay).toContain('if (heldSpeed || remoteCastOwnsPlayback || !$playing) return')
  })

  it('steps frames only where the mpv core is the one playing', () => {
    expect(overlay).toContain("else if (action === 'playerFrameBack') stepFrame(-1)")
    expect(overlay).toContain("else if (action === 'playerFrameForward') stepFrame(1)")
    expect(overlay).toContain('if (drmWebview || remoteCastOwnsPlayback || !$playing) return')
    expect(overlay).toContain("void cmd(direction < 0 ? 'frame-back-step' : 'frame-step')")
  })

  it('shows the same 2× pill the Android hold gesture shows', () => {
    expect(overlay).toContain('{#if heldSpeed}')
    expect(overlay).toContain('>2× speed</div>')
  })

  it('offers frame stepping to a mouse in the tools page, with its keys, off protected web video', () => {
    const tools = controls.slice(controls.indexOf("{:else if optionsPage === 'tools'}"), controls.indexOf('Record GIF'))
    expect(tools).toContain("onclick={() => cmd('frame-step')}")
    expect(tools).toContain("onclick={() => cmd('frame-back-step')}")
    expect(tools).toContain("{hint('playerFrameBack')}")
    expect(tools).toContain("{hint('playerFrameForward')}")
    expect(tools).toContain('{#if !$nowPlayingStream.drm}')
  })

  it('lets the hold key, and only it, be bound to a bare modifier', () => {
    expect(bindings).toContain("if (isModifierOnly(event) && id !== 'playerHoldSpeed') return")
  })
})
