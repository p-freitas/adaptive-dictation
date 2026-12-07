# Contributing to Adaptive Dictation

Thanks for your interest. Adaptive Dictation is a local dictation app that
learns from you. It is based on [Handy](https://github.com/cjpais/Handy) but
is an independent project: report problems and propose changes here, not in
Handy's repository.

## Scope

Dictation only: local speech-to-text, learning from your corrections and the
Live Composer. Meeting recording, note-taking or chatbot features are out of
scope. Nothing may leave the computer by default, and the CPU must keep
working without a GPU.

## Getting started

```bash
git clone https://github.com/p-freitas/adaptive-dictation.git
cd adaptive-dictation
bun install
bun run tauri dev
```

Platform setup, the required VAD model and Windows notes are in
[BUILD.md](BUILD.md). How the app is put together is in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [AGENTS.md](AGENTS.md).

## Before opening a pull request

- Run the checks in [docs/TESTING.md](docs/TESTING.md): `bun run lint`,
  `bun run format:check`, `bun run check:translations`, `cargo test --lib`,
  and, when touching the Live Composer, `bun run test:composer` and
  `bunx playwright test`.
- Every user-facing string goes through i18next
  ([CONTRIBUTING_TRANSLATIONS.md](CONTRIBUTING_TRANSLATIONS.md)).
- Use conventional commit prefixes (`feat:`, `fix:`, `docs:`, `refactor:`,
  `chore:`) and say why the change is needed.
- Keep the credits to Handy where they are (About page, README,
  [docs/ORIGINS.md](docs/ORIGINS.md), LICENSE).

## Reporting bugs

Open an issue at
[github.com/p-freitas/adaptive-dictation/issues](https://github.com/p-freitas/adaptive-dictation/issues)
with your Windows version, the model you use, what you did, what you
expected and what happened. Logs are in Settings → About → Log directory.
