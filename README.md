# Adaptive Dictation

**Local dictation you can edit while you speak.** (Working name.)

![The Live Composer while listening: two lines of dictated text, the model name and a close button](docs/images/live-composer-dark.png)

A free, open source desktop dictation app for Windows that runs entirely on
your computer. Press a shortcut, talk, fix what you need right there, and the
text lands in the app you were using. Built on
[Handy](https://github.com/cjpais/Handy) by CJ Pais and contributors (MIT);
not an official Handy release.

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

**Learns from you (next).** Every correction you make in the composer is kept
as "what the model heard → what you meant", in memory only for now. The next
phase turns them into vocabulary the app applies by itself: fixing a word is
all it takes, and fixing it back undoes it. See the [roadmap](docs/ROADMAP.md).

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

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how it works, including the
  Live Composer's document model.
- [docs/ROADMAP.md](docs/ROADMAP.md): phases.
- [docs/TESTING.md](docs/TESTING.md): automated and manual tests.
- [docs/UPSTREAM.md](docs/UPSTREAM.md): what comes from Handy and how to sync.
- [AGENTS.md](AGENTS.md): notes for contributors and AI agents.

## License and credits

MIT, see [LICENSE](LICENSE). Built on Handy by CJ Pais and contributors.
Third-party components and model licenses:
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
