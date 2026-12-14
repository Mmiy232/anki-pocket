// Browser tests for the note / deck engine wrappers (src/engine/notes.ts and decks.ts)
// on the real engine in Chromium. Run: npx playwright test notes
// Each test gets a fresh browser context, so the collection starts empty. The wrappers
// are loaded in the page from the dev server (the same module instances the app uses).
import { expect, test, type Page } from "@playwright/test";

test.fixme(
  ({ browserName }) => browserName === "webkit" && process.platform === "win32",
  "Windows WebKit has no usable OPFS sync access handles (see storage.browser.test.ts)",
);

/** Opens the app and waits until the engine has loaded the (empty) collection. */
async function openApp(page: Page): Promise<void> {
  page.on("pageerror", (e) => {
    throw e;
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Decks" })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("[data-decks-state=loaded]")).toBeVisible();
}

// Page-side code, as strings: the wrappers come from the dev server's modules.
const PRELUDE = `
  const notes = await import("/src/engine/notes.ts");
  const decks = await import("/src/engine/decks.ts");
  const nt = async (name) => (await notes.listNotetypes()).find((n) => n.name === name);
`;

/** Runs `body` in the page with `notes`, `decks` and `nt(name)` in scope; it returns JSON data. */
async function inPage<T>(page: Page, body: string): Promise<T> {
  return page.evaluate(`(async () => { ${PRELUDE} ${body} })()`) as Promise<T>;
}

test("adds a Basic note and finds it", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ names: string[]; fields: string[]; tags: string[]; cards: number; found: number }>(
    page,
    `
    const types = await notes.listNotetypes();
    const basic = types.find((n) => n.name === "Basic");
    const deckId = await decks.createDeck("Cards");
    const draft = { notetypeId: basic.id, deckId, fields: ["Capital of France?", "Paris"], tags: ["geo", "easy"] };
    const check = await notes.checkDraft(draft);
    if (check !== "ok") throw new Error("check " + check);
    const added = await notes.addNote(draft);
    const loaded = await notes.loadNote(added.noteId);
    return {
      names: types.map((n) => n.name),
      fields: loaded.fields,
      tags: loaded.tags,
      cards: added.cardCount,
      found: await decks.deckCardCount(deckId),
      basicFields: basic.fields,
    };
  `,
  );
  expect(result.names).toEqual(expect.arrayContaining(["Basic", "Cloze"]));
  expect(result.fields).toEqual(["Capital of France?", "Paris"]);
  expect(result.tags.sort()).toEqual(["easy", "geo"]);
  expect(result.cards).toBe(1);
  expect(result.found).toBe(1);
});

test("lists note types with their fields and kind, and the adding defaults", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ basic: unknown; cloze: unknown; defaults: { notetypeOk: boolean; deckOk: boolean } }>(
    page,
    `
    const types = await notes.listNotetypes();
    const strip = (n) => ({ fields: n.fields, isCloze: n.isCloze });
    const defaults = await notes.addingDefaults();
    return {
      basic: strip(types.find((n) => n.name === "Basic")),
      cloze: strip(types.find((n) => n.name === "Cloze")),
      defaults: {
        notetypeOk: types.some((n) => n.id === defaults.notetypeId),
        deckOk: defaults.deckId !== 0n && typeof defaults.deckId === "bigint",
      },
    };
  `,
  );
  expect(result.basic).toEqual({ fields: ["Front", "Back"], isCloze: false });
  expect(result.cloze).toEqual({ fields: ["Text", "Back Extra"], isCloze: true });
  expect(result.defaults).toEqual({ notetypeOk: true, deckOk: true });
});

test("adds a Cloze note with two clozes → two cards", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ cards: number; missing: string; wrong: string; counted: number }>(
    page,
    `
    const cloze = await nt("Cloze");
    const basic = await nt("Basic");
    const deckId = await decks.createDeck("Cloze deck");
    const missing = await notes.checkDraft({ notetypeId: cloze.id, deckId, fields: ["no cloze here", ""], tags: [] });
    const wrong = await notes.checkDraft({ notetypeId: basic.id, deckId, fields: ["{{c1::x}}", "y"], tags: [] });
    const draft = { notetypeId: cloze.id, deckId, fields: ["{{c1::Paris}} is the capital of {{c2::France}}", ""], tags: [] };
    const added = await notes.addNote(draft);
    return { cards: added.cardCount, missing, wrong, counted: await decks.deckCardCount(deckId) };
  `,
  );
  expect(result.missing).toBe("missingCloze");
  expect(result.wrong).toBe("notetypeNotCloze");
  expect(result.cards).toBe(2);
  expect(result.counted).toBe(2);
});

test("edits a note's fields and tags", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ before: string[]; after: { fields: string[]; tags: string[] }; deleted: number; left: number }>(
    page,
    `
    const basic = await nt("Basic");
    const deckId = await decks.createDeck("Edit me");
    const { noteId } = await notes.addNote({ notetypeId: basic.id, deckId, fields: ["Old front", "Old back"], tags: ["old"] });
    await notes.saveNote(noteId, ["New front", "مرحبا"], ["new", "tags::nested"]);
    const after = await notes.loadNote(noteId);
    const tags = await notes.allTags();
    const completed = await notes.completeTags("ne");
    const deleted = await notes.deleteNotes([noteId]);
    return {
      before: [],
      after: { fields: after.fields, tags: after.tags },
      tags, completed, deleted,
      left: await decks.deckCardCount(deckId),
    };
  `,
  );
  expect(result.after.fields).toEqual(["New front", "مرحبا"]);
  expect(result.after.tags.sort()).toEqual(["new", "tags::nested"]);
  expect(result.deleted).toBe(1);
  expect(result.left).toBe(0);
});

test("all tags and tag completion", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ tags: string[]; completed: string[]; nested: string[] }>(
    page,
    `
    const basic = await nt("Basic");
    const deckId = await decks.createDeck("Tags");
    await notes.addNote({ notetypeId: basic.id, deckId, fields: ["a", "b"], tags: ["alpha", "alpine", "beta::gamma"] });
    return {
      tags: await notes.allTags(),
      completed: await notes.completeTags("alp"),
      nested: await notes.completeTags("beta::"),
    };
  `,
  );
  expect(result.tags).toEqual(expect.arrayContaining(["alpha", "alpine", "beta::gamma"]));
  expect(result.completed.sort()).toEqual(["alpha", "alpine"]);
  expect(result.nested).toContain("beta::gamma");
});

test("duplicate first field is reported", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ first: string; second: string; empty: string }>(
    page,
    `
    const basic = await nt("Basic");
    const deckId = await decks.createDeck("Dupes");
    const draft = { notetypeId: basic.id, deckId, fields: ["Same front", "one"], tags: [] };
    const first = await notes.checkDraft(draft);
    await notes.addNote(draft);
    const second = await notes.checkDraft({ ...draft, fields: ["Same front", "two"] });
    const empty = await notes.checkDraft({ ...draft, fields: ["", "back"] });
    return { first, second, empty };
  `,
  );
  expect(result).toEqual({ first: "ok", second: "duplicate", empty: "empty" });
});

test("addImage stores a picture and the note shows it", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ name: string; again: string; html: string }>(
    page,
    `
    // A 1x1 PNG.
    const bytes = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
    const name = await notes.addImage(new Blob([bytes], { type: "image/png" }), "dot.png");
    const again = await notes.addImage(new Blob([bytes], { type: "image/png" }), "other.png");
    const basic = await nt("Basic");
    const deckId = await decks.createDeck("Pictures");
    await notes.addNote({ notetypeId: basic.id, deckId, fields: ['<img src="' + name + '">', "back"], tags: [] });
    const card = await window.__pocket.nextCard(deckId);
    const html = card.questionHtml;
    card.release();
    return { name, again, html };
  `,
  );
  expect(result.name).toMatch(/dot.*\.png$/);
  // The same content has the same name, whatever name was asked for.
  expect(result.again).toBe(result.name);
  // review.ts turned the media name into a blob URL it read through the worker.
  expect(result.html).toMatch(/<img src="blob:/);
});

test("create, rename (move under a parent), and delete a deck", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ names: string[][] }>(
    page,
    `
    const basic = await nt("Basic");
    const snap = async () => (await decks.listDeckNames()).map((d) => d.name).sort();
    const names = [await snap()];
    const parent = await decks.createDeck("Parent");
    const child = await decks.createDeck("Loose");
    await notes.addNote({ notetypeId: basic.id, deckId: child, fields: ["q", "a"], tags: [] });
    names.push(await snap());
    await decks.renameDeck(child, "Parent::Loose");
    names.push(await snap());
    const removed = await decks.deleteDecks([parent]);
    names.push(await snap());
    return { names, removed };
  `,
  );
  expect(result.names[1]).toEqual(["Loose", "Parent"]);
  expect(result.names[2]).toEqual(["Parent", "Parent::Loose"]);
  // Deleting the parent takes the subdeck with it.
  expect((result as unknown as { removed: number }).removed).toBe(1);
  expect(result.names[3]).not.toContain("Parent");
  expect(result.names[3]).not.toContain("Parent::Loose");
});

test("deckCardCount includes subdecks", async ({ page }) => {
  await openApp(page);
  const result = await inPage<{ all: number; own: number; child: number }>(
    page,
    `
    const basic = await nt("Basic");
    const parent = await decks.createDeck("Top");
    const child = await decks.createDeck("Top::Sub");
    await notes.addNote({ notetypeId: basic.id, deckId: parent, fields: ["p1", "x"], tags: [] });
    await notes.addNote({ notetypeId: basic.id, deckId: child, fields: ["c1", "x"], tags: [] });
    await notes.addNote({ notetypeId: basic.id, deckId: child, fields: ["c2", "x"], tags: [] });
    return {
      all: await decks.deckCardCount(parent),
      own: await decks.deckCardCount(parent, false),
      child: await decks.deckCardCount(child),
    };
  `,
  );
  expect(result).toEqual({ all: 3, own: 1, child: 2 });
});
