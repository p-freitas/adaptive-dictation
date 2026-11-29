# Roadmap

| Phase | Scope                                                                                                                         | Status                                |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 1     | Foundation and independence: own name, identifier, data dirs, icons, no Handy updater/signing/branding; Handy's features kept | Done (see [UPSTREAM.md](UPSTREAM.md)) |
| 2     | Live Composer: editable real-time transcription, edits never overwritten, insert into the original app                        | Done; released as 0.1.0               |
| 3     | Automatic, adaptive vocabulary learned from the user's corrections                                                            | Implemented; awaiting manual test     |
| 4     | Execution engine adapted to the hardware (detect CPU/GPU/RAM/VRAM, benchmarks, model recommendation, idle unloading)          | Not started; plan below               |
| 5     | Optimization, cross-platform tests, benchmarks, public release                                                                | Not started; plan below               |

## Before starting phase 3, 4 or 5

- Read `docs/PROJECT_BRIEF.md` if it exists: the owner's original brief, in
  Portuguese, kept locally only (git-ignored). Sections 17 and 18 describe
  phases 3 and 4 in the owner's words; this file turns them into plans.
- One phase per branch (`phase-3-learning`, ...). Commit, push and release
  only when the owner says so, each time. Test with the dev build
  (`bun run tauri build --debug --no-bundle`, see [BUILD.md](../BUILD.md));
  build installers only when a release is asked for.
- Keep the engineering rules of the brief: small changes on top of what
  exists, no new dependency when the code base already solves it, CPU must
  keep working, nothing leaves the machine by default.
- Consider syncing Handy first (`git fetch upstream`, merge into a branch,
  see [UPSTREAM.md](UPSTREAM.md)): it moves fast (transcribe-cpp, models),
  and merging before large changes is cheaper than after.
- Every phase ends with: tests green (`cargo test --lib`,
  `bun run test:composer`, `bunx playwright test`, lint, format,
  translations), docs updated (this file, ARCHITECTURE.md, TESTING.md), and a
  dev build the owner validates by hand.

## Phase 3: learning from corrections

**Goal (brief §17).** The app learns, from the corrections the user makes,
the words and names it keeps getting wrong ("Cloud Code" → "Claude Code",
"Open Bote" → "OpenBot", "Fire Crawl" → "Firecrawl", "Guit Hub" → "GitHub")
and applies them by itself. It needs recurrence and context, never blind
replacement; it tells recognition fixes apart from the user changing their
mind; the user stays in control (see, delete, export; the correction itself
is the approval). Learned data stays on the machine.

### What exists

- Every text inserted from the Live Composer reports its corrections:
  `corrections(doc)` in `src/composer/reconcile.ts` builds `CorrectionRecord`s
  (`kind` replace/insert/delete, `original` as recognized, `corrected`, 40
  characters of recognized context before and after, and
  `likelyRecognitionFix`, a first heuristic: a word-level replacement of up
  to 3 words). After a successful insert, `composer_insert` sends them to
  `learning::remember` (`src-tauri/src/learning/mod.rs`).
- Handy's **custom words** (`settings.custom_words`, UI in
  `src/components/settings/CustomWords.tsx`) are where a term already
  influences recognition:
  - models with `Feature::Vocabulary` get them as vocabulary
    (`vocabulary_for_model` in `managers/transcription.rs`);
  - other models get a fuzzy correction of the final text
    (`apply_custom_words` in `audio_toolkit/text.rs`: n-grams of up to 3
    words, Soundex plus edit distance, `word_correction_threshold`).
- Composer previews skip the fuzzy correction; only a segment's final text
  gets it.
- SQLite with migrations is already used for history (`managers/history.rs`,
  `rusqlite` and `rusqlite_migration`).

### Design (decided 2026-11-29)

**Learning is implicit: correcting a word in the Live Composer is the whole
interaction.** No new buttons, no review step, no "approve suggestions" list.
The user fixes a misrecognized word the way they already do (double-click,
type, keep talking); inserting the text is what confirms it. Learning comes
only from the Live Composer, the one place with an editing step.

The flow, from the user's side:

1. They say "quero usar o Claude Code" and see "Cloud Code".
2. They fix it and keep talking. As soon as the edit is recognized as a
   recognition fix, the composer's status line says so ("Learns on insert:
   Claude Code"). Nothing to click.
3. Inserting (the shortcut again) records the fix. Closing with `Esc` or ×
   discards the text and learns nothing. (The composer hides on insert, so
   the notice is shown while editing, not after.)
4. Next time, the term reaches the model as vocabulary, and the composer
   marks it with a light dotted underline (see "Highlight" below).

**Un-learning is also an edit.** If a learned term or replacement shows up
where it is wrong and the user changes it back ("Claude" → "cloud"), that is
negative evidence: the item loses its level (active → hint, hint → removed),
and the same pair needs fixes in 2 new sessions to come back.

**Two levels of confidence**, both reusing the custom-words path instead of a
new recognizer feature:

1. **Hint** (after the first fix): the corrected form ("Claude Code",
   "GitHub", "OpenBot") is given as vocabulary to models with
   `Feature::Vocabulary` (`vocabulary_for_model`). The model still decides
   from the audio, so a single fix is enough. Merged at run time with the
   user's own `custom_words`, never written into them.
2. **Active** (the same fix in at least 2 different sessions, no negative
   evidence): the text itself may change after recognition, through
   - the fuzzy correction (`apply_custom_words`) for models without
     vocabulary, and
   - **learned replacements**, an exact recognized phrase → corrected phrase
     ("cloud code" → "Claude Code"), on word boundaries, case-insensitive,
     for cases fuzzy matching can't reach. Only multi-word or clearly
     non-dictionary originals: a single common word ("cloud", "casa") never
     becomes a replacement rule.

Pipeline (Rust, new module `src-tauri/src/learning/`):

1. **Classify** (`learning/classify.rs`, pure functions, unit-tested): is a
   correction a recognition fix or a rewrite? Signals: few words on both
   sides; original and corrected sound alike (reuse Soundex and edit distance
   from `audio_toolkit/text.rs`); the corrected text looks like a term (inner
   capitals, brand-like casing, words joined as in "Fire Crawl" →
   "Firecrawl", digits); not a case or punctuation change of a common word;
   not a deletion. "eu acho que" → "na minha opinião" is a rewrite and is
   ignored. Exposed as a command the composer calls (debounced) on an edit,
   for the status-line notice, and used again on insert.
2. **Collect**: `remember_corrections` hands each record of an inserted text
   to the learning manager instead of only queueing it.
3. **Count evidence** (`learning/store.rs`, a `learning.db` SQLite file in
   the app data folder, migrations like history): per candidate, how many
   times and in how many different sessions the same fix happened, and its
   level. Negative evidence: the user changed an applied item back, or kept
   the original as recognized in an inserted text.
4. **Promote and demote** by the rules above (thresholds in one place,
   tested).
5. **Apply** to final text in both modes (Quick Dictation and composer),
   then to composer previews, so the learned form shows while speaking (this
   changes the recognized text, which the composer's document model already
   handles).

Stored: original and corrected phrases, counts, sessions seen, first and
last seen, level, model, language. Not the surrounding sentences (context is
used while classifying, then dropped), never audio.

### Highlight in the composer (option A, chosen by the owner)

Words the learning touched get a **light dotted underline in the accent
color**. The text keeps its normal color, so reading is unchanged.

- What is marked: occurrences of a learned item inside recognized text (base
  text not covered by an override), whether the model got it right with the
  hint or a replacement changed it. Text the user typed is never marked.
- The composer gets the learned items at session start (a command returning
  corrected forms and, for replacements, the original phrase) and finds them
  in the recognized text; no new event per segment.
- Caret inside a marked word: the status line shows "Learned · was “Cloud
  Code”" for a replacement, or "Learned" for a hint.
- Clicking a marked word (added 2026-11-29, owner's request) opens a small
  tip just above it with what recognition heard and an undo arrow. Undo
  puts the original back as the user's own edit (`Ctrl+Z` brings the
  learned word back), so inserting the text is the un-learning below.
- Editing a marked word removes the mark (it is the user's text now); changing
  it back to the original is the un-learning above.
- Only visual: the inserted text carries no marks.
- How: the editor stays a plain `<textarea>` (native caret, selection, undo,
  IME). A backdrop element behind it mirrors its text with the same font,
  padding, wrapping (`white-space: pre-wrap`, `overflow-wrap`) and scroll
  offset; its text is transparent and the marked spans draw only
  `text-decoration: underline dotted` in the accent color. Works in light and
  dark through the existing theme tokens. Playwright tests must cover
  alignment with wrapping, scrolling and line breaks.

### User interface

- Settings → **Vocabulary** (next to the Custom Words block, or replacing
  it): the learned items (corrected form, "was ...", level), a delete button
  on each, "Delete everything learned", export and import as JSON, and the
  user's own words as today. It is for control and privacy, not for daily
  use; there is nothing to approve.
- A **Learn from my corrections** setting, on by default (the owner chose
  implicit learning); storage is local either way. Off: nothing is recorded
  and nothing learned is applied or marked.
- No other new UI: the notices live in the composer's existing status line.

### As implemented (branch `phase-3-learning`)

All six milestones are in; the manual test (milestone 6, TESTING.md) is the
owner's. Where the code settled what the design left open:

- `learning/classify.rs`: `is_recognition_fix` (Soundex and edit distance
  as in `apply_custom_words`, a looser limit when the corrected text looks
  like a term, same letters only for joined words or a term's casing).
- `learning/store.rs`: `learning.db`, `earned` holds every threshold
  (hint after 1 session, active after 2; once changed back, each step needs
  one more session), `record_fix`, `record_negative`, delete, import.
- `learning/mod.rs`:
  - `fix_of` widens a fixed word over the capitalized words that follow it:
    double-clicking "Cloud" in "Cloud Code" and typing "Claude" learns
    "cloud code" → "Claude Code", since the composer reports only the
    changed words.
  - Negative evidence: an edit inside an applied item's corrected form that
    turns it into the original (whole or partial), or a learned multi-word
    phrase left as recognized in the inserted text. A single word left as
    recognized says nothing ("cloud" is usually right).
  - `applied()` is the snapshot the transcription reads: hints as
    vocabulary (merged after the user's custom words in `run_options`),
    active items as fuzzy-correction words (merged the same way) and, for
    multi-word originals only, phrase replacements, applied to the final
    text of both modes and to every preview (`emit_stream_text`).
    `publish` refreshes it after any change and when the setting changes.
- Composer: `marks` in `reconcile.ts` finds learned terms in recognized
  text; `Composer.tsx` draws them on a backdrop behind the textarea, says
  "Learns on insert: …" 0.4 s after an edit Rust (`learning_check`) calls a
  fix, "Learned · was …" with the caret on a learned phrase, and on a click
  a tip above the word with the original and an undo button
  (`undoCorrection`, which keeps the shown word's capitals).
- Settings → Vocabulary (its own sidebar section, `LearnedVocabulary.tsx`):
  one list of the user's own words (Handy's custom words, moved from
  Advanced) and the learned items, plus "Learn From My Corrections". Add a
  word alone (own word) or with what is heard (`learning_add`: a pair,
  Active at once, no sessions, shown as "Added by you"); edit with the
  pencil (`learning_update` keeps level and counts; adding or clearing what
  is heard moves a word between own words and pairs); delete one; "Delete
  Learned" (asks, keeps own words); export and import JSON with both
  (`{words, learned}`; the older learned-only array still imports; items
  that aren't a fix are skipped; at most 5 MB). No storage changed, so no
  data migration.
- Shortcuts, each marked in the code: widening goes forward only; a phrase
  split between a preview's committed and tentative text is replaced only
  in the final text.

### Milestones

1. `learning/classify.rs` with tests: the brief's examples as positives;
   rewrites, common-word swaps, punctuation-only edits and deletions as
   negatives.
2. The `learning.db` store, levels, promotion and demotion, tested in a
   temporary folder.
3. Apply hints (vocabulary) and active items (fuzzy correction,
   replacements) to final text, then to composer previews. Rust tests for the
   merged vocabulary path.
4. Composer: status-line notice on a recognized fix, the dotted-underline
   backdrop, the "Learned · was ..." caret notice, un-learning by editing
   back. Unit and Playwright tests.
5. Settings UI (list, delete, delete all, export and import, the on/off
   setting), with i18n keys in every locale (`bun run check:translations`).
6. Manual test in TESTING.md: say "Claude Code" and correct it; the next
   session should get it right with Whisper (hint) and show the underline;
   after a fix in a second session, a model without vocabulary should get it
   too (fuzzy path); changing it back should demote it.

**Done when:** a single fix gives the model a hint, recurring fixes are
applied automatically in both modes, one-off rewrites are never learned,
learned words are marked in the composer, editing back un-learns, the user
can see, delete, delete all and export everything, nothing is sent anywhere,
and all tests pass.

**Not in this phase:** sharing vocabularies, any cloud model. The brief lists
OpenWhispr as a reference for vocabulary UX: check its license before
borrowing anything.

## Phase 4: engine adapted to the hardware

**Goal (brief §18).** Detect CPU, GPU, RAM and VRAM; run local benchmarks;
recommend models; pick the accelerator; manage idle models; balance quality,
latency and resources. No giant abstraction: extend what exists. Test
machines: the desktop (i5-11400F, 32 GB, RTX 5060 Ti 16 GB), a Windows
notebook (i5, probably GTX 1060), a MacBook Air M1 8 GB and a Linux server
(Ryzen 3 3200G, 16 GB, RTX 2060).

### What exists

- Devices: `get_available_accelerators` returns the transcribe backends and
  GPU devices with `total_vram_mb` (from transcribe-cpp's device scan). The
  `transcribe_accelerator` and `transcribe_gpu_device` settings have a UI
  (`AccelerationSelector.tsx`). ggml picks the CPU backend variant at load
  time (e.g. `ggml-cpu-cascadelake.dll` on the desktop).
- Machine tier: `src/hooks/useMachineTier.ts` ("accelerated" or "cpu")
  chooses which catalog numbers the model list shows.
- Catalog: grades per language and speed from published real-time factors
  (`src-tauri/src/catalog/mod.rs`, `src/lib/models/catalog.ts`, including
  the "speed on this computer (Try it)" check `isTooSlow`).
- Idle unloading: the `model_unload_timeout` setting (`ModelUnloadTimeout`)
  and `maybe_unload_immediately`.
- Engine isolation: the transcription worker process
  (`src-tauri/src/engine_supervisor/`), restarted after backend failures.
- Decode policy in one place: `managers/transcription/policy.rs`. Preview
  cadence: `PREVIEW_STEP` (1 s of new audio) in
  `managers/transcription/chunked.rs`; open chunk up to `MAX_CHUNK_SAMPLES`
  (40 s) in `audio_toolkit/chunking.rs`.
- Missing: total and available RAM, process memory, a local benchmark.

### Design

1. **Hardware profile** (`src-tauri/src/hardware.rs`, one command
   `get_hardware_profile`): CPU name, cores, SIMD level; RAM total and
   available; GPUs from the existing device scan (name, VRAM); OS. RAM via
   the `windows` crate already in the tree (`GlobalMemoryStatusEx`),
   `/proc/meminfo` on Linux, `sysctl` on macOS; add `sysinfo` only if this
   grows past a few lines per platform.
2. **Local benchmark** ("Test this computer", in onboarding and model
   settings): decode a short bundled clip with each installed model on each
   available accelerator; measure load time, real-time factor, time to first
   text for streaming models, and peak process RAM and VRAM. The clip must be
   license-clear (a recording by the owner, or a CC0 Common Voice pt-BR
   sample, credited in THIRD_PARTY_NOTICES.md). Results are stored keyed by
   model, accelerator and app version. Runs in the worker, never on the UI
   thread, and can be cancelled.
3. **Recommendation**: score = language grade (catalog) for the user's
   language × fits in memory (model size plus margin vs. free VRAM or RAM) ×
   speed (measured if available, else the catalog's number for the tier) ×
   use case (the Live Composer prefers streaming, or a speed high enough for
   1 s previews). Show "Recommended for this computer" with the reason ("fits
   your 16 GB GPU, fast enough for live preview") in onboarding and the model
   list. Never switch models silently.
4. **Accelerator choice**: "Auto" stays the default; when a GPU run fails or
   the benchmark shows it slower than CPU, Auto picks CPU and says so.
5. **Adaptive live preview**: each preview decode is already timed (logged
   in `chunked.rs`). When previews take longer than the step, raise the step
   or shorten the open chunk for that session, so slow machines stay
   responsive. Constants stay where they are.
6. **Idle and memory**: an "Auto" unload timeout (unload sooner when RAM or
   VRAM is low), and split very long uninterrupted recordings (segment audio
   stays in memory: about 3.8 MB per minute of speech).

### Milestones

1. Hardware profile command, shown in the Debug panel; unit tests for the
   parsing.
2. Benchmark runner in the worker, stored results, UI to run it.
3. Recommendation scoring as a pure function with table-driven tests (the
   four machines above as fixtures), then the onboarding and model list UI.
4. Auto accelerator fallback and adaptive preview cadence.
5. Auto idle unloading and long-recording split.
6. Run the benchmark on the real machines and record the results in
   TESTING.md (measured numbers only, with machine specs).

**Done when:** on each test machine the app shows its hardware, benchmarks
the installed models and recommends one that really runs well there;
previews stay responsive on the slowest machine; CPU-only machines work.

## Phase 5: optimization, cross-platform, benchmarks, public release

### Optimization

- Measure first (TESTING.md "What to measure"): RAM idle and recording, CPU
  while recording, GPU and VRAM, startup time, installer size (0.1.0: NSIS
  16 MB, MSI 34 MB). Fix the biggest item, measure again.
- Clear the remaining Rust warnings (`cargo clippy --lib`); in Handy's files
  only where it won't complicate merges.

### Benchmarks

- A reproducible harness: a CLI flag next to `--list-models` in `cli.rs`,
  e.g. `--benchmark <wav> --model <id> [--reference <txt>]`, printing JSON
  with load time, real-time factor, time to first text, and word and
  character error rates against a reference transcript. A small pt-BR set
  with English tech terms (owner recordings plus CC0 samples), and an English
  set.
- Publish results per machine in the docs. Never report numbers that weren't
  measured.

### Cross-platform

- macOS (M1): build and run. The composer's "return to the original window"
  is Windows-only (`mod target` in `composer.rs`): implement it with
  `NSWorkspace.frontmostApplication` and `activate`, and check the
  Accessibility permission flow (Handy already handles it for paste). Metal
  acceleration.
- Linux: X11 can restore the window (`_NET_ACTIVE_WINDOW`); Wayland generally
  can't, so keep the text and offer Copy, documented. Test on the home server
  only if it has a desktop session; otherwise rely on CI builds.
- CI: our own workflows (Handy's release and signing ones were removed on
  purpose). A build matrix (Windows, macOS, Linux) on tags that uploads
  installers to a draft release. Handy's removed `release.yml` (MIT) is a
  starting point, minus its signing and updater steps.

### Public release (⚑ = owner decision)

- ⚑ Final name and icon (check trademarks and domain), then the rename
  checklist in UPSTREAM.md.
- ⚑ Make the repository public. The history includes Handy's, which is fine
  under MIT with the credits kept.
- ⚑ Code signing. Windows: SignPath Foundation (free for open source, needs a
  public repository and approval) or Azure Trusted Signing (paid, identity
  check). macOS: Apple Developer Program (paid) for notarization. Without
  signing, SmartScreen and Gatekeeper warn.
- ⚑ Auto-update: `tauri-plugin-updater` is in the tree but off
  (`HAS_UPDATE_CHANNEL` in `settings.rs`). Turning it on needs our own
  signing key (minisign, private key only in CI secrets) and a public
  `latest.json` (GitHub Releases of a public repository). Never point it at
  Handy.
- Docs for a public project: our own CONTRIBUTING and issue templates, a
  privacy statement (what stays local; what is downloaded: models), complete
  THIRD_PARTY_NOTICES (model licenses), and translations of the composer and
  learning strings (most locales show English for them today).

**Done when:** CI builds installers for Windows and macOS (Linux at least
AppImage or deb), signed if the owner chose to; benchmarks are published;
privacy and license docs are complete; the repository is public under the
final name.

## Known limitations of phase 2

- "Return to the original window" is Windows-only; elsewhere the text is
  pasted into whatever app regains focus.
- Pasting brings the original window to the front: Windows only delivers
  paste to the foreground window.
- Speech can't land inside text the user typed; it goes right after it.
- The editor is a plain textarea: tentative words are not styled differently.
- Live previews don't apply custom words or filler removal; the final text of
  each segment does.
- Windows may refuse to give the composer keyboard focus when it opens
  (focus-stealing rules); click into it if typing doesn't reach it.
- Apps running as administrator don't accept the paste (reported, text kept).
