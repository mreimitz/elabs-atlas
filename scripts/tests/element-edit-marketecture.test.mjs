/**
 * DG-286 M3 — the element edit modal on a marketecture (`src/state/element-edit.ts` with
 * `src/spec/dialect/marketecture-element-edit.ts`), against the real diagram store and undo
 * history: a region, tile, caption, badge and arrow open in the modal, the slide's own root does
 * not; a relabel keeps a bare string tile a string, any other key turns it into a map; a change
 * that would move a derived id writes the current id instead (§8.5); a new region type drops the
 * columns or chevrons it does not take; an arrow's ends are never written; a delete takes what is
 * inside a region, the arrows touching it and the notes on it; Save and delete are one undo step
 * each.
 */
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
globalThis.localStorage = {
  getItem: () => null,
  setItem() {},
  removeItem() {},
};
globalThis.window = {
  location: { hash: "#home", pathname: "/", search: "" },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false }),
};
globalThis.Element = class Element {};
const head = { appendChild() {}, insertBefore() {}, firstChild: null };
globalThis.document = {
  head,
  documentElement: {
    getAttribute: () => null,
    setAttribute() {},
    dataset: {},
    style: {},
    classList: { add() {}, remove() {}, contains: () => false },
  },
  hidden: false,
  getElementsByTagName: () => [head],
  createElement: () => ({ appendChild() {} }),
  createTextNode: () => ({}),
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  getElementById: () => null,
};
const server = await ssrTestServer(root);
after(() => server.close());
const api = {
  ...(await server.ssrLoadModule("/src/state/history.ts")),
  ...(await server.ssrLoadModule("/src/state/diagram-store.ts")),
  ...(await server.ssrLoadModule("/src/state/compile-text.ts")),
  ...(await server.ssrLoadModule("/src/state/element-edit.ts")),
  ...(await server.ssrLoadModule("/src/routes/use-hash.ts")),
};
const { modeStore } = await server.ssrLoadModule("/src/shell/mode-store.ts");
const { lensStore } = await server.ssrLoadModule("/src/shell/lens-store.ts");

const path = "marketecture/edit-modal.yaml";
const SOURCE = `# Platform, as drawn for the edit modal tests.
diagram: "2"
kind: marketecture
title: Platform
regions:
  - type: row
    title: Channels # the front
    children:
      - Web
      - Mobile
      - label: Partner API
        caption: For resellers
        badges: [Beta]
      - text: Three ways in
      - badge: New
  - type: grid
    title: Core
    columns: 2
    children: [Billing, Ledger, Web]
arrows:
  - web -> billing: pays
  - mobile -> ledger
  - web-2 -> ledger
notes:
  - at: billing
    text: Strict rules
`;

const compiled = (text = api.diagramStore.get().text) => api.compileText(text);
/** The canvas id of the edge drawn for the dialect path `p`. */
const edgeAt = (c, p) => {
  const at = Object.entries(c.origin).find(
    ([key, value]) => key.startsWith("edges[") && value === p,
  );
  assert.ok(at, `${p} is drawn`);
  return c.spec.edges[Number(/\d+/.exec(at[0])[0])].id;
};

function changedLines(before, after) {
  const a = before.split("\n");
  const b = after.split("\n");
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) out.push([a[i], b[i]]);
  }
  return out;
}

const open = (id, text = SOURCE) =>
  api.openEditSession(text, compiled(text), { kind: "element", id });
const staged = (session, values, text = SOURCE) =>
  api.stagedText(text, compiled(text), session, {
    ...session.values,
    ...values,
  });
const errors = (text) =>
  compiled(text).issues.filter((issue) => issue.severity === "error");
/** Every entry id, in document order. */
const ids = (text) => {
  const out = [];
  const visit = (children) => {
    for (const child of children) {
      out.push(child.id);
      if (child.item === "region") visit(child.children);
    }
  };
  visit(compiled(text).ast.marketecture.regions);
  return out;
};
const ID_LIST = [
  "channels",
  "web",
  "mobile",
  "partner-api",
  "caption",
  "new",
  "core",
  "billing",
  "ledger",
  "web-2",
];

beforeEach(() => {
  window.location.hash = api.toHash({ kind: "doc", path });
  lensStore.set({ ...lensStore.get(), target: "technical", position: 0 });
  modeStore.set({ modes: { ...modeStore.get().modes, [path]: "edit" } });
  api.diagramActions.load(SOURCE, path);
});

api.installHistory();

test("the source compiles clean as a marketecture", () => {
  const c = compiled(SOURCE);
  assert.deepEqual(errors(SOURCE), []);
  assert.equal(api.drawnKind(c), "marketecture");
  assert.equal(api.diagramEditable(c), true);
  assert.deepEqual(ids(SOURCE), ID_LIST);
});

test("every entry and an arrow open with their own fields; the slide's root does not", () => {
  const c = compiled(SOURCE);
  const region = open("channels");
  assert.equal(region.kind, "region");
  assert.equal(api.kindLabel(region), "Region");
  assert.equal(region.values.title, "Channels");
  assert.equal(region.values.type, "row");
  assert.equal(region.written.children, undefined, "children are not its own");
  const grid = open("core");
  assert.equal(grid.values.columns, 2);
  const layout = (session) =>
    api.tabFields("region", "layout", session.values).map((f) => f.key);
  assert.deepEqual(layout(grid), ["columns"], "a grid offers its columns");
  assert.deepEqual(layout(region), ["connector"], "a row offers chevrons");

  const bare = open("web");
  assert.equal(bare.kind, "tile");
  assert.equal(api.kindLabel(bare), "Tile");
  assert.equal(bare.values.label, "Web", "a bare string tile opens");
  assert.equal(open("billing").values.label, "Billing", "a flow-list tile");
  const card = open("partner-api");
  assert.equal(card.values.caption, "For resellers");
  assert.deepEqual(card.values.badges, ["Beta"]);

  const caption = open("caption");
  assert.equal(caption.kind, "caption");
  assert.equal(caption.values.text, "Three ways in");
  const badge = open("new");
  assert.equal(badge.kind, "badge");
  assert.equal(badge.values.badge, "New");

  const arrow = open(edgeAt(c, "arrows[0]"));
  assert.equal(arrow.kind, "arrow");
  assert.equal(api.kindLabel(arrow), "Arrow");
  assert.equal(arrow.values.label, "pays");
  assert.deepEqual([arrow.written.from, arrow.written.to], ["web", "billing"]);

  assert.equal(api.editableEntry(c, "@marketecture"), null);
});

test("a relabel keeps a bare tile a string; another key makes it a map", () => {
  // The derived id stays `web`: the entry stays a bare string.
  assert.deepEqual(
    changedLines(SOURCE, staged(open("web"), { label: "WEB" })),
    [["      - Web", "      - WEB"]],
  );
  // A new label would move `web` (and hand it to the second Web): both ids are written.
  const relabelled = staged(open("web"), { label: "Site" });
  assert.deepEqual(changedLines(SOURCE, relabelled), [
    ["      - Web", "      - { label: Site, id: web }"],
    [
      "    children: [Billing, Ledger, Web]",
      "    children: [Billing, Ledger, { label: Web, id: web-2 }]",
    ],
  ]);
  assert.deepEqual(errors(relabelled), [], "both arrows still resolve");
  assert.deepEqual(ids(relabelled), ID_LIST);

  const captioned = staged(open("mobile"), { caption: "Phones" });
  assert.deepEqual(errors(captioned), []);
  assert.deepEqual(ids(captioned), ID_LIST);
  assert.doesNotMatch(captioned, /- Mobile\n/);
  const tile = compiled(captioned).ast.marketecture.regions[0].children[1];
  assert.equal(tile.caption, "Phones");

  // A map entry changes only its own keys, comments kept; its derived id is written.
  const region = staged(open("channels"), { title: "Ways in" });
  assert.match(region, /title: Ways in # the front\n/);
  assert.deepEqual(errors(region), []);
  assert.deepEqual(ids(region), ID_LIST);

  // A caption's id does not follow its text: nothing but the text changes.
  assert.deepEqual(
    changedLines(SOURCE, staged(open("caption"), { text: "Four ways in" })),
    [["      - text: Three ways in", "      - text: Four ways in"]],
  );
});

test("a new region type drops the columns it does not take", () => {
  const text = staged(open("core"), { type: "row" });
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /columns:/);
  assert.match(text, /- type: row\n {4}title: Core\n/);
  // A columns value staged for the grid is not written once the type is a row.
  const restaged = staged(open("core"), { columns: 3, type: "band" });
  assert.doesNotMatch(restaged, /columns:/);
});

test("an arrow: the label stays the short form; its ends are never written", () => {
  const c = compiled(SOURCE);
  assert.deepEqual(
    changedLines(
      SOURCE,
      staged(open(edgeAt(c, "arrows[0]")), { label: "buys" }),
    ),
    [["  - web -> billing: pays", "  - web -> billing: buys"]],
  );
  assert.deepEqual(
    changedLines(
      SOURCE,
      staged(open(edgeAt(c, "arrows[1]")), { label: "posts" }),
    ),
    [["  - mobile -> ledger", "  - mobile -> ledger: posts"]],
  );
  const routed = staged(open(edgeAt(c, "arrows[0]")), { route: "elbow" });
  assert.deepEqual(errors(routed), []);
  const arrow = compiled(routed).ast.marketecture.arrows[0];
  assert.deepEqual(
    [arrow.from, arrow.to, arrow.label, arrow.route],
    ["web", "billing", "pays", "elbow"],
  );
});

test("Save on a badge is one undo step, and its id stays", () => {
  const session = open("new");
  assert.deepEqual(
    api.saveEditSession(session, { ...session.values, badge: "Fresh" }),
    { kind: "saved" },
  );
  const text = api.diagramStore.get().text;
  assert.match(text, /badge: Fresh/);
  assert.deepEqual(ids(text), ID_LIST);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a region takes what is inside it and the arrows touching it", () => {
  const c = compiled(SOURCE);
  const consequences = api.deleteConsequences(c, "channels", SOURCE);
  assert.deepEqual(consequences, { nested: 5, connections: 2, notes: 0 });
  assert.equal(
    api.deleteDescription(consequences),
    "5 elements inside it and 2 connections to it are deleted too. You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, "channels"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /Channels|Mobile|Partner API|web -> billing/);
  assert.deepEqual(
    ids(text),
    ["core", "billing", "ledger", "web-2"],
    "the second Web keeps web-2, so its arrow still resolves",
  );
  assert.match(text, /web-2 -> ledger/);
  assert.equal(api.historyCounts().undo, 1);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting a tile from a flow list takes its arrow and its note", () => {
  const c = compiled(SOURCE);
  const consequences = api.deleteConsequences(c, "billing", SOURCE);
  assert.deepEqual(consequences, { nested: 0, connections: 1, notes: 1 });
  assert.equal(api.deleteEditTarget(c, "billing"), true);
  const text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /Billing|Strict rules|web -> billing/);
  assert.match(text, /children: \[Ledger, Web\]/);
  assert.ok(ids(text).includes("web-2"));
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("deleting the first Web keeps the repeat's id; an arrow goes alone", () => {
  const c = compiled(SOURCE);
  assert.equal(api.deleteEditTarget(c, "web"), true);
  let text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.ok(ids(text).includes("web-2"), "the second Web keeps web-2");
  assert.match(text, /web-2 -> ledger/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);

  const arrow = edgeAt(c, "arrows[1]");
  assert.equal(
    api.deleteDescription(api.deleteConsequences(c, arrow, SOURCE)),
    "You can undo this.",
  );
  assert.equal(api.deleteEditTarget(c, arrow), true);
  text = api.diagramStore.get().text;
  assert.deepEqual(errors(text), []);
  assert.doesNotMatch(text, /mobile -> ledger/);
  assert.match(text, /- Mobile\n/);
  api.historyActions.undo();
  assert.equal(api.diagramStore.get().text, SOURCE);
});

test("the previews compile: an entry alone, a region and an arrow in their slide", () => {
  const c = compiled(SOURCE);
  const changes = {
    channels: { title: "Changed" },
    web: { label: "Changed" },
    "partner-api": { caption: "Changed" },
    caption: { text: "Changed" },
    new: { badge: "Changed" },
    [edgeAt(c, "arrows[0]")]: { label: "Changed" },
  };
  for (const [id, values] of Object.entries(changes)) {
    const session = open(id);
    const source = api.previewText(SOURCE, c, session, {
      ...session.values,
      ...values,
    });
    assert.ok(source, `${id} has a preview`);
    assert.match(source, /Changed/, source);
    const drawn = api.compileText(source);
    assert.ok(drawn.ast && drawn.spec, source);
    assert.equal(api.drawnKind(drawn), "marketecture", source);
    assert.deepEqual(
      drawn.issues.filter((issue) => issue.severity === "error"),
      [],
      source,
    );
  }
});
