import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { listen } from "@tauri-apps/api/event";
import { Undo2 } from "lucide-react";
import {
  commands,
  events,
  type ComposerSnapshot,
  type LearnedItem,
} from "@/bindings";
import { corrections, marks } from "./reconcile";
import {
  beginSegment,
  caretAfterChange,
  draftOf,
  initialState,
  moveSpeech,
  onLiveText,
  onSegmentFinal,
  onUserInput,
  redo,
  speechPoint,
  undo,
  wordCount,
  type ComposerState,
} from "./session";
import { mapSelection } from "./reconcile";

// Keys that move the caret: speech follows it.
const NAV_KEYS = new Set([
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

/**
 * `original` (stored lowercase) with the capitals of the words `shown` in
 * its place: "Claude Code" goes back to "Cloud Code"; "GitHub" to "Guit hub".
 */
function withCapitals(original: string, shown: string): string {
  const from = shown.split(/\s+/);
  const words = original.split(" ");
  const capital = (i: number) =>
    /^\p{Lu}/u.test(from.length === words.length ? from[i] : i ? "" : from[0]);
  return words
    .map((w, i) => (capital(i) ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * recording: microphone on. finishing: the last segment is being finalized.
 * paused: microphone off, more can be dictated. review: done dictating.
 */
type Phase =
  | "idle"
  | "starting"
  | "recording"
  | "finishing"
  | "paused"
  | "review"
  | "inserting";

export default function Composer() {
  const { t } = useTranslation();
  const editor = useRef<HTMLTextAreaElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const learnTimer = useRef<number | undefined>(undefined);
  const model = useRef<ComposerState>(initialState());
  const session = useRef(0);
  const phaseRef = useRef<Phase>("idle");
  // What to do once the segment being finalized ends: stay paused, review,
  // or insert right away (the shortcut pressed again).
  const afterFinish = useRef<"paused" | "review" | "insert">("review");
  const composing = useRef(false);
  const pendingRender = useRef(false);

  const [phase, setPhaseState] = useState<Phase>("idle");
  const [draft, setDraft] = useState("");
  const [info, setInfo] = useState<ComposerSnapshot | null>(null);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // "Learns on insert: …" after a recognition fix; "Learned …" with the caret
  // on a learned word.
  const [learnNote, setLearnNote] = useState<string | null>(null);
  const [caretNote, setCaretNote] = useState<string | null>(null);
  // A click on a learned word opens a tip above it: what was heard, and undo.
  const [tipOpen, setTipOpen] = useState(false);
  const tip = useRef<HTMLDivElement>(null);

  /** Rust reports error codes; unknown ones show as they are. */
  const errorText = (code: string) =>
    t(`composer.errors.${code}`, { defaultValue: code });

  const setPhase = (next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  };

  /** Puts the model's draft into the editor without disturbing the user. */
  const render = useCallback((next: ComposerState, caret?: number) => {
    const prev = model.current;
    model.current = next;
    const ta = editor.current;
    const text = draftOf(next);
    if (!ta) return;
    if (composing.current) {
      // Never touch the text under an IME composition; catch up after it.
      pendingRender.current = true;
      return;
    }
    if (ta.value !== text) {
      const before = ta.value;
      const atBottom = ta.scrollTop + ta.clientHeight >= ta.scrollHeight - 8;
      const scroll = ta.scrollTop;
      // A caret where speech lands moves on with it, like typing.
      const follow =
        caret === undefined &&
        ta.selectionStart === ta.selectionEnd &&
        ta.selectionStart === speechPoint(prev);
      const point = follow ? speechPoint(next) : caret;
      const sel =
        point !== undefined
          ? { start: point, end: point }
          : mapSelection(before, text, {
              start: ta.selectionStart,
              end: ta.selectionEnd,
            });
      ta.value = text;
      ta.setSelectionRange(sel.start, sel.end);
      ta.scrollTop = atBottom ? ta.scrollHeight : scroll;
    }
    setDraft(text);
  }, []);

  const reset = useCallback(() => {
    model.current = initialState();
    if (editor.current) editor.current.value = "";
    setDraft("");
    setError(null);
    setNotice(null);
    setLearnNote(null);
    setCaretNote(null);
    setTipOpen(false);
    window.clearTimeout(learnTimer.current);
    setLevel(0);
  }, []);

  const resume = useCallback(async () => {
    setError(null);
    setPhase("starting");
    const result = await commands.composerResume();
    if (result.status === "error") {
      setError(errorText(result.error));
      setPhase(draftOf(model.current) ? "paused" : "idle");
    }
  }, []);

  const finishSegment = useCallback(
    async (then: "paused" | "review" | "insert") => {
      if (phaseRef.current === "finishing") {
        afterFinish.current = then;
        return;
      }
      if (phaseRef.current !== "recording" && phaseRef.current !== "starting") {
        if (then === "review" && phaseRef.current === "paused")
          setPhase("review");
        return;
      }
      afterFinish.current = then;
      setPhase("finishing");
      const result = await commands.composerPause();
      if (result.status === "error") {
        setError(errorText(result.error));
        setPhase(then === "insert" ? "review" : then);
      }
    },
    [],
  );

  const insert = useCallback(async () => {
    if (!["paused", "review"].includes(phaseRef.current)) return;
    const text = draftOf(model.current);
    if (!text.trim()) return;
    setError(null);
    setPhase("inserting");
    const result = await commands.composerInsert(
      text,
      corrections(model.current.doc),
    );
    if (result.status === "error") {
      setError(errorText(result.error));
      setPhase("review");
      editor.current?.focus();
    }
  }, []);

  /** Esc, the × and Cancel close at once, discarding the text. */
  const cancel = useCallback(async () => {
    await commands.composerCancel();
    session.current = 0;
    reset();
    setPhase("idle");
  }, [reset]);

  const copy = useCallback(async () => {
    const text = draftOf(model.current);
    try {
      await navigator.clipboard.writeText(text);
      setNotice(t("composer.copied"));
      window.setTimeout(() => setNotice(null), 1500);
    } catch {
      setError(t("composer.copyFailed"));
    }
  }, [t]);

  /** The shortcut pressed again: stop, then insert (or close if empty). */
  const finishAndInsert = useCallback(() => {
    const p = phaseRef.current;
    if (p === "recording" || p === "starting" || p === "finishing")
      finishSegment("insert");
    else if (p === "paused" || p === "review" || p === "idle") {
      if (draftOf(model.current).trim()) insert();
      else cancel();
    }
  }, [finishSegment, insert, cancel]);

  // The listeners below are registered once; they call the latest callbacks.
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  const finishAndInsertRef = useRef(finishAndInsert);
  finishAndInsertRef.current = finishAndInsert;

  // Recognition and session events.
  useEffect(() => {
    let disposed = false;
    const unlisten: Array<() => void> = [];
    // Registration is async: a listener that resolves after unmount is
    // removed at once instead of leaking.
    const keep = (fn: () => void) => (disposed ? fn() : unlisten.push(fn));
    const adopt = (snapshot: ComposerSnapshot) => {
      setInfo(snapshot);
      if (snapshot.session !== session.current) {
        session.current = snapshot.session;
        reset();
      }
      if (snapshot.stream !== null && snapshot.recording) {
        render(
          beginSegment(
            model.current,
            snapshot.stream,
            editor.current?.selectionEnd,
          ),
        );
        setPhase("recording");
      }
    };
    (async () => {
      keep(
        await events.composerEvent.listen(({ payload: e }) => {
          if (e.kind === "opened") {
            session.current = e.session;
            reset();
            setPhase("starting");
            commands
              .composerSnapshot()
              .then((s) => s.session === e.session && setInfo(s));
            editor.current?.focus();
            return;
          }
          if (e.session !== session.current) return; // a late event from an earlier session
          switch (e.kind) {
            case "segment_started":
              if (e.stream !== null)
                render(
                  beginSegment(
                    model.current,
                    e.stream,
                    editor.current?.selectionEnd,
                  ),
                );
              // Stop was asked while the microphone was still opening.
              if (phaseRef.current === "finishing") commands.composerPause();
              else setPhase("recording");
              break;
            case "segment_final":
              if (e.stream !== null)
                render(onSegmentFinal(model.current, e.stream, e.text));
              setLevel(0);
              if (e.error) setError(errorText(e.error));
              if (afterFinish.current === "insert") {
                setPhase("review");
                // A failed segment keeps its text but stops here, so the user
                // sees the error before anything is pasted.
                if (!e.error) finishAndInsertRef.current();
              } else setPhase(afterFinish.current);
              break;
            case "recording_failed":
              setError(errorText(e.error ?? "mic_failed"));
              setPhase(draftOf(model.current) ? "paused" : "idle");
              break;
            case "toggle":
              finishAndInsertRef.current();
              break;
            case "close_requested":
              cancelRef.current();
              break;
          }
        }),
      );
      keep(
        await events.streamTextEvent.listen(({ payload }) => {
          render(
            onLiveText(
              model.current,
              payload.stream,
              payload.committed + payload.tentative,
            ),
          );
        }),
      );
      keep(
        await listen<number[]>("mic-level", ({ payload }) => {
          const peak = payload.reduce((m, v) => Math.max(m, v), 0);
          setLevel((prev) => prev * 0.6 + Math.min(1, peak) * 0.4);
        }),
      );
      if (disposed) return;
      const snapshot = await commands.composerSnapshot();
      if (snapshot.session) adopt(snapshot);
    })();
    return () => {
      disposed = true;
      unlisten.forEach((fn) => fn());
    };
  }, []);

  const onInput = (e: { currentTarget: HTMLTextAreaElement }) => {
    if (composing.current) return;
    const ta = e.currentTarget;
    let next = onUserInput(
      model.current,
      ta.value,
      ta.selectionEnd,
      Date.now(),
    );
    // Speech continues after what the user just did.
    if (ta.selectionStart === ta.selectionEnd)
      next = moveSpeech(next, ta.selectionEnd, true);
    model.current = next;
    // Normally identical; differs only when the model normalizes (e.g. spaces
    // after a manual line break), and then the editor is resynced.
    if (draftOf(next) !== ta.value) render(next);
    else setDraft(ta.value);
    checkLearning();
    updateCaretNote();
    setTipOpen(false);
  };

  const learned: LearnedItem[] = info?.learned ?? [];
  const terms = learned.map((item) => item.corrected);

  /** Shortly after an edit: does it teach a word? Rust decides. */
  const checkLearning = () => {
    window.clearTimeout(learnTimer.current);
    const at = session.current;
    learnTimer.current = window.setTimeout(async () => {
      const records = corrections(model.current.doc)
        .filter((r) => r.kind === "replace")
        .slice(-5);
      const learnt = await Promise.all(
        records.map((r) => commands.learningCheck(r)),
      );
      if (session.current !== at) return;
      const term = learnt.filter(Boolean).pop();
      setLearnNote(term ? t("composer.learnsOnInsert", { term }) : null);
    }, 400);
  };

  /** The learned word under a collapsed caret, if any. */
  const markAtCaret = () => {
    const ta = editor.current;
    if (!ta || !terms.length || ta.selectionStart !== ta.selectionEnd) return;
    const at = ta.selectionStart;
    return marks(model.current.doc, terms).find(
      (m) => m.start <= at && at <= m.end,
    );
  };

  /** The caret on a learned word says so, and what recognition heard. */
  const updateCaretNote = () => {
    const mark = markAtCaret();
    const item = mark && learned[mark.index];
    setCaretNote(
      !item
        ? null
        : item.level === "active" && item.original.includes(" ")
          ? t("composer.learnedWas", { original: item.original })
          : t("composer.learned"),
    );
  };

  // The backdrop draws the marks under the text; it scrolls with the editor.
  const syncBackdrop = () => {
    if (backdrop.current && editor.current)
      backdrop.current.scrollTop = editor.current.scrollTop;
  };
  useLayoutEffect(syncBackdrop);

  /**
   * Puts back what recognition heard, as the user's own edit (so Ctrl+Z
   * restores the learned word). Inserting then un-learns it in Rust.
   */
  const undoCorrection = () => {
    const mark = markAtCaret();
    const item = mark && learned[mark.index];
    setTipOpen(false);
    if (!mark || !item) return;
    const draft = draftOf(model.current);
    const original = withCapitals(
      item.original,
      draft.slice(mark.start, mark.end),
    );
    const caret = mark.start + original.length;
    render(
      onUserInput(
        model.current,
        draft.slice(0, mark.start) + original + draft.slice(mark.end),
        caret,
        Date.now(),
      ),
      caret,
    );
    setCaretNote(null);
    checkLearning();
    editor.current?.focus();
  };

  // The tip sits just above its word (below it at the top of the window).
  const tipMark = tipOpen ? markAtCaret() : undefined;
  const tipItem = tipMark && learned[tipMark.index];
  useLayoutEffect(() => {
    const el = tip.current;
    const word =
      tipMark &&
      backdrop.current?.querySelector(`[data-start="${tipMark.start}"]`);
    if (!el || !word || !el.parentElement) return;
    const field = el.parentElement.getBoundingClientRect();
    const line = word.getClientRects()[0];
    const above = line.top - field.top - el.offsetHeight - 4;
    el.style.top = `${line.top - el.offsetHeight - 4 >= 0 ? above : line.bottom - field.top + 4}px`;
    el.style.left = `${Math.max(0, Math.min(line.left - field.left, field.width - el.offsetWidth))}px`;
  });

  /** A click or arrow key moved the caret: new speech goes there. */
  const followCaret = () => {
    updateCaretNote();
    const ta = editor.current;
    if (!ta || composing.current || ta.selectionStart !== ta.selectionEnd)
      return;
    model.current = moveSpeech(model.current, ta.selectionStart);
  };

  const history = (step: typeof undo) => {
    const before = draftOf(model.current);
    const next = step(model.current);
    render(next, caretAfterChange(before, draftOf(next)));
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === "Enter") {
      e.preventDefault();
      const p = phaseRef.current;
      if (p === "recording" || p === "starting" || p === "finishing")
        finishSegment("review");
      else insert();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelRef.current();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === "z") {
      e.preventDefault();
      history(undo);
    } else if (
      mod &&
      (e.key.toLowerCase() === "y" ||
        (e.shiftKey && e.key.toLowerCase() === "z"))
    ) {
      e.preventDefault();
      history(redo);
    }
  };

  // Undo from the context menu goes through the same history.
  const onBeforeInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const type = (e.nativeEvent as InputEvent).inputType;
    if (type === "historyUndo" || type === "historyRedo") {
      e.preventDefault();
      history(type === "historyUndo" ? undo : redo);
    }
  };

  const onCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    composing.current = false;
    onInput(e);
    if (pendingRender.current) {
      pendingRender.current = false;
      render(model.current);
    }
  };

  const recording = phase === "recording" || phase === "starting";
  const busy = phase === "finishing" || phase === "inserting";
  const canInsert =
    (phase === "paused" || phase === "review") && draft.trim() !== "";
  const showControls = info?.show_controls ?? false;
  const language =
    !info || info.language === "auto"
      ? t("composer.autoLanguage")
      : info.language;
  const previewLabel = info
    ? info.preview === "stream"
      ? t("composer.previewStream")
      : t("composer.previewChunked")
    : "";
  // One status line: a message when there is one, else the phase.
  const message =
    error ??
    notice ??
    caretNote ??
    learnNote ??
    (info?.target === null && (phase === "paused" || phase === "review")
      ? t("composer.noTarget")
      : null);

  // The draft with learned words wrapped for the dotted underline. A trailing
  // space keeps the empty last line a final line break makes in a textarea.
  const backdropText: ReactNode[] = [];
  if (terms.length) {
    let at = 0;
    for (const m of marks(model.current.doc, terms)) {
      backdropText.push(
        draft.slice(at, m.start),
        <span key={m.start} data-start={m.start} className="composer-learned">
          {draft.slice(m.start, m.end)}
        </span>,
      );
      at = m.end;
    }
    backdropText.push(draft.slice(at) + " ");
  }

  return (
    <div className="composer">
      {/* The status line also moves the window (it has no title bar). */}
      <header className="composer-status" data-tauri-drag-region>
        <span
          className={`composer-dot ${recording ? "is-on" : ""}`}
          aria-hidden
        />
        <span className="composer-meter" aria-hidden>
          <span style={{ transform: `scaleX(${recording ? level : 0})` }} />
        </span>
        <span
          className={`composer-phase ${error ? "is-error" : ""}`}
          role="status"
          data-tauri-drag-region
        >
          {message ?? t(`composer.phase.${phase}`)}
        </span>
        {/* Model and language; the rest is in the tooltip to keep it short. */}
        <span
          className="composer-meta"
          data-tauri-drag-region
          title={[info?.model, language, t("composer.local"), previewLabel]
            .filter(Boolean)
            .join(" · ")}
        >
          {[info?.model, language].filter(Boolean).join(" · ")}
        </span>
        {/* Closes at once, discarding the text, like Esc. */}
        <button
          type="button"
          className="composer-close"
          onClick={() => cancel()}
          aria-label={t("composer.cancel")}
          title={t("composer.cancel")}
        >
          <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden>
            <path
              d="M1.5 1.5l7 7m0-7l-7 7"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </button>
      </header>

      <div className="composer-field">
        {terms.length > 0 && (
          <div ref={backdrop} className="composer-backdrop" aria-hidden>
            {backdropText}
          </div>
        )}
        {tipItem && (
          // mousedown would take the focus (and the caret) from the editor.
          <div
            ref={tip}
            className="composer-tip"
            onMouseDown={(e) => e.preventDefault()}
          >
            <span className="composer-tip-original">{tipItem.original}</span>
            <button
              type="button"
              onClick={undoCorrection}
              aria-label={t("composer.undoCorrection", {
                original: tipItem.original,
              })}
              title={t("composer.undoCorrection", {
                original: tipItem.original,
              })}
            >
              <Undo2 width={13} height={13} aria-hidden />
            </button>
          </div>
        )}
        <textarea
          ref={editor}
          onScroll={() => {
            syncBackdrop();
            setTipOpen(false);
          }}
          className="composer-editor"
          spellCheck={false}
          autoFocus
          placeholder={t("composer.placeholder")}
          onInput={onInput}
          onKeyDown={onKeyDown}
          onKeyUp={(e) => {
            if (NAV_KEYS.has(e.key)) followCaret();
            setTipOpen(false);
          }}
          onMouseUp={() => {
            followCaret();
            setTipOpen(markAtCaret() !== undefined);
          }}
          onBeforeInput={onBeforeInput}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={onCompositionEnd}
          readOnly={phase === "inserting"}
          aria-label={t("composer.editorLabel")}
        />
      </div>

      {showControls && (
        <footer className="composer-actions">
          <span className="composer-count">
            {t("composer.words", { count: wordCount(draft) })}
          </span>
          <span className="composer-spacer" />
          {recording ? (
            <button
              type="button"
              onClick={() => finishSegment("paused")}
              disabled={busy}
            >
              {t("composer.pause")}
            </button>
          ) : (
            <button type="button" onClick={resume} disabled={busy}>
              {phase === "idle" ? t("composer.record") : t("composer.resume")}
            </button>
          )}
          <button
            type="button"
            onClick={() => finishSegment("review")}
            disabled={!recording && phase !== "finishing"}
            title="Ctrl+Enter"
          >
            {t("composer.stop")}
          </button>
          <button type="button" onClick={() => cancel()} title="Esc">
            {t("composer.cancel")}
          </button>
          <button type="button" onClick={copy} disabled={!draft.trim()}>
            {t("composer.copy")}
          </button>
          <button
            type="button"
            className="is-primary"
            onClick={insert}
            disabled={!canInsert}
            title="Ctrl+Enter"
          >
            {t("composer.insert")}
          </button>
        </footer>
      )}
    </div>
  );
}
