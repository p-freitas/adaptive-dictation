// Run: bun src/composer/reconcile.test.ts
// Simulated recognition events against the Live Composer document model.
import assert from "node:assert/strict";
import {
  applyRecognition,
  applyUserEdit,
  compose,
  corrections,
  diff,
  emptyDoc,
  locateEdit,
  mapSelection,
  marks,
  type Doc,
} from "./reconcile";
import {
  beginSegment,
  draftOf,
  initialState,
  moveSpeech,
  onLiveText,
  onSegmentFinal,
  onUserInput,
  redo,
  speechPoint,
  undo,
  type ComposerState,
} from "./session";

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error(`FAIL: ${name}`);
    throw e;
  }
}

/** Replace the first occurrence of `find` in the draft, as a user would. */
function userReplace(
  s: ComposerState,
  find: string,
  replacement: string,
  nth = 0,
): ComposerState {
  const draft = draftOf(s);
  let at = -1;
  for (let i = 0; i <= nth; i++) at = draft.indexOf(find, at + 1);
  assert.ok(at >= 0, `"${find}" not in draft "${draft}"`);
  const next = draft.slice(0, at) + replacement + draft.slice(at + find.length);
  return onUserInput(s, next, at + replacement.length, Date.now());
}

function userInsertAt(
  s: ComposerState,
  at: number,
  text: string,
  now = Date.now(),
) {
  const draft = draftOf(s);
  return onUserInput(
    s,
    draft.slice(0, at) + text + draft.slice(at),
    at + text.length,
    now,
  );
}

const live = (s: ComposerState, text: string) =>
  onLiveText(s, s.liveStream!, text);

function start(stream = 1): ComposerState {
  return beginSegment(initialState(), stream);
}

// 1. Incremental transcription without manual edits.
test("incremental recognition flows into the draft", () => {
  let s = start();
  for (const t of [
    "Quero",
    "Quero que",
    "Quero que você",
    "Quero que você utilize o Cloud Code.",
  ]) {
    s = live(s, t);
    assert.equal(draftOf(s), t);
  }
  s = onSegmentFinal(s, 1, "Quero que você utilize o Cloud Code.");
  assert.equal(draftOf(s), "Quero que você utilize o Cloud Code.");
});

// 2 + 3. Correction during recording survives later model revisions.
test("a correction survives a rewrite of the same words", () => {
  let s = live(start(), "Quero que você utilize o Cloud Code");
  s = userReplace(s, "Cloud Code", "Claude Code");
  assert.equal(draftOf(s), "Quero que você utilize o Claude Code");
  s = live(s, "Quero que você utilize o Cloud Code.");
  assert.equal(draftOf(s), "Quero que você utilize o Claude Code.");
  s = live(s, "Quero que você utilize o cloud code. E depois");
  assert.equal(draftOf(s), "Quero que você utilize o Claude Code. E depois");
  s = live(
    s,
    "Queria que você utilizasse o Clode Coode. E depois rode os testes",
  );
  assert.equal(
    draftOf(s),
    "Queria que você utilizasse o Claude Code. E depois rode os testes",
  );
  s = onSegmentFinal(
    s,
    1,
    "Queria que você utilizasse o cloud code. E depois rode os testes.",
  );
  assert.equal(
    draftOf(s),
    "Queria que você utilizasse o Claude Code. E depois rode os testes.",
  );
});

test("a multi-word correction keeps speech that arrives with its rewrite", () => {
  let s = live(start(), "Quero que você utilize o Cloud Code");
  s = userReplace(s, "Cloud Code", "Claude Code");
  // The rewrite of the last corrected word and new speech in one update.
  s = live(s, "Quero que você utilize o cloud code. E depois");
  assert.equal(draftOf(s), "Quero que você utilize o Claude Code. E depois");
});

test("new speech in the same rewrite as a corrected word is not swallowed", () => {
  let s = live(start(), "abra o fire");
  s = userReplace(s, "fire", "Firecrawl");
  s = live(s, "abra o fair crawl e pesquise");
  // Known limit: the anchor claims one word ("fair") because the user
  // replaced one; "crawl" stays as recognized. No speech is lost.
  assert.equal(draftOf(s), "abra o Firecrawl crawl e pesquise");
});

test("recognition catching up with a correction keeps following speech", () => {
  let s = live(start(), "use o cloud");
  s = userReplace(s, "cloud", "Claude");
  s = live(s, "use o Claude Code agora");
  assert.equal(draftOf(s), "use o Claude Code agora");
  // Later rewrite of the agreed word still loses to the user.
  s = live(s, "use o cloud Code agora");
  assert.equal(draftOf(s), "use o Claude Code agora");
});

test("a typed suffix is not duplicated when recognition agrees", () => {
  let s = live(start(), "John");
  s = userInsertAt(s, 4, "!");
  s = live(s, "John! next");
  assert.equal(draftOf(s), "John! next");
});

// 4. Deleted words stay deleted.
test("deleted words are not reinserted", () => {
  let s = live(start(), "isso é tipo muito bom");
  s = userReplace(s, "tipo ", "");
  assert.equal(draftOf(s), "isso é muito bom");
  s = live(s, "isso é tipo muito bom mesmo");
  assert.equal(draftOf(s), "isso é muito bom mesmo");
  s = live(s, "isso é, tipo, muito bom mesmo");
  assert.ok(!draftOf(s).includes("tipo"), draftOf(s));
  assert.ok(draftOf(s).endsWith("muito bom mesmo"), draftOf(s));
});

// 5. Manual insertion in the middle of a sentence.
test("text inserted mid-sentence is kept in place", () => {
  let s = live(start(), "rode os testes agora");
  const at = draftOf(s).indexOf("testes");
  s = userInsertAt(s, at, "unitários e ");
  assert.equal(draftOf(s), "rode os unitários e testes agora");
  s = live(s, "rode os testes agora por favor");
  assert.equal(draftOf(s), "rode os unitários e testes agora por favor");
});

// 6. Paragraphs added during recording; new speech follows the break.
test("a line break at the end puts new speech on the new line", () => {
  let s = live(start(), "Primeiro parágrafo.");
  s = userInsertAt(s, draftOf(s).length, "\n\n");
  s = live(s, "Primeiro parágrafo. Segundo parágrafo");
  assert.equal(draftOf(s), "Primeiro parágrafo.\n\nSegundo parágrafo");
  s = live(s, "Primeiro parágrafo. Segundo parágrafo com mais texto.");
  assert.equal(
    draftOf(s),
    "Primeiro parágrafo.\n\nSegundo parágrafo com mais texto.",
  );
});

test("a line break in the middle survives revisions after it", () => {
  let s = live(start(), "um dois três quatro");
  s = userInsertAt(s, draftOf(s).indexOf("três"), "\n");
  assert.equal(draftOf(s), "um dois \ntrês quatro");
  s = live(s, "um dois três quatro cinco");
  assert.equal(draftOf(s), "um dois \ntrês quatro cinco");
});

// Speech goes where the caret is.
/** A user edit followed by speech continuing at the caret, as the window does. */
function userEditAt(s: ComposerState, at: number, text: string) {
  s = userInsertAt(s, at, text);
  return moveSpeech(s, at + text.length, true);
}

test("delete a word, speak again: the new word takes its place", () => {
  let s = live(start(), "eu gosto de café");
  s = userReplace(s, "gosto ", "");
  s = moveSpeech(s, 3, true);
  assert.equal(draftOf(s), "eu de café");
  s = live(s, "eu gosto de café adoro");
  assert.equal(draftOf(s), "eu adoro de café");
  assert.equal(speechPoint(s), "eu adoro ".length);
  s = onSegmentFinal(s, 1, "Eu gosto de café, adoro.");
  assert.equal(draftOf(s), "Eu adoro. de café,");
  // shortcut: "adoro." keeps the period it got at the sentence end; the
  // recognizer can't know the word moved.
});

test("new paragraph, typed text, then speech continues after it", () => {
  let s = live(start(), "Primeira frase.");
  s = userEditAt(s, 15, "\n");
  s = userEditAt(s, 16, "Nota:");
  s = live(s, "Primeira frase. lembrar do teste");
  assert.equal(draftOf(s), "Primeira frase.\nNota: lembrar do teste");
  assert.equal(speechPoint(s), draftOf(s).length);
});

test("Enter at the end: a revised last word stays above the break", () => {
  let s = live(start(), "vamos rodar os");
  s = userEditAt(s, draftOf(s).length, "\n");
  s = live(s, "vamos rodar o teste agora");
  assert.equal(draftOf(s), "vamos rodar o\nteste agora");
  s = live(s, "vamos rodar o teste agora. Depois");
  assert.equal(draftOf(s), "vamos rodar o\nteste agora. Depois");
});

test("a caret moved mid-text gets the speech, then the end again", () => {
  let s = live(start(), "rode os testes");
  s = moveSpeech(s, draftOf(s).indexOf("testes"));
  s = live(s, "rode os testes unitários");
  assert.equal(draftOf(s), "rode os unitários testes");
  assert.equal(speechPoint(s), "rode os unitários ".length);
  s = moveSpeech(s, draftOf(s).length);
  s = live(s, "rode os testes unitários agora");
  assert.equal(draftOf(s), "rode os unitários testes agora");
  // Revising a word already placed mid-text keeps it there.
  s = live(s, "rode os testes unitárias agora");
  assert.equal(draftOf(s), "rode os unitárias testes agora");
});

test("re-decoded punctuation doesn't pull new speech across a cut", () => {
  // Chunked previews re-decode the open audio every second: "manhã."
  // becomes "manhã, fechei." while "fechei" belongs at the caret.
  let s = live(start(), "Eu abri a porta pela manhã");
  s = userReplace(s, "abri ", "");
  s = moveSpeech(s, 3, true);
  s = live(s, "Eu abri a porta pela manhã.");
  assert.equal(draftOf(s), "Eu a porta pela manhã.");
  s = live(s, "Eu abri a porta pela manhã, fechei.");
  assert.equal(draftOf(s), "Eu fechei. a porta pela manhã,");
  s = live(s, "Eu abri a porta pela manhãFechei.");
  assert.equal(draftOf(s), "Eu Fechei. a porta pela manhã");
  s = onSegmentFinal(s, 1, "Eu abri a porta pela manhã. Fechei.");
  assert.equal(draftOf(s), "Eu Fechei. a porta pela manhã.");
});

test("double-click a word, delete it, speak: no doubled text", () => {
  // The double-click's first click lands mid-word and cuts there; the
  // delete then moves the empty insertion point into the next piece.
  let s = live(start(), "Eu abri a porta pela manhã");
  s = moveSpeech(s, 5); // "Eu ab|ri"
  s = userReplace(s, "abri", "");
  s = moveSpeech(s, 3, true);
  s = live(s, "Eu abri a porta pela manhã.");
  s = live(s, "Eu abri a porta pela manhã. Fechei.");
  assert.equal(draftOf(s), "Eu Fechei. a porta pela manhã.");
});

test("a cut while the preview was only punctuation keeps nothing of it", () => {
  let s = live(start(), ".");
  s = moveSpeech(s, 0);
  s = live(s, "O layout do botão");
  assert.equal(draftOf(s), "O layout do botão");
});

test("a caret at the start puts speech first", () => {
  let s = live(start(), "rode os testes");
  s = moveSpeech(s, 0);
  s = live(s, "rode os testes agora");
  assert.equal(draftOf(s), "agora rode os testes");
});

test("resuming puts the next segment at the caret", () => {
  let s = live(start(1), "um três");
  s = onSegmentFinal(s, 1, "um três");
  s = beginSegment(s, 2, 3);
  s = onLiveText(s, 2, "dois");
  assert.equal(draftOf(s), "um dois três");
});

// 7 + 8. Selection and caret follow their text.
test("a selection keeps covering the same words during an update", () => {
  const before = "selecione esta palavra e continue";
  const sel = { start: 15, end: 22 }; // "palavra"
  assert.equal(before.slice(sel.start, sel.end), "palavra");
  const after = "Selecione esta palavra e continue falando";
  const mapped = mapSelection(before, after, sel);
  assert.equal(after.slice(mapped.start, mapped.end), "palavra");
});

test("caret mid-text stays put; caret at the end follows speech", () => {
  const before = "abc def";
  assert.deepEqual(mapSelection(before, "abc def ghi", { start: 3, end: 3 }), {
    start: 3,
    end: 3,
  });
  assert.deepEqual(mapSelection(before, "abc def ghi", { start: 7, end: 7 }), {
    start: 11,
    end: 11,
  });
  const shifted = mapSelection("abc def", "xyz abc def", { start: 4, end: 4 });
  assert.equal(shifted.start, 8);
});

// 9. Undo and redo.
test("undo and redo affect only user edits", () => {
  let s = live(start(), "teste do cloud");
  s = userReplace(s, "cloud", "Claude");
  s = live(s, "teste do cloud e mais fala");
  assert.equal(draftOf(s), "teste do Claude e mais fala");
  s = undo(s);
  assert.equal(draftOf(s), "teste do cloud e mais fala");
  s = live(s, "teste do cloud e mais fala ainda");
  s = redo(s);
  assert.equal(draftOf(s), "teste do Claude e mais fala ainda");
});

test("typing coalesces into one undo step", () => {
  let s = live(start(), "a");
  const t0 = 1_000_000;
  s = userInsertAt(s, 1, "b", t0);
  s = userInsertAt(s, 2, "c", t0 + 100);
  s = userInsertAt(s, 3, "d", t0 + 200);
  assert.equal(draftOf(s), "abcd");
  s = undo(s);
  assert.equal(draftOf(s), "a");
});

// 10. Pause and resume: each recording is a segment.
test("pause/resume appends the next segment and ignores the old stream", () => {
  let s = live(start(1), "primeira parte");
  s = onSegmentFinal(s, 1, "Primeira parte.");
  s = beginSegment(s, 2);
  s = onLiveText(s, 1, "evento atrasado"); // stale stream
  assert.equal(draftOf(s), "Primeira parte.");
  s = onLiveText(s, 2, "segunda parte");
  assert.equal(draftOf(s), "Primeira parte. segunda parte");
});

// 11. Finishing with a pending last segment.
test("the final result replaces the tentative tail", () => {
  let s = live(start(), "frase final com tentati");
  s = userReplace(s, "frase", "Frase");
  s = onSegmentFinal(s, 1, "frase final com tentativa.");
  assert.equal(draftOf(s), "Frase final com tentativa.");
});

// 12. Cancellation is a window action; the model just resets.
test("a fresh state after cancel ignores the cancelled stream", () => {
  let s = initialState();
  s = onLiveText(s, 7, "late");
  assert.equal(draftOf(s), "");
});

// 13. Late events from earlier sessions/streams.
test("events for closed or unknown streams are ignored", () => {
  let s = live(start(3), "agora");
  s = onSegmentFinal(s, 3, "Agora.");
  const before = draftOf(s);
  s = onLiveText(s, 3, "Agora. eco atrasado");
  s = onSegmentFinal(s, 3, "outro final");
  s = onLiveText(s, 2, "sessão antiga");
  assert.equal(draftOf(s), before);
});

// 14. Engine failure keeps what was shown.
test("a failed segment keeps the live text", () => {
  let s = live(start(), "texto já mostrado");
  s = userReplace(s, "texto", "Texto");
  s = onSegmentFinal(s, 1, null);
  assert.equal(draftOf(s), "Texto já mostrado");
  s = beginSegment(s, 2);
  s = onLiveText(s, 2, "continua");
  assert.equal(draftOf(s), "Texto já mostrado continua");
});

// 16. Long sessions: state stays proportional to the text, updates stay cheap.
test("long session: bounded state and fast updates", () => {
  let s = start(1);
  const sentence = "Esta é uma frase de teste com o Claude Code e o GitHub. ";
  let committed = "";
  let stream = 1;
  const t0 = performance.now();
  for (let i = 0; i < 2000; i++) {
    if (i % 400 === 399) {
      s = onSegmentFinal(s, stream, committed);
      stream++;
      s = beginSegment(s, stream);
      committed = "";
    }
    committed += sentence;
    s = onLiveText(s, stream, committed + "tentati");
    if (i % 100 === 0) s = userInsertAt(s, draftOf(s).length, "\n", 1000 * i);
  }
  const elapsed = performance.now() - t0;
  assert.ok(
    s.doc.overrides.length <= 21,
    `overrides: ${s.doc.overrides.length}`,
  );
  assert.ok(s.closed.length <= 32);
  assert.ok(s.history.undo.length <= 200);
  // ~114 KB of text by the end; each update must stay well under a frame.
  console.log(`long session: 2000 updates in ${elapsed.toFixed(0)}ms`);
  assert.ok(elapsed < 4000, `2000 updates took ${elapsed.toFixed(0)}ms`);
  assert.equal(draftOf(s).split("\n").length, 21);
});

// Building blocks.
test("diff is token based and exact", () => {
  const h = diff("o gato correu", "o rato correu");
  assert.equal(h.length, 1);
  assert.deepEqual([h[0].a0, h[0].a1, h[0].b0, h[0].b1], [2, 6, 2, 6]);
});

test("locateEdit uses the caret to place repeated characters", () => {
  assert.deepEqual(locateEdit("aa", "aaa", 1), { from: 1, to: 1, text: "a" });
  assert.deepEqual(locateEdit("abc", "ac", 1), { from: 1, to: 2, text: "" });
});

test("unicode text keeps offsets", () => {
  let doc: Doc = applyRecognition(emptyDoc(), "você está ótimo 🎉 sim");
  const at = compose(doc).indexOf("ótimo");
  doc = applyUserEdit(doc, at, at + 5, "excelente");
  doc = applyRecognition(doc, "você está ótimo 🎉 sim, obrigado");
  assert.equal(compose(doc), "você está excelente 🎉 sim, obrigado");
});

test("reverting a correction hands the words back to recognition", () => {
  let s = live(start(), "um erro aqui");
  s = userReplace(s, "erro", "acerto");
  s = userReplace(s, "acerto", "erro");
  assert.equal(s.doc.overrides.length, 0);
  s = live(s, "um erro corrigido aqui");
  assert.equal(draftOf(s), "um erro corrigido aqui");
});

test("corrections expose original vs corrected for learning", () => {
  let s = live(start(), "abra o Guit Hub e o Open Bote");
  s = userReplace(s, "Guit Hub", "GitHub");
  s = userReplace(s, "Open Bote", "OpenBot");
  s = live(s, "abra o GitHub e o Open Bote agora");
  const records = corrections(s.doc);
  assert.deepEqual(
    records.map((r) => [
      r.original,
      r.corrected,
      r.kind,
      r.likelyRecognitionFix,
    ]),
    [
      ["Guit Hub", "GitHub", "replace", true],
      ["Open Bote", "OpenBot", "replace", true],
    ],
  );
});

test("learned terms are marked in recognized text only", () => {
  let s = live(start(), "uso o Claude Code e o claude code, não o Claudette");
  const terms = ["Claude", "Claude Code"];
  const shown = (st: ComposerState) =>
    marks(st.doc, terms).map((m) => [
      draftOf(st).slice(m.start, m.end),
      terms[m.index],
    ]);
  // The longer term wins; any case; whole words only.
  assert.deepEqual(shown(s), [
    ["Claude Code", "Claude Code"],
    ["claude code", "Claude Code"],
  ]);
  // Text the user changed is theirs: no mark, even if it spells the term.
  s = userReplace(s, "claude code", "Claude Code");
  assert.deepEqual(shown(s), [["Claude Code", "Claude Code"]]);
  assert.deepEqual(marks(s.doc, []), []);
});

console.log(`composer: ${passed} tests passed`);
