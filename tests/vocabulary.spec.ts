import { test, expect, type Page } from "@playwright/test";

// Settings → Vocabulary against a fake Tauri IPC that keeps the user's own
// words (settings.custom_words) and the learned items, like the real app.

const fakeTauri = () => {
  type Item = Record<string, unknown> & { id: number };
  const w = window as unknown as Record<string, any>;
  const settings: Record<string, unknown> = {
    custom_words: ["Handy"],
    learn_from_corrections: true,
    app_language: "en",
  };
  const items: Item[] = [
    {
      id: 1,
      original: "cloud code",
      corrected: "Claude Code",
      times: 2,
      sessions: 2,
      streak: 2,
      negatives: 0,
      level: "active",
      model: "m",
      language: "pt",
      first_seen: 0,
      last_seen: 0,
    },
  ];
  let nextId = 2;
  w.__state = { settings, items };
  w.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { windowLabel: "main", label: "main" },
    },
    transformCallback: () => 0,
    unregisterCallback: () => {},
    async invoke(cmd: string, args: Record<string, any> = {}) {
      switch (cmd) {
        case "get_app_settings":
        case "get_default_settings":
          return { ...settings };
        case "update_custom_words":
          settings.custom_words = args.words;
          return null;
        case "learning_items":
          return items.map((i) => ({ ...i }));
        case "learning_add": {
          const original = args.original.toLowerCase();
          if (
            items.some(
              (i) => i.original === original && i.corrected === args.corrected,
            )
          )
            return null;
          items.push({
            ...items[0],
            id: nextId++,
            original,
            corrected: args.corrected,
            sessions: 0,
          });
          return null;
        }
        case "learning_update": {
          const item = items.find((i) => i.id === args.id)!;
          Object.assign(item, {
            original: args.original.toLowerCase(),
            corrected: args.corrected,
          });
          return null;
        }
        case "learning_delete":
          items.splice(
            items.findIndex((i) => i.id === args.id),
            1,
          );
          return null;
        default:
          return null;
      }
    },
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
};

const state = (page: Page) =>
  page.evaluate(() => {
    const s = (window as any).__state;
    return {
      own: s.settings.custom_words as string[],
      learned: s.items.map((i: any) => `${i.original} → ${i.corrected}`),
    };
  });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(fakeTauri);
  await page.goto("/tests/harness/vocabulary.html");
  await expect(page.getByText("Claude Code")).toBeVisible();
  await expect(page.getByText("Handy", { exact: true })).toBeVisible();
});

const wordField = (page: Page) =>
  page.getByRole("textbox", { name: "Word or name" });
const heardField = (page: Page) =>
  page.getByRole("textbox", { name: "Heard as (optional)" });

test("a word alone is added to your own words, with what is heard it is learned", async ({
  page,
}) => {
  await wordField(page).fill("Firecrawl");
  await page.getByRole("button", { name: "Add" }).click();
  await expect
    .poll(() => state(page))
    .toMatchObject({ own: ["Handy", "Firecrawl"] });

  await wordField(page).fill("GitHub");
  await heardField(page).fill("Guit Hub");
  await heardField(page).press("Enter");
  await expect
    .poll(async () => (await state(page)).learned)
    .toEqual(["cloud code → Claude Code", "guit hub → GitHub"]);
  await expect(page.getByText("was “guit hub”")).toBeVisible();
  await expect(wordField(page)).toHaveValue("");
  // Your own words are untouched by adding a learned pair.
  expect((await state(page)).own).toEqual(["Handy", "Firecrawl"]);
});

test("a duplicate own word is refused and the list stays as it was", async ({
  page,
}) => {
  await wordField(page).fill("Handy");
  await page.getByRole("button", { name: "Add" }).click();
  expect((await state(page)).own).toEqual(["Handy"]);
});

test("editing moves a word between your words and the learned pairs", async ({
  page,
}) => {
  // Give your own word what is heard: it becomes a learned pair.
  await page.getByRole("button", { name: "Edit Handy" }).click();
  await page
    .getByRole("textbox", { name: "Heard as (optional)" })
    .nth(1)
    .fill("hand e");
  await page.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => state(page))
    .toEqual({
      own: [],
      learned: ["cloud code → Claude Code", "hand e → Handy"],
    });

  // Clear what is heard of a learned pair: it becomes your own word.
  await page.getByRole("button", { name: "Edit Claude Code" }).click();
  await page
    .getByRole("textbox", { name: "Heard as (optional)" })
    .nth(1)
    .fill("");
  await page.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(() => state(page))
    .toEqual({
      own: ["Claude Code"],
      learned: ["hand e → Handy"],
    });
});
