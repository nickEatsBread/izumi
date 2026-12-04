#![cfg_attr(test, allow(dead_code))]

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[cfg(target_os = "android")]
mod android_tls;
mod cache_gc;
mod cast_relay;
mod cloudflare_deploy;
mod direct_torrent;
mod direct_torrent_range;
mod direct_torrent_select;
mod direct_torrent_stream;
mod doh;
#[cfg(not(target_os = "android"))]
mod doh_socks;
mod download;
#[cfg(not(target_os = "android"))]
mod embedded_subtitles;
// Decrypting DRM downloads produce a clear local file (no CDM/licence at playback). Desktop-only:
// Android keeps the Shaka offline path.
#[cfg(not(target_os = "android"))]
mod drm_download;
// Where the decrypting downloader's Widevine device comes from: override, cached pool member,
// fresh pool member, bundled seed. Desktop-only, like `drm_download`.
#[cfg(not(target_os = "android"))]
mod widevine_device;
mod extension_package;
mod store_trust;
#[cfg(not(target_os = "android"))]
mod extension_service;
mod gm_perf;
#[cfg(not(target_os = "android"))]
mod hls_proxy;
mod http_lifecycle;
#[cfg(not(target_os = "android"))]
mod jvm_extensions;
#[cfg(target_os = "android")]
#[path = "jvm_extensions_android.rs"]
mod jvm_extensions;
mod net_interfaces;
#[cfg(not(target_os = "android"))]
mod oauth;
#[cfg(not(target_os = "android"))]
mod plugin_signin;
mod reset;
#[cfg(not(target_os = "android"))]
mod reset_data;
mod subtitle_fonts;
mod sync;
mod text_file;
mod torrent_download;
mod watch_room;
mod youtube_embed;
// The native libmpv player is desktop-only; Android delegates playback to an external app.
#[cfg(not(target_os = "android"))]
mod desktop_cast;
#[cfg(not(target_os = "android"))]
mod desktop_presence;
#[cfg(not(target_os = "android"))]
mod desktop_webview;
#[cfg(not(target_os = "android"))]
use desktop_webview::DESKTOP_WEBVIEW_ARGS;
#[cfg(not(target_os = "android"))]
mod dlna_cast;
#[cfg(not(target_os = "android"))]
mod gif_capture;
#[cfg(not(target_os = "android"))]
mod gif_playback;
#[cfg(not(target_os = "android"))]
mod home_theatre;
#[cfg(not(target_os = "android"))]
mod player;
#[cfg(not(target_os = "android"))]
mod roku_cast;
#[cfg(not(target_os = "android"))]
mod subsync;
// Steam Deck on-screen keyboard via Steamworks (Linux/Game mode); no-op elsewhere.
#[cfg(target_os = "linux")]
mod steam_osk;
// Protected (Widevine) handling by hosting Google's module directly. Linux also plays protected
// streams through izumi's own player; Windows and macOS use it only to save protected episodes as
// clear files (their webview still streams them live).
// `widevine_host` is set by build.rs for x86-64 Linux and Windows, and macOS (arm64 and x86-64).
#[cfg(widevine_host)]
mod widevine;
// Optional native modules (packs ask for them by id), downloaded in the background.
mod modules;
// The short video a pack can set to play while izumi starts.
mod startup_animation;
// A pack the Deck installer was asked to set up, offered once at the next launch.
mod pending_pack;
// How long each launch step took, for measuring startup on a device.
mod startup_trace;

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

// Unit-test executables do not carry Tauri's production Common Controls v6 manifest. The
// Windows support crates still leave this unused static import in the image, which makes the
// legacy Common Controls loader abort before the Rust harness starts. Satisfy that import only
// for tests; no test opens a native task dialog and normal application builds use the real API.
#[cfg(all(test, target_os = "windows"))]
unsafe extern "system" fn test_task_dialog_indirect(
    _config: *const std::ffi::c_void,
    _button: *mut i32,
    _radio_button: *mut i32,
    _verification_checked: *mut i32,
) -> i32 {
    0x8000_4001_u32 as i32 // E_NOTIMPL
}

#[cfg(all(test, target_os = "windows"))]
#[no_mangle]
#[allow(non_upper_case_globals)]
static __imp_TaskDialogIndirect: unsafe extern "system" fn(
    *const std::ffi::c_void,
    *mut i32,
    *mut i32,
    *mut i32,
) -> i32 = test_task_dialog_indirect;

/// Remembers whether the main window was maximized before entering fullscreen, so
/// exit can re-maximize it. We must un-maximize BEFORE `set_fullscreen`: tao enters
/// fullscreen from a MAXIMIZED `decorations:false` window with a ~40px offset /
/// overflow (tauri #11788) — windowed→fullscreen is fine, maximized→fullscreen is
/// not (the exact symptom the user hit).
#[derive(Default)]
struct FsWasMax(std::sync::Mutex<bool>);

#[cfg(not(target_os = "android"))]
struct PipSnapshot {
    position: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
    maximized: bool,
}

#[cfg(not(target_os = "android"))]
#[derive(Default)]
struct PipWindowState(std::sync::Mutex<Option<PipSnapshot>>);

/// The main window's smallest size (logical px). The OS applies a window's minimum to the user's
/// edge drags, not to `set_size`, so the miniplayer swaps in its own while it lasts.
#[cfg(not(target_os = "android"))]
const MAIN_MIN_SIZE: (f64, f64) = (900.0, 560.0);
/// The miniplayer's smallest size: 16:9, with room for its title, buttons and scrubber.
#[cfg(not(target_os = "android"))]
const PIP_MIN_SIZE: (f64, f64) = (320.0, 180.0);

#[cfg(not(target_os = "android"))]
struct DrmGifSession {
    dir: std::path::PathBuf,
    started: std::time::Instant,
    frames: std::sync::Arc<std::sync::atomic::AtomicU32>,
    width: u32,
    max_frames: u32,
    fps: f64,
    encode_crop: std::sync::Arc<std::sync::Mutex<Option<(u32, u32, u32, u32)>>>,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    join: Option<tauri::async_runtime::JoinHandle<()>>,
}

/// Encrypted GIF capture. The compositor loop lives in Rust so frames avoid the
/// JS ImageBitmap/getImageData/toBlob path and are cropped once during encoding.
#[cfg(not(target_os = "android"))]
#[derive(Default)]
struct DrmGifCapture(std::sync::Mutex<Option<DrmGifSession>>);

#[cfg(not(target_os = "android"))]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct GifSaveComplete {
    ok: bool,
    error: Option<String>,
}

// Unique labels for webview popups created from discussion embeds. Tauri requires each live
// webview window to have a distinct label, and Disqus can open more than one OAuth hop.
static DISCUSSION_POPUP_ID: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// One-shot TAC configuration prepared immediately before the Deck opens the first-party
/// verification window. Keeping it in native state survives Cloudflare's top-level navigations;
/// URL fragments do not reliably survive that flow under WebKitGTK.
#[derive(Default)]
struct TacVerificationConfig(std::sync::Mutex<Option<serde_json::Value>>);

// The fields are consumed by the Game-mode OSD (player::gm_osd), which only compiles on Linux
// (the Steam Deck). On other targets the struct is still deserialized from the frontend but its
// fields go unread — expected, so silence dead_code off-Linux only.
#[derive(Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) struct GmControlItem {
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) w: f64,
    pub(crate) h: f64,
    pub(crate) label: String,
    pub(crate) focused: bool,
    pub(crate) primary: bool,
    /// A button named in words ("Audio") is drawn as that text, in the HTML button's font size and
    /// weight, instead of an icon.
    #[serde(default)]
    pub(crate) text: String,
    #[serde(default)]
    pub(crate) text_size: f64,
    #[serde(default)]
    pub(crate) text_weight: u16,
}

#[derive(Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) struct GmTimelineSegment {
    pub(crate) start: f64,
    pub(crate) end: f64,
    pub(crate) kind: String,
}

#[derive(Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) struct GmDynamicOverlay {
    pub(crate) visible: bool,
    pub(crate) loading: bool,
    pub(crate) first_frame: bool,
    #[serde(default)]
    pub(crate) controls: bool,
    #[serde(default)]
    pub(crate) paused: bool,
    #[serde(default)]
    pub(crate) animate_controls: bool,
    pub(crate) scrubbing: bool,
    pub(crate) pos: f64,
    pub(crate) dur: f64,
    pub(crate) buffer: f64,
    pub(crate) scrub_time: f64,
    pub(crate) width: f64,
    pub(crate) height: f64,
    // The HTML seek bar's on-screen geometry (CSS px, same space as width/height) so the
    // native scrub bar is drawn exactly where the player's own bar is — a seamless handoff.
    pub(crate) bar_x: f64,
    pub(crate) bar_y: f64, // vertical CENTRE of the bar
    pub(crate) bar_w: f64,
    pub(crate) bar_h: f64,
    #[serde(default)]
    pub(crate) skip_text: String,
    #[serde(default)]
    pub(crate) notice_text: String,
    #[serde(default)]
    pub(crate) title: String,
    #[serde(default)]
    pub(crate) title_x: f64,
    #[serde(default)]
    pub(crate) title_y: f64,
    #[serde(default)]
    pub(crate) title_size: f64,
    #[serde(default)]
    pub(crate) title_weight: u16,
    #[serde(default)]
    pub(crate) episode_text: String,
    #[serde(default)]
    pub(crate) episode_x: f64,
    #[serde(default)]
    pub(crate) episode_y: f64,
    #[serde(default)]
    pub(crate) episode_size: f64,
    #[serde(default)]
    pub(crate) episode_weight: u16,
    #[serde(default)]
    pub(crate) control_items: Vec<GmControlItem>,
    #[serde(default)]
    pub(crate) timeline_segments: Vec<GmTimelineSegment>,
    #[serde(default)]
    pub(crate) chapter_marks: Vec<f64>,
    // The active theme's colours as ASS BGR hex (theme-gm-osd.ts); empty keeps the OSD's white.
    #[serde(default)]
    pub(crate) theme_accent: String,
    #[serde(default)]
    pub(crate) theme_focus: String,
    // The theme's loading ring in screen px (theme-gm-osd.ts); 0 keeps the OSD's 48 px ring and 4 px stroke.
    #[serde(default)]
    pub(crate) theme_spinner_size: f64,
    #[serde(default)]
    pub(crate) theme_spinner_stroke: f64,
    /// The age rating card at the top right as an episode opens (theme `player.rating: "intro"`): the
    /// rating ("14"), its content descriptors on one line, and when it was first shown (Unix ms; 0 =
    /// none). The OSD fades it in, holds it and fades it out from that time.
    #[serde(default)]
    pub(crate) rating_label: String,
    #[serde(default)]
    pub(crate) rating_detail: String,
    #[serde(default)]
    pub(crate) rating_shown_at: f64,
}

#[derive(Clone, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)] // fields are consumed on Linux; other targets still deserialize the command
struct OverlayCrop {
    x: i64,
    y: i64,
    w: i64,
    h: i64,
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

/// Opens the main WebView inspector on an explicit user action. Desktop release builds include
/// Tauri's `devtools` feature so this remains available in shipped binaries, not just debug builds.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn open_developer_tools(window: tauri::WebviewWindow) {
    window.open_devtools();
}

/// Embed mpv into the MAIN window and start playback — single-window design.
///
/// The SPA renders the player overlay (transparent video surface + custom
/// controls) inside the *same* webview, which composites above mpv's child
/// surface, so there is NO separate OS window. `wid` is the main window's Win32
/// `HWND` as an `i64` (see `player_play_embedded` for the pointer-widening
/// rationale).
///
/// Reuses `PlayerHandle::play_embedded`: the first call binds mpv to the window
/// and spawns the event loop; later calls just `loadfile` the next stream (used by
/// next-episode auto-advance). The overlay learns the title/ids from the frontend
/// `nowPlaying` store (same webview), so nothing is emitted here.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn prepare_player(
    app: AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<serde_json::Value, String> {
    let started = std::time::Instant::now();
    #[cfg(windows)]
    let created = {
        let main = app.get_webview_window("main").ok_or("no main window")?;
        let main_handle = main.hwnd().map_err(|e| e.to_string())?.0 as isize;
        let container = MPV_CONTAINER.load(std::sync::atomic::Ordering::Relaxed);
        let wid = if container != 0 {
            container as i64
        } else {
            main_handle as i64
        };
        player.prepare_embedded(wid, app.clone())?
    };
    #[cfg(not(windows))]
    let created = {
        let _ = (&app, &player);
        false
    };
    Ok(serde_json::json!({
        "created": created,
        "durationMs": started.elapsed().as_millis() as u64,
    }))
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn player_embed(
    app: AppHandle,
    url: String,
    start_seconds: Option<f64>,
    autoplay: Option<bool>,
    initial_buffer_seconds: Option<f64>,
    cache_bytes: Option<u64>,
    alang: Option<String>,
    slang: Option<String>,
    headers: Option<std::collections::HashMap<String, String>>,
    subtitles: Option<Vec<player::Subtitle>>,
    audio_tracks: Option<Vec<player::AudioTrack>>,
    drm: Option<serde_json::Value>,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<Option<serde_json::Value>, String> {
    let autoplay = autoplay.unwrap_or(true);
    if let Some(bytes) = cache_bytes {
        player::PLAYER_CACHE_BYTES.store(
            bytes.max(8 * 1024 * 1024),
            std::sync::atomic::Ordering::Relaxed,
        );
    }
    // A protected stream: license it and play its decrypted-in-memory `izcr://` streams instead.
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    let (url, audio_tracks, protected, start_seconds) = match drm {
        Some(drm) => {
            let request: widevine::Request =
                serde_json::from_value(drm).map_err(|e| format!("bad protected-stream request: {e}"))?;
            let prepared = widevine::prepare(&app, &url, &request, start_seconds)
                .await
                .map_err(|e| format!("{e:#}"))?;
            player::set_file_options(&prepared.video_url, prepared.file_options.clone());
            let lang = prepared.audio_lang.clone();
            let audio = vec![player::AudioTrack {
                url: prepared.audio_url.clone(),
                title: lang.clone(),
                lang,
                select: true,
            }];
            let info = serde_json::to_value(&prepared).map_err(|e| e.to_string())?;
            (prepared.video_url, Some(audio), Some(info), prepared.start)
        }
        None => {
            widevine::end_all();
            (url, audio_tracks, None, start_seconds)
        }
    };
    #[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
    let protected: Option<serde_json::Value> = match drm {
        Some(_) => return Err("protected streams play in the webview on this platform".into()),
        None => None,
    };
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    let url = if protected.is_some() {
        url
    } else {
        hls_proxy::prepare_playback_url(&url, headers.as_ref()).await?
    };
    #[cfg(not(all(target_os = "linux", target_arch = "x86_64")))]
    let url = hls_proxy::prepare_playback_url(&url, headers.as_ref()).await?;
    let mut subtitles = subtitles;
    if let Some(tracks) = subtitles.as_mut() {
        for track in tracks {
            track.url = hls_proxy::prepare_sidecar_url(&track.url, headers.as_ref()).await?;
        }
    }
    let main = app.get_webview_window("main").ok_or("no main window")?;
    #[cfg(windows)]
    let (main_raw, wid) = {
        let m = main.hwnd().map_err(|e| e.to_string())?.0 as isize;
        set_webview_transparent(&main);
        // Embed mpv into the container child (created on the UI thread in setup) sized to
        // the player area — NOT the whole window (mpv re-fills its wid parent → full-
        // window/zoomed render). Fall back to the main window if the container is missing.
        // Do NOT create a window here: this is an async command thread (no message pump).
        let container = MPV_CONTAINER.load(std::sync::atomic::Ordering::Relaxed);
        (
            m,
            if container != 0 {
                container as i64
            } else {
                m as i64
            },
        )
    };
    #[cfg(windows)]
    {
        player.play_embedded(
            &url,
            wid,
            app.clone(),
            start_seconds,
            autoplay,
            initial_buffer_seconds,
            alang,
            slang,
            headers.clone(),
            subtitles.clone(),
            audio_tracks.clone(),
        )?;
        resize_mpv_child(main_raw);
    }
    // Linux/Wayland: embed mpv into a wl_subsurface placed BELOW the (transparent)
    // webview via the OpenGL render API, WITHOUT touching the webview's GTK tree
    // (reparenting it crashes webkit). The core lives in PlayerHandle, so controls
    // + progress events work exactly as on Windows. Make the webview background
    // transparent first so the video shows through the player's video area.
    #[cfg(target_os = "linux")]
    {
        let _ = main.set_background_color(Some(tauri::webview::Color(0, 0, 0, 0)));
        if player::linux_embed::is_wayland(&main) {
            // Desktop / KWin (native Wayland): mpv in a wl_subsurface below the transparent
            // webview, HTML controls floating over it.
            player.play_embedded_render(
                &url,
                app.clone(),
                start_seconds,
                autoplay,
                initial_buffer_seconds,
                alang,
                slang,
                &main,
                headers.clone(),
                subtitles.clone(),
                audio_tracks.clone(),
            )?;
        } else {
            // Game mode / gamescope (XWayland X11): no wl_subsurface — embed mpv via `--wid`
            // into a fullscreen X11 CONTAINER window we own (so it can be shown/hidden for the
            // touch-controls swap + made input-transparent). Fullscreen; no windowed layout.
            // Wait out a close that is still releasing mpv's output from this container.
            let _lifecycle = PLAYER_LIFECYCLE.lock().unwrap_or_else(|e| e.into_inner());
            let size = main.inner_size().map_err(|e| e.to_string())?;
            let xid = player::linux_x11::ensure_container(&main, size.width, size.height)?;
            player.play_embedded(
                &url,
                xid,
                app.clone(),
                start_seconds,
                autoplay,
                initial_buffer_seconds,
                alang,
                slang,
                headers.clone(),
                subtitles.clone(),
                audio_tracks.clone(),
            )?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        // cocoa-cb `--wid` creates a *separate* mpv NSWindow and parents it
        // ("launches MPV as a window"). Drive vo=libmpv into an NSOpenGLView
        // we own, the same render-API shape as the Linux subsurface path.
        let _ = main.set_background_color(Some(tauri::webview::Color(0, 0, 0, 0)));
        player::macos_embed::make_webview_transparent(&main);
        player.play_embedded_render(
            &url,
            app.clone(),
            start_seconds,
            autoplay,
            initial_buffer_seconds,
            alang,
            slang,
            &main,
            headers.clone(),
            subtitles.clone(),
            audio_tracks.clone(),
        )?;
        player::macos_embed::resize(&main);
    }
    // Never report success without a live core. The old macOS path returned Ok in ~1ms
    // and the overlay spun forever while every `player_command` failed with "no player".
    player::require_live_core(player.has_core())?;
    Ok(protected)
}

/// Every module izumi knows, with whether it is wanted, installed or downloading on this device.
#[tauri::command]
fn module_status() -> Result<Vec<modules::Status>, String> {
    modules::module_status()
}

/// Asks for a module on behalf of `by` (`pack:<id>` or `user`) after its licence was shown.
#[tauri::command]
fn module_request(id: String, by: String) -> Result<modules::Status, String> {
    modules::module_request(id, by)
}

/// Tries a failed module download again now.
#[tauri::command]
fn module_retry() -> Result<(), String> {
    modules::module_retry()
}

/// Withdraws a request; the module is deleted once nobody wants it (`by` = null: delete now).
#[tauri::command]
fn module_release(id: String, by: Option<String>) -> Result<(), String> {
    modules::module_release(id, by)
}

/// Whether this build can save protected episodes through izumi's module host (`supported`), whether
/// it also plays them through izumi's own player (`playback`, Linux only), and which module version
/// is ready. See `widevine::Status`.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn widevine_status(app: AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(widevine_host)]
    return widevine::widevine_status(app).and_then(|s| serde_json::to_value(s).map_err(|e| e.to_string()));
    #[cfg(not(widevine_host))]
    {
        let _ = app;
        Ok(serde_json::json!({ "supported": false, "playback": false, "installed": null, "available": null }))
    }
}

/// Downloads Google's Widevine module into staging and returns its licence text.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn widevine_download(app: AppHandle) -> Result<serde_json::Value, String> {
    #[cfg(widevine_host)]
    return widevine::widevine_download(app).await.and_then(|s| serde_json::to_value(s).map_err(|e| e.to_string()));
    #[cfg(not(widevine_host))]
    {
        let _ = app;
        Err("unsupported".into())
    }
}

/// Installs the staged module after the user accepted its licence.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn widevine_accept(app: AppHandle, version: String) -> Result<String, String> {
    #[cfg(widevine_host)]
    return widevine::widevine_accept(app, version);
    #[cfg(not(widevine_host))]
    {
        let _ = (app, version);
        Err("unsupported".into())
    }
}

/// Deletes the downloaded module and the recorded licence acceptance.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn widevine_remove(app: AppHandle) -> Result<(), String> {
    #[cfg(widevine_host)]
    return widevine::widevine_remove(app);
    #[cfg(not(widevine_host))]
    {
        let _ = app;
        Err("unsupported".into())
    }
}

/// Saves a protected episode for offline use as a clear file. `drm` carries the source's licence URL
/// and headers so the module can obtain the content keys and decrypt each fragment before writing.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn widevine_save(
    app: AppHandle,
    id: String,
    manifest_url: String,
    dir: String,
    name: String,
    max_height: Option<u32>,
    drm: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    #[cfg(widevine_host)]
    return widevine::save_download(&app, id, manifest_url, dir, name, max_height, drm).await;
    #[cfg(not(widevine_host))]
    {
        let _ = (app, id, manifest_url, dir, name, max_height, drm);
        Err("unsupported".into())
    }
}

/// The folder a protected download named `name` is saved in, so a cancel can discard it.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn widevine_save_folder(dir: String, name: String) -> String {
    #[cfg(widevine_host)]
    return widevine::save::folder_for(std::path::Path::new(&dir), &name).display().to_string();
    #[cfg(not(widevine_host))]
    {
        let _ = name;
        dir
    }
}

/// Pauses a running `widevine_save`.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn widevine_save_cancel(id: String) {
    #[cfg(widevine_host)]
    widevine::cancel_save(&id);
    #[cfg(not(widevine_host))]
    let _ = id;
}

/// Serializes Linux X11 embeds against a close that is still releasing mpv's output, so an embed
/// never loads into a core, or reuses a container, that the close is taking down.
#[cfg(target_os = "linux")]
static PLAYER_LIFECYCLE: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Stop playback and clear the current media. Windows/macOS keep the initialized mpv core and its
/// hidden child surface ready for reuse; Linux tears down its X11 container. The overlay itself is
/// torn down by the frontend (`playing = false`).
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn close_player(player: tauri::State<'_, player::PlayerHandle>) -> Result<(), String> {
    // Windows/macOS keep the initialized core behind the now-opaque browse webview. Linux still
    // performs a full teardown because the Gamescope/X11 path destroys its native host container.
    #[cfg(target_os = "linux")]
    {
        let _lifecycle = PLAYER_LIFECYCLE.lock().unwrap_or_else(|e| e.into_inner());
        // Game mode: hide the video child (the browse page is already painted under it), take
        // mpv's EGL output down while that window still exists, and only then destroy it.
        // Destroying the window under a live output crashed the UI process on about every other
        // exit: WebKit's next GPU draw reached driver state the dying output had freed.
        let released = !player::linux_x11::hide_container()
            || player.release_video_output(std::time::Duration::from_millis(1500));
        if released {
            player::linux_x11::destroy_container();
        } else {
            // Never destroy the window under a live output: it stays hidden for the next embed.
            player::linux_embed::elog("x11: video output still up after 1.5s; keeping its window");
        }
        player.stop()
    }
    #[cfg(any(windows, target_os = "macos"))]
    player.idle()
}

/// Game mode (gamescope / Steam Deck) detection — the frontend renders a fullscreen layout
/// (no sidebar, full-width overlay). Detected by gamescope's env marker, which is set whether
/// we connected natively (Wayland, the layer-shell overlay path) or fell back to XWayland.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_is_game_mode(app: AppHandle) -> bool {
    let _ = &app;
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some()
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

/// The compositor contract the frontend should use for player chrome. Gamescope's XWayland
/// toplevel cannot alpha-composite live HTML over mpv, so it needs the snapshot/native-OSD path.
/// A native Wayland toplevel can keep the WebKit overlay live above the layer-shell video surface.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_compositor_path(app: AppHandle) -> String {
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_none() {
            return "desktop-live".into();
        }
        return app
            .get_webview_window("main")
            .map(|window| {
                if player::linux_embed::is_wayland(&window) {
                    "wayland-live"
                } else {
                    "x11-snapshot"
                }
            })
            .unwrap_or("x11-snapshot")
            .into();
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        "desktop-live".into()
    }
}

/// Game mode: start/stop compositing the HTML controls onto the video via an mpv overlay.
/// gamescope can't blend a transparent app surface, so the frontend calls this whenever the
/// controls show/hide and mpv bakes a snapshot of them over the video (see linux_overlay).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_gm_overlay(
    app: AppHandle,
    visible: bool,
    fast: Option<bool>,
    animate: Option<bool>,
    crop: Option<OverlayCrop>,
    sheet: Option<bool>,
    exact_crop: Option<bool>,
) {
    #[cfg(target_os = "linux")]
    {
        if let Some(win) = app.get_webview_window("main") {
            if player::linux_embed::is_wayland(&win) {
                return;
            }
            if visible {
                let crop = crop.map(|c| (c.x, c.y, c.w, c.h));
                player::linux_overlay::start(
                    app.clone(),
                    win,
                    fast.unwrap_or(false),
                    animate.unwrap_or(true),
                    crop,
                    sheet.unwrap_or(false),
                    exact_crop.unwrap_or(false),
                );
            } else {
                player::linux_overlay::stop(app.clone(), animate.unwrap_or(true));
            }
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, visible, fast, animate, crop, sheet, exact_crop);
    }
}

/// Game mode: hide the mpv X11 child for opaque, live-HTML surfaces such as settings/comments.
/// Fractional insets remain available at the native layer, but ordinary controls deliberately
/// pass zero: docking them is the rejected tiny-video workaround.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_gm_dock(bottom: f64, right: f64, top: f64, hide: bool) {
    #[cfg(target_os = "linux")]
    player::linux_x11::dock_video(bottom, right, top, hide);
    #[cfg(not(target_os = "linux"))]
    let _ = (bottom, right, top, hide);
}

/// Game mode dynamic overlay: loading and active scrub are rendered inside mpv as ASS OSD.
/// This keeps the moving Deck UI off the expensive WebKit snapshot/readback path.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_gm_dynamic_overlay(app: AppHandle, state: GmDynamicOverlay) {
    #[cfg(target_os = "linux")]
    {
        if app
            .get_webview_window("main")
            .map(|window| player::linux_embed::is_wayland(&window))
            .unwrap_or(false)
        {
            return;
        }
        player::gm_osd::update(app, state);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (app, state);
}

/// Start/stop the backend gamepad reader (Steam Deck L2/R2 seek). The webview's own Gamepad
/// API doesn't see the Deck controller under gamescope, so we read it via evdev in Rust and
/// emit `gamepad-trigger` events the frontend feeds into the seek logic (see gamepad_linux).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn gamepad_start(app: AppHandle) {
    #[cfg(target_os = "linux")]
    player::gamepad_linux::start(app);
    #[cfg(not(target_os = "linux"))]
    let _ = app;
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn gamepad_stop() {
    #[cfg(target_os = "linux")]
    player::gamepad_linux::stop();
}

#[derive(Default, serde::Serialize)]
struct GamepadTriggerState {
    l2: bool,
    r2: bool,
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn gamepad_trigger_state() -> GamepadTriggerState {
    #[cfg(target_os = "linux")]
    {
        let state = player::gamepad_linux::trigger_state();
        GamepadTriggerState {
            l2: state.l2,
            r2: state.r2,
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        GamepadTriggerState::default()
    }
}

/// Launch an external video player (the user's chosen executable) with the stream
/// URL as its sole argument — passes exactly the URL and no
/// flags. Used when "external player" is enabled in settings; playback then happens
/// in that app's own window (we get no progress events back).
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn spawn_external_player(
    app: AppHandle,
    path: String,
    url: String,
    headers: Option<std::collections::HashMap<String, String>>,
) -> Result<(), String> {
    if url.is_empty() {
        return Err("no stream url".into());
    }
    if path.is_empty() {
        return Err("No external player selected — set its path in Settings.".into());
    }
    let url = hls_proxy::prepare_playback_url(&url, headers.as_ref()).await?;
    let mut child = std::process::Command::new(&path)
        .arg(&url)
        .spawn()
        .map_err(|e| format!("Couldn't launch external player: {e}"))?;
    std::thread::spawn(move || {
        let _ = child.wait();
        let _ = app.emit("external-player-exited", ());
    });
    Ok(())
}

/// Read a string mpv property for the controls (e.g. `pause`). Note: complex
/// node properties like `track-list` cannot be read this way (mpv won't stringify
/// them) — use [`player_tracks`] instead.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_get_property(
    name: String,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<String, String> {
    player.get_property(&name)
}

/// Capture the exact paused player frame for the subtitle placement editor. The file only exists
/// in the app cache while mpv's asynchronous JPEG writer finishes; bytes cross IPC and the scratch
/// file is removed immediately, so opening the editor never adds a picture to the user's gallery.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn player_editor_snapshot(
    app: AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<Vec<u8>, String> {
    use std::time::{SystemTime, UNIX_EPOCH};
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let path = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join(format!("subtitle-editor-{stamp}.jpg"));
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let path_text = path.to_string_lossy().into_owned();
    player.editor_snapshot_to_file(&path_text)?;
    for _ in 0..100 {
        if std::fs::metadata(&path).is_ok_and(|metadata| metadata.len() > 0) {
            let bytes = std::fs::read(&path).map_err(|error| error.to_string());
            let _ = std::fs::remove_file(&path);
            return bytes;
        }
        tokio::time::sleep(std::time::Duration::from_millis(15)).await;
    }
    let _ = std::fs::remove_file(&path);
    Err("subtitle editor screenshot timed out".into())
}

/// Game mode: the paused frame, subtitles included, that the menu stage paints full-size while the
/// video window is unmapped under live menus (gm-freeze.ts). Raw bytes rather than a JSON number
/// array, so a 1080p JPEG costs no serialisation on the Deck.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn player_frame_snapshot(
    app: AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<tauri::ipc::Response, String> {
    use std::time::{SystemTime, UNIX_EPOCH};
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let path = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join(format!("menu-frame-{stamp}.jpg"));
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let path_text = path.to_string_lossy().into_owned();
    player.frame_snapshot_to_file(&path_text)?;
    for _ in 0..60 {
        if std::fs::metadata(&path).is_ok_and(|metadata| metadata.len() > 0) {
            let bytes = std::fs::read(&path).map_err(|error| error.to_string());
            let _ = std::fs::remove_file(&path);
            return bytes.map(tauri::ipc::Response::new);
        }
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
    let _ = std::fs::remove_file(&path);
    Err("menu frame snapshot timed out".into())
}

/// Register the scrub-preview grid of the loaded file `url`. `key` is the infoHash (or
/// media-episode) cache key; the duration is read from mpv. `width` is the tile width in device
/// pixels. The headless libmpv decoder renders hovered tiles at once and the rest of the grid in
/// the background. Cached under `<app-cache>/thumbs`. False while `url` is not loaded yet.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_sprite_start(
    app: AppHandle,
    key: String,
    url: String,
    width: Option<i32>,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<bool, String> {
    // Seek-bar tiles are decoded by a second core and cached as JPEG files; protected media never
    // goes there (that core cannot open `izcr://` either). Protected streams use the source's own
    // preview images.
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    if widevine::is_protected_url(&url) {
        return Ok(false);
    }
    let cache_root = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("thumbs");
    let readable_app = app.clone();
    let readable: std::sync::Arc<player::ReadableAt> =
        std::sync::Arc::new(move |url: &str, fraction: f64| {
            direct_torrent::preview_readable(&readable_app, url, fraction)
        });
    Ok(player.start_sprite(
        key,
        url,
        width.unwrap_or(240),
        cache_root,
        app,
        readable,
    ))
}

/// Clear the on-disk scrub-thumbnail cache (`<app-cache>/thumbs`) — the sprite JPEGs generated
/// while skimming the seek bar. They regenerate on demand, so this only frees space. Returns
/// the number of bytes freed. Kept as its own command because the Player screen's button predates
/// the Storage screen and means exactly this one bucket.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn clear_video_cache(app: AppHandle) -> Result<u64, String> {
    // `async` matters: tauri-macros only picks `ExecutionContext::Async` when the fn is async, so
    // the sync version ran the recursive stat walk + `remove_dir_all` inline on the event-loop
    // thread and froze the UI for the duration. Do the blocking FS work on the blocking pool.
    tauri::async_runtime::spawn_blocking(move || cache_gc::clear(&app, "thumbs"))
        .await
        .map_err(|e| e.to_string())?
}

/// Per-bucket size of everything izumi caches on disk, for the Storage screen.
#[tauri::command]
async fn cache_usage(app: AppHandle) -> Result<Vec<cache_gc::CacheBucket>, String> {
    tauri::async_runtime::spawn_blocking(move || cache_gc::usage(&app))
        .await
        .map_err(|e| e.to_string())?
}

/// Empty one cache bucket by id, or every bucket for `"all"`. Returns bytes freed.
#[tauri::command]
async fn clear_cache(app: AppHandle, bucket: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || cache_gc::clear(&app, &bucket))
        .await
        .map_err(|e| e.to_string())?
}

/// Set the WebKit page zoom (Linux). Used in Game mode instead of CSS `zoom` on the scroll
/// root — CSS zoom forces WebKit to re-rasterize the whole page on every scroll (the slow
/// vertical scrolling on the Deck), whereas native page zoom scrolls on the compositor,
/// exactly like a zoomed page in a desktop browser. No-op on non-Linux (no gamescope there).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn set_webview_zoom(app: AppHandle, level: f64) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.with_webview(move |pw| {
            use webkit2gtk::WebViewExt;
            pw.inner().set_zoom_level(level);
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (&app, level);
    Ok(())
}

/// Reassert Gamescope's native touchscreen routing after a client-side screen transition. Steam
/// can rewrite the XWayland root property after the controller-triggered navigation event; doing
/// this from Svelte's `afterNavigate` hook runs after that transition rather than racing it.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn restore_native_touch(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        return player::linux_x11::enable_native_touch(&window);
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = window;
        Ok(())
    }
}

/// Hold the Game-mode touch keepalive while a finger is physically on the screen (the webview
/// reports the down/up edges). A STEAM_TOUCH_CLICK_MODE write landing mid-gesture makes gamescope
/// reroute the gesture's remaining motion, so the drag freezes or warps; keeping OUR writes out of
/// the gesture window removes izumi's half of those transitions. The Rust side expires the hold on
/// a deadline, so a lost pointerup can never silence the keepalive permanently.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn native_touch_hold(held: bool) {
    #[cfg(target_os = "linux")]
    player::linux_x11::set_touch_hold(held);
    #[cfg(not(target_os = "linux"))]
    let _ = held;
}

/// Escalated Game-mode touch recovery: fake a ButtonRelease at the X server for any stuck
/// core-pointer button. This is the only recovery that reaches WebKit's INTERNAL pointer state —
/// a compositor-swallowed touch-release leaves it holding a phantom press forever, every later
/// tap reads as a drag continuation, and no amount of DOM-side cleanup can clear it.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn gm_touch_unstick() {
    #[cfg(target_os = "linux")]
    player::linux_x11::unstick_pointer();
}

/// One-time move of a WebKitGTK install's data into the CEF build (Linux). This WebKitGTK release
/// keeps the profile export (`src/lib/engine-migration.ts`) current in this file in app data; the
/// first CEF launch restores it into its empty profile and then deletes it.
#[cfg(target_os = "linux")]
const ENGINE_MIGRATION_FILE: &str = "engine-migration.json";

/// Replaces the migration file atomically (temp file, fsync, rename), so a crash or power loss
/// mid-write leaves the previous export intact. Async so the write stays off the main thread.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn engine_migration_write(app: AppHandle, json: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        use std::io::Write;
        // Startup, timer and close writes can overlap, and they share one temp file.
        static WRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one_at_a_time = WRITE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join(ENGINE_MIGRATION_FILE);
        let temp = dir.join(format!("{ENGINE_MIGRATION_FILE}.tmp"));
        let mut file = std::fs::File::create(&temp).map_err(|e| e.to_string())?;
        file.write_all(json.as_bytes()).and_then(|()| file.sync_all()).map_err(|e| e.to_string())?;
        std::fs::rename(&temp, &path).map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, json);
        Ok(())
    }
}

/// Game-mode input diagnostics from the webview, persisted through the same file+stderr channel
/// as native logs — the Flatpak sandbox swallows webview console output and the Game-mode session
/// has no devtools, so this is the only way frontend incident reports survive to be read.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn gm_log(message: String) {
    #[cfg(target_os = "linux")]
    player::linux_embed::elog(&format!("gm: {message}"));
    #[cfg(not(target_os = "linux"))]
    eprintln!("[izumi] gm: {message}");
}

/// Show the Steam Deck floating on-screen keyboard over a focused field (window-pixel rect).
/// Returns true if the Steam OSK was shown; false → the frontend uses its built-in HTML keyboard.
/// `mode`: 0 single-line, 1 multi-line, 2 email, 3 numeric.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn steam_show_osk(_app: AppHandle, x: i32, y: i32, w: i32, h: i32, mode: i32) -> bool {
    #[cfg(target_os = "linux")]
    {
        if steam_osk::show(x, y, w, h, mode) {
            return true;
        }
        // `steam://open/keyboard` being accepted by the URI portal does not mean Steam displayed
        // anything (Gaming Mode currently consumes it without opening a keyboard). Returning true
        // here suppressed the HTML fallback and made every field appear dead. Report the real
        // Steamworks result only; the frontend can then open its working local/remote keyboard.
        player::linux_embed::elog("steam_osk: unavailable — using HTML fallback");
        false
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (_app, x, y, w, h, mode);
        false
    }
}

#[cfg(not(target_os = "android"))]
fn discussion_log(message: &str) {
    #[cfg(target_os = "linux")]
    player::linux_embed::elog(message);
    #[cfg(not(target_os = "linux"))]
    eprintln!("[izumi] {message}");
}

#[cfg(not(target_os = "android"))]
fn finish_discussion_popup(window: &tauri::WebviewWindow, app: &AppHandle) -> Result<(), String> {
    if !window.label().starts_with("discussion-popup-") {
        return Err("not a discussion popup".into());
    }
    window.close().map_err(|error| error.to_string())?;
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
        #[cfg(target_os = "linux")]
        if let Err(error) = player::linux_x11::enable_native_touch(&main) {
            player::linux_embed::elog(&format!(
                "discussion-popup: completion touch restore failed: {error}"
            ));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn discussion_popup_complete(window: tauri::WebviewWindow, app: AppHandle) -> Result<(), String> {
    finish_discussion_popup(&window, &app)
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn resolve_deck_login_popup(app: AppHandle, label: String, proceed: bool) -> Result<(), String> {
    if !label.starts_with("discussion-popup-") {
        return Err("invalid login popup label".into());
    }
    let window = app
        .get_webview_window(&label)
        .ok_or_else(|| "login popup is no longer available".to_string())?;
    if proceed {
        window.show().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())
    } else {
        window.close().map_err(|error| error.to_string())
    }
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn set_tac_verification_config(
    config: serde_json::Value,
    pending: tauri::State<'_, TacVerificationConfig>,
) -> Result<(), String> {
    let present = |key: &str| match config.get(key) {
        Some(serde_json::Value::Number(value)) => value.as_u64().is_some_and(|id| id > 0),
        Some(serde_json::Value::String(value)) => !value.trim().is_empty() && value != "0",
        _ => false,
    };
    if !present("MAL_ID") && !present("AniList_ID") {
        return Err("TAC configuration has no MAL_ID or AniList_ID".into());
    }
    *pending
        .0
        .lock()
        .map_err(|_| "TAC configuration lock poisoned")? = Some(config);
    Ok(())
}

/// Toggle the WebView's hardware-acceleration policy (Linux). Game mode uses OnDemand:
/// Always made the browse page flash on scroll, Never aliases curves. Ghost trails are
/// handled by `disable_webkit_damage`, not by forcing `Never`. Desktop may still request
/// OnDemand vs Never. No-op off-Linux.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn set_webview_accel(app: AppHandle, enabled: bool) {
    #[cfg(target_os = "linux")]
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.with_webview(move |pw| {
            use webkit2gtk::{HardwareAccelerationPolicy, SettingsExt, WebViewExt};
            if let Some(settings) = pw.inner().settings() {
                let gamescope = std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some();
                settings.set_hardware_acceleration_policy(if gamescope || enabled {
                    HardwareAccelerationPolicy::OnDemand
                } else {
                    HardwareAccelerationPolicy::Never
                });
            }
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (&app, enabled);
}

/// The scrub-preview tile for hover `time` (seconds) on stream `key`. Returns
/// `{status: ready|pending|failed|none, dataUrl?, index}` — `ready` carries that ONE
/// small tile JPEG (few KB), `pending` means its frame isn't generated yet (seekbar
/// shows a loading shimmer, never blank).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_thumb_tile(
    key: String,
    time: f64,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<player::ThumbTile, String> {
    player.thumb_tile(&key, time)
}

/// Geometry + coverage for stream `key`'s thumbnails: `{status, interval, frames}` so
/// the seekbar can map a hover time to a tile index and stop polling once `done`.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_thumb_info(
    key: String,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<player::ThumbInfo, String> {
    player.thumb_info(&key)
}

/// One process-wide pooled HTTP client. `tauri-plugin-http` builds a FRESH
/// `reqwest::Client` on every request (commands.rs `ClientBuilder::new()` per call),
/// so it never reuses a connection — every addon/AniZip/manifest fetch pays the full
/// ~300ms TCP+TLS handshake. Sharing one client keeps the connection pool warm so
/// repeat fetches to the same host skip the handshake (~25ms instead of ~300ms).
// Swappable so Settings → Network can turn DNS-over-HTTPS on/off at runtime: `set_doh`
// rebuilds the client (with or without the DoH resolver) and swaps it in. Callers take
// a cheap clone (reqwest::Client is Arc-backed) rather than a borrow.
static HTTP: std::sync::OnceLock<std::sync::RwLock<reqwest::Client>> = std::sync::OnceLock::new();
static HTTP_DL: std::sync::OnceLock<std::sync::RwLock<reqwest::Client>> =
    std::sync::OnceLock::new();
// Source extensions get their OWN client + cookie jar. Separate from `HTTP` on purpose: many
// sites hand out a session cookie on the first GET and reject the follow-up POST without it
// (CSRF/session flows), so extension traffic needs a jar — but that jar must never mingle with
// the app's own AniList/AniZip/addon requests. The jar is a standalone Arc so `set_doh`'s client
// rebuild swaps the transport WITHOUT dropping live sessions.
static HTTP_EXT: std::sync::OnceLock<std::sync::RwLock<reqwest::Client>> =
    std::sync::OnceLock::new();
// Cast media needs the extension cookie jar too, but unlike an API request it may stay open for
// hours. Keep a separate client with an idle/read timeout rather than HTTP_EXT's 30s total timeout.
static HTTP_EXT_STREAM: std::sync::OnceLock<std::sync::RwLock<reqwest::Client>> =
    std::sync::OnceLock::new();
static HTTP_EXT_JAR: std::sync::OnceLock<std::sync::Arc<reqwest::cookie::Jar>> =
    std::sync::OnceLock::new();
// Applied DoH endpoint; `None` = no DoH, which is ALSO what the lazily-built clients default to.
// So a boot set_doh(off) — the frontend fires this reactive effect on every launch, DoH off by
// default — matches this initial state and rebuilds nothing, preserving the connections the
// addon/AniZip warm just opened.
static HTTP_DOH_STATE: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

const HTTP_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

fn ext_cookie_jar() -> std::sync::Arc<reqwest::cookie::Jar> {
    HTTP_EXT_JAR
        .get_or_init(|| std::sync::Arc::new(reqwest::cookie::Jar::default()))
        .clone()
}

fn build_http_client(doh: Option<String>, download: bool) -> reqwest::Client {
    let mut b = reqwest::Client::builder()
        .user_agent(HTTP_USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(if download {
            15
        } else {
            10
        }))
        .pool_max_idle_per_host(8)
        .tcp_keepalive(std::time::Duration::from_secs(90));
    // API/metadata requests get a short TOTAL timeout. Downloads MUST NOT — a multi-GB 4K file takes
    // minutes to hours, and a total timeout aborts the transfer mid-stream ("error decoding response
    // body"), which broke every non-trivial download. Downloads instead use a per-read IDLE timeout:
    // a stalled connection still fails promptly (→ resume), but a long healthy transfer isn't killed.
    b = if download {
        b.read_timeout(std::time::Duration::from_secs(60))
    } else {
        b.timeout(std::time::Duration::from_secs(30))
    };
    if let Some(url) = doh {
        b = b.dns_resolver(std::sync::Arc::new(doh::DohResolver::new(url)));
    }
    b.build().unwrap_or_else(|_| reqwest::Client::new())
}

/// The extension client: same tuning as the shared pool, plus the persistent extension cookie jar.
fn build_ext_client(doh: Option<String>, streaming: bool) -> reqwest::Client {
    let mut b = reqwest::Client::builder()
        .user_agent(HTTP_USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(10))
        .pool_max_idle_per_host(8)
        .tcp_keepalive(std::time::Duration::from_secs(90))
        .cookie_provider(ext_cookie_jar());
    b = if streaming {
        b.read_timeout(std::time::Duration::from_secs(60))
    } else {
        b.timeout(std::time::Duration::from_secs(30))
    };
    if let Some(url) = doh {
        b = b.dns_resolver(std::sync::Arc::new(doh::DohResolver::new(url)));
    }
    b.build().unwrap_or_else(|_| reqwest::Client::new())
}

fn http_lock() -> &'static std::sync::RwLock<reqwest::Client> {
    HTTP.get_or_init(|| std::sync::RwLock::new(build_http_client(None, false)))
}
fn http_dl_lock() -> &'static std::sync::RwLock<reqwest::Client> {
    HTTP_DL.get_or_init(|| std::sync::RwLock::new(build_http_client(None, true)))
}
fn http_ext_lock() -> &'static std::sync::RwLock<reqwest::Client> {
    HTTP_EXT.get_or_init(|| std::sync::RwLock::new(build_ext_client(None, false)))
}
fn http_ext_stream_lock() -> &'static std::sync::RwLock<reqwest::Client> {
    HTTP_EXT_STREAM.get_or_init(|| std::sync::RwLock::new(build_ext_client(None, true)))
}

pub(crate) fn http_client() -> reqwest::Client {
    http_lock().read().unwrap().clone()
}
/// Cookie-jar-backed client for source-extension HTTP only.
pub(crate) fn ext_http_client() -> reqwest::Client {
    http_ext_lock().read().unwrap().clone()
}
/// Cookie-jar-backed source client for long-lived Cast media responses. It has no total timeout;
/// only a per-read idle timeout, so healthy episode/movie streams are never cut off at 30 seconds.
pub(crate) fn ext_stream_http_client() -> reqwest::Client {
    http_ext_stream_lock().read().unwrap().clone()
}
/// A client tuned for large file downloads: no total timeout (only a per-read idle timeout).
pub(crate) fn download_http_client() -> reqwest::Client {
    http_dl_lock().read().unwrap().clone()
}

/// Rebuild the shared HTTP client with DNS-over-HTTPS on or off. Called by the
/// frontend on startup and whenever the Network setting changes. `url` is the DoH
/// JSON endpoint (e.g. https://cloudflare-dns.com/dns-query). Covers every request
/// that goes through the pooled client (addons, AniZip, id-map, Kitsu, downloads,
/// prefetch); AniList/MAL browse fetches and mpv playback keep their own resolvers.
fn requested_doh(enabled: bool, url: &str) -> Option<String> {
    let doh = if enabled && url.trim().starts_with("http") {
        Some(url.trim().to_string())
    } else {
        None
    };
    doh
}

fn apply_http_doh(doh: Option<String>) {
    // No-op when the endpoint is unchanged from what's applied (initial = None = the lazy default).
    {
        let mut state = HTTP_DOH_STATE.lock().unwrap();
        if *state == doh {
            return;
        }
        *state = doh.clone();
    }
    *http_lock().write().unwrap() = build_http_client(doh.clone(), false);
    *http_dl_lock().write().unwrap() = build_http_client(doh.clone(), true);
    *http_ext_lock().write().unwrap() = build_ext_client(doh.clone(), false);
    *http_ext_stream_lock().write().unwrap() = build_ext_client(doh, true);
}

#[cfg(target_os = "android")]
#[tauri::command]
fn set_doh(enabled: bool, url: String) {
    apply_http_doh(requested_doh(enabled, &url));
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn set_doh(
    enabled: bool,
    url: String,
    bridge: tauri::State<'_, doh_socks::DohSocksProxy>,
    runtime: tauri::State<'_, jvm_extensions::Runtime>,
) -> Result<(), String> {
    let doh = requested_doh(enabled, &url);
    apply_http_doh(doh.clone());
    let proxy = match doh {
        Some(endpoint) => Some(bridge.enable(&endpoint).await?),
        None => {
            bridge.disable().await;
            None
        }
    };
    runtime.set_socks_proxy(proxy).await;
    Ok(())
}

const OPENSUBTITLES_CHUNK: u64 = 64 * 1024;

fn opensubtitles_hash(size: u64, head: &[u8], tail: &[u8]) -> Result<String, String> {
    if size < OPENSUBTITLES_CHUNK * 2
        || head.len() != OPENSUBTITLES_CHUNK as usize
        || tail.len() != OPENSUBTITLES_CHUNK as usize
    {
        return Err("video-too-small-or-incomplete".into());
    }
    let sum = head
        .chunks_exact(8)
        .chain(tail.chunks_exact(8))
        .fold(size, |sum, bytes| {
            let word: [u8; 8] = bytes.try_into().expect("eight-byte chunk");
            sum.wrapping_add(u64::from_le_bytes(word))
        });
    Ok(format!("{sum:016x}"))
}

async fn opensubtitles_range(
    client: reqwest::Client,
    url: String,
    start: u64,
    end: u64,
    headers: Option<std::collections::HashMap<String, String>>,
) -> Result<Vec<u8>, String> {
    let mut request = client
        .get(url)
        .header(reqwest::header::RANGE, format!("bytes={start}-{end}"));
    for (name, value) in headers.unwrap_or_default() {
        let name = reqwest::header::HeaderName::from_bytes(name.as_bytes())
            .map_err(|_| "invalid-header-name".to_string())?;
        let value = reqwest::header::HeaderValue::from_str(&value)
            .map_err(|_| "invalid-header-value".to_string())?;
        request = request.header(name, value);
    }
    let response = request
        .send()
        .await
        .map_err(|_| "range-request-failed".to_string())?;
    if response.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        return Err(format!(
            "range-not-supported-{}",
            response.status().as_u16()
        ));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|_| "range-read-failed".to_string())?;
    if bytes.len() != OPENSUBTITLES_CHUNK as usize {
        return Err("range-length-mismatch".into());
    }
    Ok(bytes.to_vec())
}

/// Hash a remote video without downloading it: OpenSubtitles sums the file size and the first and
/// last 64 KiB interpreted as little-endian u64 words. A server must honor HTTP Range; otherwise
/// the request is rejected instead of accidentally buffering the full video.
#[tauri::command]
async fn opensubtitles_moviehash(
    url: String,
    size: u64,
    headers: Option<std::collections::HashMap<String, String>>,
) -> Result<String, String> {
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("unsupported-video-url".into());
    }
    if size < OPENSUBTITLES_CHUNK * 2 {
        return Err("video-too-small".into());
    }
    let client = http_client();
    let tail_start = size - OPENSUBTITLES_CHUNK;
    let (head, tail) = tokio::try_join!(
        opensubtitles_range(
            client.clone(),
            url.clone(),
            0,
            OPENSUBTITLES_CHUNK - 1,
            headers.clone()
        ),
        opensubtitles_range(client, url, tail_start, size - 1, headers),
    )?;
    opensubtitles_hash(size, &head, &tail)
}

/// Set the player's demuxer cache ceiling (bytes) from the user's setting; applied on the next
/// file load. Clamped to a sane floor so a mis-set value can't starve the demuxer.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn set_player_cache(bytes: u64) {
    player::PLAYER_CACHE_BYTES.store(
        bytes.max(8 * 1024 * 1024),
        std::sync::atomic::Ordering::Relaxed,
    );
}

/// Apply the frontend's resolved mpv render options (from the Video-quality preset / Custom raw
/// options). Stores them for the next mpv init and live-applies to a running core. Returns the keys
/// whose LIVE set_property failed (typo / init-only) so the frontend can flag them in Custom mode.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_set_render_opts(
    opts: Vec<(String, String)>,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Vec<String> {
    player.set_render_opts(opts)
}

/// Apply the frontend's playback-enhancement options (audio normalisation `af`, driver upscaling
/// `vf`, and the `sub-filter-*` subtitle options). Like the render options these are STORED, not
/// just forwarded: the desktop mpv core is created on the first play and destroyed on stop, so
/// options that only ever reached a live core were dead on a fresh launch.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_set_enhancement_opts(
    opts: Vec<(String, String)>,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Vec<String> {
    player.set_enhancement_opts(opts)
}

/// Apply and retain the home-theatre audio plus HDR/Dolby-Vision output policy. `reload` (off
/// when omitted) also reopens the audio output, for a re-detected route only.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_set_dolby_opts(
    opts: Vec<(String, String)>,
    reload: Option<bool>,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Vec<String> {
    player.set_dolby_opts(opts, reload.unwrap_or(false))
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_dolby_capabilities(player: tauri::State<'_, player::PlayerHandle>) -> serde_json::Value {
    player.dolby_capabilities()
}

/// Download (if needed) and return the local path of the upscale shader `variant`, for the Anime
/// preset. The release endpoint is hardcoded. On any failure the frontend falls back to High Quality.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn ensure_upscale_shader(app: tauri::AppHandle, variant: String) -> Result<String, String> {
    player::shaders::ensure(&app, &variant).await
}

/// Inhibit the OS idle / screen-blank while a video is actively playing — so the Steam Deck's
/// screen doesn't dim mid-episode. Called with `on=false` when paused, at EOF, or when the
/// player closes (and gated by the user's "Keep screen awake while playing" setting), so
/// battery-saver still kicks in then and on other screens. Per-OS backends live in
/// [`player::wakelock`] — Wayland idle-inhibit on native Wayland, an X11 activity heartbeat
/// plus portal/logind fallbacks in Steam Deck Game mode, SetThreadExecutionState on Windows,
/// and `caffeinate` on macOS. The embedded libmpv paths cannot reliably inhibit SteamOS's
/// own idle timer for us.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn set_idle_inhibit(app: AppHandle, on: bool) {
    player::wakelock::set(&app, on);
}

/// Write a UTF-8 text file to the location chosen via the save dialog. Used by backup, local-history
/// export, and diagnostics (there's no plugin-fs; this is the minimal write primitive the frontend
/// needs). On Android the dialog returns a `content://` URI — see `text_file`.
#[tauri::command]
fn write_text_file(path: String, contents: String) -> Result<(), String> {
    text_file::write(path, contents)
}

/// Read a bounded UTF-8 text file for subtitle synchronization. This deliberately is not a
/// general binary-file bridge: subtitle files over 4 MiB are rejected.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn read_subtitle_file(path: String) -> Result<String, String> {
    let path = path.strip_prefix("file://").unwrap_or(&path);
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    if bytes.len() > 4 * MIB {
        return Err("subtitle-file-too-large".into());
    }
    String::from_utf8(bytes).map_err(|_| "subtitle-file-not-utf8".into())
}

/// Byte counter streamed to the update toast as `update-download-progress` while an update
/// downloads. `total` is `None` when the server sent no Content-Length — the toast then shows an
/// indeterminate bar instead of inventing a percentage.
#[derive(Clone, serde::Serialize)]
pub struct UpdateProgress {
    downloaded: u64,
    total: Option<u64>,
}

/// Emit a progress tick, rate-limited: once per whole percent when the length is known, else
/// every 250ms. Returns the updated (last_pct, last_emit) throttle state. Without a limit a
/// multi-MB download fires thousands of IPC messages a second.
fn emit_update_progress(
    app: &AppHandle,
    downloaded: u64,
    total: Option<u64>,
    last_pct: &mut i64,
    last_emit: &mut std::time::Instant,
) {
    let pct = total
        .filter(|t| *t > 0)
        .map(|t| (downloaded.min(t) * 100 / t) as i64);
    let due = match pct {
        Some(p) => p != *last_pct,
        None => last_emit.elapsed() >= std::time::Duration::from_millis(250),
    };
    if !due {
        return;
    }
    if let Some(p) = pct {
        *last_pct = p;
    }
    *last_emit = std::time::Instant::now();
    let _ = app.emit(
        "update-download-progress",
        UpdateProgress { downloaded, total },
    );
}

/// Encode the JPEG frames the Android mpv plugin captured (`mpv_gif_start`/`mpv_gif_stop`) into an
/// animated GIF, returning its path in the app cache. The Kotlin side then publishes it to the
/// gallery (`mpv_gif_save`).
///
/// The desktop recorder shells out to the user's ffmpeg for the palette + encode; Android has no
/// ffmpeg to shell out to, so the same two steps happen in-process: NeuQuant picks a 256-colour
/// palette per frame (via the `gif` crate) after the frame is scaled down to a size that produces a
/// shareable file rather than a 40 MB one.
#[cfg(target_os = "android")]
fn encode_android_gif(dir: &std::path::Path, captured_ms: u64) -> Result<String, String> {
    use std::io::BufWriter;

    /// Wide enough to stay legible, small enough that 30s stays in the low megabytes.
    const TARGET_WIDTH: u32 = 480;
    /// NeuQuant sampling factor: 1 is best/slowest, 30 fastest. Phones get a fast-but-decent tier.
    const QUANT_SPEED: i32 = 20;

    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| {
            path.extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("jpg"))
        })
        .collect();
    // Capture names are zero-padded (`f00000.jpg`), so a lexical sort is the capture order.
    files.sort();
    if files.len() < 2 {
        return Err("gif-no-frames".into());
    }

    // Play the GIF back at the rate the frames were actually captured — the screenshot loop targets
    // 20fps but a slow decode or a network stall stretches that out, and a fixed rate would then
    // render the clip in fast-forward.
    let fps = if captured_ms >= 200 {
        (files.len() as f64 / (captured_ms as f64 / 1000.0)).clamp(2.0, 20.0)
    } else {
        12.0
    };
    // GIF delays are centiseconds, and viewers clamp anything under 2cs up to 10cs.
    let delay = ((100.0 / fps).round() as u16).max(2);

    let output = dir.join("izumi.gif");
    let file = std::fs::File::create(&output).map_err(|e| e.to_string())?;
    let mut writer = Some(BufWriter::new(file));
    let mut encoder: Option<gif::Encoder<BufWriter<std::fs::File>>> = None;
    let mut size = (0u16, 0u16);
    let mut written = 0usize;

    for path in &files {
        // A frame torn by the capture stopping mid-write is skipped, not fatal.
        let Ok(image) = image::open(path) else {
            continue;
        };
        let rgb = image.to_rgb8();
        let (width, height) = (rgb.width(), rgb.height());
        if width == 0 || height == 0 {
            continue;
        }
        let (target_w, target_h) = if width > TARGET_WIDTH {
            let scaled_h = (f64::from(height) * f64::from(TARGET_WIDTH) / f64::from(width)).round();
            (TARGET_WIDTH, (scaled_h as u32).max(2))
        } else {
            (width, height)
        };
        let frame_rgb = if (target_w, target_h) == (width, height) {
            rgb
        } else {
            image::imageops::resize(
                &rgb,
                target_w,
                target_h,
                image::imageops::FilterType::Triangle,
            )
        };

        let encoder = match encoder.as_mut() {
            Some(encoder) => encoder,
            None => {
                size = (target_w as u16, target_h as u16);
                let mut new = gif::Encoder::new(
                    writer.take().ok_or("gif-writer-taken")?,
                    size.0,
                    size.1,
                    &[],
                )
                .map_err(|e| e.to_string())?;
                new.set_repeat(gif::Repeat::Infinite)
                    .map_err(|e| e.to_string())?;
                encoder.insert(new)
            }
        };
        // Every frame shares one logical screen size. A rotation mid-capture changes the surface
        // dimensions, and writing that frame anyway would tear the rest of the animation.
        if (target_w as u16, target_h as u16) != size {
            continue;
        }
        let mut frame = gif::Frame::from_rgb_speed(size.0, size.1, &frame_rgb, QUANT_SPEED);
        frame.delay = delay;
        encoder.write_frame(&frame).map_err(|e| e.to_string())?;
        written += 1;
    }
    // Dropping the encoder writes the GIF trailer.
    drop(encoder);
    if written < 2 {
        let _ = std::fs::remove_file(&output);
        return Err("gif-no-frames".into());
    }
    Ok(output.to_string_lossy().into_owned())
}

#[cfg(target_os = "android")]
#[tauri::command]
async fn android_gif_encode(dir: String, captured_ms: u64) -> Result<String, String> {
    // Decode + quantize is CPU-bound and runs for seconds on a phone — keep it off the async runtime's
    // worker threads so IPC, playback commands and the download stream stay responsive.
    tauri::async_runtime::spawn_blocking(move || {
        encode_android_gif(std::path::Path::new(&dir), captured_ms)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Android self-update: download a release APK to the app cache dir and return its path
/// (the frontend then hands it to the package installer via the extplayer plugin). Uses the
/// download client (no total timeout). Overwrites any previous update file.
///
/// Streams to disk chunk-by-chunk rather than buffering the whole APK, so the toast can show
/// real download progress (`update-download-progress`) — and so a ~100MB full-flavor APK isn't
/// held in memory in one allocation.
#[cfg(target_os = "android")]
#[tauri::command]
async fn updater_download_apk(app: AppHandle, url: String) -> Result<String, String> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;

    let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join("izumi-update.apk");
    let resp = download_http_client()
        .get(&url)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!(
            "Update download failed (HTTP {})",
            resp.status().as_u16()
        ));
    }
    let total = resp.content_length();
    let mut file = tokio::fs::File::create(&dest)
        .await
        .map_err(|e| e.to_string())?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_pct: i64 = -1;
    let mut last_emit = std::time::Instant::now();
    emit_update_progress(&app, 0, total, &mut last_pct, &mut last_emit);
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| e.to_string())?;
        file.write_all(&chunk).await.map_err(|e| e.to_string())?;
        downloaded += chunk.len() as u64;
        emit_update_progress(&app, downloaded, total, &mut last_pct, &mut last_emit);
    }
    file.flush().await.map_err(|e| e.to_string())?;
    // Final tick with a known total, so the bar lands on 100% even for a length-less response.
    let _ = app.emit(
        "update-download-progress",
        UpdateProgress {
            downloaded,
            total: Some(downloaded),
        },
    );
    Ok(dest.to_string_lossy().into_owned())
}

#[derive(serde::Serialize)]
pub struct HttpReply {
    status: u16,
    body: String,
    timings: HttpTimings,
}

#[derive(Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpTimings {
    queue_ms: u64,
    response_ms: u64,
    body_ms: u64,
    native_total_ms: u64,
}

const MIB: usize = 1024 * 1024;
const HTTP_GET_BODY_LIMIT: usize = 16 * MIB;
const HTTP_POST_BODY_LIMIT: usize = 4 * MIB;
const EXT_FETCH_BODY_LIMIT: usize = 16 * MIB;
const HTTP_GET_BODY_HARD_MAX: usize = 32 * MIB;
const HTTP_POST_BODY_HARD_MAX: usize = 16 * MIB;
const EXT_FETCH_BODY_HARD_MAX: usize = 32 * MIB;

/// Cancel a materialized native HTTP request by the opaque ID supplied with the original command.
/// False means the request already completed or was never registered.
#[tauri::command]
fn http_cancel(request_id: String) -> bool {
    http_lifecycle::cancel(&request_id)
}

/// Pooled HTTP GET — reuses the shared client so repeated resolve-path fetches skip
/// the per-request TLS handshake that `tauri-plugin-http` pays. Follows redirects.
/// Not scope-restricted (it's our own trusted frontend calling it). NEVER logs the
/// url (addon URLs can embed a debrid secret).
#[tauri::command]
async fn http_get(
    url: String,
    headers: Option<std::collections::HashMap<String, String>>,
    request_id: Option<String>,
    timeout_ms: Option<u64>,
    max_bytes: Option<u64>,
    background: Option<bool>,
    priority: Option<bool>,
) -> Result<HttpReply, String> {
    let limit = http_lifecycle::body_limit(max_bytes, HTTP_GET_BODY_LIMIT, HTTP_GET_BODY_HARD_MAX);
    let outcome = http_lifecycle::run(
        request_id,
        http_lifecycle::timeout_ms(timeout_ms, 30_000),
        // Priority = the click-to-play critical path on its own lane; background = bulk
        // traffic (debrid) on its own lane, so it can never starve the metadata lane the
        // UI's queries ride. See http_lifecycle.rs.
        if priority.unwrap_or(false) {
            http_lifecycle::RequestClass::Playback
        } else if background.unwrap_or(false) {
            http_lifecycle::RequestClass::Background
        } else {
            http_lifecycle::RequestClass::Metadata
        },
        async move {
            let request_started = std::time::Instant::now();
            let mut req = http_client().get(&url);
            if let Some(h) = headers {
                for (k, v) in h {
                    req = req.header(k, v);
                }
            }
            let resp = req.send().await.map_err(|_| "request failed".to_string())?;
            let response_ms = request_started.elapsed().as_millis() as u64;
            let status = resp.status().as_u16();
            let body_started = std::time::Instant::now();
            let body = http_lifecycle::read_limited_text(resp, limit).await?;
            Ok(HttpReply {
                status,
                body,
                timings: HttpTimings {
                    response_ms,
                    body_ms: body_started.elapsed().as_millis() as u64,
                    ..Default::default()
                },
            })
        },
    )
    .await?;
    let mut reply = outcome.value;
    reply.timings.queue_ms = outcome.queue_ms;
    reply.timings.native_total_ms = outcome.queue_ms.saturating_add(outcome.work_ms);
    Ok(reply)
}

#[derive(serde::Serialize)]
pub struct HttpFullReply {
    status: u16,
    headers: std::collections::HashMap<String, String>,
    body: String,
    timings: HttpTimings,
}

/// `ext_fetch`'s reply. Adds the post-redirect `url` (scrapers resolve relative links against it)
/// and the full ordered `set_cookie` list on top of the flat header map.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtFetchReply {
    status: u16,
    url: String,
    headers: std::collections::HashMap<String, String>,
    set_cookie: Vec<String>,
    body: String,
    timings: HttpTimings,
}

/// Pooled HTTP POST that returns status + headers + body as PLAIN data (no streamed
/// resource). Used by the AniList GraphQL client: the webview `fetch` is CORS-bound
/// (breaks when AniList drops `Access-Control-Allow-Origin`), and `@tauri-apps/plugin-http`'s
/// `fetch` returns a lazily-read resource whose rid gets invalidated under urql's concurrent
/// queries ("resource id N is invalid"). This materializes everything up front — the JS side
/// wraps it in a real `Response`. Reuses the shared pool (warm TLS). NEVER logs the url.
#[tauri::command]
async fn http_post(
    url: String,
    body: String,
    headers: Option<std::collections::HashMap<String, String>>,
    request_id: Option<String>,
    timeout_ms: Option<u64>,
    max_bytes: Option<u64>,
    background: Option<bool>,
    priority: Option<bool>,
) -> Result<HttpFullReply, String> {
    let limit =
        http_lifecycle::body_limit(max_bytes, HTTP_POST_BODY_LIMIT, HTTP_POST_BODY_HARD_MAX);
    let outcome = http_lifecycle::run(
        request_id,
        http_lifecycle::timeout_ms(timeout_ms, 30_000),
        // Same lane split as http_get: `priority: true` = click-to-play critical path,
        // `background: true` = bulk debrid traffic.
        if priority.unwrap_or(false) {
            http_lifecycle::RequestClass::Playback
        } else if background.unwrap_or(false) {
            http_lifecycle::RequestClass::Background
        } else {
            http_lifecycle::RequestClass::Metadata
        },
        async move {
            let request_started = std::time::Instant::now();
            let mut req = http_client().post(&url).body(body);
            if let Some(h) = headers {
                for (k, v) in h {
                    req = req.header(k, v);
                }
            }
            let resp = req.send().await.map_err(|_| "request failed".to_string())?;
            let response_ms = request_started.elapsed().as_millis() as u64;
            let status = resp.status().as_u16();
            let mut hdrs = std::collections::HashMap::new();
            for (k, v) in resp.headers() {
                if let Ok(vs) = v.to_str() {
                    hdrs.insert(k.as_str().to_ascii_lowercase(), vs.to_string());
                }
            }
            let body_started = std::time::Instant::now();
            let body = http_lifecycle::read_limited_text(resp, limit).await?;
            Ok(HttpFullReply {
                status,
                headers: hdrs,
                body,
                timings: HttpTimings {
                    response_ms,
                    body_ms: body_started.elapsed().as_millis() as u64,
                    ..Default::default()
                },
            })
        },
    )
    .await?;
    let mut reply = outcome.value;
    reply.timings.queue_ms = outcome.queue_ms;
    reply.timings.native_total_ms = outcome.queue_ms.saturating_add(outcome.work_ms);
    Ok(reply)
}

/// Method-agnostic pooled fetch for source-extension HTTP. The webview `fetch`
/// (and `@tauri-apps/plugin-http`, which normalizes through a `Request`) silently
/// DROPS forbidden header names — `Referer`, `Origin`, `Cookie`, … — before the
/// request leaves the webview. Many streaming embeds gate the actual stream URL on
/// `Referer`, so those extensions resolved nothing. reqwest imposes no such filter,
/// so routing extension requests here delivers every header the extension set.
/// Follows redirects. NEVER logs the url or headers (may embed provider secrets).
/// Runs on the extension client so session cookies persist across an extension's requests.
#[tauri::command]
async fn ext_fetch(
    url: String,
    method: Option<String>,
    headers: Option<std::collections::HashMap<String, String>>,
    body: Option<String>,
    request_id: Option<String>,
    timeout_ms: Option<u64>,
    max_bytes: Option<u64>,
) -> Result<ExtFetchReply, String> {
    let limit =
        http_lifecycle::body_limit(max_bytes, EXT_FETCH_BODY_LIMIT, EXT_FETCH_BODY_HARD_MAX);
    let outcome = http_lifecycle::run(
        request_id,
        http_lifecycle::timeout_ms(timeout_ms, 30_000),
        http_lifecycle::RequestClass::Extension,
        async move {
            let request_started = std::time::Instant::now();
            let verb = method.unwrap_or_else(|| "GET".into()).to_ascii_uppercase();
            let verb = reqwest::Method::from_bytes(verb.as_bytes())
                .map_err(|_| "bad method".to_string())?;
            let mut req = ext_http_client().request(verb, &url);
            if let Some(h) = headers {
                for (k, v) in h {
                    req = req.header(k, v);
                }
            }
            if let Some(b) = body {
                req = req.body(b);
            }
            let resp = req.send().await.map_err(|_| "request failed".to_string())?;
            let response_ms = request_started.elapsed().as_millis() as u64;
            let status = resp.status().as_u16();
            let final_url = resp.url().to_string();
            let mut hdrs = std::collections::HashMap::new();
            // A response carries one `Set-Cookie` line PER cookie, and a HashMap keeps only the last —
            // which silently dropped every cookie but one for session/CSRF flows. Collect them in order
            // alongside the flat map (which stays for the single-valued headers extensions read).
            let mut set_cookie = Vec::new();
            for (k, v) in resp.headers() {
                if let Ok(vs) = v.to_str() {
                    if k.as_str().eq_ignore_ascii_case("set-cookie") {
                        set_cookie.push(vs.to_string());
                    }
                    hdrs.insert(k.as_str().to_ascii_lowercase(), vs.to_string());
                }
            }
            let body_started = std::time::Instant::now();
            let body = http_lifecycle::read_limited_text(resp, limit).await?;
            Ok(ExtFetchReply {
                status,
                url: final_url,
                headers: hdrs,
                set_cookie,
                body,
                timings: HttpTimings {
                    response_ms,
                    body_ms: body_started.elapsed().as_millis() as u64,
                    ..Default::default()
                },
            })
        },
    )
    .await?;
    let mut reply = outcome.value;
    reply.timings.queue_ms = outcome.queue_ms;
    reply.timings.native_total_ms = outcome.queue_ms.saturating_add(outcome.work_ms);
    Ok(reply)
}

/// izumi's embedded OpenSubtitles consumer Api-Key — makes *search* keyless for users (download
/// still needs the user's own JWT + quota). A consumer key is client-embedded by design (it ships in
/// the binary), so it's effectively public; the `OPENSUBTITLES_API_KEY` build env overrides the
/// baked default so it can be rotated without a code change.
const OPENSUBTITLES_API_KEY: &str = match option_env!("OPENSUBTITLES_API_KEY") {
    Some(k) => k,
    None => "kpwJltOBFOqFaoRvWSIPph7katlIMxas",
};

/// Mandatory OpenSubtitles `User-Agent` — a missing/default/duplicate UA is an instant 403. Built
/// from the crate version at compile time (e.g. "izumi v0.1.4").
const OPENSUBTITLES_USER_AGENT: &str = concat!("izumi v", env!("CARGO_PKG_VERSION"));

/// Result of an OpenSubtitles `POST /api/v1/login`. Serialized with the Rust field names
/// (snake_case) because the frontend destructures `{ token, base_url, allowed_downloads,
/// remaining, level, expires_at }`. `expires_at` is a client-computed epoch-ms deadline
/// (there is no refresh token; the JWT lives ~12h) after which the frontend must re-login.
/// `base_url` is the resolved (possibly VIP) API base all later calls must target.
#[derive(serde::Serialize)]
pub struct OpenSubtitlesSession {
    token: String,
    base_url: String,
    allowed_downloads: i64,
    remaining: i64,
    level: String,
    expires_at: i64,
}

/// Parse an OpenSubtitles `/login` response body into a session, computing `expires_at` from
/// `now_ms`. Factored out (no network) so it is unit-testable. A returned `base_url` arrives bare
/// (e.g. "vip-api.opensubtitles.com"); it is normalized to an absolute `https://…/api/v1` base the
/// frontend can prefix directly. The login response carries `allowed_downloads` but not
/// `remaining` (that comes from `/download`), so `remaining` defaults to the allowance.
fn parse_opensubtitles_login(body: &str, now_ms: i64) -> Result<OpenSubtitlesSession, String> {
    let v: serde_json::Value =
        serde_json::from_str(body).map_err(|_| "bad login json".to_string())?;
    let token = v
        .get("token")
        .and_then(|t| t.as_str())
        .ok_or("login: no token")?
        .to_string();
    let user = v.get("user");
    let allowed_downloads = user
        .and_then(|u| u.get("allowed_downloads"))
        .and_then(|n| n.as_i64())
        .unwrap_or(0);
    let remaining = user
        .and_then(|u| u.get("remaining_downloads"))
        .and_then(|n| n.as_i64())
        .unwrap_or(allowed_downloads);
    let level = user
        .and_then(|u| u.get("level"))
        .and_then(|s| s.as_str())
        .unwrap_or("")
        .to_string();
    let base_url = match v.get("base_url").and_then(|s| s.as_str()) {
        Some(host) if !host.is_empty() => {
            if host.starts_with("http") {
                format!("{}/api/v1", host.trim_end_matches('/'))
            } else {
                format!("https://{}/api/v1", host.trim_end_matches('/'))
            }
        }
        _ => String::new(),
    };
    // ~12h token, no refresh; expire ~1h early so a download never races the deadline.
    let expires_at = now_ms + 11 * 60 * 60 * 1000;
    Ok(OpenSubtitlesSession {
        token,
        base_url,
        allowed_downloads,
        remaining,
        level,
        expires_at,
    })
}

/// Sign in to OpenSubtitles and return the JWT + quota + resolved base URL. This is the ONLY place
/// the user's OpenSubtitles credentials go over the wire; the frontend stores just the returned
/// token (and, only with "Stay signed in", the credentials). `POST /api/v1/login` on the pooled
/// client with the embedded Api-Key + mandatory User-Agent. KONG rate-limits `/login`; on a non-2xx
/// (incl. 401) we surface the body and stop — the frontend must not spam re-login.
#[tauri::command]
async fn opensubtitles_login(
    username: String,
    password: String,
) -> Result<OpenSubtitlesSession, String> {
    let body = serde_json::json!({ "username": username, "password": password }).to_string();
    let resp = http_client()
        .post("https://api.opensubtitles.com/api/v1/login")
        .header("Api-Key", OPENSUBTITLES_API_KEY)
        .header("User-Agent", OPENSUBTITLES_USER_AGENT)
        .header("Accept", "application/json")
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "login request failed".to_string())?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|_| "login read failed".to_string())?;
    if !status.is_success() {
        return Err(format!("opensubtitles login {}: {text}", status.as_u16()));
    }
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    parse_opensubtitles_login(&text, now_ms)
}

/// Pick the subtitle entry from a SubDL/Jimaku ZIP archive and return its raw (still-encoded) bytes.
/// SubDL always returns a ZIP (a non-`unpack` response is never a bare `.srt`), and a season pack
/// holds one file per episode, so the entry naming `episode` wins. Among the candidates the first
/// `.srt` beats the first `.ass`/`.ssa`.
fn unzip_subtitle(zip_bytes: &[u8], episode: Option<u32>) -> Result<Vec<u8>, String> {
    let mut zip =
        zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)).map_err(|e| e.to_string())?;
    // (entry index, is .srt, episode its filename names)
    let mut subs = Vec::new();
    for i in 0..zip.len() {
        let name = zip
            .by_index(i)
            .map_err(|e| e.to_string())?
            .name()
            .to_ascii_lowercase();
        let srt = name.ends_with(".srt");
        if srt || name.ends_with(".ass") || name.ends_with(".ssa") {
            subs.push((i, srt, direct_torrent_select::file_episode(&name)));
        }
    }
    let named = |wanted: u32| subs.iter().filter(move |sub| sub.2 == Some(wanted));
    let pool: Vec<_> = match episode {
        Some(wanted) if named(wanted).next().is_some() => named(wanted).collect(),
        // A season pack without this episode: any file in it belongs to another one.
        Some(wanted) if subs.iter().filter(|sub| sub.2.is_some()).count() > 1 => {
            return Err(format!("no subtitle for episode {wanted} in archive"))
        }
        _ => subs.iter().collect(),
    };
    let idx = pool
        .iter()
        .find(|sub| sub.1)
        .or(pool.first())
        .map(|sub| sub.0)
        .ok_or("no subtitle entry in archive")?;
    let mut entry = zip.by_index(idx).map_err(|e| e.to_string())?;
    let mut buf = Vec::with_capacity(entry.size() as usize);
    std::io::Read::read_to_end(&mut entry, &mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

/// Decode subtitle `bytes` to a UTF-8 `String`. A UTF-8/UTF-16 BOM authoritatively identifies the
/// encoding (trusted over the heuristic); otherwise chardetng guesses the legacy encoding and
/// encoding_rs decodes it. `Encoding::decode` strips a leading BOM itself; the trailing
/// `strip_prefix` removes any residual U+FEFF so it can never leak into the first cue.
fn normalize_subtitle_charset(bytes: &[u8]) -> String {
    let text = if let Some((enc, _)) = encoding_rs::Encoding::for_bom(bytes) {
        enc.decode(bytes).0.into_owned()
    } else {
        let mut det = chardetng::EncodingDetector::new();
        det.feed(bytes, true);
        det.guess(None, true).decode(bytes).0.into_owned()
    };
    match text.strip_prefix('\u{feff}') {
        Some(stripped) => stripped.to_string(),
        None => text,
    }
}

/// Write `bytes` to `out` atomically (temp file + rename) so a reader never sees a partial file.
/// Mirrors the scrub-tile writer in `player/mod.rs`, but for the normalized subtitle cache.
fn write_text_atomic(out: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = out.with_extension("part");
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, out).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })
}

/// Download a picked subtitle, normalize it to UTF-8, and cache it under `<app-cache>/subs`.
///
/// OpenSubtitles: `POST /api/v1/download {file_id}` (Api-Key + Bearer + User-Agent) yields a
/// temporary `link`; GET that link (no extra headers) for the raw subtitle bytes. SubDL: GET the
/// ZIP `url` (attaching `x-api-key` for paid CDN keys; ignored on the free tier) and take the first
/// `.srt`/`.ass` entry. Bytes are charset-detected, decoded to UTF-8, and written atomically to a
/// blake3-content-named `.srt`. Transport is modelled on `ext_fetch` (pooled client + arbitrary auth
/// headers) but reads `bytes()` — SubDL bodies are binary zips, never text. Returns the cache path.
async fn fetch_normalize_subtitle(
    app: &AppHandle,
    provider: &str,
    url: Option<&str>,
    file_id: Option<i64>,
    episode: Option<u32>,
    api_key: Option<&str>,
    token: Option<&str>,
) -> Result<String, String> {
    let client = http_client();
    let raw: Vec<u8> = match provider {
        "opensubtitles" => {
            let file_id = file_id.ok_or("missing file_id")?;
            let key = api_key.unwrap_or("");
            let bearer = token.unwrap_or("");
            let body = serde_json::json!({ "file_id": file_id }).to_string();
            let dl = client
                .post("https://api.opensubtitles.com/api/v1/download")
                .header("Api-Key", key)
                .header("Authorization", format!("Bearer {bearer}"))
                .header("User-Agent", OPENSUBTITLES_USER_AGENT)
                .header("Accept", "application/json")
                .header("Content-Type", "application/json")
                .body(body)
                .send()
                .await
                .map_err(|_| "download request failed".to_string())?;
            let status = dl.status();
            let text = dl
                .text()
                .await
                .map_err(|_| "download read failed".to_string())?;
            if !status.is_success() {
                // Body surfaced verbatim so the TS classifier can tell quota (401 + quota body) from a bad token.
                return Err(format!(
                    "opensubtitles /download {}: {text}",
                    status.as_u16()
                ));
            }
            let meta: serde_json::Value =
                serde_json::from_str(&text).map_err(|_| "bad download json".to_string())?;
            let link = meta
                .get("link")
                .and_then(|v| v.as_str())
                .ok_or("no download link")?;
            let file = client
                .get(link)
                .send()
                .await
                .map_err(|_| "link fetch failed".to_string())?;
            if !file.status().is_success() {
                return Err(format!("opensubtitles link {}", file.status().as_u16()));
            }
            file.bytes()
                .await
                .map_err(|_| "link read failed".to_string())?
                .to_vec()
        }
        "subdl" => {
            let zip_url = url.ok_or("missing zip url")?;
            let mut req = client.get(zip_url);
            if let Some(k) = api_key {
                if !k.is_empty() {
                    req = req.header("x-api-key", k);
                }
            }
            let resp = req
                .send()
                .await
                .map_err(|_| "zip fetch failed".to_string())?;
            if !resp.status().is_success() {
                return Err(format!("subdl zip {}", resp.status().as_u16()));
            }
            let zip_bytes = resp
                .bytes()
                .await
                .map_err(|_| "zip read failed".to_string())?;
            unzip_subtitle(&zip_bytes, episode)?
        }
        "jimaku" => {
            let file_url = url.ok_or("missing file url")?;
            let mut req = client.get(file_url);
            // The listing and the file live on the same host and every documented endpoint is
            // authenticated, so the key rides along here too (raw, not a Bearer token).
            if let Some(k) = api_key {
                if !k.is_empty() {
                    req = req.header("Authorization", k);
                }
            }
            let resp = req
                .send()
                .await
                .map_err(|_| "file fetch failed".to_string())?;
            let status = resp.status();
            if !status.is_success() {
                // Same `/download <status>:` shape the TS classifier greps for, so a bad key here
                // surfaces the shared access-denied notice instead of a generic failure.
                let text = resp.text().await.unwrap_or_default();
                return Err(format!("jimaku /download {}: {text}", status.as_u16()));
            }
            let bytes = resp
                .bytes()
                .await
                .map_err(|_| "file read failed".to_string())?
                .to_vec();
            // Plain subtitles and ZIPs sit in the same listing, so sniff the local-header magic
            // rather than trusting the extension, and reuse the SubDL unzip path when it is one.
            if bytes.starts_with(b"PK\x03\x04") {
                unzip_subtitle(&bytes, episode)?
            } else {
                bytes
            }
        }
        other => return Err(format!("unknown subtitle provider: {other}")),
    };

    let text = normalize_subtitle_charset(&raw);
    let dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("subs");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(format!("{}.srt", blake3::hash(&raw).to_hex()));
    write_text_atomic(&dest, text.as_bytes())?;
    Ok(dest.to_string_lossy().into_owned())
}

/// Download a picked online subtitle (OpenSubtitles `/download`, a SubDL ZIP, or a Jimaku file),
/// normalize it to UTF-8, and add it to the LIVE mpv core as a selected track. The async byte work
/// runs first, then the sync `sub-add` on the reused core; the frontend re-reads `player_tracks` to
/// reflect the new selected track. Never auto-invoked — only on a manual pick in the subtitle menu.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn player_add_subtitle(
    app: AppHandle,
    provider: String,
    url: Option<String>,
    file_id: Option<i64>,
    episode: Option<u32>,
    lang: String,
    title: String,
    api_key: Option<String>,
    token: Option<String>,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<(), String> {
    let path = fetch_normalize_subtitle(
        &app,
        &provider,
        url.as_deref(),
        file_id,
        episode,
        api_key.as_deref(),
        token.as_deref(),
    )
    .await?;
    player.add_subtitle(&path, &lang, &title).await
}

/// Android uses the same provider download/ZIP/charset pipeline, then hands the returned private
/// cache path to its in-process libmpv plugin. Keeping byte handling here avoids binary ZIP bodies
/// crossing the WebView bridge and keeps provider behavior identical on desktop and Android.
#[cfg(target_os = "android")]
#[tauri::command]
async fn player_add_subtitle(
    app: AppHandle,
    provider: String,
    url: Option<String>,
    file_id: Option<i64>,
    episode: Option<u32>,
    _lang: String,
    _title: String,
    api_key: Option<String>,
    token: Option<String>,
) -> Result<String, String> {
    fetch_normalize_subtitle(
        &app,
        &provider,
        url.as_deref(),
        file_id,
        episode,
        api_key.as_deref(),
        token.as_deref(),
    )
    .await
}

/// Attach an already-resolved external subtitle URL to the LIVE player. Unlike
/// `player_add_subtitle`, this does no provider-specific fetching or unzipping — the caller has
/// already turned the sidecar into a plain HTTP link (debrid sidecars). Mirrors what
/// `torrent_playback_add_subtitle` does for direct-P2P sidecars, minus the torrent-state checks.
/// Uses the `auto` flag so a late-arriving track never steals the user's current selection.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn player_attach_subtitle_url(
    url: String,
    lang: String,
    title: String,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<(), String> {
    // Direct-P2P online subtitles can land while the video is still opening; see sidecars_ready.
    player.sidecars_ready().await?;
    player.add_subtitle_auto(&url, &lang, &title).await
}

/// Warm the debrid/CDN edge for a resolved next-episode URL by pulling its first few
/// MB and discarding them, so mpv's first read at the episode cut is a cache hit.
/// Fire-and-forget (returns immediately); NEVER logs the url (debrid secret).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_prefetch(url: String) -> Result<(), String> {
    if url.trim().is_empty() {
        return Ok(());
    }
    tauri::async_runtime::spawn(async move {
        if let Ok(resp) = http_client()
            .get(&url)
            .header("Range", "bytes=0-6291455")
            .send()
            .await
        {
            use futures_util::StreamExt;
            let mut stream = resp.bytes_stream();
            let mut pulled: u64 = 0;
            while let Some(Ok(chunk)) = stream.next().await {
                pulled += chunk.len() as u64;
                if pulled >= 6 * 1024 * 1024 {
                    break;
                }
            }
        }
    });
    Ok(())
}

/// Return the audio/subtitle track list as a JSON array so the controls can build
/// the audio + subtitle pickers. Built field-by-field from `track-list/N/*`
/// because mpv's `track-list` is a node property that `get_property::<String>`
/// cannot stringify.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_tracks(player: tauri::State<'_, player::PlayerHandle>) -> Result<String, String> {
    player.tracks()
}

/// Return embedded chapters as JSON (`[{time,title}]`). Used by the seekbar to
/// draw chapter dividers; empty for files without chapters.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_chapters(player: tauri::State<'_, player::PlayerHandle>) -> Result<String, String> {
    player.chapters()
}

/// Make the WebView2 background TRANSPARENT (alpha 0) while keeping the OS window
/// OPAQUE — Stremio's native-layer model. This lets mpv (the child window behind
/// the webview) show through wherever the web content is transparent (player mode),
/// without making the whole window a layered/transparent window (which breaks
/// DirectComposition layering + native fullscreen and causes the "detached" feel).
/// No-op if the WebView2 controller isn't ready / doesn't support it.
#[cfg(windows)]
fn set_webview_transparent(win: &tauri::WebviewWindow) {
    let _ = win.with_webview(|webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Controller2, COREWEBVIEW2_COLOR,
        };
        use windows::core::Interface;
        if let Ok(c2) = webview.controller().cast::<ICoreWebView2Controller2>() {
            unsafe {
                let _ = c2.SetDefaultBackgroundColor(COREWEBVIEW2_COLOR {
                    A: 0,
                    R: 0,
                    G: 0,
                    B: 0,
                });
            }
        }
    });
}

// Routes Disqus profile links inside the live discussanime embed through the forum's own
// profile-redirect endpoint: `disqus.com/by/<user>` → `discussanime.moe/api/profile-redirect/<user>`,
// so a tapped username lands on the forum's profile instead of dropping the viewer on disqus.com.
// Injected into every frame, but self-gates to the cross-origin
// `disqus.com/embed/comments` inner iframe of the `f=discussanime` forum — other forums' embeds are
// untouched, because the redirect endpoint only knows discussanime accounts.
//
// Rewriting hrefs alone fixes hover/copy-link but not clicks: Disqus's delegated click handler
// opens profiles from its own data model and ignores the anchor. The capture-phase listener
// (registered at document start, so it precedes Disqus's) stops that handler. `window.open` is a
// dead end from this frame — Android's WebView has no multi-window support, and a WebView2 popup
// is an app window, not the user's browser — so the frame posts `izumi-open-external` to the top
// document, which validates the sender origin + URL prefix and opens the system browser (see
// CommentsPanel.svelte / AndroidWatchDetails.svelte). Malformed percent-escapes keep the raw
// segment (`100%` → `100%25`); already-encoded usernames are decoded first so they are not
// double-encoded. The `data-izumi-disqus-href` breadcrumb marks rewritten anchors (a rewritten
// href no longer matches `/by/`, keeping the pass idempotent) and lets the click handler
// recognize them without recomputing.
#[cfg(any(windows, target_os = "android"))]
const DISQUS_PROFILE_SCRIPT: &str = r#"(function(){try{
if(location.hostname!=='disqus.com'||location.pathname.indexOf('/embed/comments')!==0)return;
if(new URLSearchParams(location.search).get('f')!=='discussanime')return;
if(window.__izumiDisqusProfile)return;window.__izumiDisqusProfile=1;
var ATTR='data-izumi-disqus-href';
var RE=/^\/by\/([^/]+)\/?$/;
function redirectFor(href){
  var u;try{u=new URL(href,location.href)}catch(e){return null}
  if(u.protocol!=='https:'&&u.protocol!=='http:')return null;
  if(u.hostname!=='disqus.com')return null;
  var m=RE.exec(u.pathname);if(!m)return null;
  var s=m[1];try{s=decodeURIComponent(s)}catch(e){}
  if(!s)return null;
  return 'https://discussanime.moe/api/profile-redirect/'+encodeURIComponent(s);
}
function apply(a,to){a.setAttribute(ATTR,a.href);a.href=to;}
function pass(){var as=document.querySelectorAll('a[href*="/by/"]');for(var i=0;i<as.length;i++){var to=redirectFor(as[i].href);if(to)apply(as[i],to);}}
var queued=false;
function schedule(){if(queued)return;queued=true;requestAnimationFrame(function(){queued=false;pass();});}
document.addEventListener('click',function(ev){
  var t=ev.target;var a=t&&t.closest?t.closest('a[href]'):null;
  if(!a)return;
  var to=redirectFor(a.href);
  if(to)apply(a,to);else if(!a.hasAttribute(ATTR))return;
  ev.stopPropagation();
  ev.preventDefault();
  try{(window.top||window).postMessage({type:'izumi-open-external',url:a.href},'*')}catch(e){}
},true);
pass();
document.addEventListener('DOMContentLoaded',pass);
new MutationObserver(schedule).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['href']});
}catch(e){}})();"#;

/// Gamescope/WebKitGTK does not reliably deliver native touch scrolling inside third-party comment
/// frames. Injected into every frame at document start, this script self-gates to the three comment
/// providers Izumi embeds. Disqus and the DiscussAnime archive relay drag deltas to the parent that
/// owns their scrollbar; Anime Community scrolls the nearest local overflow owner. Taps remain
/// native provider events, while a real drag suppresses only its trailing synthetic click.
#[cfg(target_os = "linux")]
const COMMENTS_TOUCH_SCROLL_SCRIPT: &str = r#"(function(){try{
var host=location.hostname,path=location.pathname;
var disqus=host==='disqus.com'&&path.indexOf('/embed/comments')===0&&new URLSearchParams(location.search).get('f')==='discussanime';
var archive=host==='discussanime.moe'&&path.indexOf('/embed/')===0;
var tac=(host==='theanimecommunity.com'||host.endsWith('.theanimecommunity.com'));
if(!disqus&&!archive&&!tac)return;
if(window.__izumiCommentsTouchScroll)return;window.__izumiCommentsTouchScroll=1;
function stripTitle(el){if(!el||!el.getAttribute)return;var title=el.getAttribute('title');if(!title)return;el.setAttribute('data-izumi-title',title);if(!el.hasAttribute('aria-label'))el.setAttribute('aria-label',title);el.removeAttribute('title');}
function stripTitles(root){if(!root)return;if(root.nodeType===1)stripTitle(root);if(root.querySelectorAll){var titled=root.querySelectorAll('[title]');for(var i=0;i<titled.length;i++)stripTitle(titled[i]);}}
stripTitles(document.documentElement);
document.addEventListener('pointerover',function(ev){var el=ev.target&&ev.target.closest?ev.target.closest('[title]'):null;stripTitle(el);},true);
new MutationObserver(function(mutations){for(var i=0;i<mutations.length;i++){var m=mutations[i];if(m.type==='attributes'){stripTitle(m.target);continue;}for(var j=0;j<m.addedNodes.length;j++)stripTitles(m.addedNodes[j]);}}).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['title']});
var active=false,moved=false,startY=0,lastY=0,lastAt=0,suppressClickUntil=0,target=null,lastTouchAt=-1e9;
var inputKind=null,pointerId=null;
var velocity=0,momentumFrame=0;
var tapTarget=null,redispatching=false,lastKeyboardAt=-1e9,composerEl=null;
var EDITABLE='textarea,input,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';
function interactiveTarget(node){return node&&node.closest?node.closest('button,a,[role="button"],'+EDITABLE):null;}
function labelOf(el){return ((el&&el.textContent)||'')+' '+((el&&el.getAttribute&&el.getAttribute('aria-label'))||'')+' '+((el&&el.getAttribute&&el.getAttribute('placeholder'))||'');}
function isSeeMore(el){return /(^|\s)see\s+more(\s|$)/i.test(labelOf(el).trim());}
function isComposerTrigger(el){return !!(disqus&&el&&/join\s+the\s+discussion|write\s+a\s+comment|start\s+the\s+discussion/i.test(labelOf(el)));}
function editableTarget(node){var el=node&&node.closest?node.closest(EDITABLE):null;if(!el)return null;var type=(el.type||'text').toLowerCase();return ['checkbox','radio','range','button','submit','color'].indexOf(type)<0?el:null;}
function visibleComposer(){var nodes=document.querySelectorAll(EDITABLE);for(var i=0;i<nodes.length;i++){var el=editableTarget(nodes[i]),r=el&&el.getBoundingClientRect();if(el&&!el.disabled&&r&&r.width>4&&r.height>4&&getComputedStyle(el).visibility!=='hidden')return el;}return null;}
function requestKeyboard(el){
  if(!disqus||!el||performance.now()-lastKeyboardAt<600)return;lastKeyboardAt=performance.now();
  composerEl=el;
  var r=el.getBoundingClientRect(),type=(el.type||'text').toLowerCase();
  var mode=el.tagName==='TEXTAREA'||el.isContentEditable||el.getAttribute('role')==='textbox'?1:type==='email'?2:(type==='number'||el.inputMode==='numeric'||el.inputMode==='tel')?3:0;
  try{window.top.postMessage({type:'izumi-comments-focus-input',rect:{left:r.left,top:r.top,width:r.width,height:r.height},mode:mode},'*')}catch(_e){}
}

function focusComposer(hit,activate){
  if(!disqus)return;
  if(activate&&hit){redispatching=true;try{hit.click()}catch(_e){}finally{redispatching=false;}}
  var tries=0,delays=[0,35,90,180,360,700];
  function attempt(){
    var el=editableTarget(document.activeElement)||editableTarget(hit)||visibleComposer();
    if(el){composerEl=el;try{el.focus({preventScroll:true})}catch(_e){try{el.focus()}catch(_e2){}}requestKeyboard(el);return;}
    tries++;if(tries<delays.length)setTimeout(attempt,delays[tries]);
  }
  setTimeout(attempt,delays[0]);
}
function activateExact(ev,exact){
  if(!exact)return;if(ev.cancelable)ev.preventDefault();ev.stopPropagation();
  if(editableTarget(exact)||isComposerTrigger(exact)){focusComposer(exact,true);return;}
  suppressClickUntil=performance.now()+700;
  redispatching=true;try{exact.click()}catch(_e){}finally{redispatching=false;}
}
function emitInput(el,inputType,data){try{el.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:inputType,data:data||null}))}catch(_e){el.dispatchEvent(new Event('input',{bubbles:true}))}}
function setNativeValue(el,value){var proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;var desc=Object.getOwnPropertyDescriptor(proto,'value');if(desc&&desc.set)desc.set.call(el,value);else el.value=value;}
function editComposer(action,text){
  var el=editableTarget(composerEl)||visibleComposer();if(!el)return;composerEl=el;
  try{el.focus({preventScroll:true})}catch(_e){try{el.focus()}catch(_e2){}}
  if(action==='close'){try{el.blur()}catch(_e){}return;}
  if(action==='submit'){el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true,cancelable:true}));el.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));return;}
  if(el.isContentEditable){document.execCommand(action==='backspace'?'delete':'insertText',false,action==='insert'?(text||''):null);emitInput(el,action==='backspace'?'deleteContentBackward':'insertText',text||null);return;}
  var value=el.value||'',start=el.selectionStart==null?value.length:el.selectionStart,end=el.selectionEnd==null?start:el.selectionEnd,next,pos;
  if(action==='backspace'){if(start===end&&start>0){next=value.slice(0,start-1)+value.slice(end);pos=start-1;}else{next=value.slice(0,start)+value.slice(end);pos=start;}}
  else{var insert=text||'';next=value.slice(0,start)+insert+value.slice(end);pos=start+insert.length;}
  setNativeValue(el,next);try{el.setSelectionRange(pos,pos)}catch(_e){}emitInput(el,action==='backspace'?'deleteContentBackward':'insertText',action==='insert'?(text||''):null);
}
window.addEventListener('message',function(ev){var m=ev.data;if(ev.source!==window.top||!m||m.type!=='izumi-comments-key')return;if(['insert','backspace','submit','close'].indexOf(m.action)<0)return;editComposer(m.action,typeof m.text==='string'?m.text:'');});
function relay(phase,dy,dt){try{window.parent.postMessage({type:disqus?'izumi-disqus-touch-scroll':'izumi-comments-touch-scroll',phase:phase,dy:dy||0,dt:dt||0},'*')}catch(_e){}}
function scrollableFrom(ev){
  var nodes=ev.composedPath?ev.composedPath():[],i,n,s;
  for(i=0;i<nodes.length;i++){n=nodes[i];if(!n||n.nodeType!==1)continue;s=getComputedStyle(n);if(n.scrollHeight>n.clientHeight+1&&/(auto|scroll)/.test(s.overflowY))return n;}
  n=document.scrollingElement;if(n&&n.scrollHeight>n.clientHeight+1)return n;
  return null;
}
function stopMomentum(){if(momentumFrame)cancelAnimationFrame(momentumFrame);momentumFrame=0;}
function localScroll(dy){if(target)target.scrollTop+=dy;}
function addVelocity(dy,dt){var next=Math.max(-3,Math.min(3,dy/dt));velocity=(velocity&&next&&Math.sign(velocity)!==Math.sign(next))?next:velocity*0.6+next*0.4;}
function startMomentum(){
  if(!target||Math.abs(velocity)<0.15)return;stopMomentum();var started=performance.now(),last=started;
  function step(now){var dt=Math.min(32,Math.max(1,now-last)),before=target.scrollTop;last=now;velocity*=Math.pow(0.92,dt/16.67);if(now-started>420||Math.abs(velocity)<0.15){momentumFrame=0;return;}localScroll(velocity*dt);if(target.scrollTop===before){momentumFrame=0;return;}momentumFrame=requestAnimationFrame(step);}
  momentumFrame=requestAnimationFrame(step);
}
function begin(y,now,ev,kind,id){active=true;inputKind=kind;pointerId=id;moved=false;startY=lastY=y;lastAt=now;target=tac?scrollableFrom(ev):null;velocity=0;stopMomentum();if(!target&&(disqus||archive))relay('start',0,0);}
function move(y,now,ev,kind,id){
  if(!active||inputKind!==kind||(kind==='pointer'&&pointerId!==id))return;
  var total=startY-y,dy=lastY-y,dt=Math.max(1,now-lastAt);lastY=y;lastAt=now;
  if(!moved&&Math.abs(total)<10)return;
  moved=true;suppressClickUntil=now+120;
  if(ev.cancelable)ev.preventDefault();ev.stopPropagation();
  if(target){localScroll(dy);addVelocity(dy,dt);}else relay('move',dy,dt);
}
function end(kind,id){if(!active||inputKind!==kind||(kind==='pointer'&&pointerId!==id))return;active=false;inputKind=null;pointerId=null;if(moved){if(target)startMomentum();else relay('end',0,0);}moved=false;}
document.addEventListener('touchstart',function(ev){
  if(ev.touches.length!==1)return;lastTouchAt=performance.now();tapTarget=interactiveTarget(ev.target)||ev.target;var t=ev.touches[0];begin(Number.isFinite(t.screenY)?t.screenY:t.clientY,lastTouchAt,ev,'touch',null);
},{capture:true,passive:true});
document.addEventListener('touchmove',function(ev){
  if(ev.touches.length!==1)return;lastTouchAt=performance.now();var t=ev.touches[0];move(Number.isFinite(t.screenY)?t.screenY:t.clientY,lastTouchAt,ev,'touch',null);
},{capture:true,passive:false});
document.addEventListener('touchend',function(ev){
  var exact=tapTarget,activate=!moved&&(isSeeMore(exact)||isComposerTrigger(exact)||!!editableTarget(exact));lastTouchAt=performance.now();end('touch',null);tapTarget=null;
  if(activate)activateExact(ev,exact);
},{capture:true,passive:false});
document.addEventListener('touchcancel',function(){lastTouchAt=performance.now();tapTarget=null;end('touch',null);},{capture:true,passive:true});
document.addEventListener('pointerdown',function(ev){
  var now=performance.now();if(ev.button!==0||ev.pointerType==='touch'||inputKind==='touch'||now-lastTouchAt<700)return;tapTarget=interactiveTarget(ev.target)||ev.target;begin(Number.isFinite(ev.screenY)?ev.screenY:ev.clientY,now,ev,'pointer',ev.pointerId);
},true);
document.addEventListener('pointermove',function(ev){
  move(Number.isFinite(ev.screenY)?ev.screenY:ev.clientY,performance.now(),ev,'pointer',ev.pointerId);
},{capture:true,passive:false});
document.addEventListener('pointerup',function(ev){var exact=tapTarget,activate=!moved&&(isSeeMore(exact)||isComposerTrigger(exact)||!!editableTarget(exact));end('pointer',ev.pointerId);tapTarget=null;if(activate)activateExact(ev,exact);},true);
document.addEventListener('pointercancel',function(ev){tapTarget=null;end('pointer',ev.pointerId);},true);
document.addEventListener('focusin',function(ev){requestKeyboard(editableTarget(ev.target));},true);
document.addEventListener('click',function(ev){
  if(redispatching)return;
  var editable=editableTarget(ev.target);if(editable){try{editable.focus({preventScroll:true})}catch(_e){}requestKeyboard(editable);}
  else{var hit=interactiveTarget(ev.target);if(isComposerTrigger(hit))focusComposer(hit,false);}
  if(performance.now()<suppressClickUntil){ev.preventDefault();ev.stopImmediatePropagation();}
},true);
}catch(e){}})();"#;

#[cfg(windows)]
static FRAME_SCRIPT_ADDED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[cfg(windows)]
fn install_webview_frame_scripts(win: &tauri::WebviewWindow) {
    use std::sync::atomic::Ordering;
    let r = win.with_webview(|webview| {
        use webview2_com::AddScriptToExecuteOnDocumentCreatedCompletedHandler;
        use windows::core::{HSTRING, PCWSTR};
        unsafe {
            let core = match webview.controller().CoreWebView2() {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("[embed] CoreWebView2() failed: {e:?}");
                    return;
                }
            };
            // The profile-link rewrite must run inside the cross-origin Disqus frame. Register it
            // once for this WebView2 environment; the script self-gates and latches per document.
            if !FRAME_SCRIPT_ADDED.swap(true, Ordering::SeqCst) {
                let js = HSTRING::from(DISQUS_PROFILE_SCRIPT);
                let handler = AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(
                    Box::new(|hr, _id| {
                        eprintln!("[embed] AddScriptToExecuteOnDocumentCreated → {hr:?}");
                        Ok(())
                    }),
                );
                if let Err(e) =
                    core.AddScriptToExecuteOnDocumentCreated(PCWSTR(js.as_ptr()), &handler)
                {
                    FRAME_SCRIPT_ADDED.store(false, Ordering::SeqCst);
                    eprintln!("[embed] AddScriptToExecuteOnDocumentCreated failed: {e:?}");
                }
            }
        }
    });
    if let Err(e) = r {
        eprintln!("[embed] with_webview failed: {e:?}");
    }
}

/// Left inset (physical px) for the mpv child — the sidebar-rail width while
/// playing windowed, so the video sits to the RIGHT of the black sidebar
/// instead of rendering behind it. 0 in fullscreen / browse. Set from the
/// frontend via `player_set_inset`; read by `resize_mpv_child` (which also runs
/// from the resize event hook, hence a global rather than managed State).
#[cfg(windows)]
static MPV_INSET_LEFT: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);

/// Top inset (physical px) for the mpv child — the titlebar height while playing
/// windowed, so the video sits BELOW the titlebar (in the true player area) rather
/// than rendering up under it. 0 in fullscreen / browse.
#[cfg(windows)]
static MPV_INSET_TOP: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);

/// Right + bottom insets (physical px): 0 for the ordinary full-container player. A theme's
/// docked watch layout parks the video in a smaller stage (episodes beside or below it), and the
/// frontend reports that stage's edges here so mpv renders exactly inside it.
#[cfg(windows)]
static MPV_INSET_RIGHT: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);
#[cfg(windows)]
static MPV_INSET_BOTTOM: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);

/// Resize mpv's embedded child window (class "mpv") to the main window's client
/// rect, offset by `MPV_INSET_LEFT` on the left. mpv does NOT reliably track the
/// parent size under Tauri/tao, so we do it explicitly on every resize + after
/// fullscreen/inset changes. Without this the video doesn't fill fullscreen and —
/// because the window is transparent — you'd see through it.
/// HWND of the child window mpv is embedded into (0 when not playing). mpv is given
/// THIS as `--wid` — not the main window — because mpv re-fills its wid parent, so
/// handing it the whole window made the video render full-window (contain-fit to the
/// full width, then the opaque sidebar ate the left edge → "zoomed"). The container is
/// sized to exactly the player area, so mpv fills the player area and can't over-render.
#[cfg(windows)]
static MPV_CONTAINER: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

/// The player-area rect in the main window's client coords (physical px): inset from
/// the left (sidebar), 0 in fullscreen.
#[cfg(windows)]
fn player_area(parent: windows::Win32::Foundation::HWND) -> (i32, i32, i32, i32) {
    use std::sync::atomic::Ordering;
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
    unsafe {
        let mut r = RECT::default();
        if GetClientRect(parent, &mut r).is_err() {
            return (0, 0, 0, 0);
        }
        let cw = r.right - r.left;
        let ch = r.bottom - r.top;
        // A theme's page-flow watch view scrolls the stage with the page: its top edge can sit
        // above the client area (negative) and its bottom edge below it (negative bottom inset).
        // The container then keeps the stage's full size and extends past the window, which
        // clips it — squeezing it into the visible part would shrink the picture instead.
        let offscreen = ch.saturating_mul(64);
        let l = MPV_INSET_LEFT.load(Ordering::Relaxed).clamp(0, cw);
        let t = MPV_INSET_TOP.load(Ordering::Relaxed).clamp(-offscreen, ch);
        let r = MPV_INSET_RIGHT.load(Ordering::Relaxed).clamp(0, cw - l);
        let b = MPV_INSET_BOTTOM.load(Ordering::Relaxed).clamp(-offscreen, ch - t);
        (l, t, (cw - l - r).max(1), (ch - t - b).max(1))
    }
}

/// Window class for the mpv container, registered once, whose only job is to erase with BLACK.
///
/// The container used to be a "STATIC" control. A STATIC erases itself with the brush its parent
/// returns for WM_CTLCOLORSTATIC, and tao's window procedure has no opinion, so DefWindowProc
/// answered with COLOR_WINDOW — white. That paint is invisible for as long as the WebView2 above it
/// is opaque, and becomes visible at exactly one moment: playback start, when the frontend punches
/// the transparent hole. `player_embed` resolves when mpv has ACCEPTED the url, not when it has
/// produced a frame, so the hole opened onto a white rectangle the size of the player area for the
/// hundreds of milliseconds before the first frame landed — a white flash between the connecting
/// screen and the video. Black makes that gap indistinguishable from the player it precedes.
#[cfg(windows)]
fn container_class() -> windows::core::PCWSTR {
    use std::sync::Once;
    use windows::core::w;
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::Graphics::Gdi::{GetStockObject, BLACK_BRUSH, HBRUSH};
    use windows::Win32::UI::WindowsAndMessaging::{DefWindowProcW, RegisterClassExW, WNDCLASSEXW};

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
        unsafe { DefWindowProcW(hwnd, msg, wp, lp) }
    }

    static REGISTER: Once = Once::new();
    let name = w!("izumiMpvContainer");
    REGISTER.call_once(|| unsafe {
        let class = WNDCLASSEXW {
            cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
            lpfnWndProc: Some(wndproc),
            // Matches the `None` hInstance the CreateWindowExW below passes.
            hInstance: HINSTANCE::default(),
            hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0),
            lpszClassName: name,
            ..Default::default()
        };
        // A failure here (already registered, or a hostile shell) is not fatal: CreateWindowExW
        // falls back to reporting failure and the caller already handles a 0 container.
        RegisterClassExW(&class);
    });
    name
}

/// Create (once) the mpv container child window, sized to the player area. Click-through
/// (`WS_EX_TRANSPARENT`) + disabled so input flows to the WebView2 overlay above it.
#[cfg(windows)]
fn ensure_container(main_raw: isize) -> isize {
    use std::sync::atomic::Ordering;
    use windows::core::w;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, IsWindow, WS_CHILD, WS_CLIPCHILDREN, WS_DISABLED, WS_EX_NOACTIVATE,
        WS_EX_TRANSPARENT, WS_VISIBLE,
    };
    let existing = MPV_CONTAINER.load(Ordering::Relaxed);
    unsafe {
        if existing != 0 && IsWindow(Some(HWND(existing as *mut core::ffi::c_void))).as_bool() {
            return existing;
        }
        let main = HWND(main_raw as *mut core::ffi::c_void);
        let (x, y, w, h) = player_area(main);
        let hwnd = CreateWindowExW(
            WS_EX_NOACTIVATE | WS_EX_TRANSPARENT,
            container_class(),
            w!(""),
            WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_DISABLED,
            x,
            y,
            w,
            h,
            Some(main),
            None,
            None,
            None,
        );
        let raw = hwnd.map(|h| h.0 as isize).unwrap_or(0);
        MPV_CONTAINER.store(raw, Ordering::Relaxed);
        raw
    }
}

/// Fit the mpv CONTAINER to the player area (mpv fills the container), keeping it below
/// the WebView2 sibling, and fill mpv's own child inside it. `parent_raw` is the MAIN
/// window. No-op when not playing (container == 0) or minimized.
#[cfg(windows)]
fn resize_mpv_child(parent_raw: isize) {
    use std::sync::atomic::Ordering;
    use windows::Win32::Foundation::{HWND, LPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, IsIconic, MoveWindow, SetWindowPos, HWND_BOTTOM, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE,
    };
    let container_raw = MPV_CONTAINER.load(Ordering::Relaxed);
    if container_raw == 0 {
        return; // not playing
    }
    let parent = HWND(parent_raw as *mut core::ffi::c_void);
    let container = HWND(container_raw as *mut core::ffi::c_void);
    unsafe {
        // Minimizing fires a Resized with a ~0 client rect — sizing to that leaves the
        // swapchain mis-scaled on restore. Skip while minimized / degenerate.
        if IsIconic(parent).as_bool() {
            return;
        }
        let (x, y, w, h) = player_area(parent);
        if w < 16 || h < 16 {
            return;
        }
        // Container → player area (mpv, embedded via --wid=container, fills it). Keep it
        // beneath the WebView2 so the overlay composites on top.
        let _ = MoveWindow(container, x, y, w, h, true);
        let _ = SetWindowPos(
            container,
            Some(HWND_BOTTOM),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
        // Ensure mpv's own child fills the container (0,0,w,h) + is click-through.
        let target = (0i32, 0i32, w, h);
        let _ = EnumChildWindows(
            Some(container),
            Some(move_mpv_child),
            LPARAM(&target as *const _ as isize),
        );
    }
}

#[cfg(windows)]
unsafe extern "system" fn move_mpv_child(
    hwnd: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::core::BOOL {
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetWindowLongPtrW, PostMessageW, SetWindowLongPtrW, SetWindowPos,
        GWL_EXSTYLE, GWL_STYLE, HWND_BOTTOM, SIZE_RESTORED, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WM_SIZE, WS_DISABLED, WS_EX_TRANSPARENT,
    };
    let (x, y, w, h) = *(lparam.0 as *const (i32, i32, i32, i32));
    let mut buf = [0u16; 32];
    let n = GetClassNameW(hwnd, &mut buf);
    // Compare the returned UTF-16 buffer directly against "mpv" — avoids a per-child heap String
    // allocation on every resize tick. mpv's window class is exactly lowercase "mpv".
    const MPV_CLASS: [u16; 3] = [b'm' as u16, b'p' as u16, b'v' as u16];
    if buf[..n.max(0) as usize] == MPV_CLASS {
        // Fit mpv to the (possibly inset) content rect. mpv owns this window on its own VO thread,
        // so a synchronous cross-thread MoveWindow blocks our UI/message-pump thread until mpv
        // pumps WM_WINDOWPOSCHANGING — janky if it's mid-4K-frame. SWP_ASYNCWINDOWPOS posts the
        // request to mpv's queue instead, decoupling our resize from mpv's render thread.
        let _ = SetWindowPos(
            hwnd,
            None,
            x,
            y,
            w,
            h,
            SWP_ASYNCWINDOWPOS | SWP_NOZORDER | SWP_NOACTIVATE,
        );
        // Explicitly notify mpv of the new client size so its video output / D3D11
        // swapchain reconfigures to the inset child (an external MoveWindow can leave
        // mpv rendering at the initial full-parent size → the video looks zoomed/cropped).
        // Posted (not sent) so a busy render thread can't deadlock us. lparam = (h<<16)|w.
        let lp = (((h as u32) & 0xFFFF) << 16 | ((w as u32) & 0xFFFF)) as isize;
        let _ = PostMessageW(
            Some(hwnd),
            WM_SIZE,
            WPARAM(SIZE_RESTORED as usize),
            LPARAM(lp),
        );
        // Turn mpv's child into a pure render surface: WS_EX_TRANSPARENT makes it
        // click-through (hit-testing skips it) and WS_DISABLED disables all input —
        // mpv's own EnableWindow(false) is not enough, so clicks over the video were
        // being stolen from the WebView2 controls (the "lack of control" feel). All
        // input now flows to the HTML overlay.
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | WS_EX_TRANSPARENT.0 as isize);
        let st = GetWindowLongPtrW(hwnd, GWL_STYLE);
        SetWindowLongPtrW(hwnd, GWL_STYLE, st | WS_DISABLED.0 as isize);
        // Keep it at the bottom of the sibling z-order, beneath the WebView2.
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_BOTTOM),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
    windows::core::BOOL(1)
}

/// Set the video's insets (PHYSICAL px — the frontend already applied devicePixelRatio, so no
/// DPI math here) and refit mpv. `left` is the sidebar rail and `top` a top navigation bar;
/// `right`/`bottom` are non-zero only for a theme's docked watch layout, where the frontend
/// measures its video stage and hands over every edge so the native surface matches the HTML
/// container exactly. All 0 in fullscreen. mpv keeps rendering at the surface's real pixel size,
/// so a smaller stage changes the picture's size, never its scaling quality.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_set_inset(
    app: AppHandle,
    left: i32,
    top: Option<i32>,
    right: Option<i32>,
    bottom: Option<i32>,
) -> Result<(), String> {
    // `top`/`bottom` may be negative on Windows: a page-flow stage scrolled past the window (see
    // `player_area`). The other platforms clamp them in their own `set_inset`.
    let (left, top, right, bottom) = (
        left.max(0),
        top.unwrap_or(0),
        right.unwrap_or(0).max(0),
        bottom.unwrap_or(0),
    );
    #[cfg(windows)]
    {
        use std::sync::atomic::Ordering;
        MPV_INSET_LEFT.store(left, Ordering::Relaxed);
        MPV_INSET_TOP.store(top, Ordering::Relaxed);
        MPV_INSET_RIGHT.store(right, Ordering::Relaxed);
        MPV_INSET_BOTTOM.store(bottom, Ordering::Relaxed);
        if let Some(w) = app.get_webview_window("main") {
            resize_mpv_child(w.hwnd().map_err(|e| e.to_string())?.0 as isize);
        }
    }
    #[cfg(target_os = "macos")]
    {
        player::macos_embed::set_inset(left, top, right, bottom);
        player::macos_embed::resize_from_app(&app);
    }
    #[cfg(target_os = "linux")]
    {
        if let Some(w) = app.get_webview_window("main") {
            player::linux_embed::set_inset(&w, left, top, right, bottom);
        }
    }
    #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
    let _ = (app, left, top, right, bottom);
    Ok(())
}

/// The mpv/libmpv version string for the About page.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn mpv_version() -> String {
    player::libmpv_version()
}

/// Diagnostic: mpv's render-surface + video geometry + the actual mpv child HWND size +
/// the main client rect, so we can tell whether the "zoomed" render is (a) the mpv child
/// not actually inset to the player area, or (b) a panscan/zoom setting. Temporary.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_diag(
    app: AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<String, String> {
    let props = [
        "osd-width",
        "osd-height",
        "dwidth",
        "dheight",
        "current-window-scale",
        "display-hidpi-scale",
        "video-out-params/dw",
        "video-out-params/dh",
        "panscan",
        "keepaspect",
        "video-zoom",
        "video-scale-x",
        "video-scale-y",
    ];
    let mut m = serde_json::Map::new();
    for p in props {
        m.insert(
            p.to_string(),
            serde_json::Value::String(player.get_property(p).unwrap_or_default()),
        );
    }
    #[cfg(windows)]
    {
        use std::sync::atomic::Ordering;
        use windows::Win32::Foundation::{HWND, LPARAM, RECT};
        use windows::Win32::UI::WindowsAndMessaging::{EnumChildWindows, GetClientRect};
        if let Some(w) = app.get_webview_window("main") {
            if let Ok(h) = w.hwnd() {
                let parent = HWND(h.0 as *mut core::ffi::c_void);
                unsafe {
                    let mut cr = RECT::default();
                    let _ = GetClientRect(parent, &mut cr);
                    m.insert("clientW".into(), serde_json::json!(cr.right - cr.left));
                    m.insert("clientH".into(), serde_json::json!(cr.bottom - cr.top));
                    let mut child: (i32, i32) = (-1, -1);
                    let _ = EnumChildWindows(
                        Some(parent),
                        Some(diag_mpv_child),
                        LPARAM(&mut child as *mut _ as isize),
                    );
                    m.insert("mpvChildW".into(), serde_json::json!(child.0));
                    m.insert("mpvChildH".into(), serde_json::json!(child.1));
                }
                m.insert(
                    "insetL".into(),
                    serde_json::json!(MPV_INSET_LEFT.load(Ordering::Relaxed)),
                );
                m.insert(
                    "insetT".into(),
                    serde_json::json!(MPV_INSET_TOP.load(Ordering::Relaxed)),
                );
                m.insert(
                    "insetR".into(),
                    serde_json::json!(MPV_INSET_RIGHT.load(Ordering::Relaxed)),
                );
                m.insert(
                    "insetB".into(),
                    serde_json::json!(MPV_INSET_BOTTOM.load(Ordering::Relaxed)),
                );
            }
        }
    }
    #[cfg(not(windows))]
    let _ = &app;
    serde_json::to_string(&m).map_err(|e| e.to_string())
}

/// Diag helper: write the "mpv"-class child's client size into `(w, h)` at lparam.
#[cfg(windows)]
unsafe extern "system" fn diag_mpv_child(
    hwnd: windows::Win32::Foundation::HWND,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::core::BOOL {
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetClientRect};
    let out = &mut *(lparam.0 as *mut (i32, i32));
    let mut buf = [0u16; 32];
    let n = GetClassNameW(hwnd, &mut buf);
    if String::from_utf16_lossy(&buf[..n.max(0) as usize]) == "mpv" {
        let mut r = RECT::default();
        let _ = GetClientRect(hwnd, &mut r);
        out.0 = r.right - r.left;
        out.1 = r.bottom - r.top;
        return windows::core::BOOL(0);
    }
    windows::core::BOOL(1)
}

/// Save a screenshot of the current frame into the app's Pictures/izumi folder.
/// Returns the directory so the UI can confirm where it landed.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_screenshot(
    app: AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<String, String> {
    let dir = app
        .path()
        .picture_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?
        .join("izumi");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dir_s = dir.to_string_lossy().into_owned();
    player.screenshot(&dir_s)?;
    Ok(dir_s)
}

#[cfg(not(target_os = "android"))]
fn player_pictures_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .picture_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?
        .join("izumi");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[cfg(not(target_os = "android"))]
fn write_next_shot(
    dir: &std::path::Path,
    extension: &str,
    bytes: &[u8],
) -> Result<std::path::PathBuf, String> {
    use std::io::Write as _;

    for n in 1..10_000u32 {
        let path = dir.join(format!("izumi-shot{n:04}.{extension}"));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut file) => {
                if let Err(error) = file.write_all(bytes) {
                    drop(file);
                    let _ = std::fs::remove_file(&path);
                    return Err(error.to_string());
                }
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("screenshot numbering exhausted".into())
}

/// Persist a PNG already captured in the webview (encrypted streams don't go through mpv).
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn save_player_png(app: AppHandle, png: Vec<u8>) -> Result<String, String> {
    if png.len() < 24 {
        return Err("empty screenshot".into());
    }
    if raster_is_solid_black(&png) {
        return Err("black screenshot".into());
    }
    let dir = player_pictures_dir(&app)?;
    write_next_shot(&dir, "png", &png)?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Capture the main window's webview (the surface that composites encrypted video).
#[cfg(not(target_os = "android"))]
fn main_video_webview(app: &AppHandle) -> Result<tauri::Webview, String> {
    app.get_webview_window("main")
        .map(|window| window.as_ref().clone())
        .ok_or_else(|| "no main webview".into())
}

const CAPTURE_CONTROLS_WINDOW: &str = "capture-controls";

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn capture_controls_overlay_prepare(app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        return app
            .get_webview_window(CAPTURE_CONTROLS_WINDOW)
            .map(|_| ())
            .ok_or_else(|| "capture controls overlay is not ready".into());
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("capture controls overlay is only available on Windows".into())
    }
}

#[cfg(windows)]
fn sync_capture_controls_overlay(
    main: &tauri::WebviewWindow,
    overlay: &tauri::WebviewWindow,
) -> Result<(), String> {
    // A maximized undecorated Windows window still has an invisible resize frame (typically 7px).
    // The controls window has no such frame, so matching outer bounds shifts its WebView left/up.
    // Align the two client areas instead: these are the pixels the user actually sees.
    let position = main.inner_position().map_err(|error| error.to_string())?;
    let size = main.inner_size().map_err(|error| error.to_string())?;
    overlay
        .set_position(position)
        .map_err(|error| error.to_string())?;
    overlay.set_size(size).map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn capture_controls_overlay_sync(app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        let main = app
            .get_webview_window("main")
            .ok_or_else(|| "no main window".to_string())?;
        let overlay = app
            .get_webview_window(CAPTURE_CONTROLS_WINDOW)
            .ok_or_else(|| "capture controls overlay is not ready".to_string())?;
        overlay
            .set_ignore_cursor_events(true)
            .map_err(|error| error.to_string())?;
        sync_capture_controls_overlay(&main, &overlay)?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("capture controls overlay is only available on Windows".into())
    }
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn capture_controls_overlay_present(app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        capture_controls_overlay_sync(app.clone())?;
        let overlay = app
            .get_webview_window(CAPTURE_CONTROLS_WINDOW)
            .ok_or_else(|| "capture controls overlay is not ready".to_string())?;
        // This is an owned window, so Windows already keeps it over Izumi. Global topmost state
        // leaks the mirrored controls over unrelated foreground applications during Alt+Tab.
        overlay
            .set_always_on_top(false)
            .map_err(|error| error.to_string())?;
        overlay.show().map_err(|error| error.to_string())?;
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("capture controls overlay is only available on Windows".into())
    }
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn capture_controls_overlay_hide(app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    {
        if let Some(overlay) = app.get_webview_window(CAPTURE_CONTROLS_WINDOW) {
            overlay.hide().map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
fn raster_is_solid_black(bytes: &[u8]) -> bool {
    let Ok(img) = image::load_from_memory(bytes) else {
        return false;
    };
    let rgb = img.to_rgb8();
    let (width, height) = rgb.dimensions();
    if width == 0 || height == 0 {
        return true;
    }
    let step = ((width as usize * height as usize) / 1024).max(1);
    rgb.pixels()
        .step_by(step)
        .all(|pixel| pixel.0[0] <= 8 && pixel.0[1] <= 8 && pixel.0[2] <= 8)
}

/// Capture the composed webview via Chromium DevTools `Page.captureScreenshot`.
/// Encrypted video is black in GDI/`drawImage`, but the compositor surface still
/// has pixels. Returns PNG bytes so the frontend can crop to the video frame.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn capture_webview_png(app: AppHandle) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    {
        let webview = main_video_webview(&app)?;
        let png = capture_webview_cdp(
            &webview,
            r#"{"format":"png","fromSurface":true,"captureBeyondViewport":false}"#.into(),
        )
        .await?;
        if png.len() < 24 {
            return Err("empty screenshot".into());
        }
        if raster_is_solid_black(&png) {
            return Err("black screenshot".into());
        }
        return Ok(png);
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("window capture is only implemented on Windows".into())
    }
}

/// Full-surface JPEG. Do not pass a CDP `clip`: Chromium applies that viewport
/// to the live window, which zooms/shrinks the playing video on every sample.
/// Always screenshots the `main` webview — never the invoking webview.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn capture_webview_jpeg(app: AppHandle, quality: Option<u8>) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    {
        let q = quality.unwrap_or(84).clamp(60, 100);
        let params = format!(
            r#"{{"format":"jpeg","quality":{q},"fromSurface":true,"captureBeyondViewport":false}}"#
        );
        let webview = main_video_webview(&app)?;
        let jpeg = capture_webview_cdp(&webview, params).await?;
        if jpeg.len() < 16 || !jpeg.starts_with(&[0xff, 0xd8, 0xff]) {
            return Err("empty screenshot".into());
        }
        if raster_is_solid_black(&jpeg) {
            return Err("black screenshot".into());
        }
        return Ok(jpeg);
    }
    #[cfg(not(windows))]
    {
        let _ = (app, quality);
        Err("window capture is only implemented on Windows".into())
    }
}

#[cfg(not(target_os = "android"))]
async fn crop_compositor_frame(
    jpeg: Vec<u8>,
    crop: Option<gif_capture::ViewCrop>,
    width: u32,
) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        gif_capture::crop_compositor_jpeg(&jpeg, crop.as_ref(), width)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Take the first usable frame from the same WebView2 compositor stream used by protected GIFs.
/// Unlike CapturePreview, this includes protected video pixels; unlike captureScreenshot, WebView2
/// delivers a bounded JPEG directly instead of serialising a full-resolution PNG/base64 response.
#[cfg(windows)]
async fn capture_webview_screencast_frame(
    app: &AppHandle,
    crop: Option<gif_capture::ViewCrop>,
    width: u32,
) -> Result<Vec<u8>, String> {
    use webview2_com::{
        take_pwstr, CallDevToolsProtocolMethodCompletedHandler,
        DevToolsProtocolEventReceivedEventHandler,
    };
    use windows::core::{HSTRING, PCWSTR, PWSTR};

    let webview = main_video_webview(app)?;
    let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(4);
    let hold = std::sync::Arc::new(std::sync::Mutex::new(None::<DrmGifScreencastHold>));
    let (view_width, view_height, video_width) = crop
        .map(|crop| (crop.view_width, crop.view_height, crop.width))
        .unwrap_or((16.0, 9.0, 16.0));
    let max_w = ((width as f64 * view_width / video_width).ceil() as u32).clamp(480, 1920);
    let max_h = ((max_w as f64 * view_height / view_width).ceil() as u32).clamp(270, 1200);

    webview
        .with_webview({
            let tx = tx.clone();
            let hold = hold.clone();
            move |pw| unsafe {
                let core = match pw.controller().CoreWebView2() {
                    Ok(core) => core,
                    Err(_) => return,
                };
                let name = HSTRING::from("Page.screencastFrame");
                let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(PCWSTR(name.as_ptr()))
                else {
                    return;
                };
                let core_ack = core.clone();
                let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        let Some(args) = args else {
                            return Ok(());
                        };
                        let mut json = PWSTR::null();
                        args.ParameterObjectAsJson(&mut json)?;
                        let parsed: serde_json::Value =
                            serde_json::from_str(&take_pwstr(json)).unwrap_or(serde_json::Value::Null);
                        let session_id = parsed
                            .get("sessionId")
                            .and_then(|value| value.as_u64())
                            .unwrap_or(0);
                        if let Some(data) = parsed.get("data").and_then(|value| value.as_str()) {
                            if let Ok(bytes) = data_encoding::BASE64.decode(data.as_bytes()) {
                                let _ = tx.try_send(bytes);
                            }
                        }
                        let ack = HSTRING::from("Page.screencastFrameAck");
                        let params = HSTRING::from(format!(r#"{{"sessionId":{session_id}}}"#));
                        let completed = CallDevToolsProtocolMethodCompletedHandler::create(
                            Box::new(|_, _| Ok(())),
                        );
                        let _ = core_ack.CallDevToolsProtocolMethod(
                            PCWSTR(ack.as_ptr()),
                            PCWSTR(params.as_ptr()),
                            &completed,
                        );
                        Ok(())
                    },
                ));
                let mut token = 0_i64;
                if receiver
                    .add_DevToolsProtocolEventReceived(&handler, &mut token)
                    .is_err()
                {
                    return;
                }
                let start = HSTRING::from("Page.startScreencast");
                let params = HSTRING::from(format!(
                    r#"{{"format":"jpeg","quality":92,"everyNthFrame":1,"maxWidth":{max_w},"maxHeight":{max_h},"maxFramesInFlight":2,"sendLastFrame":true}}"#
                ));
                let completed =
                    CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
                let _ = core.CallDevToolsProtocolMethod(
                    PCWSTR(start.as_ptr()),
                    PCWSTR(params.as_ptr()),
                    &completed,
                );
                *hold.lock().unwrap() = Some(DrmGifScreencastHold {
                    core,
                    receiver,
                    token,
                    _handler: handler,
                });
            }
        })
        .map_err(|error| error.to_string())?;
    drop(tx);

    let started = std::time::Instant::now();
    let mut result = Err("screencast screenshot timed out".to_string());
    while started.elapsed() < std::time::Duration::from_millis(900) {
        match tokio::time::timeout(std::time::Duration::from_millis(150), rx.recv()).await {
            Ok(Some(jpeg)) if jpeg.starts_with(&[0xff, 0xd8, 0xff]) => {
                if let Ok(frame) = crop_compositor_frame(jpeg, crop, width).await {
                    result = Ok(frame);
                    break;
                }
            }
            Ok(None) => break,
            _ => {}
        }
    }

    let _ = webview.with_webview({
        let hold = hold.clone();
        move |_| unsafe {
            if let Some(session) = hold.lock().unwrap().take() {
                let stop = HSTRING::from("Page.stopScreencast");
                let params = HSTRING::from("{}");
                let completed =
                    CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
                let _ = session.core.CallDevToolsProtocolMethod(
                    PCWSTR(stop.as_ptr()),
                    PCWSTR(params.as_ptr()),
                    &completed,
                );
                let _ = session
                    .receiver
                    .remove_DevToolsProtocolEventReceived(session.token);
            }
        }
    });
    result
}

/// Capture, crop, and persist the composed video surface in one native round trip. Protected
/// playback moves visible chrome to a separate controls-only window before entering here, so the
/// sampled main WebView contains only video and subtitles without making the controls unusable.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn capture_player_surface(
    app: AppHandle,
    capture: tauri::State<'_, DrmGifCapture>,
    view_width: Option<f64>,
    view_height: Option<f64>,
    crop_x: Option<f64>,
    crop_y: Option<f64>,
    crop_w: Option<f64>,
    crop_h: Option<f64>,
    width: Option<u32>,
) -> Result<String, String> {
    #[cfg(windows)]
    {
        let crop = gif_capture::ViewCrop::from_parts(
            view_width.unwrap_or(0.0),
            view_height.unwrap_or(0.0),
            crop_x.unwrap_or(0.0),
            crop_y.unwrap_or(0.0),
            crop_w.unwrap_or(0.0),
            crop_h.unwrap_or(0.0),
        );
        let width = width.unwrap_or(1920).clamp(160, 1920);
        let gif_running = capture
            .0
            .lock()
            .map_err(|error| error.to_string())?
            .is_some();
        // A second startScreencast would replace an active GIF stream. Outside that case, its
        // first frame is the fastest protected-pixel path and normally lands within one refresh.
        let streamed = if gif_running {
            Err("GIF screencast already active".into())
        } else {
            capture_webview_screencast_frame(&app, crop, width).await
        };
        let jpeg = match streamed {
            Ok(jpeg) => jpeg,
            Err(_) => {
                let webview = main_video_webview(&app)?;
                let params = r#"{"format":"jpeg","quality":92,"fromSurface":true,"captureBeyondViewport":false}"#;
                let jpeg = capture_webview_cdp(&webview, params.into()).await?;
                crop_compositor_frame(jpeg, crop, width).await?
            }
        };
        let dir = player_pictures_dir(&app)?;
        let path = write_next_shot(&dir, "jpg", &jpeg)?;
        return Ok(path.to_string_lossy().into_owned());
    }
    #[cfg(not(windows))]
    {
        let _ = (
            app,
            capture,
            view_width,
            view_height,
            crop_x,
            crop_y,
            crop_w,
            crop_h,
            width,
        );
        Err("window capture is only implemented on Windows".into())
    }
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn drm_gif_start(
    app: AppHandle,
    capture: tauri::State<'_, DrmGifCapture>,
    width: Option<u32>,
    max_frames: Option<u32>,
    fps: Option<f64>,
    view_width: Option<f64>,
    view_height: Option<f64>,
    crop_x: Option<f64>,
    crop_y: Option<f64>,
    crop_w: Option<f64>,
    crop_h: Option<f64>,
    max_seconds: Option<u32>,
) -> Result<(), String> {
    let mut slot = capture.0.lock().map_err(|e| e.to_string())?;
    if slot.is_some() {
        return Err("gif-already-recording".into());
    }
    let root = app
        .path()
        .app_cache_dir()
        .or_else(|_| app.path().temp_dir())
        .map_err(|e| e.to_string())?
        .join("drm-gif-capture");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let dir = root.join(format!("{}-{stamp}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let width = width.unwrap_or(720).clamp(160, 1920);
    let max_frames = max_frames.unwrap_or(308).clamp(8, 1200);
    let fps = fps.unwrap_or(24.0).clamp(8.0, 24.0);
    let crop = gif_capture::ViewCrop::from_parts(
        view_width.unwrap_or(0.0),
        view_height.unwrap_or(0.0),
        crop_x.unwrap_or(0.0),
        crop_y.unwrap_or(0.0),
        crop_w.unwrap_or(0.0),
        crop_h.unwrap_or(0.0),
    );
    let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let frames = std::sync::Arc::new(std::sync::atomic::AtomicU32::new(0));
    let encode_crop = std::sync::Arc::new(std::sync::Mutex::new(None));
    let max_seconds = max_seconds.unwrap_or(10).clamp(2, 30);
    let join = {
        let app = app.clone();
        let dir = dir.clone();
        let stop = stop.clone();
        let frames = frames.clone();
        let encode_crop = encode_crop.clone();
        Some(tauri::async_runtime::spawn(async move {
            drm_gif_capture_loop(
                app,
                dir,
                crop,
                width,
                max_frames,
                fps,
                max_seconds,
                stop,
                frames,
                encode_crop,
            )
            .await;
        }))
    };
    *slot = Some(DrmGifSession {
        dir,
        started: std::time::Instant::now(),
        frames,
        width,
        max_frames,
        fps,
        encode_crop,
        stop,
        join,
    });
    Ok(())
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn drm_gif_frame(capture: tauri::State<'_, DrmGifCapture>, jpeg: Vec<u8>) -> Result<(), String> {
    if jpeg.len() < 16 || jpeg.len() > 4 * MIB || !jpeg.starts_with(&[0xff, 0xd8, 0xff]) {
        return Err("invalid-gif-frame".into());
    }
    if raster_is_solid_black(&jpeg) {
        return Err("black-gif-frame".into());
    }
    let slot = capture.0.lock().map_err(|e| e.to_string())?;
    let session = slot.as_ref().ok_or("gif-not-recording")?;
    if session.frames.load(std::sync::atomic::Ordering::Relaxed) >= session.max_frames
        || session.started.elapsed() > std::time::Duration::from_secs(31)
    {
        return Err("gif-capture-limit".into());
    }
    let n = session
        .frames
        .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let path = session.dir.join(format!("f{n:05}.jpg"));
    std::fs::write(path, jpeg).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn drm_gif_abort(capture: tauri::State<'_, DrmGifCapture>) -> Result<(), String> {
    let session = capture.0.lock().map_err(|e| e.to_string())?.take();
    if let Some(mut session) = session {
        session
            .stop
            .store(true, std::sync::atomic::Ordering::Relaxed);
        let join = session.join.take();
        let dir = session.dir.clone();
        tauri::async_runtime::spawn(async move {
            if let Some(join) = join {
                let _ = join.await;
            }
            let _ = std::fs::remove_dir_all(dir);
        });
    }
    Ok(())
}

#[cfg(not(target_os = "android"))]
async fn drm_gif_capture_loop(
    app: AppHandle,
    dir: std::path::PathBuf,
    crop: Option<gif_capture::ViewCrop>,
    width: u32,
    max_frames: u32,
    fps: f64,
    max_seconds: u32,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    frames: std::sync::Arc<std::sync::atomic::AtomicU32>,
    encode_crop: std::sync::Arc<std::sync::Mutex<Option<(u32, u32, u32, u32)>>>,
) {
    let started = std::time::Instant::now();
    let limit = std::time::Duration::from_secs(max_seconds as u64 + 1);

    #[cfg(windows)]
    if drm_gif_screencast(
        &app,
        &dir,
        crop,
        width,
        max_frames,
        &stop,
        &frames,
        &encode_crop,
        limit,
    )
    .await
    .is_ok_and(|count| count > 0)
    {
        return;
    }

    // CapturePreview is fast for ordinary surfaces but protected renderers can return black after
    // a multi-second wait. If compositor streaming is unavailable or black, individual CDP
    // screenshots are the reliable fallback. Keep several requests in flight because WebView2
    // explicitly permits asynchronous CDP calls and may process them out of order.
    let params = r#"{"format":"jpeg","quality":72,"fromSurface":true,"captureBeyondViewport":false,"optimizeForSpeed":true}"#;
    const MAX_CAPTURE_REQUESTS: usize = 4;
    let cadence = std::time::Duration::from_secs_f64(1.0 / fps.clamp(8.0, 24.0));
    let mut next_sample_at = std::time::Instant::now();
    let mut issued = 0_u32;
    let mut next_request_to_write = 0_u32;
    let mut written = 0_u32;
    let mut pending = std::collections::BTreeMap::<u32, Option<Vec<u8>>>::new();
    // The queue is consumed only by the Windows fallback below. Keep its item type explicit so
    // non-Windows release builds do not have to infer it from a cfg-elided spawn call.
    let mut jobs = tokio::task::JoinSet::<(u32, Result<Vec<u8>, String>)>::new();

    let accept = |request_id: u32,
                  sample: Result<Vec<u8>, String>,
                  pending: &mut std::collections::BTreeMap<u32, Option<Vec<u8>>>,
                  next_request_to_write: &mut u32,
                  written: &mut u32| {
        pending.insert(request_id, sample.ok());
        while let Some(sample) = pending.remove(next_request_to_write) {
            if let Some(jpeg) = sample {
                let path = dir.join(format!("f{:05}.jpg", *written));
                if std::fs::write(path, jpeg).is_ok() {
                    *written += 1;
                    frames.store(*written, std::sync::atomic::Ordering::Relaxed);
                }
            }
            *next_request_to_write += 1;
        }
    };

    #[cfg(windows)]
    loop {
        while jobs.len() < MAX_CAPTURE_REQUESTS
            && issued < max_frames
            && !stop.load(std::sync::atomic::Ordering::Relaxed)
            && started.elapsed() < limit
        {
            let now = std::time::Instant::now();
            if now < next_sample_at {
                tokio::time::sleep(next_sample_at - now).await;
                continue;
            }
            let request_id = issued;
            issued += 1;
            next_sample_at += cadence;
            let app = app.clone();
            jobs.spawn(async move {
                let sample = async {
                    let webview = main_video_webview(&app)?;
                    let jpeg = capture_webview_cdp(&webview, params.into()).await?;
                    if jpeg.len() < 16 || !jpeg.starts_with(&[0xff, 0xd8, 0xff]) {
                        return Err("invalid GIF frame".into());
                    }
                    tauri::async_runtime::spawn_blocking(move || {
                        gif_capture::crop_compositor_jpeg(&jpeg, crop.as_ref(), width)
                    })
                    .await
                    .map_err(|error| error.to_string())?
                }
                .await;
                (request_id, sample)
            });
        }

        if jobs.is_empty() {
            break;
        }
        if let Some(Ok((request_id, sample))) = jobs.join_next().await {
            accept(
                request_id,
                sample,
                &mut pending,
                &mut next_request_to_write,
                &mut written,
            );
        }
        if (stop.load(std::sync::atomic::Ordering::Relaxed) || started.elapsed() >= limit)
            && jobs.is_empty()
        {
            break;
        }
    }

    #[cfg(not(windows))]
    let _ = (
        app,
        crop,
        width,
        max_frames,
        cadence,
        next_sample_at,
        issued,
        next_request_to_write,
        written,
        pending,
        jobs,
        accept,
        params,
        encode_crop,
    );
}

#[cfg(windows)]
struct DrmGifScreencastHold {
    core: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2,
    receiver: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2DevToolsProtocolEventReceiver,
    token: i64,
    _handler: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2DevToolsProtocolEventReceivedEventHandler,
}

// Touched only inside `with_webview` (the WebView2 UI thread).
#[cfg(windows)]
unsafe impl Send for DrmGifScreencastHold {}
#[cfg(windows)]
unsafe impl Sync for DrmGifScreencastHold {}

/// Stream compositor frames with `Page.startScreencast`. This avoids one full CDP command/JSON
/// response per frame and sustains the requested frame rate on composed protected playback.
#[cfg(windows)]
async fn drm_gif_screencast(
    app: &AppHandle,
    dir: &std::path::Path,
    crop: Option<gif_capture::ViewCrop>,
    width: u32,
    max_frames: u32,
    stop: &std::sync::Arc<std::sync::atomic::AtomicBool>,
    frames: &std::sync::Arc<std::sync::atomic::AtomicU32>,
    encode_crop: &std::sync::Arc<std::sync::Mutex<Option<(u32, u32, u32, u32)>>>,
    limit: std::time::Duration,
) -> Result<u32, String> {
    use webview2_com::{
        take_pwstr, CallDevToolsProtocolMethodCompletedHandler,
        DevToolsProtocolEventReceivedEventHandler,
    };
    use windows::core::{HSTRING, PCWSTR, PWSTR};

    let webview = main_video_webview(app)?;
    // A bounded queue keeps the GIF near-live if disk delivery briefly falls behind. Dropping an
    // old compositor frame is preferable to draining seconds of stale frames after recording stops.
    let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(8);
    let hold = std::sync::Arc::new(std::sync::Mutex::new(None::<DrmGifScreencastHold>));
    let (view_width, view_height, video_width) = crop
        .map(|crop| (crop.view_width, crop.view_height, crop.width))
        .unwrap_or((16.0, 9.0, 16.0));
    let max_w = ((width as f64 * view_width / video_width).ceil() as u32).clamp(480, 1920);
    let max_h = ((max_w as f64 * view_height / view_width).ceil() as u32).clamp(270, 1200);

    webview
        .with_webview({
            let tx = tx.clone();
            let hold = hold.clone();
            move |pw| unsafe {
                let core = match pw.controller().CoreWebView2() {
                    Ok(core) => core,
                    Err(_) => return,
                };
                let name = HSTRING::from("Page.screencastFrame");
                let Ok(receiver) = core.GetDevToolsProtocolEventReceiver(PCWSTR(name.as_ptr()))
                else {
                    return;
                };
                let core_ack = core.clone();
                let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(
                    move |_, args| {
                        let Some(args) = args else {
                            return Ok(());
                        };
                        let mut json = PWSTR::null();
                        args.ParameterObjectAsJson(&mut json)?;
                        let text = take_pwstr(json);
                        let parsed: serde_json::Value =
                            serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
                        let session_id = parsed
                            .get("sessionId")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0);
                        if let Some(data) = parsed.get("data").and_then(|v| v.as_str()) {
                            if let Ok(bytes) = data_encoding::BASE64.decode(data.as_bytes()) {
                                let _ = tx.try_send(bytes);
                            }
                        }
                        let ack = HSTRING::from("Page.screencastFrameAck");
                        let params = HSTRING::from(format!(r#"{{"sessionId":{session_id}}}"#));
                        let completed = CallDevToolsProtocolMethodCompletedHandler::create(
                            Box::new(|_, _| Ok(())),
                        );
                        let _ = core_ack.CallDevToolsProtocolMethod(
                            PCWSTR(ack.as_ptr()),
                            PCWSTR(params.as_ptr()),
                            &completed,
                        );
                        Ok(())
                    },
                ));
                let mut token = 0_i64;
                if receiver
                    .add_DevToolsProtocolEventReceived(&handler, &mut token)
                    .is_err()
                {
                    return;
                }
                let start = HSTRING::from("Page.startScreencast");
                let params = HSTRING::from(format!(
                    r#"{{"format":"jpeg","quality":72,"everyNthFrame":1,"maxWidth":{max_w},"maxHeight":{max_h},"maxFramesInFlight":4,"sendLastFrame":true}}"#
                ));
                let completed =
                    CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
                let _ = core.CallDevToolsProtocolMethod(
                    PCWSTR(start.as_ptr()),
                    PCWSTR(params.as_ptr()),
                    &completed,
                );
                *hold.lock().unwrap() = Some(DrmGifScreencastHold {
                    core,
                    receiver,
                    token,
                    _handler: handler,
                });
            }
        })
        .map_err(|e| e.to_string())?;

    let started = std::time::Instant::now();
    let mut written = 0_u32;
    while !stop.load(std::sync::atomic::Ordering::Relaxed)
        && written < max_frames
        && started.elapsed() < limit
    {
        // Some WebView2 versions expose the event but return black protected frames. Detect that
        // quickly enough to leave useful recording time for the screenshot fallback below.
        if written == 0 && started.elapsed() >= std::time::Duration::from_secs(2) {
            break;
        }
        match tokio::time::timeout(std::time::Duration::from_millis(250), rx.recv()).await {
            Ok(Some(jpeg)) => {
                if jpeg.len() < 16 || !jpeg.starts_with(&[0xff, 0xd8, 0xff]) {
                    continue;
                }
                if written == 0 {
                    let first = jpeg.clone();
                    let layout = tauri::async_runtime::spawn_blocking(move || {
                        gif_capture::inspect_compositor_jpeg(&first, crop.as_ref())
                    })
                    .await
                    .map_err(|error| error.to_string())?;
                    let Ok(layout) = layout else {
                        continue;
                    };
                    *encode_crop.lock().map_err(|error| error.to_string())? = layout;
                }
                if std::fs::write(dir.join(format!("f{written:05}.jpg")), jpeg).is_ok() {
                    written += 1;
                    frames.store(written, std::sync::atomic::Ordering::Relaxed);
                }
            }
            Ok(None) => break,
            Err(_) => {}
        }
    }

    let _ = webview.with_webview({
        let hold = hold.clone();
        move |_| unsafe {
            if let Some(session) = hold.lock().unwrap().take() {
                let stop_m = HSTRING::from("Page.stopScreencast");
                let params = HSTRING::from("{}");
                let completed =
                    CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
                let _ = session.core.CallDevToolsProtocolMethod(
                    PCWSTR(stop_m.as_ptr()),
                    PCWSTR(params.as_ptr()),
                    &completed,
                );
                let _ = session
                    .receiver
                    .remove_DevToolsProtocolEventReceived(session.token);
            }
        }
    });
    let count = written;
    if count == 0 {
        Err("screencast produced no usable frames".into())
    } else {
        Ok(count)
    }
}

#[cfg(windows)]
async fn capture_webview_cdp(webview: &tauri::Webview, params: String) -> Result<Vec<u8>, String> {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::{HSTRING, PCWSTR};
    let (tx, rx) = tokio::sync::oneshot::channel::<Result<String, String>>();
    let slot = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    let wv = webview.with_webview({
        let slot = slot.clone();
        move |pw| unsafe {
            let fail = |msg: String| {
                if let Some(t) = slot.lock().unwrap().take() {
                    let _ = t.send(Err(msg));
                }
            };
            let core = match pw.controller().CoreWebView2() {
                Ok(c) => c,
                Err(e) => return fail(e.to_string()),
            };
            let method = HSTRING::from("Page.captureScreenshot");
            let params_h = HSTRING::from(params.as_str());
            let slot_ok = slot.clone();
            let handler =
                CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |hr, json| {
                    let send = |v: Result<String, String>| {
                        if let Some(t) = slot_ok.lock().unwrap().take() {
                            let _ = t.send(v);
                        }
                    };
                    if let Err(e) = hr {
                        send(Err(format!("CDP screenshot failed: {e}")));
                        return Ok(());
                    }
                    send(Ok(json));
                    Ok(())
                }));
            if core
                .CallDevToolsProtocolMethod(
                    PCWSTR(method.as_ptr()),
                    PCWSTR(params_h.as_ptr()),
                    &handler,
                )
                .is_err()
            {
                fail("CallDevToolsProtocolMethod failed".into());
            }
        }
    });
    wv.map_err(|e| e.to_string())?;
    let json = tokio::time::timeout(std::time::Duration::from_secs(8), rx)
        .await
        .map_err(|_| "screenshot timed out".to_string())?
        .map_err(|_| "screenshot cancelled".to_string())??;
    let parsed: serde_json::Value = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    let b64 = parsed
        .get("data")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "screenshot missing data".to_string())?;
    data_encoding::BASE64
        .decode(b64.as_bytes())
        .map_err(|e| e.to_string())
}

/// Begin GIF recording by taking frames from the active libmpv core. Unlike
/// segment capture, this never asks ffmpeg to reopen the media source.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_gif_start(
    app: AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
    include_subtitles: bool,
    fps: Option<f64>,
    width: Option<u32>,
    max_seconds: Option<u32>,
) -> Result<(), String> {
    let root = app
        .path()
        .app_cache_dir()
        .or_else(|_| app.path().temp_dir())
        .map_err(|e| e.to_string())?
        .join("gif-capture");
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    player.gif_start(
        root.join(format!("{}-{stamp}", std::process::id())),
        include_subtitles,
        fps,
        width,
        max_seconds,
    )
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_gif_abort(player: tauri::State<'_, player::PlayerHandle>) -> Result<(), String> {
    player.gif_abort()
}

#[cfg(not(target_os = "android"))]
fn capture_ffmpeg_executable(_app: &AppHandle) -> std::path::PathBuf {
    if let Some(configured) = std::env::var_os("IZUMI_FFMPEG_PATH") {
        return configured.into();
    }
    #[cfg(target_os = "macos")]
    if let Ok(resources) = _app.path().resource_dir() {
        // Release builds place the relocatable executable directly in Contents/Resources. Finder
        // launches GUI apps without Homebrew's shell PATH, so probing bare `ffmpeg` first would
        // incorrectly report it missing even though Izumi ships its own encoder.
        let bundled = resources.join("ffmpeg");
        if bundled.is_file() {
            return bundled;
        }
    }
    "ffmpeg".into()
}

#[cfg(not(target_os = "android"))]
fn gif_frames_ffmpeg(
    executable: &std::path::Path,
    input: &std::path::Path,
    palette: Option<&std::path::Path>,
    output: &std::path::Path,
    fps: f64,
    width: u32,
    crop: Option<(u32, u32, u32, u32)>,
    palette_pass: bool,
) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(executable);
    command
        .kill_on_drop(true)
        .arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-y")
        .arg("-framerate")
        .arg(format!("{fps:.3}"))
        .arg("-i")
        .arg(input);
    let scale = if let Some((x, y, crop_width, crop_height)) = crop {
        format!("crop={crop_width}:{crop_height}:{x}:{y},scale={width}:-2:flags=lanczos")
    } else {
        format!("scale={width}:-2:flags=lanczos")
    };
    if palette_pass {
        command
            .arg("-vf")
            .arg(format!("{scale},palettegen=stats_mode=full"))
            .arg("-frames:v")
            .arg("1")
            .arg(output);
    } else if let Some(palette) = palette {
        command
            .arg("-i")
            .arg(palette)
            .arg("-lavfi")
            .arg(format!("{scale}[x];[x][1:v]paletteuse=dither=sierra2_4a"))
            .arg("-loop")
            .arg("0")
            .arg(output);
    } else {
        // The captured JPEGs have a conventional pixel format, but keep a
        // palette-free encoder as a last resort for unusual ffmpeg builds.
        command
            .arg("-vf")
            .arg(format!("{scale},format=rgb8"))
            .arg("-loop")
            .arg("0")
            .arg(output);
    }
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000 | 0x0000_4000);
    command
}

#[cfg(not(target_os = "android"))]
async fn encode_gif_frames(app: &AppHandle, frames: &player::GifFrames) -> Result<String, String> {
    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(&frames.dir)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| {
            path.extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("jpg"))
        })
        .collect();
    files.sort();
    if files.is_empty() {
        return Err("gif-no-frames".into());
    }
    // A tap-length recording often has a single compositor frame. ffmpeg's image2
    // demuxer still wants a 2-frame sequence, so duplicate the still.
    if files.len() == 1 {
        let name = files[0]
            .file_stem()
            .and_then(|stem| stem.to_str())
            .unwrap_or("f00000");
        let index = name.trim_start_matches('f').parse::<u32>().unwrap_or(0);
        let duplicate = frames
            .dir
            .join(format!("f{:05}.jpg", index.saturating_add(1)));
        std::fs::copy(&files[0], &duplicate).map_err(|e| e.to_string())?;
        files.push(duplicate);
    }

    let fps = gif_playback::gif_playback_fps(files.len(), frames.captured_ms, frames.fps);
    let dir = app
        .path()
        .picture_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?
        .join("izumi");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let output = dir.join(format!("izumi-gif-{stamp}.gif"));
    let input = frames.dir.join("f%05d.jpg");
    let palette = frames.dir.join("palette.png");

    let width = frames.width.clamp(160, 1920);
    let executable = capture_ffmpeg_executable(app);
    let mut palette_command = gif_frames_ffmpeg(
        &executable,
        &input,
        None,
        &palette,
        fps,
        width,
        frames.crop,
        true,
    );
    let palette_result = run_capture_ffmpeg(&mut palette_command, 90).await;
    if matches!(&palette_result, Err(error) if error == "ffmpeg-unavailable") {
        return Err("ffmpeg-unavailable".into());
    }

    if matches!(&palette_result, Ok(result) if result.status.success()) {
        let mut gif_command = gif_frames_ffmpeg(
            &executable,
            &input,
            Some(&palette),
            &output,
            fps,
            width,
            frames.crop,
            false,
        );
        match run_capture_ffmpeg(&mut gif_command, 90).await {
            Ok(result) if result.status.success() => {
                return Ok(output.to_string_lossy().into_owned());
            }
            Err(error) if error == "ffmpeg-unavailable" => return Err(error),
            failed => eprintln!(
                "[capture] local palette GIF failed, retrying direct encoder: {}",
                match failed {
                    Ok(result) => capture_failure(&result),
                    Err(error) => error,
                }
            ),
        }
    } else {
        eprintln!(
            "[capture] local GIF palette generation failed, retrying direct encoder: {}",
            match palette_result {
                Ok(result) => capture_failure(&result),
                Err(error) => error,
            }
        );
    }

    let _ = std::fs::remove_file(&output);
    let mut fallback = gif_frames_ffmpeg(
        &executable,
        &input,
        None,
        &output,
        fps,
        width,
        frames.crop,
        false,
    );
    let result = run_capture_ffmpeg(&mut fallback, 90).await?;
    if !result.status.success() {
        let _ = std::fs::remove_file(&output);
        return Err(capture_failure(&result));
    }
    Ok(output.to_string_lossy().into_owned())
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn player_gif_stop(
    app: AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<String, String> {
    let frames = player.gif_stop()?;
    let result = encode_gif_frames(&app, &frames).await;
    let _ = std::fs::remove_dir_all(&frames.dir);
    result
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn drm_gif_stop(
    app: AppHandle,
    capture: tauri::State<'_, DrmGifCapture>,
) -> Result<(), String> {
    let mut session = capture
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .take()
        .ok_or("gif-not-recording")?;
    session
        .stop
        .store(true, std::sync::atomic::Ordering::Relaxed);
    let captured_ms = session.started.elapsed().as_millis() as u64;
    let join = session.join.take();
    let captured = session.frames;
    // Drain the one compositor read that may already be in flight before the frontend restores
    // the main WebView's chrome. Encoding remains detached below; this short join only guarantees
    // the final sampled frame obeys the video-only capture contract.
    if let Some(join) = join {
        let _ = join.await;
    }
    let count = captured.load(std::sync::atomic::Ordering::Relaxed);
    let crop = *session
        .encode_crop
        .lock()
        .map_err(|error| error.to_string())?;
    let frames = player::GifFrames {
        dir: session.dir,
        captured_ms,
        width: session.width,
        fps: session.fps,
        crop,
    };
    tauri::async_runtime::spawn(async move {
        eprintln!("[gif] compositor frames={count} in {captured_ms}ms");
        let result = if count == 0 {
            Err("gif-no-frames".into())
        } else {
            encode_gif_frames(&app, &frames).await
        };
        let _ = std::fs::remove_dir_all(&frames.dir);
        let payload = match result {
            Ok(_) => GifSaveComplete {
                ok: true,
                error: None,
            },
            Err(error) => GifSaveComplete {
                ok: false,
                error: Some(error),
            },
        };
        let _ = app.emit("player-gif-save-complete", payload);
    });
    Ok(())
}

/// Encode a bounded segment of the current source as GIF or MP4 using the user's local ffmpeg.
/// The frontend supplies timestamps from the live player; output always stays in Pictures/izumi.
#[cfg(not(target_os = "android"))]
fn capture_ffmpeg_command(
    executable: &std::path::Path,
    source: &str,
    headers: &str,
    output: &std::path::Path,
    kind: &str,
    start: f64,
    duration: f64,
    fps: f64,
    width: u32,
    palette: bool,
) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(executable);
    command
        .kill_on_drop(true)
        .arg("-hide_banner")
        .arg("-loglevel")
        .arg("error")
        .arg("-y");
    if !headers.is_empty() {
        command.arg("-headers").arg(headers.replace(',', "\r\n"));
    }
    command
        .arg("-ss")
        .arg(format!("{start:.3}"))
        .arg("-i")
        .arg(source)
        // Output `-t` is only a safety net for GIFs. `palettegen` buffers until its INPUT reaches
        // EOF, so the filter's `trim` below is what prevents it scanning the rest of an episode.
        .arg("-t")
        .arg(format!("{duration:.3}"));
    if kind == "gif" {
        let sample_fps = fps.clamp(8.0, 24.0);
        let sample_width = width.clamp(160, 1920);
        if palette {
            command.arg("-filter_complex").arg(format!(
                "[0:v]trim=duration={duration:.3},setpts=PTS-STARTPTS,\
                 fps={sample_fps:.3},scale={sample_width}:-2:flags=lanczos,split[s0][s1];\
                 [s0]palettegen=stats_mode=full[p];\
                 [s1][p]paletteuse=dither=sierra2_4a"
            ));
        } else {
            // Odd source pixel formats can reject the two-branch palette graph. The direct GIF
            // encoder is larger but more permissive, so use it as an automatic second attempt.
            command.arg("-vf").arg(format!(
                "trim=duration={duration:.3},setpts=PTS-STARTPTS,\
                 fps={sample_fps:.3},scale={sample_width}:-2:flags=lanczos,format=rgb8"
            ));
        }
        command.arg("-an");
    } else {
        command
            .arg("-c:v")
            .arg("libx264")
            .arg("-preset")
            .arg("veryfast")
            .arg("-crf")
            .arg("20")
            .arg("-c:a")
            .arg("aac")
            .arg("-movflags")
            .arg("+faststart");
    }
    command.arg(output);
    command
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000 | 0x0000_4000);
    command
}

#[cfg(not(target_os = "android"))]
async fn run_capture_ffmpeg(
    command: &mut tokio::process::Command,
    timeout_secs: u64,
) -> Result<std::process::Output, String> {
    tokio::time::timeout(
        std::time::Duration::from_secs(timeout_secs),
        command.output(),
    )
    .await
    .map_err(|_| "capture-timeout".to_string())?
    .map_err(|_| "ffmpeg-unavailable".to_string())
}

#[cfg(not(target_os = "android"))]
fn capture_failure(output: &std::process::Output) -> String {
    // A child the kernel refused to run exits with a signal and no stderr — macOS kills a binary
    // whose ad-hoc signature was invalidated after signing. Surface it as the same actionable
    // error as a missing encoder instead of a generic failure.
    if output.status.code().is_none() {
        return "ffmpeg-unavailable".into();
    }
    let error = String::from_utf8_lossy(&output.stderr);
    format!(
        "capture-failed: {}",
        error
            .lines()
            .rev()
            .find(|line| !line.trim().is_empty())
            .unwrap_or("ffmpeg error")
    )
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn player_capture_segment(
    app: AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
    kind: String,
    start_sec: f64,
    end_sec: f64,
    fps: Option<f64>,
    width: Option<u32>,
) -> Result<String, String> {
    if kind != "gif" && kind != "clip" {
        return Err("unsupported-capture-kind".into());
    }
    if !start_sec.is_finite() || !end_sec.is_finite() || end_sec <= start_sec {
        return Err("invalid-capture-range".into());
    }
    let max_duration = if kind == "gif" { 30.0 } else { 60.0 };
    let duration = (end_sec - start_sec).min(max_duration);
    let start = (end_sec - duration).max(0.0);
    let source = player.get_property("path")?;
    if source.is_empty() {
        return Err("no-player-source".into());
    }
    // Protected media is decrypted in memory only; it is never re-encoded into a file.
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    if widevine::is_protected_url(&source) {
        return Err("protected-capture-unavailable".into());
    }
    let headers = player
        .get_property("http-header-fields")
        .unwrap_or_default();
    let dir = app
        .path()
        .picture_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?
        .join("izumi");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let output = dir.join(format!(
        "izumi-{kind}-{stamp}.{}",
        if kind == "gif" { "gif" } else { "mp4" }
    ));
    let sample_fps = if kind == "gif" {
        fps.unwrap_or_else(|| gif_capture::gif_file_sample_fps(duration))
    } else {
        fps.unwrap_or(12.0)
    };
    let sample_width = width.unwrap_or(720);
    let executable = capture_ffmpeg_executable(&app);

    let mut primary = capture_ffmpeg_command(
        &executable,
        &source,
        &headers,
        &output,
        &kind,
        start,
        duration,
        sample_fps,
        sample_width,
        true,
    );
    let first = run_capture_ffmpeg(&mut primary, if kind == "gif" { 90 } else { 180 }).await;
    let result = match first {
        Ok(result) if result.status.success() => result,
        Err(error) if error == "ffmpeg-unavailable" => return Err(error),
        failed if kind == "gif" => {
            let _ = std::fs::remove_file(&output);
            eprintln!(
                "[capture] palette GIF failed, retrying direct encoder: {}",
                match &failed {
                    Ok(output) => capture_failure(output),
                    Err(error) => error.clone(),
                }
            );
            let mut fallback = capture_ffmpeg_command(
                &executable,
                &source,
                &headers,
                &output,
                &kind,
                start,
                duration,
                sample_fps,
                sample_width,
                false,
            );
            run_capture_ffmpeg(&mut fallback, 90).await?
        }
        Ok(result) => return Err(capture_failure(&result)),
        Err(error) => return Err(error),
    };
    if !result.status.success() {
        let _ = std::fs::remove_file(&output);
        return Err(capture_failure(&result));
    }
    Ok(output.to_string_lossy().into_owned())
}

/// Toggle the MAIN window between windowed and fullscreen — the player is embedded
/// here, so this is the video's fullscreen. Returns the NEW state so the UI hides
/// the sidebar/titlebar chrome for edge-to-edge video.
///
/// Uses Tauri/tao's NATIVE `set_fullscreen`. Now that the window is OPAQUE (not a
/// layered transparent window), tao's borderless fullscreen covers the monitor and
/// hides the taskbar correctly, and tao owns the save/restore state — no fragile
/// manual Win32 style/topmost bookkeeping (which corrupted across repeat toggles).
/// `is_fullscreen()` is the single source of truth, so the UI flag can't desync.
///
/// EXCEPT: we un-maximize before entering (and re-maximize on exit) to dodge the
/// maximized→fullscreen offset bug — see [`FsWasMax`].
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_toggle_fullscreen(
    app: AppHandle,
    wasmax: tauri::State<'_, FsWasMax>,
) -> Result<bool, String> {
    let w = app.get_webview_window("main").ok_or("no main window")?;
    let target = !w.is_fullscreen().map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    player::macos_embed::set_layout_fullscreen(target);
    if target {
        let maxed = w.is_maximized().unwrap_or(false);
        *wasmax.0.lock().map_err(|e| e.to_string())? = maxed;
        if maxed {
            let _ = w.unmaximize();
        }
        w.set_fullscreen(true).map_err(|e| e.to_string())?;
    } else {
        w.set_fullscreen(false).map_err(|e| e.to_string())?;
        if *wasmax.0.lock().map_err(|e| e.to_string())? {
            let _ = w.maximize();
        }
    }
    // mpv's child doesn't auto-track the resize under tao — refit it.
    #[cfg(windows)]
    resize_mpv_child(w.hwnd().map_err(|e| e.to_string())?.0 as isize);
    #[cfg(target_os = "macos")]
    player::macos_embed::sync_after_chrome_change(&w);
    Ok(target)
}

/// Force the main window back to windowed (used when closing the player, so browse
/// never gets stuck fullscreen). No-op if already windowed. Re-maximizes if the
/// window was maximized before it went fullscreen.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_exit_fullscreen(
    app: AppHandle,
    wasmax: tauri::State<'_, FsWasMax>,
) -> Result<(), String> {
    let w = app.get_webview_window("main").ok_or("no main window")?;
    if w.is_fullscreen().map_err(|e| e.to_string())? {
        #[cfg(target_os = "macos")]
        player::macos_embed::set_layout_fullscreen(false);
        w.set_fullscreen(false).map_err(|e| e.to_string())?;
        if *wasmax.0.lock().map_err(|e| e.to_string())? {
            let _ = w.maximize();
        }
        #[cfg(windows)]
        resize_mpv_child(w.hwnd().map_err(|e| e.to_string())?.0 as isize);
        #[cfg(target_os = "macos")]
        player::macos_embed::sync_after_chrome_change(&w);
    }
    Ok(())
}

/// Turn the existing main/player window into a compact always-on-top miniplayer. Keeping the same
/// window is intentional: mpv remains embedded in its original native parent, so switching PiP
/// never reloads the file, loses decoder state, or starts a second stream.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_toggle_pip(
    app: AppHandle,
    state: tauri::State<'_, PipWindowState>,
) -> Result<bool, String> {
    #[cfg(target_os = "linux")]
    if std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some() {
        return Err("Picture-in-picture is unavailable in Steam Deck Game mode.".into());
    }

    let window = app.get_webview_window("main").ok_or("no main window")?;
    let mut saved = state.0.lock().map_err(|_| "PiP state lock poisoned")?;
    if let Some(snapshot) = saved.take() {
        window
            .set_always_on_top(false)
            .map_err(|error| error.to_string())?;
        // Back to the browse window's minimum while the window is still miniplayer-sized: tao
        // re-applies the current size when the minimum changes, which would disturb a maximized
        // window if this ran after `maximize`.
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(MAIN_MIN_SIZE.0, MAIN_MIN_SIZE.1)));
        if snapshot.maximized {
            window.maximize().map_err(|error| error.to_string())?;
        } else {
            window
                .set_size(snapshot.size)
                .map_err(|error| error.to_string())?;
            window
                .set_position(snapshot.position)
                .map_err(|error| error.to_string())?;
        }
        return Ok(false);
    }

    let snapshot = PipSnapshot {
        position: window.outer_position().map_err(|error| error.to_string())?,
        size: window.inner_size().map_err(|error| error.to_string())?,
        maximized: window.is_maximized().unwrap_or(false),
    };
    if window.is_fullscreen().unwrap_or(false) {
        window
            .set_fullscreen(false)
            .map_err(|error| error.to_string())?;
    }
    if snapshot.maximized {
        window.unmaximize().map_err(|error| error.to_string())?;
    }
    // The browse window's 900×560 minimum would otherwise stay the OS minimum for the user's resize
    // drags: `set_size` below goes under it, but the first drag on a miniplayer edge snapped the
    // window straight back up to 900×560.
    let _ = window.set_min_size(Some(tauri::LogicalSize::new(PIP_MIN_SIZE.0, PIP_MIN_SIZE.1)));
    window
        .set_size(tauri::LogicalSize::new(480.0, 300.0))
        .map_err(|error| error.to_string())?;
    window
        .set_always_on_top(true)
        .map_err(|error| error.to_string())?;

    // Dock inside the current monitor's lower-right corner. Physical coordinates account for a
    // mixed-DPI desktop; a small margin leaves the OS resize edge reachable.
    if let Some(monitor) = window
        .current_monitor()
        .map_err(|error| error.to_string())?
    {
        let pip = window.outer_size().map_err(|error| error.to_string())?;
        let bounds = monitor.size();
        let origin = monitor.position();
        let x = origin.x + bounds.width.saturating_sub(pip.width + 16) as i32;
        let y = origin.y + bounds.height.saturating_sub(pip.height + 48) as i32;
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }
    *saved = Some(snapshot);
    Ok(true)
}

/// Run an mpv command on behalf of the on-screen controls (e.g. `cycle pause`,
/// `seek 10`, `set volume 80`). `args` are the mpv command arguments.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_command(
    name: String,
    args: Vec<String>,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<(), String> {
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    player.command_from_ui(&name, &arg_refs)
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_play(
    url: String,
    start_seconds: Option<f64>,
    app: tauri::AppHandle,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<(), String> {
    player.play_own_window(&url, app, start_seconds)
}

/// Play `url` embedded inside the Tauri app window: mpv renders into the host
/// window's native handle, and the (transparent) webview UI composites on top.
///
/// On Windows, `window.hwnd()` yields a `windows::Win32::Foundation::HWND`, a
/// tuple struct wrapping a `*mut c_void`. We read its public `.0` pointer and
/// widen it to `i64` (`isize` first, so the cast is portable), which is exactly
/// the `wid` value mpv expects.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn player_play_embedded(
    url: String,
    start_seconds: Option<f64>,
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    player: tauri::State<'_, player::PlayerHandle>,
) -> Result<(), String> {
    // Windows: embed mpv into the host window's HWND. Other platforms aren't ported
    // yet, so wid=0 lets mpv open its own window (mirrors player_play_embedded_pos).
    #[cfg(windows)]
    let wid: i64 = window.hwnd().map_err(|e| e.to_string())?.0 as isize as i64;
    #[cfg(not(windows))]
    let wid: i64 = {
        let _ = &window;
        0
    };
    player.play_embedded(
        &url,
        wid,
        app,
        start_seconds,
        true,
        None,
        None,
        None,
        None,
        None,
        None,
    )
}

/// Capture the provider's redirect in a dedicated in-app login window.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn oauth_capture(
    app: tauri::AppHandle,
    auth_url: String,
    redirect_prefix: String,
) -> Result<String, String> {
    oauth::capture(&app, &auth_url, &redirect_prefix).await
}

/// Read ALL cookies for `uri` from the WebView2 cookie store (all app webviews share one store) and
/// return them as a `name=value; …` Cookie header. httpOnly + SameSite=lax cookies (discussanime's
/// Better-Auth session token, its `da_session` bridge, …) are invisible to JS and never sent
/// cross-site, so the native CookieManager is the only way to reach them for an authenticated POST.
/// We send the WHOLE jar (not one cookie) so whichever auth cookie the server wants is present. Times
/// out to "" so a missing async callback can't hang the caller. Windows uses the WebView2 API
/// directly (Tauri's own reader deadlocks there); other desktops go through Tauri's `cookies_for_url`.
#[cfg(windows)]
async fn read_cookies(window: tauri::WebviewWindow, uri: String) -> String {
    use webview2_com::GetCookiesCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2CookieList, ICoreWebView2_2};
    use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
    let (tx, rx) = tokio::sync::oneshot::channel::<String>();
    let slot = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
    let slot_err = slot.clone();
    let wv = window.with_webview(move |pw| unsafe {
        let fail =
            |s: &std::sync::Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<String>>>>| {
                if let Some(t) = s.lock().unwrap().take() {
                    let _ = t.send(String::new());
                }
            };
        let core = match pw.controller().CoreWebView2() {
            Ok(c) => c,
            Err(_) => return fail(&slot_err),
        };
        let cm = match core
            .cast::<ICoreWebView2_2>()
            .and_then(|w2| w2.CookieManager())
        {
            Ok(c) => c,
            Err(_) => return fail(&slot_err),
        };
        let uri_h = HSTRING::from(uri);
        let slot_ok = slot_err.clone();
        let handler = GetCookiesCompletedHandler::create(Box::new(
            move |_hr, list: Option<ICoreWebView2CookieList>| {
                let mut pairs: Vec<String> = Vec::new();
                if let Some(list) = list {
                    let mut count: u32 = 0;
                    if list.Count(&mut count).is_ok() {
                        for i in 0..count {
                            if let Ok(cookie) = list.GetValueAtIndex(i) {
                                let mut np = PWSTR::null();
                                let nm = if cookie.Name(&mut np).is_ok() && !np.is_null() {
                                    np.to_string().unwrap_or_default()
                                } else {
                                    String::new()
                                };
                                let mut vp = PWSTR::null();
                                let vl = if cookie.Value(&mut vp).is_ok() && !vp.is_null() {
                                    vp.to_string().unwrap_or_default()
                                } else {
                                    String::new()
                                };
                                if !nm.is_empty() {
                                    pairs.push(format!("{nm}={vl}"));
                                }
                            }
                        }
                    }
                }
                if let Some(t) = slot_ok.lock().unwrap().take() {
                    let _ = t.send(pairs.join("; "));
                }
                Ok(())
            },
        ));
        if cm.GetCookies(PCWSTR(uri_h.as_ptr()), &handler).is_err() {
            fail(&slot_err);
        }
    });
    if wv.is_err() {
        return String::new();
    }
    match tokio::time::timeout(std::time::Duration::from_secs(6), rx).await {
        Ok(Ok(v)) => v,
        _ => String::new(),
    }
}

/// Linux/macOS cookie read. WebKitGTK has no public "give me the header" call, but Tauri exposes the
/// webview cookie store via `cookies_for_url` (wry drives WebKit's cookie manager, so httpOnly cookies
/// come through — same reason we need the native path at all). Two hazards it works around: the wry
/// implementation pumps the GTK main loop inside the runtime's event loop, so it must be dispatched
/// from a NON-main thread (hence `spawn_blocking`, never an inline call on this task), and it blocks
/// its caller with no internal timeout, so a wedged read is capped here instead of hanging a reaction.
#[cfg(not(any(windows, target_os = "android")))]
async fn read_cookies(window: tauri::WebviewWindow, uri: String) -> String {
    let Ok(url) = uri.parse::<tauri::Url>() else {
        return String::new();
    };
    let read = tauri::async_runtime::spawn_blocking(move || match window.cookies_for_url(url) {
        Ok(cookies) => cookies
            .iter()
            .map(|c| format!("{}={}", c.name(), c.value()))
            .collect::<Vec<_>>()
            .join("; "),
        Err(e) => {
            eprintln!("[cookies] read failed: {e}");
            String::new()
        }
    });
    match tokio::time::timeout(std::time::Duration::from_secs(6), read).await {
        Ok(Ok(v)) => v,
        _ => String::new(),
    }
}

#[cfg(target_os = "android")]
async fn read_cookies(_window: tauri::WebviewWindow, _uri: String) -> String {
    String::new()
}

/// True if a cookie header carries a live discussanime session — the Better-Auth `…session_token`
/// (name is `{prefix}.session_token`, possibly `__Secure-`-prefixed). We deliberately do NOT count the
/// `da_session` bridge: on a Better-Auth site it can linger after the real session is gone, and posting
/// it alone 401s — treating it as "signed in" would loop forever instead of prompting a fresh login.
fn has_auth_cookie(header: &str) -> bool {
    header.contains("session_token=") && !header.contains("session_token=;")
}

#[derive(serde::Serialize)]
struct ReactReply {
    ok: bool,
    #[serde(rename = "needsLogin")]
    needs_login: bool,
    counts: Option<serde_json::Value>,
}

// Captured discussanime cookie header (the whole jar). The per-call WebView2 read is async + a little
// racy, so once we get an authed jar we cache it and reuse it — cleared on a 401 (stale) so the next
// reaction re-reads / re-triggers login.
static DA_COOKIES: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Best-effort discussanime cookie header: the cached jar if present, else a live read (cached only
/// when it carries an auth cookie).
async fn da_cookies(window: tauri::WebviewWindow, base: &str) -> String {
    if let Some(v) = DA_COOKIES.lock().unwrap().clone() {
        return v;
    }
    let v = read_cookies(window, format!("{base}/")).await;
    if has_auth_cookie(&v) {
        *DA_COOKIES.lock().unwrap() = Some(v.clone());
    }
    v
}

/// Build the forum reaction URL from untrusted frame input. Besides preventing a reaction message
/// from turning the native client into an arbitrary URL fetcher, using URL path segments correctly
/// escapes identifiers that contain characters such as `/`, `?`, or `#`.
#[cfg(not(target_os = "android"))]
fn da_reaction_url(base: &str, identifier: &str) -> Result<url::Url, String> {
    if identifier.is_empty() || identifier.len() > 256 {
        return Err("invalid DiscussAnime reaction identifier".into());
    }
    let mut url = url::Url::parse(base.trim()).map_err(|_| "invalid DiscussAnime reaction base")?;
    let host = url.host_str().unwrap_or_default();
    if url.scheme() != "https"
        || !(host == "discussanime.moe" || host.ends_with(".discussanime.moe"))
    {
        return Err("invalid DiscussAnime reaction base".into());
    }
    url.set_query(None);
    url.set_fragment(None);
    let mut path = url
        .path_segments_mut()
        .map_err(|_| "invalid DiscussAnime reaction base")?;
    path.clear()
        .push("api")
        .push("threads")
        .push("by-identifier")
        .push(identifier)
        .push("reaction");
    drop(path);
    Ok(url)
}

#[cfg(not(target_os = "android"))]
fn da_reaction_request(
    client: &reqwest::Client,
    url: &url::Url,
    cookie: &str,
    post_body: Option<&str>,
) -> reqwest::RequestBuilder {
    let mut request = if let Some(body) = post_body {
        client
            .post(url.clone())
            .header("content-type", "application/json")
            .header("origin", url.origin().ascii_serialization())
            .body(body.to_owned())
    } else {
        client.get(url.clone())
    };
    if !cookie.is_empty() {
        request = request.header("cookie", cookie);
    }
    request.header("accept", "application/json")
}

#[cfg(not(target_os = "android"))]
fn reqwest_error_chain(error: &reqwest::Error) -> String {
    let mut message = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(cause) = source {
        message.push_str(": ");
        message.push_str(&cause.to_string());
        source = cause.source();
    }
    message
}

/// Reaction requests are tiny and setting/clearing a reaction is idempotent. If the shared pool has
/// a stale HTTP/2 connection (commonly after sleep, a VPN switch, or a network change), retry once on
/// a fresh HTTP/1.1 connection using system DNS. This also provides a narrow fallback when an enabled
/// DoH endpoint is temporarily unavailable, without changing the user's global network preference.
#[cfg(not(target_os = "android"))]
async fn send_da_reaction_request(
    url: &url::Url,
    cookie: &str,
    post_body: Option<&str>,
) -> Result<reqwest::Response, String> {
    let first = da_reaction_request(&http_client(), url, cookie, post_body)
        .send()
        .await;
    let first_error = match first {
        Ok(response) => return Ok(response),
        Err(error) => reqwest_error_chain(&error),
    };
    eprintln!("[discussanime] reaction transport failed; retrying: {first_error}");

    let fallback = reqwest::Client::builder()
        .user_agent(HTTP_USER_AGENT)
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(30))
        .http1_only()
        .build()
        .map_err(|error| format!("reaction retry client failed: {error}"))?;
    da_reaction_request(&fallback, url, cookie, post_body)
        .send()
        .await
        .map_err(|error| {
            format!(
                "DiscussAnime reaction request failed ({first_error}); retry failed ({})",
                reqwest_error_chain(&error)
            )
        })
}

/// Read reaction counts plus the current user's selected key. The browser-side loader can read the
/// public counts itself, but its cross-site request cannot carry discussanime's session cookie, so it
/// always sees `selectedKey: null`. Reading through the native cookie jar restores that user state.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn da_reaction_state(
    window: tauri::WebviewWindow,
    base: String,
    identifier: String,
) -> Result<serde_json::Value, String> {
    let url = da_reaction_url(&base, &identifier)?;
    let cookie = da_cookies(window, url.origin().ascii_serialization().as_str()).await;
    let resp = send_da_reaction_request(&url, &cookie, None).await?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("reaction state HTTP {}", status.as_u16()));
    }
    serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// Post a discussanime reaction (or clear it with `key=null`) authenticated by the user's `da_session`
/// cookie. Returns `needsLogin` when there's no session (sign in via `da_login`). Goes through the
/// pooled reqwest client with the cookie attached, which sidesteps the browser CORS + SameSite limits
/// that block a POST from the embed.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn da_react(
    window: tauri::WebviewWindow,
    base: String,
    identifier: String,
    key: Option<String>,
) -> Result<ReactReply, String> {
    let url = da_reaction_url(&base, &identifier)?;
    let base = url.origin().ascii_serialization();
    let cookie = da_cookies(window, &base).await;
    if !has_auth_cookie(&cookie) {
        eprintln!("[da_react] no auth cookie in the jar → needsLogin");
        return Ok(ReactReply {
            ok: false,
            needs_login: true,
            counts: None,
        });
    }
    let body = serde_json::json!({ "reaction": key }).to_string();
    let resp = send_da_reaction_request(&url, &cookie, Some(&body)).await?;
    let st = resp.status().as_u16();
    eprintln!("[da_react] POST {url} reaction={key:?} → HTTP {st}");
    if st == 401 {
        *DA_COOKIES.lock().unwrap() = None; // stale session — force a fresh read/login next time
        return Ok(ReactReply {
            ok: false,
            needs_login: true,
            counts: None,
        });
    }
    if !(200..300).contains(&st) {
        return Ok(ReactReply {
            ok: false,
            needs_login: false,
            counts: None,
        });
    }
    let text = resp.text().await.map_err(|e| e.to_string())?;
    let json: serde_json::Value = serde_json::from_str(&text).unwrap_or(serde_json::Value::Null);
    Ok(ReactReply {
        ok: true,
        needs_login: false,
        counts: json.get("counts").cloned(),
    })
}

/// Open discussanime's Disqus-OAuth login in a dedicated window; resolve true once the `da_session`
/// cookie appears (login completed), false on timeout or if the user closes the window.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn da_login(app: tauri::AppHandle, base: String) -> Result<bool, String> {
    let base = base.trim_end_matches('/').to_string();
    // Already signed in (cached, or a persisted cookie from a prior run)? Skip the window entirely —
    // this is what avoids the login window flashing open+closed when a session already exists.
    if DA_COOKIES.lock().unwrap().is_some() {
        return Ok(true);
    }
    if let Some(w) = app.get_webview_window("main") {
        let c = read_cookies(w, format!("{base}/")).await;
        if has_auth_cookie(&c) {
            eprintln!("[da_login] existing session cookie found — no window needed");
            *DA_COOKIES.lock().unwrap() = Some(c);
            return Ok(true);
        }
    }
    eprintln!("[da_login] opening discussanime login window");
    let url = format!("{base}/auth/disqus/login")
        .parse()
        .map_err(|_| "bad url".to_string())?;
    if let Some(w) = app.get_webview_window("da-login") {
        let _ = w.close();
    }
    let win = desktop_webview::isolate_webview_data(
        WebviewWindowBuilder::new(&app, "da-login", WebviewUrl::External(url))
            .additional_browser_args(DESKTOP_WEBVIEW_ARGS)
            .title("Sign in — Discuss Anime")
            .inner_size(520.0, 760.0)
            .on_new_window(|_u, _f| tauri::webview::NewWindowResponse::Allow), // Disqus OAuth may use a popup
        &app.config().identifier,
    )
    .build()
    .map_err(|e| e.to_string())?;
    // The cookie poll is the primary signal, but it only fires when the platform can read the jar.
    // Backstop: discussanime ends the OAuth round trip by redirecting the window back to its own site
    // outside /auth/ (its homepage). Once we've seen the flow leave and come back, the login is over —
    // give the cookie a couple more reads, then close regardless so a failed read can't strand the
    // window open for the full 5-minute timeout.
    let site_host = url::Url::parse(&format!("{base}/"))
        .ok()
        .and_then(|u| u.host_str().map(str::to_string));
    let mut left_auth = true; // the window opens ON /auth/disqus/login
    let mut settle: u8 = 0;
    let mut waited: u64 = 0;
    loop {
        tokio::time::sleep(std::time::Duration::from_millis(800)).await;
        waited += 800;
        let Ok(current) = win.url() else { break }; // user closed the window
                                                    // Read through the main window, not the login one: the jar is shared by every webview in the
                                                    // app, and the login window can be torn down mid-read (the user closing it) — which on the
                                                    // GTK backend means blocking on a callback the dead webview will never fire.
        let reader = app
            .get_webview_window("main")
            .unwrap_or_else(|| win.clone());
        let c = read_cookies(reader, format!("{base}/")).await;
        if has_auth_cookie(&c) {
            eprintln!("[da_login] session cookie appeared — signed in");
            *DA_COOKIES.lock().unwrap() = Some(c);
            let _ = win.close();
            return Ok(true);
        }
        let on_site = site_host.as_deref() == current.host_str();
        let in_auth = current.path().contains("/auth");
        if on_site && in_auth {
            left_auth = true; // the /auth/… hop we opened, or the provider handing back
        } else if on_site && left_auth {
            settle += 1;
            if settle >= 3 {
                eprintln!("[da_login] back on the site with no readable session — closing");
                break;
            }
        }
        if waited > 300_000 {
            break;
        }
    }
    let _ = win.close();
    eprintln!("[da_login] window closed with no session");
    Ok(false)
}

/// Android OAuth login: no second window, so bridge to the extplayer plugin's in-app WebView
/// capture. Same signature + return (the full redirect URL) as the desktop command, so the
/// frontend calls `oauth_capture` identically on both platforms.
#[cfg(target_os = "android")]
#[tauri::command]
async fn oauth_capture(
    app: tauri::AppHandle,
    auth_url: String,
    redirect_prefix: String,
) -> Result<String, String> {
    use tauri_plugin_extplayer::{ExtPlayerExt, OAuthRequest};
    app.extplayer()
        .oauth_capture(OAuthRequest {
            auth_url,
            redirect_prefix,
        })
        .map(|r| r.url)
        .map_err(|e| e.to_string())
}

// ----- Auto-updater -------------------------------------------------------------
// Channel-aware endpoints chosen at RUNTIME so one build serves both channels, both on
// GitHub Releases. STABLE = `releases/latest` (GitHub excludes pre-releases). BETA = a
// rolling `beta` pre-release the CI overwrites each beta build, keeping the URL static.
// EDIT `REPO` to your "owner/name" once the GitHub repo exists.
#[cfg(not(target_os = "android"))]
fn updater_endpoints(channel: &str) -> Vec<url::Url> {
    const REPO: &str = "nickEatsBread/izumi";
    // Failover mirror: tauri's updater tries endpoints in order, so if GitHub is unreachable
    // it falls through to this host (a self-hosted mirror — gitea/another repo — that serves
    // the same signed latest.json per channel and validates the repository/key headers set in
    // `build_updater`). Only updates signed with the release key can install, so a mirror can't
    // inject an unsigned build.
    const FAILOVER: &str = "https://anmw-prod-distnet.miaou.si";
    let github = if channel == "beta" {
        format!("https://github.com/{REPO}/releases/download/beta/latest.json")
    } else {
        format!("https://github.com/{REPO}/releases/latest/download/latest.json")
    };
    let failover = format!("{FAILOVER}/{channel}/latest.json");
    [github, failover]
        .iter()
        .filter_map(|s| url::Url::parse(s).ok())
        .collect()
}

/// True when running inside a Flatpak sandbox (the Steam Deck build). Flatpaks are read-only
/// (`/app`) and updated via Flathub / reinstalling the bundle, so the in-app binary updater
/// can't apply an update there (it fails with EXDEV renaming across the sandbox mounts).
#[cfg(not(target_os = "android"))]
fn running_in_flatpak() -> bool {
    cfg!(target_os = "linux") && std::path::Path::new("/.flatpak-info").exists()
}

/// Exposed to the frontend so it can route updates to the release page inside a Flatpak
/// instead of attempting an in-app install.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn is_flatpak() -> bool {
    running_in_flatpak()
}

/// Read one key from Flatpak's runtime metadata without asking the host CLI. `[Instance]` exposes
/// the exact branch and deployment path of the process that is running, so this remains
/// unambiguous when stable and beta are both installed (which Flatpak explicitly supports).
#[cfg(not(target_os = "android"))]
fn flatpak_metadata_value(metadata: &str, section: &str, key: &str) -> Option<String> {
    let mut in_section = false;
    for raw in metadata.lines() {
        let line = raw.trim();
        if line.starts_with('[') && line.ends_with(']') {
            in_section = &line[1..line.len() - 1] == section;
            continue;
        }
        if !in_section {
            continue;
        }
        let Some((name, value)) = line.split_once('=') else {
            continue;
        };
        if name.trim() == key {
            let value = value.trim();
            return (!value.is_empty()).then(|| value.to_string());
        }
    }
    None
}

#[cfg(not(target_os = "android"))]
fn flatpak_instance_value(key: &str) -> Option<String> {
    std::fs::read_to_string("/.flatpak-info")
        .ok()
        .and_then(|metadata| flatpak_metadata_value(&metadata, "Instance", key))
}

/// The channel of the running Flatpak, not merely whichever alternate branch was installed last.
/// The frontend uses this to offer a real stable/beta switch even when switching to stable is a
/// semver downgrade from a beta build and the binary updater would therefore report no update.
#[cfg(not(target_os = "android"))]
#[tauri::command]
fn flatpak_current_channel() -> Option<String> {
    running_in_flatpak()
        .then(|| flatpak_instance_value("branch"))
        .flatten()
}

// Build a channel-scoped updater: GitHub primary + distnet failover, plus the security
// headers the failover checks — `repository: izumi` and `key: <channel>` (matching the
// requested URL). Headers are sent to every endpoint; GitHub ignores unknown ones.
#[cfg(not(target_os = "android"))]
fn build_updater(
    app: &tauri::AppHandle,
    channel: &str,
) -> Result<tauri_plugin_updater::Updater, String> {
    use tauri_plugin_updater::UpdaterExt;
    app.updater_builder()
        .endpoints(updater_endpoints(channel))
        .map_err(|e| e.to_string())?
        .header("repository", "izumi")
        .map_err(|e| e.to_string())?
        .header("key", channel)
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())
}

#[cfg(not(target_os = "android"))]
#[derive(serde::Serialize)]
pub struct UpdateInfo {
    version: String,
    current: String,
    notes: Option<String>,
    date: Option<String>,
}

/// Check the given channel ("stable"/"beta") for a newer signed build. `None` = up to date.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn updater_check(
    app: tauri::AppHandle,
    channel: String,
) -> Result<Option<UpdateInfo>, String> {
    let channel = if channel == "beta" { "beta" } else { "stable" };
    let updater = build_updater(&app, channel)?;
    match updater.check().await {
        Ok(Some(u)) => Ok(Some(UpdateInfo {
            version: u.version.clone(),
            current: u.current_version.clone(),
            notes: u.body.clone(),
            date: u.date.map(|d| d.to_string()),
        })),
        Ok(None) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Download + install the newest build on the given channel, then relaunch.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn updater_install(app: tauri::AppHandle, channel: String) -> Result<(), String> {
    // Flatpak (Steam Deck): the sandbox is read-only and the download temp is on a different
    // mount, so tauri's rename-into-place install fails with EXDEV. Never attempt it — the
    // frontend routes the user to the release page to reinstall the .flatpak instead.
    if running_in_flatpak() {
        return Err("Flatpak builds use the Flatpak updater, not the binary updater.".into());
    }
    let channel = if channel == "beta" { "beta" } else { "stable" };
    let updater = build_updater(&app, channel)?;
    let update = updater
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "no update available".to_string())?;
    // Stream the download to the toast as `update-download-progress`. This callback used to be a
    // no-op, which is why the progress bar sat at 0% for the whole download even though the update
    // itself applied fine. `on_chunk` gets the chunk SIZE (not a running total), so accumulate.
    let seen = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
    let (chunk_app, chunk_seen) = (app.clone(), seen.clone());
    let (done_app, done_seen) = (app.clone(), seen.clone());
    let mut last_pct: i64 = -1;
    let mut last_emit = std::time::Instant::now();
    update
        .download_and_install(
            move |chunk: usize, total: Option<u64>| {
                let downloaded = chunk_seen
                    .fetch_add(chunk as u64, std::sync::atomic::Ordering::Relaxed)
                    + chunk as u64;
                emit_update_progress(&chunk_app, downloaded, total, &mut last_pct, &mut last_emit);
            },
            move || {
                // Download finished; the (silent) install runs next. Pin the bar at 100% so it
                // doesn't sit one tick short while the installer swaps the binary.
                let downloaded = done_seen.load(std::sync::atomic::Ordering::Relaxed);
                let _ = done_app.emit(
                    "update-download-progress",
                    UpdateProgress {
                        downloaded,
                        total: Some(downloaded),
                    },
                );
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart();
    #[allow(unreachable_code)]
    Ok(())
}

/// Flatpak (Steam Deck) update check via the XDG `org.freedesktop.portal.Flatpak` UpdateMonitor.
/// The sandbox can't run the binary updater (see `updater_install`), so the Deck instead relies on
/// the portal + a GPG-signed OSTree repo. Returns `Some(commit)` when the portal reports a pending
/// update for this app ref, `None` when up to date (or off Flatpak / off Linux).
///
/// Registered for all desktop targets (like the sibling Linux commands) but only does real work on
/// Linux; the frontend never reaches it off a Flatpak because `is_flatpak` gates the flatpak path.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn flatpak_update_check() -> Result<Option<String>, String> {
    #[cfg(target_os = "linux")]
    {
        if !running_in_flatpak() {
            return Ok(None);
        }
        use ashpd::flatpak::Flatpak;
        use futures_util::StreamExt;
        let proxy = Flatpak::new().await.map_err(|e| e.to_string())?;
        let monitor = proxy
            .create_update_monitor(Default::default())
            .await
            .map_err(|e| e.to_string())?;
        // The portal emits `UpdateAvailable` asynchronously once it has polled the remote — there
        // is no synchronous "check now" call. Await a single signal with a short timeout and treat
        // "nothing yet" as up to date, so the command always returns promptly.
        let mut updates = monitor
            .receive_update_available()
            .await
            .map_err(|e| e.to_string())?;
        let available =
            match tokio::time::timeout(std::time::Duration::from_secs(10), updates.next()).await {
                // `remote_commit` is the OSTree commit that WOULD be installed (the actual update);
                // `running_commit` is what we're on now. We want the former.
                Ok(Some(info)) => Some(info.remote_commit().to_string()),
                _ => None,
            };
        let _ = monitor.close().await;
        return Ok(available);
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(None)
    }
}

#[cfg(all(not(target_os = "android"), target_os = "linux"))]
async fn flatpak_portal_update(app: &tauri::AppHandle) -> Result<(), String> {
    use ashpd::flatpak::update_monitor::UpdateStatus;
    use ashpd::flatpak::Flatpak;
    use futures_util::StreamExt;

    let proxy = Flatpak::new()
        .await
        .map_err(|e| format!("Flatpak portal unavailable: {e}"))?;
    let monitor = proxy
        .create_update_monitor(Default::default())
        .await
        .map_err(|e| format!("could not create the update monitor: {e}"))?;
    // Subscribe before asking for the update so no early signal is missed.
    let mut progress = monitor
        .receive_progress()
        .await
        .map_err(|e| format!("could not subscribe to update progress: {e}"))?;
    monitor
        .update(None, Default::default())
        .await
        .map_err(|e| format!("the portal refused the update: {e}"))?;

    while let Some(update) = progress.next().await {
        if let Some(percent) = update.progress() {
            let _ = app.emit("flatpak-update-progress", percent);
        }
        match update.status() {
            Some(UpdateStatus::Done) => {
                let _ = monitor.close().await;
                return Ok(());
            }
            Some(UpdateStatus::Empty) => {
                let _ = monitor.close().await;
                return Err("the portal found no update in the configured Flatpak remote".into());
            }
            Some(UpdateStatus::Failed) => {
                let message = update
                    .error_message()
                    .unwrap_or("the portal Flatpak update failed")
                    .to_string();
                let _ = monitor.close().await;
                return Err(message);
            }
            _ => {}
        }
    }
    let _ = monitor.close().await;
    Err("the Flatpak update monitor closed before reporting completion".into())
}

/// SteamOS Game mode can expose an org.freedesktop.portal.Flatpak implementation older than the
/// UpdateMonitor API. In that case, ask the host Flatpak CLI to update only Izumi. The manifest
/// grants access to org.freedesktop.Flatpak specifically for this fallback.
#[cfg(all(not(target_os = "android"), target_os = "linux"))]
async fn flatpak_host_commit(channel: &str) -> Result<String, String> {
    const APP_ID: &str = "com.nicho.izumi";
    let scope = flatpak_host_scope();
    let app_ref = format!("{APP_ID}//{channel}");
    let output = tokio::process::Command::new("flatpak-spawn")
        .args(["--host", "flatpak", scope, "info", "--show-commit"])
        .arg(&app_ref)
        .output()
        .await
        .map_err(|error| format!("could not inspect the installed Flatpak: {error}"))?;
    if !output.status.success() {
        return Err(format!("host Flatpak info exited with {}", output.status));
    }
    let commit = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if commit.is_empty() {
        return Err("host Flatpak info returned an empty commit".into());
    }
    Ok(commit)
}

#[cfg(all(not(target_os = "android"), target_os = "linux"))]
fn flatpak_host_scope() -> &'static str {
    // A direct/GUI .flatpakref install on SteamOS is per-user. Keep system installations working
    // too: Instance.app-path is the authoritative host deployment path exposed by Flatpak itself.
    if flatpak_instance_value("app-path")
        .is_some_and(|path| path.contains("/.local/share/flatpak/"))
    {
        "--user"
    } else {
        "--system"
    }
}

#[cfg(all(not(target_os = "android"), target_os = "linux"))]
async fn flatpak_host_update(channel: &str) -> Result<(), String> {
    const APP_ID: &str = "com.nicho.izumi";
    let scope = flatpak_host_scope();
    let app_ref = format!("{APP_ID}//{channel}");
    // `flatpak update` returns success when there is nothing to do. Preserve the installed commit
    // when this Flatpak version supports --show-commit, then make sure the app actually changed.
    let previous_commit = flatpak_host_commit(channel).await.ok();
    let output = tokio::process::Command::new("flatpak-spawn")
        .args([
            "--host",
            "flatpak",
            scope,
            "update",
            "--noninteractive",
            "-y",
        ])
        .arg(&app_ref)
        .output()
        .await
        .map_err(|error| format!("could not start the host Flatpak updater: {error}"))?;
    if output.status.success() {
        if let Some(previous) = previous_commit {
            if let Ok(current) = flatpak_host_commit(channel).await {
                if current == previous {
                    return Err(
                        "the Flatpak repository has not published the new Izumi build yet. \
                         Try again shortly."
                            .into(),
                    );
                }
            }
        }
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let detail = stderr
        .trim()
        .lines()
        .last()
        .or_else(|| stdout.trim().lines().last())
        .unwrap_or("unknown error");
    Err(format!(
        "host Flatpak updater exited with {}: {detail}",
        output.status
    ))
}

/// Install (or update) an alternate branch from its signed `.flatpakref`, then make that branch
/// current. A ref file carries the channel repository URL and GPG key, so this works for a first
/// beta switch without weakening signature verification or mutating the existing stable remote.
#[cfg(all(not(target_os = "android"), target_os = "linux"))]
async fn flatpak_host_switch(channel: &str) -> Result<(), String> {
    const APP_ID: &str = "com.nicho.izumi";
    let scope = flatpak_host_scope();
    let ref_url = format!("https://flatpak.izumi.watch/{channel}/com.nicho.izumi.flatpakref");
    let output = tokio::process::Command::new("flatpak-spawn")
        .args([
            "--host",
            "flatpak",
            scope,
            "install",
            "--or-update",
            "--noninteractive",
            "-y",
        ])
        .arg(&ref_url)
        .output()
        .await
        .map_err(|error| format!("could not start the host Flatpak channel switch: {error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail = stderr
            .trim()
            .lines()
            .last()
            .or_else(|| stdout.trim().lines().last())
            .unwrap_or("unknown error");
        return Err(format!(
            "host Flatpak channel install exited with {}: {detail}",
            output.status
        ));
    }

    // `install` normally makes the new branch current. Make it explicit for the --or-update case,
    // where the requested alternate branch might already have been installed and fully up to date.
    let current = tokio::process::Command::new("flatpak-spawn")
        .args(["--host", "flatpak", scope, "make-current", APP_ID, channel])
        .output()
        .await
        .map_err(|error| format!("could not activate the Flatpak channel: {error}"))?;
    if current.status.success() {
        Ok(())
    } else {
        let detail = String::from_utf8_lossy(&current.stderr);
        Err(format!(
            "could not activate the {channel} Flatpak channel: {}",
            detail.trim().lines().last().unwrap_or("unknown error")
        ))
    }
}

/// Install a Flatpak update without leaving Gamescope. Prefer the narrow UpdateMonitor portal and
/// fall back to a host `flatpak update` when SteamOS lacks that portal version. Either path stages
/// the new deploy atomically; it takes effect the next time Izumi launches.
#[cfg(not(target_os = "android"))]
#[tauri::command]
async fn flatpak_update_install(app: tauri::AppHandle, channel: String) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        if !running_in_flatpak() {
            return Err("not a flatpak build".into());
        }
        let channel = if channel == "beta" { "beta" } else { "stable" };
        let current_channel = flatpak_instance_value("branch").unwrap_or_default();
        if current_channel != channel {
            flatpak_host_switch(channel).await?;
            let _ = app.emit("flatpak-update-progress", 100u32);
            return Ok(());
        }
        if let Err(portal_error) = flatpak_portal_update(&app).await {
            player::linux_embed::elog(&format!(
                "updater: Flatpak portal failed, trying host updater: {portal_error}"
            ));
            flatpak_host_update(channel).await.map_err(|host_error| {
                format!(
                    "automatic Flatpak update failed. Portal: {portal_error}. \
                     Host fallback: {host_error}"
                )
            })?;
        }
        let _ = app.emit("flatpak-update-progress", 100u32);
        return Ok(());
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, channel);
        Err("not a flatpak build".into())
    }
}

/// Turn OFF WebKitGTK's damage-propagation feature flags (`PropagateDamagingInformation`,
/// `UnifyDamagedRegions`) — enabled by DEFAULT since WebKitGTK 2.50 (which the Deck's GNOME-49/50
/// runtime now ships: libwebkit2gtk-4.1.so.0.21.8). They pass only CHANGED rectangles to the
/// system compositor, so on our TRANSPARENT web view a moving element's VACATED region is
/// never recomposited — the scrub-tooltip ghost trail + lingering menus that only a window
/// resize clears (Tauri #12800 / WebKitGTK transparent-view class of bug). With them off, the
/// whole frame is composited every time. There is no env var for this; we toggle the runtime
/// feature via the WebKitFeature C API, which our pinned webkit2gtk crate doesn't expose → FFI.
#[cfg(target_os = "linux")]
unsafe fn disable_webkit_damage(settings: *mut std::ffi::c_void) {
    use std::ffi::CStr;
    use std::os::raw::{c_char, c_int, c_void};
    extern "C" {
        fn webkit_settings_get_all_features() -> *mut c_void;
        fn webkit_feature_list_get_length(list: *mut c_void) -> usize;
        fn webkit_feature_list_get(list: *mut c_void, index: usize) -> *mut c_void;
        fn webkit_feature_get_identifier(feature: *mut c_void) -> *const c_char;
        fn webkit_settings_set_feature_enabled(
            settings: *mut c_void,
            feature: *mut c_void,
            enabled: c_int,
        );
        fn webkit_feature_list_unref(list: *mut c_void);
    }
    let list = webkit_settings_get_all_features();
    if list.is_null() {
        return;
    }
    let n = webkit_feature_list_get_length(list);
    for i in 0..n {
        let f = webkit_feature_list_get(list, i);
        if f.is_null() {
            continue;
        }
        let idp = webkit_feature_get_identifier(f);
        if idp.is_null() {
            continue;
        }
        let id = CStr::from_ptr(idp).to_string_lossy();
        if id == "PropagateDamagingInformation" || id == "UnifyDamagedRegions" {
            webkit_settings_set_feature_enabled(settings, f, 0);
        }
    }
    webkit_feature_list_unref(list);
}

/// A `magnet:` URL the OS handed us on the command line, waiting for the frontend to pick it up.
///
/// `magnet` is deliberately absent from the deep-link plugin's scheme list: that list also drives
/// the Windows installer and the Linux .desktop MimeType entry, so leaving it in would make izumi
/// the system default magnet handler behind the user's back and displace their torrent client.
/// Izumi has no runtime registration path for `magnet:`. This argv bridge is passive only: if the
/// user explicitly launches the executable with a magnet, it may handle that single request.
static PENDING_MAGNET: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// The first `deep-link` desktop scheme in the *resolved* config, which a `--config` overlay can
/// replace (see `tauri.dev.conf.json`).
///
/// A URI scheme registration is a single, persistent OS-level record — on Windows one HKCU key
/// naming exactly one executable. Registering a hardcoded `izumi` from a debug build therefore
/// does not "share" the scheme with an installed release: it repoints it at a throwaway target
/// directory binary and leaves it there after the dev process exits. Side-by-side builds get
/// their own scheme instead (`vscode-insiders://`, `discordcanary://` and friends do the same).
#[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
fn configured_deep_link_scheme(config: &tauri::Config) -> String {
    config
        .plugins
        .0
        .get("deep-link")
        .and_then(|plugin| plugin.get("desktop"))
        .and_then(|desktop| desktop.get("schemes"))
        .and_then(serde_json::Value::as_array)
        .and_then(|schemes| schemes.first())
        .and_then(serde_json::Value::as_str)
        .unwrap_or("izumi")
        .to_owned()
}

/// Extract a magnet URL from a process argument list (argv, including the binary name).
///
/// Mirrors the deep-link plugin's own heuristic: a launch-by-link passes the URL as the *only*
/// argument, so anything else (normal startup, CLI flags) must be left alone.
// Android launches through an Activity intent, never argv — the command below still answers there
// (with None) so the shared frontend bootstrap needs no per-platform branch.
#[cfg_attr(target_os = "android", allow(dead_code))]
fn magnet_from_args<S: AsRef<str>, I: IntoIterator<Item = S>>(args: I) -> Option<String> {
    let mut args = args.into_iter();
    args.next()?; // binary name
    let arg = args.next()?;
    if args.next().is_some() {
        return None;
    }
    let arg = arg.as_ref().trim();
    // Case-insensitive: Windows hands the scheme back exactly as the source page wrote it.
    let scheme = arg.get(..7)?;
    (scheme.eq_ignore_ascii_case("magnet:") && arg.len() > 7).then(|| arg.to_string())
}

/// Hand the frontend the magnet URL izumi was launched with, once. Returns `None` on a normal
/// launch, which is the overwhelmingly common case.
#[tauri::command]
fn take_pending_magnet() -> Option<String> {
    PENDING_MAGNET.lock().ok().and_then(|mut slot| slot.take())
}

/// Media files the OS handed us on the command line — "Open with", a drop on the app's icon, an
/// explicit launch — waiting for the frontend to open them.
///
/// Like the magnet above, this is passive: izumi registers no file associations. Tauri's
/// installers make an associated app the *default* handler for an extension (its `APP_ASSOCIATE`
/// writes the default of `Software\Classes\.ext`), which would take over the viewer's own video
/// player with no consent. Only what was explicitly handed to the executable is acted on.
static PENDING_OPEN_FILES: std::sync::Mutex<Option<Vec<String>>> = std::sync::Mutex::new(None);

/// Tells the frontend that files are waiting: the app was already up when they arrived.
const OPEN_FILES_EVENT: &str = "open-files-pending";

/// The extensions the frontend opens, mirroring `src/lib/open-file.ts` plus `torrent`.
const OPEN_FILE_EXTENSIONS: [&str; 31] = [
    "mkv", "mp4", "m4v", "webm", "avi", "mov", "ts", "m2ts", "mts", "ogm", "flv", "wmv", "mpg",
    "mpeg", "3gp", "srt", "ass", "ssa", "vtt", "sub", "mka", "mp3", "aac", "flac", "opus", "wav",
    "ac3", "eac3", "m4a", "dts", "torrent",
];

/// The media files in a process argument list (argv, including the binary name). Flags and links
/// are left alone. "Open with" always hands over an absolute path; a relative one came from a
/// terminal and is taken from `current_dir`.
fn open_files_from_args<S: AsRef<str>, I: IntoIterator<Item = S>>(
    args: I,
    current_dir: Option<&std::path::Path>,
) -> Option<Vec<String>> {
    let files = args
        .into_iter()
        .filter_map(|arg| {
            let arg = arg.as_ref().trim();
            let path = std::path::Path::new(arg);
            // A magnet's display name can end in a video extension, and it has no `://`.
            let media = !arg.is_empty()
                && !arg.starts_with('-')
                && !arg.to_ascii_lowercase().starts_with("magnet:")
                && !arg.contains("://")
                && path
                    .extension()
                    .and_then(|extension| extension.to_str())
                    .is_some_and(|extension| {
                        OPEN_FILE_EXTENSIONS
                            .contains(&extension.to_ascii_lowercase().as_str())
                    });
            if !media {
                return None;
            }
            Some(match current_dir {
                Some(dir) if !path.is_absolute() => dir.join(arg).to_string_lossy().into_owned(),
                _ => arg.to_string(),
            })
        })
        .collect::<Vec<_>>();
    (!files.is_empty()).then_some(files)
}

/// Keep files for the frontend to take, and tell it when the app is already up.
fn queue_open_files(files: Vec<String>, app: Option<&AppHandle>) {
    if files.is_empty() {
        return;
    }
    if let Ok(mut slot) = PENDING_OPEN_FILES.lock() {
        slot.get_or_insert_with(Vec::new).extend(files);
    }
    if let Some(app) = app {
        let _ = app.emit(OPEN_FILES_EVENT, ());
    }
}

/// Hand the frontend the media files izumi was asked to open, once. `None` on a normal launch.
#[tauri::command]
fn take_pending_open_files() -> Option<Vec<String>> {
    PENDING_OPEN_FILES
        .lock()
        .ok()
        .and_then(|mut slot| slot.take())
}

/// Opt-in bring-up for Gamescope's native Wayland/layer-shell player path.
///
/// The tested SteamOS image accepted a Wayland connection but did not present GTK's toplevel, so
/// XWayland remains the production default. Setting `IZUMI_GAMESCOPE_NATIVE_WAYLAND=1` before
/// launch enables the experiment only after the socket advertises GTK input/toplevel, accelerated
/// buffer, and player-composition protocols. This matters because GTK cannot recover to X11 after
/// it has successfully opened an incomplete Wayland display.
#[cfg(target_os = "linux")]
fn configure_gamescope_native_wayland_prototype() {
    let requested = std::env::var("IZUMI_GAMESCOPE_NATIVE_WAYLAND")
        .map(|value| {
            matches!(
                value.trim().to_ascii_lowercase().as_str(),
                "1" | "true" | "yes"
            )
        })
        .unwrap_or(false);
    if !requested {
        return;
    }
    let Some(display) = std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY") else {
        player::linux_embed::elog(
            "native Gamescope Wayland requested, but GAMESCOPE_WAYLAND_DISPLAY is absent",
        );
        return;
    };
    let display = display.to_string_lossy().into_owned();
    if let Err(error) = player::linux_embed::gamescope_native_wayland_ready(&display) {
        player::linux_embed::elog(&format!(
            "native Gamescope Wayland preflight failed; keeping XWayland: {error}"
        ));
        return;
    }

    std::env::set_var("WAYLAND_DISPLAY", &display);
    std::env::set_var("GDK_BACKEND", "wayland");
    // Match Gamescope's own --expose-wayland environment contract for toolkits and portals.
    std::env::set_var("XDG_SESSION_TYPE", "wayland");
    player::linux_embed::elog(&format!(
        "native Gamescope Wayland preflight passed on '{display}'"
    ));
}

/// Synchronous commands that call into the libmpv core. Tauri runs sync commands on the UI
/// thread, which also receives every IPC request, and a libmpv call waits for as long as the core
/// is busy: a hardware-decoder reinit held it for seconds on a memory-starved iGPU. While one
/// waited, every invoke in the app hung, `plugin:app|version` included.
#[cfg(not(target_os = "android"))]
const PLAYER_THREAD_COMMANDS: &[&str] = &[
    "player_play",
    "player_play_embedded",
    "player_get_property",
    "player_command",
    "player_sprite_start",
    "player_tracks",
    "player_chapters",
    "player_set_render_opts",
    "player_set_enhancement_opts",
    "player_set_dolby_opts",
    "player_dolby_capabilities",
    "player_screenshot",
    "player_diag",
    "player_gif_start",
    "player_gif_abort",
];

/// Run [`PLAYER_THREAD_COMMANDS`] on one thread of their own instead of the UI thread. A single
/// thread keeps the order they arrive in, as the UI thread did, so a burst of seeks still lands
/// last-one-wins and a read after a command still sees its effect.
#[cfg(not(target_os = "android"))]
fn route_player_commands<R: tauri::Runtime>(
    handler: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    let handler = std::sync::Arc::new(handler);
    let (queue, inbox) = std::sync::mpsc::channel::<tauri::ipc::Invoke<R>>();
    let worker = handler.clone();
    let _ = std::thread::Builder::new()
        .name("izumi-player-ipc".into())
        .spawn(move || {
            for invoke in inbox {
                // One panicking command must not take every later player call down with it.
                let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| worker(invoke)));
            }
        });
    move |invoke| {
        if !PLAYER_THREAD_COMMANDS.contains(&invoke.message.command()) {
            return handler(invoke);
        }
        // Only if the player thread is gone does the command fall back to the UI thread.
        queue
            .send(invoke)
            .map_or_else(|unsent| handler(unsent.0), |()| true)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[cfg(not(test))]
pub fn run() {
    startup_trace::mark("run");
    #[cfg(target_os = "linux")]
    configure_gamescope_native_wayland_prototype();
    // Linux: the embedded player composites mpv (a wl_subsurface) BELOW the webview,
    // needing a native Wayland session — so we do NOT force GDK_BACKEND=x11 (Desktop mode
    // / KWin gives us Wayland). We DELIBERATELY do NOT set WEBKIT_DISABLE_DMABUF_RENDERER
    // or WEBKIT_DISABLE_COMPOSITING_MODE:
    //   - WEBKIT_DISABLE_COMPOSITING_MODE turns OFF accelerated compositing, which defeats
    //     the CSS layer promotion (`will-change: transform`) that keeps the MOVING scrub
    //     tooltip from leaving a ghost trail — the promoted layer must be a real compositor
    //     layer for moving it to recomposite-and-clear the old position.
    //   - WEBKIT_DISABLE_DMABUF_RENDERER forces a non-native software surface; on the Deck's
    //     AMD/Wayland stack the native DMABUF accelerated path is the RELIABLE one, and
    //     disabling it breaks the transparent overlay. The AppImage-era white-screen these
    //     once guarded against was a bundled-mesa clash; the Flatpak uses the runtime's
    //     matched mesa (+ --device=dri), so it doesn't recur.
    //
    // Steam Deck GAME MODE stays on the proven XWayland path by default. Native Wayland is an
    // explicit prototype because an older tested Gamescope accepted the socket connection but did
    // not present GTK's toplevel. The opt-in above now checks the actual protocol registry before
    // selecting Wayland; failed preflight leaves every display variable untouched and therefore
    // keeps the established XWayland/snapshot path.
    let builder = tauri::Builder::default();
    #[cfg(not(target_os = "android"))]
    let builder = builder
        // Acquire the single-instance lock before a pending reset can touch app storage.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            // The single-instance plugin forwards argv to the deep-link plugin for us, but that only
            // covers *configured* schemes. Magnet is never registered, but if the user explicitly
            // launches Izumi with one, relay that single request ourselves.
            if let Some(url) = magnet_from_args(_args.iter().map(String::as_str)) {
                let _ = app.emit("deep-link://new-url", vec![url]);
            }
            // Media files are handed over the same way.
            queue_open_files(
                open_files_from_args(
                    _args.iter().map(String::as_str),
                    Some(std::path::Path::new(&_cwd)),
                )
                .unwrap_or_default(),
                Some(app),
            );
        }))
        .plugin(reset::startup_plugin());
    #[cfg(not(target_os = "android"))]
    let window_state_flags = tauri_plugin_window_state::StateFlags::POSITION
        | tauri_plugin_window_state::StateFlags::SIZE
        | tauri_plugin_window_state::StateFlags::MAXIMIZED;
    #[cfg(target_os = "macos")]
    let window_state_flags = tauri_plugin_window_state::StateFlags::POSITION;
    // Steam Deck Game mode: gamescope presents the toplevel at its own output size, so remembered
    // geometry has no meaning there — and it is actively harmful. The Deck shares one state file
    // between Desktop mode and Game mode; a size saved under KDE (1280×560 below the panel,
    // measured 2026-09-12) was restored under gamescope, which letterboxed the shrunken window and
    // cropped the page. Under gamescope the plugin is not registered at all: nothing restored,
    // nothing saved, the window keeps its 1280×800 default (= gamescope's XWayland screen).
    #[cfg(not(target_os = "android"))]
    let under_gamescope = std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some();
    #[cfg(not(target_os = "android"))]
    let builder = if under_gamescope {
        builder
    } else {
        builder
            // A fresh desktop window starts centered. Once the user moves or resizes it, restore that
            // preference on later launches instead. Track only the main window and omit transient
            // visibility/decorations/fullscreen state used by the player and discussion popups.
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    // The plugin intentionally cannot distinguish maximized resize events for an
                    // undecorated macOS window (its own source special-cases that state). It therefore
                    // saved transient, sometimes extremely narrow dimensions on alternating exits.
                    // macOS now starts at a safe 1280×800 and only remembers the screen position;
                    // Windows/Linux keep their established size + maximized restoration.
                    .with_state_flags(window_state_flags)
                    .with_filter(|label| label == "main")
                    .build(),
            )
    };
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_extplayer::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(download::Downloads::default())
        .manage(direct_torrent::DirectTorrentState::default())
        .manage(torrent_download::TorrentDownloads::default())
        .manage(net_interfaces::VpnGuard::default())
        .manage(sync::SyncState::default())
        .manage(watch_room::WatchRoomState::default())
        .manage(TacVerificationConfig::default())
        .manage(FsWasMax::default());
    #[cfg(not(target_os = "android"))]
    let builder = builder
        .manage(PipWindowState::default())
        .manage(DrmGifCapture::default())
        .manage(drm_download::DrmDownloads::default())
        .manage(desktop_cast::DesktopCastState::default());
    #[cfg(not(target_os = "android"))]
    let builder = builder
        .manage(doh_socks::DohSocksProxy::default())
        .manage(jvm_extensions::Runtime::default())
        .manage(extension_service::ExtensionServices::default());
    // Same per-frame delivery for the Disqus profile-redirect rewrite (see DISQUS_PROFILE_SCRIPT):
    // it must run inside the cross-origin disqus.com inner iframe, which only the
    // addDocumentStartJavaScript path reaches on Android. Windows injects it through WebView2.
    #[cfg(target_os = "android")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("disqus-profile")
            .js_init_script(DISQUS_PROFILE_SCRIPT.to_string())
            .build(),
    );
    let builder = builder.setup(|app| {
            startup_trace::mark("setup");
            // Reclaim what the last session left behind, before anything writes more. Detached: a
            // stat walk over an abandoned torrent payload must not sit between launch and paint.
            cache_gc::sweep_at_startup(app.handle());
            subtitle_fonts::init(app.handle());
            modules::start(app.handle());
            // Game mode: WebKitGTK takes text hinting from GTK's settings. GNOME's slight hinting
            // rounds every glyph advance, so under the Deck's page zoom each line of text ran about
            // 2% longer than in Chromium, which lays text out unhinted on linear metrics at a
            // scale factor above 1. Unhinted, WebKit's Skia text uses the same metrics. Set before
            // the webview exists so its first settings snapshot already has it; an application
            // value outranks settings.ini and XSETTINGS.
            #[cfg(target_os = "linux")]
            if std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some() {
                if let Some(settings) = gtk::Settings::default() {
                    use glib::prelude::ObjectExt;
                    settings.set_property("gtk-xft-hinting", 0i32);
                    settings.set_property("gtk-xft-hintstyle", "hintnone");
                }
            }
            // Stash a magnet URL only when the OS/user explicitly launched this executable with
            // one. Izumi never registers or claims the magnet scheme itself.
            #[cfg(not(target_os = "android"))]
            if let Some(url) = magnet_from_args(std::env::args()) {
                if let Ok(mut slot) = PENDING_MAGNET.lock() {
                    *slot = Some(url);
                }
            }
            // Media files opened the same way wait for the frontend too (see PENDING_OPEN_FILES).
            #[cfg(not(target_os = "android"))]
            if let Some(files) = open_files_from_args(
                std::env::args(),
                std::env::current_dir().ok().as_deref(),
            ) {
                queue_open_files(files, None);
            }
            // Claim our configured scheme — ours alone, so registering it needs no consent — but
            // NEVER let that abort startup: on Linux the plugin shells out to
            // update-desktop-database/xdg-mime, which can be missing or fail on a locked-down
            // system, and `setup` errors panic the process. Also skip the work entirely when we
            // already hold the scheme, so a normal launch doesn't spawn those two processes every
            // single time. The scheme comes from the config so a side-by-side build claims its own
            // and never evicts the installed release's registration.
            // `magnet:` is deliberately not touched here — see PENDING_MAGNET.
            // Never inside a Flatpak: the sandbox ships neither tool and its data dir is private,
            // so it failed on every launch; only the exported desktop file can claim a scheme.
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            if !running_in_flatpak() {
                let scheme = configured_deep_link_scheme(app.config());
                let handle = app.handle().clone();
                // Off the main thread: the check alone spawns xdg-mime, which delayed the window.
                std::thread::spawn(move || {
                    use tauri_plugin_deep_link::DeepLinkExt;
                    let deep_link = handle.deep_link();
                    if !deep_link.is_registered(&scheme).unwrap_or(false) {
                        if let Err(error) = deep_link.register(&scheme) {
                            eprintln!("[izumi] {scheme}:// handler registration skipped: {error}");
                        }
                    }
                });
            }
            // Restore iroh only for devices that already opted into a sync group. Fresh
            // installs remain fully offline until the user enables Device Sync explicitly.
            let sync_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                sync::initialize_if_configured(sync_app).await
            });
            startup_trace::mark("setup.services");

            // Create the desktop main window HERE (not in tauri.conf.json) so we can attach an
            // on_new_window handler. Tauri denies `window.open` by default, which silently blocks the
            // discussion embeds' popups — notably Disqus's OAuth login. Returning `Allow` lets the
            // webview open the popup in-app in the SAME environment (shared cookies/session, opener
            // preserved), so Disqus's login flow + its postMessage-back handshake work. Cookie-sharing
            // via a separate top-level window can't work here (third-party iframe cookies are
            // partitioned from a first-party login), so the popup is the only correct path.
            // Android is single-activity + doesn't support on_new_window, so it keeps its
            // config-defined window (tauri.android.conf.json).
            #[cfg(not(target_os = "android"))]
            {
                use tauri::webview::NewWindowResponse;
                use tauri_plugin_opener::OpenerExt;
                let external_opener = app.handle().clone();
                let popup_app = app.handle().clone();
                let gamescope = std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some();
                // Start on the real shell route. Tauri's app protocol falls back to index.html for
                // unknown asset paths, so SvelteKit receives /app/home directly and never has to
                // load the root redirect node and perform a second client navigation.
                let main_window = WebviewWindowBuilder::new(
                    app,
                    "main",
                    WebviewUrl::App("app/home".into()),
                )
                    // Product name, not a literal, so a side-by-side build (tauri.dev.conf.json)
                    // is identifiable in the titlebar, taskbar and alt-tab list at a glance.
                    .title(
                        app.config()
                            .product_name
                            .clone()
                            .unwrap_or_else(|| "izumi".into()),
                    )
                    // Keep decoded video in the HTML compositor so GIF/screenshot can read
                    // the <video> bitmap (mpv-style: OSD stays on screen, file is video only).
                    // wry's default --disable-features must be restated when we set args.
                    .additional_browser_args(DESKTOP_WEBVIEW_ARGS)
                    .inner_size(1280.0, 800.0)
                    .min_inner_size(MAIN_MIN_SIZE.0, MAIN_MIN_SIZE.1)
                    // Under gamescope the window IS the screen, so nothing may ever resize it. tao
                    // gives every undecorated resizable window a 5 px borderless resize band and
                    // begins an X11 resize drag for any button press OR touch inside it; on the
                    // Deck the band sits along the bezel, so a finger landing near the edge shrank
                    // the toplevel (gamescope then upscaled it — the "zoomed in" screen) and every
                    // further finger movement resized the window instead of scrolling. A
                    // non-resizable GTK3 window pins min = max = the configured size and still
                    // honours programmatic set_size. Desktop mode keeps the band for mouse users.
                    .resizable(!gamescope)
                    // This is only the unknown-position default. The window-state plugin restores
                    // a valid saved main-window position immediately after creation while hidden.
                    .center();
                #[cfg(target_os = "macos")]
                let main_window = main_window
                    // Preserve Apple's actual close/minimize/zoom traffic lights and their native
                    // hover, inactive-window and Option-click semantics while letting Izumi art
                    // continue underneath the transparent titlebar.
                    .decorations(true)
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true)
                    .traffic_light_position(tauri::LogicalPosition::new(12.0, 10.0));
                #[cfg(not(target_os = "macos"))]
                let main_window = main_window.decorations(false);
                let main_window = main_window
                    .background_color(tauri::window::Color(10, 10, 11, 255))
                    // A native webview begins with an opaque white surface. Keep the window hidden
                    // until the app document finishes its first load so that surface can never be
                    // presented between the dark native window and the dark HTML paint.
                    .visible(false)
                    // Native Deck zoom is applied by the frontend after it reads the persisted UI
                    // scale. Hide the first document paint until then to prevent a launch zoom-in.
                    // A pack's startup animation starts from app.html, before the app's code loads.
                    .initialization_script(format!(
                        "{}{}",
                        startup_animation::launch_script(app.handle()),
                        if gamescope {
                            "(function(){function hide(){if(!document.documentElement)return false;document.documentElement.classList.add('deck-launch-pending');return true}if(!hide())document.addEventListener('DOMContentLoaded',hide,{once:true})})();"
                        } else {
                            ""
                        }
                    ))
                    .on_page_load(|win, payload| {
                        #[cfg(windows)]
                        install_webview_frame_scripts(&win);
                        if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                            startup_trace::mark("page.finished");
                            let _ = win.show();
                            startup_trace::mark("window.shown");
                        } else {
                            startup_trace::mark("page.started");
                        }
                    })
                    .on_new_window(move |url, features| {
                        // Only Disqus authentication needs an in-webview popup so its opener and
                        // partitioned session survive. Ordinary embed links (Community Rules, help,
                        // profiles, etc.) belong in the system browser; WebKitGTK otherwise creates
                        // an unusably tiny default child window in the docked player.
                        let host = url.host_str().unwrap_or_default();
                        let path = url.path().to_ascii_lowercase();
                        let is_disqus = host == "disqus.com" || host.ends_with(".disqus.com");
                        let is_auth = path.contains("login") || path.contains("oauth");
                        let is_tac_verify = gamescope
                            && host == "theanimecommunity.com"
                            && path.starts_with("/embed-widget");

                        if gamescope && ((is_disqus && is_auth) || is_tac_verify) {
                            // `Allow` delegates popup geometry to the remote page. Under Gamescope
                            // that produced a tiny centered surface which clipped Disqus's fields.
                            // Create the related WebKit view ourselves: `window_features` preserves
                            // the opener, cookie partition and WebKit context, while our geometry
                            // makes the surface usable on the 1280x800 Deck display.
                            let id = DISCUSSION_POPUP_ID.fetch_add(
                                1,
                                std::sync::atomic::Ordering::Relaxed,
                            );
                            let label = format!("discussion-popup-{id}");
                            let title = if is_tac_verify {
                                "Anime Community verification"
                            } else {
                                "Disqus sign in"
                            };
                            let mut popup = WebviewWindowBuilder::new(
                                &popup_app,
                                &label,
                                WebviewUrl::External("about:blank".parse().unwrap()),
                            )
                            .window_features(features)
                            .title(title)
                            .inner_size(1200.0, 760.0)
                            .min_inner_size(900.0, 650.0)
                            .center()
                            .maximized(true)
                            // Gamescope handles a genuinely fullscreen child reliably. A merely
                            // maximized secondary GTK window can be treated like a tiny dialog by
                            // the compositor and by Steam's floating-keyboard targeting.
                            .fullscreen(true)
                            .decorations(false)
                            .focused(true)
                            .initialization_script(
                                "document.addEventListener('keydown',function(e){if(e.key==='Escape')window.close()});",
                            );
                            if is_disqus && is_auth {
                                // Preserve Disqus's related WebKit view (opener + partitioned cookies),
                                // but do not present it until the Deck keyboard warning is accepted.
                                popup = popup.visible(false).focused(false);
                                // The popup is a remote Disqus document, so izumi's Svelte focus
                                // handler is not present. Ask the narrowly-scoped Steam OSK command
                                // directly whenever one of Disqus's login fields gains focus.
                                popup = popup.initialization_script(
                                    r#"(function(){
                                    function nativeInvoke(){return window.__TAURI__&&window.__TAURI__.core&&window.__TAURI__.core.invoke}
                                    function complete(){var invoke=nativeInvoke();if(invoke)invoke('discussion_popup_complete').catch(function(){window.close()});else window.close()}
                                    var submittedKey='izumi-disqus-login-submitted';
                                    function markAttempted(){try{sessionStorage.setItem(submittedKey,'1')}catch(_error){}}
                                    function addCloseButton(){
                                        if(!document.body||document.getElementById('izumi-disqus-close'))return;
                                        var button=document.createElement('button');
                                        button.id='izumi-disqus-close';
                                        button.type='button';
                                        button.textContent='Close';
                                        button.setAttribute('aria-label','Close Disqus sign in');
                                        button.style.cssText='position:fixed;z-index:2147483647;top:14px;right:16px;min-width:88px;height:42px;padding:0 18px;border:1px solid rgba(255,255,255,.2);border-radius:10px;background:#18181b;color:#fff;font:600 15px system-ui;box-shadow:0 4px 18px rgba(0,0,0,.45);cursor:pointer';
                                        button.addEventListener('click',complete);
                                        document.body.appendChild(button);
                                    }
                                    document.addEventListener('submit',function(e){
                                        try{if(e.target&&e.target.querySelector&&e.target.querySelector('input[type="password"]'))markAttempted()}catch(_error){}
                                    },true);
                                    document.addEventListener('input',function(e){
                                        var el=e.target;if(el&&el.matches&&el.matches('input[type="password"]')&&el.value)markAttempted();
                                    },true);
                                    document.addEventListener('click',function(e){
                                        var el=e.target&&e.target.closest&&e.target.closest('a,button');
                                        if(!el)return;
                                        var label=((el.innerText||'')+' '+(el.getAttribute('aria-label')||'')).trim().toLowerCase();
                                        if(/^(cancel|back to comments|close)(\s|$)/.test(label)){e.preventDefault();complete();return;}
                                        if(el.closest('form')&&el.closest('form').querySelector('input[type="password"]'))markAttempted();
                                    },true);
                                    function maybeComplete(){
                                        var submitted=false;
                                        try{submitted=sessionStorage.getItem(submittedKey)==='1'}catch(_error){}
                                        var path=location.pathname.toLowerCase().replace(/\/+$/,'');
                                        var documented=path==='/next/login-success'||path.indexOf('/embed/comments')===0;
                                        var password=document.querySelector('input[type="password"]');
                                        var blank=!!document.body&&!password&&!document.body.innerText.trim();
                                        var leftLogin=submitted&&!password&&path.indexOf('login')<0&&path.indexOf('oauth')<0;
                                        if(documented||(submitted&&(blank||leftLogin)))setTimeout(complete,500);
                                    }
                                    document.addEventListener('DOMContentLoaded',function(){
                                        addCloseButton();
                                        maybeComplete();
                                        if(document.body)new MutationObserver(function(){addCloseButton();maybeComplete()}).observe(document.body,{childList:true,subtree:true});
                                    });
                                    document.addEventListener('focusin',function(e){
                                        var el=e.target;
                                        if(!el||!(/^(INPUT|TEXTAREA)$/.test(el.tagName)))return;
                                        var type=(el.type||'text').toLowerCase();
                                        if(['checkbox','radio','range','button','submit','color'].indexOf(type)>=0)return;
                                        var r=el.getBoundingClientRect(),d=window.devicePixelRatio||1;
                                        var mode=el.tagName==='TEXTAREA'?1:type==='email'?2:(type==='number'||el.inputMode==='numeric'||el.inputMode==='tel')?3:0;
                                        var invoke=nativeInvoke();
                                        if(invoke)invoke('steam_show_osk',{x:Math.round(r.left*d),y:Math.round(r.top*d),w:Math.round(r.width*d),h:Math.round(r.height*d),mode:mode}).catch(function(){});
                                    },true);
                                    })();"#,
                                );

                                // Disqus documents this as the successful native-webview login
                                // destination. Their page intentionally has no redirect, which is
                                // the blank white surface the user otherwise has to switch away from.
                                let login_app = popup_app.clone();
                                popup = popup.on_page_load(move |window, payload| {
                                    if !matches!(
                                        payload.event(),
                                        tauri::webview::PageLoadEvent::Finished
                                    ) {
                                        return;
                                    }
                                    let url = payload.url();
                                    let is_top_level = window
                                        .url()
                                        .map(|top| top.as_str() == url.as_str())
                                        .unwrap_or(false);
                                    if is_top_level {
                                        discussion_log(&format!(
                                            "discussion-popup: disqus load {}://{}{}",
                                            url.scheme(),
                                            url.host_str().unwrap_or_default(),
                                            url.path()
                                        ));
                                    }
                                    let normalized_path = url.path().trim_end_matches('/');
                                    let success = url
                                        .host_str()
                                        .is_some_and(|host| {
                                            host == "disqus.com" || host.ends_with(".disqus.com")
                                        })
                                        && (normalized_path == "/next/login-success"
                                            || url.path().starts_with("/embed/comments"));
                                    if is_top_level && success {
                                        if let Err(error) =
                                            finish_discussion_popup(&window, &login_app)
                                        {
                                            discussion_log(&format!(
                                                "discussion-popup: login completion failed: {error}"
                                            ));
                                        }
                                    }
                                });
                            }
                            if is_tac_verify {
                                // The top-level view can complete Cloudflare's first-party challenge.
                                // Read the config prepared by the opener from native one-shot state;
                                // unlike a URL fragment this remains available after every challenge
                                // redirect. Then perform TAC's official ready/init handshake unchanged.
                                let config = popup_app
                                    .state::<TacVerificationConfig>()
                                    .0
                                    .lock()
                                    .ok()
                                    .and_then(|mut pending| pending.take());
                                let config_json = serde_json::to_string(&config)
                                    .unwrap_or_else(|_| "null".into());
                                popup = popup.initialization_script(&format!(
                                    r#"(function(){{
                                    var config={config_json};
                                    window.addEventListener('message',function(e){{
                                        if(e.origin!=='https://theanimecommunity.com'||!e.data||e.data.type!=='anime-community:ready')return;
                                        try{{
                                            if(!config||(!config.MAL_ID&&!config.AniList_ID))return;
                                            window.postMessage({{type:'anime-community:init',config:config}},'https://theanimecommunity.com');
                                            if(window.opener)window.opener.postMessage({{type:'izumi-tac-verified'}},'*');
                                            setTimeout(function(){{window.close()}},500);
                                        }}catch(_error){{}}
                                    }});
                                    }})();"#,
                                ));
                            }
                            let popup = desktop_webview::isolate_webview_data(
                                popup,
                                &popup_app.config().identifier,
                            );
                            match popup.build() {
                                Ok(window) => {
                                    #[cfg(target_os = "linux")]
                                    if gamescope {
                                        let popup_window = window.clone();
                                        let event_app = popup_app.clone();
                                        window.on_window_event(move |event| match event {
                                            tauri::WindowEvent::Focused(true) => {
                                                if let Err(error) = player::linux_x11::enable_native_touch(&popup_window) {
                                                    player::linux_embed::elog(&format!(
                                                        "discussion-popup: focus touch restore failed: {error}"
                                                    ));
                                                }
                                            }
                                            tauri::WindowEvent::Destroyed => {
                                                if let Some(main) = event_app.get_webview_window("main") {
                                                    let _ = main.set_focus();
                                                    if let Err(error) = player::linux_x11::enable_native_touch(&main) {
                                                        player::linux_embed::elog(&format!(
                                                            "discussion-popup: close touch restore failed: {error}"
                                                        ));
                                                    }
                                                }
                                            }
                                            _ => {}
                                        });
                                    }
                                    if gamescope && is_disqus && is_auth {
                                        // The cross-origin iframe cannot notify Svelte before calling
                                        // window.open. Tell the main view now, while this related popup
                                        // remains hidden; it reveals the exact popup after acknowledgement.
                                        let emitted = popup_app
                                            .get_webview_window("main")
                                            .is_some_and(|main| {
                                                main.emit(
                                                    "deck-keyboard-warning",
                                                    serde_json::json!({
                                                        "label": label,
                                                        "service": "Disqus",
                                                    }),
                                                )
                                                .is_ok()
                                            });
                                        if !emitted {
                                            // Never strand a login window if the main view is unavailable.
                                            let _ = window.show();
                                            let _ = window.set_focus();
                                        }
                                    }
                                    NewWindowResponse::Create { window }
                                }
                                Err(error) => {
                                    eprintln!("[discussion-popup] create failed: {error}");
                                    NewWindowResponse::Deny
                                }
                            }
                        } else if is_disqus && is_auth {
                            // Desktop WebView2/WebKit popup sizing is usable already.
                            NewWindowResponse::Allow
                        } else {
                            let _ = external_opener.opener().open_url(url.to_string(), None::<String>);
                            NewWindowResponse::Deny
                        }
                    });
                let main_window = desktop_webview::isolate_webview_data(
                    main_window,
                    &app.config().identifier,
                )
                .build()?;
                startup_trace::mark("window.built");

                // The window above is built hidden and `on_page_load` is the ONLY thing that ever
                // reveals it. When that first load never reaches Finished — a webview that fails to
                // start, an app-protocol read that errors, a hang fetching the first document — the
                // process stays alive holding a window nobody can see, with nothing printed. On
                // macOS that is indistinguishable from "the app won't launch": the icon bounces and
                // nothing opens. It is also unrecoverable, because the single-instance plugin hands
                // every later launch to this invisible instance instead of starting a fresh one, so
                // relaunching (and reinstalling) changes nothing until the process is killed by hand.
                // Reveal the window once the grace period lapses so a broken load presents as a
                // visible, quittable window rather than a headless process.
                {
                    let watchdog = main_window.clone();
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_secs(10));
                        if !matches!(watchdog.is_visible(), Ok(true)) {
                            eprintln!(
                                "[startup] first page load did not finish within 10s; showing the window anyway"
                            );
                            let _ = watchdog.show();
                            let _ = watchdog.set_focus();
                        }
                    });
                }

                // WebView2 environments must be created while Tauri is setting up its event loop.
                // Later construction from a WebView IPC callback leaves the new controller waiting
                // on the same UI thread. The hidden view stays inert until protected capture uses it.
                #[cfg(windows)]
                {
                    let overlay = WebviewWindowBuilder::new(
                        app,
                        CAPTURE_CONTROLS_WINDOW,
                        // This inert mirror has its own route. Opening it directly avoids loading
                        // the normal root page, changing the query string, then redirecting.
                        WebviewUrl::App("capture-overlay".into()),
                    )
                    .title("izumi capture controls")
                    .additional_browser_args(DESKTOP_WEBVIEW_ARGS)
                    .decorations(false)
                    .transparent(true)
                    .background_color(tauri::window::Color(0, 0, 0, 0))
                    .shadow(false)
                    .resizable(false)
                    .maximizable(false)
                    .minimizable(false)
                    .closable(false)
                    .skip_taskbar(true)
                    .always_on_top(false)
                    .focused(false)
                    .focusable(false)
                    .visible(false)
                    .parent(&main_window)
                    .and_then(|builder| builder.build());
                    match overlay {
                        Ok(overlay) => {
                            set_webview_transparent(&overlay);
                            let _ = overlay.set_ignore_cursor_events(true);
                            let _ = sync_capture_controls_overlay(&main_window, &overlay);
                        }
                        Err(error) => eprintln!("[capture-controls] create failed: {error}"),
                    }
                }
            }

            // Keep mpv's embedded child sized to the window on every resize (mpv)
            // doesn't auto-track the parent under tao). Covers maximize/restore/drag;
            // fullscreen toggles refit directly.
            #[cfg(windows)]
            if let Some(win) = app.get_webview_window("main") {
                // Opaque window, transparent webview background (Stremio model).
                set_webview_transparent(&win);
                install_webview_frame_scripts(&win);
                if let Ok(h) = win.hwnd() {
                    let raw = h.0 as isize;
                    // Create the mpv container child window HERE (main/UI thread) — NOT
                    // in the async `player_embed` command, where a window with no message
                    // pump makes the app "not responding". Reused for the app's lifetime.
                    let _ = ensure_container(raw);
                    win.on_window_event(move |event| {
                        if matches!(event, tauri::WindowEvent::Resized(_)) {
                            resize_mpv_child(raw);
                        }
                    });
                }
            }
            #[cfg(target_os = "macos")]
            if let Some(win) = app.get_webview_window("main") {
                // Do not create the mpv NSOpenGLView (or KVC the WKWebView) here.
                // v0.1.40 called prepare() from NSApplicationDidFinishLaunching; an
                // uncaught NSException aborted the process ~250ms after launch
                // (macOS 26 SIGABRT). The GL view is created on first player_embed.
                let w = win.clone();
                win.on_window_event(move |event| {
                    if matches!(event, tauri::WindowEvent::Resized(_)) {
                        player::macos_embed::resize(&w);
                    }
                });
            }
            // Linux: make the WebView background fully TRANSPARENT so the mpv video
            // subsurface below shows through the player's transparent areas. Accelerated
            // compositing is left ON (default) — it's REQUIRED for the frontend's
            // compositing-layer promotion (`will-change: transform` on the moving scrub
            // tooltip + popup menus) to actually recomposite-and-clear old positions;
            // forcing software rendering (policy=Never) makes that promotion a no-op and the
            // ghost trail returns. The menus must NOT use backdrop-filter (it samples a
            // backdrop the webview can't see — the video is a separate subsurface).
            #[cfg(target_os = "linux")]
            if let Some(win) = app.get_webview_window("main") {
                // Steam overrides the session's native touch default with left-click emulation for
                // this XWayland app. Change Gamescope back to passthrough after our window exists so
                // WebKitGTK receives real XI2 touch sequences and owns drag + kinetic scrolling,
                // including inside cross-origin discussion frames.
                let x11_game_mode = std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some()
                    && !player::linux_embed::is_wayland(&win);
                if x11_game_mode {
                    if let Err(e) = player::linux_x11::enable_native_touch(&win) {
                        player::linux_embed::elog(&format!("x11: native touch passthrough failed: {e}"));
                    }
                }
                let touch_win = win.clone();
                win.on_window_event(move |event| {
                    // Steam may rewrite its root property during an app-focus transition. Reassert
                    // passthrough after GTK receives focus; this remains compositor-level native
                    // input routing and does not synthesize or reinterpret any gestures.
                    if matches!(event, tauri::WindowEvent::Focused(true)) {
                        if player::linux_embed::is_wayland(&touch_win) {
                            return;
                        }
                        // Focus returning usually means an overlay closed, but Gamescope can also
                        // wobble focus during a valid swipe. Do not fake-release/warp an active or
                        // just-completed gesture; the webview watchdog handles a genuinely missing
                        // release after a quiet window.
                        player::linux_x11::unstick_pointer_if_idle();
                        if let Err(e) = player::linux_x11::enable_native_touch(&touch_win) {
                            player::linux_embed::elog(&format!("x11: focus touch passthrough failed: {e}"));
                        }
                    }
                });
                // The page writes the CEF migration file before it lets the window close
                // (engine-migration.ts, capped at 2 s). If the page is hung, close anyway.
                let close_win = win.clone();
                win.on_window_event(move |event| {
                    if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                        let close_win = close_win.clone();
                        std::thread::spawn(move || {
                            std::thread::sleep(std::time::Duration::from_secs(4));
                            let _ = close_win.destroy();
                        });
                    }
                });
                let native_touch_app = app.handle().clone();
                let _ = win.with_webview(move |pw| {
                    use glib::object::ObjectType;
                    use webkit2gtk::{
                        CookieAcceptPolicy, CookieManagerExt, SettingsExt,
                        UserContentInjectedFrames, UserContentManagerExt, UserScript,
                        UserScriptInjectionTime, WebContextExt, WebViewExt,
                        WebsiteDataManagerExt,
                    };
                    let wv = pw.inner();
                    wv.set_background_color(&gdk::RGBA::new(0.0, 0.0, 0.0, 0.0));
                    if x11_game_mode {
                        // SteamOS's WebKitGTK can defer its DOM compatibility mouse event until a
                        // finger lifts. Start only the hidden-player reveal from GTK's physical
                        // touch edge instead; returning Proceed preserves WebKit's normal touch,
                        // click, seekbar, and discussion-frame handling.
                        gtk::prelude::WidgetExtManual::add_events(
                            &wv,
                            gdk::EventMask::TOUCH_MASK,
                        );
                        let touch_app = native_touch_app.clone();
                        gtk::prelude::WidgetExt::connect_touch_event(&wv, move |_wv, event| {
                            if event.event_type() == gdk::EventType::TouchBegin {
                                let _ = touch_app.emit("gm-native-touch-begin", ());
                            }
                            glib::Propagation::Proceed
                        });
                    }
                    if std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some() {
                        // The comments iframe is created well after setup, so one all-frame user
                        // script reaches its cross-origin document without polling or DOM overlays.
                        if let Some(manager) = wv.user_content_manager() {
                            manager.add_script(&UserScript::new(
                                COMMENTS_TOUCH_SCROLL_SCRIPT,
                                UserContentInjectedFrames::AllFrames,
                                UserScriptInjectionTime::Start,
                                &[],
                                &[],
                            ));
                        }
                        // TAC's Cloudflare clearance and Disqus's login live in third-party
                        // discussion frames. WebKitGTK's tracking policy otherwise withholds those
                        // cookies after the related first-party popup closes, causing TAC to loop
                        // back to a blocked challenge and Disqus to appear signed out again.
                        if let Some(context) = wv.context() {
                            if let Some(cookies) = context.cookie_manager() {
                                cookies.set_accept_policy(CookieAcceptPolicy::Always);
                            }
                        }
                        if let Some(data) = wv.website_data_manager() {
                            data.set_itp_enabled(false);
                        }
                    }
                    // THE root fix for the ghost trails: turn off WebKitGTK 2.50 damage
                    // propagation (see disable_webkit_damage).
                    if let Some(settings) = wv.settings() {
                        // Gamescope passthrough lets WebKit's GTK drag/swipe gestures use this
                        // async path, including velocity-based native kinetic scrolling.
                        settings.set_enable_smooth_scrolling(true);
                        if std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some()
                            && crate::gm_perf::game_mode_uses_hardware_webkit()
                        {
                            use webkit2gtk::HardwareAccelerationPolicy;
                            settings.set_hardware_acceleration_policy(
                                HardwareAccelerationPolicy::OnDemand,
                            );
                        }
                        let sptr = settings.as_ptr() as *mut std::ffi::c_void;
                        unsafe { disable_webkit_damage(sptr) };
                    }
                });
                // One-shot compositor capability probe (logs to izumi-embed.log). Decides the
                // Game-mode video-overlay architecture from measured facts — does gamescope's
                // XWayland report an RGBA/composited screen, and does its Wayland socket expose
                // wl_subcompositor. No-op effect on the running player; pure diagnostics.
                // Opt-in: it opens up to five throwaway Wayland connections (registry roundtrip
                // each), writes ~15 log lines and swaps WAYLAND_DISPLAY process-wide, all on the
                // main thread before the first paint. Nothing consumes the answer at runtime.
                if std::env::var_os("IZUMI_COMPOSITOR_PROBE").is_some() {
                    player::linux_embed::probe_compositor(&win);
                }
            }
            #[cfg(not(any(windows, target_os = "linux")))]
            let _ = app;
            startup_trace::mark("setup.done");
            Ok(())
        });

    // Desktop keeps the full native-player + updater command set. Android registers only the
    // shared HTTP-bridge / DoH / downloads commands — the libmpv player, gamepad, scrub, updater,
    // and multi-window OAuth commands don't exist there (playback is delegated to an external app).
    #[cfg(not(target_os = "android"))]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(player::PlayerHandle::new())
        .manage(desktop_presence::DesktopPresence::default())
        .invoke_handler(route_player_commands(tauri::generate_handler![
            greet,
            reset::reset_local_data,
            open_developer_tools,
            take_pending_magnet,
            take_pending_open_files,
            player_play,
            player_play_embedded,
            prepare_player,
            player_embed,
            close_player,
            player_is_game_mode,
            player_compositor_path,
            player_gm_overlay,
            player_gm_dock,
            player_gm_dynamic_overlay,
            gamepad_start,
            gamepad_stop,
            gamepad_trigger_state,
            spawn_external_player,
            player_get_property,
            player_editor_snapshot,
            player_frame_snapshot,
            player_sprite_start,
            player_thumb_tile,
            player_thumb_info,
            clear_video_cache,
            cache_usage,
            clear_cache,
            set_webview_zoom,
            restore_native_touch,
            native_touch_hold,
            gm_touch_unstick,
            gm_log,
            engine_migration_write,
            set_webview_accel,
            steam_show_osk,
            discussion_popup_complete,
            resolve_deck_login_popup,
            set_tac_verification_config,
            player_prefetch,
            http_get,
            opensubtitles_moviehash,
            subtitle_fonts::subtitle_fonts_save,
            subtitle_fonts::subtitle_fonts_fetch,
            embedded_subtitles::embedded_subtitle_cues,
            plugin_signin::plugin_signin_listen,
            plugin_signin::plugin_signin_wait,
            plugin_signin::plugin_signin_cancel,
            http_post,
            ext_fetch,
            http_cancel,
            extension_package::extension_install,
            extension_package::extension_install_url,
            extension_package::extension_install_aniyomi_url,
            extension_package::extension_list,
            store_trust::store_verify_index,
            extension_package::extension_remove,
            extension_service::extension_service_ensure,
            extension_service::extension_service_settings,
            extension_service::extension_service_settings_save,
            extension_service::extension_service_stop,
            jvm_extensions::jvm_extension_set_debug,
            jvm_extensions::jvm_extension_sources,
            jvm_extensions::jvm_extension_call,
            jvm_extensions::jvm_extension_cancel,
            jvm_extensions::jvm_extension_reload,
            set_doh,
            set_player_cache,
            player_set_render_opts,
            player_set_enhancement_opts,
            player_set_dolby_opts,
            player_dolby_capabilities,
            ensure_upscale_shader,
            set_idle_inhibit,
            write_text_file,
            read_subtitle_file,
            updater_check,
            updater_install,
            is_flatpak,
            flatpak_current_channel,
            flatpak_update_check,
            flatpak_update_install,
            player_tracks,
            player_chapters,
            player_toggle_fullscreen,
            player_exit_fullscreen,
            player_toggle_pip,
            player_set_inset,
            player_screenshot,
            save_player_png,
            capture_webview_png,
            capture_webview_jpeg,
            capture_controls_overlay_sync,
            capture_controls_overlay_prepare,
            capture_controls_overlay_present,
            capture_controls_overlay_hide,
            capture_player_surface,
            drm_gif_start,
            drm_gif_frame,
            drm_gif_stop,
            drm_gif_abort,
            player_gif_start,
            player_gif_stop,
            player_gif_abort,
            player_capture_segment,
            widevine_status,
            widevine_download,
            widevine_accept,
            widevine_save,
            widevine_save_folder,
            widevine_save_cancel,
            widevine_remove,
            module_status,
            module_request,
            module_retry,
            module_release,
            startup_animation::startup_animation_set,
            startup_animation::startup_animation_clear,
            startup_animation::startup_animation_info,
            startup_animation::startup_animation_url,
            pending_pack::pack_take_pending,
            player_diag,
            mpv_version,
            player_command,
            desktop_presence::desktop_presence_update,
            desktop_presence::desktop_presence_clear,
            player_add_subtitle,
            player_attach_subtitle_url,
            subsync::sync_subtitle,
            opensubtitles_login,
            oauth_capture,
            da_reaction_state,
            da_react,
            da_login,
            download::download_start,
            download::download_cancel,
            download::download_delete,
            download::download_dir_default,
            download::download_disk_space,
            startup_trace::startup_marks,
            download::reveal_in_folder,
            drm_download::drm_download_start,
            drm_download::drm_download_cancel,
            direct_torrent::torrent_engine_warmup,
            direct_torrent::torrent_metadata_prefetch,
            direct_torrent::torrent_list_files,
            direct_torrent::torrent_playback_cancel_start,
            direct_torrent::torrent_playback_url,
            direct_torrent::torrent_playback_player_attached,
            direct_torrent::torrent_playback_prepare_next,
            direct_torrent::torrent_playback_add_subtitle,
            direct_torrent::torrent_playback_health,
            direct_torrent::torrent_playback_buffer,
            direct_torrent::torrent_playback_first_frame,
            direct_torrent::torrent_playback_stop,
            cast_relay::cast_prepare_source,
            cast_relay::companion_publish_snapshot,
            desktop_cast::companion_discover,
            desktop_cast::desktop_cast_discover,
            desktop_cast::desktop_cast_start,
            desktop_cast::desktop_cast_status,
            desktop_cast::desktop_cast_control,
            desktop_cast::desktop_cast_stop,
            torrent_download::torrent_download_start,
            torrent_download::torrent_download_cancel,
            net_interfaces::list_network_interfaces,
            cloudflare_deploy::cloudflare_deployment_accounts,
            cloudflare_deploy::cloudflare_create_preview,
            cloudflare_deploy::cloudflare_deploy_worker,
            cloudflare_deploy::cloudflare_remove_bootstrap_secret,
            sync::sync_status,
            sync::sync_relay_config,
            sync::sync_set_relay,
            sync::sync_enable,
            sync::sync_disable,
            sync::sync_create,
            sync::sync_join,
            sync::sync_nearby_list,
            sync::sync_pairing_open,
            sync::sync_adopt_open,
            sync::sync_pair_nearby,
            sync::sync_offer_nearby,
            sync::sync_pair_respond,
            sync::sync_leave,
            sync::sync_write,
            sync::sync_read,
            watch_room::watch_room_host,
            watch_room::watch_room_join,
            watch_room::watch_room_exchange,
            watch_room::watch_room_leave,
            youtube_embed::youtube_embed_url,
            youtube_embed::youtube_embed_lan_url
        ]));

    #[cfg(target_os = "android")]
    let builder = builder.invoke_handler(tauri::generate_handler![
        greet,
        reset::reset_local_data,
        // Always answers None on Android (no argv), but keeping it registered means the shared
        // deep-link bootstrap doesn't have to branch per platform.
        take_pending_magnet,
        // The same for media files handed over by the OS: there is no argv on Android, but the
        // shared bootstrap need not branch.
        take_pending_open_files,
        module_status,
        module_request,
        module_retry,
        module_release,
        startup_animation::startup_animation_set,
        startup_animation::startup_animation_clear,
        startup_animation::startup_animation_info,
        startup_animation::startup_animation_url,
        pending_pack::pack_take_pending,
        // Android has no scrub tiles (playback is delegated), but it does accumulate the torrent,
        // subtitle and update buckets, and the Storage screen is shared.
        cache_usage,
        clear_cache,
        http_get,
        opensubtitles_moviehash,
        subtitle_fonts::subtitle_fonts_save,
        subtitle_fonts::subtitle_fonts_fetch,
        http_post,
        ext_fetch,
        http_cancel,
        extension_package::extension_install,
        extension_package::extension_install_url,
        extension_package::extension_install_aniyomi_url,
        extension_package::extension_list,
        store_trust::store_verify_index,
        extension_package::extension_remove,
        jvm_extensions::jvm_extension_sources,
        jvm_extensions::jvm_extension_call,
        jvm_extensions::jvm_extension_cancel,
        jvm_extensions::jvm_extension_reload,
        set_doh,
        write_text_file,
        updater_download_apk,
        android_gif_encode,
        opensubtitles_login,
        player_add_subtitle,
        oauth_capture,
        download::download_start,
        download::download_cancel,
        download::download_delete,
        download::download_dir_default,
        download::download_disk_space,
        startup_trace::startup_marks,
        download::reveal_in_folder,
        direct_torrent::torrent_engine_warmup,
        direct_torrent::torrent_metadata_prefetch,
        direct_torrent::torrent_list_files,
        direct_torrent::torrent_playback_cancel_start,
        direct_torrent::torrent_playback_url,
        direct_torrent::torrent_playback_player_attached,
        direct_torrent::torrent_playback_prepare_next,
        direct_torrent::torrent_playback_health,
        direct_torrent::torrent_playback_buffer,
        direct_torrent::torrent_playback_first_frame,
        direct_torrent::torrent_playback_stop,
        cast_relay::cast_prepare_source,
        cast_relay::companion_publish_snapshot,
        youtube_embed::youtube_embed_url,
        youtube_embed::youtube_embed_lan_url,
        torrent_download::torrent_download_start,
        torrent_download::torrent_download_cancel,
        net_interfaces::list_network_interfaces,
        cloudflare_deploy::cloudflare_deployment_accounts,
        cloudflare_deploy::cloudflare_create_preview,
        cloudflare_deploy::cloudflare_deploy_worker,
        cloudflare_deploy::cloudflare_remove_bootstrap_secret,
        sync::sync_status,
        sync::sync_relay_config,
        sync::sync_set_relay,
        sync::sync_enable,
        sync::sync_disable,
        sync::sync_create,
        sync::sync_join,
        sync::sync_nearby_list,
        sync::sync_pairing_open,
        sync::sync_adopt_open,
        sync::sync_pair_nearby,
        sync::sync_offer_nearby,
        sync::sync_pair_respond,
        sync::sync_leave,
        sync::sync_write,
        sync::sync_read,
        watch_room::watch_room_host,
        watch_room::watch_room_join,
        watch_room::watch_room_exchange,
        watch_room::watch_room_leave
    ]);

    // "Full" Android flavor only: the embedded libmpv player plugin (registers its own
    // plugin:mpv|* commands). Absent in the "lite" build, which delegates to an external player.
    #[cfg(all(target_os = "android", feature = "android-mpv"))]
    let builder = builder.plugin(tauri_plugin_mpv::init());

    // UI-wide haptics on mobile (both Android flavors + iOS). Desktop never registers this — the
    // JS wrapper (src/lib/haptics.ts) also gates on $isAndroid, so nothing calls it off-mobile.
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let builder = builder.plugin(tauri_plugin_haptics::init());

    startup_trace::mark("builder");
    builder
        .build(isolate_dev_context(tauri::generate_context!()))
        .expect("error while running tauri application")
        .run(|_app, _event| {
            // macOS hands over files opened at launch or later as an event, never as arguments.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &_event {
                queue_open_files(
                    urls.iter()
                        .filter_map(|url| url.to_file_path().ok())
                        .map(|path| path.to_string_lossy().into_owned())
                        .collect(),
                    Some(_app),
                );
            }
            #[cfg(not(target_os = "android"))]
            if let tauri::RunEvent::Exit = _event {
                extension_service::stop_all_on_exit(_app);
            }
        });
}

#[cfg(not(target_os = "android"))]
fn isolate_dev_context(context: tauri::Context) -> tauri::Context {
    crate::desktop_webview::isolate_dev_context(context)
}

#[cfg(target_os = "android")]
fn isolate_dev_context(context: tauri::Context) -> tauri::Context {
    context
}

#[cfg(test)]
#[cfg(not(target_os = "android"))]
mod discussanime_reaction_tests {
    use super::*;

    #[test]
    fn builds_and_escapes_the_reaction_endpoint() {
        let url =
            da_reaction_url("https://discussanime.moe/ignored?x=1#frag", "thread/12?#").unwrap();
        assert_eq!(
            url.as_str(),
            "https://discussanime.moe/api/threads/by-identifier/thread%2F12%3F%23/reaction"
        );
    }

    #[test]
    fn rejects_non_forum_and_insecure_reaction_bases() {
        assert!(da_reaction_url("https://example.com", "thread-12").is_err());
        assert!(da_reaction_url("http://discussanime.moe", "thread-12").is_err());
        assert!(da_reaction_url("https://notdiscussanime.moe", "thread-12").is_err());
        assert!(da_reaction_url("https://discussanime.moe", "").is_err());
    }
}

#[cfg(test)]
#[cfg(not(target_os = "android"))]
mod player_thread_tests {
    use super::*;

    /// A renamed command would silently drop back onto the UI thread. Each name must stay a sync
    /// command (async ones already run off it) registered in the desktop handler.
    #[test]
    fn player_thread_commands_are_registered_sync_commands() {
        let source = include_str!("lib.rs").replace("\r\n", "\n");
        for name in PLAYER_THREAD_COMMANDS {
            assert!(
                source.contains(&format!("#[tauri::command]\nfn {name}(")),
                "{name} is not a sync command"
            );
            assert!(
                source.contains(&format!("\n            {name},\n")),
                "{name} is not registered"
            );
        }
    }
}

#[cfg(test)]
#[cfg(not(target_os = "android"))]
mod flatpak_channel_tests {
    use super::*;

    const INFO: &str = r#"[Application]
name=com.nicho.izumi

[Instance]
instance-id=123
app-path=/home/deck/.local/share/flatpak/app/com.nicho.izumi/x86_64/beta/active/files
app-commit=abc123
branch=beta
arch=x86_64
"#;

    #[test]
    fn reads_the_running_branch_from_instance_metadata() {
        assert_eq!(
            flatpak_metadata_value(INFO, "Instance", "branch").as_deref(),
            Some("beta")
        );
        assert_eq!(
            flatpak_metadata_value(INFO, "Instance", "app-path").as_deref(),
            Some("/home/deck/.local/share/flatpak/app/com.nicho.izumi/x86_64/beta/active/files")
        );
    }

    #[test]
    fn does_not_take_a_same_named_key_from_another_section() {
        assert_eq!(flatpak_metadata_value(INFO, "Application", "branch"), None);
        assert_eq!(flatpak_metadata_value(INFO, "Instance", "missing"), None);
    }
}

#[cfg(test)]
#[cfg(not(target_os = "android"))]
mod subtitle_cache_tests {
    use super::*;

    #[test]
    fn atomic_write_roundtrips_and_blake3_is_stable() {
        let bytes = b"1\n00:00:01,000 --> 00:00:02,000\nHi\n";
        let h1 = blake3::hash(bytes).to_hex().to_string();
        let h2 = blake3::hash(bytes).to_hex().to_string();
        assert_eq!(h1, h2);
        assert_eq!(h1.len(), 64);
        let dir = std::env::temp_dir().join("izumi_sub_atomic_test");
        std::fs::create_dir_all(&dir).unwrap();
        let out = dir.join(format!("{h1}.srt"));
        let _ = std::fs::remove_file(&out);
        write_text_atomic(&out, bytes).unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), bytes);
        let _ = std::fs::remove_file(&out);
    }
}

#[cfg(test)]
#[cfg(not(target_os = "android"))]
mod subtitle_charset_tests {
    use super::*;

    #[test]
    fn strips_utf8_bom() {
        assert_eq!(normalize_subtitle_charset(b"\xEF\xBB\xBFHello"), "Hello");
    }

    #[test]
    fn decodes_utf16le_bom() {
        assert_eq!(normalize_subtitle_charset(b"\xFF\xFEH\x00i\x00"), "Hi");
    }

    #[test]
    fn decodes_utf16be_bom() {
        assert_eq!(normalize_subtitle_charset(b"\xFE\xFF\x00H\x00i"), "Hi");
    }

    #[test]
    fn decodes_windows_1252() {
        let src = "Voilà déjà là où l'été était très agréable à Genève";
        let (bytes, _, _) = encoding_rs::WINDOWS_1252.encode(src);
        assert_eq!(normalize_subtitle_charset(&bytes), src);
    }

    #[test]
    fn decodes_shift_jis() {
        let src = "これは日本語の字幕ファイルです。文字化けせずに正しく表示されることを確認するテストです。";
        let (bytes, _, _) = encoding_rs::SHIFT_JIS.encode(src);
        assert_eq!(normalize_subtitle_charset(&bytes), src);
    }
}

#[cfg(test)]
#[cfg(not(target_os = "android"))]
mod subtitle_zip_tests {
    use super::*;

    fn make_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        use std::io::Write;
        let mut buf = Vec::new();
        {
            let mut w = zip::ZipWriter::new(std::io::Cursor::new(&mut buf));
            let opts = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Deflated);
            for (name, data) in entries {
                w.start_file(*name, opts).unwrap();
                w.write_all(data).unwrap();
            }
            w.finish().unwrap();
        }
        buf
    }

    #[test]
    fn picks_first_srt() {
        let zip = make_zip(&[
            ("readme.txt", b"hi"),
            ("Subs/movie.ass", b"[Script Info]"),
            (
                "Subs/movie.srt",
                b"1\n00:00:01,000 --> 00:00:02,000\nHello\n",
            ),
        ]);
        assert_eq!(
            unzip_subtitle(&zip, None).unwrap(),
            b"1\n00:00:01,000 --> 00:00:02,000\nHello\n"
        );
    }

    #[test]
    fn falls_back_to_ass() {
        let zip = make_zip(&[("a.txt", b"x"), ("b.ass", b"[Events]")]);
        assert_eq!(unzip_subtitle(&zip, None).unwrap(), b"[Events]");
    }

    #[test]
    fn errors_when_no_subtitle() {
        let zip = make_zip(&[("a.txt", b"x"), ("b.nfo", b"y")]);
        assert!(unzip_subtitle(&zip, None).is_err());
    }

    #[test]
    fn a_season_pack_yields_the_requested_episode() {
        // Real pack layout: the archive does not list its episodes in order.
        let zip = make_zip(&[
            ("Show.S01E28.WEBRip.en.srt", b"twenty-eight"),
            ("Show.S01E01.WEBRip.en.srt", b"one"),
            ("Show.S01E02.WEBRip.en.srt", b"two"),
        ]);
        assert_eq!(unzip_subtitle(&zip, Some(2)).unwrap(), b"two");
        assert_eq!(unzip_subtitle(&zip, Some(28)).unwrap(), b"twenty-eight");
        // A season pack without the episode must not hand back another episode's file.
        assert!(unzip_subtitle(&zip, Some(5)).is_err());
    }

    #[test]
    fn an_episode_number_never_rejects_a_single_episode_archive() {
        let zip = make_zip(&[("Show - S01E01.English[SDH].ass", b"[Events]")]);
        assert_eq!(unzip_subtitle(&zip, Some(13)).unwrap(), b"[Events]");
        let zip = make_zip(&[("English.srt", b"en"), ("English SDH.srt", b"sdh")]);
        assert_eq!(unzip_subtitle(&zip, Some(4)).unwrap(), b"en");
    }
}

#[cfg(test)]
mod opensubtitles_hash_tests {
    use super::*;

    #[test]
    fn sums_size_head_and_tail_with_wrapping() {
        let mut head = vec![0u8; OPENSUBTITLES_CHUNK as usize];
        let mut tail = vec![0u8; OPENSUBTITLES_CHUNK as usize];
        head[..8].copy_from_slice(&1u64.to_le_bytes());
        tail[..8].copy_from_slice(&2u64.to_le_bytes());
        assert_eq!(
            opensubtitles_hash(131_072, &head, &tail).unwrap(),
            "0000000000020003"
        );
    }

    #[test]
    fn rejects_incomplete_chunks() {
        assert!(opensubtitles_hash(131_072, &[0; 8], &[0; 8]).is_err());
    }
}

#[cfg(test)]
#[cfg(not(target_os = "android"))]
mod subtitle_login_tests {
    use super::*;

    #[test]
    fn parses_vip_login() {
        let body = r#"{"token":"eyJTEST","status":200,"base_url":"vip-api.opensubtitles.com","user":{"allowed_downloads":1000,"level":"VIP member","vip":true,"user_id":42}}"#;
        let s = parse_opensubtitles_login(body, 1_000_000).unwrap();
        assert_eq!(s.token, "eyJTEST");
        assert_eq!(s.base_url, "https://vip-api.opensubtitles.com/api/v1");
        assert_eq!(s.allowed_downloads, 1000);
        assert_eq!(s.remaining, 1000);
        assert_eq!(s.level, "VIP member");
        assert_eq!(s.expires_at, 1_000_000 + 11 * 60 * 60 * 1000);
    }

    #[test]
    fn parses_free_login() {
        let body = r#"{"token":"free1","user":{"allowed_downloads":20,"level":"Sub leecher"}}"#;
        let s = parse_opensubtitles_login(body, 0).unwrap();
        assert_eq!(s.token, "free1");
        assert_eq!(s.base_url, "");
        assert_eq!(s.allowed_downloads, 20);
        assert_eq!(s.remaining, 20);
    }

    #[test]
    fn rejects_login_without_token() {
        assert!(parse_opensubtitles_login("{}", 0).is_err());
    }
}

#[cfg(test)]
mod deep_link_tests {
    use super::*;

    #[test]
    fn picks_up_a_magnet_launch_argument() {
        let url = "magnet:?xt=urn:btih:abc&dn=Some+Release";
        assert_eq!(magnet_from_args(["izumi.exe", url]).as_deref(), Some(url));
        // Windows hands the scheme back with whatever casing the source page used.
        assert!(magnet_from_args(["izumi", "MAGNET:?xt=urn:btih:abc"]).is_some());
    }

    #[test]
    fn ignores_everything_that_is_not_a_lone_magnet_argument() {
        assert_eq!(magnet_from_args(["izumi"]), None);
        assert_eq!(magnet_from_args(["izumi", "--flag"]), None);
        assert_eq!(magnet_from_args(["izumi", "izumi://anime/21"]), None);
        assert_eq!(magnet_from_args(["izumi", "magnet:"]), None);
        // More than one argument means a normal CLI invocation, not a link launch.
        assert_eq!(
            magnet_from_args(["izumi", "magnet:?xt=urn:btih:abc", "extra"]),
            None
        );
    }

    /// The user-hostile default this guards against: a `magnet` entry in the plugin's desktop
    /// scheme list makes the Windows installer and the Linux .desktop file claim the scheme with
    /// no consent, displacing whatever torrent client the user already chose.
    #[test]
    fn config_never_claims_the_magnet_scheme_automatically() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let deep_link = &config["plugins"]["deep-link"];
        let desktop = deep_link["desktop"]["schemes"].as_array().unwrap();
        assert!(desktop.iter().any(|s| s == "izumi"));
        assert!(
            !desktop.iter().any(|s| s == "magnet"),
            "magnet must never be registered"
        );
        // Android intent filters are generated from `mobile` only; an absent block means izumi://
        // links silently do nothing there.
        let mobile = deep_link["mobile"].as_array().unwrap();
        assert!(mobile.iter().any(|d| d["scheme"]
            .as_array()
            .is_some_and(|s| s.iter().any(|s| s == "izumi"))));
    }

    #[test]
    fn picks_up_media_files_from_the_command_line() {
        let episode = "C:\\Videos\\Show S01\\Episode 1.mkv";
        assert_eq!(
            open_files_from_args(["izumi.exe", episode], None),
            Some(vec![episode.to_string()])
        );
        // Several at once and in either letter case; flags, links and other files are left alone.
        assert_eq!(
            open_files_from_args(
                [
                    "izumi",
                    "--minimized",
                    "a.MKV",
                    "b.ass",
                    "c.torrent",
                    "izumi://anime/21",
                    // A magnet's display name can end in a video extension.
                    "magnet:?xt=urn:btih:abc&dn=Show.S01.mkv",
                    "notes.txt",
                ],
                None
            ),
            Some(vec![
                "a.MKV".to_string(),
                "b.ass".to_string(),
                "c.torrent".to_string()
            ])
        );
        // A relative path came from a terminal: it is taken from where that instance was launched.
        let dir = std::path::Path::new("/home/viewer");
        assert_eq!(
            open_files_from_args(["izumi", "Episode 2.mp4"], Some(dir)),
            Some(vec![dir
                .join("Episode 2.mp4")
                .to_string_lossy()
                .into_owned()])
        );
        assert_eq!(open_files_from_args(["izumi"], None), None);
    }

    #[test]
    fn handed_over_files_are_kept_until_the_frontend_takes_them_once() {
        queue_open_files(Vec::new(), None);
        assert_eq!(take_pending_open_files(), None);
        queue_open_files(vec!["a.mkv".into()], None);
        queue_open_files(vec!["b.ass".into()], None);
        assert_eq!(
            take_pending_open_files(),
            Some(vec!["a.mkv".to_string(), "b.ass".to_string()])
        );
        assert_eq!(take_pending_open_files(), None);
    }

    /// The same consent rule as for magnets: a `fileAssociations` entry makes izumi the default
    /// program for that extension, because Tauri's installer writes the default of
    /// `Software\Classes\.ext` for each one. Opening files stays something the viewer asks for.
    #[test]
    fn config_never_claims_file_extensions_automatically() {
        for text in [
            include_str!("../tauri.conf.json"),
            include_str!("../tauri.dev.conf.json"),
        ] {
            let config: serde_json::Value = serde_json::from_str(text).unwrap();
            assert!(
                config["bundle"].get("fileAssociations").is_none(),
                "file associations must never be registered"
            );
        }
    }
}

