# Releasing

[`.github/workflows/release.yml`](../.github/workflows/release.yml) builds optimized
Windows x64 installers (NSIS `.exe` and `.msi`) on GitHub's Windows runner and
publishes them as a new release tagged `v<version>-build.<run number>` (the
version comes from `src-tauri/tauri.conf.json`).

It is off for now: it runs only when started by hand from the Actions tab
("Release" → "Run workflow"). To release on every push to `main`, add a
`push: branches: [main]` trigger to its `on:` block.

The repository is private, so its releases are only visible to people with
access to it. Updates stay off: no updater artifacts or endpoints are
published.

## Optimized, unsigned

`tauri build` uses Cargo's release profile (`src-tauri/Cargo.toml`: LTO, one
codegen unit, stripped symbols). The installers are not signed, since that
needs a paid certificate: Windows SmartScreen warns before they run ("More
info" → "Run anyway"). Free alternatives, if that ever matters: publishing an
MSIX through the Microsoft Store (free individual account; the Store signs
it), or SignPath Foundation (free, but only for public open-source
repositories).

## Cost

A Windows build from scratch takes roughly half an hour. GitHub bills Windows minutes
on private repositories at twice the Linux rate against the account's
monthly allowance, so frequent pushes to `main` use it up quickly.
