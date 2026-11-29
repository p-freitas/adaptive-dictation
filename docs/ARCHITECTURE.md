# Architecture

Adaptive Dictation is Handy's architecture plus one new mode. Tauri 2: a Rust
backend (`src-tauri/`) and a React/TypeScript frontend (`src/`). The upstream
overview in [AGENTS.md](../AGENTS.md) (managers, commands/events, settings,
notices, i18n) still applies; this file covers what this project adds and the
parts of Handy it relies on.

## Handy components, as used here

| Area                                 | Where                                                                                                                                       | Notes                                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Microphone capture, device selection | `managers/audio.rs`, `handy-recorder`                                                                                                       | The app records from the selected device; the Windows default device is never changed.                      |
| Voice activity detection             | `audio_toolkit/vad`, `audio/sink.rs`                                                                                                        | Only speech frames reach the recording and the live decode.                                                 |
| Engines and models                   | `engine_supervisor/` (worker process), `managers/model.rs`, `catalog/`                                                                      | transcribe-cpp (GGUF/ggml). Windows x64: Vulkan + per-ISA CPU backends loaded at runtime; CPU always works. |
| Live decoding                        | `managers/transcription.rs` (`StreamRouter`, stream worker), `transcription/live.rs`, `transcription/chunked.rs`, `transcription/policy.rs` | Native streaming for streaming models; long-form chunking at pauses otherwise.                              |
| Global shortcuts                     | `shortcut/`, `transcription_coordinator.rs`                                                                                                 | Transcribe bindings go through the coordinator (push-to-talk/toggle); other bindings fire `start` on press. |
| Overlay                              | `overlay.rs`, `src/overlay`                                                                                                                 | Quick Dictation only.                                                                                       |
| Text insertion                       | `clipboard.rs`, `paste_tx/`                                                                                                                 | Clipboard + Ctrl+V (default), direct typing, external script; detects elevated windows.                     |
| History                              | `managers/history.rs`                                                                                                                       | SQLite + WAV files under the app data dir; retention settings apply.                                        |
| Custom words, filler removal         | `audio_toolkit/text.rs`, applied in `TranscriptionManager::complete`                                                                        | Applied to final text (not to live previews).                                                               |
| Settings                             | `settings.rs` (tauri-plugin-store)                                                                                                          |                                                                                                             |

## Quick Dictation

Unchanged Handy flow: shortcut → `TranscribeAction` → `begin_recording`
(`RecordingUi::Overlay`) → stop → `transcribe_recording` → post-processing →
history → paste. `begin_recording` is the former body of
`TranscribeAction::start`, extracted so the composer can share it; with
`RecordingUi::Overlay` it does exactly what it did before.

## Live Composer

```
 shortcut (live_composer)
        │
 composer.rs ── captures the foreground window (PasteTarget)
        │       shows the "composer" window, starts a segment
        ▼
 actions::begin_recording(RecordingUi::Composer)
        │   tm.start_stream(preview = true) → stream id
        ▼
 stream worker ── streaming model:  native stream ──────────┐
 (live.rs)     └─ other models:     ChunkedDecode + preview ─┤ StreamTextEvent
                                                             │ {stream, committed, tentative}
 pause / stop: composer_pause → stop_recording →             ▼
   transcribe_recording (final text) ── ComposerEvent ──▶ composer window (src/composer)
                                        segment_final        │ session.ts / reconcile.ts
 insert: composer_insert(text, corrections)  ◀───────────────┘
   → restore PasteTarget → clipboard::paste_composed
```

### Backend (`src-tauri/src/composer.rs`)

- **Session**: opened by the shortcut; holds the destination window, the
  recording segment in progress and a `finishing` flag. A new session id on
  every open; events carry it, so the window ignores late events from an
  earlier session.
- **Segments**: each recording is a normal Handy recording (same mic, VAD,
  model and history entry as Quick Dictation). Pause ends a segment and
  releases the microphone; resume starts a new one. This is how pause works
  without changing the audio pipeline.
- **Live text**: `start_stream(preview = true)`. A streaming model streams
  natively. Any other model is decoded with `LiveDecode::Chunked` plus
  preview (`policy::live_decode_for`): the chunker cuts the audio at pauses
  into chunks of about 30 s; each cut chunk is decoded once and becomes
  committed text, and the _open_ chunk (audio after the last cut, at most
  ~45 s) is re-decoded after every ~1 s of new speech, or after 350 ms
  without new audio, and shown as tentative text. This is periodic
  re-decoding, not streaming: the work per preview is bounded by the open
  chunk, never the whole recording, and the worker drains all queued audio
  before each preview, so it never falls behind. A failed preview only skips
  that preview.
- **Final text** of a segment is `transcribe_recording`: the live decode's
  result, or a batch run if it has none; custom words and filler removal
  apply. Failure keeps the text already shown (`segment_final` with no text).
- **Insert**: hides the composer, restores the destination (`PasteTarget::restore`
  verifies the same window of the same process is foreground again), then
  `clipboard::paste_composed`: always a clipboard paste (line breaks stay line
  breaks), never auto-submit, so text lands in the field and nothing is sent.
  On failure the composer comes back with the text and a specific error
  (window closed, focus refused, elevated window, paste failed). Windows only
  for now; elsewhere `PasteTarget::capture` returns `None` and the text goes
  to whatever app regains focus.
- **Coexistence**: Quick Dictation shortcuts are ignored while a composer
  segment records; the composer won't open during a Quick Dictation
  recording. The composer handles Escape in its own window and never
  registers Handy's global cancel shortcut.
- **Levels**: `LEVELS_TO_COMPOSER` routes microphone levels to the composer
  window while it records.

### Frontend (`src/composer/`)

- `reconcile.ts`: the document model. Recognition owns `base` (the whole
  transcript as it reads now); the user owns `overrides`, each replacing an
  _anchor_ range of `base` with the user's text (an empty anchor is an
  insertion; empty text is a deletion). The editor shows `base` with the
  overrides applied. On a recognition update the anchors are moved through a
  token diff (words/spaces/punctuation, common prefix and suffix skipped)
  of old → new base: changes outside anchors flow into the draft; changes
  inside an anchor never touch the user's text. Rules that matter:
  - an edit touching letters of a word takes over the whole word (typing
    right before a word is a separate insertion);
  - when a rewritten range also carries new speech, the anchor claims as
    many words as it covered, so new speech is not swallowed;
  - recognition "catching up" (the new text at the anchor starts with what
    the user wrote) re-anchors to that text, so the following speech shows
    and later rewrites of the word still lose to the user;
  - an edit that makes the text equal to the recognized text again hands the
    range back to recognition;
  - speech that arrives after a line break the user typed at the end goes
    after it, without leading spaces.
    Undo/redo stores override sets kept in current coordinates (re-anchored on
    every update), so undo never rolls back speech. The caret and selection stay
    on their text; a caret where speech lands moves on with it. Cost per update
    is one diff of what changed plus O(overrides).
- `session.ts`: speech goes where the caret is. `base` is built
  incrementally: the live segment's text is cut into _parts_ at each user
  edit or caret move (click, arrow keys), and each part sits at its own place
  in `base`. Each cut keeps the live text it was made after; on every update
  `cutIndex` finds where that text now ends by aligning words (case and
  punctuation ignored, since chunked previews re-decode and repunctuate the
  whole open chunk every second). Words the revision changed keep their count
  on the earlier side ("os" -> "o teste": "o" stays above a line break), and
  punctuation stuck to the last word stays with it. Known limit: speech can't land
  inside text the user typed; it goes after that run. Also stale-stream
  filtering, user input → edit, history.
- `Composer.tsx`: the window. An uncontrolled textarea (native editing,
  clipboard, IME, spell check), written only when recognition changes the
  draft, never during an IME composition. Keys: the Live Composer shortcut
  again stops and inserts (`Toggle` event), `Ctrl+Enter` stop & review /
  insert, `Esc` or the × cancel at once, `Ctrl+Z`/`Ctrl+Y`
  undo/redo, Enter and Shift+Enter insert a line break (no separate meaning).
  The window is a frameless, transparent, always-on-top card (520×96
  logical px: a status line and three lines of text) placed like the
  recording overlay (`overlay::place_like_overlay`) on open, unless the
  user dragged it elsewhere: then it reopens there, also after a restart
  (`composer_position` setting, used only while that spot is on a connected
  screen); its status line is a drag region and shows the model's name. Buttons appear only with the
  `composer_show_controls` setting (the window is then 36 px taller).

### Data for the learning phase

`reconcile.corrections(doc)` lists every difference between recognition and
the final text: `kind` (replace/insert/delete), `original` (what recognition
showed when the user edited, kept in `Override.origin` even if recognition
later agreed), `corrected`, recognized context before/after, and a
`likelyRecognitionFix` heuristic (small word-level replacement) to separate
recognition fixes from rewrites. After a successful insert they are sent to
Rust, where `learning::remember` (`src-tauri/src/learning/`) classifies each
one (`classify.rs`, `fix_of`), counts recognition fixes per session and
records changes back as negative evidence in `learning.db` (`store.rs`).
Only the fixed phrases, counts, model and language are stored, never the
context.

### Learning (phase 3)

`learning::applied()` is a shared snapshot of what learning changes,
rebuilt by `learning::publish` after every change to `learning.db` or the
`learn_from_corrections` setting (empty when it is off). The transcription
reads it in three places of `managers/transcription.rs`: the run's
vocabulary (hints, after the user's custom words), `post_process_transcription_text`
(phrase replacements, then fuzzy correction with active words added to the
custom words) and `emit_stream_text` (replacements in previews). The
composer gets the applied items in `ComposerSnapshot::learned`, marks them
with `reconcile.marks` on a backdrop behind the textarea, and asks
`learning_check` whether an edit will teach a word. Settings use
`learning_items`, `learning_delete`, `learning_delete_all`,
`learning_export` and `learning_import`.

## Extension points for later phases

- Learning (phase 3) is described above; its design and the choices made
  while implementing it are in
  [ROADMAP.md](ROADMAP.md#phase-3-learning-from-corrections).
- Phase 4 (adaptive engine): the decode choice is in one place
  (`transcription/policy.rs`); preview cadence and the open-chunk bound are
  constants in `transcription/chunked.rs` (`PREVIEW_STEP`, `PREVIEW_MIN`) and
  `audio_toolkit/chunking.rs`; Handy already exposes accelerator choice and
  model unload timeouts in settings, and `useMachineTier` in the frontend.
