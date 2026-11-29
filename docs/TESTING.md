# Testing

## Automated

Run from the repository root (Windows notes: [BUILD.md](../BUILD.md)).

| Command                                                                                           | What it covers                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cd src-tauri; cargo test --lib`                                                                  | Rust unit tests: Handy's suite plus the new decode-policy, chunker, paste-safety and learning (`learning::`) tests.                                                                                                                                                                                      |
| `bun run test:composer`                                                                           | Live Composer document model with simulated recognition events (`src/composer/reconcile.test.ts`).                                                                                                                                                                                                       |
| `bunx playwright test`                                                                            | Browser tests; `tests/composer.spec.ts` runs the real composer window and `tests/vocabulary.spec.ts` the Vocabulary list (`tests/harness/`) against a fake Tauri IPC. Needs `bunx playwright install chromium` once. If the dev server is slow to start, run `bunx vite dev` first and leave it running. |
| `bun run test:keyboard`                                                                           | Handy's keyboard helper checks.                                                                                                                                                                                                                                                                          |
| `bunx tsc --noEmit`, `bun run lint`, `bunx prettier --check .`, `cd src-tauri; cargo fmt --check` | Types, lint, formatting.                                                                                                                                                                                                                                                                                 |
| `bun run check:translations`                                                                      | Every locale has every key.                                                                                                                                                                                                                                                                              |

### Requirement coverage (phase 2)

| #   | Scenario                                          | Where                                                                                                                                                                                  |
| --- | ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Incremental transcription without edits           | `reconcile.test.ts` "incremental recognition…"                                                                                                                                         |
| 2–3 | Correction during recording; later model revision | `reconcile.test.ts` "a correction survives…", "multi-word correction…"; `composer.spec.ts` first test                                                                                  |
| 4   | Deleted words not reinserted                      | "deleted words are not reinserted"                                                                                                                                                     |
| 5   | Manual insertion mid-sentence                     | "text inserted mid-sentence…"                                                                                                                                                          |
| 6   | Paragraphs during recording                       | "a line break at the end…", "…in the middle…"; browser test (Enter)                                                                                                                    |
| 7–8 | Selection and caret preserved                     | "a selection keeps covering…", "caret mid-text stays put…"; browser test (caret checks)                                                                                                |
| 9   | Undo / redo                                       | "undo and redo affect only user edits", "typing coalesces…"; browser test (Ctrl+Z / Ctrl+Y)                                                                                            |
| 10  | Pause and resume                                  | "pause/resume appends…"; browser "pause and resume…"                                                                                                                                   |
| 11  | Finishing with a pending last segment             | "the final result replaces the tentative tail"; browser test (segment_final)                                                                                                           |
| 12  | Cancel                                            | browser "Escape closes at once…", "the × closes at once…"                                                                                                                              |
| 13  | Late events from earlier sessions/streams         | "events for closed or unknown streams…"; browser "events from an earlier session…" and the late event in the first test                                                                |
| 14  | Engine failure                                    | "a failed segment keeps the live text"; browser "a failed segment keeps…"                                                                                                              |
| 15  | Destination window unavailable                    | browser "a failed insert keeps the text…" (error path in the UI). The Windows window check itself (`PasteTarget`) needs the manual test below.                                         |
| 16  | Long sessions                                     | "long session: bounded state and fast updates" (2000 updates, ~114 KB of text, timed); Rust "pending_is_exactly_the_audio_after_the_last_cut" (preview work bounded by the open chunk) |
| 17  | Quick Dictation and Live Composer together        | Rust policy tests (Quick Dictation's live decode unchanged); the shortcut guard needs the manual test below                                                                            |
| –   | Insert never auto-submits or types Enter          | Rust `composed_text_never_auto_submits_or_types_enter`                                                                                                                                 |

### Results on the development machine (2026-11-28)

Windows 10 22H2, i5-11400F, 32 GB, RTX 5060 Ti 16 GB (driver 621.40),
Vulkan SDK 1.4.363, Rust 1.99.1, Bun 1.4.5.

| Check                                             | Handy base (`e95d4888`)          | This project                                         |
| ------------------------------------------------- | -------------------------------- | ---------------------------------------------------- |
| `cargo test --lib`                                | 343 passed, 0 failed, 20 ignored | 347 passed, 0 failed, 20 ignored                     |
| `bun run test:composer`                           | –                                | 31 passed (long session: 2000 updates in ~0.2–0.5 s) |
| `bunx playwright test`                            | (not run)                        | 13 passed (2 Handy + 11 composer)                    |
| tsc / eslint / prettier / translations / keyboard | pass                             | pass                                                 |

Run on the app itself: it starts under its own identifier
(`%APPDATA%\com.adaptivedictation.app`), registers the Vulkan (RTX 5060 Ti)
and CPU (`ggml-cpu-cascadelake`) backends, and loads a Parakeet model on
Vulkan. Not run by the agent: anything needing a microphone or a person at
the keyboard (below). No benchmark numbers were measured.

## Manual tests (need you)

Use the development build (`C:\adt\debug\adaptive-dictation.exe`, built with
`bun run tauri build --debug --no-bundle`, see [BUILD.md](../BUILD.md)) or
`bun run tauri dev`.
First run: go through onboarding and pick a model (for pt-BR: Whisper Large
v3 Turbo, Parakeet TDT 0.6B v3, or Nemotron Streaming 3.5).

**Quick Dictation**

1. Notepad → `Ctrl+Space` (hold or toggle) → speak → release/press again.
   Text is typed into Notepad. Repeat in a browser text field and VS Code.
2. Settings → General: change the microphone; check Windows' default device
   did not change. Change the shortcut and check it works.
3. History shows the entry; tray icon changes while recording.

**Live Composer**

1. In Notepad, `Ctrl+Alt+Space`. A small card opens at the bottom center (no
   title bar, three lines tall), red dot, "Listening", the meter moves when
   you speak. Settings → General → Live Composer Buttons adds the buttons.
   - If typing doesn't reach the editor, click into it (Windows can refuse
     focus to a window that opens by itself); note it.
2. Say a pt-BR sentence with tech terms, e.g. "Quero que você utilize o Claude
   Code e depois rode os testes no GitHub." Text appears while you speak.
   Note how long until the first words appear and the delay while talking.
3. While still speaking: select a wrong word and retype it; delete a word;
   type a word mid-sentence; press Enter for a new paragraph and keep
   talking. Recording must not stop, your edits must stay as you made them,
   and new speech goes after your line break.
   - Speech follows the caret: delete a word near the start and say a new
     one: it lands there. Click back at the end: speech continues there.
     Enter, type a few words, keep talking: speech goes after what you typed.
   - The × in the corner and `Esc` close at once, discarding the text.
   - Drag the card elsewhere, close it, quit and restart the app: it reopens
     where you left it. The status line shows the model's name.
4. `Ctrl+Z` / `Ctrl+Y` undo/redo your edits only.
5. With the buttons on: Pause, wait, Resume, keep talking: text continues
   after a space.
6. Press the Live Composer shortcut again: it stops, the composer hides,
   Notepad comes back and the text is pasted with its line breaks. Nothing
   else happens (no Enter is sent).
7. Again with review: `Ctrl+Enter` stops ("Finishing…" then "Review"); the
   text may be refined but your edits stay. Edit more, then `Ctrl+Enter`
   inserts.
8. Repeat in a browser field, VS Code and Claude desktop: in chat apps check
   the message is NOT sent, only placed in the box.
9. Failure paths: open the composer from Notepad, close Notepad, then Insert:
   "The original window was closed", text kept, Copy works. `Esc` discards
   and closes.
10. Coexistence: while the composer records, `Ctrl+Space` does nothing; with
    the composer closed, Quick Dictation works as before.
11. A long session (10+ minutes with pauses): the editor stays responsive.

### Learning from corrections (phase 3)

Settings → Vocabulary has "Learn From My Corrections" (on) and one list of
your own words and the learned ones. To see what reaches the model, turn on debug logging
(`Ctrl+Shift+D`) and look for `transcribe-cpp run: … vocabulary_terms=N`
and the `Learning:` lines in the log.

1. With a Whisper model (it takes vocabulary), open the Live Composer and
   say "quero usar o Claude Code". If it shows "Cloud Code", double-click
   "Cloud", type "Claude": the status line says "Learns on insert: Claude
   Code". Insert. "Learned Words" lists "Claude Code, was “cloud code”",
   level Hint.
2. Open the composer again and say the same: the model should now write
   "Claude Code" (the hint), with a dotted underline in the accent color.
   Put the caret in it: the status line says "Learned".
3. If it was still wrong, fix it again and insert: the item becomes Active.
   Then the text is corrected by itself, in the composer while you speak
   and in Quick Dictation (`Ctrl+Space`) too. The caret on it says
   "Learned · was “cloud code”".
4. Switch to a model with `vocabulary_terms=0` in the log (no vocabulary
   support): an Active word is still corrected (fuzzy correction and the
   phrase replacement).
5. Un-learning: in the composer, click an underlined "Claude Code": a small
   tip above it shows "cloud code" and an undo arrow. Click the arrow: the
   text becomes "Cloud Code" and the underline goes (`Ctrl+Z` brings it
   back). Insert. Changing the word back by typing works the same way. The
   item drops a level (Active → Hint → Not applied); it needs fixes in two
   new sessions to come back.
6. Rewrites are not learned: replace "eu acho que" with "na minha opinião"
   and insert: no "Learns on insert", nothing new in the list.
7. Closing with `Esc` or × learns nothing.
8. Add "Firecrawl" alone: it shows as "Your word". Add "GitHub" with "Guit
   Hub" heard: it shows Active, "Added by you", and "guit hub" is written
   "GitHub" from the next dictation. Your words from before are all still
   there. Export, Delete Learned (it asks first and keeps your words),
   Import the exported file: the list comes back. Delete one item with its ×. Edit one with its pencil
   (Enter saves, Esc cancels): the composer uses the new form next time.
9. Turn the setting off: no underline, no "Learns on insert", no
   correction; inserting learns nothing. Turn it back on: it applies again.
10. Light and dark theme: the underline is visible in both and stays under
    its word when the text wraps or scrolls.

**What to measure (when convenient)**: Task Manager → the
`adaptive-dictation` processes (app + transcription worker): RAM at idle and
while recording; CPU while recording; GPU / dedicated GPU memory in the
Performance tab. Compare Whisper (periodic previews) with a streaming model.
