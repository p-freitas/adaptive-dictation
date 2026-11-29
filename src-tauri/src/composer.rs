//! Live Composer: a floating editor where recognized speech and the user's own
//! edits meet before the text is inserted into the app the user was in.
//!
//! The composer window (`src/composer`) owns the document and reconciles
//! recognition with manual edits. This module owns the session around it:
//! the destination window, the recording segments (a pause ends one, resume
//! starts the next), and inserting the final text.
//!
//! Each segment is an ordinary recording (same microphone, VAD, model and
//! history as Quick Dictation) with live preview forced on, see
//! [`crate::actions::begin_recording`].

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use log::{debug, error, info, warn};
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_specta::Event;

use crate::actions::{self, RecordingUi};
use crate::managers::audio::AudioRecordingManager;
use crate::managers::history::HistoryManager;
use crate::managers::model::ModelManager;
use crate::managers::transcription::{Transcription, TranscriptionManager};
use crate::settings::get_settings;
use crate::tray::{set_tray_state, TrayIconState};

pub const WINDOW_LABEL: &str = "composer";
pub const BINDING_ID: &str = "live_composer";

/// Set while a composer segment records, so microphone levels also reach the
/// composer window (they normally go to the overlay only).
pub static LEVELS_TO_COMPOSER: AtomicBool = AtomicBool::new(false);

/// Corrections kept in memory for the future learning phase. Never persisted.
const CORRECTION_LOG_LIMIT: usize = 500;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum ComposerEventKind {
    /// A new session began; the window resets.
    Opened,
    SegmentStarted,
    /// A segment ended. `text` is its final text, or None when it produced no
    /// usable result (the window keeps what it showed).
    SegmentFinal,
    RecordingFailed,
    /// The Live Composer shortcut was pressed while the window is open: the
    /// window stops recording and inserts the text.
    Toggle,
    /// The window's close button was pressed.
    CloseRequested,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type, tauri_specta::Event)]
pub struct ComposerEvent {
    pub session: u64,
    pub kind: ComposerEventKind,
    pub stream: Option<u64>,
    pub text: Option<String>,
    /// An error code (see `composer.errors.*` in the translations).
    pub error: Option<String>,
}

/// How the selected model shows text while recording.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum LivePreview {
    /// The model decodes audio incrementally (a streaming model).
    Stream,
    /// The open stretch of audio is re-decoded about once a second; chunks
    /// already cut at pauses are final.
    Chunked,
}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct ComposerSnapshot {
    /// 0 when no session is open.
    pub session: u64,
    pub stream: Option<u64>,
    pub recording: bool,
    /// Title of the window the text will be inserted into, if one was captured.
    pub target: Option<String>,
    pub language: String,
    pub model: Option<String>,
    pub preview: LivePreview,
    /// Show the pause/stop/cancel/copy/insert buttons.
    pub show_controls: bool,
}

/// One manual change to recognized text, as the composer window reports it.
/// Kept in memory only, as raw material for the learning phase.
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CorrectionRecord {
    pub kind: String,
    pub original: String,
    pub corrected: String,
    pub before: String,
    pub after: String,
    pub likely_recognition_fix: bool,
}

/// A correction with the session facts learning will need.
#[derive(Clone, Debug)]
#[allow(dead_code)] // read by the learning phase
pub struct CorrectionEvent {
    pub session: u64,
    pub model: String,
    pub language: String,
    pub at: chrono::DateTime<chrono::Utc>,
    pub record: CorrectionRecord,
}

#[derive(Clone, Copy)]
struct Segment {
    stream: u64,
    cancel_generation: u64,
}

#[derive(Default)]
struct State {
    session: u64,
    open: bool,
    target: Option<target::PasteTarget>,
    target_title: Option<String>,
    segment: Option<Segment>,
    /// A segment is being finalized; a new one can't start until it ends.
    finishing: bool,
}

#[derive(Default)]
pub struct ComposerManager {
    state: Mutex<State>,
    next_session: AtomicU64,
    corrections: Mutex<VecDeque<CorrectionEvent>>,
}

impl ComposerManager {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Whether a composer segment is recording (the microphone is the composer's).
    pub fn is_recording(&self) -> bool {
        self.lock().segment.is_some()
    }

    #[allow(dead_code)] // read by the learning phase
    pub fn corrections(&self) -> Vec<CorrectionEvent> {
        self.corrections
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .cloned()
            .collect()
    }
}

fn manager(app: &AppHandle) -> Arc<ComposerManager> {
    Arc::clone(&app.state::<Arc<ComposerManager>>())
}

fn emit(app: &AppHandle, session: u64, kind: ComposerEventKind) {
    ComposerEvent {
        session,
        kind,
        stream: None,
        text: None,
        error: None,
    }
    .send(app);
}

impl ComposerEvent {
    fn send(self, app: &AppHandle) {
        if let Err(e) = self.emit_to(app, WINDOW_LABEL) {
            warn!("Failed to emit composer event: {e}");
        }
    }
}

/// Logical size of the composer: a status line and three lines of text, plus
/// a row of buttons when the user turned them on.
const WIDTH: f64 = 520.0;
const HEIGHT: f64 = 96.0;
const CONTROLS_HEIGHT: f64 = 36.0;

fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        return Ok(window);
    }
    // A floating card like the recording overlay: no title bar, no taskbar
    // entry. It takes focus (unlike the overlay) so the user can type.
    let mut builder = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL,
        WebviewUrl::App("src/composer/index.html".into()),
    )
    .title("Live Composer")
    .inner_size(WIDTH, HEIGHT)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .visible(false);
    if let Some(data_dir) = crate::portable::data_dir() {
        builder = builder.data_directory(data_dir.join("webview"));
    }
    builder.build().map_err(|e| {
        error!("Failed to create the composer window: {e}");
        "window_failed".to_string()
    })
}

/// Where `show` last put the window. Found anywhere else when it hides, the
/// user dragged it there: that spot is saved and used from then on.
static PLACED_AT: Mutex<Option<tauri::PhysicalPosition<i32>>> = Mutex::new(None);

/// The saved spot, if it is still on a connected screen.
fn saved_position(app: &AppHandle, w: &WebviewWindow) -> Option<tauri::PhysicalPosition<i32>> {
    let (x, y) = get_settings(app).composer_position?;
    let on_screen = w.available_monitors().ok()?.iter().any(|m| {
        let (p, s) = (m.position(), m.size());
        // The card's top-left corner, a little inside so the window is grabbable.
        let (cx, cy) = (x + 40, y + 10);
        cx >= p.x && cy >= p.y && cx < p.x + s.width as i32 && cy < p.y + s.height as i32
    });
    on_screen.then_some(tauri::PhysicalPosition::new(x, y))
}

/// Shows the composer; `place` sizes it for the current settings and puts it
/// where the user last dragged it, else at the bottom center (like the overlay).
fn show(app: &AppHandle, place: bool) {
    match window(app) {
        Ok(w) => {
            if place {
                let height = if get_settings(app).composer_show_controls {
                    HEIGHT + CONTROLS_HEIGHT
                } else {
                    HEIGHT
                };
                match saved_position(app, &w) {
                    Some(at) => {
                        let _ = w.set_size(tauri::LogicalSize::new(WIDTH, height));
                        let _ = w.set_position(at);
                    }
                    None => crate::overlay::place_like_overlay(app, &w, WIDTH, height),
                }
                *PLACED_AT.lock().unwrap_or_else(|e| e.into_inner()) = w.outer_position().ok();
            }
            let _ = w.show();
            if let Err(e) = w.set_focus() {
                debug!("Composer window could not take focus: {e}");
            }
        }
        Err(e) => error!("Composer window unavailable: {e}"),
    }
}

fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(WINDOW_LABEL) {
        let placed = *PLACED_AT.lock().unwrap_or_else(|e| e.into_inner());
        if let (Ok(now), Some(at)) = (w.outer_position(), placed) {
            if now != at {
                let mut settings = get_settings(app);
                settings.composer_position = Some((now.x, now.y));
                crate::settings::write_settings(app, settings);
            }
        }
        let _ = w.hide();
    }
}

/// The Live Composer shortcut: opens a session and starts recording, or, with
/// the window already open, asks it to finish and insert.
/// Runs on its own thread: opening the window and the microphone blocks, and
/// the shortcut callback may be on the main thread.
pub fn on_shortcut(app: &AppHandle) {
    let app = app.clone();
    if let Err(e) = std::thread::Builder::new()
        .name("composer-open".into())
        .spawn(move || open_or_toggle(&app))
    {
        error!("Failed to start the composer thread: {e}");
    }
}

fn open_or_toggle(app: &AppHandle) {
    let cm = manager(app);
    let open_session = {
        let state = cm.lock();
        state.open.then_some(state.session)
    };
    if let Some(session) = open_session {
        // The window finishes and inserts; showing it here could bring it
        // back after it hid to paste.
        emit(app, session, ComposerEventKind::Toggle);
        return;
    }
    if app.state::<Arc<AudioRecordingManager>>().is_recording() {
        info!("Live Composer not opened: a Quick Dictation recording is in progress");
        return;
    }

    // Before the composer takes focus: remember where the text goes.
    let target = target::PasteTarget::capture();
    let session = cm.next_session.fetch_add(1, Ordering::SeqCst) + 1;
    {
        let mut state = cm.lock();
        *state = State {
            session,
            open: true,
            target_title: target.as_ref().map(|t| t.title.clone()),
            target,
            segment: None,
            finishing: false,
        };
    }
    show(app, true);
    emit(app, session, ComposerEventKind::Opened);
    if let Err(code) = start_segment(app) {
        ComposerEvent {
            session,
            kind: ComposerEventKind::RecordingFailed,
            stream: None,
            text: None,
            error: Some(code),
        }
        .send(app);
    }
}

/// Starts a recording segment. Returns its stream id.
fn start_segment(app: &AppHandle) -> Result<u64, String> {
    let cm = manager(app);
    let session = {
        let state = cm.lock();
        if !state.open {
            return Err("no_session".into());
        }
        if state.segment.is_some() || state.finishing {
            return Err("busy".into());
        }
        state.session
    };
    if app.state::<Arc<AudioRecordingManager>>().is_recording() {
        return Err("busy".into());
    }
    let started = actions::begin_recording(app, BINDING_ID, RecordingUi::Composer)?;
    {
        let mut state = cm.lock();
        if state.session != session || !state.open {
            // Cancelled while the microphone opened.
            drop(state);
            discard_recording(app);
            return Err("no_session".into());
        }
        state.segment = Some(Segment {
            stream: started.stream,
            cancel_generation: started.cancel_generation,
        });
    }
    LEVELS_TO_COMPOSER.store(true, Ordering::Release);
    ComposerEvent {
        session,
        kind: ComposerEventKind::SegmentStarted,
        stream: Some(started.stream),
        text: None,
        error: None,
    }
    .send(app);
    Ok(started.stream)
}

/// Stops and discards the composer's recording, if any.
fn discard_recording(app: &AppHandle) {
    let rm = app.state::<Arc<AudioRecordingManager>>();
    if rm.is_recording() {
        rm.cancel_recording();
    }
    app.state::<Arc<TranscriptionManager>>().cancel_stream();
    rm.remove_mute();
    LEVELS_TO_COMPOSER.store(false, Ordering::Release);
    set_tray_state(app, TrayIconState::Idle);
}

/// Ends the current segment. Its final text arrives as a `SegmentFinal` event.
fn finish_segment(app: &AppHandle) -> Result<(), String> {
    let cm = manager(app);
    let (session, segment) = {
        let mut state = cm.lock();
        let Some(segment) = state.segment.take() else {
            return Ok(());
        };
        state.finishing = true;
        (state.session, segment)
    };
    LEVELS_TO_COMPOSER.store(false, Ordering::Release);
    set_tray_state(app, TrayIconState::Transcribing);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = transcribe_segment(&app, segment).await;
        let tm = app.state::<Arc<TranscriptionManager>>();
        tm.maybe_unload_immediately("composer segment");
        crate::memory::trim_freed_memory();
        let cm = manager(&app);
        let current = {
            let mut state = cm.lock();
            state.finishing = false;
            state.session == session && state.open
        };
        if state_is_idle(&app) {
            set_tray_state(&app, TrayIconState::Idle);
        }
        if !current {
            return; // the session was cancelled or replaced meanwhile
        }
        let (text, error) = match outcome {
            Ok(text) => (Some(text), None),
            Err(code) => (None, Some(code)),
        };
        ComposerEvent {
            session,
            kind: ComposerEventKind::SegmentFinal,
            stream: Some(segment.stream),
            text,
            error,
        }
        .send(&app);
    });
    Ok(())
}

fn state_is_idle(app: &AppHandle) -> bool {
    !app.state::<Arc<AudioRecordingManager>>().is_recording()
}

/// Stops the segment's recording and transcribes it: the live decode's
/// result, else a batch run. Saved to history like a Quick Dictation.
async fn transcribe_segment(app: &AppHandle, segment: Segment) -> Result<String, String> {
    let rm = Arc::clone(&app.state::<Arc<AudioRecordingManager>>());
    let tm = Arc::clone(&app.state::<Arc<TranscriptionManager>>());
    let hm = Arc::clone(&app.state::<Arc<HistoryManager>>());
    rm.remove_mute();
    let samples = {
        let rm = Arc::clone(&rm);
        tauri::async_runtime::spawn_blocking(move || {
            rm.stop_recording(BINDING_ID, segment.cancel_generation)
        })
        .await
        .map_err(|_| "transcription_failed".to_string())?
    };
    let Some(samples) = samples.filter(|s| !s.is_empty()) else {
        tm.cancel_stream();
        return Ok(String::new());
    };

    let file_name = format!("composer-{}.wav", chrono::Utc::now().timestamp_millis());
    let wav_path = hm.recordings_dir().join(&file_name);
    let wav_samples = samples.clone();
    let wav = tauri::async_runtime::spawn_blocking(move || {
        crate::audio_toolkit::save_wav_file(&wav_path, &wav_samples)
    });
    let tm_run = Arc::clone(&tm);
    let result = tauri::async_runtime::spawn_blocking(move || tm_run.transcribe_recording(samples))
        .await
        .map_err(|_| "transcription_failed".to_string())?;
    let wav_saved = matches!(wav.await, Ok(Ok(())));
    match result {
        Ok(Transcription { text, language }) => {
            if wav_saved {
                if let Err(e) = hm.save_entry(file_name, text.clone(), false, None, None, language)
                {
                    error!("Failed to save composer history entry: {e}");
                }
            }
            Ok(text)
        }
        Err(e) => {
            error!("Composer segment transcription failed: {e}");
            Err("transcription_failed".into())
        }
    }
}

fn end_session(app: &AppHandle) {
    let cm = manager(app);
    let had_segment = {
        let mut state = cm.lock();
        let had = state.segment.is_some();
        state.open = false;
        state.segment = None;
        state.target = None;
        state.target_title = None;
        had
    };
    if had_segment {
        discard_recording(app);
    }
    hide(app);
}

fn remember_corrections(app: &AppHandle, session: u64, records: Vec<CorrectionRecord>) {
    if records.is_empty() {
        return;
    }
    let settings = get_settings(app);
    let cm = manager(app);
    let mut log = cm.corrections.lock().unwrap_or_else(|e| e.into_inner());
    let at = chrono::Utc::now();
    for record in records {
        log.push_back(CorrectionEvent {
            session,
            model: settings.selected_model.clone(),
            language: settings.selected_language.clone(),
            at,
            record,
        });
    }
    while log.len() > CORRECTION_LOG_LIMIT {
        log.pop_front();
    }
    debug!("Composer kept {} corrections in memory", log.len());
}

/* ---------- commands ----------------------------------------------------- */

#[tauri::command]
#[specta::specta]
pub fn composer_snapshot(app: AppHandle) -> ComposerSnapshot {
    let settings = get_settings(&app);
    let model = app
        .state::<Arc<ModelManager>>()
        .get_model_info(&settings.selected_model);
    let preview = if model.as_ref().is_some_and(|m| m.supports_streaming) {
        LivePreview::Stream
    } else {
        LivePreview::Chunked
    };
    let cm = manager(&app);
    let state = cm.lock();
    ComposerSnapshot {
        session: if state.open { state.session } else { 0 },
        stream: state.segment.map(|s| s.stream),
        recording: state.segment.is_some(),
        target: state.target_title.clone(),
        language: settings.selected_language,
        model: model.map(|m| m.name),
        preview,
        show_controls: settings.composer_show_controls,
    }
}

/// Starts (or resumes) recording. Returns the new segment's stream id.
/// Async: opening the microphone blocks, and must not hold the main thread.
#[tauri::command]
#[specta::specta]
pub async fn composer_resume(app: AppHandle) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || start_segment(&app))
        .await
        .unwrap_or_else(|_| Err("mic_failed".to_string()))
}

/// Stops recording; the segment's final text follows as an event.
#[tauri::command]
#[specta::specta]
pub fn composer_pause(app: AppHandle) -> Result<(), String> {
    finish_segment(&app)
}

/// Discards the session: stops recording and hides the window.
#[tauri::command]
#[specta::specta]
pub fn composer_cancel(app: AppHandle) {
    end_session(&app);
}

/// Returns focus to the window captured at open and inserts `text` there.
/// On failure the composer comes back with the text intact.
#[tauri::command]
#[specta::specta]
pub async fn composer_insert(
    app: AppHandle,
    text: String,
    corrections: Vec<CorrectionRecord>,
) -> Result<(), String> {
    let cm = manager(&app);
    let (session, target) = {
        let state = cm.lock();
        if !state.open {
            return Err("no_session".into());
        }
        if state.segment.is_some() || state.finishing {
            return Err("busy".into());
        }
        (state.session, state.target.clone())
    };
    if text.trim().is_empty() {
        return Err("empty".into());
    }
    remember_corrections(&app, session, corrections);

    hide(&app);
    let app_for_paste = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        match target {
            Some(target) => target.restore(&app_for_paste)?,
            // Nothing captured: the previously active app gets focus back
            // when the composer hides.
            None => std::thread::sleep(std::time::Duration::from_millis(250)),
        }
        match crate::clipboard::paste_composed(text, app_for_paste) {
            Ok(crate::clipboard::PasteOutcome::Pasted) => Ok(()),
            Ok(crate::clipboard::PasteOutcome::Blocked) => Err("paste_blocked".to_string()),
            Err(e) => {
                error!("Composer paste failed: {e}");
                Err("paste_failed".to_string())
            }
        }
    })
    .await
    .unwrap_or_else(|_| Err("paste_failed".to_string()));

    match result {
        Ok(()) => {
            let mut state = cm.lock();
            if state.session == session {
                state.open = false;
                state.target = None;
                state.target_title = None;
            }
            Ok(())
        }
        Err(code) => {
            warn!("Composer insert failed: {code}");
            show(&app, false);
            Err(code)
        }
    }
}

/// Called for the composer window's close button: the window decides
/// (it asks before discarding text).
pub fn on_close_requested(app: &AppHandle) {
    let session = {
        let cm = manager(app);
        let state = cm.lock();
        state.open.then_some(state.session)
    };
    match session {
        Some(session) => {
            emit(app, session, ComposerEventKind::CloseRequested);
        }
        None => hide(app),
    }
}

/* ---------- destination window ------------------------------------------- */

/// The window the composer inserts into, captured before it takes focus.
///
/// Adapted from the experimental live-transcript editor by alanshurafa
/// (github.com/alanshurafa/Handy, branch codex/live-transcript-editor, MIT).
mod target {
    #[derive(Clone)]
    pub struct PasteTarget {
        pub title: String,
        #[cfg(target_os = "windows")]
        handle: isize,
        #[cfg(target_os = "windows")]
        process_id: u32,
    }

    #[cfg(target_os = "windows")]
    impl PasteTarget {
        /// The foreground window, unless it is one of ours.
        pub fn capture() -> Option<Self> {
            use windows::Win32::UI::WindowsAndMessaging::{
                GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
            };
            let hwnd = unsafe { GetForegroundWindow() };
            if hwnd.0.is_null() {
                return None;
            }
            let mut process_id = 0;
            unsafe { GetWindowThreadProcessId(hwnd, Some(&mut process_id)) };
            if process_id == 0 || process_id == std::process::id() {
                return None;
            }
            let mut buf = [0u16; 256];
            let len = unsafe { GetWindowTextW(hwnd, &mut buf) }.max(0) as usize;
            let title = String::from_utf16_lossy(&buf[..len]);
            log::debug!("Composer destination captured (process {process_id})");
            Some(Self {
                title,
                handle: hwnd.0 as isize,
                process_id,
            })
        }

        fn hwnd(&self) -> windows::Win32::Foundation::HWND {
            windows::Win32::Foundation::HWND(self.handle as *mut std::ffi::c_void)
        }

        /// Still the same window of the same process (handles get reused).
        fn valid(&self) -> bool {
            use windows::Win32::UI::WindowsAndMessaging::{GetWindowThreadProcessId, IsWindow};
            let mut pid = 0;
            unsafe { GetWindowThreadProcessId(self.hwnd(), Some(&mut pid)) };
            let alive = unsafe { IsWindow(Some(self.hwnd())).as_bool() };
            alive && pid == self.process_id
        }

        fn focused(&self) -> bool {
            use windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow;
            self.valid() && unsafe { GetForegroundWindow() } == self.hwnd()
        }

        /// Brings the window back to the foreground and waits until Windows
        /// confirms it. Our process is foreground (the composer had focus), so
        /// Windows allows the switch; nothing here bypasses its focus rules.
        pub fn restore(&self, app: &tauri::AppHandle) -> Result<(), String> {
            use windows::Win32::UI::WindowsAndMessaging::{
                IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE,
            };
            if !self.valid() {
                return Err("target_closed".into());
            }
            let handle = self.handle;
            let (tx, rx) = std::sync::mpsc::sync_channel(1);
            app.run_on_main_thread(move || {
                let hwnd = windows::Win32::Foundation::HWND(handle as *mut std::ffi::c_void);
                unsafe {
                    if IsIconic(hwnd).as_bool() {
                        let _ = ShowWindow(hwnd, SW_RESTORE);
                    }
                    let _ = SetForegroundWindow(hwnd);
                }
                let _ = tx.send(());
            })
            .map_err(|_| "focus_failed".to_string())?;
            rx.recv_timeout(std::time::Duration::from_secs(2))
                .map_err(|_| "focus_failed".to_string())?;
            // Activation completes asynchronously; wait for the real foreground.
            let deadline = std::time::Instant::now() + std::time::Duration::from_millis(700);
            while std::time::Instant::now() < deadline {
                if self.focused() {
                    // Let the target settle its own focus (caret) before pasting.
                    std::thread::sleep(std::time::Duration::from_millis(60));
                    return Ok(());
                }
                if !self.valid() {
                    return Err("target_closed".into());
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            Err("focus_failed".into())
        }
    }

    #[cfg(not(target_os = "windows"))]
    impl PasteTarget {
        /// Not implemented outside Windows yet: the composer pastes into
        /// whatever app regains focus when it hides.
        pub fn capture() -> Option<Self> {
            None
        }

        pub fn restore(&self, _app: &tauri::AppHandle) -> Result<(), String> {
            Err("focus_failed".into())
        }
    }
}
