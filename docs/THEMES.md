# Installable themes

Settings → Themes opens the community catalog at [izumi-themes](https://github.com/nickEatsBread/izumi-themes). Users can browse, search, inspect a theme, preview it on their client, and install it. **Add theme** opens a dialog: a public HTTPS package or release descriptor (including GitHub file links), one or more JSON files, or a folder of packages. Theme Studio exports are accepted. The catalog repository link is in that dialog.

The Theme Studio button inside Themes opens the live design editor. Themes is the single settings-menu entry for browsing and customizing themes; the editor remains directly searchable.

The shipped appearance remains the default. Community packages live in the [izumi-themes](https://github.com/nickEatsBread/izumi-themes) catalog; the client does not ship them. Installing a theme is an explicit choice. No appearance update is applied automatically.

## Theme API coverage

The client renders theme API 1, 2, 3, 4, 5, 6, 7, 8 and 9 (`SUPPORTED_THEME_APIS` in `src/lib/themes/packages.ts`). API 1 is the original key set and stays valid unchanged; a package declares `themeApi: 2` to use the additions below (bottom bar, slide indicator, section headings, series tabs, docked watch layout, phone overrides), `themeApi: 3` for stylesheets, fonts, template parts, airing and slide fields and the text wordmark (see "Theme API 3"), and `themeApi: 4` for the phone root size, scroll chrome, series header buttons, fact selection, names and formats, the Information section, the synopsis control, countdown formats and placement, the actions-row lead, ten display fields, the full-resolution poster, the hero's slide count, pool and cross-fade, header shortcuts that repeat a bottom-bar tab, artwork on profile-header buttons, the tabbed grid's opening tab, the portrait series header and its cover fallback, the phone series bar's Home link, logo and solid point, per-episode download buttons, where the season row opens, the series progress row, the folding actions row, the studio button, plain status words and aired episode counts, recommendations among the relations, the kind of title, the hero's artwork choice and the Continue Watching empty state (see "Theme API 4"), and `themeApi: 5` for the ranked-list card, the star, chevron, captions, mic and list icons, the 3:4 artwork shape, 8 px template text, arrow paging, row titles and the worded air date (see "Theme API 5"), and `themeApi: 6` for the TV variant, the freshness badge, artwork on card templates, the Suggested tab name, the player's seek buttons, time readout, episode title line, paused summary and whole-window layout, the expanding card preview and the muted trailers over the hero and the series art (see "Theme API 6"), `themeApi: 7` for the drawer navigation and the player's Audio and Subtitles words, age rating card, framing button and end time (see "Theme API 7"), `themeApi: 8` for the loading screens, the schedule entry template and theme screens (see "Theme API 8"), and `themeApi: 9` for the player popups' row size and close-on-select and for theme settings the viewer changes (see "Theme API 9"). The validator gates keys by the declared API, so an API 1 package cannot carry API 2 chrome past an older client. A package newer than the client is refused with a clear message and listed in the gallery as "Needs a newer izumi". Markup hooks and state attributes are not gated: an older client simply never renders the new ones.

Coverage chips in Theme Studio (`Home`, `Shell`, `Details`, `Player`, or `Full`) reflect the slots a draft actually uses.

### Appearance

Semantic colors, font family and scale, corner radius, backdrop and glass effects.

### Chrome

- Information density: `compact`, `comfortable`, or `large`.
- Hide poster titles (`hideCardLabels`).
- True black canvas on dark palettes (`trueBlack`).
- Navigation placement: side rail, top bar, bottom bar, or (API 7) a drawer. Phones keep the bottom bar; Android TV keeps the side rail unless the TV block asks for the top bar (API 6). Destination order stays in Settings → Navigation.
- Compact shell padding.
- Bottom bar styling (API 2, `shell.bottomNav`): flush bar, floating card or centred pill; labels always, on the active tab or never; a tonal pill, top line or dot as the active marker; height, icon size, radius, colours, blur, border and whether the bar hides while scrolling. `BottomNav.svelte` renders it and `src/lib/theme.ts` publishes `--theme-bottom-nav` so the page reserves the right space.
- Top bar (API 3, `shell.top`): destination names as text links or with icons (`labels`), an inline search field in the centre or at the end (`search`), a menu drawer (`menu: "drawer"`) or a menu pinned as a labelled panel down the left under the bar (`menu: "side"`, `sideWidth` 200–320 px, default 260: the page moves over for it on windows from 1100 px, the menu button folds it away, narrower windows get the drawer, and it hides while a video plays), a centred brand (`brand`) and a Categories menu after the destinations (`categories: true`) with Browse all, Release calendar and the catalog's genres, each opening search. The bar is the frameless titlebar's 2rem band over a 2.75rem row of controls; a stylesheet sets the row's height with the custom property `--theme-top-row` on `:scope` (for example `:scope { --theme-top-row: 64px }`), and the page under the bar, the pinned side menu and the docked player follow it (`--theme-top-bar` is the whole bar). Older clients ignore it and keep their 2.75rem row.
- Handheld controls (API 3): `shell.top.bumpers: true` turns the top bar's destinations into tabs that L1/R1 switch (no wrap), with the bumper glyphs at either end; L2/R2 step the page's own tabs (series sections, Library sections, Schedule days, and any strip marked `data-page-tabs`), Start opens the menu drawer and View opens search. With a pad in use the bar's controls leave the d-pad order, and the drawer reaches every destination and Settings. `shell.hints: true` adds the controller button-hint bar along the bottom: what A, X, B, the page-tab triggers and the menu button do for the focused element, in the connected pad's printed labels (Steam Deck, Xbox, PlayStation or Nintendo). It shows after pad input in Game or controller mode, hides on the next touch or mouse move, and the page keeps its height free while it shows.

### Home

- Hero: visibility, desktop/mobile height, rotation interval, rank badge visibility, an optional badge template and an optional entire hero template.
- Slide indicator (API 2, `hero.indicator`): filled bars, dots, pills, an "n / N" counter or none, at the start, centre or end, in a theme colour. One snippet in `Hero.svelte` serves the built-in desktop and phone layouts and custom templates; without it each layout keeps its own default (timed bars on desktop, dots on a phone).
- Hero actions: a hero template's `list` action opens the list editor for the slide's title, over Home (the same editor as the series page's list button, read from this device's tracking, the AniList entry and the other connected trackers); a title without an AniList identity gets this device's Save sheet, as its series page offers. API 4 adds the slide count, the pool and a cross-fade (see "Theme API 4").
- Loading: while the featured titles load, a placeholder holds the hero's place as `[data-slot="home.hero"][data-state="loading"]`, with the `data-variant` of the hero that replaces it: `template` (full width, at the template's `height`, `mobileHeight` or `scale` box), `phone` (izumi's inset card, at `mobileHeight` when set) or `desktop` (the banner, at `height` when set); the other catalogs' Homes name the same variants but keep izumi's banner box for all three. It holds `.skeloader` shimmer blocks, so a stylesheet can size it like its own hero (it is `aria-hidden`; a hidden hero has none). While a row loads, its placeholder cards are `.skeloader` blocks with `data-part="row.skeleton"` inside `row.track` (on another catalog's first load, inside `row.pending` placeholder rows with `data-state="loading"`): 2:3 posters, or 16:9 cards on Continue Watching; a tabbed grid's placeholder posters carry the part too, inside `block.grid`. Style them through the hook, not the class.
- Continue Watching links to the Library (whose default list is the titles being watched, each with its resume Play) only when the theme names a `heading.viewMore` style (`text` or `arrow`) on that row itself, `rows.byId.continue` or the row's scoped id; a style in `rows.defaults` never adds the link, and izumi's own Home shows none.
- Wide hero (API 3): `hero.scale: "wide"` sizes a hero template as the 16:9 artwork box instead of a viewport height. `hero.bleed` (0–480 px) applies only together with `scale: "wide"` (the client ignores it under `viewport` or `banner`) and runs that many pixels of the artwork's bottom under the rows that follow, with the content, arrows and markers lifted above it. Both apply on windows wider than a phone; phones keep `mobileHeight`. `hero.indicator.past: "empty"` leaves the bars of earlier slides unfilled.
- Rows: carousel or wrapping grid, card width and spacing, row spacing, artwork shape and corners (these style the default cover; a custom card template owns its own shape), heading size, and optional media-card templates.
- Focus caption (API 3, `caption: "focus"` on `rows.defaults` or a row): with a pad in use each row keeps one line under its cards for the focused card's full title and detail line (episode, episode title and time left on Continue Watching; format, season and episode count on posters), so a theme can shorten card labels without losing the full title. API 6 `captionTemplate` can draw a template there instead (see "Theme API 6").
- Section headings (API 2, `heading`): weight, uppercase, a bar/dot/underline accent and whether "View more" is text, an arrow or hidden. Home-row cards also receive `rankPosition` and a zero-padded `rank`, so a row template can number trending titles.
- Per-row overrides follow stable row identities, so reordering a row does not move its visual settings to another row. Resolution is global defaults → semantic row role → exact scoped row ID. For example, `continue` can override every Continue Watching row and `anime:continue` can target one catalog.

Home blocks — latest episodes, tabbed grid, genre chips, ranked list and profile header — and the side column are izumi features: anyone adds, configures and removes them from Edit Home (`src/lib/home/blocks.ts`, `src/lib/components/home/`). Themes style them through the block hooks listed under "Styling hooks".

Theme layout (API 3, `layout`): `home` lists the Home in order — catalog rows by role (`continue`, `recent`, `trending`, …; `hero` is the featured banner, and leaving it out hides it) and blocks with their settings (`{ "block": "ranked-list", "area": "aside", "tabs": [{ "label": "Top airing", "role": "trending" }] }`; `airing-today` lists today's episodes in airing order, with `limit` 3–20, `clock` for the date and a live clock under the heading and `more` for a link to the schedule); `asideWidth` sets the side column (240–420 px) and `asideGap` the gutter between it and the main column (0–96 px, default 32; the main rows scroll inside themselves, so their own padding never separates them from the side column); `asideStart` the main row the side column starts beside, counted after the featured banner (0–29, default 0; the rows before it span the whole width, as when a site runs its first rows edge to edge and puts its sidebar beside a later section); `nav` sets the phone bottom bar (`bottom`), the Home header icons (`top`) and Home's position on the bar (`home`); from API 4 `top` may repeat a `bottom` destination as a header shortcut (see "Theme API 4"). `mobile.layout.home` replaces the Home list on phones. A role the active catalog lacks is skipped. The layout applies while the theme is active; people turn it off, or customize a copy that becomes their own layout, in Edit Home and Settings → Navigation — their own layout is never overwritten. The featured banner is itself a Home row, so anyone can move or hide it. Imported collections are Home rows too (`collection:<id>`), but never fill a theme's slots: while a theme layout is in force, the collections a screen shows stay right after the banner.

### Cards

Optional templates for three families: `poster` (ordinary tiles), `continue` (resume cards), and `search` (search grids). A home-row `card` template still wins on that row. Search falls back to the poster family when it has no template of its own.

`cardPreview: "none"` (API 3) switches off izumi's hover popup on poster cards, for a card template that draws its own hover panel (for example a stack shown on `[data-part="card"]:hover`). `cardPreview: "expand"` (API 6) swaps the popup for a preview that grows out of the card (see "Theme API 6").

### Series page

- Page composition: stacked tabs (`stack`), a split info + episode rail (`split`), or a full-bleed overlay (`overlay`) with title, Play and synopsis on the artwork.
- Episode placement: inside the Episodes tab, a right-hand rail, or below the series info. A right-hand rail becomes a list under the info column on narrow windows. Overlay pages keep episodes below the artwork.
- Banner visibility and poster width. Overlay pages always show the banner and hide the overlapping poster.
- Optional episode-card templates (non-interactive, like poster tiles). Arrangement can be a wrapping grid or one full-width tile per row; hover can grow the tile. The cards / compact / grid control in Appearance still chooses cards vs numbers.
- Optional series-facts template (icons + text). Theme Studio can edit facts and episode cards per theme.
- Tab style (API 2, `detail.tabs`): underline, pills, an iOS-style segmented control, or a bar of equal tabs with a tinted pill behind the active one (`Tabs.svelte`).
- API 3: `factsStyle` (`table`, `cards`, `chips` or the `facts` template), `countdown` (`compact` or `long` airing countdown), `listButton` (`inline`, `full` or `hidden`), `tabs: "bottom"` (a phone tab bar that takes the bottom navigation's place), and `header`, a non-interactive template rendered under the series title on every layout (a studio chip, a score, a meta line) whatever `factsStyle` shows. `art: "keyart"` puts 16:9 key art first in every series-page header (the phone band, the overlay backdrops and the desktop banner), falling back to the banner; without it the banner comes first and key art stands in for a missing or broken one. `title: "logo"` shows the title logo instead of the text title on every layout when the title has one.
- Header art (`src/lib/detail/backdrop.ts`), the same choice on every layout and while the page loads: the banner or key art in the theme's order, retried twice before the next one takes its place. A banner never waits for key art; without one the page waits for key art at most 1.2 s from its arrival. A title with neither gets a wash of its cover's colour, never a trailer still or a blurred or stretched cover; the cover stays in the header, hidden, as `[data-part="detail.backdrop"][data-art="cover"]`, for a theme that wants it shown (API 4 `artFallback: "cover"` shows it, sharp, in the wash's place). API 4 `art: "portrait"` is key art, then the portrait poster (`posterHd`, else the largest cover), never the banner. `data-art` on `detail.banner`, `detail.backdrop` and the desktop banner's `hero.art` names what is shown: `banner`, `keyart`, `poster` (API 4 `portrait`), `wash` (the slot only), `pending` (the slot only, while the choice still waits) or `cover`.
- While the series record loads, the page is the theme's own page drawn from what the card the user tapped showed, with `data-pending` on `[data-slot="detail"]`: every hook is present (the bar and Back included), in the order the loaded page has it, and the parts the card cannot fill (a missing title, synopsis, byline or fact, Overview's Themes and Alternative titles, the episode list, relations, cast, recommendations) hold `.skeloader` placeholders inside their usual containers. The artwork painted while loading stays when the record lands. A page that fails to load or finds nothing keeps the phone bar with Back.
- API 3 composition (`detail.sections`): `tabs` lists the sections that get a tab, in order (1–5 of `overview`, `episodes`, `relations`, `characters`, `recommended`, each once). Sections left out render inside Overview after its own content, each as a titled `detail.section`; Overview always keeps a tab, unless `unlisted: "hidden"` drops everything `tabs` leaves out (Overview included) for a page whose info column already carries the facts and synopsis. `labels` renames a tab from a fixed set — Overview: `overview`, `info`, `details`, `about`, `home`; Episodes: `episodes`, `watch`; Relations: `relations`, `related`; Characters: `characters`, `cast`; Recommended: `recommended`, `more-like-this` ("More like this"), `recommendations`, `suggested` ("Suggested", API 6). `default` is the tab open on arrival. `info: "overview"` (phones, stacked and split layouts) moves the facts, countdown, release timing, genres and synopsis from above the tabs into Overview. On desktop stacked and split pages a theme that sets `sections` shows the synopsis once: the info column's short synopsis, which Overview then leaves out, or with `info: "overview"` the whole text in Overview and none in the info column (the facts stay in the info column). Without `sections` the info column keeps its short synopsis and Details holds the whole text. `mode: "stack"` drops the tab strip and renders every section in `tabs` order, then the rest, each as a titled `detail.section`. Episodes placed on a right-hand rail or below the info stay there and never take a tab. Series tabs carry `data-tab` with their section id. `detail.column: "poster"` (API 3, desktop stacked and split pages without an episode rail) turns the poster into the head of a left column (`detail.column`, `posterWidth` wide, default 248 px) holding a labelled Watch Trailer button (`detail.trailer`, which then leaves the action bar), the countdown and the facts, with the titles, actions, synopsis and sections beside it. Without the key the tabs are izumi's own: Episodes, Overview, Relations, Characters, Recommended on phones; Episodes, Relations, Cast & Crew, Recommended, Details on desktop.
- API 3 `nav: "hidden"`: the series page covers the phone's bottom navigation, like a page pushed over an app's tab bar, and the room the bar took at the bottom goes with it (bottom tabs, `tabs: "bottom"`, keep theirs).
- API 3 `continue: "card"`: a Continue card (`episode.continue`) above the episode list — the next episode's still, "Continue: Episode N" (or "Play: Episode N" before the series is started), its title and a progress line — plays what the Play button would. On phones it takes the header Play button's place once an episode has aired, while the episodes are on the page (below the header, stacked, or the Episodes tab open, or Overview when the episodes fold into it); with another tab open the header keeps its Play button. Desktop keeps both.
- API 3 episode list (`detail.episodes`):
  - `order`: `tabs` (Oldest | Newest, the default), `flip` (one toggle naming the current order: inside the theme's toolbar, or a round button in the gutter beside the list on desktop, see below) or `none` (no sort control; oldest first).
  - `toolbar`: `bar` (default) or `header`, a heading row with "Episodes" and the count (`episodes.heading`, `episodes.count`) and compact controls at the end.
  - `controls`: the controls shown inline, in order, from `sort`, `layout`, `search`, `download` and `queue`. Every control that applies but is not listed moves into the overflow menu (`episodes.more`: a popover on desktop, a sheet on phones), so a theme can rearrange the controls but not remove one; `[]` puts them all in the menu. A control applies unless the theme turned it off (`order: "none"`, `search: false`) or it cannot work there: the cards/numbers `layout` switch is phone-only and does nothing under a `grid` or `carousel` arrangement (izumi's own bar hides it there too), `download` needs a connection, and `queue` appears once the episode queue is on in Settings. Setting any of these keys (or `search: "field"`, `order: "none"`, `paging: "dropdown"`, or a list shorter than `toolbarMin`) replaces izumi's own toolbar with the theme's. `order: "flip"` on its own does not: izumi's toolbar stays, with the flip as a round button in the gutter beside the list on desktop (as before API 3), and phones keep the Oldest | Newest switch. With the theme's toolbar the flip is a toggle inside it, except beside a desktop right-hand rail, where it keeps the gutter button.
  - `search: "field"`: an always-visible filter field, filling the bar or on its own row under a heading toolbar. Every search lists number matches first ("10" finds 10, 100–109, then titles containing 10) and shows `episodes.empty` when nothing matches.
  - `paging`: `pages` (Prev/Next under the list, `episodes.pager`), `ranges` (a scrolling row of range chips above the list, `episodes.ranges`, labelled "1–50" from the printed numbers and opened on the range holding the episode the series Play button starts) or `dropdown` (a range picker in the toolbar, `episodes.range`, labelled "1 – 100"). `pageSize` sets the page or range length (12–200, default 48); `auto` uses 25, 50 or 100 for lists under 250, under 500 or longer.
  - `toolbarMin` (0–100): with fewer episodes than this the toolbar shrinks to its overflow button, so downloads and the queue stay reachable.
  - `seasons`: `chips` (with the year), `posters` (2:3 covers) or `dropdown` ("Season N" with a list): a picker above the episodes when the title is one of two or more TV, TV short or ONA seasons linked by AniList prequel/sequel relations (a film between seasons is followed but not listed), labelled "Season N" in release order. Picking one opens that title. In a `header` toolbar the dropdown takes the heading's place. Offline pages and titles without an AniList mapping show no picker.
- Every episode element (`episode`, in every layout) carries `data-state` (`watched`, `partial`, `resume`, `unwatched`, `unaired`), `data-next` on the episode the Play button opens and `data-filler` on known filler, so a stylesheet can dim watched episodes or badge the next one without a template.
- The episode overflow menu, range list, season dropdown list and an episode's right-click menu (`episodes.menu`, `data-variant` `more` / `range` / `seasons` / `context`) render outside `detail.episodes`, at the end of the page, not inside it: target them directly (for example `[data-part="episodes.menu"]`), never nested under `[data-slot="detail.episodes"]`.

### Player

Seekbar thickness and color. Skip rules, subtitle files and playback shortcuts stay in Settings. API 6 adds rewind and forward buttons, the time readout, an episode-title line, a paused summary, Restart and Next buttons and a whole-window windowed player (`player.seekButtons`, `time`, `title`, `paused`, `buttons` and `window`; see "Theme API 6"), and every player control carries a styling hook. API 7 adds the words Audio and Subtitles in place of the captions button and an age rating card as an episode opens (`player.trackButtons` and `rating`; see "Theme API 7"). API 9 sizes the options in the player's popups and can close a popup once an option is chosen (`player.menu`; see "Theme API 9").

Loading ring size: the playback ring, shown from the press to the first frame and on later stalls, is 48 px across with a 4 px stroke. A stylesheet sets both with the custom properties `--theme-player-spinner-size` and `--theme-player-spinner-stroke` on `:scope`, in screen pixels (for example `:scope { --theme-player-spinner-size: 84px; --theme-player-spinner-stroke: 4.5px }`). Game mode's native ring follows the same values (16–256 px, with the stroke at most half the size), so the page's ring and mpv's keep one size at the hand-off. Older clients ignore them.

Watch layout (API 2, `player.layout` and `player.dock`): `docked` keeps the browse chrome while watching and mounts the video in a stage of `dock.width` percent, with the episode rail beside it (`episodes: "right"`, a scrolling list of episode cards) or below it (`episodes: "below"`, a server switcher and an episode number grid, `DockEpisodes.svelte`). `dock.comments` (default `below`) renders the episode discussion inline (`CommentsPanel` with `inline`) under the stage, or after the episode grid. The stage is the transparent hole over the native video, so neither the player root nor any of its ancestors may paint a background: everything around the stage is an opaque sibling (rail, discussion panel, gutters). Picking an episode takes the Next button's route (`playEpisodeInPlayer`), so a cached same-release source continues without the picker. Fullscreen, picture-in-picture, Game mode and phones keep the full container. API 3 adds five `dock` keys. `flow: "page"` turns the watch view into a scrolling page: the video frame moves up with it, the native video follows, and every block under it keeps its natural height, so the discussion grows with its comments instead of scrolling inside a box (Windows; other desktops keep the fixed layout). Beside a side rail only the video's column scrolls (the rail keeps its own list), and that is the default there whenever the discussion sits under the video, whatever the package's API; `flow: "fixed"` keeps the discussion in its own scroller under a video that stays put. Below the video the default is `fixed`. Under a top bar the app backs the bar with the page colour while the page scrolls, so a translucent bar never shows the video passing beneath it. `maxWidth` (480–2400 px) caps the column, centred when `align` is `center`. `below` orders the blocks under the video: `toolbar` (a row of dropdowns opening upward: `server`, `episode`, `release` and `download`, chosen and ordered by `toolbar`), `info` (the poster, "Title - 12", the format and airing line and the season), `episodes` (the server switcher and number grid) and `comments`; without it the grid comes first, then the discussion unless `comments` hides it. `hide` drops player chrome the page already shows: `back` (the Back button) and `title` (the title and episode line over the video); they only apply while docked, so fullscreen keeps them. The torrent readout follows the viewer's own setting, never the theme.

How the video follows the layout: the webview is transparent over the native mpv surface, so the player root in `PlayerOverlay.svelte` is the video's frame. While the chrome is up the root measures its edges as fractions of a full-viewport probe (zoom-agnostic) into `playerStage`; the app shell turns them into physical-pixel insets (`src/lib/player/insets.ts`) and calls `player_set_inset` with all four edges. Windows moves the mpv container to that rect, macOS sets the GL view's frame and Linux (Wayland) positions and sizes the `wl_subsurface`; each keeps rendering at the surface's real pixel size, so a smaller stage changes the picture's size, never its scaling. Before the overlay has measured itself the shell uses the chrome's own extent (sidebar rail, top bar or bottom bar), which also fixes the old blank rail beside a top navigation bar: the root is inset from whichever edge `shellNav` (`src/lib/themes/runtime.ts`) says the chrome occupies.

### Phone overrides

`presentation.mobile` (API 2) carries a phone variant of the same layout: `density`, `hideCardLabels`, `trueBlack`, `hero`, `rows`, `detail`, `player` and `cards`, with the same shapes as their top-level counterparts. It applies when `isMobile` is true (the Android app and any window up to 640px) and is dropped everywhere else, so a package can lead with a poster-based featured card, narrower rows and a stacked series page on phones while keeping its desktop composition. `resolvePresentation` in `src/lib/themes/presentation.ts` merges the block one level deep per section (a phone hero keeps the shared interval; a `rows.byId` entry or card family replaces its shared counterpart whole); both the runtime store and the document chrome in `src/lib/theme.ts` read the resolved tree. `shell` is not accepted inside `mobile`: phones always use the bottom bar, and `shell.bottomNav` at the top level is what styles it. `mobile.rootSize` (API 4) is the one key that exists only inside `mobile` (see "Theme API 4").

### Theme API 3

A package declares `themeApi: 3` to use these keys. The validator refuses them on API 1/2 packages, and packages may be up to 512 KB.

- **Stylesheet (`design.css`, ≤ 128 KB).** Ordinary CSS aimed at the styling hooks (`data-slot`, `data-part`, state attributes such as `data-active`) and the theme variables. The webview parses it (CSSOM) and izumi rebuilds it from the parsed rules (`src/lib/themes/css.ts`), then scans the result and rejects it whole if anything forbidden remains. The shared policy lives in `src/lib/themes/css-policy.ts` (the catalog CI uses a copy).
  - Removed: `@import`, `@font-face`, `@page`, `@property`, `@counter-style`, `@font-feature-values`; `-webkit-app-region`, `app-region`, `behavior`, `-moz-binding`; every `url()` except `data:image/(png|jpeg|gif|webp|avif|svg+xml)` URIs up to 32 KB (base64 or percent-encoded, without quotes or parentheses inside); `image-set()`, `image()`, `src()`, `element()`, `cross-fade()` and `expression()` with or without a vendor prefix; custom properties containing a backslash; any `--izumi-safe-*` declaration. CSS escapes are decoded before the check, so escaped function names are caught too.
  - Rejected outright: a stylesheet containing `@namespace`, and one whose rebuilt text still loads anything. The install check refuses remote loads and blocked at-rules up front; the Themes page shows why an applied stylesheet was rejected.
  - Limits: 4,000 rules (keyframe frames count), nesting depth 8.
  - The stylesheet is injected last in `<head>` as plain rules, with `:scope` rewritten to `:root` outside a stylesheet's own `@scope` rules; while a protected surface is open it is wrapped in `@scope (:root) to ([data-theme-protected], [data-theme-unthemed])` instead (WebKit restyles a page about three times faster without the wrapper). Top-level `@keyframes` and `@layer` statements stay outside the wrapper; declare `@keyframes` at the top level, not inside `@media` or `@supports`.
  - Tailwind class names are not a supported target and change between releases.
  - Write longhands when a value uses `var()` and the same rule also sets one of that shorthand's parts: after `background: linear-gradient(… var(--x) …)` a following `background-clip: text` leaves the other `background-*` parts unserialisable, so the rebuilt rule loses them. `background-image: linear-gradient(… var(--x) …)` survives.
- **Fonts (`design.fonts`).** `{ ui, heading, display }`, each a bundled id: `system`, `serif`, `nunito`, `geist-mono`, `inter`, `roboto`, `poppins`, `lato`, `montserrat`, `open-sans`, `rubik`, `dm-sans`, `plus-jakarta-sans`, `outfit`, `manrope`, `figtree`, `source-sans-3`, `noto-sans`, `fira-sans`, `oswald`, `bebas-neue`, `cinzel`, `playfair-display`, `sansita`, `geist` (`src/lib/themes/font-ids.ts`). Stylesheets use `var(--ui-font)`, `var(--font-heading)` and `var(--font-display)`. Only Latin and Latin Extended files ship; other scripts fall back to the system font. Files load on first use (`src/lib/themes/fonts.ts`).
- **Template parts.** Any template node may carry `part` (`^[a-z][a-z0-9.-]{0,39}$`), rendered as `data-part`.
- **Fields.** `nextEpisode`, `slide`, `slides`, `episodesAired` (numbers) and `airingIn` (`2d 21h`), `airingCountdown` (`4 days 19 hrs 43 mins`), `genre` (the first genre alone), `ageRating` (`13+`, `17+`, `18+`, `PG`, `G`, or the catalog's certification), `audio` (`Sub | Dub`, `Subtitled`, or absent when unknown) and `timeLeft` (`21m left`, resume cards only, absent before an episode starts) (strings). The hero binds `slide`/`slides` and re-derives the countdowns on its clock. Episode templates also bind `episodeNo` (the printed number, `12`; the series-wide number when the viewer shows those), `episodeCode` (`S2 E5` when the episode metadata knows its season, else `E5`), `watched` (`Watched` once the episode is finished), `filler` (`Filler`), `rating` (out of ten with one decimal, `8.5`, released episodes only) and `episodeName` (the episode's own title: absent when it has none, where `episodeTitle` reads `Episode 12`, and while spoiler protection hides it), and from API 6 `upcoming` (`Coming Friday, October 30` for an episode that has not aired, see "Theme API 6"); `episodeNumber` still renders `E12`.
- **Conditions.** `when.field` may also name artwork (`poster`, `backdrop`, `logo`, `still`, `keyart`): the node renders when that artwork exists. Artwork that fails to load counts as absent. `when.absent: true` inverts any condition (not combinable with `atMost`), so `{ "type": "artwork", "artwork": "logo", "when": { "field": "logo" } }` beside `{ "type": "text", "field": "title", "when": { "field": "logo", "absent": true } }` shows a title logo, else the title.
- **Title extras.** `keyart` (16:9 title artwork), `logo`, `ageRating` and `audio` are looked up per title, and only when a hero, series-header or series-page option binds them (from API 6, `keyart`, `logo` and `posterHd` also when a poster, search or Continue Watching card template does): key art and logos from the title's TVDB artwork (or the TMDB/add-on backdrop and logo), the age rating from the catalog certification or MyAnimeList's rating, audio from the release schedule's dub premiere. Lookups are cached and never block the page; a hero template that shows key art or a logo waits up to 1.5 s for them. A title logo is taken in the app's language, else English, else the title's own language, else none (the title shows as text); a logo in any other language is never used. ani.zip does not say which language its TVDB logo is in, so that logo counts as the title's own; when the viewer has TMDB set up (Settings → Catalog), TMDB's logo in the app's language or English, for the title ani.zip maps there, takes its place (key art never waits for that lookup).
- **Icons.** `icon` nodes and actions may use `bookmark`, `plus`, `info` and `share` besides the fact icons. An action with an `icon` and no `text` is an icon-only button labelled for screen readers; with `text` it shows both.
- **Logo.** The izumi mark and wordmark are not themeable. They render in the app's own font and palette, draw inside a shadow root, which no stylesheet reaches, and their own box ignores a stylesheet's visibility, opacity, filter, transform, mask, clipping, blending and box decorations, so a theme can place the brand in the top bar (`shell.top.brand`) but never recolour, restyle or replace it.
- **Focus progress.** `--izumi-focus` on the focused control rises from 0 to 1 over 150 ms as it takes focus and falls back as it loses it, written from script. Tween a focus look from it (`scale: calc(1 + 0.05 * var(--izumi-focus, 0))`, an overlay's `opacity: var(--izumi-focus, 0)`) where a CSS transition would blink: the Steam Deck's WebKit drops a transition's compositor layer when it ends and can paint a frame without it.
- **Cover colour.** `--cover-rgb` (`r g b`) carries a series' catalog cover colour on each poster and search card (`card`), each ranked-list row (`block.item`) and the series page (`detail`), for per-title tints such as `-webkit-text-stroke-color: rgb(var(--cover-rgb, 255 255 255))`. Titles without one leave it unset, so always give a fallback.
- **Ambient colour.** While a theme stylesheet is applied, the home hero publishes `--hero-ambient-rgb` (`r g b`) on `<html>` from the current artwork (for AniList titles, the cover's dominant colour, since their images can't be read back). When the image can't be read the variable is cleared, so always give `var(--hero-ambient-rgb, …)` a fallback.
- **Video.** During playback `html` and `body` are forced transparent with inline `!important` and the page content is hidden the same way, so ordinary theme backgrounds never cover the video. Don't paint over the player area yourself (fixed overlays, pseudo-elements on `body`).
- **Protected surfaces and safe mode.** The Themes page, Theme Studio's panel, the install preview bar, the safe-mode banner, the update and household PIN dialogs, the picker sheet, the palette preview and the Store's trust and install dialogs carry `data-theme-protected`: theme rules can't match inside them, they read a client-owned palette (`--izumi-safe-*`, written by `src/lib/theme.ts`) and they reset inherited `visibility` and `pointer-events`. Ancestor opacity, transforms and overlays can't be undone from inside; engines without `@scope` remove the stylesheet while any of them is open. Safe mode (Ctrl/Cmd + Alt + Shift + T, or `izumi://safe-mode`, which works even while Themes is open) shows izumi's default appearance — colours, fonts, layout and no stylesheet — for the session without changing the saved theme.

### Theme API 4

A package declares `themeApi: 4` to use these keys; the validator refuses them on API 1–3 packages. They exist so a theme can match a phone app's own scale, chrome and series page where a stylesheet alone cannot (script-driven state, values that are not in the page, or elements that live in another part of the page). The markup hooks and state attributes added with them (destination ids, the scroll-chrome state, series action states, relation types, the expanded synopsis) are not gated; they are listed under "Styling hooks".

- **Phone root size (`mobile.rootSize`, 14–18 px).** Accepted only inside `mobile`, never at the top level. Every rem of izumi's phone UI follows the root font size (izumi's own is 14.5 px), so `16` puts the app on the 16 dp grid most phone apps are built on; the design's font scale still multiplies it. izumi's own screens that the theme does not restyle grow with it. The izumi mark and wordmark keep their size under every theme: they are sized from the client-owned `--izumi-safe-rem`, which a stylesheet cannot declare. `:scope` is the root (`<html>`) in both forms; `:root` and `html` match it only in the plain form, so use `:scope`; prefer this key to a `:scope { font-size }` rule, which drops the font scale and does not count towards the theme's coverage.
- **Scroll chrome (`shell.bottomNav`).** `hide: "collapse"` keeps the bottom bar in place (its labels stay in the DOM and the page keeps the bar's height) and only reports the state, for a stylesheet to fold the bar, for example into an icon-only pill. `threshold` (8–160 px, whole) is how far the page scrolls in one direction before the state flips; a change of direction starts the count again. Without it izumi's own rule applies. `idle` (0–5000 ms, whole) brings the chrome back after that long without scrolling; `0` or no value never does. Only the page's vertical scroll counts (sideways rows never move it). The state is `shown` within 8 px of the top, resets on navigation and stays `shown` while the Android mini-player is docked. It is published as `data-chrome` on `<html>` (select it as `:scope[data-chrome="hidden"]`) and as `data-state` on `nav.bottom`, also on pages that hide the bar (`detail.nav: "hidden"`), so a stylesheet can move `home.header` or `detail.bar` with it.
- **Display fields.** `startYear` (the release year, `2023`; `year` stays the season, `Fall 2023`), `genre2` and `genre3` (the second and third genres, beside API 3's `genre`) and `episodesWatched` (a number: the episodes the viewer has finished, from their list or watch history, bound on the series page and on poster and Continue cards; absent when unknown; `when.atMost` compares it). Templates bound to a title (cards, the hero, the series header and facts) also get `rating` (API 3): the average score out of ten with one decimal (`8.6`), absent for an unscored title. Episode templates keep binding the episode's own `rating`, absent for an unrated or unaired episode.
- **Series header buttons (`detail.buttons`).** 0–3 of `play`, `list` and `download`, each once, in order, rendered inside `detail.buttons` on the phone stacked page and the phone overlay body; desktop ignores the key. `play` is the Play button (a `continue: "card"` still takes its place, as before), `list` the full-width list button, `download` a "Download E{n}" button (`button` with `data-action="download"`) for the episode Play opens: a tap queues that episode with the Settings → Downloads defaults, as the episode's own download button (`episode.download`) does, and once it is queued, downloading or saved a tap opens Downloads. Its text follows the download ("Queued E3", "Downloading E3 · 42%", "Downloaded E3", "Retry E3" after a failed one), as do `data-state` (`none`, `queued`, `progress`, `done`), `data-episode` and `--download-progress`. Choosing several episodes stays with the episode list's download selection: the list's own Download control, and "Download episodes" in the phone More menu (`detail.menu`) beside a header Download, which opens it with the Play episode picked (opening the tab that holds the episodes when another is open). Download is left out offline and before the first episode airs. `[]` shows no header buttons. Without the key the header keeps Play, plus the list button under `listButton: "full"`, and renders no `detail.buttons` wrapper: they stay straight in the page's column (or the overlay body), as before.
- **Actions-row lead (`detail.actionsLead`).** A non-interactive template rendered first in the phone actions row, inside `detail.lead` (which takes the free width), bound to the series facts plus `episodesWatched`, `episodesAired` and `episodeCount` (and from API 6 `episodeCountLabel`, `12 Episodes`): "Watched 3 out of 12", or "Total of 12" through `when: { "field": "episodesWatched", "absent": true }`. `episodeCount` there is the catalog's episode count, as on the cards, and absent while the catalog does not know it (a long runner), so "Total of 1180 / ??" is `episodesAired`, then `episodeCount` with a `when: { "field": "episodeCount", "absent": true }` "??" beside it, never a count that reads as finished. The lead and the `facts` template bind the title extras they name (`ageRating`, `audio`, key art, the logo), as the series header template does.
- **Facts (`detail.factsKeys`, `infoKeys`, `factsLabels`, `factsFormat`).** `factsKeys` sets which standard facts the `table`, `cards` and `chips` styles show, on phones and desktop, and their order: 1–20 of `format`, `episodes`, `status`, `aired`, `season`, `duration`, `studio`, `source`, `country`, `score`, `members`, `genres`, `progress`, and the API 4 facts `year` (the release year), `ended` (the end date), `favourites`, `author` (the original creator) and the title's names, `romaji`, `english` and `native`, each once (each `fact` carries its key in `data-key`, so a label-over-value block per name is a stylesheet rule on the Information grid). A fact without a value is left out (`ended` while a show airs); while the page loads, a fact the tapped card cannot fill holds a placeholder inside its `fact.value` instead. `infoKeys` does the same for the phone Information block; without it the block keeps izumi's own facts and wording ("Runtime", "Premiered", "184,000 members", every studio). `factsLabels` and `factsFormat` apply to both. `factsLabels` renames a fact from a fixed list per key, rendered in Title Case (the first is izumi's own): `format` `type`, `format`; `episodes` `episodes`, `total-episodes`; `aired` `aired`, `premiered`, `start-date`, `release-date`; `ended` `ended`, `end-date`; `year` `year`, `release-year`; `duration` `duration`, `runtime`, `average-duration`; `studio` `studio`, `studios`; `author` `author`, `creator`; `source` `source`, `source-material`; `country` `country`, `origin-country`; `score` `score`, `mean-score`, `rating`; `members` `members`, `popularity`; `favourites` `favourites`, `favorites`; `progress` `watched`, `progress`; `romaji` `romaji`, `name-romaji` ("Name Romaji"), `romaji-title`; `english` `english`, `name`, `english-title`; `native` `native`, `native-title`; `status`, `season` and `genres` keep their own. `factsFormat` sets `score` (`percent` "86%", the default; `ten` "8.6"; `ten-of` "8.6" followed by a `fact.suffix` part, " / 10"), `dates` (`numeric` "2026-1-1", the default; `short` and `long` in the viewer's locale, such as "1/1/2026" and "1 January 2026") `counts` (`compact` "184K", the default; `full` "184,000"; `raw` "184000") and `duration` (`min` "24 min"; `long` "24 mins", "1 hr 45 mins"; `short` "24m", "1h 45m"; without it izumi's own "24 min", "24 minutes" in the Information grid's own wording), `status` (`catalog`, the default, the catalog's word: "Releasing", "Finished", "Not Yet Released"; `plain` "Ongoing", "Completed", "Hiatus" or "Cancelled", and nothing for a title not out yet, so the fact is left out; it also sets the `status` field of the series page's header, facts and actions-row templates and the status in izumi's own facts line) and `episodes` (`total`, the default, the episode count: the catalog's, else the airing schedule's; `aired`, while the title airs (Releasing or on hiatus), the episodes aired so far; `aired-of`, while it airs, those followed by a `fact.suffix` part with " / " and the catalog's planned total, or "?" without one: "1147 / ?", "14 / 26"; a title that is not airing, or whose aired count is unknown, reads its total under both). The tables are `FACT_KEYS`, `FACT_LABELS` and `FACT_LABEL_TEXT` in `src/lib/themes/presentation.ts`.
- **Information section (`detail.sections`).** `information`, the phone Overview's Information block (`detail.info`), joins the sections, and `tabs` takes 1–6. Listed in `tabs`, it becomes its own section at that position: a tab under `mode: "tabs"`, a `detail.section` with `data-section="information"` under `mode: "stack"`. Left out, it stays inside Overview exactly where it sits today (never folded to the end, never a tab), and leaves the page only with Overview: `unlisted: "hidden"` removes it when `tabs` leaves Overview out too, while a page that keeps Overview keeps the block inside it (hide `detail.info` in the stylesheet to drop it there). It may be named `information`, `details` or `show-details` ("Show Details"), and `default` may name it only when `tabs` lists it. Desktop pages are unchanged.
- **Synopsis control (`detail.synopsis`, phones).** `more`: `none` (the default: tapping the text expands it, with no link), `expand` (a `detail.synopsis.more` button after the clamped text toggles `data-expanded` on `detail.synopsis` and reads "Show less" while open) or `tab` (the button opens Overview, which holds the whole synopsis, and scrolls it under the bar; where the clamped text is Overview's own, or the page has no Overview, it expands in place like `expand`). `label`: `more` ("More"), `read-more` ("Read more") or `show-more` ("Show more"). It follows every phone synopsis: the one with the facts, the overlay body's and Overview's. The button renders only while the text is actually clamped, or while it is open; the line count stays in the stylesheet (`-webkit-line-clamp` on `detail.synopsis`). izumi drops its own clamp from an open synopsis, so scope the stylesheet's to `[data-part="detail.synopsis"]:not([data-expanded])`. Under `tab`, a tap on the clamped text with the facts opens Overview as the button does; text the clamp does not cut, and open text, still toggle in place.
- **Countdown (`detail.countdown`, `countdownAt`, `countdownWithin`).** Three more formats: `words` (the two largest units in words, "Episode 13 airs in 2 days 3 hours"), `full` (days, hours, minutes and seconds, ticking each second) and `date` ("Next episode 13" over the local airing time, "Sun, Aug 2 at 4:16 PM", in the viewer's locale and on its 12- or 24-hour clock), with `detail.countdown.label` and `detail.countdown.time` parts. `countdownAt` places it with the facts (`info`, the default), at the top of the episode list under its toolbar (`episodes`), or `both`. `countdownWithin` (1–365 days, whole) hides it while the next episode is further away.
- **Episode list (`detail.episodes.download`, `seasonsScroll`).** `download`: `none` (the default) or `button`, which ends every episode card and row (built-in or `card` template, not the number tiles) with the episode's own download button, `episode.download`. A press queues that episode with the Settings → Downloads defaults, the queue the list's download selection fills, or, once it is queued, downloading or saved, opens Downloads, where it can be paused, cancelled or deleted; it never plays the episode, and a controller or keyboard reaches it like the episode's other controls. It shows the download's state itself (`data-state` `none`, `queued`, `progress` or `done`, `--download-progress` "42%"), so the card's read-only download badge goes. Offline pages and select mode leave it out; an episode that has not aired keeps a disabled one, so the rows stay aligned. `seasonsScroll`: `active` (the default) opens the `chips` or `posters` season row scrolled to the current season; `start` leaves it at its start, on the first season.
- **Tabbed grid opening tab.** A `tabbed-grid` block in `layout.home` may set `default`: the index of the tab open on arrival (0-based, within its `tabs`; the first without it). A tab (of a tabbed grid or a ranked list, on any API that has layouts) may name the role `recent`: the recently aired titles of the airing schedule, newest first, one entry per show with its latest episode on the card ("Episode 12"), over the Recently Released row's three weeks and without the titles dismissed there; on the AniList and merged Homes (other catalogs have no airing schedule and show the tab empty). Edit Home offers it as a tab too.
- **Continue Watching empty state (`rows.byId.continue.empty`).** `hidden` (the default) leaves Continue Watching off Home while there is nothing to continue, as izumi's own Home does; `shown` keeps the row with its title and puts an empty state in its track: `row.empty`, holding the line `row.empty.text` ("Nothing to continue yet") and a Browse link to Search (`row.empty.action`). Read from that row's own entry (the role `continue` or the row's scoped id, the phone block's included), never from `rows.defaults`, like its view-more link.
- **More display fields.** `durationLong` (the running time in words: `24 mins`, `1 min`, `1 hr`, `1 hr 45 mins`, `2 hrs`; an episode template's follows the episode's own runtime), `scoreValue` (the score alone, `81`, where `score` reads `81%`), `completed` (`Completed` once the viewer has finished the series: izumi's own list status, else the catalog list entry, is Completed, or the series has finished airing and the episodes watched reach its count; a rewatch in progress does not count; bound on poster and search cards and the hero) and `airingSoon` (`Soon` once the next episode's countdown has run out but the catalog has not moved on to a newer episode, where `airingIn` and `airingCountdown` are absent; "EP 13 SOON" is `nextEpisode` with it). All four are strings, absent when unknown, so `when` tests them for presence. `starring` (the first three characters' names, "Frieren, Fern, Stark") and `creators` (every main studio, "MADHOUSE, Studio X", else a provider's creator names) feed credit lines on title templates; also strings, absent when unknown. `kind` names the kind of title as streaming apps do, for a meta line such as "Series • Action • 2024": `Series` (TV, TV short, ONA), `Movie` or `Special` (OVA, special, music video); a string bound wherever a title is (cards, the hero, the series page), absent for an unknown format.
- **Full-resolution poster (`posterHd`).** An artwork kind and `when` field: the title's TVDB poster from the same ani.zip record that key art and logos come from, looked up only where a template binds it (the hero, the series header), else the catalog cover at its largest size (AniList's `extraLarge`, never the card-sized one). For a full-bleed portrait phone hero, which upscales the 460 px catalog cover several times. A hero that binds it waits for it like key art.
- **Hero (`hero.limit`, `source`, `transition`, `art`).** `limit` is the number of slides (1–15, whole; izumi features 7 on the AniList Home and up to 10 elsewhere). `source` picks the AniList pool: `season` (the default: this season's top-scored titles that have landscape art, in a stable shuffle) or `trending` (released titles trending now, in trending order, with or without landscape art, each with a "#N in Trending Now" rank); other catalogs keep their own picks. `transition`: `slide` (the default, izumi's directional entrance) or `fade`, a 650 ms cross-fade. On a template hero the outgoing slide's copy lies over the incoming one (inert, `aria-hidden`) and fades out; on izumi's own layouts the outgoing artwork stays under the incoming slide (`hero.slide` with `data-state="leaving"`) while it fades in. Reduced motion swaps at once. In Game mode the fading layers keep their static `translateZ(0)` and animate opacity only. `art` picks the artwork of a slide without a catalog banner. izumi's own desktop banner shows the title's key art in its place, then the trailer still, then the cover, so a trailer still (YouTube bakes blurred pillarbox bars and burned-in captions into those) shows only for a title with neither a banner nor key art. `banner-cover` drops the trailer still there, and gives a template's `backdrop` the same order: the catalog banner, key art, then the cover, never a trailer still (without it a template's `backdrop` stays the banner, else the trailer still, else the cover, as before). A slide without a banner waits for its key art as long as a template waits for the artwork it binds (1.5 s), then does without. izumi's own phone card shows the cover either way.
- **Header shortcuts (`layout.nav.top`).** `top` may list a destination that `bottom` also lists, such as a search icon in the Home header beside a Search tab; API 1–3 packages are still refused ("A destination can sit on the bottom bar or the top, not both"). The repeat is a shortcut, not a second placement: the bottom bar and Settings → Navigation keep one entry per destination (the bottom one), and only the phone Home header (`home.header.action`) shows the icon. The rule exists because the navigation config holds one placement per destination and every list built from it is keyed by destination; the header now reads the theme's own `top` list, so the config never holds the repeat.
- **Profile-header button art.** A `profile-header` block's button may set `art: true` (`{ "label": "Lists", "to": "library", "art": true }`): an `<img data-part="block.button.art">` under its label shows the banner (else the cover) of one of the viewer's own titles. Buttons that ask take titles in order and never the same one twice: Continue Watching first, most recent first, then this device's library, most recently changed first. A button past the titles there are shows none. `block.profile` wraps the avatar, name and stats, so a theme that wants only the buttons can hide it.
- **Portrait series header (`detail.art: "portrait"`, `detail.artFallback`).** `portrait` puts key art first, then the full-resolution portrait poster (the TVDB `posterHd`, else the catalog cover at its largest), and never the ~5:1 banner, for a tall portrait header; it shows as `data-art="poster"`. `artFallback`: `wash` (the default) or `cover`, which shows the cover itself, sharp and never blurred, when the title has nothing else (`data-art="cover"`). Both apply on every layout.
- **Series bar (`detail.bar`, phones).** `home: true` adds a Home link after Back (`detail.home`). `title`: `text` (the default) or `logo`, the title logo (`detail.bar.logo`, inside `detail.bar.title`) once the artwork is under the bar, when the title has one; it does not need `detail.title: "logo"`. `solidAt` (0.2–1) is how far through the artwork's scroll (its height less the bar's) the bar turns solid (`data-solid`) and shows its title; 1 is izumi's own, once the artwork is fully under it.
- **Recommendations among the relations (`detail.sections.relations`).** `{ "recommended": "append" }` follows the related titles in the Relations section (tab or `detail.section`) with the recommended ones, each a `relation` with `data-relation="recommended"` and a `relation.type` reading "recommended", and the Recommended section leaves the page; `tabs` and `default` may not name `recommended` then. `separate` (the default) keeps izumi's own. Every `relation` also carries `data-media` (`anime`, `manga`, `novel`, `one-shot`), so a stylesheet can keep the anime alone (`[data-part="relation"]:not([data-media="anime"]) { display: none }`). Phones and desktop.
- **Series progress row (`detail.progress: "row"`, phones).** A row under the header buttons (stacked page and overlay body) once the series is under way, as the Play button's `resume` state says: `detail.progress.label` "Episode 4 of 12" (the episode Play opens, of the episode total, or of the episodes aired when that is more, as on a long runner without a planned total), `detail.progress.value` "31%" and `detail.progress.meter`, a track whose child `span` fills to that share. The share is the episodes before that one plus how far into it the viewer got, over the total, and 100% once the episodes watched reach it; `--progress` on the row carries it too. `none` (the default) draws no row. Desktop ignores the key.
- **Folding actions row (`detail.actions: "expand"`, phones).** The stacked page's actions row shows only More (after `detail.lead`) until its first tap unfolds Save, Share and Trailer (`data-expanded` on `detail.actions`, `aria-expanded` on More). A tap on More while they show opens the More menu (`detail.menu`: the list button, "Download episodes" beside a header Download, and the tracker links), and closing the menu (a tap outside, Escape, or one of its entries) folds the row again. `row` (the default) keeps every action showing and More opening the menu at once.
- **Studio button.** The `detail.header` and `detail.facts` templates may hold an `action` node with `action: "studio"` (the header holds no other action): a `button` with `data-action="studio"` and the template's `part`, reading the main studio's name (or the node's `text`, or only its `icon`), that opens izumi's studio page, or a search for the studio when the catalog gives it no page. It renders only while the title names a studio. Other templates refuse it.
- **Play resumes where Continue Watching does.** Every series Play button (and the Continue card, the episode list's opening range and `data-next`) opens the episode after the ones finished or, when an episode was opened here and not finished, that episode, the rule Continue Watching uses; `data-state="resume"`, the Continue wording and the progress row follow, and so does an episode 1 left part-way (a saved position in the episode Play opens), which counts nothing as finished yet resumes where it stopped (this applies on every theme API and without a theme). In the episode list, `data-state="resume"` goes only to the episode `data-next` marks, so one episode reads as where the viewer is up to. Each Play button also carries `data-season` and `data-season-episode` when the episode metadata knows them.

`resolvePresentation` merges a phone `factsLabels`, `factsFormat`, `synopsis` and `bar` over the shared ones key by key, like `sections` and `episodes`; a phone `buttons`, `factsKeys` or `infoKeys` list replaces the shared one whole.

### Theme API 5

A package declares `themeApi: 5` to use these values; the validator refuses them on API 1–4 packages. They close gaps measured against the sites the catalog's replica themes copy.

- **Ranked-list card (`cards.ranked`).** A card template for every entry of a `ranked-list` block, bound to the title like a poster card plus `rankPosition` (1, 2, …) and `rank` ("01"); the entry stays a `block.item` link. Without it the block keeps izumi's own row (rank, cover, title and facts).
- **Icons.** `star`, `chevron-left`, `chevron-right`, `chevron-down`, `captions`, `mic` and `list`, for `icon` nodes and actions.
- **Template styles.** `aspect` also takes `3 / 4`, and `fontSize` goes down to 8 px (chip and badge text).
- **Display field `airDateLong`.** An episode's air date in words in the viewer's locale ("16 September 2026"), beside the raw `airDate` ("2026-09-16"), in episode and Continue templates.
- **Row titles (`rows.byId.<id>.title`, 1–60 characters).** The heading of that row in place of izumi's name for it ("Latest Anime" for `newest`, "See what's new" for `recent`), wherever the row shows: a theme layout, the user's own Home, every catalog. Not accepted in `rows.defaults`.
- **Arrow paging (`pagination: "arrows"`).** On `tabbed-grid` and `latest-episodes` blocks: only the previous and next arrows (`pagination[data-variant="arrows"]`, each a `page-step`), shown on every page with the unusable one disabled, as on sites that page a grid from its heading row. People can choose it in Edit Home too.

The hooks added with them (`page-step`, `block.grid`, `hero.edge`, `nav.action`, `nav.action.label` and `nav.item.indicator`) are not gated. Neither is the Home row `upcoming` ("Upcoming Next Season": next season's titles by popularity), which a layout names by role like any other; an older client skips a role it lacks.

### Theme API 9

A package declares `themeApi: 9` to use `player.menu` or `design.settings`; the validator refuses them in an older package, and a client older than API 9 refuses the package whole with its "needs a newer izumi" message.

- **Player popups (`player.menu`).** The desktop player's popups are the options menu, the audio and subtitles menu and the right-click menu (`player.menu` with `data-variant` `options`, `tracks` and `context`). Each option in them is a `player.menu.item` (`data-state="active"` on the chosen one) and each page opens with a `player.menu.back` heading. The keys:
  - `rowHeight` (px, 28–96): the least height of every option. izumi's own is 36.
  - `rowPadding` (px, 0–32): the space left and right of every option's content. izumi's own is 12.
  - `closeOnSelect` (`true` or `false`, default `false`): choosing an option closes its popup instead of staying on its page or going back to the first page. Options are an audio, subtitle, closed caption or secondary subtitle track (Off included), an online subtitle once it is added, a subtitle style, a speed, a quality, a video framing and a sleep timer. Rows that open a page, the delay steppers and the tools (stats, loops) keep the popup open, as they always do. It applies to Game mode's settings sheet too (Audio, Subtitles, Speed, Quality and Video fit). Picking a chapter or a server and every right-click choice already close their popup.
- The two sizes reach the page as `--theme-player-menu-row-height` and `--theme-player-menu-row-padding` on `<html>`. A stylesheet may set them on `:scope` instead, in any CSS length (`:scope { --theme-player-menu-row-height: calc(40 * var(--u)) }`); the package's keys win over the stylesheet. Older clients ignore the custom properties.
- Everything else about a popup's look is the stylesheet's: `[data-part="player.menu"]` for the panel, `player.menu.item` and its `[data-state="active"]` for the options, `player.menu.back` for the page heading. Game mode's settings sheet is drawn by the player and keeps its own sizes and look; the Android player keeps its own sheets.
- Example, taller options with more room either side that close once chosen, the chosen one in the accent colour:

  ```json
  "player": { "menu": { "rowHeight": 40, "rowPadding": 16, "closeOnSelect": true } }
  ```

  ```css
  [data-part="player.menu.item"][data-state="active"] { color: hsl(var(--primary)); font-weight: 700 }
  ```

- **Theme settings (`design.settings`, up to 16).** Choices the viewer makes about the theme, which its stylesheet reads. The viewer changes them on the theme's page (Settings → Themes → the theme, under *Settings*) and in Settings → Appearance → Theme, where each row is named after the theme ("Settings demo · Card corners"). Appearance shows the settings of the theme in use and, when the player theme is another theme with settings, that theme's too. Values are kept per device and per installed theme, survive updates of the theme (a value that no longer fits its setting falls back to the default), and *Reset* returns to the theme's defaults.

  ```jsonc
  "settings": [
    { "key": "heading", "label": "Row heading colour", "description": "The colour of each row's title", "type": "color", "default": "#e5e5e5" },
    { "key": "corners", "label": "Card corners", "type": "choice", "default": "soft",
      "options": [{ "value": "square", "label": "Square" }, { "value": "soft", "label": "Soft" }, { "value": "round", "label": "Round" }] },
    { "key": "card-titles", "label": "Titles under cards", "type": "toggle", "default": true }
  ]
  ```

  | Field | Rules |
  | --- | --- |
  | `key` | Lowercase letters, digits and hyphens, starting with a letter, up to 32; unique in the list. |
  | `label` | Up to 48 characters. |
  | `description` | Optional, up to 160 characters. |
  | `type` | `toggle` (default `true` or `false`), `choice` (2 to 8 `options`, each `{ value, label }` with a value like a key; the default is one of them) or `color` (default `#rrggbb`). |

  While the theme paints the window (as the app theme, a screen's theme or the player theme), `<html>` carries each setting:

  | Type | On `<html>` | Read it with |
  | --- | --- | --- |
  | `toggle` | `data-theme-setting-<key>="on"` or `"off"` | `:scope[data-theme-setting-card-titles="off"] [data-part="card.title"] { display: none }` |
  | `choice` | `data-theme-setting-<key>="<value>"` | `:scope[data-theme-setting-corners="round"] [data-part="card.art"] { border-radius: 1.25rem }` |
  | `color` | `--theme-setting-<key>: #rrggbb` | `[data-part="row.title"] { color: var(--theme-setting-heading) }` |

  They are removed when another theme takes over, and absent in safe mode. Settings only feed the stylesheet: they don't change presentation keys, tokens or the layout. Demo: `docs/theme-packages/theme-settings-demo.json`. Format: `src/lib/themes/theme-settings.ts` (no imports, so the catalog's validator can copy it).

### Theme API 8

A package declares `themeApi: 8` to use the keys below; the validator refuses them in an older package, and a client older than API 8 refuses the package whole with its "needs a newer izumi" message.

- **A separate player theme (a client setting, not a package key).** Settings → Appearance → Theme → Player theme picks the theme for the player: Same as app (the default), a shipped palette, or any installed or Theme Studio theme. It is per device and not synced. While an episode opens and plays (the opening screen, the player and its loading cover, on every platform; the Android mini-player docked over the browse screens counts as browsing) that theme's palette, fonts and stylesheet paint the window, and its `player` keys (and `loading.episode`) replace the app theme's. Everything else stays the app theme's: the navigation placement, the Home layout, theme screens and every other presentation key, so the page under the player never re-lays itself out. `<html>` carries `data-theme-role="player"` while a theme paints as the player theme, so its stylesheet can leave the navigation alone (`:scope:not([data-theme-role="player"]) [data-slot="nav.side"]`); with the windowed player beside the side rail, the rail takes the player theme's colours while a video plays. Safe mode and a Studio or install preview win over it; it wins over a catalog screen's own theme while it is in force. A player theme set to a palette gives izumi's own player in those colours.
- **Loading screens (`loading`).** Two display-only templates (the node types, fields and artwork of card templates; no actions) for the two waits a viewer sees most:
  - `loading.title` covers a series page or a catalog title page (film or series) while it loads its record (the `loading.title` slot, fixed over the page area right of the side navigation, `bg-background`). It is bound to the title the user picked, so it knows what that card knew: `title`, `poster`, `posterHd`, `backdrop`, `logo` (when the card had one), `format`, `year`, `startYear`, `genres`, `kind`, `score` and the other title fields. A page already in memory opens without it. The pending page keeps drawing under it (`detail` with `data-pending`, `detail.skeleton`), so the screen can be partly transparent.
  - `loading.episode` shows from the press to the first frame (the `loading.episode` slot): on the opening screen (`play.connecting`, `data-variant="opening"`) and then on the player's black cover (`data-variant="player"`), which takes over mid-load. It is bound to the title and the episode being opened: the title fields plus `episodeNumber`, `episodeNo` and `episodeCode` (a link with no record knows only `title` and `backdrop`). The ring (`play.loader`), Back (`play.connecting.back`) and the slow-source line (`play.loader.detail`) stay on top of it, where a stylesheet moves and sizes them; the ring's size is `--theme-player-spinner-size` and `--theme-player-spinner-stroke` (see "Player"). The Android phone app keeps its own watch page while an episode opens, so it draws none. In Game mode it shows until mpv's window is up, which then draws its own ring in the theme's colour and size until the picture. A source switch in Game mode keeps the frozen frame and its card, without the screen.
  - `exit` (whole ms, 0–1000, default 0): once the page or the first frame is in, the screen stays that long with `data-state="done"` and no pointer events, so a stylesheet fades it out with a plain transition (`[data-slot="loading.title"][data-state="done"] { opacity: 0; transition: opacity 300ms ease-out }`). 0 removes it at once.
  - `--loading-elapsed` on the slot is minus the time since the wait began (`-1840ms`). Because the episode screen changes element at the hand-over, a stylesheet that writes `animation-delay: var(--loading-elapsed)` (with `animation-fill-mode: both`) keeps a loop in step and an entrance from replaying. The client never animates a loading screen itself.
  - Appearing only after a moment, so a fast load never flashes it, is plain CSS too: `[data-slot="loading.title"] { animation: wait 180ms step-end }` with `@keyframes wait { from { visibility: hidden } }`.
  - `loading` may sit in the `mobile` and `tv` blocks; each screen there replaces the shared one whole. Coverage counts `loading.title` as Details and `loading.episode` as Player. With a separate player theme (above), the episode screen is the player theme's and the title screen stays the app theme's.
  - The ring follows the screen in the markup on both the opening screen and the player's cover, so `[data-slot="loading.episode"][data-state="loading"] ~ * [data-part="spinner"][data-variant="player"]` reaches it only while the screen is up (mid-playback buffering keeps its own place).
  - Example, the dimmed artwork, the title's logo breathing in the middle, the title bottom left and a small ring under it:

    ```json
    "loading": {
      "episode": {
        "template": { "type": "overlay", "part": "lo-root", "children": [
          { "type": "artwork", "artwork": "backdrop", "part": "lo-art" },
          { "type": "artwork", "artwork": "logo", "part": "lo-logo", "when": { "field": "logo" } },
          { "type": "stack", "part": "lo-copy", "children": [
            { "type": "text", "field": "title", "part": "lo-title" },
            { "type": "text", "field": "episodeCode", "part": "lo-episode", "when": { "field": "episodeCode" } }
          ] }
        ] }
      }
    }
    ```

    ```css
    [data-part="lo-art"] img { filter: brightness(.75); object-fit: cover }
    [data-part="lo-root"]::after { content: ""; position: absolute; inset: 0; background: linear-gradient(to top, rgb(0 0 0 / .8), rgb(0 0 0 / .2) 50%, transparent) }
    [data-part="lo-logo"] { place-self: center; width: min(52vw, 48rem); height: 22vh; animation: lo-in 240ms cubic-bezier(.23,1,.32,1) both, lo-breathe 2880ms cubic-bezier(.65,0,.35,1) infinite; animation-delay: var(--loading-elapsed) }
    [data-part="lo-logo"] img { object-fit: contain }
    [data-part="lo-copy"] { align-self: end; padding: 0 1.5rem 1.75rem 4.5rem; color: #fff }
    [data-part="lo-title"] { font-size: 1.875rem; font-weight: 600 }
    [data-slot="loading.episode"][data-state="loading"] ~ * [data-part="spinner"][data-variant="player"] { position: absolute; left: 1.5rem; bottom: 2rem }
    :scope { --theme-player-spinner-size: 16px; --theme-player-spinner-stroke: 2px }
    @keyframes lo-in { from { opacity: 0; scale: .97 } }
    @keyframes lo-breathe { 0%, 100% { opacity: .72; scale: .985 } 50% { opacity: .95; scale: 1.015 } }
    ```

- **Schedule (`schedule`).** `schedule.item` is a display-only template for one airing entry, used wherever the page lists airings: the week agenda, the day view, Game mode's day view and the Release calendar. The entry stays a link to the title (the template replaces what is inside it), and on your own shows the remove button stays beside it. It is bound to the title fields (as a poster card) plus the airing: `episodeNumber` and `episodeNo` (the episode airing), `airingIn` and `airingCountdown` (the time left to this airing, absent once it has aired, so `when` tells aired from coming) and four API 8 fields: `airTime` (the local time, absent when the calendar gives only a date), `airingLabel` (the entry's own line: "Episode 5", "S2 E5", "Movie premiere" or the calendar's event), `listStatus` (Watching, Planning or Watched: your tracking, on your shows only) and `delay` (the delay notice when the schedule reports the episode late). `schedule` may sit in the `mobile` and `tv` blocks; coverage counts it as Shell. Every other piece of the page has a hook (see "Search, schedule and library" below): the header, its tabs, the My Shows/All switch, the week arrows and dates, the day buttons, day headings, the parts of the built-in entry, Next up, the Release calendar feeds, the empty, loading and error states, and `data-tab` and `data-layout` on the page.

  ```json
  "schedule": { "item": { "type": "row", "part": "air", "style": { "gap": 12, "align": "center" }, "children": [
    { "type": "text", "field": "airTime", "part": "air-time" },
    { "type": "artwork", "artwork": "poster", "part": "air-art", "style": { "aspect": "2 / 3", "width": 12, "radius": 6 } },
    { "type": "stack", "children": [
      { "type": "text", "field": "title", "part": "air-title" },
      { "type": "text", "field": "airingLabel", "part": "air-line" },
      { "type": "text", "field": "listStatus", "part": "air-status", "when": { "field": "listStatus" } }
    ] },
    { "type": "text", "field": "airingIn", "part": "air-in", "when": { "field": "airingIn" } }
  ] } }
  ```

- **Theme screens (`layout.screens`).** Up to four screens of the theme's own. Each is a navigation entry and a page (`/app/screen/<id>`, the `screen` slot with a `screen.title` heading) built from the same entries as a theme Home: catalog rows by role and Home blocks, on whatever catalog is open, drawn by Home itself (so rows and blocks keep every hook and the row and card templates). `id` is 1–24 lowercase letters, digits or dashes, unique in the theme; `title` 1–24 characters; `icon` one of `star`, `heart`, `flame`, `sparkles`, `trophy`, `compass`, `clock`, `calendar`, `tv`, `film`, `grid` (the default) or `list`; `home` 1–30 entries under the rules of `layout.home` (the hero at most once). A package with more than four screens is refused, and the client never shows more than four. The screens follow the destinations on the side rail, the top bar, the drawer and the pinned side panel (`nav.item` with `data-dest="screen"` and `data-screen`), and on a phone they are icons in the Home header (`home.header.action`, the same attributes). Like the rest of `layout` they apply while the theme's layout switch is on (Settings → Home); a screen the active theme no longer offers returns to Home. `screens` sits in the shared layout or the `tv` block's, not the phone block (phones show the shared screens). A theme only arranges what izumi already draws: behaviour (new data, controls that do something new) belongs to plugins, delivered in a pack beside the theme.

  ```json
  "layout": { "screens": [
    { "id": "picks", "title": "Picks", "icon": "star", "home": [
      { "block": "ranked-list", "title": "Top this season", "tabs": [{ "label": "Season", "role": "season" }, { "label": "Trending", "role": "trending" }] },
      { "role": "popular" }
    ] }
  ] }
  ```

### Theme API 7

A package declares `themeApi: 7` to use the drawer navigation and the player keys `player.trackButtons`, `player.rating`, `player.endTime` and the `fit` button in `player.buttons`; the validator refuses them in an older package.

- **Drawer navigation (`shell.nav: "drawer"`).** No side rail and no top bar: the page takes the whole window (`--theme-shell-left` is 0 and `data-theme-nav` on `<html>` is `drawer`). Every destination lives in a drawer (`nav.drawer`, 288 px wide) that slides in from the left over a scrim. Start opens and closes it, Left from the left edge of the page opens it, and Right, Back (B) or Escape closes it; a floating menu button (`nav.menu`) at the top left opens it for a mouse and hides while a pad is in use. The drawer holds izumi's mark and name (`nav.drawer.head`), the destinations (`nav.item`, with Categories after Browse: the catalog's categories as a wall of chips, `categories`; on a source's screen, the lists that source puts in the menu follow it, each a `listing`), a Screens heading (`nav.drawer.heading`) over the catalog screens when more than one is on (`nav.item` with `data-variant="screen"` and `data-screen`; choosing one opens Home on it), and a foot row (`nav.drawer.foot`) with the account, incognito and settings buttons (`nav.action`). Phones keep the bottom bar and Android TV the side rail. While a video plays the drawer stays closed and the player takes the whole window.
- **Audio and Subtitles in words (`player.trackButtons: "text"`).** The bottom bar names the audio and subtitle buttons in words (`player.control` with `data-control` `audio` and `subtitles`) in place of the captions button (`tracks`), in Game mode too. Each shows only when there is something to choose: Audio with more than one audio track (a source's alternate dubs count), Subtitles with any subtitle track or closed caption. Each opens its own page: the player settings' Audio or Subtitles page in Game mode, where those two pages also lead the settings, and the media menu's on desktop. Server, online subtitles and subtitle style stay in the media menu. `icon`, the default, keeps the captions button.
- **Age rating card (`player.rating: "intro"`).** As an episode opens, its age rating shows at the top right (`player.rating`): the boxed rating beside a Rating label over the content descriptors. It fades in once the player has the file, holds 3.6 seconds and fades out. The rating is the one the episode's source gives, else the title's rating from the catalog; with neither nothing shows. Game mode draws the card natively. `none`, the default, shows no card.
- **Framing button (`player.buttons` takes `fit`).** A desktop button in `player.actions`, before the options button (`player.control` with `data-control="fit"`), that cycles the video framing: Best fit, Fill (crops the edges) and Stretch (drops the picture's proportions). Its icon shows the current framing; its label names the next. It writes the viewer's own Video framing setting (Settings → Playback), so the choice persists. The Android player keeps its own Resize button and ignores `fit`; Game mode ignores it.
- **End time (`player.endTime: true`).** "Ends at 9:41 PM" (`player.endtime`) at the right of the desktop title line: now plus the time left at normal speed, on a 12-hour clock in the viewer's locale. Shown while the duration is known; not in Game mode.
- Everything else about a player look stays with the stylesheet: order, sizes, colours and fonts through the player hooks below. The controls fade in and out over 200 ms and Back is a 36 px circle on every look; a stylesheet may restyle both (`[data-control="back"]`).

### Theme API 6

A package declares `themeApi: 6` to use the `tv` block, `newBadge`, `upcoming`, `episodeCountLabel`, the `suggested` tab name, the player keys (`player.seekButtons`, `time`, `title`, `paused`, `buttons` and `window`), `cardPreview: "expand"`, `hero.preview`, `detail.preview`, the `trailer` artwork kind, the row keys `focus` and `captionTemplate` and the TV-only `search.keyboard`; the validator refuses them on API 1–5 packages. Card artwork, the listing tag below and the player, preview and trailer styling hooks are not gated: an older client simply never loads that artwork or renders those hooks.

- **TV variant (`presentation.tv`).** The same shape as `mobile` (`density`, `hideCardLabels`, `trueBlack`, `hero`, `rows`, `detail`, `player`, `cards` and `layout`, without `rootSize`) plus `shell` and `cardPreview`, layered over the shared presentation on a TV surface: an Android TV, or Game mode on a handheld. It merges one level deep per section like `mobile`, and `shell.top` and `shell.bottomNav` one level more. A phone keeps its `mobile` block when it reports a TV, and every other surface drops `tv`. Unlike the phone block, a TV `layout` may carry `nav`. Coverage chips count the TV block. The shared limits still apply inside it: `hero.height` stays 24–75 (percent of the screen height), so a taller TV hero uses `hero.scale: "wide"`.
- **TV navigation.** On an Android TV the navigation stays the side rail unless the TV block sets `shell.nav: "top"`; then the top bar renders there without the titlebar's 2rem band (a TV has no window titlebar), as it does in Game mode. Game mode follows the resolved `shell.nav` like a desktop; a theme that sets none (and izumi's own look) gets the drawer there. On an Android TV, `data-theme-nav` on `<html>` names the rendered placement: `sidebar` for the rail even when the shared `shell.nav` says otherwise.
- **`data-surface="tv"`.** Set on `<html>` while a theme is active on a TV surface (absent elsewhere and in safe mode), so a stylesheet scopes its TV rules with `:scope[data-surface="tv"]`.
- **Sizing.** izumi's own TV scaling stays underneath a theme: Android TV uses an 18 px root (`rem`) and follows the UI scale setting, and Game mode magnifies the browse UI to 1.25 times that scale (the player stays at 1). Author the TV stylesheet from a canvas rather than from `rem`, for example `--u: calc(100vw / 1920)` with every size a multiple of `--u`. On a TV surface a template's px sizes (`gap`, `padding`, `fontSize`, `radius`, `minHeight`, `maxWidth`) are canvas px too: they are written as multiples of `--u` when the stylesheet defines it on `:scope`, and as screen px when it does not. Game mode draws its player's seek bar, buttons and loading spinner inside the video, so no stylesheet reaches them, but they take an active theme's colours. The accent is `player.seekbarColor` when the theme sets it (the `tv` block's in Game mode), else the palette's `primary`; it colours the played part of the seek bar, the scrub knob, a focused button's fill and the spinner. The spinner's size follows `--theme-player-spinner-size` and `--theme-player-spinner-stroke` (see "Player"). A focused Play gets a ring in the palette's `ring`, and a focused button's glyph turns black or white, whichever contrasts more. Hex, rgb and hsl work; alpha is ignored, and a fully transparent colour keeps izumi's white. The Skip button and media menu stay unthemed (`data-theme-unthemed`), which the stylesheet's `@scope` stops at (Game mode measures that chrome from the page to draw it natively).
- **Freshness badge (`newBadge`).** A string display field for a ribbon on cards, the hero and the series page. `New Movie` for a film that started in the last 30 days. For any other title that started in the last 30 days: `New Season` when it is a sequel that started in the last 21 days, `New Series` when it is not a sequel (a sequel 22 to 30 days old gets neither and falls through). Otherwise `New Episode` while a running series' next episode, number 2 or later, is due within 7 days or was due at most 7 days ago; a film never reads it. A sequel is an anime title with a prequel relation; when the record lists no relations, as on cards and search results, it is sequel wording in the title: "Season 2", "2nd Season", "Part 2", "Cour 2" or a standalone II, III or IV ("Season 1" and "Part 1" are not sequels). The field is absent when no rule matches, including when the catalog gives no start date or next airing, so `when` tests it for presence.
- **Arrival (`upcoming`).** A string display field on episode cards for an episode that has not aired, so a template can print it where an aired episode prints its runtime: `Coming Friday, October 30`, the weekday, month and day in the viewer's locale (`Coming Friday 30 October` in British English), from the episode's airing time in the catalog's schedule (or its next-airing record) or, without one, the air day in the episode metadata. `Coming soon` when neither is known or the day has passed while the catalog still counts the episode unaired. Absent for an aired episode, so `when` tells the two apart: `{ "type": "text", "field": "upcoming", "when": { "field": "upcoming" } }`. izumi's own episode tiles use the same words when the day is known, except on the next episode, which keeps its "airing in" countdown, and keep "Not aired" otherwise.
- **Episode count in words (`episodeCountLabel`).** A string display field wherever `episodeCount` is bound: `1 Episode` for a single episode, `12 Episodes` otherwise, so a template does not pair `episodeCount` with a literal "Episodes" ("1 Episodes"). Absent when the catalog does not know the count (or gives 0), like `episodeCount`, so `when` tests it for presence.
- **Artwork on card templates.** A poster, search or Continue Watching card template that binds `keyart`, `logo` or `posterHd` (as artwork or in a `when` test) gets them. They are absent until the lookup lands, and for a title that has none, so pair them with a `when` test and a fallback. A card looks up once its top edge is less than one and a half screen heights below the top of the window (half a screen past the bottom edge; vertical only, so every card in a row near the screen counts, off-screen sideways or not), at most four lookups at a time across all cards, and the results are cached with the hero's and the series page's. The card paints its catalog art first, and the same title delivered again keeps the art it has. A card template that binds none of them registers no gate and looks nothing up. Ranked-list cards (`cards.ranked`) do not load them, and `ageRating` and `audio` are never looked up for cards.
- **Suggested tab name.** `detail.sections.labels.recommended` also takes `suggested` ("Suggested").
- **Player (`player`).** Six choices for izumi's own player, also accepted in the `mobile` and `tv` blocks (`buttons` is described with the TV controls below). Game mode keeps its own player and ignores all six; its hooks still render, but the stylesheet does not reach them (`data-theme-unthemed`).
  - `seekButtons: true` puts Rewind and Forward on either side of Play, inside `player.transport` (`player.control` with `data-control` `rewind` and `forward`). They step by the viewer's Seek duration setting (Settings → Player, 10 seconds by default), drawn inside each button as `player.control.step`. Desktop only: the Android player always has them, so the key changes nothing there, and Game mode never shows them.
  - `time`: `default` (izumi's "pos / dur", `player.time` with `data-variant="default"`), `remaining` (the time left, at the right end of the seek bar) or `split` (the elapsed time left of the bar, the total right of it), as `data-variant` `remaining`, `elapsed` and `total`; the `remaining` and `total` readouts render only once the duration is known. Desktop and Android; on Android the readouts stay in the timeline row, at its start and at its end beside full screen.
  - `title: "episode"`: the episode line under the title reads "E12" (`player.episode.number`) and the episode's own title (`player.episode.name`) instead of "Episode 12 / 24", and `player.episode` gains `data-season` and `data-season-episode` when the episode metadata knows the season. The name is left out when the episode has no title of its own (a placeholder such as "Episode 12") and while the viewer hides spoilers. Desktop and Android (where the title shows in landscape).
  - `paused: "summary"`: after five seconds paused without input, a "You're watching" summary (`player.summary`: the series title, the season, "Episode title: Ep. 12", the synopsis and "Paused"; the episode title and synopsis follow the spoiler setting) covers the video and the controls give way. Any input hides it and starts the wait again. Full player only: never docked, in picture-in-picture, in a phone-width window or a portrait phone, in Game mode, while loading or seeking, at the end of the file, or under an open menu, sheet, picker or prompt; on desktop also never with the stats overlay open or while a cast device plays the episode. On desktop the input that hides it also does what it always does. On Android the first touch on the video or press of the D-pad or OK only hides it and brings the controls back (on Android TV with focus on Play), while Back and the play/pause keys act as usual.
  - `window: "full"`: the windowed desktop player takes the whole window, as full screen does. The navigation (top bar or side rail) hides while a video plays and the video and the controls reach every edge; the window's own buttons stay over the top right corner and Back sits under the titlebar's drag strip. `app` (the default) keeps the video beside the side rail or under the top bar. Ignored by `layout: "docked"`, on phones and on Android.
  - Layout stays with the stylesheet. The desktop button row's groups are hooks (`player.row` holds `player.transport`, the `default` time and `player.actions`), so a stylesheet can flatten them (`[data-slot="player.controls"][data-variant="desktop"] :is([data-part="player.transport"], [data-part="player.actions"]) { display: contents }`) and order every control with `order` and `data-control`, or centre the transport in the bar (`[data-slot="player.controls"][data-variant="desktop"] [data-part="player.transport"] { position: absolute; left: 50%; translate: -50% 0 }`). Keep these rules on the desktop variant: the Android `player.transport` is an absolutely positioned overlay across the whole video that already centres Rewind, Play and Forward, so flattening or moving it there breaks it.
  - Reordering the desktop row: volume, options, tracks, cast and the subtitle line buttons each sit inside an unhooked wrapper (volume with its slider, the others with their popup; the three subtitle line buttons share one), so `order` must target the child of `player.actions` that holds the control, not the control: `[data-part="player.actions"] > :has(> [data-control="volume"]) { order: -1 }`. `[data-part="player.actions"] > :is([data-control="screenshot"], :has(> [data-control="screenshot"]))` reaches a control whether it is wrapped or not.
  - Every player button on both players: `:is([data-part="player.control"], [data-part="button"][data-control])`. On desktop Back and Play are `button` parts with `data-control`, so `player.control` alone misses them.
  - The desktop seek bar knob is placed with the `translate` property (an inline style), which applies after `scale` and `transform`, so a hover effect can grow it in place with either: `[data-part="player.seekbar"]:hover [data-part="player.seekbar.knob"] { opacity: 1; scale: 1.3; transition: scale 0.15s }`. Never set `translate` on it, which would replace the placement. The Android knob is placed with `left` and centred with `transform`, so grow it with `width` and `height` there.
  - The title at the top on desktop: stretch `player.bottom` over the whole video so it becomes the heading's containing block, keep its rows at the bottom, shorten its gradient, and place `player.heading` absolutely: `[data-slot="player.controls"][data-variant="desktop"] [data-part="player.bottom"] { top: 0; display: flex; flex-direction: column; justify-content: flex-end; background: linear-gradient(to top, rgb(0 0 0 / 0.85), transparent 12rem) }` and `[data-slot="player.controls"][data-variant="desktop"] [data-part="player.heading"] { position: absolute; inset: 1rem 8rem auto; text-align: center }`. The side insets keep it clear of Back; the bar stays click-through, so clicks still reach the video and Back.
- **Motion.** Two choices for themes that copy a streaming site: a hover preview that grows out of the card, and a muted trailer over the hero or the series art. Both are for a mouse on a desktop: a phone (or a window 640 px wide or less), an Android device, a TV and Game mode get neither, and the hover preview also stays closed in controller mode.
  - `cardPreview: "expand"` (top level; `popup` is izumi's own, `none` switches the preview off). Hovering a card that opens the classic popup for 500 ms opens a panel 1.5 times as wide as the card's artwork, centred on that artwork and kept inside the window (8 px from the edges, clear of the side rail). It scales out of the card over 300 ms and back into it over 220 ms once the pointer has been off card and panel for 60 ms (no scaling under reduced motion). Its artwork is always 16:9, so it is made for landscape cards: a 237 × 133 card opens at about 356 × 200, and a portrait poster opens into a wide picture. The panel is a layer on `<body>`, outside the card, so card selectors do not reach it; style the `preview` parts. `preview.art` shows the banner with the title's trailer playing over it (YouTube only), and the title logo (`preview.logo`) at its bottom left when the card's template binds `logo` (see "Artwork on card templates"), else the title (`preview.title`). Under the art, `preview.actions` holds round `preview.action` buttons named by `data-action`: `play` and `details` (both open the series page, as a click anywhere on the preview does), `list` (the device watchlist) and `favorite` (AniList; only while signed in). Then `preview.meta` (the score, then format, season, episodes and status) and `preview.genres` (up to three), all inside `preview.body`. The panel is placed against the card's first artwork or image; a card template whose artwork is narrower than the card (a numeral beside a poster) names the box it grows from with `part: "preview.anchor"` on that node.
  - `hero.preview` and `detail.preview` (`"trailer"`; the default is `none`, and both are accepted inside `mobile` and `tv`, where they do nothing). The title's trailer loads, hidden and muted, in a layer (`hero.video` or `detail.video`) a second after the slide or page shows, and fades in over the artwork once a dwell has passed (3 s on the Home hero, 1.5 s on the series page) and it has played for 4.5 s (YouTube draws its own play/pause controls over the first 4 s of playback, so the start stays hidden), runs once, muted and without YouTube's captions, and fades out over 500 ms just before its end, leaving the artwork. A stall hides it at once until it has played another 4.5 s; hover-preview trailers do the same, also around each loop. Once means once per visit: it does not loop, and a trailer that ran to its end does not play again until you leave Home (or the series page) and come back, so an idle Home soon rotates its artwork only. The layer has `data-state="playing"` from the moment the video first shows until it ends, and its mute button (`hero.mute`, `detail.mute`) shows meanwhile. Like a streaming site's, the button fades away after 3 s without pointer movement or a key press and fades back on the next one, and keyboard focus keeps it; it has `data-idle` while faded, so a theme that wants it always visible sets `[data-part="hero.mute"][data-idle] { opacity: 1 }`. The hero and series trailers share one mute state, which starts muted each session; the hover previews keep their own, and unmuting one never unmutes the other. izumi's own hero and series banner put the layer over the artwork and under their gradients; so do the desktop overlay series page and the series pages of catalog movies and shows. A width-scaled series banner (`detail.bannerScale: "banner"`) plays none: the page content covers it, so its mute button could not be clicked. A hero template places it itself (below).
    - Rotation. While a slide's trailer plays, the hero's auto-advance waits and its progress marker pauses (`.hero-progress`). When the trailer ends on its own, the hero moves to the next slide (when it has more than one, and `hero.rotate` is not `false`). The wait starts when the video plays, so a short `interval` (5 s at least) can advance before a trailer starts.
    - What stops it. Scrolling the page (Home or the series page) more than 100 px, opening the player or the full trailer dialog, hiding or minimising the window and a hover preview with a trailer (so two videos never play at once) take the trailer away at once. None of them advances the hero: its interval and progress marker start over. When the cause is gone the dwell starts over and the trailer plays again from the start, unless it already ended.
    - Where it stays out. Besides the devices above, it is off under reduced motion (the Motion setting, or the system's when the setting is System), when the system asks to save data and when the viewer turns off Theme trailers (Settings → Appearance, on by default). The artwork stays then, as it does for a title with no YouTube trailer or when the video cannot load.
  - `trailer` artwork (hero templates). `{ "type": "artwork", "artwork": "trailer" }` marks where a template hero plays its trailer. It is a box the video fills, not an image, so give it `"style": { "anchor": "fill" }` like the backdrop and put it in the hero's `overlay` right after the backdrop artwork: an overlay stacks its artwork nodes in order and its other children above them, so the video sits over the art and under the copy. Without the node a template hero plays no trailer, whatever `hero.preview` says. Use one. Anywhere else (a card, a badge, the series header) the node renders nothing, and a `when` test cannot name it. The mute button sits near the top right corner of the node's box, above the template's copy: its z-index works inside the template's own isolated stacking context. What traps it under the copy is a stacking context on the `trailer` node or on `hero.video` itself (a `transform`, `opacity` below 1, a `filter`), so animate or scale `[data-part="hero.video"] iframe`, never the node or `hero.video`, and scale it with the `scale` property: its centring is a `transform`.
  - Recipes. Fold the synopsis away while a trailer plays and bring it back when it ends: `[data-slot="home.hero"]:has([data-part="hero.video"][data-state="playing"]) [data-part="hero.synopsis"] { opacity: 0; transition: opacity 0.5s }` (izumi's own banner has that part; a template names its own, so use the `part` of its description text). Give the expanding preview a dark panel with outlined buttons: `[data-part="preview"][data-variant="expand"] { background: #181818; box-shadow: 0 3px 10px rgb(0 0 0 / 0.75) }`, `[data-part="preview.action"]:not([data-action="play"]) { background: rgb(42 42 42 / 0.6); border-color: rgb(255 255 255 / 0.5) }` and `[data-part="preview.meta"] { color: #bcbcbc }`.
- **TV controls.** Four additions for a look driven by a D-pad. Put them in the `tv` block: anchoring answers arrow and pad navigation, so in the shared presentation a desktop keyboard's arrows would anchor too (a mouse, a wheel and a touch scroll never do).
  - Anchored rows (`focus: "anchor"` on `rows.defaults` or a row; `default` is izumi's own reveal). Carousels only: a `grid` row ignores it. The row (`[data-slot="row"]`) carries `data-row-focus="anchor"`. Moving along the row slides its track over 650 ms (`cubic-bezier(.2,.8,.2,1)`) until the focused card's left edge sits where the first card rests (the track's left padding). It clamps at the track's ends, so a theme adds trailing padding when the last cards must reach the first column. Moving up or down into the row scrolls the page over 830 ms on the same curve until the row's top, its heading included, sits at the row's `scroll-margin-top`, which a stylesheet sets: `[data-slot="row"] { scroll-margin-top: 137px }`. With none (0) the row stops 16 px under the top bar (`--theme-shell-top`, the bar's height); the page clamps at its ends too. A held key's repeats and reduced motion (the Motion setting, or the system's) jump instead of animating, and Up into the Home hero still scrolls to the top. On a TV, in Game mode and in controller mode, Up or Down into an anchored row lands on the card nearest the first column at the row's current scroll (the later one on a tie).
  - Expanding tile. The focused card is `[data-part="card"]:focus-within`: poster and search cards keep focus on their link, a Continue Watching card is focusable itself, and `:focus-within` matches both (`[data-theme-card]` marks poster and search cards only). Widen it in the TV scope: `[data-surface="tv"] [data-row-focus="anchor"] [data-part="card"]:focus-within { width: 34rem !important }`. The `!important` beats the inline width that a row's `width` writes on the card, and a card template or a row `width` makes the link inside follow the card. The width may animate through a CSS `transition` of `width`, `min-width`, `max-width` or `flex-basis`: when focus moves, a card before the focused one that is still shrinking is counted at the width of a card at rest, so the slide aims for where the shrink will leave the focused card, and for 1 s after each sideways move every such transition that ends in the track re-measures and slides the rest of the way (keep the transition under a second). A keyframe `animation` of the width, or a transition of `inline-size` or any other property, is neither predicted nor re-checked, and the track lands short by the difference: animate those inside the card instead.
  - Caption template (`captionTemplate` on `rows.defaults` or a row). A template like a card's (the usual 96 nodes and eight levels, no `action` nodes) drawn in `row.caption` in place of the title and detail line. It needs `caption: "focus"` and a pad in use, as before, and its nodes carry their own `part`s. It is bound to the focused card's title with the display fields a poster card sees: `title`, `description` (the synopsis; `"style": { "lines": 2 }` clamps it to two lines), `genres`, `genre`, `genre2` and `genre3`, `format`, `kind`, `year` (the season, `Fall 2023`) and `startYear`, `season`, `status`, `score` and `scoreValue`, `episodeCount` and `episodeCountLabel`, `duration` and `durationLong`, `studio`, `creators`, `starring`, `members`, `newBadge`, `airingIn` and `nextEpisode`, `poster` and `backdrop`. The caption looks nothing up, so `keyart`, `ageRating` and `audio` are absent. A Continue Watching card binds what its own `continue` template sees: the resume episode (`episodeNumber`, `episodeNo`, `episodeTitle`, `episodeCode`, `timeLeft`, `progress`, `still`, and `description` as the episode's synopsis) with only the few series fields a Continue row loads (`title`, `format`, `status`, `episodeCount`, `episodeCountLabel`, `nextEpisode`, `airingIn`, `poster`, `backdrop`), so `genres`, `score`, `year` and `season` are absent there; `episodeNo` and `timeLeft` keep its "Ep 5 · 12m left" line. Poster, search and Continue Watching cards take part; any other card in the track keeps the title and detail line (`row.caption.title`, `row.caption.meta`). A row with a caption template loads the synopsis in Game mode too, where other rows leave it out. `row.caption` has `data-active` while a card in its row has focus; with a template it stays laid out but hidden otherwise. While nothing in the row has focus yet the template renders on an empty model, so give it a `minHeight` if the rows below must not move when it fills. The template is drawn afresh on every focus move, so a CSS animation on it replays for each card: `[data-part="row.caption"] > * { animation: caption-in 0.25s ease-out }` with a top-level `@keyframes caption-in { from { opacity: 0 } }`.
  - Grid keyboard (`tv.search.keyboard: "grid"`; `default` is izumi's own). Accepted only inside `tv` (a `search` block anywhere else is refused) and shown on a TV surface only, an Android TV or Game mode. The Search page docks it on the left (`search.layout` holds `search.keyboard` and the page): six columns of `search.key` buttons, Space and Backspace on the first line (three columns each), then `abcdef`, `ghijkl`, `mnopqr`, `stuvwx`, `yz1234` and `567890`, then a full-width Clear on the last line, each named by `data-key` (`space`, `backspace`, `clear` or the character). Keys type lowercase into the page's search field and fire its input event, so results update as they do for typed text; Space never leads the text or doubles, Backspace drops one character and Clear empties the field. A theme that wants the six columns alone hides Clear: `[data-part="search.key"][data-key="clear"] { display: none }`. The keyboard is `position: sticky` 1rem under the top bar (`top: calc(var(--theme-shell-top) + 1rem)`), so it stays beside the results as they scroll; set `top` on `search.keyboard` to move it. Controller focus starts on "a". While the keyboard is up the field is `inputmode="none"`, so neither the system keyboard nor izumi's on-screen keyboard opens for it. Offline, where Search is unavailable, there is no keyboard.
  - Player buttons (`player.buttons`: `restart`, `next` or both, each once; an empty list is valid). Put it in the `tv` block too: on Android, Restart, Rewind, Play, Forward and Next do not fit across a narrow phone. Both are `player.control` buttons named by `data-control`. On Android (phones and Android TV) Restart sits before Rewind and seeks to the start, and Next sits after Forward and plays the next episode; Next is `disabled` while there is no next aired episode. The desktop player shows `restart` only, first in `player.transport` (before Previous) and seeking to the start; it ignores `next`, because its own Next appears whenever a next episode exists. Game mode ignores the key.
- **Platforms.** A catalog listing keeps `platforms` to `desktop` and `phone`, because an older client rejects a catalog that holds any other value. A theme with a TV variant says so with a `TV` tag in the listing's `tags`.

### Styling hooks

Theme stylesheets target these attributes, never Tailwind classes: `[data-slot="…"]` for page regions and `[data-part="…"]` for components, with state attributes such as `[data-active]`, `[data-variant="…"]` and `[data-layout="…"]`. The list lives in `src/lib/themes/hooks.ts`; `hooks.test.ts` fails if the markup and the list drift apart, so a documented hook is only removed or renamed deliberately. Template nodes add their own `data-part` names (`part` in a template).

Never give `watch.stage` or its ancestors a background: the video is drawn behind the page, and the app pins that path transparent with inline `!important`.

A horizontal scroller made in theme CSS must pair `overflow-x: auto` with `overflow-y: hidden`; the client clamps row tracks and template `nowrap` rows itself.

```css
[data-slot="nav.side"] { background: #101014; }
[data-part="nav.item"][data-active] [data-part="nav.item.label"] { font-weight: 700; }
[data-part="card"][data-family="poster"] [data-part="card.title"] { font-family: var(--font-heading); }
[data-slot="detail"][data-variant="desktop"] [data-part="fact.label"] { text-transform: uppercase; }
```

State values:

| Attribute | On | Values |
|---|---|---|
| `data-active` | `nav.item`, `hero.dot`, `tab`, `chip`, `page-number` | present when selected, absent otherwise |
| `data-past` | `hero.dot` | present on the markers of slides before the current one |
| `data-variant` | `nav.item` | `menu` (the Categories menu button; `data-active` while it is open), `screen` (a catalog screen in the drawer navigation) |
| `data-screen` | `nav.item` (`data-variant="screen"`) | the catalog screen: `auto`, `anilist`, `kitsu`, `tmdb`, `stremio`, `jvm`, `merged`, `custom:<id>` or `source:<package>` |
| `data-dest` | `nav.item` (every bar, rail, drawer and panel), `home.header.action`, `button` (profile-header block buttons) | `home`, `schedule`, `downloads`, `watch`, `settings`, `search`, `trakt`, `letterboxd`, `library`, `browse`, `categories` (drawer only); none on the Categories menu button. People reorder their destinations, so style one by `data-dest`, never by position (`:nth-child`) or link target |
| `data-chrome` | `<html>` (`:scope` in a theme stylesheet) | `shown`, `hidden`, `collapsed`: the phone scroll-chrome state (`shell.bottomNav.hide`, `threshold`, `idle`), also on pages that hide the bottom bar |
| `data-surface` | `<html>` (`:scope` in a theme stylesheet) | `tv` while a theme is active on an Android TV or in Game mode (API 6) |
| `data-state` | `nav.bottom` | `shown`, `hidden`, `collapsed` (the same state as `data-chrome`) |
| `data-count` | `nav.bottom` | the number of destinations on the bar, Home included (also the `--nav-items` custom property) |
| `data-variant` | `nav.categories.link` | `genre` |
| `data-variant` | `home` | `offline`, `anilist`, `merged`, `catalog` |
| `data-variant` | `home.hero` | `template`, `phone`, `desktop` (the desktop banner is `detail.banner` on a series page) |
| `data-state` | `home.hero` | `loading` on the placeholder shown while the featured titles load |
| `data-state` | `hero.slide` | `leaving` on the outgoing artwork during a `fade` transition |
| `data-state` | `hero.video`, `detail.video` | `playing` while the trailer plays (API 6) |
| `data-variant` | `hero.indicator` | `default`, `bars`, `dots`, `pills`, `counter` |
| `data-variant` | `card.badge` | `new` (a title its source flags as new; the tag reads "New") |
| `data-layout` | `row` | `carousel`, `grid` |
| `data-row`, `data-role` | `row` | the row's stable id; the role is the part after its `:` (the whole id when it has none) |
| `data-row-focus` | `row` | `anchor` on a carousel whose theme sets `focus: "anchor"` (API 6); absent otherwise, grids included |
| `data-active` | `row.caption` | present while a card in that row has focus; a template caption stays laid out but hidden while it is absent |
| `data-family` | `card` | `poster`, `search`, `continue`, `preview` |
| `data-state` | `card.overlay` | `resolving` while a Continue card looks up its source (also over a `continue` template) |
| `data-variant` | `preview` | `expand` (API 6 `cardPreview: "expand"`) |
| `data-caption` | `block.latest-episodes` | `below`, `overlay` |
| `data-aired` | `block.item` (airing-today) | present once the episode has aired |
| `data-key` | `block.stat` | `episodes`, `titles` |
| `data-button` | `nav.bumper`, `hints.item`, `hints.glyph` | `a`, `b`, `x`, `y`, `l1`, `r1`, `l2`, `r2`, `start`, `select`; `l2r2` on `hints.item` |
| `data-family` | `hints.glyph` | `deck`, `xbox`, `playstation`, `nintendo` |
| `data-layout` | `detail` | `stack`, `split`, `overlay` |
| `data-variant` | `detail` | `phone`, `desktop` |
| `data-variant` | `detail.facts` | `table`, `cards`, `chips` (none for a template) |
| `data-variant` | `detail.countdown` | `compact`, `long`; API 4 `words`, `full`, `date` |
| `data-variant` | `detail.list-button` | `full` (the full-width button) |
| `data-action` | series page actions: `button`, `detail.action`, `detail.list-button` | `play`, `save`, `share`, `download` (`button`: every series Play button, the Watchlist button (still named `save`), Share and the header's Download button); `trailer`, `more` (`detail.action`; More is on the desktop bar and overlay too, opening the options menu); `list` (`detail.list-button`, also inside the phone's More menu) |
| `data-state` | `detail.list-button` | `listed` while the title is on a tracker list |
| `data-state` | `button` with `data-action="save"` | `saved` while the title is on izumi's Watchlist (the button toggles it in one press; other lists are under More) |
| `data-state` | `button` with `data-action="download"` (the header's Download E{n}) | the download of the episode it names, as on `episode.download`: `none` (a tap queues it), `queued`, `progress` (downloading or paused), `done`; `--download-progress` is the share downloaded ("42%") |
| `data-action` | a `studio` action of the `detail.header` or `detail.facts` template (API 4) | `studio` |
| `data-action` | `preview.action` | `play`, `list`, `favorite`, `details` |
| `data-state` | `button` with `data-action="play"` (every series Play button) | `start` (nothing watched or opened yet, or offline without progress), `resume` (Play continues the series: an episode is finished, or one was opened here, which Play then opens, as Continue Watching does, or the episode Play opens has a saved position, such as an episode 1 left part-way) |
| `data-episode` | `button` with `data-action="play"` | the episode Play opens (`3`), for wording such as `content: "Resume E" attr(data-episode)` |
| `data-episode` | `button` with `data-action="download"` | the episode the header's Download names and queues (the one Play opens) |
| `data-season`, `data-season-episode` | `button` with `data-action="play"` | the season of the episode Play opens (`1`) and its number within that season (`3`), when the episode metadata knows them, so "Play S1 E3" (`content: "Play S" attr(data-season) " E" attr(data-season-episode)`) matches the episode cards' `episodeCode`; absent otherwise |
| `data-expanded` | `detail.actions` | present while More has unfolded Save, Share and Trailer (`detail.actions: "expand"`, phones) |
| `data-season-label` | `detail.section-title` of `data-section="episodes"` | the one season the list shows: `Season 1` for a TV, TV short or ONA title with no other season, `Specials` for an OVA or special; absent for a film, a title with other seasons (without a season picker, any prequel or sequel), or one the page cannot tell yet |
| `data-solid` | `detail.bar` | present once the artwork has scrolled under the bar |
| `data-expanded` | `detail.synopsis` | present while a phone synopsis is open: tapped open, or opened by its `detail.synopsis.more` button (`detail.synopsis` `more: "expand"`) |
| `data-pending` | `detail` | present while the series record loads (the page shows the tapped card's record and placeholders) |
| `data-art` | `detail.banner`, `detail.backdrop`, `hero.art` on a series page | `banner`, `keyart`, `poster` (API 4 `art: "portrait"`), `wash`, `pending`, `cover` (see the series page's header art) |
| `data-key` | `fact` | `format`, `episodes`, `status`, `aired`, `season`, `duration`, `studio`, `source`, `country`, `score`, `members`, `genres`, `progress`, `synonyms`; API 4 `year`, `ended`, `favourites`, `author`, `romaji`, `english`, `native` |
| `data-relation` | `relation` | the relation type in lower case, as the catalog names it (AniList: `sequel`, `prequel`, `side_story`, `parent`, `spin_off`, `alternative`, `adaptation`, `summary`, `character`, `source`, `compilation`, `contains`, `other`); `recommended` on a recommendation the Relations section holds (`sections.relations.recommended: "append"`) |
| `data-media` | `relation` | the kind of the related title: `anime`, `manga`, `novel` (a light novel) or `one-shot`; absent when the catalog does not say |
| `data-active` | `detail.rating.segment` | present on the steps the score fills (bar and stars), or on the chosen number (numbers) |
| `data-episode` | `detail.progress` | the episode the series Play button opens |
| `data-variant` | `episode` | `template`, `thumb`, `compact`, `number`, `row` |
| `data-filler` | `episode.continue` | present when that episode is a known filler |
| `data-variant` | `episodes.seasons` | `chips`, `posters`, `dropdown` |
| `data-active` | `season` | present on the title being viewed |
| `data-open` | `season.toggle` | present while the season list is open |
| `data-open` | `episodes.range` | present while its list is open |
| `data-variant` | `episodes.menu` | `more`, `range`, `seasons`, `context` |
| `data-control` | buttons in `episodes.menu` | `sort`, `layout`, `search`, `download`, `queue`; the chosen option is `data-active` |
| `data-variant` | `episodes.toolbar` | `bar`, `header` |
| `data-variant` | `episodes.sort` | `tabs`, `flip` |
| `data-dir` | `episodes.sort` | `asc` (oldest first), `desc` (newest first) |
| `data-layout` | `episodes.layout` | `cards`, `compact`, `grid` (the Appearance setting) |
| `data-active` | `episodes.search`, the options inside `episodes.sort` and `episodes.layout` | present while the search is open or the option is chosen |
| `data-state` | `episode` | `watched`, `partial` (started, not finished), `resume` (the episode the series Play button opens, the one `data-next` marks, while not started; no other episode carries it), `unwatched`, `unaired` |
| `data-next` | `episode` | present on the episode the series Play button opens |
| `data-filler` | `episode` | present on a known filler episode |
| `data-state` | `episode.download` | `none` (not downloaded, or failed: a press queues it again), `queued`, `progress` (downloading or paused), `done` |
| `data-rank` | `chip` (a tag of `detail.tags`, or of a reading page) | the tag's rank, a whole percent (`94`); its text is the tag's `chip.meta` |
| `data-layout` | `watch` | `full`, `docked` |
| `data-flow` | `watch` | `page` on a page-flow watch view (absent otherwise) |
| `data-block` | `watch.block` | `toolbar`, `info`, `episodes`, `comments` |
| `data-item` | `watch.toolbar.item`, `watch.toolbar.menu` | `server`, `episode`, `release`, `download` |
| `data-state` | `watch.toolbar.item` | `open`, `closed` |
| `data-state` | `watch.toolbar.option` | `active` on the current server, episode or release, or a finished download |
| `data-variant` | `watch.episodes` | `right`, `below` |
| `data-variant` | `watch.comments` | `inline`, `sheet` |
| `data-control` | `player.control`, and `button` in the player | `back`, `restart` (API 6 `player.buttons`), `previous`, `rewind`, `play`, `forward`, `next`, `volume`, `options`, `comments`, `tracks`, `audio` and `subtitles` (API 7 `player.trackButtons: "text"`, in place of `tracks`), `subtitle-previous`, `subtitle-replay`, `subtitle-next`, `cast`, `bookmark`, `screenshot`, `pip`, `fullscreen` |
| `data-kind` | `player.skip` | `op`, `ed`, `recap`, `preview` |
| `data-kind` | `player.card` | `op` or `ed`: which one plays while the card is up |
| `data-scrubbing` | `player.seekbar.knob` (desktop) | present while the seek bar is dragged, when the knob follows the pointer instead of the playhead; the Android knob never carries it |
| `data-variant` | `player.time` | `default` (the "pos / dur" readout in the button row), `elapsed`, `remaining`, `total` |
| `data-episode` | `player.episode`, `player.summary` | the episode number |
| `data-season` | `player.episode`, `player.summary` | the season number (with `player.title: "episode"`, when known) |
| `data-variant` | `home.main` | `lead` on the full-width rows above the side column (`layout.asideStart`) |
| `data-variant` | `search` | `anilist-scope`, `anilist`, `merged`, `catalog` |
| `data-variant` | `search.title` | `explore` while a genre, studio or voice actor is being explored (the heading is then shown) |
| `data-filter` | `search.filter` | `genres`, `format`, `status`, `season`, `year`, `sort`, `advanced`, `clear`; `type`, `genre`, `source`, `source-filters` on other catalogs |
| `data-active` | `search.filter` | present while the filter is set (a selection, a value other than the default) |
| `data-variant` | `search.grid` | `grid`, `list` (the browse layout) |
| `data-state` | `search.grid` | `loading` on the placeholder grid shown while more results load |
| `data-key` | `search.key` | `space`, `backspace`, `clear`, or the character the key types (`a`–`z`, `0`–`9`) (API 6) |
| `data-variant` | `button` | `primary`, `secondary`, `ghost`, `icon` |
| `data-variant` | `tabs` | `underline`, `pills`, `segmented`, `bar` |
| `data-tab` | `tab` (series page) | `overview`, `episodes`, `relations`, `characters`, `recommended`, `information` (API 4, when `sections.tabs` lists it) |
| `data-section` | `detail.section` | `overview`, `episodes`, `relations`, `characters`, `recommended`, `information` (API 4, when `sections.tabs` lists it) |

#### Shell

| Hook | Kind | What | States |
|---|---|---|---|
| `page` | slot | The routed page content (the app's `<main>`). |  |
| `nav.side` | slot | The side navigation rail. |  |
| `nav.top` | slot | The top navigation bar (`shell.nav: "top"`). `data-scrolled` once the page has scrolled from its top (a bar clear over the top of a page, solid below it). | `data-scrolled` |
| `nav.bottom` | slot | The bottom tab bar (phones, or `shell.nav: "bottom"`). `data-state` is the scroll-chrome state, the same as `data-chrome` on `<html>`. `data-count` and the `--nav-items` custom property are the number of destinations on it, Home included, so a pill can be sized to them (`width: calc(var(--nav-items) * 56px)`) without counting links. | `data-state`, `data-count` |
| `nav.item` | part | A navigation destination link, the Categories menu button (`data-variant="menu"`), or a catalog screen in the drawer navigation (`data-variant="screen"`, the screen named by `data-screen`). A theme screen (API 8 `layout.screens`) has `data-dest="screen"` and its id in `data-screen`. `data-dest` names the destination on every bar, rail, drawer and panel. | `data-active`, `data-variant`, `data-dest`, `data-screen` |
| `nav.item.icon` | part | The icon of a navigation destination. |  |
| `nav.item.label` | part | The label of a navigation destination. |  |
| `nav.item.indicator` | part | The active destination's marker on the bottom bar (`data-variant` `line`, `pill` or `dot`, as `shell.bottomNav.indicator`). | `data-variant` |
| `nav.action` | part | A bar or rail control that is not a destination, named by `data-action`: `incognito` (`data-active` while on), `settings` (`data-active` on Settings) and `account` (the account or profile button). | `data-action`, `data-active` |
| `nav.action.label` | part | The label of a `nav.action` (visually hidden on a top bar until a theme shows it). |  |
| `nav.action.icon` | part | The box around the icon of a `nav.action`: the incognito mask, the settings cog, or the account avatar (or its sign-in icon). |  |
| `search.field` | part | A search input: the global search overlay, the theme top bar's search field, or the Search page's own field. |  |
| `search.suggestions` | part | The live results panel under the top bar's search field while typing. |  |
| `search.suggestion` | part | One live result; the keyboard-highlighted one has `data-active`. | `data-active` |
| `search.suggestion.poster` | part | A live result's poster. |  |
| `search.suggestion.title` | part | A live result's title. |  |
| `search.suggestion.meta` | part | The format, episode count, year and status line of a live result. |  |
| `search.suggestion.all` | part | The "View all results" link at the end of the panel. |  |
| `nav.menu` | part | The menu button that opens the drawer: on the top bar, or floating at the top left with the drawer navigation (`shell.nav: "drawer"`, hidden while a pad is in use). |  |
| `nav.pending` | part | A thin track along the top of the window while a page takes more than a moment to open (its code loading, a heavy page building). Never shown for a quick change. |  |
| `nav.pending.bar` | part | The segment that sweeps along `nav.pending`, in the primary colour. |  |
| `nav.bumper` | part | The L1 or R1 glyph at either end of the top bar's tabs (`shell.top.bumpers`, pad in use). | `data-button` |
| `nav.start` | part | The cell before the brand on a top bar that centres it (`shell.top.brand: "center"`): the menu button, the destinations and the Categories menu. It clips what does not fit instead of running under the brand. A bar with the brand elsewhere has none. |  |
| `nav.end` | part | The cell after the brand on a top bar that centres it: the search field (when it sits at the end), then the incognito, settings and account `nav.action` buttons, right-aligned. A bar with the brand elsewhere has none. |  |
| `nav.spacer` | part | The empty flexible gap that pushes the `nav.action` buttons to the bottom of the side rail, or to the end of a top bar whose brand is not centred. It holds the search field when the bar puts it in the middle (`shell.top.search: "field-center"`). |  |
| `nav.drawer` | slot | The side drawer of destinations (top bar `menu: "drawer"`, or the whole navigation with `shell.nav: "drawer"`); items are `nav.item`. |  |
| `nav.drawer.head` | part | The brand at the top of the drawer navigation (`shell.nav: "drawer"`): izumi's mark and name, a link Home. |  |
| `nav.drawer.list` | part | The scrolling list of a drawer between its head and its foot: the destinations, then (drawer navigation) the catalog screens. |  |
| `nav.drawer.heading` | part | The Screens heading in the drawer navigation, over the catalog screens (`nav.item` with `data-variant="screen"`). |  |
| `nav.drawer.foot` | part | The row at the bottom of the drawer navigation: the account, incognito and settings `nav.action` buttons. |  |
| `nav.panel` | slot | The pinned menu panel down the left (top bar `menu: "side"`); items are `nav.item`. |  |
| `nav.categories` | slot | The Categories menu panel (top bar `categories`). |  |
| `nav.categories.heading` | part | The Genres heading in the Categories menu. |  |
| `nav.categories.link` | part | A Categories menu link; genre links carry `data-variant="genre"`. | `data-variant` |
| `hints.glyph` | part | A controller button's printed label: round for face buttons, a pill for bumpers, triggers and the menu buttons. | `data-button`, `data-family` |
| `hints` | slot | The controller button-hint bar along the bottom (`shell.hints`). |  |
| `hints.item` | part | One prompt: its glyph (two for the page-tab triggers, `data-button="l2r2"`) and label. | `data-button` |
| `hints.label` | part | What the button does for the focused element. |  |
| `home.header.action` | part | A destination icon in the phone Home app bar (`home.header`), one per destination placed at the top; `data-dest` names it. | `data-dest` |
| `home.header.actions` | part | The row holding the `home.header.action` icons. |  |

#### Home

| Hook | Kind | What | States |
|---|---|---|---|
| `home` | slot | The Home page. | `data-variant` |
| `home.hero` | slot | The featured banner on Home. While its titles load, a placeholder with `data-state="loading"` holds its place, with the `data-variant` of the hero that replaces it (`template`, `phone` or `desktop`) and `.skeloader` shimmer inside. | `data-variant`, `data-state` |
| `hero.slide` | part | The current slide (the artwork layer). During a `fade` transition the outgoing artwork stays under it as a second `hero.slide` with `data-state="leaving"`. | `data-state` |
| `hero.art` | part | The slide artwork image. On a series page `data-art` names the artwork it shows. | `data-art` |
| `hero.scrim` | part | A gradient over the artwork. |  |
| `hero.video` | part | API 6 `hero.preview: "trailer"`: the layer the muted trailer plays in, over the slide artwork of the desktop banner or at the `trailer` artwork of a hero template; `data-state="playing"` while it plays. | `data-state` |
| `hero.mute` | part | The mute button of the trailer in `hero.video`. `data-idle` while it has faded away, after 3 s without pointer movement or a key press; the next one brings it back. Keyboard focus keeps it. | `data-idle` |
| `hero.logo` | part | The title logo, when the show has one. |  |
| `hero.title` | part | The text title, when there is no logo. |  |
| `hero.meta` | part | The facts line (format, episodes, score, status). |  |
| `hero.synopsis` | part | The description (desktop). |  |
| `hero.actions` | part | The Watch, Details and Favorite buttons. |  |
| `hero.indicator` | part | The slide marker row. | `data-variant` |
| `hero.dot` | part | One slide marker. | `data-active`, `data-past` |
| `hero.dot.track` | part | The drawn shape of a slide marker (its bar, dot or pill). |  |
| `hero.dot.fill` | part | The timed fill inside a bar marker (indicator style `bars`). |  |
| `hero.counter` | part | The `n / N` counter (indicator style `counter`). |  |
| `hero.edge` | part | A hover arrow at the left or right edge of the featured banner (`data-dir` `previous` or `next`). | `data-dir` |
| `row` | slot | A titled row or grid of cards, on Home and elsewhere. Home rows carry their stable id and role. | `data-row`, `data-role`, `data-layout`, `data-row-focus` |
| `row.header` | part | The row heading bar. |  |
| `row.title` | part | The row title. |  |
| `row.step` | part | A row's scroll arrow beside its track (`data-dir` `previous` or `next`); izumi shows it while the row is hovered and can scroll that way. | `data-dir` |
| `row.more` | part | The row's view-more link. Continue Watching has one (to the Library) only when the theme sets `heading.viewMore` on that row itself. |  |
| `row.track` | part | The scrolling track or grid holding the cards. |  |
| `row.skeleton` | part | A placeholder card in a Home row while the row loads (`.skeloader`): posters, or 16:9 cards on Continue Watching. A tabbed grid's placeholder posters carry it too, inside `block.grid`. |  |
| `row.pending` | part | A placeholder row on a catalog Home: a title bar placeholder and `row.skeleton` cards. Home builds the rows near the screen, and a row further down waits as this until it comes near; while the first titles load, the placeholder rows carry `data-state="loading"`. |  |
| `row.caption` | part | The focus caption line under a row (`caption: "focus"`, pad in use), `data-active` while a card in that row has focus. With API 6 `captionTemplate` it holds the template's nodes instead of `row.caption.title` and `row.caption.meta`, drawn afresh on every focus move; while no card in the row has focus it stays laid out but hidden. | `data-active` |
| `row.caption.title` | part | The focused card's full title in the caption. |  |
| `row.caption.meta` | part | The focused card's detail line: episode, episode title and time left on Continue Watching; format, season and episodes on posters. |  |
| `row.empty` | part | The empty state inside the Continue Watching track while there is nothing to continue: only with `empty: "shown"` on that row (`rows.byId.continue` or its id); izumi's own Home leaves the row out instead. |  |
| `row.empty.text` | part | The line of the Continue Watching empty state ("Nothing to continue yet"). |  |
| `row.empty.action` | part | The Browse link of the Continue Watching empty state (opens Search). |  |

#### Home blocks

| Hook | Kind | What | States |
|---|---|---|---|
| `home.header` | slot | The phone Home app bar: the wordmark and the top icons. |  |
| `home.main` | slot | The main column of Home; the rows above the side column (`layout.asideStart`) are a second one with `data-variant="lead"`. | `data-variant` |
| `home.aside` | slot | The side column of Home, holding blocks placed in the aside. |  |
| `pagination` | part | Page controls under a block: numbered pages, the arrows alone (`data-variant="arrows"`) or a Load more button. | `data-variant` |
| `page-step` | part | The previous or next arrow of a block's page controls (`data-dir` `previous` or `next`), disabled at either end. | `data-dir` |
| `page-number` | part | A page button: a numbered page under a block, Prev/Next under the episode list, or an entry of the episode range picker. | `data-active` |
| `block.title` | part | A block heading. |  |
| `block.tabs` | part | The strip holding a tabbed grid's tabs (a `tabs`), above `block.grid`. A block with a single tab has none. |  |
| `block.grid` | part | The poster grid of a tabbed grid; a stylesheet sets its gaps and columns. |  |
| `block.genre-chips` | slot | Genre shortcuts: an All chip and one chip per genre (each a `chip`). |  |
| `chips.track` | part | The row holding a genre-chips block's chips (a wrapping row; a stylesheet can make it one sideways rail). |  |
| `chips.step` | part | A scroll arrow either side of the genre chips (`data-dir` `previous` or `next`): hidden (`display: none`) until a stylesheet shows it, disabled while the rail cannot scroll that way. | `data-dir` |
| `block.latest-episodes` | slot | Newly aired episodes as a grid of stills. Items reuse `episode.still`, `episode.number`, `card.title` and `card.meta`. `data-caption` is `below` or `overlay`. | `data-caption` |
| `block.item` | part | One entry in a block (an episode, a poster, a ranked title or an airing). | `data-aired` |
| `block.tabbed-grid` | slot | A tab strip (`tabs`) over a poster grid; each poster is a `block.item` holding a `card`. |  |
| `block.ranked-list` | slot | A numbered top list; each entry is a `block.item` with `card.art`, `card.title` and `card.meta`. |  |
| `block.rank` | part | The rank number of a ranked-list entry. |  |
| `block.profile-header` | slot | The profile banner with the viewer's name, watch stats and shortcut buttons (`button`). |  |
| `block.banner` | part | The profile banner image. |  |
| `block.profile` | part | The avatar, name and stats of a profile header, as one group (hide it to keep only the banner and buttons). |  |
| `block.avatar` | part | The profile avatar (an image, or the first letter of the name). |  |
| `block.button.art` | part | The artwork under a profile-header button's label (`art`): the banner of one of the viewer's own titles. |  |
| `block.name` | part | The profile name. |  |
| `block.stat` | part | One watch statistic, its value then its label: episodes, then titles (`data-key`). izumi shows both on one line; the later one's `::before` draws the dot between them. | `data-key` |
| `block.stat.value` | part | The number of a watch statistic ("26"). |  |
| `block.stat.label` | part | The word of a watch statistic ("episodes"). |  |
| `block.scrim` | part | The gradient over the profile banner. |  |
| `block.airing-today` | slot | Today's airings in time order; each entry is a `block.item` with `airing.poster`, `airing.title` and `airing.time`, and `data-aired` once it has aired. |  |
| `block.more` | part | A block's link to its full page (the schedule, on airing-today). |  |
| `block.clock` | part | The date (`block.clock.date`) and live clock (`block.clock.time`) under an airing-today heading. |  |
| `block.clock.date` | part | Today's date in an airing-today clock. |  |
| `block.clock.time` | part | The live time in an airing-today clock. |  |
| `airing.poster` | part | The poster of an airing-today entry. |  |
| `airing.title` | part | The series title of an airing-today entry. |  |
| `airing.time` | part | The local airing time of an airing-today entry: a tick once aired, a clock before. |  |

#### Cards

| Hook | Kind | What | States |
|---|---|---|---|
| `card` | part | A media card: poster, search, continue or preview. `data-shape="episode"` on a catalog card that stands for one episode (a source catalog Continue Watching or new-episode card): a 16:9 still with its episode label. | `data-family`, `data-shape` |
| `card.art` | part | The card artwork frame. |  |
| `card.title` | part | The card title. |  |
| `card.meta` | part | The line under the title (season, format, source, episode). |  |
| `card.badge` | part | The label on the artwork (for example "Episode 5"); data-variant new is the "New" tag on a title its source flags as new. |  |
| `card.score` | part | The score badge. |  |
| `card.progress` | part | The watch-progress track; the fill is its child. |  |
| `card.episode` | part | The episode number on resume cards. |  |
| `card.overlay` | part | The hover or play overlay on the artwork. A Continue card shows it with `data-state="resolving"` while it looks up its source; over a `continue` template it covers the whole card and exists only then. | `data-state` |
| `preview` | part | The expanding hover preview (API 6 `cardPreview: "expand"`, `data-variant="expand"`): it grows out of the hovered card after a short dwell. The classic popup is a `card` with `data-family="preview"`. | `data-variant` |
| `preview.art` | part | The expanding preview's 16:9 artwork, with the trailer over it when the title has one. |  |
| `preview.logo` | part | The title logo at the bottom left of `preview.art`, when the card's template binds one. |  |
| `preview.title` | part | The title over `preview.art` when there is no logo. |  |
| `preview.body` | part | The info block under `preview.art` in the expanding preview: `preview.actions`, `preview.meta` and `preview.genres`. |  |
| `preview.actions` | part | The row of round buttons in the expanding preview. |  |
| `preview.action` | part | One round button, named by `data-action`: `play` (opens the series page), `list` (the device watchlist), `favorite` (AniList, signed in) and `details` (opens the series page). | `data-action` |
| `preview.meta` | part | The score and the format, season, episodes and status line of the expanding preview. |  |
| `preview.genres` | part | Up to three genres, dot-separated. |  |
| `preview.anchor` | part | A name for a node of a card template (`part: "preview.anchor"`); izumi renders none itself. It marks the box the hover preview (the classic popup or `cardPreview: "expand"`) is placed against, in place of the card's first artwork or image: for a template whose artwork is narrower than the card, such as a numeral beside a poster. |  |

#### Series page

| Hook | Kind | What | States |
|---|---|---|---|
| `loading.title` | slot | API 8 `loading.title`: the theme's loading screen over a series page (`data-variant="series"`) or a catalog title page (`data-variant="catalog"`) while it loads its record, drawn from the template bound to the card the user picked. Fixed over the page area (the window right of the side navigation, `--theme-shell-left`), under the navigation. `data-state` is `loading`, then `done` for the `exit` time once the page is in (no pointer events then). `--loading-elapsed` is minus the time since the wait began. | `data-variant`, `data-state` |
| `detail` | slot | The series page. `data-pending` while its record loads: the page is drawn from the card the user tapped, with placeholders (`.skeloader`) inside the parts it cannot fill yet. | `data-layout`, `data-variant`, `data-pending` |
| `detail.banner` | slot | The artwork area at the top of the series page; `data-art` names the artwork it shows. | `data-art` |
| `detail.poster` | part | The cover image. |  |
| `detail.column` | slot | The left column headed by the poster (`detail.column: "poster"`): the trailer button, the countdown and the facts. |  |
| `detail.trailer` | part | The labelled Watch Trailer button in the poster column. |  |
| `detail.title` | part | The title. `data-length="long"` past 40 characters, to set long titles smaller. |  |
| `detail.logo` | part | The title logo inside `detail.title` (`detail.title: "logo"`). |  |
| `detail.backdrop` | part | The header artwork of the series page (the phone band, the backdrop of an overlay page): the banner or key art, or the portrait poster (`detail.art: "portrait"`). On a title with none of them, the cover: shown, sharp, with `detail.artFallback: "cover"`, else hidden behind a wash of its colour until a theme shows it (`data-art="cover"`). | `data-art` |
| `detail.video` | part | API 6 `detail.preview: "trailer"`: the layer the muted trailer plays in, over the header artwork of the series page; `data-state="playing"` while it plays. | `data-state` |
| `detail.mute` | part | The mute button of the trailer in `detail.video`. `data-idle` while it has faded away, after 3 s without pointer movement or a key press; the next one brings it back. Keyboard focus keeps it. | `data-idle` |
| `detail.body` | part | The text column over the artwork of an overlay series page. |  |
| `detail.scrim` | part | A gradient over the artwork of the desktop overlay series page: the bottom fade (`data-dir="bottom"`) and the side fade behind the text (`data-dir="left"`). | `data-dir` |
| `detail.studio` | part | The studio line of the desktop overlay page. |  |
| `detail.rating` | part | The "Your rating" row (your score), on every layout once it shows (Settings → Interface). On a phone overlay page it is a `display: contents` box inside the row's spacing. |  |
| `detail.rating.label` | part | The "Your rating" label of `detail.rating`. |  |
| `detail.rating.value` | part | The readout of `detail.rating`: "8/10 · Very Good", or "Not rated". |  |
| `detail.rating.segment` | part | One step of `detail.rating` (a bar segment, a star or a number); `data-active` on the steps the score fills (the chosen number in the numbers style). | `data-active` |
| `detail.alt-title` | part | The native or romaji title. |  |
| `detail.row` | part | The header row of the desktop series page: `detail.poster` beside `detail.summary`, stacked on a narrow window. Not on the phone page, the overlay page or the `detail.column: "poster"` layout. |  |
| `detail.summary` | part | The text column beside the poster in `detail.row`: the native title, the title, the header, the facts, the countdown and airing status, the synopsis (under the row instead when the theme puts the actions first), the actions and the rating. |  |
| `detail.header` | part | The theme template under the title (`detail.header`). |  |
| `detail.meta` | part | The facts line. |  |
| `detail.facts` | part | The facts: a theme template (stacked and split layouts, on phones and desktop) or, with `detail.factsStyle`, a table, cards or chips. | `data-variant` |
| `fact` | part | One fact: an entry of the details grid, or a table row, card or chip of `detail.facts`. | `data-key` |
| `fact.label` | part | A details entry label. |  |
| `fact.value` | part | A details entry value. |  |
| `detail.genres` | part | The genre chips (phone). |  |
| `detail.synopsis` | part | The description. `data-expanded` while a phone synopsis shows its whole text. | `data-expanded` |
| `detail.actions` | part | The action buttons row. With `detail.actions: "expand"` (phones) `data-expanded` while More has unfolded Save, Share and Trailer. | `data-expanded` |
| `detail.list-button` | part | The tracker list-status button; `data-state="listed"` while the title is on a tracker list. | `data-variant`, `data-action`, `data-state` |
| `detail.action` | part | A series action that is not a `button`: Trailer, and on phones More (whose menu holds the list button and tracker links). | `data-action` |
| `detail.airing` | part | The release status of upcoming episodes (sub and dub timing, delays). |  |
| `detail.countdown` | part | The next-episode countdown (`detail.countdown`): with the facts, or at the top of the episode list (`countdownAt`). | `data-variant` |
| `detail.countdown.label` | part | The caption of a `words`, `full` or `date` countdown ("Episode 13 airs in", "Next episode 13"). |  |
| `detail.countdown.time` | part | The time in a countdown: "2d 21h", "2 days 3 hours", the ticking count or the airing date. |  |
| `detail.episodes` | slot | The episode list. |  |
| `detail.relations` | slot | Related titles. |  |
| `relation.type` | part | The relation above a related title ("sequel", "side story"; "recommended" on a recommendation the Relations section holds). |  |
| `detail.characters` | slot | Characters and voice actors. |  |
| `detail.staff` | slot | Staff credits. |  |
| `detail.bar` | slot | The floating top bar of the phone series page (back, a Home link with `detail.bar.home`, and once scrolled the title). | `data-solid` |
| `detail.byline` | part | The phone studio · source · members line. |  |
| `person` | part | One character or staff credit. |  |
| `person.photo` | part | The credit's picture. |  |
| `person.name` | part | The character or staff name. |  |
| `person.role` | part | The character's role or the staff job. |  |
| `detail.heading` | part | The heading of the characters ("Characters & Japanese voices") and of the staff. |  |
| `detail.track` | part | The grid holding the character credits, the staff credits or the recommended titles; a stylesheet can make it a row. |  |
| `detail.recommended` | slot | The recommended titles (also `detail.track`); each title is a `card`. |  |
| `person.voice` | part | A character's voice actor, a link to their profile when they have one. |  |
| `person.voice.photo` | part | The voice actor's picture. |  |
| `person.voice.name` | part | The voice actor's name. |  |
| `person.voice.role` | part | The "Japanese voice" label under the voice actor. |  |
| `detail.section` | slot | A titled section outside the tab strip: every section with `sections.mode: "stack"`, or a section without a tab inside Overview. | `data-section` |
| `detail.section-title` | part | The heading of a `detail.section`. On the Episodes section, `data-season-label` names the one season its list shows ("Season 1", "Specials"), when it can be told. | `data-season-label` |
| `detail.back` | part | The Back button in `detail.bar`. |  |
| `detail.bar.title` | part | The series title `detail.bar` shows once the artwork has scrolled under it; with `detail.bar.title: "logo"` it holds the title logo (`detail.bar.logo`) when the title has one. |  |
| `detail.bar.scrim` | part | The gradient behind `detail.bar` while it sits over the artwork. |  |
| `detail.buttons` | part | The phone header buttons in the theme's order (`detail.buttons`): Play, the full-width list button and Download. Only with that key; without it they sit straight in the page's column, as before. |  |
| `detail.lead` | part | The template at the start of the phone actions row (`detail.actionsLead`), taking its free width. |  |
| `fact.suffix` | part | Text after a fact value: " / 10" after a `ten-of` score, " / 26" (or " / ?") after an `aired-of` episode count (`detail.factsFormat`). |  |
| `detail.info` | part | The phone Information block (the facts grid of `fact` entries): inside Overview, or a section of its own when `sections.tabs` lists `information`. |  |
| `detail.tags` | part | The phone Overview's Themes block; every tag is a `chip` (spoiler tags too) with its rank in `data-rank` and a hidden `chip.meta` ("94%"). |  |
| `detail.synonyms` | part | The phone Overview's Alternative titles block; each title is a `chip`, inline, every one after the first drawing " · " in its `::before` (`content: none` drops it). |  |
| `detail.block-title` | part | The heading of a block inside the phone Overview (Synopsis, Information, Themes, Alternative titles). |  |
| `relation` | part | One related title (its `relation.type` and its card); `data-relation` is the relation type (`recommended` on a recommendation `sections.relations` adds), `data-media` the kind of title (`anime`, `manga`, `novel`, `one-shot`). | `data-relation`, `data-media` |
| `detail.synopsis.more` | part | The "more" control after a clamped phone synopsis (`detail.synopsis`); "Show less" while the text is open. |  |
| `detail.content` | part | The page's content under the artwork. On phones the column holding the title row, the facts, the header buttons, the actions and the sections (on an overlay page, everything after the artwork); on desktop the wrapper of everything under the banner, pulled up over it by an inline negative `margin-top` that a stylesheet can replace (with `!important`). |  |
| `detail.head` | part | The phone title row: the poster beside the alternative title, the title and the header template, pulled up into the artwork band. |  |
| `detail.overview` | part | The phone Overview's own content: the facts (with `sections.info: "overview"`) and the Synopsis, Information, Themes and Alternative titles blocks. |  |
| `detail.banner.fade` | part | The gradient that fades the phone artwork into the page: the bottom of the band, or the scrim under the text of an overlay page. |  |
| `detail.airing.wrap` | part | The box holding `detail.airing` and its spacing (under the phone facts; on desktop, where the release timing leaves the episode toolbar). Hide it, not `detail.airing`, to drop the release timing with its margin. |  |
| `detail.menu` | part | The phone More menu (the list button, Save to a list, "Download episodes" beside a header Download, and the tracker links), open while the More action (`detail.action` with `data-action="more"`) is expanded; with `detail.actions: "expand"` a tap on More while the row is unfolded opens it. |  |
| `detail.home` | part | The Home link after Back in `detail.bar` (`detail.bar.home`). |  |
| `detail.bar.logo` | part | The title logo inside `detail.bar.title` once the artwork has scrolled under the bar (`detail.bar.title: "logo"`). |  |
| `detail.progress` | part | The phone series progress row under the header buttons (`detail.progress: "row"`), once the series is under way. `data-episode` is the episode Play opens and `--progress` the share watched ("31%"). | `data-episode` |
| `detail.progress.label` | part | The progress row's "Episode 4 of 12". |  |
| `detail.progress.value` | part | The share of the series watched ("31%"). |  |
| `detail.progress.meter` | part | The progress row's track; its child `span` is the fill. |  |
| `options.sheet` | slot | The options side menu a catalog title page opens on its More button (`button` with `data-action="more"`) or the options (☰) button, and a series page opens on its desktop More (`detail.action` with `data-action="more"`): the dimmed layer over the page that holds `options.panel`; a tap on it closes the menu. |  |
| `options.panel` | part | The options menu panel on the right: `options.title`, `options.list`, and with a controller `options.hints`. |  |
| `list.loading` | slot | The list editor (`Edit list`) while it reads the entry for the title from your trackers, so a save never starts from a blank status: the dimmed layer and panel with a `spinner`. |  |
| `spinner` | part | A spinning ring for a wait with nothing yet to show in its place (the list editor reading an entry, a page loading). Coloured by the primary colour on its top edge; data-variant player is the playback ring, in the player accent, from the press to the first frame, sized by `--theme-player-spinner-size` and `--theme-player-spinner-stroke` (48 and 4 px). |  |
| `sources` | slot | The source picker; data-variant is dialog, phone or panel (the Game mode side panel), and data-state is loading while sources are being found. |  |
| `sources.status` | part | The line under the picker title: a spinner and Finding sources, then the counts. |  |
| `sources.download` | part | The line under the picker title when the pick is a source to download, not to play. |  |
| `sources.list` | part | The scrolling list of sources. |  |
| `sources.row` | part | One source; data-best marks the best pick, and placeholder rows have data-state loading with a skeleton inside. |  |
| `sources.group` | part | One release and its routes: its first row, the N more toggle and the expanded rows. |  |
| `sources.more` | part | Finding more sources, with a spinner. |  |
| `sources.empty` | part | Shown when there is nothing to pick; data-state is setup (no sources set up) or none (nothing matches). |  |
| `sources.error` | part | The alert shown when playback failed. |  |
| `sources.problems` | part | The sources that failed, each with its reason. |  |
| `loading.episode` | slot | API 8 `loading.episode`: the theme's loading screen from the press to the first frame, under the ring (`play.loader`), Back and the slow-source line. `data-variant` is `opening` on the opening screen (`play.connecting`), then `player` on the player's black cover, which takes over mid-load. `data-state` is `loading`, then `done` for the `exit` time after the first frame. `--loading-elapsed` is minus the time since the press. | `data-variant`, `data-state` |
| `play.connecting` | slot | The full-screen connecting screen, also shown while the player loads; data-variant switch is the Game mode card when changing source mid-playback. |  |
| `play.connecting.back` | part | Back on the loader while an episode opens (top left): cancels the open, as B does. |  |
| `play.backdrop` | part | The blurred artwork behind the connecting screen. |  |
| `play.loader` | part | The connecting screen's centred column. |  |
| `play.loader.title` | part | The series title on the connecting screen. |  |
| `play.loader.bar` | part | The loading slot of the connecting screen, holding the playback spinner (the same ring the player shows until the first frame). |  |
| `play.loader.caption` | part | What is happening: Connecting, Switching source or Preparing download. |  |
| `play.loader.detail` | part | The release name on the connecting screen. |  |
| `options.title` | part | The options menu heading (the title's name). The device-lists picker ("Save to lists") is the same sheet. |  |
| `options.subtitle` | part | A line under the heading (the lists picker: the title and where the lists are kept). |  |
| `options.footer` | part | A row under the list (the lists picker: the field that makes a new list). |  |
| `options.list` | part | The scrolling list of option groups. |  |
| `options.heading` | part | A group heading in the options menu: the focused episode ("Episode 4 · Title") or "Downloads". |  |
| `options.item` | part | One option, named by `data-option`: `play-episode` and `download-episode` (the episode that had focus when the menu opened), `watchlist` (the source's own watchlist), `lists` (the device lists), `tracker` (AniList and MyAnimeList, found by title for a source's own title), `download-season` and `download-all`; `list-<id>` in the lists picker, `data-state="on"` (and `aria-pressed`) when the title is in that list. `disabled` while it cannot run (an episode already saved or on its way). | `data-option`, `data-state` |
| `options.item.icon` | part | An option's icon. |  |
| `options.item.label` | part | An option's label. |  |
| `options.item.detail` | part | A short value on the right of an option ("3 of 12 saved", or what a tracker search found). |  |
| `options.hints` | part | The controller hints under the options menu (A Select, B Close), shown in Game mode and controller mode. |  |
| `detail.skeleton` | slot | A catalog title page while it loads: `detail.skeleton.banner` (with `detail.skeleton.copy` over it) and `detail.skeleton.episodes`. Placeholders are `.skeloader` boxes. |  |
| `detail.skeleton.banner` | part | The artwork placeholder; the art of the card that opened the page, blurred, when there is one. |  |
| `detail.skeleton.copy` | part | The box over the artwork placeholder holding the title, synopsis lines and Play placeholders. |  |
| `detail.skeleton.title` | part | The title placeholder; `data-state="known"` when it is the real title, from the card that opened the page. | `data-state` |
| `detail.skeleton.line` | part | One synopsis line placeholder (three, each shorter). |  |
| `detail.skeleton.synopsis` | part | The synopsis of the card that opened the page, shown at once in place of the line placeholders while the details load. |  |
| `detail.skeleton.button` | part | The Play button placeholder. |  |
| `detail.skeleton.episodes` | part | The grid of episode placeholders. |  |
| `detail.skeleton.episode` | part | One 16:9 episode placeholder. |  |

#### Episodes

| Hook | Kind | What | States |
|---|---|---|---|
| `episode` | part | One episode: a card, a thumbnail row, a compact row or a number tile. On a catalog title page it carries its number in `data-episode`, `data-watched` once it is finished and what this device has of it in `data-download` (`done`, `progress`, `paused`, `queued` or `error`). | `data-variant`, `data-state`, `data-next`, `data-filler`, `data-episode`, `data-watched`, `data-download` |
| `episode.still` | part | The episode thumbnail. |  |
| `episode.number` | part | The episode number. |  |
| `episode.progress` | part | The watch-progress track over an episode thumbnail on a catalog title page, where the source reports progress; the fill is its child. |  |
| `episode.saved` | part | What this device has of a catalog title page episode, over its 16:9 artwork (the whole row for a list row): `data-state` is `queued` (waiting), `progress` (downloading), `paused`, `done` or `error`, and `--download-progress` the share downloaded ("42%"). Holds `episode.saved.icon` and, while downloading or paused, `episode.saved.progress`. Not a control; the episode itself carries the same state in `data-download`. | `data-state` |
| `episode.saved.icon` | part | The round download status icon: a clock while waiting, an arrow while downloading, pause, a check once saved, an alert after a failure. |  |
| `episode.saved.progress` | part | The download progress track along the bottom of the artwork; its child `span` is the fill. |  |
| `episode.title` | part | The episode title. |  |
| `episode.meta` | part | The line under an episode card title: the episode label, the airing countdown or Not aired. |  |
| `episode.download` | part | An episode's own download button, the last control inside every episode card and row but the number tiles (`detail.episodes.download: "button"`; not offline, not in select mode, disabled before the episode airs). A press queues the episode with the Settings → Downloads defaults, or opens Downloads once it is queued, downloading or saved; it never plays the episode. `data-state` is `none`, `queued`, `progress` (downloading or paused) or `done`, and `--download-progress` the share downloaded ("42%"). | `data-state` |
| `episodes.track` | part | The scrolling row holding the episode cards of a `carousel` arrangement. It opens with the episode the series Play button starts as its first card. |  |
| `episodes.grid` | part | The grid holding the episode cards (the cards layout, or a theme's `grid` arrangement); a stylesheet sets its columns. |  |
| `episodes.toolbar` | slot | The episode controls: izumi's own bar, or the theme's bar or heading row (`detail.episodes.toolbar`). | `data-variant` |
| `episodes.sort` | part | The order control: Oldest and Newest options (`tabs`, the chosen one `data-active`) or one toggle naming the current order (`flip`). | `data-variant`, `data-dir` |
| `episodes.search` | part | The episode search: the field (holding `input`) or the button that opens it. | `data-active` |
| `episodes.layout` | part | The phone cards/numbers switch: izumi's own bar shows both options (the chosen one `data-active`); a theme's toolbar shows one toggle to the other layout. | `data-layout` |
| `episodes.download` | part | The button that starts picking episodes to download. |  |
| `episodes.queue` | part | The button that adds the next episode to the episode queue. |  |
| `episodes.ranges` | part | The row of range chips above the list (`paging: "ranges"`); each range is a `chip`, the current one `data-active` and scrolled to the middle. The list opens on the range holding the episode the series Play button starts. |  |
| `episodes.pager` | part | The Prev/Next row under the list; its buttons are `page-number`. |  |
| `episodes.empty` | part | The line shown when a search matches no episode. |  |
| `episodes.heading` | part | The "Episodes" heading of a heading-row toolbar (`toolbar: "header"`). |  |
| `episodes.count` | part | The episode count beside the heading. |  |
| `episodes.range` | part | The range picker button in the toolbar (`paging: "dropdown"`). | `data-open` |
| `episodes.more` | part | The overflow button holding the controls the toolbar does not show. |  |
| `episodes.menu` | part | A menu opened from the episode controls: the overflow menu (a popover; a sheet on phones), the range list or the season list; or the right-click menu of an episode (`context`, its rows `player.menu.item`). It renders outside `detail.episodes`, at the end of the page, so select it directly rather than inside that slot. | `data-variant` |
| `episodes.seasons` | slot | The season picker above the episodes (`detail.episodes.seasons`); a `dropdown` in a heading-row toolbar takes the place of its heading. Its dropdown list is `episodes.menu` with `data-variant="seasons"`, which renders outside `detail.episodes`. | `data-variant` |
| `season` | part | One season: a chip, a poster or a list entry that opens that title. | `data-active` |
| `season.art` | part | The season cover (`posters`). |  |
| `season.label` | part | The "Season N" label. |  |
| `season.year` | part | The season's year (`chips` and the dropdown list). |  |
| `season.toggle` | part | The dropdown button showing the current season (`dropdown`). | `data-open` |
| `episode.continue` | part | The Continue card at the top of the episodes (`detail.continue: "card"`). | `data-filler` |
| `episode.continue.label` | part | The card's "Continue: Episode N" line ("Play: Episode N" before the series is started). |  |
| `episode.continue.title` | part | The card's episode title. |  |

#### Player

| Hook | Kind | What | States |
|---|---|---|---|
| `watch` | slot | The player area; the scroller of a page-flow watch view with the episodes below the video. | `data-layout`, `data-flow` |
| `watch.stage` | slot | The video frame. It and its ancestors never paint a background: the video is drawn behind the page. |  |
| `watch.page` | slot | The column of a page-flow watch view: the video frame, then the blocks under it (the scroller beside a side rail). An ancestor of the frame, so it never paints a background. |  |
| `watch.block` | part | One block under a page-flow video, in `dock.below` order (beside a side rail, the discussion). | `data-block` |
| `watch.toolbar` | slot | The row of dropdowns under a docked video (`dock.below` `toolbar`). |  |
| `watch.toolbar.item` | part | One dropdown button: the server, the episode, the release or the download. | `data-item`, `data-state` |
| `watch.toolbar.menu` | part | An open dropdown menu. | `data-item` |
| `watch.toolbar.option` | part | A menu entry; the current one is `data-state="active"`. | `data-state` |
| `watch.info` | slot | The info block under a docked video (`dock.below` `info`). |  |
| `watch.info.poster` | part | The poster, linking to the series page. |  |
| `watch.info.title` | part | "Title - 12", the title linking to the series page. |  |
| `watch.info.meta` | part | The format, episode count and airing state line. |  |
| `watch.info.season` | part | The season line. |  |
| `watch.rail` | slot | The rail beside or below a docked player. |  |
| `watch.episodes` | slot | The docked episode list or grid. | `data-variant` |
| `watch.servers` | part | The server switcher. |  |
| `watch.comments` | slot | The episode discussion (inline under a docked player, or the sheet). | `data-variant` |
| `comments.header` | part | The discussion heading row ("Discussion · Ep 12"). |  |
| `comments.tabs` | part | The row of discussion sources (All, then each source found). |  |
| `comments.tab` | part | One discussion source. | `data-active` |
| `player.controls` | slot | The player controls layer; `data-variant` names the player: `desktop`, `game` (Game mode, which the stylesheet does not reach) or `android` (the whole Android and Android TV player). | `data-variant` |
| `player.rating` | part | The age rating card at the top right while an episode opens, when the theme sets player.rating to intro: a Rating label over the content descriptors beside the boxed rating. In Game mode the player draws it natively and the stylesheet does not reach it. |  |
| `player.seekbar` | part | The seek bar. |  |
| `player.seekbar.track` | part | The seek bar's empty track: one piece per chapter on desktop, one track holding the buffer and fill on Android. |  |
| `player.seekbar.buffer` | part | The buffered stretch of the seek bar; on desktop one in each chapter piece, a full-width bar shifted inside its piece. |  |
| `player.seekbar.fill` | part | The played stretch of the seek bar; on desktop one in each chapter piece, like the buffer, in the theme's seek bar colour. |  |
| `player.seekbar.knob` | part | The round knob at the playhead. On desktop it is always drawn but hidden (`opacity: 0`) until a stylesheet shows it, and follows the pointer while the bar is dragged (`data-scrubbing`); Game mode draws its own while scrubbing. The Android player always shows its knob and never sets `data-scrubbing`. | `data-scrubbing` |
| `player.seekbar.preview` | part | The hover and scrub preview above the bar: the thumbnail or time chip. |  |
| `player.title` | part | The playing title. |  |
| `player.top` | part | The top bar of the player controls: Back (and the title in Game mode's title-at-top option) on desktop; Back, the title and Video settings on Android. |  |
| `player.bottom` | part | The bottom bar of the player controls: the title, the seek bar row and the button row on desktop; the time, full screen and the seek bar on Android. |  |
| `player.heading` | part | The title block: the series title (`player.title`) and the episode line (`player.episode`). |  |
| `player.episode` | part | The episode line under the title; `data-episode` is the episode number, and with `player.title: "episode"` `data-season` the season and `data-season-episode` the number within it, as on the series Play button (when the episode metadata knows the season). | `data-episode`, `data-season`, `data-season-episode` |
| `player.endtime` | part | "Ends at 9:41 PM" at the right of the desktop title line, with `player.endTime` (API 7). |  |
| `player.episode.number` | part | "E12" in the episode line with `player.title: "episode"`. |  |
| `player.episode.name` | part | The episode's own title in the episode line, when it has one and spoilers are shown. |  |
| `player.row` | part | The button row under the seek bar on desktop: `player.transport`, the `default` time, then `player.actions`. |  |
| `player.transport` | part | Previous, Play and Next on desktop (with Rewind and Forward beside Play under `player.seekButtons`, and Restart first under `player.buttons`); Rewind, Play and Forward in the middle of the video on Android (with Restart before Rewind and Next after Forward under `player.buttons`). |  |
| `player.actions` | part | The buttons at the end of the desktop row: volume, options, discussion, tracks (or the words Audio and Subtitles under player.trackButtons text), subtitle line navigation, cast, bookmark, screenshot, picture-in-picture and full screen (and the framing button under `player.buttons` `fit`, API 7). |  |
| `player.control` | part | A player button, named by `data-control`. On desktop Back and Play are `button` parts with `data-control` instead; on Android they are `player.control` too. | `data-control` |
| `player.control.step` | part | The step in seconds drawn inside the desktop Rewind and Forward (the viewer's Seek duration setting). |  |
| `player.menu` | part | A desktop player popup: the options menu (`data-variant="options"`), the audio, subtitles and server menu (`data-variant="tracks"`), the right-click menu (`data-variant="context"`) or a plugin panel (`data-variant="plugin"`). | `data-variant` |
| `player.menu.item` | part | An option in the options, media and right-click menus: a choice, a row that opens a page, or a tool. `data-state="active"` marks the chosen one (the playing track, speed, quality, framing, chapter, server or subtitle style). It is at least `--theme-player-menu-row-height` tall (36 px) with `--theme-player-menu-row-padding` (12 px) either side, which API 9 `player.menu` or the stylesheet sets. | `data-state` |
| `player.menu.back` | part | A page's heading at the top of a player popup ("Subtitles", "Speed"): its name after a back arrow, which returns to the first page. |  |
| `player.scrim` | part | The shade over the video behind the Android controls, shown with them. |  |
| `player.volume` | part | The volume slider beside the mute button (desktop). |  |
| `player.time` | part | A time readout: `default` ("pos / dur" in the desktop button row, or at the start of the Android timeline row), `elapsed`, `remaining` or `total`. | `data-variant` |
| `player.skip` | part | The Skip button over the video while an opening, ending, recap or preview plays (`data-kind` `op`, `ed`, `recap`, `preview`). | `data-kind` |
| `player.card` | part | A plugin's card over the video while an opening or ending plays and the controls are up (`data-kind` `op` or `ed`): the song, and a search on the platform the viewer picked. A `button` when a click has somewhere to go, a `div` otherwise. Added after API 9, so a stylesheet must not depend on it. | `data-kind` |
| `player.summary` | part | The "You're watching" summary over a paused video (`player.paused: "summary"`): it shows after five seconds paused with no input and any input hides it. `data-episode`, `data-season` and `data-season-episode` (the number within the season, when the season is known) carry the numbers for wording such as `content: "Ep. " attr(data-episode)`. | `data-episode`, `data-season`, `data-season-episode` |
| `player.summary.kicker` | part | The "You're watching" line. |  |
| `player.summary.title` | part | The series title in the paused summary. |  |
| `player.summary.season` | part | "Season 2" in the paused summary, when the season is known. |  |
| `player.summary.episode` | part | "<episode name>: Ep. 3" in the paused summary; the name is left out while spoilers are hidden. |  |
| `player.summary.synopsis` | part | The episode's synopsis in the paused summary; hidden with spoilers. |  |
| `player.summary.state` | part | The "Paused" label at the bottom right of the paused summary. |  |
| `trailer.player` | slot | izumi's full-window trailer player: the YouTube trailer letterboxed at 16:9 on black, Back and the title at the top, the seek bar and buttons at the bottom. It opens on TV, in Game mode, with a controller, and on desktop unless Settings → Playback sets trailers to open in a popup. |  |

#### Search, schedule and library

| Hook | Kind | What | States |
|---|---|---|---|
| `screen` | slot | API 8 `layout.screens`: a page of the theme's own (`/app/screen/<id>`), named by `data-screen`: its title (`screen.title`) over its Home entries, drawn by Home itself (`home`, `row`, the blocks). | `data-screen` |
| `screen.title` | part | The heading of a theme screen. |  |
| `search` | slot | The search page. | `data-variant` |
| `search.header` | slot | The Search page header: the title and the filter bar; on another catalog's page also the streaming service; on the all-catalogs page the field (or the chosen catalog's filter bar) under the catalog chips. It is a `display: contents` box, so the parts inside lay out (and stick) as they always did, until a theme gives it one: `display: block; position: sticky; top: 0` pins the whole header, and `:scope[data-chrome="hidden"]` can slide it away. |  |
| `search.title` | part | The Search page heading: "Search" in the app language, visually hidden (`sr-only`) until a theme shows it, or with `data-variant="explore"` the genre, studio or voice actor being explored, shown. On the all-catalogs page it is the visible "Search" heading. | `data-variant` |
| `search.filters` | part | The search filter bar: the `search.field`, then the `search.filter` controls. |  |
| `search.filter` | part | One control of the search filter bar, named by `data-filter` (`genres`, `format`, `status`, `season`, `year`, `sort`, `advanced`, `clear`; on other catalogs `type`, `genre`, `source`, `source-filters`), with `data-active` while it is set. Pickers and fields carry their name in `data-label` ("Season"), so a stylesheet can print it above the value with `::before { content: attr(data-label) }` (buttons only: a native select or a text field draws no `::before`). | `data-filter`, `data-active`, `data-label` |
| `search.grid` | part | The grid holding the search results (`data-variant` `grid` or `list`); a stylesheet sets its gaps and columns. The placeholders shown while more results load are a second one with `data-state="loading"`. | `data-variant`, `data-state` |
| `search.results` | slot | The search results. |  |
| `search.empty` | part | The catalog Search page's empty state: `data-state="idle"` ("Type to search.", nothing typed and nothing listed) or `none` (no results). | `data-state` |
| `search.trending` | slot | Trending rows on the Search page before anything is typed or filtered: one Home `row` per enabled catalog with a trending list. Gone at the first keystroke or filter. |  |
| `search.layout` | slot | API 6, TV surfaces: the Search page while a theme docks the grid keyboard (`tv.search.keyboard: "grid"`), a row holding the `search.keyboard` on the left and the rest of the page on the right. |  |
| `search.keyboard` | part | API 6, TV surfaces: the grid keyboard docked left of the Search page, six columns of `search.key` buttons: Space and Backspace (three columns each), then a–z and 0–9, then a full-width Clear. It types into the page's search field and stays in view as the results scroll (`position: sticky`, 1rem under the top bar); controller focus starts on "a". |  |
| `search.key` | part | One key of the `search.keyboard`, named by `data-key` (`space`, `backspace`, `clear`, or the lowercase letter or digit it types). izumi draws the focused key white with a black glyph; style `:focus` to change it. | `data-key` |
| `schedule` | slot | The airing schedule page. `data-tab` is the open tab (`schedule`, `personal` for the Release calendar, `watchlist`); `data-layout` is `agenda` (the whole week, desktop) or `days` (a day at a time: phones, a pad, or the Day view setting). | `data-tab`, `data-layout` |
| `schedule.header` | part | The row of tabs, the My Shows/All filter and the week controls at the top of the page. `data-pinned` while it sticks under the navigation (the Pin schedule header setting). | `data-pinned` |
| `schedule.tabs` | part | The strip holding the Schedule, Release calendar and Watchlist tabs. |  |
| `schedule.tab` | part | One of those tabs, named by `data-tab` (`schedule`, `personal`, `watchlist`); `data-active` on the open one. | `data-tab`, `data-active` |
| `schedule.filter` | part | The My Shows / All switch (Schedule tab only). |  |
| `schedule.filter.option` | part | One side of that switch: `data-value` is `mine` or `all`, `data-active` on the chosen one. My Shows carries the count of your shows airing this week. | `data-value`, `data-active` |
| `schedule.today` | part | The Today button, shown while another week is open. |  |
| `schedule.week` | part | The week controls: the previous and next arrows around the dates. |  |
| `schedule.week.step` | part | The previous or next week arrow (`data-dir` `previous` or `next`). | `data-dir` |
| `schedule.week.label` | part | The dates of the open week ("Nov 16 - Nov 22"). |  |
| `schedule.daytabs` | part | The strip of seven day buttons over a day at a time (phones, a pad, the Day view setting). |  |
| `schedule.daytab` | part | One day button: `data-active` on the open day, `data-today` on today, `data-unaired` while it has episodes still to air (Schedule tab). | `data-active`, `data-today`, `data-unaired` |
| `schedule.hint` | part | The pad line under the day buttons ("L1 / R1 to switch days"). |  |
| `schedule.day` | part | One day of airings: a day of the week agenda, or the selected day. |  |
| `schedule.day.title` | part | The heading of a day ("Monday · Nov 16 · Today"); `data-today` on today. The day view has none. | `data-today` |
| `schedule.item` | part | One airing entry: a link to the title, and on your own shows the remove button beside it. `data-aired` once it has aired. With API 8 `schedule.item` the link holds the template instead of the parts below. | `data-aired` |
| `schedule.item.poster` | part | The cover of an entry. |  |
| `schedule.item.title` | part | The title of an entry. |  |
| `schedule.item.meta` | part | The episode and local time of an entry ("Episode 5 · 21:30"). |  |
| `schedule.item.badge` | part | A label on an entry: `data-variant="status"` is your tracking (Watching, Planning, Watched), `data-variant="source"` the calendar it came from. | `data-variant` |
| `schedule.item.countdown` | part | The time left to an airing ("in 2h 5m"); in the day view also Aired or Released once it has. |  |
| `schedule.item.delay` | part | The delay notice on an entry the schedule reports late. |  |
| `schedule.item.context` | part | Why a personal calendar entry is there (a Release calendar match). |  |
| `schedule.nextup` | part | The Next up strip over the current week: your next airings and the ones just aired. |  |
| `schedule.nextup.item` | part | One Next up card. |  |
| `schedule.feeds` | part | The Release calendar feed chips. |  |
| `schedule.feed` | part | One feed chip; `data-active` on the chosen feed. | `data-active` |
| `schedule.empty` | part | The box shown when nothing airs: this week, this day, none of your shows, or nothing in a Release calendar feed. |  |
| `schedule.loading` | part | The placeholders (`.skeloader`) shown while the week loads. |  |
| `schedule.error` | part | The message shown when the schedule or the Release calendar could not be loaded. |  |
| `library` | slot | The library page. |  |
| `library.tabs` | part | The library section tabs. |  |
| `library.grid` | slot | The library card grid. |  |
| `library.error` | part | A notice on the watchlist naming the trackers whose lists could not be read this time, with a Try again button, so a list that failed to load is never shown as empty. |  |
| `downloads` | slot | The Downloads page. |  |
| `downloads.header` | part | The page title, the summary of saved and downloading episodes, the Cloud link and the filter. |  |
| `downloads.series` | part | One series group: poster, title, episode count and size on disk (data-media-id names the title). |  |
| `downloads.item` | part | One episode row; data-state is its status (done, downloading, paused, queued, error). |  |
| `downloads.action` | part | The row's primary button; data-action is play, pause, resume, retry or options. |  |
| `downloads.more` | part | The row's More button, which opens its options sheet. |  |
| `downloads.toggle` | part | The Pause or Resume button beside Cancel on a row the pointer is over. |  |
| `downloads.bulk` | part | The bulk actions over the list: Pause all, Resume all, Cancel all pending and Clear finished (each button's data-bulk names it). |  |
| `downloads.progress` | part | A download's progress track; its child span is the fill. |  |
| `downloads.empty` | part | The empty state shown when nothing is saved. |  |
| `browse` | slot | The Browse screen; data-variant is anilist, catalog or source. |  |
| `browse.title` | part | The Browse heading. |  |
| `browse.sorts` | part | The sort strip (Popular, Newest, A-Z and what the catalog offers); L1 and R1 step it (L2 and R2 under bumper tabs). |  |
| `browse.sort` | part | One sort pill; data-sort names it and data-state is active on the chosen one. |  |
| `browse.sort.marker` | part | The chosen pill's fill, which slides over from the previous pill. |  |
| `browse.side` | slot | The side column: the categories, then a theme's own blocks (layout.browse); its own d-pad region. |  |
| `browse.categories` | part | The category list, All first; chips on phones. |  |
| `browse.category` | part | One category; data-state is active on the chosen one. |  |
| `browse.grid` | part | The poster grid; data-variant is grid and data-state is loading while skeletons show. |  |
| `browse.empty` | part | Shown when a listing has nothing or failed; data-state is empty or error, with Retry. |  |
| `browse.more` | part | Loading more at the end of the grid, or data-state error with Retry. |  |
| `categories` | slot | The Categories screen: the catalog's categories as a wall of chips, each opening Browse narrowed to it. |  |
| `categories.title` | part | The screen's heading. |  |
| `categories.chips` | part | The wall of chips; data-state is loading while skeletons show. |  |
| `categories.chip` | part | One category, a link to Browse narrowed to it; the focused one sets the backdrop. |  |
| `categories.backdrop` | part | The focused category's artwork, full-bleed behind the wall, when the source gives its categories artwork. |  |
| `categories.scrim` | part | The gradient over the backdrop that keeps the chips readable. |  |
| `categories.empty` | part | Shown when the catalog has no categories (data-state empty) or they failed to load (data-state error, with Try again). |  |
| `listing` | slot | A list a source puts in the drawer (its watchlist, history or seasons) as a grid of its titles; data-state is choosing while it shows the wall of options it opens on. |  |
| `listing.title` | part | The list name, or the option chosen from its wall. |  |
| `listing.chips` | part | The wall of options a list opens on (a season, say). |  |
| `listing.chip` | part | One option, a link to the list narrowed to it. |  |
| `listing.grid` | part | The poster grid; data-variant is grid and data-state is loading while skeletons show. |  |
| `listing.empty` | part | Shown when the list has nothing (data-state empty) or failed to load (data-state error, with Retry). |  |
| `listing.more` | part | Loading more at the end of the grid, or data-state error with Retry. |  |
| `source.profiles` | slot | Who is watching: the source account's own profiles as avatars, at launch on a source screen when it has more than one, and from the drawer. |  |
| `source.profiles.title` | part | The heading. |  |
| `source.profiles.list` | part | The row of profiles. |  |
| `source.profile` | part | One profile; data-state is current on the one in use. |  |
| `source.profile.avatar` | part | The profile picture, or its initial. |  |
| `source.profile.name` | part | The profile name. |  |
| `source.profiles.error` | part | Shown when the profiles could not be read. |  |
| `settings.section.icon` | part | The icon tile beside a Settings section heading. |  |
| `settings.rail.indicator` | part | The Settings rail's selection marker, which slides to the current section. `data-marker` is its style: `accent` (default), `fill`, `bar`, `tile` or `dot`. | `data-marker` |
| `settings.signin.qr` | part | A source sign-in code's QR: its sign-in page, for a phone to scan instead of typing the address. |  |

The hidden `search.title` is shown by undoing its visually hidden box, for example `[data-part="search.title"]:not([data-variant]) { position: static; width: auto; height: auto; margin: 0 0 12px; overflow: visible; clip: auto; white-space: normal; }`; its text follows the app language.

#### Primitives

| Hook | Kind | What | States |
|---|---|---|---|
| `button` | part | A button. Series page actions carry `data-action` (Save also `data-state="saved"`; every Play button `data-state` `start` or `resume`, the episode it opens in `data-episode` and, when the episode metadata knows it, that episode's season in `data-season` and its number within the season in `data-season-episode`; the header's Download `data-state` `none`, `queued`, `progress` or `done` and the episode it queues in `data-episode`); a catalog title page's More (`data-action="more"`) opens `options.sheet`; profile-header shortcuts carry their destination in `data-dest`. | `data-variant`, `data-action`, `data-dest`, `data-state`, `data-episode`, `data-season`, `data-season-episode` |
| `chip` | part | A chip or pill (genre, tag, alternative title, filter, scope, episode range). A tag carries its rank in `data-rank`. | `data-active`, `data-rank` |
| `chip.meta` | part | Extra text at the end of a chip, hidden (`display: none`) until a theme shows it: a tag's rank ("94%"). Where izumi prints the rank itself (reading pages), it shows after " · ". |  |
| `input` | part | A text input. |  |
| `badge` | part | A small label on an item (for example an episode rating). |  |
| `tabs` | part | A tab strip. | `data-variant` |
| `tab` | part | One tab. Series page tabs carry their section id. | `data-active`, `data-tab` |

### Platforms

A catalog listing can carry `platforms` (`desktop`, `phone`, primary first). The gallery shows "Phone only", "Desktop only", "Designed for phones · desktop layout included" or "Desktop & phone" (`platformLabel` in `packages.ts`) and offers an All / Desktop / Phone filter; a listing without the field serves both. The label replaces the old fixed "Desktop & mobile" text, which was wrong for packages an older client could not render.

### What themes do not own

Home row order and visibility, navigation destinations, episode list density, skip rules, subtitle file style, recovery chrome (Theme Studio and the installation preview bar keep independent palettes), Game mode's native player chrome and the separate TV companion app. The Android TV and Game mode browse screens are themeable through the `tv` block (API 6).

ZIP archives, remote fonts and images, JavaScript and native plugins are not supported. Stylesheets are API 3 only and sanitised as described above. Pack-provided fonts and images are planned with packs.

Theme Studio's Layout tab exposes common controls, discovers rows on the current page, shows a template outline, and provides a validated JSON editor for component templates. The existing home editor still owns row content, visibility and order.

## Authoring and publishing

The catalog repository owns the [format reference](https://github.com/nickEatsBread/izumi-themes/blob/main/docs/FORMAT.md), JSON editor schemas, example packages, listing metadata and CI. Authors can publish a package anywhere with public HTTPS access; a catalog listing is optional. Browser builds need the host to allow cross-origin requests. Raw GitHub URLs work for both the browser and native client.

Packages declare `app: "izumi"`, `kind: "theme-package"`, `schemaVersion: 1`, `themeApi` (1–9, the lowest API the package uses), a stable ID, numeric `major.minor.patch` version, author metadata and `design`. The `design` contains appearance values and optional `presentation`. Packages omit local saved-theme IDs and timestamps. Existing personal exports are normalized into an installable shared theme. The `shared.*` ID namespace is reserved for these client-created imports; external packages and catalog listings cannot claim it. Saved installations and their rollback records retain valid shared IDs when loaded.

Templates compose `stack`, `row`, `grid`, `overlay`, `text`, `artwork` and `action` nodes. Text and artwork bind to a host display model. Hero actions call the client's existing play, details, favorite, list (the list editor), trailer, share and slide-navigation callbacks when the host provides them. Cards keep their host-owned detail or play links. Field types are fixed across hosts: `rankPosition`, `score` (0-100), `duration` (minutes), `episodeNumber` and `progress` (0-100) are numbers, as are `nextEpisode`, `slide`, `slides` and `episodesAired` (API 3) and `episodesWatched` (API 4); every other field is a string. Artwork may be `poster`, `backdrop`, `logo` or `still` (`keyart` from API 3, `posterHd` from API 4, and the hero-only `trailer` slot from API 6). Text nodes render `score` and `progress` as a percentage such as `78%`, and `duration` as `24m`. Optional conditions check presence for any field; `atMost` is accepted only for the numeric fields. Hosts bind different fields: a card condition on a missing field simply never matches.

Style values are a bounded allowlist. There are no arbitrary selectors, URLs, HTML or executable expressions. Text is escaped, artwork comes from the host media record, and templates are confined to their component. A template is limited to 96 nodes and eight nesting levels. Card, rank and episode templates cannot nest interactive controls inside a host link. Theme Studio and installation-preview recovery controls keep independent styling.

`src/lib/themes/presentation.ts` is the client contract. Its pure validator is mirrored in the catalog's `scripts/presentation.ts`; keep them aligned when extending the API. New keys are added under the next API number (the `api2`, `api3` and `api4` gates in the parsers; `parseThemeBlock` in `block-schema.ts`, mirrored the same way, takes the API too), so an older client refuses a package it cannot render instead of half-parsing it, while packages declaring the older API keep validating exactly as before.

## Installation, updates and recovery

1. The gallery fetches a versioned catalog document from the separate GitHub repository. It caches the last valid listing for offline browsing. Refreshing a listing does not update an installed theme.
2. Catalog packages and release-descriptor links must match the listed byte size, SHA-256, ID and version before preview or installation. Direct package links and local files receive the same schema validation but have no independent listing checksum. These checks establish consistency with the selected listing, not an author's cryptographic identity.
3. HTTPS downloads have a 20-second timeout and a streamed size limit: 512 KB per package and 1 MB for the catalog. Native clients use the existing bounded HTTP transport. Requests use its background lane; the browser path omits credentials and referrers.
4. Preview changes in-memory appearance only. Cancel restores the previously applied appearance. Reloading also ends the preview. Opening Theme Studio cancels an installation preview before starting an editable draft. Preview controls are hidden during playback and return when playback closes.
5. Installation records the normalized author package, origin and associated editable Theme Studio design. Installed designs work offline. A same-ID package from another origin cannot replace an installation without removing it first.
6. **Check update** checks the catalog or a release-descriptor link. A newer package opens for review; applying it performs a three-way merge against the prior author design. Unmodified values take the update; personal edits and explicit deletions remain. Arrays, including a template's child order, are treated as whole personal edits.
7. The previous version and edited design are kept for **Restore previous**. **Remove** returns an active installation to the shipped appearance and leaves other saved themes alone. **Use default** is always available. A design deleted separately in Theme Studio can be reinstalled from the same origin.

8. **Settings → Catalog → Screens** can give any catalog screen, custom screens included, a theme of its own. While that screen is open its theme replaces the applied one across the whole app, layout and navigation included; safe mode and previews still take precedence, and the other screens keep the applied theme. A theme cannot tell which way it was chosen, so it should not assume it is the only one a person uses.

9. **Settings → Appearance → Player theme** paints the player with another theme, as described under "Theme API 8".

The client retains the existing limit of 24 saved designs. Install writes attempt to restore the prior library and metadata if persistence fails. Package metadata uses `installed-themes-v1`; editable appearance stays in the existing Theme Studio library. Browser local storage is not a transactional database, so external corruption or exhausted storage may still require freeing storage and reinstalling. Direct package URLs are snapshots; use a release descriptor to provide an update pointer.

## Implementation map

| Area | Location |
| --- | --- |
| Presentation contract and resolution | `src/lib/themes/presentation.ts` |
| Series sections, episode toolbar, paging and seasons | `src/lib/detail/sections.ts`, `src/lib/components/detail/toolbar-plan.ts`, `src/lib/components/detail/episode-ranges.ts`, `src/lib/anilist/seasons.ts` |
| Series facts, Play's resume episode and the related titles | `src/lib/detail/facts.ts`, `src/lib/detail/resume.ts` (with `historyResumeProgress` in `src/lib/player/history.ts`, shared with Continue Watching), `src/lib/detail/relations.ts` |
| Host display-model bindings | `src/lib/themes/host-model.ts` |
| Package, release and catalog parsing | `src/lib/themes/packages.ts` |
| Bounded downloads, integrity and cache | `src/lib/themes/catalog.ts` |
| Install, preview, merge and rollback | `src/lib/themes/installed.ts` |
| Active presentation store and navigation placement | `src/lib/themes/runtime.ts` |
| A theme for one catalog screen (applied over the app theme) and the player theme | `src/lib/themes/screen-theme.ts` (`withPlayerTheme` in `presentation.ts`) |
| Video insets and the docked stage | `src/lib/player/insets.ts`, `PlayerOverlay.svelte`, `DockEpisodes.svelte`, `player_set_inset` in `src-tauri/src/lib.rs` |
| Document chrome (density, true black, seekbar vars) | `src/lib/theme.ts`, `src/app.css` |
| Declarative renderer and layout editor | `src/lib/components/themes/` |
| Gallery and installed library | `src/routes/app/settings/themes/+page.svelte` |
| Host integration | `Hero.svelte` (its `list` action opens `MediaListSheet.svelte`), `HomeRowFrame.svelte`, `Carousel.svelte`, `SmallCard.svelte` (with `PreviewCard.svelte` and `expand-pos.ts`), `BackdropTrailer.svelte`, `ContinueCard.svelte`, `SearchResults.svelte`, `AnimeDetail.svelte`, `Tabs.svelte`, `EpisodeCard.svelte`, `Sidebar.svelte`, `BottomNav.svelte`, `Seekbar.svelte`, `EpisodeList.svelte`, `EpisodeToolbar.svelte`, `SeasonPicker.svelte`, `FactList.svelte`, `RichMetadata.svelte` |
| API 8 loading screens | `src/lib/components/themes/LoadingScreen.svelte` (hosts: `AnimeDetail.svelte`, `CatalogMediaDetail.svelte`, `SourceConnecting.svelte`, `PlayerOverlay.svelte`), `src/lib/themes/loading-clock.ts`, `episodeLoadingModel` in `host-model.ts` |
| API 8 schedule entry | `airingDisplayModel` in `host-model.ts`, `AgendaWeek.svelte`, `DayColumn.svelte` (with `ScheduleGrid.svelte`, `PersonalSchedule.svelte`, `ScheduleNextUp.svelte` and `src/routes/app/schedule/+page.svelte` for the hooks) |
| API 9 theme settings | `src/lib/themes/theme-settings.ts` (format and `<html>` hooks), `src/lib/themes/theme-setting-values.ts` (values per installed theme), `ThemeSettingsRows.svelte` (on `ThemePane.svelte` and the Appearance page), applied in `src/lib/theme.ts` |
| API 8 theme screens | `themeScreens`, `homeLayoutFor` and `openThemeScreen` in `src/lib/themes/layout-state.ts`, `src/routes/app/screen/[id]/+page.svelte`, `src/lib/components/shell/theme-screen-icons.ts`, `Sidebar.svelte`, `NavDrawer.svelte`, `NavPanel.svelte` |
| API 9 player popups | `player.menu` in `parsePlayer` (`presentation.ts`), the row custom properties in `src/lib/theme.ts` and `src/app.css`, `chosen()` in `Controls.svelte`, `PlayerContextMenu.svelte` |
| TV rows, caption template, grid keyboard and player buttons | `src/lib/nav/anchor.ts` and `revealAnchored` in `src/lib/nav/index.ts`, `card-registry.ts`, `src/lib/components/search/GridKeyboard.svelte` (with `grid-keyboard.ts` and `searchGridKeyboard` in `runtime.ts`), `AndroidPlayer.svelte` and `Controls.svelte` |

## Validation

Focused tests cover package validation, rejected styles and versions, bounded downloads, checksums, cached listings, stable row overrides, page composition helpers, card-family resolution, coverage labels, preview cancellation, personal edits through updates, rollback, origin conflicts, reinstalling a removed design and failed-install recovery. Existing Theme Studio, hero, carousel and series-page navigation checks are included in the verification run.

Browser QA uses the real gallery and public package links. Responsive checks cover desktop and a 390px viewport, including a split series page collapsing the episode rail below the info column. Native player behavior and physical mobile/TV deployment require their normal platform test environments.

The catalog's preview images are screenshots of this client: `scripts/preview/` in izumi-themes serves the dev build to headless Chromium behind a Tauri IPC shim, answers the AniList and episode-metadata requests from a fixture catalogue with generated artwork, seeds the theme and a few plays into local storage, and captures Home (desktop themes) or a two-phone composite (phone themes). Re-render after changing a renderer or a package.
