// Live Composer document model: how live recognition and manual edits share
// one text without either overwriting the other.
//
// The recognizer owns `base`, the whole transcript as it currently reads.
// The user owns `overrides`: each replaces a range of `base` (its anchor)
// with text the user wrote. An empty anchor is a pure insertion; empty text
// is a deletion. What the editor shows is `base` with every override applied.
//
// A recognition update replaces `base` and moves each anchor through a token
// diff of old -> new base. Changes outside anchors flow into the draft;
// changes inside an anchor never touch the user's text. The cost of an
// update is one diff of the changed region (prefix/suffix trimmed) plus
// O(overrides), so it does not grow with the number of edits made.
//
// Pure functions, no DOM: the composer window and the tests share them.

export interface Override {
  /** Anchor in `base`, UTF-16 offsets, start <= end. */
  start: number;
  end: number;
  /** What the user wants shown instead of base[start, end). */
  text: string;
  /**
   * What recognition showed there when the user made the edit. The anchor
   * text can later change (recognition agreeing with the user); this keeps
   * the original mistake for learning.
   */
  origin: string;
}

export interface Doc {
  base: string;
  /** Sorted by start, never overlapping or touching. */
  overrides: Override[];
}

export const emptyDoc = (): Doc => ({ base: "", overrides: [] });

/* ---------- tokens and diff ------------------------------------------------ */

// Words (letters, marks, digits, apostrophes), whitespace runs, or one other
// character. Concatenated, the tokens are always the original string.
const TOKEN = /\s+|[\p{L}\p{M}\p{N}_'’]+|[^\s\p{L}\p{M}\p{N}_'’]/gu;

export function tokenize(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

const isSpace = (token: string) => /^\s+$/.test(token);
const isWordChar = (c: string | undefined) =>
  c !== undefined && /[\p{L}\p{M}\p{N}_'’]/u.test(c);

/** One changed region: a[a0, a1) became b[b0, b1). */
export interface Hunk {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
  aTokens: string[];
  bTokens: string[];
}

// Above this many DP cells the changed middle is treated as one hunk: still
// correct (anchors inside it keep the user's text), just coarser.
const MAX_LCS_CELLS = 1_000_000;

function lcsPairs(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0 || (n + 1) * (m + 1) > MAX_LCS_CELLS) return [];
  const w = m + 1;
  const dp = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] =
        a[i] === b[j]
          ? dp[(i + 1) * w + j + 1] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}

const charClass = (c: string) => (/\s/.test(c) ? 1 : isWordChar(c) ? 2 : 3);

/** Whether a token boundary falls at `p` in `s`. */
function isBoundary(s: string, p: number): boolean {
  if (p <= 0 || p >= s.length) return true;
  const code = s.charCodeAt(p - 1);
  if (code >= 0xd800 && code <= 0xdbff) return false; // inside a surrogate pair
  const left = charClass(s[p - 1]);
  return left === 3 || left !== charClass(s[p]);
}

/**
 * Token-level diff of two strings, as hunks in character offsets. The common
 * prefix and suffix are skipped before tokenizing, so a recognition update
 * costs the size of what changed, not of the whole transcript.
 */
export function diff(a: string, b: string): Hunk[] {
  if (a === b) return [];
  let cp = 0;
  const maxPrefix = Math.min(a.length, b.length);
  while (cp < maxPrefix && a.charCodeAt(cp) === b.charCodeAt(cp)) cp++;
  while (cp > 0 && !(isBoundary(a, cp) && isBoundary(b, cp))) cp--;
  let cs = 0;
  const maxSuffix = Math.min(a.length, b.length) - cp;
  while (
    cs < maxSuffix &&
    a.charCodeAt(a.length - 1 - cs) === b.charCodeAt(b.length - 1 - cs)
  )
    cs++;
  while (
    cs > 0 &&
    !(isBoundary(a, a.length - cs) && isBoundary(b, b.length - cs))
  )
    cs--;

  const A = tokenize(a.slice(cp, a.length - cs));
  const B = tokenize(b.slice(cp, b.length - cs));
  let p = 0;
  while (p < A.length && p < B.length && A[p] === B[p]) p++;
  let s = 0;
  while (
    s < A.length - p &&
    s < B.length - p &&
    A[A.length - 1 - s] === B[B.length - 1 - s]
  ) {
    s++;
  }
  const am = A.slice(p, A.length - s);
  const bm = B.slice(p, B.length - s);
  let offset = cp;
  for (let k = 0; k < p; k++) offset += A[k].length;

  const hunks: Hunk[] = [];
  let ai = 0;
  let bi = 0;
  let ao = offset;
  let bo = offset;
  const len = (tokens: string[], from: number, to: number) => {
    let n = 0;
    for (let k = from; k < to; k++) n += tokens[k].length;
    return n;
  };
  const flush = (aTo: number, bTo: number) => {
    if (aTo > ai || bTo > bi) {
      const al = len(am, ai, aTo);
      const bl = len(bm, bi, bTo);
      hunks.push({
        a0: ao,
        a1: ao + al,
        b0: bo,
        b1: bo + bl,
        aTokens: am.slice(ai, aTo),
        bTokens: bm.slice(bi, bTo),
      });
      ao += al;
      bo += bl;
    }
  };
  for (const [i, j] of lcsPairs(am, bm)) {
    flush(i, j);
    ao += am[i].length;
    bo += bm[j].length;
    ai = i + 1;
    bi = j + 1;
  }
  flush(am.length, bm.length);
  return hunks;
}

/**
 * Where position `p` of the old text lands in the new one. `after` decides
 * which side of an insertion exactly at `p` it ends up on; a position inside
 * a replaced range goes to that range's start (`after` false) or end.
 */
export function mapPos(hunks: Hunk[], p: number, after: boolean): number {
  let delta = 0;
  for (const h of hunks) {
    if (h.a0 === h.a1) {
      if (p < h.a0 || (p === h.a0 && !after)) break;
      delta += h.b1 - h.b0;
      continue;
    }
    if (p <= h.a0) break;
    if (p >= h.a1) {
      delta += h.b1 - h.b0 - (h.a1 - h.a0);
      continue;
    }
    return after ? h.b1 : h.b0;
  }
  return p + delta;
}

const WORD = /[\p{L}\p{M}\p{N}_'’]+/gu;

function wordsFrom(s: string, from: number) {
  return [...s.slice(from).matchAll(WORD)].map((m) => ({
    norm: m[0].toLowerCase(),
    end: from + (m.index ?? 0) + m[0].length,
  }));
}

/**
 * Where `prefix` (the live text when the user cut it, by moving the caret or
 * editing) ends in the recognizer's revised text. Re-decoding rewrites
 * punctuation, case and words, so words are aligned ignoring case and
 * punctuation; prefix words the revision changed take as many of its words
 * ("os" -> "o teste": "o" stays before the cut). Punctuation stuck to the
 * last word stays before the cut.
 */
export function cutIndex(prefix: string, text: string): number {
  let at = prefix.length;
  if (!text.startsWith(prefix)) {
    let c = 0;
    while (c < prefix.length && prefix[c] === text[c]) c++;
    while (c > 0 && /\S/.test(prefix[c - 1])) c--;
    const a = wordsFrom(prefix, c);
    const b = wordsFrom(text, c);
    const pairs = lcsPairs(
      a.map((w) => w.norm),
      b.map((w) => w.norm),
    );
    const last = pairs[pairs.length - 1];
    const k = Math.min(
      b.length,
      last ? last[1] + a.length - last[0] : a.length,
    );
    at = k === 0 ? c : b[k - 1].end;
  }
  if (/\s$/.test(prefix)) {
    while (at < text.length && /\s/.test(text[at])) at++;
  } else if (at > 0 && /\S/.test(text[at - 1])) {
    while (at < text.length && /[^\s\p{L}\p{M}\p{N}_'’]/u.test(text[at])) at++;
  }
  return at;
}

/* ---------- composing the draft ------------------------------------------- */

interface Segment {
  /** Range in the draft. */
  d0: number;
  d1: number;
  /** Range in base: a base slice, or an override's anchor. */
  b0: number;
  b1: number;
  override?: number;
}

/**
 * The draft and where each part of it comes from. Spaces that recognition
 * puts right after a line break the user typed are not shown (speech after
 * a manual new paragraph starts the line cleanly).
 */
function layout(doc: Doc): { text: string; segments: Segment[] } {
  const { base, overrides } = doc;
  const segments: Segment[] = [];
  let text = "";
  let b = 0;
  // Nothing shown yet counts as a fresh line: speech never starts with spaces.
  let afterBreak = true;
  const pushBase = (to: number) => {
    let from = b;
    if (afterBreak) {
      while (from < to && (base[from] === " " || base[from] === "\t")) from++;
    }
    if (to > from) {
      segments.push({
        d0: text.length,
        d1: text.length + to - from,
        b0: from,
        b1: to,
      });
      text += base.slice(from, to);
      afterBreak = false;
    }
    b = to;
  };
  overrides.forEach((o, index) => {
    pushBase(o.start);
    segments.push({
      d0: text.length,
      d1: text.length + o.text.length,
      b0: o.start,
      b1: o.end,
      override: index,
    });
    text += o.text;
    b = o.end;
    afterBreak = o.text.endsWith("\n") || (o.text === "" && afterBreak);
  });
  pushBase(base.length);
  return { text, segments };
}

export function compose(doc: Doc): string {
  return layout(doc).text;
}

/**
 * Where base position `p` shows in the draft. Text inserted into base at `p`
 * shows after user text anchored at or before `p`, so this is that point.
 */
export function draftAt(doc: Doc, p: number): number {
  let d = 0;
  for (const seg of layout(doc).segments) {
    if (seg.b0 > p || (seg.b0 === p && seg.b1 > p)) break;
    d =
      seg.b1 <= p || seg.override !== undefined ? seg.d1 : seg.d0 + p - seg.b0;
  }
  return d;
}

/**
 * The base position for draft position `d`: where speech must be inserted to
 * show there. Inside or right after user text, that's the end of its anchor
 * (shortcut: speech can't land in the middle of text the user typed).
 */
export function baseAt(doc: Doc, d: number): number {
  let q: number | null = null;
  for (const seg of layout(doc).segments) {
    if (seg.d0 > d) break;
    if (d > seg.d1) continue;
    q =
      seg.override === undefined
        ? seg.b0 + d - seg.d0
        : d === seg.d0 && seg.d1 > seg.d0
          ? seg.b0
          : seg.b1;
  }
  return q ?? (d === 0 ? 0 : doc.base.length);
}

/* ---------- normalizing --------------------------------------------------- */

function normalize(base: string, overrides: Override[]): Override[] {
  const sorted = [...overrides].sort(
    (x, y) => x.start - y.start || x.end - y.end,
  );
  const out: Override[] = [];
  for (const o of sorted) {
    const last = out[out.length - 1];
    if (last && o.start <= last.end) {
      // Touching or overlapping anchors become one override, texts in order.
      out[out.length - 1] = {
        start: last.start,
        end: Math.max(last.end, o.end),
        text: last.text + o.text,
        origin: last.origin + o.origin,
      };
    } else {
      out.push({ ...o });
    }
  }
  // Never drop user text: clamp an anchor that ran past the end.
  return out.map((o) => ({
    ...o,
    start: Math.min(o.start, base.length),
    end: Math.min(o.end, base.length),
  }));
}

/* ---------- recognition updates ------------------------------------------ */

function overlaps(o: Override, h: Hunk): boolean {
  const oEmpty = o.start === o.end;
  const hEmpty = h.a0 === h.a1;
  if (oEmpty && hEmpty) return false; // same-spot insertions: user text first
  if (oEmpty) return h.a0 < o.start && o.start < h.a1;
  if (hEmpty) return o.start < h.a0 && h.a0 < o.end;
  return h.a0 < o.end && o.start < h.a1;
}

function touches(o: Override, h: Hunk): boolean {
  return overlaps(o, h) || h.a0 === o.end || h.a1 === o.start;
}

/** Length of the first (or last) `k` word tokens of `tokens`. */
function wordsLength(tokens: string[], k: number, fromEnd: boolean): number {
  const order = fromEnd ? [...tokens].reverse() : tokens;
  let length = 0;
  let words = 0;
  for (const token of order) {
    if (words === k) break;
    length += token.length;
    if (!isSpace(token)) words++;
  }
  return length;
}

const wordCount = (tokens: string[]) =>
  tokens.filter((t) => !isSpace(t)).length;

/**
 * The part of a hunk's new text that belongs to override `o`. A rewrite that
 * also carries new speech past the user's words must not be swallowed by
 * the user's text: an anchor that starts the hunk claims as many words as it
 * covered, counted from the front; one that ends it, from the back.
 */
function claim(o: Override, h: Hunk): [number, number] {
  if (h.a0 === h.a1 || h.bTokens.length === 0) {
    // An insertion inside the anchor belongs to it; so does a pure deletion.
    return h.a0 === h.a1 ? [h.b0, h.b1] : [h.b0, h.b0];
  }
  const startsBefore = o.start <= h.a0;
  const endsAfter = o.end >= h.a1;
  if (startsBefore && o.end > h.a1) {
    // The user's range continues after the rewrite, so the rewrite can't
    // carry speech that follows it: all of it belongs to the user's range.
    return [h.b0, h.b1];
  }
  // Old tokens the anchor covers.
  let pos = h.a0;
  let i0 = -1;
  let i1 = 0;
  h.aTokens.forEach((token, index) => {
    const t0 = pos;
    const t1 = pos + token.length;
    pos = t1;
    const covered =
      o.start === o.end
        ? t0 < o.start && o.start < t1
        : t0 < o.end && o.start < t1;
    if (covered) {
      if (i0 < 0) i0 = index;
      i1 = index + 1;
    }
  });
  if (i0 < 0) return [h.b0, h.b0];
  const k = Math.max(1, wordCount(h.aTokens.slice(i0, i1)));
  if (startsBefore) return [h.b0, h.b0 + wordsLength(h.bTokens, k, false)];
  if (endsAfter) return [h.b1 - wordsLength(h.bTokens, k, true), h.b1];
  // Strictly inside a rewritten range: proportional position.
  const n = h.aTokens.length;
  const m = h.bTokens.length;
  const j0 = Math.floor((i0 * m) / n);
  const j1 = Math.max(j0, Math.ceil((i1 * m) / n));
  const before = h.bTokens.slice(0, j0).join("").length;
  const within = h.bTokens.slice(j0, j1).join("").length;
  return o.start === o.end
    ? [h.b0 + before, h.b0 + before]
    : [h.b0 + before, h.b0 + before + within];
}

const boundary = (c: string | undefined) =>
  c === undefined || /[\s\p{P}]/u.test(c);

/** Moves one override through an old -> new base diff. */
function remap(o: Override, hunks: Hunk[], newBase: string): Override {
  const empty = o.start === o.end;
  const hit = hunks.filter((h) => overlaps(o, h));
  // An anchor edge on or inside a rewritten range is placed by `claim`.
  const inside = (p: number) => hit.some((h) => h.a0 <= p && p <= h.a1);
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  if (!inside(o.start)) start = mapPos(hunks, o.start, !empty);
  if (!inside(o.end)) end = empty ? start : mapPos(hunks, o.end, false);
  for (const h of hit) {
    const [c0, c1] = claim(o, h);
    start = Math.min(start, c0);
    end = Math.max(end, c1);
  }
  if (!Number.isFinite(start)) start = end;
  if (!Number.isFinite(end)) end = start;
  if (end < start) end = start;

  // Recognition catching up with the correction: the new text at the anchor
  // starts with exactly what the user wrote. Anchor to that text, so the
  // speech after it shows and later rewrites of it still lose to the user.
  if (
    o.text.trim() !== "" &&
    hunks.some((h) => touches(o, h)) &&
    newBase.startsWith(o.text, start) &&
    (boundary(newBase[start + o.text.length]) ||
      boundary(o.text[o.text.length - 1]))
  ) {
    end = start + o.text.length;
  }
  return { start, end, text: o.text, origin: o.origin };
}

/** The draft's overrides re-anchored onto a new recognition transcript. */
export function remapOverrides(
  oldBase: string,
  newBase: string,
  overrides: Override[],
  hunks: Hunk[] = diff(oldBase, newBase),
): Override[] {
  if (hunks.length === 0) return overrides;
  return normalize(
    newBase,
    overrides.map((o) => remap(o, hunks, newBase)),
  );
}

export function applyRecognition(doc: Doc, newBase: string): Doc {
  if (newBase === doc.base) return doc;
  return {
    base: newBase,
    overrides: remapOverrides(doc.base, newBase, doc.overrides),
  };
}

/* ---------- user edits ----------------------------------------------------- */

/**
 * The single replacement that turns `before` into `after`. The caret after the
 * edit pins where it happened, so typing "a" into "aa" is located correctly.
 */
export function locateEdit(
  before: string,
  after: string,
  caret: number,
): { from: number; to: number; text: string } | null {
  if (before === after) return null;
  const maxPrefix = Math.min(before.length, after.length, caret);
  let p = 0;
  while (p < maxPrefix && before[p] === after[p]) p++;
  const maxSuffix = Math.min(
    before.length - p,
    after.length - Math.max(p, caret),
  );
  let s = 0;
  while (
    s < maxSuffix &&
    before[before.length - 1 - s] === after[after.length - 1 - s]
  )
    s++;
  return {
    from: p,
    to: before.length - s,
    text: after.slice(p, after.length - s),
  };
}

/** Applies "replace draft[from, to) with text" as a user edit. */
export function applyUserEdit(
  doc: Doc,
  editFrom: number,
  editTo: number,
  editText: string,
): Doc {
  const { text: draft, segments } = layout(doc);
  // Changing letters inside a word takes over the whole word: recognition
  // rewrites words, so a correction anchored to half a word would be split
  // by the next revision ("Cl[oud]" -> "aude").
  const removed = draft.slice(editFrom, editTo);
  let from = editFrom;
  let to = editTo;
  if (
    isWordChar(draft[from - 1]) &&
    (isWordChar(removed[0]) || isWordChar(editText[0]))
  ) {
    while (from > 0 && isWordChar(draft[from - 1])) from--;
  }
  // Typing right before a word (a new word, not a change to it) stays its
  // own insertion, so speech can follow the caret right after it.
  const beforeWord = removed === "" && !isWordChar(draft[editFrom - 1]);
  if (
    !beforeWord &&
    isWordChar(draft[to]) &&
    (isWordChar(removed[removed.length - 1]) ||
      isWordChar(editText[editText.length - 1]))
  ) {
    while (to < draft.length && isWordChar(draft[to])) to++;
  }
  const text = draft.slice(from, editFrom) + editText + draft.slice(editTo, to);
  let r0 = from;
  let r1 = to;
  const joined = new Set<number>();
  for (const seg of segments) {
    if (seg.override !== undefined && seg.d0 <= to && seg.d1 >= from) {
      joined.add(seg.override);
      r0 = Math.min(r0, seg.d0);
      r1 = Math.max(r1, seg.d1);
    }
  }
  const toBase = (d: number, side: "start" | "end"): number => {
    for (const seg of segments) {
      if (seg.override !== undefined && joined.has(seg.override)) {
        if (side === "start" && d === seg.d0) return seg.b0;
        if (side === "end" && d === seg.d1) return seg.b1;
      }
    }
    const candidates = segments.filter(
      (seg) => seg.override === undefined && seg.d0 <= d && d <= seg.d1,
    );
    const seg =
      side === "start" ? candidates[candidates.length - 1] : candidates[0];
    if (seg) return seg.b0 + (d - seg.d0);
    // Between non-base parts (e.g. right after an override): use the nearest
    // anchor edge before `d`.
    let b = 0;
    for (const s of segments) if (s.d1 <= d) b = s.b1;
    return b;
  };
  let start = toBase(r0, "start");
  let end = Math.max(start, toBase(r1, "end"));
  const newText = draft.slice(r0, from) + text + draft.slice(to, r1);
  const rest = doc.overrides.filter(
    (o, index) =>
      !joined.has(index) &&
      !(o.start >= start && o.end <= end && o.start < end),
  );
  // Undoing a correction back to what recognition says hands the range back.
  const joinedList = doc.overrides.filter((_, index) => joined.has(index));
  const origin =
    joinedList.length === 1 &&
    joinedList[0].start === start &&
    joinedList[0].end === end
      ? joinedList[0].origin
      : doc.base.slice(start, end);
  const overrides =
    newText === doc.base.slice(start, end)
      ? rest
      : [...rest, { start, end, text: newText, origin }];
  return { base: doc.base, overrides: normalize(doc.base, overrides) };
}

/* ---------- selection ------------------------------------------------------ */

export interface Selection {
  start: number;
  end: number;
}

/**
 * Keeps the caret/selection on the same text when the draft changes under it.
 * A caret at the very end follows new speech; otherwise new text never pushes
 * into or past it.
 */
export function mapSelection(
  before: string,
  after: string,
  sel: Selection,
): Selection {
  if (before === after) return sel;
  if (sel.start === sel.end && sel.end === before.length) {
    return { start: after.length, end: after.length };
  }
  const hunks = diff(before, after);
  if (sel.start === sel.end) {
    const p = mapPos(hunks, sel.start, false);
    return { start: p, end: p };
  }
  const start = mapPos(hunks, sel.start, true);
  const end = Math.max(start, mapPos(hunks, sel.end, false));
  return { start, end };
}

/* ---------- learning data (phase 3 hook) ---------------------------------- */

export type EditKind = "replace" | "insert" | "delete";

/** One difference between what recognition produced and what the user kept. */
export interface CorrectionRecord {
  kind: EditKind;
  original: string;
  corrected: string;
  /** Recognized text right before/after the edit, for context. */
  before: string;
  after: string;
  /**
   * Small word-level fix vs. rewrite. A heuristic only: phase 3 decides what
   * is a recognition error and what is the user changing their mind.
   */
  likelyRecognitionFix: boolean;
}

const CONTEXT = 40;

export function corrections(doc: Doc): CorrectionRecord[] {
  const words = (s: string) => wordCount(tokenize(s));
  return doc.overrides.flatMap((o) => {
    const original = o.origin;
    if (original === o.text) return [];
    const kind: EditKind =
      original === "" ? "insert" : o.text === "" ? "delete" : "replace";
    return {
      kind,
      original,
      corrected: o.text,
      before: doc.base.slice(Math.max(0, o.start - CONTEXT), o.start),
      after: doc.base.slice(o.end, o.end + CONTEXT),
      likelyRecognitionFix:
        kind === "replace" &&
        words(original) <= 3 &&
        words(o.text) <= 4 &&
        o.text.trim() !== "",
    };
  });
}

/* ---------- learned terms ------------------------------------------------- */

/** A learned term in recognized text: a draft range and the term's index. */
export interface Mark {
  start: number;
  end: number;
  index: number;
}

const notWord = "[\\p{L}\\p{M}\\p{N}_'’]";

/**
 * Where `terms` show in recognized text, as whole words in any case. Text the
 * user wrote (an override) is never marked. Sorted, never overlapping; the
 * longer term wins.
 */
export function marks(doc: Doc, terms: string[]): Mark[] {
  const { text, segments } = layout(doc);
  const found: Mark[] = [];
  terms.forEach((term, index) => {
    const words = term.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return;
    const pattern = words
      .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join("\\s+");
    const re = new RegExp(`(?<!${notWord})${pattern}(?!${notWord})`, "giu");
    for (const seg of segments) {
      if (seg.override !== undefined) continue;
      for (const m of text.slice(seg.d0, seg.d1).matchAll(re)) {
        const start = seg.d0 + m.index;
        found.push({ start, end: start + m[0].length, index });
      }
    }
  });
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  let end = -1;
  return found.filter((m) => {
    if (m.start < end) return false;
    end = m.end;
    return true;
  });
}

/* ---------- editor history -------------------------------------------------- */

/**
 * Undo/redo over the user's edits only. Each entry is a set of overrides kept
 * in current base coordinates (re-anchored on every recognition update), so
 * undoing a correction never rolls back speech that arrived since.
 */
export interface History {
  undo: Override[][];
  redo: Override[][];
  lastKind: string | null;
  lastAt: number;
}

export const emptyHistory = (): History => ({
  undo: [],
  redo: [],
  lastKind: null,
  lastAt: 0,
});

const HISTORY_LIMIT = 200;
const COALESCE_MS = 1000;

/** Records the state before a user edit. Runs of typing coalesce into one step. */
export function recordEdit(
  history: History,
  before: Override[],
  kind: string,
  now: number,
): History {
  const coalesce =
    kind !== "other" &&
    kind === history.lastKind &&
    now - history.lastAt < COALESCE_MS;
  const undo = coalesce
    ? history.undo
    : [...history.undo, before].slice(-HISTORY_LIMIT);
  return { undo, redo: [], lastKind: kind, lastAt: now };
}

export function remapHistory(
  history: History,
  oldBase: string,
  newBase: string,
  hunks: Hunk[] = diff(oldBase, newBase),
): History {
  if (oldBase === newBase) return history;
  const move = (stack: Override[][]) =>
    stack.map((overrides) =>
      remapOverrides(oldBase, newBase, overrides, hunks),
    );
  return { ...history, undo: move(history.undo), redo: move(history.redo) };
}

export function undo(doc: Doc, history: History): [Doc, History] | null {
  const previous = history.undo[history.undo.length - 1];
  if (!previous) return null;
  return [
    { base: doc.base, overrides: previous },
    {
      undo: history.undo.slice(0, -1),
      redo: [...history.redo, doc.overrides],
      lastKind: null,
      lastAt: 0,
    },
  ];
}

export function redo(doc: Doc, history: History): [Doc, History] | null {
  const next = history.redo[history.redo.length - 1];
  if (!next) return null;
  return [
    { base: doc.base, overrides: next },
    {
      undo: [...history.undo, doc.overrides],
      redo: history.redo.slice(0, -1),
      lastKind: null,
      lastAt: 0,
    },
  ];
}
