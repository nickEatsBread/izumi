// The window opens on `app/home`, and Tauri's asset protocol serves `app/home.html` for that path
// ahead of the SPA fallback. Prerendering writes that page: the same empty shell as the fallback
// (SSR is off), but with a `modulepreload` for every chunk the Home route needs, so the webview
// fetches them all from the HTML instead of walking the import graph a round trip at a time.
export const prerender = true
