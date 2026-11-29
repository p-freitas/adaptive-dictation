// One Live Composer session: recognition segments (one per recording, a pause
// ends one) folded into the draft document, plus user edits and history.
// Pure state transitions; the composer window holds the state and renders it.
//
// Speech goes where the caret is. The live segment's text is cut into pieces
// at the moments the user moved the caret or edited; each piece sits at its
// own place in base. Revisions of words already said stay in their piece;
// new words go to the newest piece, at the caret.

import {
  applyUserEdit,
  baseAt,
  cutIndex,
  compose,
  diff,
  draftAt,
  remapOverrides,
  emptyDoc,
  emptyHistory,
  locateEdit,
  recordEdit,
  redo as redoHistory,
  remapHistory,
  undo as undoHistory,
  type Doc,
  type History,
  type Hunk,
} from "./reconcile";

/** How a piece joins the text before it: as recognized, trimmed, or after one space. */
type Lead = "keep" | "none" | "space";

/** A piece of the live segment's speech and where it shows. */
export interface Part {
  /** Start in the segment's text; it runs to the next piece's start. */
  from: number;
  /**
   * The segment's text before this piece when it was cut. Re-decoding
   * rewrites earlier words, so the start is found again from this on every
   * update (`cutIndex`), never carried through a character diff.
   */
  prefix: string;
  /** Its text in base. */
  pos: number;
  len: number;
  lead: Lead;
  /** A space after it (it was placed right before a word). */
  trailSpace: boolean;
  /** Creation order: the newest piece gets new speech. */
  seq: number;
}

export interface ComposerState {
  doc: Doc;
  history: History;
  /** The recording segment in progress: its stream id and live text (trimmed). */
  liveStream: number | null;
  liveText: string;
  /** Pieces of the current (or last) segment, in base order. */
  parts: Part[];
  seq: number;
  /** Streams that already ended: their late events are ignored. */
  closed: number[];
}

export const initialState = (): ComposerState => ({
  doc: emptyDoc(),
  history: emptyHistory(),
  liveStream: null,
  liveText: "",
  parts: [],
  seq: 0,
  closed: [],
});

export const draftOf = (s: ComposerState) => compose(s.doc);

const isWordStart = (c: string | undefined) =>
  c !== undefined && /[\p{L}\p{N}]/u.test(c);

function partText(slice: string, p: Part): string {
  let text = p.lead === "keep" ? slice : slice.trimStart();
  if (p.lead === "space" && text) text = " " + text;
  if (p.trailSpace && text.trim()) text = text.trimEnd() + " ";
  return text;
}

/** Each piece's end in the segment's text, given the pieces' starts. */
function partEnds(parts: Part[], from: number[], length: number): number[] {
  const order = parts
    .map((_, i) => i)
    .sort((a, b) => from[a] - from[b] || parts[a].seq - parts[b].seq);
  const to = new Array<number>(parts.length);
  order.forEach((i, k) => {
    to[i] = k + 1 < order.length ? from[order[k + 1]] : length;
  });
  return to;
}

const newest = (parts: Part[]) =>
  parts.reduce(
    (best, p, i) =>
      p.from > parts[best].from ||
      (p.from === parts[best].from && p.seq > parts[best].seq)
        ? i
        : best,
    0,
  );

/** A new, empty piece at draft position `caret`. */
function startPart(doc: Doc, caret: number, prefix: string, seq: number): Part {
  const draft = compose(doc);
  const before = draft[caret - 1];
  // After a line break the draft drops leading spaces by itself; keeping them
  // in base means undoing the break joins the words with a space.
  const lead: Lead =
    before === undefined || before === "\n"
      ? "keep"
      : /\s/.test(before)
        ? "none"
        : prefix === ""
          ? "space"
          : "keep";
  return {
    from: prefix.length,
    prefix,
    pos: baseAt(doc, caret),
    len: 0,
    lead,
    trailSpace: isWordStart(draft[caret]),
    seq,
  };
}

/** Inserts an empty piece: after pieces ending at its place, before ones starting there. */
function place(parts: Part[], part: Part): Part[] {
  let i = parts.findIndex(
    (p) => p.pos > part.pos || (p.pos === part.pos && p.len > 0),
  );
  if (i < 0) i = parts.length;
  return [...parts.slice(0, i), part, ...parts.slice(i)];
}

/** The live segment's text changed: re-cut it and update each piece in base. */
function applyLive(s: ComposerState, raw: string): ComposerState {
  const text = raw.trim();
  if (text === s.liveText) return s;
  const order = s.parts
    .map((_, i) => i)
    .sort(
      (a, b) =>
        s.parts[a].from - s.parts[b].from || s.parts[a].seq - s.parts[b].seq,
    );
  const from = new Array<number>(s.parts.length);
  let floor = 0;
  for (const i of order) {
    floor = Math.max(floor, cutIndex(s.parts[i].prefix, text));
    from[i] = floor;
  }
  const to = partEnds(s.parts, from, text.length);

  const oldBase = s.doc.base;
  let newBase = "";
  let b = 0;
  let shift = 0;
  const baseHunks: Hunk[] = [];
  const parts = s.parts.map((p, i) => {
    const next = partText(text.slice(from[i], to[i]), p);
    const old = oldBase.slice(p.pos, p.pos + p.len);
    newBase += oldBase.slice(b, p.pos) + next;
    b = p.pos + p.len;
    for (const h of diff(old, next)) {
      baseHunks.push({
        ...h,
        a0: h.a0 + p.pos,
        a1: h.a1 + p.pos,
        b0: h.b0 + p.pos + shift,
        b1: h.b1 + p.pos + shift,
      });
    }
    const moved = { ...p, from: from[i], pos: p.pos + shift, len: next.length };
    shift += next.length - old.length;
    return moved;
  });
  newBase += oldBase.slice(b);
  if (newBase === oldBase) return { ...s, liveText: text, parts };
  return {
    ...s,
    liveText: text,
    parts,
    doc: {
      base: newBase,
      overrides: remapOverrides(oldBase, newBase, s.doc.overrides, baseHunks),
    },
    history: remapHistory(s.history, oldBase, newBase, baseHunks),
  };
}

/** A new recording segment began (start or resume); its speech goes to `caret`. */
export function beginSegment(
  s: ComposerState,
  stream: number,
  caret = draftOf(s).length,
): ComposerState {
  if (s.closed.includes(stream) || s.liveStream === stream) return s;
  const seq = s.seq + 1;
  return {
    ...s,
    liveStream: stream,
    liveText: "",
    parts: [startPart(s.doc, caret, "", seq)],
    seq,
    closed: s.liveStream === null ? s.closed : [...s.closed, s.liveStream],
  };
}

/** Live text for a stream. Returns the same state for a stale or unknown stream. */
export function onLiveText(
  s: ComposerState,
  stream: number,
  text: string,
): ComposerState {
  if (stream !== s.liveStream) return s;
  return applyLive(s, text);
}

/**
 * A segment's final text. `null` means the segment produced nothing usable
 * (failure): the live text already shown is kept rather than lost.
 */
export function onSegmentFinal(
  s: ComposerState,
  stream: number,
  text: string | null,
): ComposerState {
  if (stream !== s.liveStream) return s;
  const final =
    text === null || (text.trim() === "" && s.liveText !== "")
      ? s.liveText
      : text;
  return {
    ...applyLive(s, final),
    liveStream: null,
    closed: [...s.closed, stream].slice(-32),
  };
}

/** Draft position right after the newest speech: where the next words show. */
export function speechPoint(s: ComposerState): number {
  if (s.parts.length === 0) return draftOf(s).length;
  const p = s.parts[newest(s.parts)];
  return draftAt(s.doc, p.pos + p.len);
}

/**
 * The caret moved to `caret` (collapsed): new speech goes there. `force` also
 * cuts when the caret is already at the speech point, after a user edit, so
 * later revisions of earlier words stay on their side of the edit.
 */
export function moveSpeech(
  s: ComposerState,
  caret: number,
  force = false,
): ComposerState {
  if (s.liveStream === null || s.parts.length === 0) return s;
  if (!force && speechPoint(s) === caret) return s;
  const ai = newest(s.parts);
  const active = s.parts[ai];
  // Nothing said at the old place yet: move that piece instead of adding one.
  const reuse = active.len === 0;
  const seq = s.seq + 2;
  const part = reuse
    ? {
        ...startPart(s.doc, caret, active.prefix, active.seq),
        from: active.from,
      }
    : startPart(s.doc, caret, s.liveText, seq);
  const to = partEnds(
    s.parts,
    s.parts.map((p) => p.from),
    s.liveText.length,
  );
  const parts: Part[] = [];
  s.parts.forEach((p, j) => {
    if (reuse && j === ai) return;
    // Landing inside a piece cuts it in two around the new one.
    if (!(part.pos > p.pos && part.pos < p.pos + p.len)) {
      parts.push(p);
      return;
    }
    const slice = s.liveText.slice(p.from, to[j]);
    const body = p.lead === "keep" ? slice : slice.trimStart();
    const added = p.lead === "space" && body ? 1 : 0;
    const trailing = p.trailSpace && body.trim() ? 1 : 0;
    const t = part.pos - p.pos;
    if (t <= added) part.pos = p.pos;
    else if (t >= p.len - trailing) part.pos = p.pos + p.len;
    if (t <= added || t >= p.len - trailing) {
      parts.push(p);
      return;
    }
    const x = p.from + (slice.length - body.length) + t - added;
    parts.push(
      { ...p, len: t, trailSpace: false },
      {
        from: x,
        prefix: s.liveText.slice(0, x),
        pos: part.pos,
        len: p.len - t,
        lead: "keep",
        trailSpace: p.trailSpace,
        seq: seq - 1,
      },
    );
  });
  return { ...s, seq, parts: place(parts, part) };
}

export type EditKind = "type" | "delete" | "break" | "other";

function editKind(text: string, removed: number): EditKind {
  if (text.includes("\n")) return "break";
  if (text.length === 1 && removed === 0 && !/\s/.test(text)) return "type";
  if (text === "" && removed === 1) return "delete";
  return "other";
}

/** The editor's text changed by user input; `caret` is the caret after it. */
export function onUserInput(
  s: ComposerState,
  newDraft: string,
  caret: number,
  now: number,
): ComposerState {
  const before = draftOf(s);
  const edit = locateEdit(before, newDraft, caret);
  if (!edit) return s;
  const doc = applyUserEdit(s.doc, edit.from, edit.to, edit.text);
  const kind = editKind(edit.text, edit.to - edit.from);
  return {
    ...s,
    doc,
    history: recordEdit(s.history, s.doc.overrides, kind, now),
  };
}

export function undo(s: ComposerState): ComposerState {
  const result = undoHistory(s.doc, s.history);
  return result ? { ...s, doc: result[0], history: result[1] } : s;
}

export function redo(s: ComposerState): ComposerState {
  const result = redoHistory(s.doc, s.history);
  return result ? { ...s, doc: result[0], history: result[1] } : s;
}

/** Where to put the caret after undo/redo: the end of the first change. */
export function caretAfterChange(before: string, after: string): number {
  const edit = locateEdit(before, after, after.length);
  return edit ? edit.from + edit.text.length : after.length;
}

export const wordCount = (text: string) =>
  text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
