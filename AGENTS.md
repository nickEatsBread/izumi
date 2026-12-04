# Repository boundaries

- This repository contains the desktop/mobile izumi client and its Cloudflare Worker.
- The Samsung Tizen TV application is maintained in the separate sibling repository
  (`izumiCompanion`, checked out next to this one as `../izumiCompanion`).
- Do not recreate or edit a `tizen-companion/` directory in this repository. When a protocol change
  affects both clients, make the TV-side change in the standalone repository and commit each
  repository independently.
- Build and physical-TV deployment instructions live in the standalone repository's `AGENTS.md`.
- Themes are published in `nickEatsBread/izumi-themes`, and plugins, packaged sources and packs in
  `nickEatsBread/izumi-plugins` (izumi's own plugins too, such as Jump to a moment). Their validators
  copy `src/lib/themes/`, `src/lib/plugins/manifest.ts`, `src-tauri/src/extension_package.rs` and
  `src/lib/packs/format.ts`: a format change here needs the matching change there (see
  `docs/PLUGINS.md`). Do not add plugin code to this repository; theme, plugin, source and pack
  authors are pointed to those repositories.

# Documentation

- Put research, audit, and implementation notes in `docs/`, not the repository root.
- Keep repository entry points and policies (README, CONTRIBUTING, RELEASING, AGENTS, and third-party notices) in the root.

# Source wording

- Use generic source wording in new repository text, user-facing errors, release notes,
  and commit messages. Do not name upstream stream sources or include their endpoints.

# Building and checking

- Setup and the pre-PR checks (`npm run check`, `npm test`, `cargo check` in `src-tauri`) are in
  `CONTRIBUTING.md`.
- Run the desktop app with `npm run dev:app`. It uses a separate dev identifier, so it never shares
  data, the single-instance lock or the `izumi://` handler with an installed release.
  `npm run dev:reset` clears only that dev data.
- `npm run check` and `npm test` compile the translations first through their `pre` scripts. Calling
  `npx vitest` or `npx svelte-check` directly skips that. In a fresh checkout or worktree, run
  `npx svelte-kit sync` and `npm run paraglide` first, or expect missing-module errors.
- On Windows, the Rust test binary needs `libmpv-2.dll` on `PATH`.

# Generated files

- Editing `cloudflare-sync-worker/src` needs `npm run cloudflare:bundle`, with the bundle committed
  in the same change. CI fails on a stale bundle, but a bare vitest run does not notice.
- The Worker shares resolver code with `src/lib/stremio/` (for example `debrid/`). After changing
  shared files, run `node scripts/generate-cloudflare-resolver-core.mjs`, then
  `npm run cloudflare:bundle`, and commit both outputs.
- User-facing strings go in both `messages/en.json` and `messages/ja.json`, then run
  `npm run i18n:check`. `src/lib/paraglide/` is generated: do not edit or commit it.

# Conventions

- Branch names: `feat/`, `fix/` or `chore/` plus kebab-case. Commit subjects follow Conventional
  Commits (`fix(search): …`).
- Releases bump the patch version unless the maintainer asks otherwise. Use the version bump
  workflow described in `RELEASING.md`, which keeps every manifest in step.
- Tests and fixtures use made-up titles, file names and hosts. Never real anime or film titles or
  third-party endpoints, and never special-case a real title in matching logic.
- izumi ships with no sources or add-ons installed. Do not add defaults.
- Playback stays in the one app window: mpv draws behind a transparent area of the webview. Do not
  open a second window for the player.
- Themes may restyle the app but never recolour, hide or replace the izumi logo.
