# Origins and credits

Adaptive Dictation (working name) is built on
[Handy](https://github.com/cjpais/Handy) by CJ Pais and contributors (MIT).
Recording, local transcription, shortcuts, the model catalog and most of the
app come from Handy; learning from corrections, the Live Composer and the
redesign were built on top. Handy's full commit history is kept in this
repository, and its copyright stays in [LICENSE](../LICENSE).

## Independence (December 2026)

Since December 2026 the project follows its own path and nothing Handy
changes reaches it on its own:

- No Handy git remotes; nothing is merged or cherry-picked from Handy.
- Dependencies from Handy are frozen: the `cjpais/tao` and `cjpais/hf-hub`
  forks are pinned to a commit, the `handy-recorder`, `handy-keys` and
  `transcribe-cpp` crates and the `@handy-computer/models` package to an
  exact version. Updating them is a deliberate change here.
- At runtime the app doesn't contact Handy's servers: models come from
  Hugging Face (the `handy-computer/*-gguf` repositories, at the commit
  pinned in the bundled catalog and checked by sha256, so later changes
  there don't reach the app; no fallback to Handy's mirror), updates from this
  repository's releases, help links point to
  [TROUBLESHOOTING.md](TROUBLESHOOTING.md). The legacy `.bin` model entries
  still carry their old `blob.handy.computer` URLs, but the app only shows
  them when the file is already on disk, so it never downloads from there.
- Default model downloads share the standard Hugging Face cache
  (`%USERPROFILE%\.cache\huggingface`); a copy of Handy installed on the
  same machine sees the same files (see "Coexistence" below).

## Base

|                   |                                                                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Handy repository  | `https://github.com/cjpais/Handy` (no longer a git remote)                                                                                   |
| Base commit       | `e95d488805ed95268f5f0e7482b806c4d9851d51` (2026-11-27, "fix: connect directly to loopback post-processing providers (#2580)"), Handy 0.10.2 |
| Experimental fork | `https://github.com/alanshurafa/Handy`, branch `codex/live-transcript-editor` (no longer a git remote)                                       |

Baseline measured on the base commit before any change (Windows 10, RTX 5060 Ti,
Vulkan SDK 1.4.363): the debug build compiled, `cargo test` gave
**343 passed, 0 failed, 20 ignored**, and `tsc`, `eslint`, `prettier --check`,
`check:translations` and the keyboard test all passed.

## The experimental live editor (alanshurafa fork)

- Branch still available. Merge base with upstream: `7bfb2e2c` (2026-10-27);
  upstream is 73 commits ahead of it. Two commits on top:
  `5e19b61c feat: preserve live corrections until explicit paste` and
  `3e1d6e43 docs: show live editor with an explicitly mocked fixture`.
- Not merged into official Handy (no `overlay_edit` in upstream `main`).
- Design: the recording overlay itself becomes editable (Windows only). Rust
  keeps the draft and every manual edit as `(before, after)` full-text pairs
  and, on each recognition update, replays all of them through a 3-way
  character diff (`similar` crate) with a 40 ms budget. When the budget runs
  out it stops merging recognition and shows a "Latest recognition" panel.
- Assessment: it preserves edits, but replay cost grows with the number of
  edits and the transcript length, and long sessions eventually stop
  receiving live text. Character-level anchors also split words when the
  model rewrites them. It only previews text for streaming models.

What we reused:

- `PasteTarget` (capture the foreground window, verify it by process id,
  restore it with `SetForegroundWindow` on the main thread and wait for the
  real foreground), adapted in `src-tauri/src/composer.rs` (`mod target`),
  credited there.
- Ideas: explicit review before paste, `Ctrl+Enter` stop/insert, guarded
  synchronous paste, test cases such as "recognition agreeing with a manual
  suffix must not duplicate it" (`John!`).

What we did differently: a separate composer window (the overlay stays as
it is), the document model in `src/composer/reconcile.ts` (overrides anchored
to the recognized text, token diff, cost independent of the number of edits),
periodic previews for non-streaming models, and no `similar` dependency.

## Changes to Handy's files (summary)

Identity (phase 1): `src-tauri/tauri.conf.json` (name, identifier
`com.adaptivedictation.app`, version 0.1.0, no Handy signing command, the
updater pointed at our own releases with our own key), `src-tauri/Cargo.toml` and `package.json`
(names), `src-tauri/build.rs` (Linux lib dir), `cli.rs`, `lib.rs` (window
title), `llm_client.rs` (User-Agent no longer claims to be Handy),
`settings.rs` (update checks only in release builds: `HAS_UPDATE_CHANNEL`), icons and tray
icons, logo components (`src/components/icons/Handy*.tsx` keep their names
but no Handy artwork), About page (credit instead of Handy's donate link),
the app name in every locale, `.github` (Handy's release/signing workflows replaced by
our own `release.yml`, see [RELEASING.md](RELEASING.md);
funding and templates removed), `sponsor-images/` removed.

Live Composer (phase 2): see [ARCHITECTURE.md](ARCHITECTURE.md#live-composer).
Touched Handy files: `actions.rs` (start sequence extracted into
`begin_recording`), `managers/transcription.rs`, `transcription/live.rs`,
`transcription/chunked.rs`, `transcription/policy.rs`,
`audio_toolkit/chunking.rs` (`pending()`), `overlay.rs` (levels),
`clipboard.rs` (`paste_composed`), `shortcut/handler.rs`, `lib.rs`,
`capabilities/default.json`, `vite.config.ts`, `GeneralSettings.tsx`.

Kept on purpose:

- Model downloads from Hugging Face (`handy-computer/*-gguf` repos, pinned
  revisions): public model hosting, each model with its own license (see
  THIRD_PARTY_NOTICES.md).
- Internal names that users don't see (`HANDY_*` environment variables, the
  `handy_app_lib` crate name, `handy-keys`, the portable-mode marker text):
  leftovers from when merging Handy mattered; rename them when touched.
- The Nix files: unmaintained here.

## Coexistence with Handy

Settings, history, recordings and logs live under the app identifier
(`%APPDATA%\com.adaptivedictation.app` on Windows), separate from Handy's
`com.pais.handy`. Handy's own builds were not run on this machine, so its
data was never touched.

Model files downloaded from Hugging Face go to the shared Hugging Face cache
(`%USERPROFILE%\.cache\huggingface`), as in Handy: a model already downloaded
by Handy is reused, not downloaded again. Deleting a model in either app
removes that shared file (upstream behaviour).

## Renaming the app

The working name appears in: `src-tauri/tauri.conf.json` (`productName`,
`identifier`), `src-tauri/Cargo.toml` (`name`, `default-run`), `package.json`,
`src-tauri/src/cli.rs`, `src-tauri/src/lib.rs` (window title),
`src-tauri/src/llm_client.rs` (User-Agent), `src-tauri/build.rs` and
`tauri.conf.json` (`/usr/lib/AdaptiveDictation`), `index.html`,
`src/components/icons/HandyTextLogo.tsx`, and the translations (search
`Adaptive Dictation` in `src/i18n/locales`). Changing the identifier starts
with fresh settings, since data lives under it.
