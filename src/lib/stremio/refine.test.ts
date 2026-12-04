import { describe, expect, it, vi } from 'vitest'

vi.mock('$lib/anilist/media', () => ({
  title: (m: { title: { romaji: string } }) => m.title.romaji,
  totalEpisodes: (m: { episodes?: number }) => m.episodes ?? 0,
}))

const { refineStreams } = await import('./refine')
const { pickBest } = await import('./addon')

const media = {
  title: { romaji: 'Dr. Stone', english: 'Dr. Stone' },
  format: 'TV',
  episodes: 24,
  duration: 24,
  startDate: { year: 2019 },
} as never

const named = (filename: string, extra: Record<string, unknown> = {}) =>
  ({ url: `https://host/${encodeURIComponent(filename)}`, behaviorHints: { filename }, ...extra })

describe('refineStreams', () => {
  it('keeps a matching release and reports nothing rejected', () => {
    const r = refineStreams(media, [named('[SubsPlease] Dr STONE S04E25 1080p')] as never)
    expect(r.kept).toHaveLength(1)
    expect(r.rejected).toHaveLength(0)
  })

  it('does not mistake a long live-action catalogue with specials for absolute-numbered anime', () => {
    const skinwalker = {
      id: -1,
      catalog: { provider: 'stremio', type: 'series', id: 'skinwalker' },
      type: 'SERIES',
      title: { romaji: 'The Secret of Skinwalker Ranch', english: 'The Secret of Skinwalker Ranch' },
      format: 'TV',
      episodes: 126,
      duration: 42,
      startDate: { year: 2020 },
    } as never
    const r = refineStreams(skinwalker, [
      named('The.Secret.of.Skinwalker.Ranch.S05E01.WEB.x264.mkv'),
    ] as never)

    expect(r.kept).toHaveLength(1)
    expect(r.rejected).toHaveLength(0)
  })

  it('rejects an unrelated title with a title-mismatch reason', () => {
    const r = refineStreams(media, [
      named('[SubsPlease] Dr STONE S04E25 1080p'),
      named('[Group] Completely Different Show S01E01 1080p'),
    ] as never)
    expect(r.kept).toHaveLength(1)
    expect(r.rejected).toEqual([expect.objectContaining({ reason: 'title-mismatch' })])
  })

  it('rejects a creditless opening as an episode-extra', () => {
    const r = refineStreams(media, [
      named('[SubsPlease] Dr STONE S04E25 1080p'),
      named('Dr. Stone NCOP 2 [4K 60FPS Creditless]'),
    ] as never)
    expect(r.rejected).toEqual([expect.objectContaining({ reason: 'episode-extra' })])
  })

  it('rejects the two-minute Tanya mini-episode indexed as a full episode', () => {
    const r = refineStreams({
      title: { romaji: 'Youjo Senki II', english: 'Saga of Tanya the Evil Season 2' },
      format: 'TV',
      episodes: 12,
      duration: 24,
      startDate: { year: 2026 },
    } as never, [
      named('[SubsPlease] Youjo Senki S2 - 01 (1080p)', {
        behaviorHints: {
          filename: '[SubsPlease] Youjo Senki S2 - 01 (1080p).mkv',
          videoSize: 1_449_551_462,
        },
      }),
      named('[CenturyZeta] Youjo Shenki 2 - 01 (1080p) (Youjo Senki)', {
        behaviorHints: {
          filename: '[CenturyZeta] Youjo Shenki 2 - 01 (1080p).mkv',
          videoSize: 7_455_703,
        },
      }),
    ] as never)

    expect(r.kept).toHaveLength(1)
    expect(r.rejected).toEqual([expect.objectContaining({ reason: 'implausibly-small' })])
  })

  it('does not restore a tiny short when it is the only result', () => {
    const r = refineStreams(media, [
      named('Dr. Stone - 01 [1080p]', {
        behaviorHints: { filename: 'Dr. Stone - 01 [1080p].mkv', videoSize: 5_000_000 },
      }),
    ] as never)

    expect(r.kept).toHaveLength(0)
    expect(r.rejected[0]?.reason).toBe('implausibly-small')
  })

  it('quarantines the whole pool rather than auto-playing when every title is unrelated', () => {
    const r = refineStreams(media, [
      named('[Group] Completely Different Show S01E01 1080p'),
      named('[Group] Another Unrelated Thing S01E02 1080p'),
    ] as never)
    expect(r.kept).toHaveLength(0)
    expect(r.rejected).toHaveLength(2)
    expect(r.rejected.every(({ reason }) => reason === 'title-mismatch')).toBe(true)
  })

  it('never makes a shared-suffix title eligible for the Re:Zero episode-one auto-pick', () => {
    const reZero = {
      title: {
        romaji: 'Re:Zero kara Hajimeru Isekai Seikatsu',
        english: 'Re:ZERO -Starting Life in Another World-',
      },
      format: 'TV',
      episodes: 25,
      duration: 25,
      startDate: { year: 2016 },
    } as never
    const wrong = named('[UF+]Loner Life In Another World - 01 [BDrip 1080p] [3C2AA61D].mkv', {
      infoHash: '73487030b8bd526cfc01741b8341f749e0ae81ed',
      title: 'TorrentsDB\n1080p',
    })
    const r = refineStreams(reZero, [wrong] as never)

    expect(r.kept).toHaveLength(0)
    expect(r.rejected).toEqual([expect.objectContaining({ reason: 'title-mismatch' })])
    expect(pickBest(r.kept, 'any')).toBeUndefined()
  })

  it('lets trust cover opaque labels, but not an explicit different title', () => {
    const r = refineStreams(media, [
      named('[SubsPlease] Dr STONE S04E25 1080p'),
      named('氷菓子 - 01.mkv', { __accuracy: 'high' }),
      named('Direct HLS', { __stream: true }),
      named('Dr. Stone — Episode 4 · The Final Season', {
        __stream: true,
        __sourceTitle: 'Dr. Stone',
      }),
      named('Completely.Different.Show.S01E01.1080p.mkv', { __accuracy: 'high' }),
      named('Completely Different Show — Episode 1', {
        __stream: true,
        __sourceTitle: 'Completely Different Show',
      }),
    ] as never)
    expect(r.kept).toHaveLength(4)
    expect(r.rejected).toHaveLength(2)
    expect(r.rejected.every(({ reason }) => reason === 'title-mismatch')).toBe(true)
  })

  it('keeps Kitsu synonym and romanization-spacing matches when the English title field is absent', () => {
    const dogulWang = {
      title: { romaji: 'Dogul Wang', english: undefined },
      synonyms: ['Tomb Raider King', 'Toukutsuou'],
      format: 'TV',
      episodes: 12,
      duration: 23,
      startDate: { year: 2026 },
    } as never
    const r = refineStreams(dogulWang, [
      named('Tomb.Raider.King.S01E08.1080p.CR.WEB-DL.mkv'),
      named('Toukutsu Ou — Episode 8', {
        __stream: true,
        __sourceTitle: 'Toukutsu Ou',
      }),
      named('[Erai-raws] Dogulwang - 08 (JA) [1080p CR WEB-DL].mkv'),
    ] as never)

    expect(r.kept).toHaveLength(3)
    expect(r.rejected).toHaveLength(0)
  })

  it('keeps romaji releases that glue together words the catalogue keeps apart', () => {
    const moonlit = {
      title: { romaji: 'Tsukiyo no Akuyaku de wa Arimasen ga: Kouya Torikae Den', english: 'Not Quite a Moonlit Villainess' },
      synonyms: ['Tsukiyo'],
      format: 'TV',
      episodes: 11,
      duration: 24,
      startDate: { year: 2026 },
    } as never
    const r = refineStreams(moonlit, [
      named('[Group] Tsukiyo no Akuyaku dewa Arimasen ga - 05 (1080p) [0A1B2C3D].mkv'),
      named('[Group] Tsukiyo no Akuyaku dewa Arimasen ga - 05 (480p) [4E5F6A7B].mkv'),
      named('Not.Quite.a.Moonlit.Villainess.S01E05.1080p.WEB-DL.mkv'),
      named('[Group] Tsukiyo no Akuyaku dewa Arimasen ga Gaiden - 05 (1080p).mkv'),
    ] as never)

    expect(r.kept).toHaveLength(3)
    expect(r.rejected).toEqual([expect.objectContaining({ reason: 'title-mismatch' })])
  })

  it('keeps a pack file named only by its episode, and none of the pack\'s other parts', () => {
    const club = {
      title: { romaji: 'Kagerou Tanteidan wa Machigatteiru.', english: 'The Heat Haze Detective Club' },
      synonyms: ['Kagetan'],
      format: 'TV',
      episodes: 13,
      duration: 24,
      startDate: { year: 2013 },
    } as never
    const release = '[Group] The Heat Haze Detective Club | S1 S2 S3 OVAs | (BD 1080p x265) [Dual-Audio] | Zoku Kan TOO!'
    const packFile = (fileIdx: number, path: string) => ({
      infoHash: 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00',
      fileIdx,
      title: `${release}\n${path}\n👤 97 💾 574.56 MB`,
      behaviorHints: { filename: path.split('/').pop() },
    })
    const r = refineStreams(club, [
      packFile(1, 'S1 - The Heat Haze Detective Club/Episode 01 - And So, the Case Begins..mkv'),
      packFile(0, 'OVAs/[Group] Kagetan - OVA - 01.mkv'),
      packFile(14, 'S2 - The Heat Haze Detective Club TOO!/Episode 01 - Once Again, the Case Begins..mkv'),
      packFile(27, 'S3 - The Heat Haze Detective Club Climax!/Episode 01 - The Last Case Begins..mkv'),
    ] as never)

    expect(r.kept.map((s) => s.behaviorHints?.filename)).toEqual(['Episode 01 - And So, the Case Begins..mkv'])
    expect(r.rejected.map((x) => x.reason)).toEqual(['title-mismatch', 'title-mismatch', 'title-mismatch'])
  })

  it('does not let synonym or compact matching admit a sequel or lookalike title', () => {
    const dogulWang = {
      title: { romaji: 'Dogul Wang', english: undefined },
      synonyms: ['Tomb Raider King', 'Toukutsuou'],
      format: 'TV',
      episodes: 12,
      duration: 23,
      startDate: { year: 2026 },
    } as never
    const r = refineStreams(dogulWang, [
      named('Dogul Wangan Midnight - 08 [1080p].mkv'),
      named('Dogulwang End Line — Episode 8', {
        __stream: true,
        __sourceTitle: 'Dogulwang: End Line',
      }),
    ] as never)

    expect(r.kept).toHaveLength(0)
    expect(r.rejected).toHaveLength(2)
    expect(r.rejected.every(({ reason }) => reason === 'title-mismatch')).toBe(true)
  })

  it('never lets source confidence auto-pick a different movie', () => {
    const poppyHill = {
      title: { romaji: 'Coquelicot-zaka kara', english: 'From Up on Poppy Hill' },
      format: 'MOVIE',
      episodes: 1,
      duration: 91,
      startDate: { year: 2011 },
    } as never
    const correct = named('From.Up.on.Poppy.Hill.2011.1080p.BluRay.x265.mkv', {
      __accuracy: 'high',
      behaviorHints: {
        filename: 'From.Up.on.Poppy.Hill.2011.1080p.BluRay.x265.mkv',
        videoSize: 2_400_000_000,
      },
    })
    const wrong = named('Castle.in.the.Sky.1986.2160p.BluRay.x265.mkv', {
      __accuracy: 'high',
      behaviorHints: {
        filename: 'Castle.in.the.Sky.1986.2160p.BluRay.x265.mkv',
        videoSize: 8_000_000_000,
      },
    })
    const r = refineStreams(poppyHill, [correct, wrong] as never)

    expect(r.kept).toEqual([expect.objectContaining({
      behaviorHints: expect.objectContaining({ filename: expect.stringContaining('Poppy.Hill') }),
    })])
    expect(r.rejected).toEqual([expect.objectContaining({ reason: 'title-mismatch' })])
    expect(pickBest(r.kept, 'any')?.behaviorHints?.filename).toContain('Poppy.Hill')
  })

  it('rejects an explicit wrong season even when the source marks the row id-verified', () => {
    const r = refineStreams(media, [
      named('[Group] Dr. Stone Season 2 - 01 (1080p)', {
        __accuracy: 'high',
        behaviorHints: { filename: '[Group] Dr. Stone Season 2 - 01 (1080p).mkv', videoSize: 800_000_000 },
      }),
    ] as never)
    expect(r.kept).toHaveLength(0)
    expect(r.rejected[0]?.reason).toBe('wrong-franchise-season')
  })

  it('still applies physical size checks to an id-verified torrent', () => {
    const r = refineStreams(media, [
      named('氷菓子 - 01', {
        __accuracy: 'high',
        behaviorHints: { filename: '氷菓子 - 01.mkv', videoSize: 5_000_000 },
      }),
    ] as never)
    expect(r.kept).toHaveLength(0)
    expect(r.rejected[0]?.reason).toBe('implausibly-small')
  })

  it('reports each rejected row once, not once per duplicate', () => {
    const dupe = { url: 'https://host/same', behaviorHints: { filename: '[Group] Unrelated Show S01E01' } }
    const r = refineStreams(media, [
      named('[SubsPlease] Dr STONE S04E25 1080p'),
      dupe,
      { ...dupe },
    ] as never)
    expect(r.rejected).toHaveLength(1)
  })

  it('marks a multi-file batch while retaining its distinct file routes', () => {
    const pack = (n: number) => ({ infoHash: 'deadbeef', behaviorHints: { filename: `Dr Stone S01E${n} 1080p` } })
    const r = refineStreams(media, [pack(1), pack(2), pack(3)] as never)
    expect(r.kept).toHaveLength(3)
    expect(r.kept.every((stream) => stream.__batch)).toBe(true)
    expect(new Set(r.kept.map((stream) => stream.__candidate?.releaseId))).toHaveLength(1)
    expect(new Set(r.kept.map((stream) => stream.__candidate?.routeId))).toHaveLength(3)
  })

  // Reported: "One Piece Episode 1 chooses One Piece Fan Letter or one of the other OVAs."
  // Title-searching sources answer a query for a long-running series with its whole family of
  // spin-offs, all of which carry the base title in full. Nothing downstream could tell them
  // apart — the season verifier sees a matching episode 1, the ranker sees a modern well-seeded
  // 1080p release against a 1999 one — so the spin-off won the auto-pick.
  const onePiece = {
    title: { romaji: 'One Piece', english: 'One Piece' },
    format: 'TV',
    episodes: 1122,
    duration: 24,
    startDate: { year: 1999 },
  } as never

  it('keeps a season-local SxxExx upload of a long sequel season', () => {
    const sequel = {
      title: { romaji: 'Example Shark Season 2', english: 'Little Example Shark Season 2' },
      format: 'TV_SHORT',
      episodes: 72,
      duration: 3,
      startDate: { year: 2025 },
    } as never
    const r = refineStreams(sequel, [named('Example Shark S02E05 1080p WEB-DL.mkv')] as never)
    expect(r.rejected).toEqual([])
    expect(r.kept).toHaveLength(1)
  })

  it('keeps only the main series for a long-running series episode 1', () => {
    const r = refineStreams(onePiece, [
      named('[SubsPlease] One Piece Fan Letter - 01 (1080p) [ABCD1234].mkv', {
        behaviorHints: { filename: '[SubsPlease] One Piece Fan Letter - 01 (1080p) [ABCD1234].mkv', videoSize: 1_400_000_000 },
      }),
      named('[Erai-raws] One Piece - 001 [1080p][Multiple Subtitle][ENG][POR-BR].mkv', {
        behaviorHints: { filename: '[Erai-raws] One Piece - 001 [1080p][Multiple Subtitle][ENG][POR-BR].mkv', videoSize: 1_100_000_000 },
      }),
      named('One Piece Episode of Luffy - 01 [1080p].mkv', {
        behaviorHints: { filename: 'One Piece Episode of Luffy - 01 [1080p].mkv', videoSize: 1_300_000_000 },
      }),
    ] as never)

    expect(r.kept.map((s) => s.behaviorHints?.filename)).toEqual([
      '[Erai-raws] One Piece - 001 [1080p][Multiple Subtitle][ENG][POR-BR].mkv',
    ])
    expect(r.rejected.map((x) => x.reason)).toEqual(['title-mismatch', 'title-mismatch'])
  })

  it('the auto-pick lands on the main series, not the better-seeded spin-off', () => {
    const rows = [
      named('[SubsPlease] One Piece Fan Letter - 01 (1080p) [ABCD1234].mkv', {
        title: '[SubsPlease] One Piece Fan Letter - 01 (1080p)\n👤 4210 💾 1.40 GB',
        behaviorHints: { filename: '[SubsPlease] One Piece Fan Letter - 01 (1080p) [ABCD1234].mkv', videoSize: 1_400_000_000 },
      }),
      named('[Erai-raws] One Piece - 001 [480p].mkv', {
        title: '[Erai-raws] One Piece - 001 [480p]\n👤 31 💾 0.35 GB',
        behaviorHints: { filename: '[Erai-raws] One Piece - 001 [480p].mkv', videoSize: 350_000_000 },
      }),
    ] as never
    // Unfiltered, the spin-off wins on resolution and seeders.
    expect(pickBest(rows, 'any')?.behaviorHints?.filename)
      .toBe('[SubsPlease] One Piece Fan Letter - 01 (1080p) [ABCD1234].mkv')
    // Through the title gate, only the requested series is auto-playable.
    expect(pickBest(refineStreams(onePiece, rows).kept, 'any')?.behaviorHints?.filename)
      .toBe('[Erai-raws] One Piece - 001 [480p].mkv')
  })

  it('keeps the spin-off when the spin-off IS what was requested', () => {
    const fanLetter = {
      title: { romaji: 'One Piece Fan Letter', english: 'One Piece Fan Letter' },
      format: 'SPECIAL',
      episodes: 1,
      duration: 24,
      startDate: { year: 2024 },
    } as never
    const r = refineStreams(fanLetter, [
      named('[SubsPlease] One Piece Fan Letter - 01 (1080p) [ABCD1234].mkv', {
        behaviorHints: { filename: '[SubsPlease] One Piece Fan Letter - 01 (1080p) [ABCD1234].mkv', videoSize: 1_400_000_000 },
      }),
    ] as never)
    expect(r.kept).toHaveLength(1)
    expect(r.rejected).toHaveLength(0)
  })

  it('keeps only the requested arc of a long-running detective series', () => {
    const conan = {
      title: { romaji: 'Meitantei Conan', english: 'Detective Conan' },
      format: 'TV',
      episodes: 1150,
      duration: 24,
      startDate: { year: 1996 },
    } as never
    const r = refineStreams(conan, [
      named('[Group] Detective Conan The Culprit Hanzawa - 01 [1080p].mkv', {
        behaviorHints: { filename: '[Group] Detective Conan The Culprit Hanzawa - 01 [1080p].mkv', videoSize: 1_400_000_000 },
      }),
      named('[Group] Meitantei Conan - 0001 [1080p].mkv', {
        behaviorHints: { filename: '[Group] Meitantei Conan - 0001 [1080p].mkv', videoSize: 900_000_000 },
      }),
      named('Meitantei Conan Zero no Tea Time - 01 (1080p).mkv', {
        behaviorHints: { filename: 'Meitantei Conan Zero no Tea Time - 01 (1080p).mkv', videoSize: 1_200_000_000 },
      }),
    ] as never)
    expect(r.kept.map((s) => s.behaviorHints?.filename)).toEqual(['[Group] Meitantei Conan - 0001 [1080p].mkv'])
  })

  it('keeps only the requested entry of a long-running shounen franchise', () => {
    const dbSuper = {
      title: { romaji: 'Dragon Ball Super', english: 'Dragon Ball Super' },
      format: 'TV',
      episodes: 131,
      duration: 24,
      startDate: { year: 2015 },
    } as never
    const r = refineStreams(dbSuper, [
      named('[Group] Dragon Ball Super Super Hero - 01 [1080p].mkv', {
        behaviorHints: { filename: '[Group] Dragon Ball Super Super Hero - 01 [1080p].mkv', videoSize: 1_400_000_000 },
      }),
      named('[Group] Dragon Ball Super - 001 [1080p][Multiple Subtitle].mkv', {
        behaviorHints: { filename: '[Group] Dragon Ball Super - 001 [1080p][Multiple Subtitle].mkv', videoSize: 1_000_000_000 },
      }),
      named('Dragon Ball Super Broly - 01 (BD 1080p).mkv', {
        behaviorHints: { filename: 'Dragon Ball Super Broly - 01 (BD 1080p).mkv', videoSize: 3_000_000_000 },
      }),
    ] as never)
    expect(r.kept.map((s) => s.behaviorHints?.filename))
      .toEqual(['[Group] Dragon Ball Super - 001 [1080p][Multiple Subtitle].mkv'])
  })

  it('marks same-hash addon rows as a pack before applying the standalone-movie rule', () => {
    const pack = (url: string) => ({
      url,
      infoHash: 'masamune-pack',
      behaviorHints: { filename: '[smol] Dr Stone (BD 1080p HEVC Opus)' },
    })
    const r = refineStreams(media, [pack('https://host/ep1'), pack('https://host/ep2')] as never)
    expect(r.kept).toHaveLength(2)
    expect(r.kept.every((stream) => stream.__batch)).toBe(true)
    expect(new Set(r.kept.map((stream) => stream.__candidate?.releaseId))).toHaveLength(1)
    expect(new Set(r.kept.map((stream) => stream.__candidate?.routeId))).toHaveLength(2)
    expect(r.rejected).toHaveLength(0)
  })
})

describe('refineStreams (trailer packs)', () => {
  const film = { title: { romaji: 'Example Film', english: 'Example Film' }, format: 'MOVIE', episodes: 1, duration: 148, startDate: { year: 2026 } } as never
  it('rejects a correct-year 4K trailer pack that only marks the trailer on its filename', () => {
    const r = refineStreams(film, [
      named('Example.Film.2026.2160p.WEB-DL.mkv'),
      named('Example.Film.2026.TLR-2.2160p.WEB-DL.HEVC.10bit.DTS-HD.MA.AC3.mkv'),
    ] as never)
    expect(r.kept).toHaveLength(1)
    expect(r.rejected).toEqual([expect.objectContaining({ reason: 'episode-extra' })])
  })
  it('rejects a trailer marked only in the add-on description', () => {
    const r = refineStreams(film, [
      { url: 'https://host/a', title: 'Example Film (2026)', description: 'Example Film (2026)\n📄 ExampleFilm_TLR-2_3840x1608.mkv' },
    ] as never)
    expect(r.kept).toHaveLength(0)
    expect(r.rejected).toEqual([expect.objectContaining({ reason: 'episode-extra' })])
  })
})

describe('the native title in the wanted list', () => {
  it('matches a release in the native script without letting a Latin word inside it stand alone', () => {
    const film = {
      id: 1, type: 'ANIME', format: 'MOVIE', episodes: 1,
      title: { romaji: 'Example Gekijouban', english: 'Example the Movie', native: '劇場版 EXAMPLE -エグザンプル-', userPreferred: 'Example Gekijouban' },
      synonyms: [],
    } as any
    const series = { ...film, format: 'TV', episodes: 12, title: { romaji: 'Gachiakuta', english: 'Gachiakuta', native: 'ガチアクタ', userPreferred: 'Gachiakuta' } }
    expect(refineStreams(film, [{ behaviorHints: { filename: 'Example -  182 1080p BluRay x265-Group.mkv' } }]).kept).toHaveLength(0)
    expect(refineStreams(series, [{ behaviorHints: { filename: '[Group] ガチアクタ #01 [1080p].mkv' } }]).kept).toHaveLength(1)
  })
})

describe('refineStreams (a not-yet-released film answered by an older film of its franchise)', () => {
  // "Dune: Part Three" (2026). Sources asked for it also hand back the 1984 film and Part Two.
  const film = {
    id: -1, catalog: { provider: 'tmdb', type: 'movie', id: '123' }, type: 'MOVIE', format: 'MOVIE', episodes: 1, duration: 165,
    title: { romaji: 'Dune: Part Three', english: 'Dune: Part Three' }, startDate: { year: 2026 }, releaseDate: '2026-12-18',
  }

  it('rejects both older films, the one with no year in its name too', () => {
    const r = refineStreams(film as never, [
      // Told by its year.
      named('Dune.1984.2160p.UHD.BluRay.REMUX.HDR.HEVC.DTS-HD.MA.TrueHD.Atmos7.1-GROUP.mkv'),
      // Told by nothing but its title being the start of the requested one.
      named('Dune.2160p.UHD.BluRay.REMUX.mkv'),
      named('Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.H.264-GROUP.mkv'),
    ] as never)
    expect(r.kept).toHaveLength(0)
    expect(r.rejected.map((rejection) => rejection.reason)).toEqual(['title-mismatch', 'other-production', 'title-mismatch'])
  })

  it('keeps the film itself, however its name is written', () => {
    const r = refineStreams(film as never, [
      named('Dune.Part.Three.2026.1080p.WEB-DL.DDP5.1.H.264-GROUP.mkv'),
      named('Dune Part Three 1080p WEB-DL.mkv'),
      named('Dune.2026.2160p.UHD.BluRay.mkv'),
      named('Dune Part 3 1080p WEB-DL.mkv'),
    ] as never)
    expect(r.kept).toHaveLength(4)
    expect(r.rejected).toHaveLength(0)
  })

  it('still tells an older film by its year when the record carries only a release date', () => {
    const dated = { ...film, startDate: undefined }
    expect(refineStreams(dated as never, [named('Dune.1984.1080p.BluRay.x264-GROUP.mkv')] as never).kept).toHaveLength(0)
  })

  it('keeps a series’ own shorthand', () => {
    const series = {
      title: { romaji: 'Dr. Stone: Science Future', english: 'Dr. Stone: Science Future' },
      format: 'TV', episodes: 24, duration: 24, startDate: { year: 2025 },
    } as never
    const r = refineStreams(series, [named('[SubsPlease] Dr STONE S04E25 NF WEB-DL 1080p HEVC x265')] as never)
    expect(r.kept).toHaveLength(1)
    expect(r.rejected).toHaveLength(0)
  })
})
