import { beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }))

import {
  resolvePreset, parseRawOptions, MANAGED_KEYS, shaderList,
  ANIME_SHADER_VARIANTS, SHADER_VARIANT_RE, applyRenderOpts, qualityNotice, userFilterChains,
  renderOptsWithDecode,
} from './quality'
import { forceSoftwareDecoding, rawMpvOptions, videoQualityPreset } from '$lib/settings/ui'
import { get } from 'svelte/store'

describe('Force software decoding', () => {
  // The last push: the switch may have sent an earlier set in the same test.
  const sent = () =>
    (invoke.mock.calls.filter(([c]) => c === 'player_set_render_opts').at(-1)![1] as { opts: [string, string][] }).opts
  beforeEach(() => {
    invoke.mockReset()
    invoke.mockResolvedValue([])
    forceSoftwareDecoding.set(false)
    rawMpvOptions.set('')
    videoQualityPreset.set('standard')
  })

  it('sends no hwdec while the switch is off, so a core keeps the decoder it was built with', async () => {
    await applyRenderOpts()
    expect(sent().some(([key]) => key === 'hwdec')).toBe(false)
    forceSoftwareDecoding.set(true)
    await applyRenderOpts()
    expect(sent().filter(([key]) => key === 'hwdec')).toEqual([['hwdec', 'no']])
  })

  it('outranks a raw hwdec line in Custom options and leaves the rest alone', async () => {
    videoQualityPreset.set('custom')
    rawMpvOptions.set('scale=lanczos\nhwdec=auto-safe')
    forceSoftwareDecoding.set(true)
    await applyRenderOpts()
    expect(sent().filter(([key]) => key === 'hwdec')).toEqual([['hwdec', 'no']])
    expect(sent()).toContainEqual(['scale', 'lanczos'])
  })

  it('leaves the option set itself alone while off', () => {
    const opts: [string, string][] = [['scale', 'bilinear']]
    expect(renderOptsWithDecode(opts, false)).toBe(opts)
  })
})

describe('resolvePreset', () => {
  it('standard is spline36 + deband off and complete over managed keys', () => {
    const opts = new Map(resolvePreset('standard', ''))
    expect(opts.get('scale')).toBe('spline36')
    expect(opts.get('deband')).toBe('no')
    for (const k of MANAGED_KEYS) expect(opts.has(k)).toBe(true)
    expect(opts.get('glsl-shaders')).toBe('')
  })

  it('standard keeps stock mpv quality flags instead of turning them off', () => {
    // Modern mpv defaults (builtin.conf) enable these. Standard used to emit
    // `no` for each via MANAGED_DEFAULTS, which was a real quality regression
    // versus launching mpv with no config.
    const opts = new Map(resolvePreset('standard', ''))
    expect(opts.get('sigmoid-upscaling')).toBe('yes')
    expect(opts.get('correct-downscaling')).toBe('yes')
    expect(opts.get('linear-downscaling')).toBe('yes')
    expect(opts.get('dither')).toBe('fruit')
    expect(opts.get('hdr-peak-percentile')).toBe('100')
    expect(opts.get('hdr-contrast-recovery')).toBe('0')
    expect(opts.get('scale-antiring')).toBe('0')
  })

  it('custom empty baseline is modern mpv defaults, not bilinear', () => {
    const opts = new Map(resolvePreset('custom', ''))
    expect(opts.get('scale')).toBe('lanczos')
    expect(opts.get('cscale')).toBe('lanczos')
    expect(opts.get('dscale')).toBe('hermite')
    expect(opts.get('sigmoid-upscaling')).toBe('yes')
  })

  it('performance is the mpv fast profile, not leftover quality flags', () => {
    const opts = new Map(resolvePreset('performance', ''))
    expect(opts.get('scale')).toBe('bilinear')
    expect(opts.get('dscale')).toBe('bilinear')
    expect(opts.get('cscale')).toBe('bilinear')
    expect(opts.get('sigmoid-upscaling')).toBe('no')
    expect(opts.get('correct-downscaling')).toBe('no')
    expect(opts.get('linear-downscaling')).toBe('no')
    expect(opts.get('deband')).toBe('no')
  })

  it('high quality enables ewa + deband + sigmoid', () => {
    const opts = new Map(resolvePreset('high', ''))
    expect(opts.get('scale')).toBe('ewa_lanczossharp')
    expect(opts.get('deband')).toBe('yes')
    expect(opts.get('sigmoid-upscaling')).toBe('yes')
  })

  it('high quality includes stock [high-quality] keys from builtin.conf', () => {
    // etc/builtin.conf [high-quality] is ewa_lanczossharp + scale-antiring 0.6 +
    // hdr-peak-percentile 99.995 + hdr-contrast-recovery 0.30. Deband stays an
    // Izumi extra; leaving High must restore the stock HDR defaults.
    const high = new Map(resolvePreset('high', ''))
    expect(high.get('scale-antiring')).toBe('0.6')
    expect(high.get('hdr-peak-percentile')).toBe('99.995')
    expect(high.get('hdr-contrast-recovery')).toBe('0.30')
    const standard = new Map(resolvePreset('standard', ''))
    expect(standard.get('hdr-peak-percentile')).toBe('100')
    expect(standard.get('hdr-contrast-recovery')).toBe('0')
  })

  it('custom = managed defaults + raw lines on top', () => {
    const opts = new Map(resolvePreset('custom', 'scale=ewa_lanczos\ndeband=yes'))
    expect(opts.get('scale')).toBe('ewa_lanczos')
    expect(opts.get('deband')).toBe('yes')
    expect(opts.get('cscale')).toBe('lanczos')
  })

  it('leaves the filter chains to the enhancement path', () => {
    // Both paths used to push the whole `af`/`vf` string, so the later push wiped the earlier one.
    // The enhancement path composes the two and owns the keys; this one must not emit them.
    const opts = new Map(resolvePreset('custom', 'af=lavfi=[acompressor]\nvf=hqdn3d\nscale=lanczos'))
    expect(opts.has('af')).toBe(false)
    expect(opts.has('vf')).toBe(false)
    expect(opts.get('scale')).toBe('lanczos')
  })
})

describe('userFilterChains', () => {
  it('reads the user chains out of the Custom raw options', () => {
    expect(userFilterChains('custom', 'af=lavfi=[acompressor]\nvf=hqdn3d\nscale=lanczos'))
      .toEqual({ af: 'lavfi=[acompressor]', vf: 'hqdn3d' })
  })
  it('is empty for a Custom config that sets no chain, and for built-in presets', () => {
    expect(userFilterChains('custom', 'scale=lanczos')).toEqual({ af: '', vf: '' })
    expect(userFilterChains('high', 'af=lavfi=[acompressor]')).toEqual({ af: '', vf: '' })
  })
})

describe('shaderList', () => {
  it('joins Unix shader paths with a colon', () => {
    expect(shaderList(['/tmp/luma.glsl', '/tmp/chroma.glsl'])).toBe('/tmp/luma.glsl:/tmp/chroma.glsl')
  })
  it('joins Windows shader paths with a semicolon', () => {
    expect(shaderList(['C:\\shaders\\luma.glsl', 'C:\\shaders\\chroma.glsl'])).toBe('C:\\shaders\\luma.glsl;C:\\shaders\\chroma.glsl')
  })
})

describe('anime shader variants', () => {
  // Regression: the backend validates the variant before using it as a filename, and a rule that
  // forbade `_` rejected the chroma pass. Because the two shaders are fetched as a group, one
  // rejected name takes the whole preset down — so every shipped name must match the backend gate.
  it('every shipped variant matches the charset the backend accepts', () => {
    for (const v of ANIME_SHADER_VARIANTS) expect(v).toMatch(SHADER_VARIANT_RE)
  })

  it('rejects names that could escape the shader cache dir', () => {
    for (const bad of ['', '..', '../etc', 'a/b', 'a\\b', 'C:/abs', 'dot.dot', 'x\0y', 'é'])
      expect(bad).not.toMatch(SHADER_VARIANT_RE)
  })
})

describe('applyRenderOpts (anime preset)', () => {
  beforeEach(() => {
    invoke.mockReset()
    qualityNotice.set('')
  })

  it('fetches every variant and hands mpv the joined shader chain', async () => {
    invoke.mockImplementation(async (cmd: string, args: { variant?: string }) =>
      cmd === 'ensure_upscale_shader' ? `/cache/shader_${args.variant}.glsl` : [])
    videoQualityPreset.set('anime')
    await applyRenderOpts()

    const asked = invoke.mock.calls.filter(([c]) => c === 'ensure_upscale_shader').map(([, a]) => a.variant)
    expect(asked).toEqual([...ANIME_SHADER_VARIANTS])
    const opts = new Map(invoke.mock.calls.find(([c]) => c === 'player_set_render_opts')![1].opts)
    expect(opts.get('glsl-shaders')).toBe('/cache/shader_C4F16.glsl:/cache/shader_C4F16_Chroma.glsl')
    expect(get(qualityNotice)).toBe('')
  })

  it('keeps the luma pass when an optional refinement pass is unavailable', async () => {
    // Regression: this used to be a Promise.all, so one unavailable pass dropped the whole preset
    // to High Quality — no shader at all, which is exactly what a rejected variant name caused.
    invoke.mockImplementation(async (cmd: string, args: { variant?: string }) => {
      if (cmd !== 'ensure_upscale_shader') return []
      if (args.variant !== ANIME_SHADER_VARIANTS[0]) throw new Error('no such shader asset')
      return `/cache/shader_${args.variant}.glsl`
    })
    videoQualityPreset.set('anime')
    await applyRenderOpts()

    const opts = new Map(invoke.mock.calls.find(([c]) => c === 'player_set_render_opts')![1].opts)
    expect(opts.get('glsl-shaders')).toBe('/cache/shader_C4F16.glsl')
    expect(get(qualityNotice)).toBe('')
  })

  it('falls back to High Quality when the required luma pass fails', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd !== 'ensure_upscale_shader') return []
      throw new Error('shader download failed')
    })
    videoQualityPreset.set('anime')
    await applyRenderOpts()

    const opts = new Map(invoke.mock.calls.find(([c]) => c === 'player_set_render_opts')![1].opts)
    expect(opts.get('glsl-shaders')).toBe('')
    expect(opts.get('scale')).toBe('ewa_lanczossharp') // High Quality chain, minus the shaders
    expect(get(qualityNotice)).not.toBe('')
  })

  it('pushes through the Android plugin when the desktop command is missing', async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'player_set_render_opts') throw new Error('command not found')
      if (cmd === 'plugin:mpv|mpv_set_render_opts') return { failed: [] }
      return []
    })
    videoQualityPreset.set('standard')
    await applyRenderOpts()
    const plugin = invoke.mock.calls.find(([c]) => c === 'plugin:mpv|mpv_set_render_opts')
    expect(plugin).toBeTruthy()
    const payload = plugin![1] as { payload: { opts: { key: string; value: string }[] } }
    const opts = new Map(payload.payload.opts.map((p) => [p.key, p.value]))
    expect(opts.get('scale')).toBe('spline36')
    expect(opts.get('deband')).toBe('no')
  })
})

describe('parseRawOptions', () => {
  it('parses key=value and --key=value, skips comments/blanks/malformed', () => {
    const out = parseRawOptions('scale=lanczos\n--deband=yes\n# a comment\n\ngarbage-no-eq\ncscale = spline36 ')
    expect(out).toEqual([
      ['scale', 'lanczos'],
      ['deband', 'yes'],
      ['cscale', 'spline36'],
    ])
  })
})
