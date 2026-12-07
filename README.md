# Adaptive Dictation

**Local dictation you can edit while you speak.** (Working name.)

![The Live Composer while listening: two lines of dictated text, the model name and a close button](docs/images/live-composer-dark.png)

A free, open source desktop dictation app for Windows that runs entirely on
your computer. Press a shortcut, talk, fix what you need right there, and the
text lands in the app you were using.

**Based on [Handy](https://github.com/cjpais/Handy)** by CJ Pais and
contributors (MIT). The whole project started from Handy's code: recording,
local transcription, shortcuts and most of the app are theirs, and
Adaptive Dictation builds learning and the Live Composer on top. It is an
independent project that follows its own path, not an official Handy release.
Thank you, Handy.

## What makes it different

**The Live Composer: an editor that keeps listening.** Most dictation tools
make you choose between talking and editing. Here a small floating card shows
the text as you speak, and you can change it at any moment without stopping
the recording:

- **Speech goes where your caret is.** Delete a word near the start and say
  it again: the new word takes its place. Press Enter, type a heading, keep
  talking: the speech continues after what you typed. Click back at the end:
  it continues there.
- **Your edits always win.** Speech models keep revising the last seconds of
  text as they hear more. Those revisions flow around your changes and never
  overwrite them, and undo (`Ctrl+Z`) only undoes your edits, never speech.
- **Works with every model, not only streaming ones.** Streaming models
  update word by word; models such as Whisper and Parakeet are re-decoded
  about once a second, and the composer realigns the text by words each time,
  so punctuation and casing changes don't scramble what you already have.
- **The text goes back where you started.** Press the shortcut again and the
  composer returns to the window you were in and pastes the text there, line
  breaks included. It never presses Enter, so nothing is sent in chat apps by
  accident.

**Private by design.** Audio and text never leave your computer: no account,
no subscription, no usage limits. Speech models are downloaded once and run
locally.

**No special hardware.** Runs on any CPU and uses the GPU when there is one
(Vulkan on Windows), NVIDIA or not.

**Learns from you.** Fix a misrecognized word in the Live Composer ("Cloud
Code" → "Claude Code") and insert the text: that is the whole interaction.
After one fix the word becomes a hint the model gets; after fixes in two
sessions the app corrects it by itself, in the composer and in Quick
Dictation. Learned words get a dotted underline; click one to see what the
model heard and undo it, which also teaches the app it was wrong. One-off
rewrites ("eu acho que" → "na minha opinião") are never learned, and nothing
leaves your computer.

![The Live Composer in light mode with the optional buttons: Pause, Stop & review, Cancel, Copy, Insert](docs/images/live-composer-light.png)

## Install (Windows)

Download the installer from the
[latest release](https://github.com/p-freitas/adaptive-dictation/releases/latest)
and run it. The installers are not code-signed yet, so Windows SmartScreen
may warn: choose **More info → Run anyway**.

On first launch, pick a speech model. For Brazilian Portuguese, good choices
are **Whisper Large v3 Turbo**, **Parakeet TDT 0.6B v3** and **Nemotron
Streaming** (the only one of the three that streams word by word).

## Using it

| Shortcut (Windows default) | What it does                                                                 |
| -------------------------- | ---------------------------------------------------------------------------- |
| `Ctrl+Space`               | Quick Dictation: hold (or toggle) and speak; the text is typed at the cursor |
| `Ctrl+Alt+Space`           | Live Composer: opens the editor and starts listening; press again to insert  |

Both are configurable in **Settings → General**.

In the Live Composer:

- Speak; text appears as you talk. Click anywhere and edit freely; new speech
  goes where the caret is.
- `Enter`: new line (recording continues).
- `Ctrl+Z` / `Ctrl+Y`: undo / redo your edits.
- The Live Composer shortcut again: stop, return to the original window and
  paste.
- `Ctrl+Enter` while listening: stop and review first; `Ctrl+Enter` again
  inserts.
- `Esc` or the × in the corner: close and discard the text.
- Drag the status line to move the card; it reopens where you left it.
- Buttons (pause, stop, cancel, copy, insert) are optional:
  **Settings → General → Live Composer Buttons**.
- A word with a dotted underline was learned from your corrections. Click it:
  a small tip above it shows what the model heard, with an undo arrow.

**Settings → Vocabulary** is one list of the words recognition should get
right, whether you added them or the app learned them:

- **Add a word** yourself: a word alone ("Firecrawl") is given to the model
  every time, from the first dictation. With what is usually heard ("Guit
  Hub" → "GitHub") it is also corrected in the text, right away.
- **Learned words** come from your corrections. Each shows its level: Hint
  (given to the model), Active (also corrected in the text) or Not applied
  (changed back too often).
- Edit any word with its pencil, or delete it. Giving one of your words what
  is heard turns it into a correction; clearing it turns it back.
- "Learn From My Corrections" turns learning on or off. Export and Import
  move the whole list (as JSON) to another computer; "Delete Learned" asks
  first and keeps your own words.

## Build from source

Requirements (details and Windows notes in [BUILD.md](BUILD.md)): Rust (the
version in `rust-toolchain.toml` is installed by rustup), Bun, CMake, MSVC
Build Tools and the Vulkan SDK.

```powershell
bun install
bun run tauri dev                          # development
bun run tauri build --debug --no-bundle    # fast test executable
bun run tauri build                        # optimized executable + installers
```

Tests: [docs/TESTING.md](docs/TESTING.md).

## Implementation notes

The main decisions so far, with the details in the linked docs.

**Live Composer (phase 2)**

- Recognition owns a base text; each user edit is an override anchored in
  it, moved through a word diff on every recognition update, so edits are
  never overwritten (`src/composer/reconcile.ts`, see
  [ARCHITECTURE.md](docs/ARCHITECTURE.md)).
- The editor is a plain `<textarea>` (native caret, selection, undo, IME),
  with the browser spell checker off: its red squiggles clashed with live
  text and with the learned-word underline.

**Learning from corrections (phase 3, `src-tauri/src/learning/`)**

- Learning is implicit: inserting composer text is the approval; closing it
  with `Esc` or × learns nothing. Only the fixed phrases, counts, model and
  language are stored, in `learning.db` in the app data folder; never
  sentences or audio.
- Fix or rewrite (`classify.rs`): few words on each side, sounding alike
  (Soundex and edit distance), or spelled like a term (inner capitals,
  joined words, digits). Case or punctuation changes of common words,
  deletions and insertions are ignored.
- The composer reports only the changed words, so a fixed word is widened
  over the capitalized words that follow it: double-clicking "Cloud" in
  "Cloud Code" and typing "Claude" learns "Claude Code".
- Levels (`store.rs`, thresholds in `earned`): one fix gives a Hint (model
  vocabulary, merged after your custom words), fixes in two sessions make it
  Active (fuzzy correction for models without vocabulary, and an exact
  phrase replacement for multi-word phrases, in final text and live
  previews). A single common word never becomes a phrase replacement.
- Un-learning: changing a learned word back (typing, or the undo tip), or
  leaving a learned phrase as recognized in an inserted text, drops it one
  level; it then needs fixes in two new sessions to come back.
- Everything is local and reversible: the "Learn From My Corrections" switch
  stops recording and applying at once; Settings can edit, delete, delete
  all, export and import (imports are validated and limited to 5 MB).

**Settings**

- Handy's Custom Words and the learned words are one list in Settings →
  Vocabulary. Storage did not change, so nothing had to be migrated: your
  own words stay in `settings.custom_words` (still Handy's format), pairs
  and learned items in `learning.db`. A pair added by hand is Active at
  once and shows "Added by you" (it has no sessions). Exports hold both;
  older learned-only exports still import. The Advanced page is otherwise
  Handy's.
- User data is never reset by an update: changes to stored data are
  additive, old files keep loading, and destructive actions ask first.

**Working on this repository**

- One branch per phase; nothing is committed, pushed or released without the
  owner's go-ahead. Test with the debug build
  (`bun run tauri build --debug --no-bundle`); on Windows a running copy of
  the app locks its files, so close it before building.
- Checks: `cargo test --lib`, `bun run test:composer`, `bunx playwright
test`, lint, format and translations ([TESTING.md](docs/TESTING.md)).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it works, including the
  Live Composer's document model.
- [docs/ROADMAP.md](docs/ROADMAP.md): phases.
- [docs/TESTING.md](docs/TESTING.md): automated and manual tests.
- [docs/ORIGINS.md](docs/ORIGINS.md): what comes from Handy, credits and
  independence.
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md): Linux setup, macOS
  Secure Input.
- [AGENTS.md](AGENTS.md): notes for contributors and AI agents.

## License and credits

MIT, see [LICENSE](LICENSE). Adaptive Dictation is based on
[Handy](https://github.com/cjpais/Handy) by CJ Pais and contributors, whose
copyright stays in the license; see [docs/ORIGINS.md](docs/ORIGINS.md).
Third-party components and model licenses:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
