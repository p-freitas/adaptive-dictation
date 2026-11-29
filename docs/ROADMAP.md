# Roadmap

| Phase | Scope                                                                                                                         | Status                                |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| 1     | Foundation and independence: own name, identifier, data dirs, icons, no Handy updater/signing/branding; Handy's features kept | Done (see [UPSTREAM.md](UPSTREAM.md)) |
| 2     | Live Composer: editable real-time transcription, edits never overwritten, insert into the original app                        | Done; released as 0.1.0               |
| 3     | Automatic, adaptive vocabulary learned from the user's corrections                                                            | Not started; data hooks ready         |
| 4     | Execution engine adapted to the hardware (detect CPU/GPU/RAM/VRAM, benchmarks, model recommendation, idle unloading)          | Not started; extension points noted   |
| 5     | Optimization, cross-platform tests, benchmarks, public release                                                                | Not started                           |

## Phase 3 notes (learning)

Available now: `CorrectionRecord`s from every inserted composer text (original
recognition vs. final text, kind, context, model, language, session), kept in
memory only (`ComposerManager::corrections`). To design:

- telling recognition fixes from rewrites (the `likelyRecognitionFix` flag is
  a first heuristic: small word-level replacements);
- requiring recurrence and context before applying anything (no blind
  replacements such as "cloud" → "Claude" everywhere);
- where learned items act: Handy's custom words (already applied to final
  text), recognition prompts/hotwords where the engine supports them, or a
  post-recognition suggestion step;
- user control: list, approve, delete and export learned items; storage only
  with consent, deletable at any time.

## Phase 4 notes (adaptive engine)

Existing pieces: accelerator selection (Settings), model unload timeout,
`useMachineTier`, the engine worker process, `transcription/policy.rs` (decode
mode in one place), preview cadence constants in `transcription/chunked.rs`.
Known follow-ups:

- Preview re-decodes up to the open chunk (~45 s max) about once a second: on
  slow CPUs a smaller chunk or a longer step would keep previews responsive.
- Audio of a recording segment stays in memory until the segment ends
  (16 kHz mono f32, about 3.8 MB per minute of speech; silence is dropped by
  VAD). Very long uninterrupted segments could be split automatically.

## Known limitations of phase 2

- "Return to the original window" is Windows-only; elsewhere the text is
  pasted into whatever app regains focus.
- The editor is a plain textarea: tentative words are not styled differently.
- Live previews don't apply custom words or filler removal; the final text of
  each segment does.
- Windows may refuse to give the composer keyboard focus when it opens
  (focus-stealing rules); click into it if typing doesn't reach it.
- Apps running as administrator don't accept the paste (reported, text kept).
