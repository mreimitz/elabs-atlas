/**
 * DG-524: an identity picker (element edit → Change…) searches through the server's reference
 * search. A typed query sends the insert mode's request (objective `reference`) for whole
 * documents (`partTypes: ["asset"]`) of the kinds an identity names, with the element's document
 * as `target` (the server leaves out the document and every document that includes it), and
 * never the picker's old search (full-text search and the person's lists). Catalog entries stay
 * local, ranked and filtered as the completion ranks them; a catalog-only identity reads no
 * server search. A product without a catalog entry is listed but refused. The searches are
 * debounced, an older answer never replaces a newer query's, and a hung request ends as failed
 * at the picker's deadline; the panel says loading and failure inline in its result area.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/#home",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
for (const name of ["Event", "CustomEvent", "EventTarget"])
  globalThis[name] = window[name];
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
window.ResizeObserver = NoResizeObserver;

/** Every request the panel sends; the reference search answers through `answerSearch`. */
const requests = [];
let answerSearch = () => json(503, { error: "offline" });
const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
globalThis.fetch = async (input) => {
  const url = new URL(String(input), "http://localhost");
  requests.push(url);
  if (
    url.pathname === "/api/v1/search" &&
    url.searchParams.get("objective") === "reference"
  )
    return answerSearch(url);
  // No other server here: every other read is refused.
  return json(503, { error: "offline" });
};

const { runnerImport } = await import("vite");
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { uuid } = await import("./helpers/managed-ui-fixtures.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      server: { fs: { strict: false } },
      logLevel: "error",
    })
  ).module;
const dialog = await load(
  "src/managed/reference-picker/reference-picker-dialog.tsx",
);
const picker = await load("src/managed/reference-picker/model.ts");
const identity = await load("src/managed/reference-picker/identity-search.ts");
const mention = await load("src/managed/reference-picker/mention.ts");
const answer = await load("src/shell/search-modal/use-reference-answer.ts");
const items = await load("src/managed/authoring/items.ts");

const SELF = uuid(701);
const DIAGRAM = uuid(702);
const COMPONENT = uuid(703);
const PRODUCT = uuid(704);
const DOC = uuid(705);
const LINKED = uuid(706);
const AT = "2026-12-02T10:00:00.000Z";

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
const page = (list) => ({ items: list, nextCursor: null });

const archGateway = {
  name: "aws/arch-gateway",
  label: "Arch gateway",
  vendor: "aws",
};
const archIcon = { name: "lucide/arch", label: "Arch", vendor: "lucide" };
const lambda = {
  name: "aws/lambda",
  label: "AWS Lambda",
  vendor: "aws",
  aliases: ["lambda"],
};
const archives = {
  name: "aws/storage/archives",
  label: "Archives",
  vendor: "aws",
  tags: ["arch"],
};
const CATALOG = [archIcon, lambda, archives, archGateway];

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
    catalog: async () => CATALOG,
  };
}

const keyOf = (pick) =>
  pick.source === "ws" ? `ws:${pick.documentId}` : `catalog:${pick.ref}`;

test("a typed identity query asks the reference search for whole documents of the identity kinds, the element's document as target, never the old search", async () => {
  const calls = [];
  const asked = [];
  const reads = readsWith(async (options) => {
    asked.push(options);
    return page([
      found(DIAGRAM, "diagram", "Architecture overview"),
      found(COMPONENT, "component", "Arch gateway part"),
      found(PRODUCT, "product", "Arch platform"),
    ]);
  }, calls);
  const search = await identity.searchIdentity(
    reads,
    " arch ",
    new AbortController().signal,
    { selfId: SELF, workspace: true },
  );
  assert.equal(search.status, "ready");
  assert.deepEqual(calls, ["searchReferences"], "no read of the old search");
  assert.equal(asked.length, 1);
  const { signal, ...options } = asked[0];
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(
    options,
    answer.referenceOptions({
      text: "arch",
      kinds: picker.IDENTITY_RULE.kinds,
      partTypes: ["asset"],
      target: SELF,
    }),
  );
  assert.equal(options.objective, undefined, "set by searchReferences itself");
  assert.deepEqual(options.partTypes, ["asset"]);
  assert.deepEqual(options.kinds, ["diagram", "component", "product"]);
  assert.equal(options.target, SELF);
  // The found documents, in the server's order, then the catalog entries.
  assert.deepEqual(search.found.map(keyOf), [
    `ws:${DIAGRAM}`,
    `ws:${COMPONENT}`,
    `ws:${PRODUCT}`,
    "catalog:catalog/aws/storage/archives",
    "catalog:catalog/aws/arch-gateway",
  ]);
  assert.deepEqual(search.found[0], {
    source: "ws",
    documentId: DIAGRAM,
    title: "Architecture overview",
    kind: "diagram",
  });
});

test("the catalog entries are the local catalog's, ranked and filtered as the completion's catalog search, no icon-only vendor", async () => {
  const reads = readsWith(async () => page([]));
  for (const query of ["arch", "lamb", "", "  Arch  "]) {
    const search = await identity.searchIdentity(
      reads,
      query,
      new AbortController().signal,
      { selfId: SELF, workspace: true, filter: "catalog" },
    );
    // What the picker's old search listed for the Catalog view: the completion's candidates.
    const before = await items.loadCandidates(
      { client: {}, catalog: () => CATALOG },
      "catalog",
      query,
      new AbortController().signal,
    );
    assert.deepEqual(search.found, before.map(picker.pickOf), query);
    assert.deepEqual(
      search.found,
      picker.catalogPicks(CATALOG, query),
      `${query}: catalogPicks`,
    );
    assert.ok(
      search.found.every((pick) => !pick.ref.startsWith("catalog/lucide/")),
      "no icon-only entry",
    );
  }
});

test("a catalog-only identity and the Catalog view read no server search", async () => {
  for (const [workspace, filter] of [
    [false, "catalog"],
    [false, "any"],
    [true, "catalog"],
  ]) {
    const calls = [];
    const reads = readsWith(async () => {
      throw new Error("not asked");
    }, calls);
    const search = await identity.searchIdentity(
      reads,
      "arch",
      new AbortController().signal,
      { selfId: SELF, workspace, filter },
    );
    assert.deepEqual(calls, [], `${workspace} ${filter}: no server read`);
    assert.equal(search.status, "ready");
    assert.deepEqual(search.found.map(keyOf), [
      "catalog:catalog/aws/storage/archives",
      "catalog:catalog/aws/arch-gateway",
    ]);
  }
});

test("the Diagrams and Products views ask for their kinds alone, with no catalog entry; whatever is no identity is not offered", async () => {
  for (const [filter, kinds] of [
    ["diagram", ["diagram", "component"]],
    ["product", ["product"]],
  ]) {
    const asked = [];
    const reads = readsWith(async (options) => {
      asked.push(options);
      return page([
        found(DIAGRAM, "diagram", "Architecture overview"),
        // Never an identity: a document, nor a part of a diagram.
        found(DOC, "doc", "Arch notes"),
        found(DIAGRAM, "diagram", "Architecture overview", {
          part: { type: "element", id: "api", label: "API", labelRanges: [] },
        }),
      ]);
    });
    const search = await identity.searchIdentity(
      reads,
      "arch",
      new AbortController().signal,
      { selfId: SELF, workspace: true, filter },
    );
    assert.deepEqual(asked[0].kinds, kinds, filter);
    assert.deepEqual(asked[0].partTypes, ["asset"], filter);
    assert.deepEqual(search.found.map(keyOf), [`ws:${DIAGRAM}`], filter);
  }
});

test("a product without a catalog entry is listed but refused; a linked one is offered", async () => {
  const reads = readsWith(async () =>
    page([
      found(PRODUCT, "product", "Arch platform"),
      found(LINKED, "product", "Arch linked"),
    ]),
  );
  const search = await identity.searchIdentity(
    reads,
    "arch",
    new AbortController().signal,
    { selfId: SELF, workspace: true, filter: "product" },
  );
  const bound = new Map([[LINKED, "catalog/aws/arch-gateway"]]);
  const rows = dialog.resultRows(
    search.found.map((pick) => picker.withProductCatalog(pick, bound)),
    picker.identityRefusal,
  );
  assert.deepEqual(
    rows.nodes.map((node) => [node.id, node.disabled === true]),
    [
      [`ws:${PRODUCT}`, true],
      [`ws:${LINKED}`, false],
    ],
  );
  assert.deepEqual([...rows.picks.keys()], [`ws:${LINKED}`]);
});

test("identity searches are debounced per keystroke and an older answer never replaces a newer query's", async () => {
  const timers = [];
  const fake = {
    set: (fn, ms) => {
      const timer = { fn, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clear: (timer) => {
      if (timer) timer.cleared = true;
    },
  };
  const asked = [];
  const reads = readsWith(
    (options) =>
      new Promise((resolve) =>
        asked.push({ query: options.query, signal: options.signal, resolve }),
      ),
  );
  const answers = [];
  const searcher = mention.mentionSearcher(
    (query, signal) =>
      identity.searchIdentity(reads, query, signal, {
        selfId: SELF,
        workspace: true,
        filter: "diagram",
        timers: fake,
      }),
    (got) => answers.push(got),
    { timers: fake },
  );
  // Three keystrokes: only the last one's debounce is left to fire.
  searcher.ask("a");
  searcher.ask("ar");
  searcher.ask("arc");
  assert.deepEqual(
    timers.map((timer) => [timer.ms, timer.cleared]),
    [
      [60, true],
      [60, true],
      [60, false],
    ],
  );
  timers[2].fn();
  assert.deepEqual(
    asked.map((a) => a.query),
    ["arc"],
  );
  // A newer query asked before "arc" answered aborts "arc"'s request.
  searcher.ask("arch");
  assert.equal(asked[0].signal.aborted, true);
  timers.at(-1).fn();
  assert.deepEqual(
    asked.map((a) => a.query),
    ["arc", "arch"],
  );
  // Out of order: "arch" answers first, then the older "arc".
  asked[1].resolve(page([found(DIAGRAM, "diagram", "for arch")]));
  await new Promise((resolve) => setTimeout(resolve, 0));
  asked[0].resolve(page([found(COMPONENT, "component", "for arc")]));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    answers.map((a) => a.query),
    ["arch"],
    "the older answer is dropped",
  );
  assert.deepEqual(answers[0].search.found.map(keyOf), [`ws:${DIAGRAM}`]);
  // The picker lists an answer only for its own query: "archi" typed since is loading.
  assert.deepEqual(identity.identityResults("arch", answers[0]), {
    status: "ready",
    found: answers[0].search.found,
  });
  assert.deepEqual(identity.identityResults("archi", answers[0]), {
    status: "loading",
    found: [],
  });
  assert.deepEqual(identity.identityResults("arch", null), {
    status: "loading",
    found: [],
  });
  searcher.stop();
});

test("a hung reference search ends as failed at the picker's deadline, its request aborted; a server error fails too", async () => {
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
  const pending = identity.searchIdentity(
    reads,
    "arch",
    new AbortController().signal,
    {
      selfId: SELF,
      workspace: true,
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
  await new Promise((resolve) => setTimeout(resolve, 0));
  fire();
  const search = await pending;
  assert.equal(search.status, "failed");
  assert.equal(aborted, true, "the hung request is aborted");
  // The catalog entries of this query are read here: kept.
  assert.deepEqual(search.found.map(keyOf), [
    "catalog:catalog/aws/storage/archives",
    "catalog:catalog/aws/arch-gateway",
  ]);
  const refused = await identity.searchIdentity(
    readsWith(async () => {
      throw Object.assign(new Error("unavailable"), { status: 503 });
    }),
    "arch",
    new AbortController().signal,
    { selfId: SELF, workspace: true, filter: "diagram" },
  );
  assert.deepEqual(refused, { status: "failed", found: [] });
});

test("a kind view with nothing typed lists through listPicks, which never asks the full-text search", async () => {
  for (const filter of [
    "any",
    "diagram",
    "doc",
    "story",
    "project",
    "product",
  ]) {
    const calls = [];
    const listed = (name) => async () => {
      calls.push(name);
      return page([]);
    };
    const reads = {
      client: {
        searchDocuments: async () => {
          calls.push("searchDocuments");
          throw new Error("listPicks is no full-text search");
        },
        listDocuments: listed("listDocuments"),
        listLibrary: listed("listLibrary"),
        listRecent: listed("listRecent"),
      },
      catalog: () => CATALOG,
    };
    await picker.listPicks(reads, filter, new AbortController().signal, SELF);
    assert.ok(
      !calls.includes("searchDocuments"),
      `${filter}: no full-text search`,
    );
    assert.ok(calls.includes("listDocuments"), `${filter}: the person's lists`);
  }
});

// ── The panel ──────────────────────────────────────────────────────────────────────────────

const host = document.createElement("div");
document.body.append(host);
const tree = createRoot(host);
after(() => act(async () => tree.unmount()));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let opened = 0;
const render = (props) =>
  act(async () => {
    tree.render(
      h(dialog.ReferencePickerPanel, {
        // A panel of its own for each test: nothing typed, nothing answered.
        key: String(++opened),
        selfId: SELF,
        onChoice() {},
        identity: { workspace: true },
        ...props,
      }),
    );
    await wait(20);
  });

const type = (text) =>
  act(async () => {
    const input = host.querySelector('[data-slot="reference-search"]');
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    ).set;
    setter.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    await wait(0);
  });

const settle = (ms = 150) =>
  act(async () => {
    await wait(ms);
  });

const referenceRequests = () =>
  requests.filter((url) => url.pathname === "/api/v1/search");
const resultIds = () =>
  [
    ...host.querySelectorAll('[data-slot="reference-results"] [data-tree-id]'),
  ].map((row) => row.getAttribute("data-tree-id"));

test("the identity panel lists exactly what the reference search answered, says it is looking meanwhile, and refuses an unlinked product", async () => {
  requests.length = 0;
  let release = null;
  answerSearch = () =>
    new Promise((resolve) => {
      release = () =>
        resolve(
          json(200, {
            items: [
              found(DIAGRAM, "diagram", "Zebrafinch map"),
              found(PRODUCT, "product", "Zebrafinch platform"),
            ],
            nextCursor: null,
          }),
        );
    });
  await render({});
  await type("zebrafinch");
  await settle();
  assert.ok(
    host.querySelector('[data-slot="reference-search-loading"]'),
    "the result area says the search is looking",
  );
  assert.equal(
    dialog.PICKER_LABELS.searching,
    "Looking for diagrams, components and catalog entries…",
  );
  assert.match(
    host.querySelector('[data-slot="reference-search-loading"]').textContent,
    new RegExp(dialog.PICKER_LABELS.searching),
  );
  assert.equal(
    host.querySelector('[data-slot="reference-results"]'),
    null,
    "no rows while the answer is pending",
  );
  const asked = referenceRequests();
  assert.equal(asked.length, 1, "one request for the one query");
  const params = asked[0].searchParams;
  assert.equal(params.get("objective"), "reference");
  assert.equal(params.get("query"), "zebrafinch");
  assert.equal(params.get("target"), SELF);
  assert.equal(params.get("partTypes"), "asset");
  assert.equal(params.get("kinds"), "diagram,component,product");
  release();
  await settle(50);
  assert.equal(
    host.querySelector('[data-slot="reference-search-loading"]'),
    null,
  );
  // The server leaves out the document and what includes it: the panel adds nothing to its answer.
  assert.deepEqual(resultIds(), [`ws:${DIAGRAM}`, `ws:${PRODUCT}`]);
  const product = host.querySelector(`[data-tree-id="ws:${PRODUCT}"]`);
  assert.equal(product.getAttribute("aria-disabled"), "true");
  assert.match(product.textContent, new RegExp(picker.PRODUCT_NOT_LINKED));
  const diagram = host.querySelector(`[data-tree-id="ws:${DIAGRAM}"]`);
  assert.notEqual(diagram.getAttribute("aria-disabled"), "true");
  assert.ok(
    referenceRequests().every(
      (url) => url.searchParams.get("objective") === "reference",
    ),
    "no full-text search",
  );
});

test("the identity panel says inline that the search failed, and lists no earlier answer as this one's", async () => {
  requests.length = 0;
  answerSearch = (url) =>
    url.searchParams.get("query") === "zebrafinch"
      ? json(200, {
          items: [found(DIAGRAM, "diagram", "Zebrafinch map")],
          nextCursor: null,
        })
      : json(503, { error: "unavailable" });
  await render({});
  await type("zebrafinch");
  await settle();
  assert.deepEqual(resultIds(), [`ws:${DIAGRAM}`]);
  await type("zebrafinches");
  await settle();
  const failed = host.querySelector('[data-slot="reference-search-failed"]');
  assert.ok(failed, "the result area says the search failed");
  assert.match(failed.textContent, new RegExp(dialog.PICKER_LABELS.failed));
  assert.deepEqual(resultIds(), [], "the earlier answer is not listed");
  assert.equal(
    host.querySelectorAll('[data-slot="reference-search-failed"]').length,
    1,
    "said once",
  );
});

test("a cleared and retyped identity query is asked afresh: the answer it had before is not listed meanwhile", async () => {
  requests.length = 0;
  let hang = false;
  answerSearch = () =>
    hang
      ? new Promise(() => {})
      : json(200, {
          items: [found(DIAGRAM, "diagram", "Zebrafinch map")],
          nextCursor: null,
        });
  await render({});
  await type("zebrafinch");
  await settle();
  assert.deepEqual(resultIds(), [`ws:${DIAGRAM}`]);
  await type("");
  await settle();
  hang = true;
  await type("zebrafinch");
  await settle();
  assert.ok(
    host.querySelector('[data-slot="reference-search-loading"]'),
    "the picker says it is looking again",
  );
  assert.deepEqual(resultIds(), [], "the earlier answer is not listed");
});

test("a typed identity query never reaches the kind view's list reads, only the reference search", async () => {
  requests.length = 0;
  answerSearch = () =>
    json(200, {
      items: [found(DIAGRAM, "diagram", "Zebrafinch map")],
      nextCursor: null,
    });
  await render({});
  await act(async () => {
    host.querySelector('[data-filter="diagram"]').click();
    await wait(0);
  });
  await settle(300);
  // Nothing typed: the Diagrams view lists the person's lists (`listPicks`).
  assert.ok(
    requests.some((url) => url.pathname === "/api/v1/me/recent"),
    "the empty Diagrams view reads the person's lists",
  );
  const before = requests.length;
  await type("zebrafinch");
  await settle(300);
  const since = requests.slice(before);
  assert.ok(since.length > 0, "the typed query is asked");
  assert.deepEqual(
    since.map((url) => `${url.pathname} ${url.searchParams.get("objective")}`),
    since.map(() => "/api/v1/search reference"),
    "only the reference search: no list read, no full-text search",
  );
  assert.equal(since[0].searchParams.get("kinds"), "diagram,component");
  assert.deepEqual(resultIds(), [`ws:${DIAGRAM}`]);
});
