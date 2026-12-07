# Releasing

[`.github/workflows/release.yml`](../.github/workflows/release.yml) builds optimized
Windows x64 installers (NSIS `.exe` and `.msi`) on GitHub's Windows runner and
publishes them as a new release tagged `v<major>.<minor>.<run number>`. The
major and minor come from `src-tauri/tauri.conf.json`; the run number becomes
the patch, so every release is newer than the last one (the workflow writes it
into the config before building; the file in the repository keeps `.0`).

It runs only when started by hand from the Actions tab ("Release" → "Run
workflow", or `gh workflow run release.yml --repo p-freitas/adaptive-dictation`).
To release on every push to `main`, add a `push: branches: [main]` trigger to
its `on:` block.

## Automatic updates

Installed copies check
`https://github.com/p-freitas/adaptive-dictation/releases/latest/download/latest.json`
when they start (and from the tray's "Check for updates"). When a newer
version is there, the title bar shows "Update available"; a click downloads
the NSIS installer, checks its signature and restarts the app. Debug builds
never check.

- The release must be the repository's **latest** one (not a draft or
  pre-release), and the repository must stay public: the app downloads
  without logging in.
- `latest.json` and the `.sig` files are signed with our own minisign key.
  The public key is `plugins.updater.pubkey` in `tauri.conf.json`; the private
  key and its password are the `TAURI_SIGNING_PRIVATE_KEY` and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` repository secrets. The owner keeps a
  copy outside the repository (`%USERPROFILE%\.tauridaptive-dictation.key`
  and `.key.password`). **If the key is lost, installed copies can't update
  anymore**: users would have to install a build with a new key by hand.
- A local `bun run tauri build` that bundles installers needs the same two
  variables set; `tauri build --debug --no-bundle` doesn't.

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
GitHub Actions minutes are free on public repositories; before the repository
went public each build used about an hour of the monthly allowance (Windows
counts double).
