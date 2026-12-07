import { test, expect, type Page } from "@playwright/test";

// The Live Composer window in a browser, with Tauri's IPC replaced by a fake:
// recognition arrives as simulated events, commands are recorded. Real DOM
// editing (typing, selection, Enter, shortcuts) against the real component.
// It can't cover the microphone, the model or pasting into another app.

const fakeTauri = () => {
  type Handler = (e: { event: string; id: number; payload: unknown }) => void;
  const callbacks = new Map<number, Handler>();
  const listeners = new Map<string, number[]>();
  const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
  const failures = new Map<string, string>();
  let nextId = 1;
  let nextStream = 2;
  const w = window as unknown as Record<string, unknown>;

  w.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "composer" },
      currentWebview: { windowLabel: "composer", label: "composer" },
    },
    transformCallback(cb: Handler) {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    unregisterCallback(id: number) {
      callbacks.delete(id);
    },
    async invoke(cmd: string, args: Record<string, unknown> = {}) {
      calls.push({ cmd, args });
      if (cmd === "plugin:event|listen") {
        const event = args.event as string;
        listeners.set(event, [
          ...(listeners.get(event) ?? []),
          args.handler as number,
        ]);
        return args.handler;
      }
      if (cmd.startsWith("plugin:")) return null;
      if (failures.has(cmd)) throw failures.get(cmd);
      switch (cmd) {
        case "composer_snapshot":
          return {
            session: 1,
            stream: 1,
            recording: true,
            target: "Bloco de notas",
            language: "pt",
            model: "Whisper Large v3 Turbo",
            preview: "chunked",
            show_controls: w.__showControls === true,
            learned: w.__learned ?? [],
          };
        case "learning_check":
          return w.__learnCheck ?? null;
        case "composer_resume":
          return nextStream++;
        case "get_app_settings":
          return { theme: "light" };
        default:
          return null;
      }
    },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    // React StrictMode mounts twice: a removed listener must stop receiving.
    unregisterListener(event: string, id: number) {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((h) => h !== id),
      );
    },
  };
  w.__test = {
    calls,
    failures,
    emit(event: string, payload: unknown) {
      for (const id of listeners.get(event) ?? []) {
        callbacks.get(id)?.({ event, id, payload });
      }
    },
  };
};

const editor = (page: Page) => page.getByRole("textbox");

async function emit(page: Page, event: string, payload: unknown) {
  await page.evaluate(([e, p]) => (window as any).__test.emit(e, p), [
    event,
    payload,
  ] as const);
}

async function live(
  page: Page,
  stream: number,
  committed: string,
  tentative = "",
) {
  await emit(page, "stream-text-event", { stream, committed, tentative });
}

async function calls(page: Page, cmd: string) {
  return page.evaluate(
    (c) =>
      (window as any).__test.calls.filter((x: { cmd: string }) => x.cmd === c),
    cmd,
  );
}

async function select(page: Page, text: string) {
  await editor(page).evaluate((ta: HTMLTextAreaElement, t) => {
    ta.focus();
    const at = ta.value.indexOf(t);
    ta.setSelectionRange(at, at + t.length);
  }, text);
}

const caret = (page: Page) =>
  editor(page).evaluate((ta: HTMLTextAreaElement) => [
    ta.selectionStart,
    ta.selectionEnd,
  ]);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(fakeTauri);
  await page.goto("/src/composer/index.html");
  await expect(editor(page)).toBeVisible();
  // The snapshot reports stream 1 recording.
  await expect(page.getByRole("status")).toHaveText(/listening|ouvindo/i);
});

async function withControls(page: Page) {
  await page.addInitScript(() => {
    (window as any).__showControls = true;
  });
  await page.reload();
  await expect(
    page.getByRole("button", { name: /pause|pausar/i }),
  ).toBeVisible();
}

test("compact by default: only the close button", async ({ page }) => {
  await expect(page.getByRole("button")).toHaveCount(1);
});

test("the shortcut again stops, then inserts without another key", async ({
  page,
}) => {
  await live(page, 1, "mensagem pronta");
  await emit(page, "composer-event", {
    session: 1,
    kind: "toggle",
    stream: null,
    text: null,
    error: null,
  });
  await expect.poll(() => calls(page, "composer_pause")).toHaveLength(1);
  expect(await calls(page, "composer_insert")).toHaveLength(0);
  await emit(page, "composer-event", {
    session: 1,
    kind: "segment_final",
    stream: 1,
    text: "Mensagem pronta.",
    error: null,
  });
  await expect.poll(() => calls(page, "composer_insert")).toHaveLength(1);
  const [insert] = await calls(page, "composer_insert");
  expect(insert.args.text).toBe("Mensagem pronta.");
});

test("the shortcut again with nothing said just closes", async ({ page }) => {
  await emit(page, "composer-event", {
    session: 1,
    kind: "toggle",
    stream: null,
    text: null,
    error: null,
  });
  await emit(page, "composer-event", {
    session: 1,
    kind: "segment_final",
    stream: 1,
    text: "",
    error: null,
  });
  await expect.poll(() => calls(page, "composer_cancel")).toHaveLength(1);
  expect(await calls(page, "composer_insert")).toHaveLength(0);
});

test("edits survive recognition updates, Enter adds a line, Ctrl+Enter stops then inserts", async ({
  page,
}) => {
  await live(page, 1, "Quero que você utilize o Cloud", " Code");
  await expect(editor(page)).toHaveValue("Quero que você utilize o Cloud Code");

  // Correct the words while recording continues.
  await select(page, "Cloud Code");
  await page.keyboard.type("Claude Code");
  await expect(editor(page)).toHaveValue(
    "Quero que você utilize o Claude Code",
  );

  // The model revises the same words and keeps going. The caret was at the
  // very end, so it follows the new speech.
  await live(page, 1, "Quero que você utilize o cloud code.", " E depois");
  const value = "Quero que você utilize o Claude Code. E depois";
  await expect(editor(page)).toHaveValue(value);
  expect(await caret(page)).toEqual([value.length, value.length]);

  // A caret in the middle stays on its text while speech is revised.
  await editor(page).evaluate((ta: HTMLTextAreaElement) =>
    ta.setSelectionRange(5, 5),
  );
  await live(page, 1, "Quero que você utilize o cloud code. E depois,");
  await expect(editor(page)).toHaveValue(value + ",");
  expect(await caret(page)).toEqual([5, 5]);
  await live(page, 1, "Quero que você utilize o cloud code. E depois");

  // Enter is a line break, not a stop.
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await live(
    page,
    1,
    "Quero que você utilize o cloud code. E depois rode os testes",
  );
  await expect(editor(page)).toHaveValue(
    "Quero que você utilize o Claude Code. E depois\nrode os testes",
  );
  expect(await calls(page, "composer_pause")).toHaveLength(0);

  // Undo removes the line break only; redo brings it back.
  await page.keyboard.press("Control+z");
  await expect(editor(page)).toHaveValue(
    "Quero que você utilize o Claude Code. E depois rode os testes",
  );
  await page.keyboard.press("Control+y");
  await expect(editor(page)).toHaveValue(
    "Quero que você utilize o Claude Code. E depois\nrode os testes",
  );

  // Ctrl+Enter while recording: stop and review.
  await page.keyboard.press("Control+Enter");
  expect(await calls(page, "composer_pause")).toHaveLength(1);
  await emit(page, "composer-event", {
    session: 1,
    kind: "segment_final",
    stream: 1,
    text: "Quero que você utilize o cloud code. E depois rode os testes.",
    error: null,
  });
  await expect(editor(page)).toHaveValue(
    "Quero que você utilize o Claude Code. E depois\nrode os testes.",
  );
  // A late live event from the finished stream changes nothing.
  await live(page, 1, "eco atrasado");
  await expect(editor(page)).toHaveValue(
    "Quero que você utilize o Claude Code. E depois\nrode os testes.",
  );

  // Ctrl+Enter in review: insert, with the corrections for learning.
  await page.keyboard.press("Control+Enter");
  const inserts = await calls(page, "composer_insert");
  expect(inserts).toHaveLength(1);
  expect(inserts[0].args.text).toBe(
    "Quero que você utilize o Claude Code. E depois\nrode os testes.",
  );
  expect(inserts[0].args.corrections).toContainEqual(
    expect.objectContaining({
      original: "Cloud Code",
      corrected: "Claude Code",
      kind: "replace",
    }),
  );
});

test("pause and resume continue the same text in a new segment", async ({
  page,
}) => {
  await withControls(page);
  await live(page, 1, "primeira parte");
  await page.getByRole("button", { name: /pause|pausar/i }).click();
  await emit(page, "composer-event", {
    session: 1,
    kind: "segment_final",
    stream: 1,
    text: "Primeira parte.",
    error: null,
  });
  await page.getByRole("button", { name: /resume|retomar/i }).click();
  expect(await calls(page, "composer_resume")).toHaveLength(1);
  await emit(page, "composer-event", {
    session: 1,
    kind: "segment_started",
    stream: 2,
    text: null,
    error: null,
  });
  await live(page, 2, "segunda parte");
  await expect(editor(page)).toHaveValue("Primeira parte. segunda parte");
});

test("Escape closes at once, even with text", async ({ page }) => {
  await live(page, 1, "texto importante");
  await editor(page).focus();
  await page.keyboard.press("Escape");
  await expect.poll(() => calls(page, "composer_cancel")).toHaveLength(1);
});

test("the × closes at once, even with text", async ({ page }) => {
  await live(page, 1, "texto importante");
  await page.getByRole("button", { name: /cancel|cancelar/i }).click();
  await expect.poll(() => calls(page, "composer_cancel")).toHaveLength(1);
});

test("speech goes where the caret is", async ({ page }) => {
  await live(page, 1, "rode os testes");
  await editor(page).focus();
  await page.keyboard.press("Control+Home");
  await live(page, 1, "rode os testes agora");
  await expect(editor(page)).toHaveValue("agora rode os testes");
  expect(await caret(page)).toEqual([6, 6]);
  // Typing there keeps speech after what was typed.
  await page.keyboard.type("e ");
  await live(page, 1, "rode os testes agora depois");
  await expect(editor(page)).toHaveValue("agora e depois rode os testes");
  // Back to the end: speech continues there.
  await page.keyboard.press("Control+End");
  await live(page, 1, "rode os testes agora depois fim");
  await expect(editor(page)).toHaveValue("agora e depois rode os testes fim");
});

test("a failed insert keeps the text and explains why", async ({ page }) => {
  await page.evaluate(() =>
    (window as any).__test.failures.set("composer_insert", "target_closed"),
  );
  await live(page, 1, "não perca isto");
  await editor(page).focus();
  await page.keyboard.press("Control+Enter");
  await emit(page, "composer-event", {
    session: 1,
    kind: "segment_final",
    stream: 1,
    text: "Não perca isto.",
    error: null,
  });
  await page.keyboard.press("Control+Enter");
  await expect(
    page.getByText(/original window was closed|janela original foi fechada/i),
  ).toBeVisible();
  await expect(editor(page)).toHaveValue("Não perca isto.");
});

test("a failed segment keeps what was already shown", async ({ page }) => {
  await live(page, 1, "texto já visto");
  await editor(page).focus();
  await page.keyboard.press("Control+Enter");
  await emit(page, "composer-event", {
    session: 1,
    kind: "segment_final",
    stream: 1,
    text: null,
    error: "transcription_failed",
  });
  await expect(editor(page)).toHaveValue("texto já visto");
  await expect(
    page.getByText(/transcription failed|transcrição falhou/i),
  ).toBeVisible();
});

test("events from an earlier session are ignored", async ({ page }) => {
  await live(page, 1, "sessão atual");
  await emit(page, "composer-event", {
    session: 0,
    kind: "segment_final",
    stream: 1,
    text: "outra sessão",
    error: null,
  });
  await live(page, 7, "stream desconhecido");
  await expect(editor(page)).toHaveValue("sessão atual");
});

/* ---------- learning ------------------------------------------------------- */

const learnedItem = (original: string, corrected: string, level: string) => ({
  id: 1,
  original,
  corrected,
  times: 2,
  sessions: 2,
  streak: 2,
  negatives: 0,
  level,
  model: "m",
  language: "pt",
  first_seen: 0,
  last_seen: 0,
});

async function withLearned(
  page: Page,
  items: unknown[],
  check: string | null = null,
) {
  await page.addInitScript(
    ([items, check]) => {
      (window as any).__learned = items;
      (window as any).__learnCheck = check;
    },
    [items, check] as const,
  );
  await page.reload();
  await expect(page.getByRole("status")).toHaveText(/listening|ouvindo/i);
}

const learnedMarks = (page: Page) => page.locator(".composer-learned");

test("learned words get a dotted underline aligned with the text", async ({
  page,
}) => {
  // About the size of the real window, so the text wraps and scrolls.
  await page.setViewportSize({ width: 460, height: 160 });
  await withLearned(page, [learnedItem("cloud code", "Claude Code", "active")]);
  const filler = "uma frase longa que quebra a linha várias vezes ".repeat(6);
  await live(page, 1, `${filler}\n\nabra o Claude Code\n${filler}Claude Code`);
  await expect(learnedMarks(page)).toHaveCount(2);
  await expect(learnedMarks(page).first()).toHaveText("Claude Code");

  const geometry = () =>
    page.evaluate(() => {
      const ta = document.querySelector("textarea")!;
      const back = document.querySelector(".composer-backdrop")!;
      const top = back.getBoundingClientRect().top;
      return {
        widths: [ta.clientWidth, back.clientWidth],
        heights: [ta.scrollHeight, back.scrollHeight],
        scroll: [ta.scrollTop, back.scrollTop],
        // Each mark's line offset from the top of the text, in pixels.
        lines: [...document.querySelectorAll(".composer-learned")].map(
          (m) => m.getBoundingClientRect().top - top + back.scrollTop,
        ),
      };
    });

  // Same width (scrollbar included) and same wrapping: same height.
  let g = await geometry();
  expect(g.widths[0]).toBe(g.widths[1]);
  expect(g.heights[0]).toBe(g.heights[1]);
  expect(g.heights[0]).toBeGreaterThan(
    await editor(page).evaluate((ta: HTMLTextAreaElement) => ta.clientHeight),
  );
  // Marks sit on the 20px line grid of the editor (2px top padding). A font
  // whose inline box is taller than the line starts a mark a pixel or two
  // above it, so measure the distance to the nearest grid line.
  for (const y of g.lines) {
    const off = (((y - 2) % 20) + 20) % 20;
    expect(Math.min(off, 20 - off)).toBeLessThan(4);
  }

  // Scrolling the editor scrolls the marks with it.
  await editor(page).evaluate((ta: HTMLTextAreaElement) => {
    ta.scrollTop = 60;
  });
  await expect.poll(async () => (await geometry()).scroll[1]).toBe(60);
  g = await geometry();
  expect(g.scroll[0]).toBe(g.scroll[1]);
});

test("editing a learned word takes its mark away", async ({ page }) => {
  await withLearned(page, [learnedItem("cloud", "Claude", "hint")]);
  await live(page, 1, "pergunte ao Claude agora");
  await expect(learnedMarks(page)).toHaveCount(1);
  await select(page, "Claude");
  await page.keyboard.type("Claudia");
  await expect(editor(page)).toHaveValue("pergunte ao Claudia agora");
  await expect(learnedMarks(page)).toHaveCount(0);
});

test("the caret on a learned word says what recognition heard", async ({
  page,
}) => {
  await withLearned(page, [
    learnedItem("cloud code", "Claude Code", "active"),
    learnedItem("guit hub", "GitHub", "hint"),
  ]);
  await live(page, 1, "use o Claude Code e o GitHub");
  const caretAt = async (text: string) => {
    await editor(page).evaluate((ta: HTMLTextAreaElement, t) => {
      ta.focus();
      const at = ta.value.indexOf(t) + 1;
      ta.setSelectionRange(at, at);
    }, text);
    await page.keyboard.press("ArrowRight");
  };
  await caretAt("Claude");
  await expect(page.getByRole("status")).toHaveText(
    /(learned|aprendido) · (was|era) “cloud code”/i,
  );
  await caretAt("GitHub");
  await expect(page.getByRole("status")).toHaveText(/^(learned|aprendido)$/i);
  await caretAt("use");
  await expect(page.getByRole("status")).toHaveText(/listening|ouvindo/i);
});

test("a recognition fix says it will be learned on insert", async ({
  page,
}) => {
  // Rust widens the changed word to the name it belongs to.
  await withLearned(page, [], "Claude Code");
  await live(page, 1, "quero usar o Cloud Code hoje");
  // A double-click fixes one word of the name.
  await select(page, "Cloud");
  await page.keyboard.type("Claude");
  await expect(page.getByRole("status")).toHaveText(
    /(learns on insert|aprende ao inserir): Claude Code/i,
  );
  // The check runs once typing settles, on the edit as it ended up.
  const check = (await calls(page, "learning_check")).at(-1);
  expect(check.args.record).toMatchObject({
    original: "Cloud",
    corrected: "Claude",
    after: " Code hoje",
  });
});

test("clicking a learned word offers to undo it, and inserting un-learns it", async ({
  page,
}) => {
  await withLearned(page, [learnedItem("cloud code", "Claude Code", "active")]);
  await live(page, 1, "use o Claude Code agora");
  await expect(learnedMarks(page)).toHaveCount(1);

  // Click the word itself: the editor is on top of its underline.
  const word = (await learnedMarks(page).boundingBox())!;
  await page.mouse.click(word.x + word.width / 2, word.y + word.height / 2);
  const tip = page.locator(".composer-tip");
  await expect(tip).toHaveText("cloud code");
  const box = (await tip.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(word.y);

  // Undo puts back what was heard, with the word's capitals; no mark left.
  await page.getByRole("button", { name: /change back|voltar para/i }).click();
  await expect(editor(page)).toHaveValue("use o Cloud Code agora");
  await expect(tip).toHaveCount(0);
  await expect(learnedMarks(page)).toHaveCount(0);

  // Inserting reports it as the user's change, which Rust counts against
  // the learned item.
  await emit(page, "composer-event", {
    session: 1,
    kind: "toggle",
    stream: null,
    text: null,
    error: null,
  });
  await emit(page, "composer-event", {
    session: 1,
    kind: "segment_final",
    stream: 1,
    text: "use o Claude Code agora",
    error: null,
  });
  await expect.poll(() => calls(page, "composer_insert")).toHaveLength(1);
  const [insert] = await calls(page, "composer_insert");
  expect(insert.args.text).toBe("use o Cloud Code agora");
  expect(insert.args.corrections).toMatchObject([
    { original: "Claude Code", corrected: "Cloud Code" },
  ]);
});

test("the undo tip closes on the next key", async ({ page }) => {
  await withLearned(page, [learnedItem("guit hub", "GitHub", "hint")]);
  await live(page, 1, "abra o GitHub agora");
  const word = (await learnedMarks(page).boundingBox())!;
  await page.mouse.click(word.x + word.width / 2, word.y + word.height / 2);
  await expect(page.locator(".composer-tip")).toHaveText("guit hub");
  await page.keyboard.press("End");
  await expect(page.locator(".composer-tip")).toHaveCount(0);
});
