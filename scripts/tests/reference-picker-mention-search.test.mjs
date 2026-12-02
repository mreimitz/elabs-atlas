/**
 * DG-485: the `@` mention menus search through the server's reference search. A typed query
 * sends the request the search window's insert mode sends (objective `reference`, the document
 * being edited as `target`) and never the picker's old search (`searchPicks`: full-text search
 * and the person's lists); nothing typed reads no documents. Each found item writes the line the
 * insert mode writes for it (`choiceLine`, equal to the server's `referenceItemDirective`);
 * catalog entries stay local. The searches are debounced and an older answer never replaces a
 * newer query's; while the answer to the query is pending, failed or hung past the picker's
 * deadline, the menu says so inline and lists no earlier answer as the current one.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { installEditorDom } from "./helpers/editor-dom.mjs";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";
import { referenceItemDirective } from "../../server/managed/mcp/document-tools.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (await runnerImport(`${root}${file}`, { server: { fs: { strict: false } } }))
    .module;

let window;
let mention;
let picker;
let pickerMention;
let choice;
let answer;

before(async () => {
  window = installEditorDom();
  mention = await load("src/document-editor/mention-menu.tsx");
  picker = await load("src/managed/reference-picker/model.ts");
  pickerMention = await load("src/managed/reference-picker/mention.ts");
  choice = await load("src/managed/reference-picker/reference-choice.ts");
  answer = await load("src/shell/search-modal/use-reference-answer.ts");
});

after(() => window?.close());

const SELF = uuid(601);
const DIAGRAM = uuid(602);
const DOC = uuid(603);
const AT = "2026-12-01T10:00:00.000Z";

const found = (id, kind, title, extra = {}) => ({
  id,
  title,
  kind,
  folderId: null,
  state: "draft",
  updatedAt: AT,
  createdAt: AT,
  reference: `ws/${id}`,
  usedIn: 0,
  ...extra,
});
const part = (type, id, label) => ({ type, id, label, labelRanges: [] });
const lambda = {
  name: "aws/lambda",
  label: "AWS Lambda",
  vendor: "aws",
  aliases: ["lambda"],
};
const gateway = {
  name: "aws/arch-gateway",
  label: "Arch gateway",
  vendor: "aws",
};

/** A client with only the reference search; every read of the old search throws. */
function readsWith(searchReferences, calls = []) {
  const refuse = (name) => () => {
    calls.push(name);
    throw new Error(`${name} is the picker's old search`);
  };
  return {
    client: {
      searchReferences: (options) => {
        calls.push("searchReferences");
        return searchReferences(options);
      },
      searchDocuments: refuse("searchDocuments"),
      listDocuments: refuse("listDocuments"),
      listLibrary: refuse("listLibrary"),
      listRecent: refuse("listRecent"),
      listFolders: refuse("listFolders"),
    },
    catalog: async () => [lambda, gateway],
  };
}

const lineOf = (suggestion) => picker.directiveLine(suggestion.value);

test("a typed @ query asks the reference search with the document as target, never the old search", async () => {
  const calls = [];
  const asked = [];
  const items = [
    found(DIAGRAM, "diagram", "Architecture overview"),
    found(DIAGRAM, "diagram", "Architecture overview", {
      part: part("element", "api", "API gateway"),
    }),
    found(DOC, "doc", "Runbook", { part: part("section", "setup", "Setup") }),
    // A part type with no form of its own inserts its document: listed once.
    found(DIAGRAM, "diagram", "Architecture overview", {
      part: part("flow", "f1", "Checkout"),
    }),
  ];
  const reads = readsWith(async (options) => {
    asked.push(options);
    return { items, nextCursor: null };
  }, calls);
  const search = await pickerMention.searchMentions(
    reads,
    " arch  gate ",
    new AbortController().signal,
    { selfId: SELF },
  );
  assert.equal(search.status, "ready");
  assert.deepEqual(calls, ["searchReferences"], "no read of the old search");
  assert.equal(asked.length, 1);
  const { signal, ...options } = asked[0];
  assert.ok(signal instanceof AbortSignal);
  // The insert mode's request: the same options for the same question and rules.
  assert.deepEqual(
    options,
    answer.referenceOptions({
      text: "arch gate",
      target: SELF,
      kinds: choice.referenceKinds("any"),
    }),
  );
  assert.equal(options.target, SELF);
  assert.equal(options.typing, true);

  const rows = pickerMention.mentionSuggestions({
    recent: picker.recentSection([], SELF),
    found: search.found,
    foundQuery: "arch gate",
    query: "arch gate",
  });
  assert.deepEqual(
    rows.map((row) => row.id),
    [
      `ws:${DIAGRAM}`,
      `ws:${DIAGRAM}#element:api`,
      `ws:${DOC}#section:setup`,
      "catalog:catalog/aws/arch-gateway",
    ],
  );
  assert.deepEqual(
    rows.map((row) => row.group),
    ["Diagrams", "Diagrams", "Documents", "Catalog"],
  );
  assert.equal(rows[1].title, "API gateway");
  assert.equal(rows[1].subtext, "Element · Architecture overview");
  // Each row writes the insert mode's line, which is the server's directive for the item.
  for (const [row, item] of [
    [rows[0], items[0]],
    [rows[1], items[1]],
    [rows[2], items[2]],
  ]) {
    const chosen = choice.referenceChoice(item);
    assert.equal(lineOf(row), choice.choiceLine(chosen));
    assert.equal(lineOf(row), referenceItemDirective(item));
  }
  assert.equal(lineOf(rows[3]), '::catalog{ref="catalog/aws/arch-gateway"}');
});

test("a bare @ reads no documents: the Recent section and the local catalog entries", async () => {
  const calls = [];
  const reads = readsWith(async () => {
    throw new Error("not asked");
  }, calls);
  const search = await pickerMention.searchMentions(
    reads,
    "",
    new AbortController().signal,
    { selfId: SELF },
  );
  assert.deepEqual(
    calls,
    [],
    "no document read, not even the reference search",
  );
  assert.equal(search.status, "ready");
  const rows = pickerMention.mentionSuggestions({
    recent: picker.recentSection(
      [{ id: DOC, kind: "doc", title: "Runbook" }],
      SELF,
    ),
    found: search.found,
    foundQuery: "",
    query: "",
  });
  assert.deepEqual(
    rows.map((row) => row.id),
    [
      `ws:${DOC}`,
      "catalog:catalog/aws/lambda",
      "catalog:catalog/aws/arch-gateway",
    ],
  );
});

test("a hung reference search ends as failed at the picker's deadline, and the menu says so", async () => {
  let fire = null;
  let waited = null;
  let aborted = false;
  const reads = readsWith(
    ({ signal }) =>
      new Promise(() => {
        signal?.addEventListener("abort", () => {
          aborted = true;
        });
      }),
  );
  const pending = pickerMention.searchMentions(
    reads,
    "lamb",
    new AbortController().signal,
    {
      selfId: SELF,
      timers: {
        set: (fn, ms) => {
          fire = fn;
          waited = ms;
          return 1;
        },
        clear: () => {},
      },
    },
  );
  assert.equal(waited, picker.PICKER_LOAD_TIMEOUT_MS);
  // The catalog answered; the reference search hangs.
  await new Promise((resolve) => setTimeout(resolve, 0));
  fire();
  const search = await pending;
  assert.equal(search.status, "failed");
  assert.equal(aborted, true, "the hung request is aborted");

  const results = pickerMention.mentionResults({
    query: "lamb",
    answer: { query: "lamb", search },
    recent: picker.recentSection([], SELF),
  });
  assert.equal(results.status, "failed");
  // The local catalog entries are this query's own; the line says the search failed.
  assert.deepEqual(
    results.items.map((item) => item.id),
    ["catalog:catalog/aws/lambda"],
  );
  assert.equal(
    mention.mentionStatusText(results),
    mention.MENTION_MENU_LABELS.failed,
  );
  // With nothing listed, the empty row says it instead.
  const nothing = { status: "failed", items: [] };
  assert.equal(mention.mentionStatusText(nothing), null);
  assert.equal(
    mention.mentionEmptyText("failed"),
    mention.MENTION_MENU_LABELS.failed,
  );

  // A server error says so the same way.
  const refused = await pickerMention.searchMentions(
    readsWith(async () => {
      throw Object.assign(new Error("unavailable"), { status: 503 });
    }),
    "lamb",
    new AbortController().signal,
    { selfId: SELF },
  );
  assert.equal(refused.status, "failed");
});

test("while the answer to the query is pending, no earlier answer is listed as its own and the menu says it is looking", () => {
  const earlier = {
    query: "arch",
    search: {
      status: "ready",
      found: [
        {
          pick: {
            source: "ws",
            documentId: DIAGRAM,
            title: "Architecture overview",
            kind: "diagram",
          },
          form: { form: "figure", lens: "technical" },
        },
        picker.catalogPick(lambda),
      ],
    },
  };
  const shown = pickerMention.mentionResults({
    query: "arch",
    answer: earlier,
    recent: picker.recentSection([], SELF),
  });
  assert.equal(shown.status, "ready");
  assert.deepEqual(
    shown.items.map((item) => item.id),
    [`ws:${DIAGRAM}`, "catalog:catalog/aws/lambda"],
  );
  assert.equal(mention.mentionStatusText(shown), null);

  // "archi" typed since: the server's answer to "arch" is not listed; the recent part matching
  // "archi" is, and the line says the search is still looking.
  const waiting = pickerMention.mentionResults({
    query: "archi",
    answer: earlier,
    recent: picker.recentSection(
      [{ id: DOC, kind: "doc", title: "Architecture notes" }],
      SELF,
    ),
  });
  assert.equal(waiting.status, "loading");
  assert.deepEqual(
    waiting.items.map((item) => item.id),
    [`ws:${DOC}`],
  );
  assert.equal(
    mention.mentionStatusText(waiting),
    mention.MENTION_MENU_LABELS.loading,
  );
  // No answer at all yet: loading, and the empty row says it.
  const first = pickerMention.mentionResults({
    query: "arch",
    answer: null,
    recent: picker.recentSection([], SELF),
  });
  assert.deepEqual(first, { status: "loading", items: [] });
  assert.equal(
    mention.mentionEmptyText(first.status),
    mention.MENTION_MENU_LABELS.loading,
  );
});

test("the @ searches are debounced per keystroke and an older answer never replaces a newer query's", async () => {
  const timers = [];
  const fake = {
    set: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clear: (timer) => {
      timer.cleared = true;
    },
  };
  const asked = [];
  const search = (query, signal) =>
    new Promise((resolve) => asked.push({ query, signal, resolve }));
  const answers = [];
  const searcher = pickerMention.mentionSearcher(
    search,
    (got) => answers.push(got),
    { timers: fake },
  );

  // Three keystrokes: only the last one's timer is left to fire.
  searcher.ask("a");
  searcher.ask("ar");
  searcher.ask("arc");
  assert.equal(timers.length, 3);
  assert.deepEqual(
    timers.map((timer) => timer.cleared),
    [true, true, false],
  );
  assert.equal(timers[2].ms, 60, "the insert mode's debounce");
  timers[2].fn();
  assert.deepEqual(
    asked.map((a) => a.query),
    ["arc"],
  );

  // A newer query asked before "arc" answered: "arc"'s request is aborted.
  searcher.ask("arch");
  assert.equal(asked[0].signal.aborted, true);
  timers[3].fn();
  assert.deepEqual(
    asked.map((a) => a.query),
    ["arc", "arch"],
  );

  // The answers arrive out of order: "arch" first, then the older "arc".
  const ready = (title) => ({
    status: "ready",
    found: [
      {
        source: "ws",
        documentId: DIAGRAM,
        title,
        kind: "diagram",
      },
    ],
  });
  asked[1].resolve(ready("for arch"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  asked[0].resolve(ready("for arc"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    answers.map((a) => a.query),
    ["arch"],
    "the older answer is dropped",
  );
  assert.equal(answers[0].search.found[0].title, "for arch");

  // Closing the menu (null) cancels the pending keystroke and drops a late answer.
  searcher.ask("archi");
  searcher.ask(null);
  assert.equal(timers[4].cleared, true);
  searcher.stop();
});
