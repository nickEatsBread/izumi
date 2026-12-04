<div align="center">
  <a name="readme-top"></a>

  <!-- The #gh-*-mode-only suffixes follow GitHub's theme setting; <picture> follows the OS instead. -->
  <img src="brand/svg/izumi-lockup-color-light.svg#gh-light-mode-only" alt="izumi" width="320">
  <img src="brand/svg/izumi-lockup-color-dark.svg#gh-dark-mode-only" alt="izumi" width="320">

### Your anime, your library, your sources.

A native anime library manager for browsing, tracking, and playing from the sources you choose.

<!-- MANPAGE: BEGIN EXCLUDED SECTION -->
[![Windows](https://img.shields.io/badge/Windows-.exe-0078D6?style=for-the-badge)][exe]
[![Steam Deck](https://img.shields.io/badge/Steam%20Deck-installer-1b2838?style=for-the-badge&logo=steamdeck&logoColor=white)][deck]
[![MacOS](https://img.shields.io/badge/macOS-.dmg-000000?style=for-the-badge&logo=apple&logoColor=white)][dmg]
[![Android](https://img.shields.io/badge/Android-.apk-3DDC84?style=for-the-badge&logo=android&logoColor=white)][apkf]
[![All versions](https://img.shields.io/badge/-All_Versions-lightgrey.svg?style=for-the-badge)](https://github.com/nickEatsBread/izumi/releases)
<!-- MANPAGE: END EXCLUDED SECTION -->

[Features](#features) · [Supported sources](#supported-sources) · [Install](#install) · [Development](#development)
</div>

<br>

<p align="center">
  <img width="100%" alt="izumi app preview" src="https://github.com/user-attachments/assets/665d0f1a-8360-4386-9d22-f9159fc1f1ac" />
</p>

> [!IMPORTANT]
> This application **does not host, distribute, or provide media content**.
>
> izumi is intended solely as a **personal media library manager** for organizing, tracking, and playing content that you **legally own**. Users are responsible for ensuring that all media content used with this application has been **legally** obtained and that its use complies with all applicable **copyright laws**.

## Features

Runs on Windows, macOS, Linux, Steam Deck and Android, including Android TV.

### Library and tracking

- **Browse** — airing schedule, search with filters, and detail pages with trailers, relations and per-episode cards.
- **Tracking** — connect AniList, MyAnimeList, Kitsu, SIMKL or Trakt, or follow a read-only AniList username. Progress syncs back as you watch, and incognito mode keeps a session off your lists.
- **Profiles** — optional profiles with their own watch history, avatar, viewing limits and PIN.
- **Episode discussions** — read and join each episode's discussion without leaving the app.

### Playback

- **Native player** — libmpv embedded in the main window, with overlay controls, seek-bar thumbnails, chapters, audio and subtitle menus, and full controller and d-pad navigation.
- **Skipping** — openings, endings and recaps from AniSkip and IntroDB, skipped automatically or on a prompt.
- **Subtitles** — search OpenSubtitles, SubDL and Jimaku from the player, and restyle subtitles with presets.
- **Picture quality** — presets from a light default up to shader upscaling.
- **Downloads** — save episodes to watch offline, or follow a show and have new episodes downloaded automatically.
- **Casting** — send playback to Chromecast, DLNA and Roku devices from the desktop app.

### Together and across devices

- **Watch Together** — host or join a room with synchronized playback. Everyone resolves their own source while the host controls play, pause and seeking.
- **Sync** — keep your library and sources in step across devices through your own Cloudflare Worker, or peer to peer over your network with an encrypted relay as the fallback. See [library storage and sync](docs/LIBRARY_STORAGE.md).
- **Steam Deck** — a Flatpak build that runs in Game Mode with full controller navigation.
- **Discord Rich Presence** — show what you're watching, or turn it off (desktop).

### Make it yours

- **Store** — browse sources, themes, plugins and packs from izumi's stores or any store you add. Nothing is installed until you choose it.
- **Themes** restyle the app, **plugins** add features (beta), and **packs** set izumi up with sources, a theme and a startup video from one link.
- **Settings** — interface (UI scale, episode layout), sources, extensions, network, accounts and downloads.

## Supported sources

izumi comes with no sources installed. Add the ones you use in **Settings → Sources**.

<table>
  <thead>
    <tr>
      <th>Add-ons and extensions</th>
      <th>Tracking</th>
      <th>Subtitles</th>
      <th>Playback</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><img src="https://www.google.com/s2/favicons?domain=stremio.com&sz=32" width="16" height="16"> Stremio add-ons</td>
      <td><img src="https://www.google.com/s2/favicons?domain=anilist.co&sz=32" width="16" height="16"> AniList</td>
      <td><img src="https://github.com/opensubtitles.png?size=32" width="16" height="16"> OpenSubtitles</td>
      <td>🌐 Direct HTTP, HLS and DASH streams</td>
    </tr>
    <tr>
      <td><img src="https://www.google.com/s2/favicons?domain=nuvio.tv&sz=32" width="16" height="16"> <a href="docs/nuvio-omni-sources.md">Nuvio providers</a> and <a href="docs/nuvio-account.md">account</a></td>
      <td><img src="https://www.google.com/s2/favicons?domain=myanimelist.net&sz=32" width="16" height="16"> MyAnimeList</td>
      <td><img src="https://www.google.com/s2/favicons?domain=subdl.com&sz=32" width="16" height="16"> SubDL</td>
      <td>☁️ Debrid services</td>
    </tr>
    <tr>
      <td><img src="https://www.google.com/s2/favicons?domain=aniyomi.org&sz=32" width="16" height="16"> Aniyomi / Mihon extensions</td>
      <td><img src="https://www.google.com/s2/favicons?domain=kitsu.io&sz=32" width="16" height="16"> Kitsu</td>
      <td><img src="https://jimaku.cc/favicon.ico" width="16" height="16"> Jimaku</td>
      <td>🧲 Built-in torrent engine</td>
    </tr>
    <tr>
      <td><img src="https://github.com/miru-project.png?size=32" width="16" height="16"> Miru extensions</td>
      <td><img src="https://www.google.com/s2/favicons?domain=simkl.com&sz=32" width="16" height="16"> SIMKL</td>
      <td><img src="https://www.google.com/s2/favicons?domain=stremio.com&sz=32" width="16" height="16"> Stremio subtitle add-ons</td>
      <td>📁 Local files</td>
    </tr>
    <tr>
      <td><img src="https://seanime.app/favicon.ico" width="16" height="16"> Seanime providers</td>
      <td><img src="https://www.google.com/s2/favicons?domain=trakt.tv&sz=32" width="16" height="16"> Trakt</td>
      <td></td>
      <td></td>
    </tr>
    <tr>
      <td><img src="brand/svg/izumi-mark-color.svg" width="16" height="16"> izumi sources (<code>.izumi-ext</code>)</td>
      <td></td>
      <td></td>
      <td></td>
    </tr>
    <tr>
      <td>📡 Torrent RSS and Torznab feeds</td>
      <td></td>
      <td></td>
      <td></td>
    </tr>
  </tbody>
</table>

## Install

izumi tells you when an update is ready. Grab your platform below, or browse every file on the [**Releases**](https://github.com/nickEatsBread/izumi/releases/latest) page.

| Windows | macOS | Linux | Android | Steam Deck |
|---|---|---|---|---|
| [`.exe`][exe] | [`.dmg`][dmg] | [`.AppImage`][app] | [`.apk` full][apkf] | [installer][deck] |
| [`.msi`][msi] | | [`.deb`][deb] [`.rpm`][rpm] | [`.apk` lite][apkl] | [`.flatpakref`][deckref] |

izumi is in active development, so expect changes and the occasional rough edge. Please report problems on [GitHub Issues](https://github.com/nickEatsBread/izumi/issues).

[exe]: https://izumi.watch/download#windows
[msi]: https://izumi.watch/download#windows
[dmg]: https://izumi.watch/download#macos
[app]: https://izumi.watch/download#linux
[deb]: https://izumi.watch/download#linux
[rpm]: https://izumi.watch/download#linux
[apkf]: https://izumi.watch/download#android
[apkl]: https://izumi.watch/download#android
[deck]: https://flatpak.izumi.watch/install.desktop
[deckref]: https://flatpak.izumi.watch/stable/com.nicho.izumi.flatpakref

## Development

### Prerequisites

- **Node.js** 24 (matching CI) and **npm**
- **Rust** (stable) + the [Tauri v2 system prerequisites](https://tauri.app/start/prerequisites/)
- **libmpv** available to the Rust linker
  - **Windows:** provide `mpv.lib` (generate it from a `libmpv-2.dll` import) and ensure
    `libmpv-2.dll` is on `PATH` / next to the binary at runtime.
  - **Linux / Steam Deck:** install the distro `mpv` / `libmpv-dev` package.

### Run and build

```sh
npm install
npm run dev:app
```

```sh
npm run tauri build
```

Tests, checks and the pull request flow are in [CONTRIBUTING.md](CONTRIBUTING.md).

### Make themes, plugins and sources

- **Themes** are JSON packages that restyle izumi without running code. Build one with the
  [theme guide](https://github.com/nickEatsBread/izumi-themes/blob/main/docs/building-a-theme.md) and
  submit it to [izumi-themes](https://github.com/nickEatsBread/izumi-themes#submitting-a-theme).
- **Plugins** add features and run in izumi's plugin sandbox (beta), **sources** are packaged as
  signed `.izumi-ext` files, and **packs** set izumi up with sources, a theme and a startup video in
  one link. Build them with the
  [plugin](https://github.com/nickEatsBread/izumi-plugins/blob/main/docs/building-a-plugin.md),
  [source](https://github.com/nickEatsBread/izumi-plugins/blob/main/docs/building-a-source.md) and
  [pack](https://github.com/nickEatsBread/izumi-plugins/blob/main/docs/building-a-pack.md) guides and
  submit them to [izumi-plugins](https://github.com/nickEatsBread/izumi-plugins), or
  [run a marketplace of your own](https://github.com/nickEatsBread/izumi-plugins/blob/main/docs/running-a-marketplace.md).
- How the client handles them: [plugins, sources, packs and stores](docs/PLUGINS.md) and [themes](docs/THEMES.md).

## License

[GPL-3.0-or-later](LICENSE) © izumi contributors.

izumi embeds **libmpv** (mpv, **LGPL-2.1-or-later**) as a replaceable dynamic library. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
