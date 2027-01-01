/**
 * DG-139 step 2: the reference completion with a fake client. Only what the existing reads
 * return is offered; a typed query searches (debounced, a superseded request aborted) and an
 * empty one lists; the inserted text parses with DG-137's parser; fragments come from the
 * target's authorized reads and are cached per revision; a read-only editor, or any position
 * outside a reference, gets nothing and reads nothing.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../server/managed/document-references.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const items = await load("src/managed/authoring/items.ts");
const fragments = await load("src/managed/authoring/fragments.ts");
const provider = await load("src/managed/authoring/provider.ts");
const acceptance = await load("src/managed/authoring/acceptance.ts");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const page = (list) => ({ items: list, nextCursor: null });
const doc = (n, title, kind = "diagram") => ({ id: id(n), title, kind });
const never = new AbortController().signal;

function fakeClient({
  search = [],
  mine = [],
  drafts = [],
  library = [],
  fail = false,
} = {}) {
  const calls = { search: [], mine: [], library: [] };
  return {
    calls,
    searchDocuments: async (o) => {
      calls.search.push(o);
      if (fail) throw new Error("boom");
      return page(search);
    },
    listDocuments: async (o) => {
      calls.mine.push(o);
      if (fail) throw new Error("boom");
      return page(o.view === "shared-drafts" ? drafts : mine);
    },
    listLibrary: async (o) => {
      calls.library.push(o);
      if (fail) throw new Error("boom");
      return page(library);
    },
  };
}
const CATALOG = [
  {
    name: "aws/databases/rds",
    label: "Amazon RDS",
    vendor: "aws",
    tags: ["sql"],
  },
  { name: "lucide/database", label: "Database", vendor: "lucide" },
  { name: "Bad Name", label: "Bad", vendor: "x" },
  {
    name: "contoso/data-gateway",
    label: "Data Gateway",
    vendor: "contoso",
    aliases: ["gateway"],
  },
];
const readsOf = (client, catalog = CATALOG) => ({
  client,
  catalog: () => catalog,
});

test("an empty query lists what the person has and the library, by the directive's kinds", async () => {
  const client = fakeClient({
    mine: [doc(1, "Mine"), doc(2, "Notes", "doc"), doc(3, "Part", "component")],
    library: [doc(1, "Mine"), doc(4, "Published")],
  });
  const found = await items.loadCandidates(
    readsOf(client),
    "diagram",
    "",
    never,
  );
  assert.deepEqual(
    found.map((c) => c.title),
    ["Mine", "Part", "Published"],
  );
  assert.equal(client.calls.search.length, 0);
  assert.equal(client.calls.mine[0].view, "mine");
  const docs = await items.loadCandidates(
    readsOf(client),
    "include",
    "",
    never,
  );
  assert.deepEqual(
    docs.map((c) => c.title),
    ["Notes"],
  );
});

test("an empty query lists drafts in shared folders too (owner report 2026-10-18)", async () => {
  // A document the person creates is a shared draft, even in their personal folders; the
  // "mine" view holds only private copies.
  const client = fakeClient({
    mine: [doc(1, "Private copy")],
    drafts: [doc(5, "Halo check"), doc(6, "Part", "component")],
  });
  const found = await items.loadCandidates(
    readsOf(client),
    "diagram",
    "",
    never,
  );
  assert.deepEqual(
    found.map((c) => c.title),
    ["Private copy", "Halo check", "Part"],
  );
  assert.deepEqual(
    client.calls.mine.map((o) => o.view),
    ["mine", "shared-drafts"],
  );
});

test("an empty query reads every page and offers the most recently changed first", async () => {
  // DG-246: the lists come in id order, so with more than one page of documents a diagram just
  // made fell outside the first page and the Diagrams filter left it out.
  const older = Array.from({ length: 120 }, (_, n) => ({
    ...doc(100 + n, `Older ${n}`),
    updatedAt: "2026-10-01T00:00:00.000Z",
  }));
  const fresh = {
    ...doc(1, "Just made"),
    updatedAt: "2026-10-25T12:00:00.000Z",
  };
  const pages = [older.slice(0, 60), [...older.slice(60), fresh]];
  const client = fakeClient();
  client.listDocuments = async (o) => {
    client.calls.mine.push(o);
    if (o.view !== "mine") return page([]);
    const at = o.cursor ? Number(o.cursor) : 0;
    return {
      items: pages[at],
      nextCursor: at + 1 < pages.length ? `${at + 1}` : null,
    };
  };
  const found = await items.loadCandidates(
    readsOf(client),
    "diagram",
    "",
    never,
  );
  assert.equal(found[0].title, "Just made");
  assert.equal(found.length, items.ITEM_LIMIT);
  assert.deepEqual(
    client.calls.mine.filter((o) => o.view === "mine").map((o) => o.cursor),
    [undefined, "1"],
  );
});

test("an empty query offers a diagram just made even past the pages the lists read", async () => {
  // 2026-12-01 night walk: a person with more shared drafts than five pages of 100 (the lists
  // come in id order) had the diagram just made on none of the pages read, so the Diagrams filter
  // left it out. What the person changed or opened last, newest first, offers it.
  const fresh = doc(1, "Just made");
  const client = fakeClient();
  client.listDocuments = async (o) => {
    client.calls.mine.push(o);
    if (o.view !== "shared-drafts") return page([]);
    const at = o.cursor ? Number(o.cursor) : 0;
    return {
      items: Array.from({ length: 100 }, (_, n) => ({
        ...doc(1000 + at * 100 + n, `Older ${at}-${n}`),
        updatedAt: "2026-10-01T00:00:00.000Z",
      })),
      nextCursor: `${at + 1}`,
    };
  };
  client.listRecent = async () => ({
    items: [
      {
        documentId: id(2),
        kind: "diagram",
        title: "Only opened",
        lastAction: "opened",
        at: "2026-12-01T23:00:00.000Z",
      },
      {
        documentId: fresh.id,
        kind: "diagram",
        title: fresh.title,
        lastAction: "edited",
        at: "2026-12-01T22:00:00.000Z",
      },
      {
        documentId: id(3),
        kind: "doc",
        title: "A document",
        lastAction: "edited",
        at: "2026-12-01T22:30:00.000Z",
      },
    ],
    nextCursor: null,
  });
  const found = await items.loadCandidates(
    readsOf(client),
    "diagram",
    "",
    never,
  );
  assert.equal(found[0].title, "Only opened");
  assert.equal(found[1].title, "Just made");
  assert.equal(found[1].documentId, fresh.id);
  assert.ok(!found.some((c) => c.title === "A document"));
  assert.equal(found.length, items.ITEM_LIMIT);
  assert.equal(
    client.calls.mine.filter((o) => o.view === "shared-drafts").length,
    5,
    "the lists still stop after five pages",
  );
});

test("a board made and then opened is offered although the lists are full", async () => {
  // The recent read holds one row per document with its latest action, so the board says "opened".
  const client = fakeClient();
  client.listDocuments = async (o) => {
    if (o.view !== "shared-drafts") return page([]);
    const at = o.cursor ? Number(o.cursor) : 0;
    return {
      items: Array.from({ length: 100 }, (_, n) => ({
        ...doc(1000 + at * 100 + n, `Older ${at}-${n}`, "whiteboard"),
        updatedAt: "2026-10-01T00:00:00.000Z",
      })),
      nextCursor: `${at + 1}`,
    };
  };
  client.listRecent = async () =>
    page([
      {
        documentId: id(2),
        kind: "whiteboard",
        title: "New board",
        lastAction: "opened",
        at: "2026-12-01T23:00:00.000Z",
      },
    ]);
  const found = await items.loadCandidates(
    readsOf(client),
    "whiteboard",
    "",
    never,
  );
  assert.equal(found[0].title, "New board");
  assert.equal(found[0].documentId, id(2));
});

test("the recent read is asked for the kind when exactly one is wanted", async () => {
  const asked = [];
  const client = fakeClient();
  const row = (n, kind, title) => ({
    documentId: id(n),
    kind,
    title,
    lastAction: "opened",
    at: "2026-12-01T23:00:00.000Z",
  });
  // The fake ignores `kind`, so a row of another kind must stay out all the same.
  client.listRecent = async (o) => {
    asked.push(o.kind);
    return page([
      row(1, "diagram", "A diagram"),
      row(2, "component", "A component"),
      row(3, "doc", "A document"),
      row(4, "image", "An image"),
    ]);
  };
  const titles = async (want) =>
    (await items.loadCandidates(readsOf(client, []), want, "", never)).map(
      (c) => c.title,
    );
  assert.deepEqual(await titles("include"), ["A document"]);
  for (const want of ["product", "presentation", "project", "chart"])
    assert.deepEqual(await titles(want), [], want);
  assert.deepEqual(await titles("whiteboard"), []);
  assert.deepEqual(asked.splice(0), [
    "doc",
    "product",
    "story",
    "project",
    "chart",
    "whiteboard",
  ]);
  assert.deepEqual(await titles("diagram"), ["A diagram", "A component"]);
  assert.deepEqual(await titles("any"), [
    "A diagram",
    "A component",
    "A document",
  ]);
  assert.deepEqual(asked, [undefined, undefined]);
});

test("a typed query uses the full-text search once and offers only its hits", async () => {
  const client = fakeClient({
    search: [doc(5, "Data platform"), doc(6, "Runbook", "doc")],
    mine: [doc(9, "Should not appear")],
  });
  const found = await items.loadCandidates(
    readsOf(client),
    "diagram",
    " data  plat ",
    never,
  );
  assert.deepEqual(
    found.map((c) => c.title),
    ["Data platform"],
  );
  assert.equal(client.calls.search.length, 1);
  assert.equal(client.calls.search[0].query, "data plat");
  assert.equal(client.calls.mine.length, 0);
});

test("a failing read offers nothing and the document being edited is never offered", async () => {
  assert.deepEqual(
    await items.loadCandidates(
      readsOf(fakeClient({ fail: true })),
      "diagram",
      "x",
      never,
    ),
    [],
  );
  const client = fakeClient({
    mine: [doc(1, "Self", "doc"), doc(2, "Other", "doc")],
  });
  const found = await items.loadCandidates(
    readsOf(client),
    "include",
    "",
    never,
    id(1),
  );
  assert.deepEqual(
    found.map((c) => c.title),
    ["Other"],
  );
});

test("catalog entries come from the catalog read: no lucide, no invalid names", async () => {
  const found = await items.loadCandidates(
    readsOf(fakeClient()),
    "catalog",
    "",
    never,
  );
  assert.deepEqual(
    found.map((c) => c.ref),
    ["catalog/aws/databases/rds", "catalog/contoso/data-gateway"],
  );
  const byAlias = await items.loadCandidates(
    readsOf(fakeClient()),
    "catalog",
    "gateway",
    never,
  );
  assert.deepEqual(
    byAlias.map((c) => c.title),
    ["Data Gateway"],
  );
  assert.equal(
    items.directiveLineOf(found[0]),
    '::catalog{ref="catalog/aws/databases/rds"}',
  );
});

test("an empty line offers documents of every kind and catalog entries as whole directive lines", async () => {
  // DG-261: a project file is offered as its card. DG-258: a product file too.
  const client = fakeClient({
    mine: [
      doc(1, "Arch"),
      doc(2, "Notes", "doc"),
      doc(3, "Atlas", "project"),
      doc(4, "Gateway", "product"),
    ],
  });
  const found = await items.loadCandidates(readsOf(client), "any", "", never);
  assert.deepEqual(found.map(items.directiveLineOf), [
    `::diagram{ref="ws/${id(1)}"}`,
    `::include{ref="ws/${id(2)}"}`,
    `::project{ref="ws/${id(3)}"}`,
    `::product{ref="ws/${id(4)}"}`,
    '::catalog{ref="catalog/aws/databases/rds"}',
    '::catalog{ref="catalog/contoso/data-gateway"}',
  ]);
});

/** Run the provider at the caret `|` of `text`, accept item `index`, and return the new text. */
async function accept(text, deps, index = 0) {
  const offset = text.indexOf("|");
  const source = text.slice(0, offset) + text.slice(offset + 1);
  const before = source.slice(0, offset);
  const line = before.split("\n").length;
  const column = before.length - (before.lastIndexOf("\n") + 1) + 1;
  const lineText = source.split("\n")[line - 1];
  const p = provider.createReferenceProvider(deps);
  const offered = await p.provide({ source, line, column, lineText });
  const item = offered[index];
  assert.ok(item, `no item ${index} offered (got ${offered.length})`);
  const lineStart = before.length - (column - 1);
  const from = lineStart + item.replaceFrom - 1;
  let next = source.slice(0, from) + item.insertText + source.slice(offset);
  // The editor then removes the trigger (acceptance.ts), as the component does.
  const nextLine = next.slice(lineStart).split("\n")[0];
  const removals = acceptance.triggerRemovals(
    nextLine,
    item.replaceFrom,
    item.insertText.length,
  );
  let tidy = nextLine;
  for (const r of [...removals].reverse())
    tidy = tidy.slice(0, r.startColumn - 1) + tidy.slice(r.endColumn - 1);
  next =
    next.slice(0, lineStart) + tidy + next.slice(lineStart + nextLine.length);
  return { offered, next, p };
}
const depsOf = (client, over = {}) => ({
  reads: readsOf(client),
  fragments: { items: async () => [] },
  readOnly: () => false,
  selfId: () => undefined,
  gate: { run: (fallback, _wait, task) => task(never).catch(() => fallback) },
  ...over,
});
const errorsOf = (text) =>
  parseDocumentBody(text, documentBodyStart(text)).diagnostics.filter(
    (d) => d.severity === "error",
  );

test("(a) accepting inside ref= writes ws/<id> and the directive parses", async () => {
  const client = fakeClient({ search: [doc(7, "Data platform")] });
  const quoted = await accept('::diagram{ref="@data|"}', depsOf(client));
  assert.equal(quoted.next, `::diagram{ref="ws/${id(7)}"}`);
  assert.deepEqual(errorsOf(quoted.next), []);
  assert.equal(quoted.offered[0].label, "Data platform");
  assert.equal(quoted.offered[0].detail, "Diagram");
  const unquoted = await accept("::diagram{ref=[[data|]]}", depsOf(client));
  assert.equal(unquoted.next, `::diagram{ref="ws/${id(7)}"}`);
  assert.deepEqual(errorsOf(unquoted.next), []);
});

test("(a) a catalog directive takes catalog entries; the other directives take documents", async () => {
  const client = fakeClient({ search: [doc(7, "Data platform")] });
  const cat = await accept('::catalog{ref="@rds|"}', depsOf(client));
  assert.equal(cat.next, '::catalog{ref="catalog/aws/databases/rds"}');
  assert.deepEqual(errorsOf(cat.next), []);
  assert.equal(cat.offered[0].detail, "Catalog entry · aws/databases/rds");
});

test("(a) include with part=documentation takes a diagram, a plain include a document", async () => {
  const client = fakeClient({
    search: [doc(7, "Data platform"), doc(8, "Runbook", "doc")],
  });
  const plain = await accept('::include{ref="@r|"}', depsOf(client));
  assert.equal(plain.next, `::include{ref="ws/${id(8)}"}`);
  const docs = await accept(
    '::include{ref="@d|" part="documentation"}',
    depsOf(client),
  );
  assert.equal(docs.next, `::include{ref="ws/${id(7)}" part="documentation"}`);
  assert.deepEqual(errorsOf(docs.next), []);
});

test("(b) accepting [[ on an empty line writes a complete leaf directive line", async () => {
  const client = fakeClient({
    search: [doc(7, "Data platform"), doc(8, "Runbook", "doc")],
  });
  const second = await accept("[[x|]]", depsOf(client), 1);
  assert.equal(second.next, `::include{ref="ws/${id(8)}"}`);
  assert.deepEqual(errorsOf(second.next), []);
});

test("DG-160: a line @ opens the @ menu, not the completion; a ref= @ still completes", async () => {
  const client = fakeClient({ search: [doc(7, "Data platform")] });
  const p = provider.createReferenceProvider(depsOf(client));
  const ask = (source) => {
    const lines = source.split("\n");
    const lineText = lines.at(-1);
    return p.provide({
      source,
      line: lines.length,
      column: lineText.length + 1,
      lineText,
    });
  };
  assert.deepEqual(await ask("Intro\n\n@x"), []);
  assert.deepEqual(await ask("@da"), []);
  assert.equal(client.calls.search.length + client.calls.mine.length, 0);
  const quoted = await accept('::diagram{ref="@da|"}', depsOf(client));
  assert.equal(quoted.next, `::diagram{ref="ws/${id(7)}"}`);
});

test("(c) mid-prose, in code and in front matter nothing is offered and nothing is read", async () => {
  const client = fakeClient({
    search: [doc(7, "Data platform")],
    mine: [doc(1, "x")],
  });
  const p = provider.createReferenceProvider(depsOf(client));
  const ask = (source, line, column) =>
    p.provide({ source, line, column, lineText: source.split("\n")[line - 1] });
  assert.deepEqual(await ask("mail bob@da", 1, 12), []);
  assert.deepEqual(await ask("```\n@da\n```", 2, 4), []);
  assert.deepEqual(await ask("---\nt: @da\n---\n", 2, 8), []);
  assert.equal(client.calls.search.length + client.calls.mine.length, 0);
});

test("a read-only editor gets nothing and reads nothing", async () => {
  const client = fakeClient({ search: [doc(7, "Data platform")] });
  const p = provider.createReferenceProvider(
    depsOf(client, { readOnly: () => true }),
  );
  const out = await p.provide({
    source: '::diagram{ref="@da"}',
    line: 1,
    column: 19,
    lineText: '::diagram{ref="@da"}',
  });
  assert.deepEqual(out, []);
  assert.equal(client.calls.search.length, 0);
});

test("titles with control characters stay text and never reach the inserted text", async () => {
  const title = "Evil\u0000\u001b[31m\nTitle‮​";
  const client = fakeClient({ search: [doc(7, title)] });
  const out = await accept('::diagram{ref="@e|"}', depsOf(client));
  const label = out.offered[0].label;
  assert.equal(
    [...label].some((ch) => /[\p{Cc}\p{Cf}]/u.test(ch)),
    false,
  );
  assert.match(label, /Evil/);
  assert.equal(out.offered[0].insertText, `ws/${id(7)}`);
  assert.equal(items.plainLabel("\n\t "), "Untitled");
  assert.ok([...items.plainLabel("x".repeat(500))].length <= 120);
});

test("only the returned items are offered, at most the limit", async () => {
  const many = Array.from({ length: 80 }, (_, n) => doc(100 + n, `Doc ${n}`));
  const client = fakeClient({ search: many });
  const out = await accept('::diagram{ref="@d|"}', depsOf(client));
  assert.equal(out.offered.length, items.ITEM_LIMIT);
  const known = new Set(many.map((d) => `ws/${d.id}`));
  assert.ok(out.offered.every((o) => known.has(o.insertText)));
});

/** A gate over fake timers: `fire()` runs every scheduled callback. */
function fakeTimers() {
  const pending = new Map();
  let next = 0;
  return {
    set: (fn) => (pending.set(++next, fn), next),
    clear: (h) => pending.delete(h),
    fire() {
      const fns = [...pending.values()];
      pending.clear();
      for (const fn of fns) fn();
    },
    get size() {
      return pending.size;
    },
  };
}

test("the gate debounces: a superseded query never starts and gives nothing", async () => {
  const timers = fakeTimers();
  const gate = items.createQueryGate(timers);
  const started = [];
  const task = (name) => async (_signal) => (started.push(name), name);
  const first = gate.run([], 200, task("a"));
  const second = gate.run([], 200, task("b"));
  assert.equal(timers.size, 1);
  timers.fire();
  assert.deepEqual(await first, []);
  assert.equal(await second, "b");
  assert.deepEqual(started, ["b"]);
});

test("the gate aborts the request of a superseded query, even one already in flight", async () => {
  const timers = fakeTimers();
  const gate = items.createQueryGate(timers);
  let aborted = null;
  let release;
  const slow = gate.run("none", 200, (signal) => {
    aborted = signal;
    return new Promise((resolve) => (release = () => resolve("slow answer")));
  });
  timers.fire();
  assert.equal(aborted.aborted, false);
  const fresh = gate.run("none", 0, async () => "fresh");
  assert.equal(aborted.aborted, true);
  release();
  assert.equal(await slow, "none");
  assert.equal(await fresh, "fresh");
});

test("the real search path passes the gate's signal to the client", async () => {
  const timers = fakeTimers();
  const gate = items.createQueryGate(timers);
  const client = fakeClient({ search: [doc(7, "Data platform")] });
  const p = provider.createReferenceProvider(depsOf(client, { gate }));
  const request = p.provide({
    source: '::diagram{ref="@da"}',
    line: 1,
    column: 19,
    lineText: '::diagram{ref="@da"}',
  });
  // Nothing is requested before the debounce elapses.
  assert.equal(client.calls.search.length, 0);
  timers.fire();
  const out = await request;
  assert.equal(out.length, 1);
  assert.ok(client.calls.search[0].signal instanceof AbortSignal);
});

const STORY_YAML = [
  'diagram: "1"',
  "title: Platform",
  "nodes:",
  "  - id: orders-db",
  "    title: Orders database",
  "    children:",
  "      - id: shard-1",
  "  - id: api",
  "story:",
  "  steps:",
  "    - id: st-2m1",
  "      title: Intake",
  "      targets: [api]",
  "    - title: No id yet",
  "    - id: st-9zz",
  "      title: Storage",
  "",
].join("\n");
const DOC_TEXT = [
  "---",
  "title: Runbook",
  "---",
  "",
  "# Overview {#overview}",
  "",
  "## Rollout plan {#rollout}",
  "",
  "## No id yet",
  "",
  "```",
  "# Not a heading {#nope}",
  "```",
  "",
].join("\n");

test("fragments: story steps with ids, element ids, and headings with ids", () => {
  assert.deepEqual(fragments.stepsOf(STORY_YAML), [
    { value: "st-2m1", title: "Intake" },
    { value: "st-9zz", title: "Storage" },
  ]);
  assert.deepEqual(
    fragments.elementsOf(STORY_YAML).map((e) => e.value),
    ["orders-db", "shard-1", "api"],
  );
  assert.equal(fragments.elementsOf(STORY_YAML)[0].title, "Orders database");
  assert.deepEqual(fragments.headingsOf(DOC_TEXT), [
    { value: "overview", title: "Overview" },
    { value: "rollout", title: "Rollout plan" },
  ]);
  assert.deepEqual(fragments.stepsOf("not: [yaml"), []);
  assert.deepEqual(fragments.elementsOf("a: &x {id: q}\nb: *x\n"), []);
});

function targetClient({
  head,
  published,
  text,
  kind = "diagram",
  revisionId = id(500),
} = {}) {
  const calls = { document: 0, published: 0, revision: 0 };
  const refused = Object.assign(new Error("not found"), {
    name: "ManagedApiError",
    status: 404,
    code: "not-found",
  });
  return {
    calls,
    getDocument: async (docId) => {
      calls.document++;
      if (!head) throw refused;
      return {
        value: { id: docId, kind, headRevisionId: revisionId },
        etag: "e",
      };
    },
    getPublishedDocument: async () => {
      calls.published++;
      if (!published) throw refused;
      return {
        document: { kind },
        snapshot: { root: { revisionId: id(501), yaml: text } },
      };
    },
    getRevision: async () => {
      calls.revision++;
      return { yaml: typeof text === "function" ? text() : text };
    },
  };
}

test("fragment source: the author read first, cached per document and revision", async () => {
  const client = targetClient({ head: true, text: STORY_YAML });
  const source = fragments.createFragmentSource(client);
  const first = await source.items(id(1), "step");
  assert.deepEqual(
    first.map((i) => i.value),
    ["st-2m1", "st-9zz"],
  );
  await source.items(id(1), "step");
  await source.items(id(1), "node");
  assert.equal(client.calls.revision, 1);
  assert.equal(client.calls.published, 0);
  // A newer head revision is read again.
  const newer = targetClient({
    head: true,
    text: STORY_YAML,
    revisionId: id(777),
  });
  const grown = fragments.createFragmentSource({
    ...client,
    getDocument: newer.getDocument,
  });
  await grown.items(id(1), "step");
  await grown.items(id(1), "step");
  assert.equal(client.calls.revision, 2);
});

test("fragment source: a reader gets the published text when the author read is refused", async () => {
  const client = targetClient({ published: true, text: DOC_TEXT, kind: "doc" });
  const source = fragments.createFragmentSource(client);
  const out = await source.items(id(2), "section");
  assert.deepEqual(
    out.map((i) => i.value),
    ["overview", "rollout"],
  );
  assert.equal(client.calls.document, 1);
  assert.equal(client.calls.published, 1);
});

test("fragment source: an unreadable target, or the wrong kind, offers nothing", async () => {
  const none = targetClient({});
  assert.deepEqual(
    await fragments.createFragmentSource(none).items(id(3), "step"),
    [],
  );
  const doc = targetClient({ head: true, text: DOC_TEXT, kind: "doc" });
  assert.deepEqual(
    await fragments.createFragmentSource(doc).items(id(3), "step"),
    [],
  );
  const diagram = targetClient({ head: true, text: STORY_YAML });
  assert.deepEqual(
    await fragments.createFragmentSource(diagram).items(id(3), "section"),
    [],
  );
});

test("fragment completion through the provider: step titles and ids, replacing the value", async () => {
  const client = targetClient({ head: true, text: STORY_YAML });
  const deps = depsOf(fakeClient(), {
    fragments: fragments.createFragmentSource(client),
  });
  const text = `::story{ref="ws/${id(9)}" step="|"}`;
  const out = await accept(text, deps, 1);
  assert.equal(out.next, `::story{ref="ws/${id(9)}" step="st-9zz"}`);
  assert.deepEqual(
    out.offered.map((o) => [o.label, o.detail]),
    [
      ["Intake", "st-2m1"],
      ["Storage", "st-9zz"],
    ],
  );
  assert.deepEqual(errorsOf(out.next), []);
});

test("accepting a reference offers to continue into the snippet's empty fragment value", async () => {
  const client = fakeClient({ search: [doc(7, "Data platform")] });
  const out = await accept('::story{ref="@da|" step=""}', depsOf(client));
  assert.equal(out.next, `::story{ref="ws/${id(7)}" step=""}`);
  assert.equal(out.p.offers.get(`ws/${id(7)}`).chain, true);
  const line = await accept("[[da|]]", depsOf(client));
  assert.equal(line.p.offers.get(`::diagram{ref="ws/${id(7)}"}`).chain, false);
  // DG-139 step 3: an offer carries the reference and title the decoration will show.
  const offer = out.p.offers.get(`ws/${id(7)}`);
  assert.equal(offer.reference, `ws/${id(7)}`);
  assert.equal(offer.title, "Data platform");
  assert.equal(
    line.p.offers.get(`::diagram{ref="ws/${id(7)}"}`).reference,
    `ws/${id(7)}`,
  );
});

const change = (over = {}) => ({
  text: "x",
  startLine: 1,
  endLine: 1,
  startColumn: 5,
  replay: false,
  ...over,
});
const last = { line: 1, replaceFrom: 5, texts: new Set(["x", "st-1"]) };

test("acceptance is strict: only an offered text at the replace column of the last answer", () => {
  assert.equal(acceptance.isAcceptance(last, change()), true);
  // A typed letter equal to an offered id, elsewhere in prose.
  assert.equal(
    acceptance.isAcceptance(last, change({ startColumn: 2 })),
    false,
  );
  assert.equal(
    acceptance.isAcceptance(last, change({ startLine: 2, endLine: 2 })),
    false,
  );
  assert.equal(acceptance.isAcceptance(last, change({ text: "y" })), false);
  assert.equal(acceptance.isAcceptance(null, change()), false);
  // Undo, redo and flush are never an acceptance.
  assert.equal(acceptance.isAcceptance(last, change({ replay: true })), false);
  assert.equal(acceptance.isAcceptance(last, change({ endLine: 2 })), false);
});

test("the provider records the last answer, which a clear or an empty answer leaves alone", async () => {
  const client = fakeClient({ search: [doc(7, "Data platform")] });
  const p = provider.createReferenceProvider(depsOf(client));
  assert.equal(p.last(), null);
  const ask = (source) =>
    p.provide({ source, line: 1, column: source.length - 1, lineText: source });
  await ask('::diagram{ref="@da"}');
  assert.deepEqual(
    {
      line: p.last().line,
      from: p.last().replaceFrom,
      texts: [...p.last().texts],
    },
    { line: 1, from: 17, texts: [`ws/${id(7)}`] },
  );
  p.clear();
  assert.equal(p.last(), null);
  await ask('::diagram{ref="@da"}');
  const empty = fakeClient({ fail: true });
  const q = provider.createReferenceProvider(depsOf(empty));
  await q.provide({ source: "@x", line: 1, column: 3, lineText: "@x" });
  assert.equal(q.last(), null);
});

test("only a typed edit inside a reference or line completion reopens the picker", () => {
  const ctx = (kind, trigger = "@") => ({ kind, trigger });
  const go = (over) =>
    acceptance.shouldRetrigger({
      change: change(),
      accepted: false,
      armed: false,
      context: ctx("ref"),
      ...over,
    });
  assert.equal(go({}), true);
  assert.equal(go({ context: ctx("line") }), true);
  // An existing ref value edited without a trigger, picker not ours: left alone.
  assert.equal(go({ context: ctx("ref", null) }), false);
  assert.equal(go({ context: ctx("ref", null), armed: true }), true);
  assert.equal(go({ context: ctx("fragment") }), false);
  assert.equal(go({ context: null }), false);
  assert.equal(go({ accepted: true }), false);
  assert.equal(go({ change: change({ replay: true }) }), false);
  assert.equal(go({ change: change({ text: "a\nb" }) }), false);
  assert.equal(go({ change: change({ endLine: 2 }) }), false);
});

test("a server id that is not a UUID is never offered", async () => {
  const client = fakeClient({
    search: [doc(7, "Fine"), { id: "x/../y", title: "Bad", kind: "diagram" }],
  });
  const found = await items.loadCandidates(
    readsOf(client),
    "diagram",
    "f",
    never,
  );
  assert.deepEqual(
    found.map((c) => c.title),
    ["Fine"],
  );
});
