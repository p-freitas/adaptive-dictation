# Third-party notices

## Code

| Component                                                                                        | License                                      | Use                                                                                       |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [Handy](https://github.com/cjpais/Handy) by CJ Pais and contributors                             | MIT                                          | The base of this application (full history kept; see LICENSE).                            |
| [alanshurafa/Handy](https://github.com/alanshurafa/Handy), branch `codex/live-transcript-editor` | MIT (fork of Handy)                          | Destination-window capture/restore adapted in `src-tauri/src/composer.rs` (`mod target`). |
| [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) / ggml                        | MIT                                          | Speech recognition runtime (Rust crate `transcribe-cpp`).                                 |
| Tauri, React and the other Rust/npm dependencies                                                 | Their own licenses (mostly MIT / Apache-2.0) | See `src-tauri/Cargo.lock` and `bun.lock`. Unchanged from Handy, no new dependency added. |

## Bundled model

| Model                                                                                                   | License |
| ------------------------------------------------------------------------------------------------------- | ------- |
| Silero VAD v6.2 (`silero-vad-v6.2-F32.gguf`, from `huggingface.co/handy-computer/silero-vad-v6.2-gguf`) | MIT     |

## Downloaded models

Speech models are not bundled: they are downloaded only when you pick one,
from Hugging Face (`handy-computer/*-gguf` repositories) or Handy's public
mirror for a few legacy models. Each model has its own license, shown in
`src-tauri/src/catalog/catalog.json` (`license`). At the base commit the
catalog has 27 Apache-2.0, 22 MIT, 16 CC-BY-4.0, 1 CC-BY-SA-4.0,
1 CC-BY-NC-4.0, 1 CC-BY-NC-SA-4.0 (non-commercial) and 8 "other" (custom)
licenses. Examples: Whisper (Apache-2.0), Parakeet TDT 0.6B v3 (CC-BY-4.0),
Nemotron Streaming 3.5 (NVIDIA open model license, "other"). Check a model's
license before redistributing it or using it commercially.

## Artwork

The app icon, tray icons and in-app marks are provisional artwork made for
this project (a waveform). Handy's logo, hand and mascot are not used.
