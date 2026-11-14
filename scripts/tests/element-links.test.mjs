/**
 * DG-286 M6a — an architecture element's `links:` list (concept §7.2, dialect-v1.md): the
 * target grammar (`src/spec/dialect/element-links.ts`), the `link-target` warning on the item,
 * the AST (only when written), the generated schema, the element edit modal's staging and
 * write (`src/state/element-edit.ts`: a file without links saves unchanged; adding, ordering
 * and removing links writes exactly the list and keeps `docs` and `href`), and `compose_set`.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { parse } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { COMPOSE_EDITS } from "../../server/compose-edits.mjs";
import {
  DIALECT_GUIDE,
  LINK_RULES,
} from "../../server/managed/mcp/dialect-guide.mjs";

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
const links = await server.ssrLoadModule("/src/spec/dialect/element-links.ts");
const surface = await server.ssrLoadModule("/src/server-surface.ts");
const { compileText } = await server.ssrLoadModule(
  "/src/state/compile-text.ts",
);
const edit = await server.ssrLoadModule("/src/state/element-edit.ts");

const UUID = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
const OTHER = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

test("the target grammar: a workspace item, a document section, a story, a web address", () => {
  const t = links.linkTarget;
  assert.deepEqual(t(`ws/${UUID}`), { kind: "asset", id: UUID });
  assert.deepEqual(t(`ws/${UUID}#section:intro`), {
    kind: "section",
    id: UUID,
    section: "intro",
  });
  assert.deepEqual(t(`ws/${UUID}#part:notes/a/section:intro`), {
    kind: "section",
    id: UUID,
    part: "notes/a",
    section: "intro",
  });
  assert.deepEqual(t(`ws/${UUID}#story`), { kind: "story", id: UUID });
  assert.deepEqual(t(`ws/${UUID}#story:st-2m1`), {
    kind: "story",
    id: UUID,
    step: "st-2m1",
  });
  assert.deepEqual(t("https://example.com/a?b=1"), {
    kind: "web",
    url: "https://example.com/a?b=1",
  });
  for (const bad of [
    "",
    " https://example.com",
    "http://example.com",
    "https://",
    "javascript:alert(1)",
    "ws/not-a-uuid",
    `ws/${UUID.toUpperCase()}`,
    `ws/${UUID}#part:notes/a`,
    `ws/${UUID}#story:step-1`,
    `ws/${UUID}#section:intro#story`,
    `ws/${UUID}#step:x`,
    "ws/components/x.yaml",
    "relative/path",
    42,
  ])
    assert.equal(t(bad), null, String(bad));
});

const doc = (zoneLinks, nodeLinks) => `diagram: "1"
title: Links
zones:
  - id: z
    title: Zone
    owner: customer
${zoneLinks === undefined ? "" : `    links: ${zoneLinks}\n`}    children:
      - id: a
        title: A
nodes:
  - id: b
    title: B
${nodeLinks === undefined ? "" : `    links: ${nodeLinks}\n`}`;

const codes = (text) =>
  surface
    .checkDiagram(text)
    .issues.map((i) => `${i.severity}:${i.code}@${i.path}`)
    .sort();

test("valid links are quiet; each target that opens nothing is one warning on its item", () => {
  const good = `[ws/${UUID}, { to: "ws/${OTHER}#story", title: Checkout story }, https://example.com]`;
  assert.deepEqual(codes(doc(good, good)), []);
  assert.deepEqual(
    codes(
      doc(
        `[http://example.com]`,
        `[ws/${UUID}, "ws/${UUID}#part:notes/a", { to: nowhere, title: N }]`,
      ),
    ),
    [
      "warning:link-target@nodes[0].links[1]",
      "warning:link-target@nodes[0].links[2]",
      "warning:link-target@zones[0].links[0]",
    ].sort(),
  );
  // Never an error: the diagram still compiles.
  assert.ok(compileText(doc("[http://x]", undefined)).ast);
});

test("a malformed list is a definition error, not a link warning", () => {
  for (const bad of [
    "5",
    "[{ title: No target }]",
    "[{ to: ws/x, extra: 1 }]",
  ]) {
    const found = surface.checkDiagram(doc(undefined, bad)).issues;
    assert.ok(
      found.some(
        (i) => i.severity === "error" && i.path.startsWith("nodes[0].links"),
      ),
      `${bad}: ${JSON.stringify(found)}`,
    );
  }
});

test("the AST holds links as objects, in order, and has no links key when none are written", () => {
  const { ast } = compileText(
    doc(undefined, `[ws/${UUID}, { to: https://example.com, title: Site }]`),
  );
  const b = ast.nodes.find((n) => n.id === "b");
  assert.deepEqual(b.links, [
    { to: `ws/${UUID}` },
    { to: "https://example.com", title: "Site" },
  ]);
  const plain = compileText(doc(undefined, undefined)).ast;
  for (const e of [...plain.zones, ...plain.nodes])
    assert.equal("links" in e, false, e.id);
});

test("the generated schema accepts a links list and refuses a malformed one", async () => {
  const schema = JSON.parse(
    await readFile(join(root, "schema/arch-diagram.v1.schema.json"), "utf8"),
  );
  const validate = new Ajv2020({ strict: true, allErrors: true }).compile(
    schema,
  );
  const good = parse(
    doc(
      `[ws/${UUID}]`,
      `[ws/${UUID}, { to: https://example.com, title: Site }]`,
    ),
  );
  assert.ok(validate(good), JSON.stringify(validate.errors));
  assert.equal(validate(parse(doc(undefined, "[{ title: x }]"))), false);
  assert.equal(validate(parse(doc(undefined, "[{ to: a, b: c }]"))), false);
});

const SOURCE = `# Shop, as drawn for the links tests.
diagram: "1"
title: Shop
zones:
  - id: cloud
    title: Cloud # the hosted part
    owner: customer
    children:
      - id: api
        title: API
        docs: https://example.com/api-docs
        href: https://example.com/api
nodes:
  - id: web
    title: Web
`;

function session(text, id) {
  const compiled = compileText(text);
  const opened = edit.openEditSession(text, compiled, { kind: "element", id });
  assert.ok(opened, `${id} opens`);
  return { compiled, opened };
}

test("a node and a zone offer the links field on the Reference tab; a file without links saves unchanged", () => {
  for (const kind of ["node", "zone"]) {
    const field = edit.EDIT_FIELDS[kind].find((f) => f.key === "links");
    assert.equal(field?.control, "links", kind);
    assert.equal(field.tab, "reference", kind);
  }
  for (const id of ["api", "cloud", "web"]) {
    const { compiled, opened } = session(SOURCE, id);
    assert.equal("links" in opened.values, false, id);
    assert.equal(edit.isDirty(opened, opened.values), false, id);
    assert.deepEqual(edit.elementPatch(opened, opened.values), {}, id);
    assert.equal(
      edit.stagedText(SOURCE, compiled, opened, opened.values),
      SOURCE,
      id,
    );
  }
});

test("adding links writes the list beside docs and href; a title is written only when there is one", () => {
  const { compiled, opened } = session(SOURCE, "api");
  const staged = {
    ...opened.values,
    links: edit.encodeLinks([
      { to: `ws/${UUID}`, title: "Payments design" },
      { to: "https://example.com/status" },
      { to: `ws/${OTHER}#story`, title: "Checkout: the story" },
    ]),
  };
  assert.equal(edit.isDirty(opened, staged), true);
  const next = edit.stagedText(SOURCE, compiled, opened, staged);
  assert.equal(
    next,
    SOURCE.replace(
      "        href: https://example.com/api\n",
      `        href: https://example.com/api\n        links: [{ to: ws/${UUID}, title: Payments design }, https://example.com/status, { to: ws/${OTHER}#story, title: "Checkout: the story" }]\n`,
    ),
  );
  const api = compileText(next).ast.nodes.find((n) => n.id === "api");
  assert.equal(api.docs, "https://example.com/api-docs");
  assert.equal(api.href, "https://example.com/api");
  assert.deepEqual(api.links, [
    { to: `ws/${UUID}`, title: "Payments design" },
    { to: "https://example.com/status" },
    { to: `ws/${OTHER}#story`, title: "Checkout: the story" },
  ]);
  assert.deepEqual(codes(next), []);
});

test("reordering and removing links rewrites exactly the list; removing the last removes the key", () => {
  const WITH = SOURCE.replace(
    "    title: Web\n",
    `    title: Web\n    links:\n      - ws/${UUID}\n      - to: https://example.com\n        title: Site\n`,
  );
  const { compiled, opened } = session(WITH, "web");
  assert.deepEqual(edit.stagedLinks(opened.values.links), [
    { to: `ws/${UUID}` },
    { to: "https://example.com", title: "Site" },
  ]);
  assert.equal(edit.stagedText(WITH, compiled, opened, opened.values), WITH);
  const swapped = edit.stagedText(WITH, compiled, opened, {
    ...opened.values,
    links: [...opened.values.links].reverse(),
  });
  assert.equal(
    swapped,
    SOURCE.replace(
      "    title: Web\n",
      `    title: Web\n    links: [{ to: https://example.com, title: Site }, ws/${UUID}]\n`,
    ),
  );
  const none = edit.stagedText(WITH, compiled, opened, {
    ...opened.values,
    links: [],
  });
  assert.equal(none, SOURCE);
});

test("a zone's links are written on the zone, its comment and children kept", () => {
  const { compiled, opened } = session(SOURCE, "cloud");
  const next = edit.stagedText(SOURCE, compiled, opened, {
    ...opened.values,
    links: edit.encodeLinks([{ to: `ws/${UUID}#section:intro` }]),
  });
  assert.match(next, /title: Cloud # the hosted part\n/);
  assert.deepEqual(
    compileText(next).ast.zones.find((z) => z.id === "cloud").links,
    [{ to: `ws/${UUID}#section:intro` }],
  );
  assert.deepEqual(
    compileText(next).ast.nodes.find((n) => n.id === "api").parent,
    "cloud",
  );
});

test("compose_set and compose_add_nodes write links lists (MCP)", () => {
  const set = COMPOSE_EDITS.compose_set({
    target: "web",
    patch: {
      links: [`ws/${UUID}`, { to: "https://example.com", title: "Site" }],
    },
  });
  const next = set.edit(SOURCE, compileText(SOURCE).ast, surface);
  assert.equal(
    next,
    SOURCE.replace(
      "    title: Web\n",
      `    title: Web\n    links: [ws/${UUID}, { to: https://example.com, title: Site }]\n`,
    ),
  );
  assert.equal(
    surface.nodeItem({
      id: "queue",
      links: [{ to: `ws/${UUID}`, title: "Q" }],
    }),
    `- id: queue\n  links: [{ to: ws/${UUID}, title: Q }]\n`,
  );
});

test("guide write explains links in a section of its own; the key lists name the key only", async () => {
  // The key lists of the dialect guide (DIALECT_GUIDE) name links on zones and nodes;
  // the grammar sits in guide write's links section (spec_guide's until DG-333).
  for (const line of DIALECT_GUIDE.split("\n").filter((l) =>
    /^- (zones|nodes) /.test(l),
  ))
    assert.match(line, /docs \(a URL\), links, status/);
  const rules = LINK_RULES.join("\n");
  for (const pattern of [
    /ws\/<id>#section:<heading id>/,
    /ws\/<id>#part:<part path>\/section:<heading id>/,
    /ws\/<id>#story, or ws\/<id>#story:<step id>/,
    /https:\/\//,
    /\{ to, title \}/,
    /link-target warning/,
  ])
    assert.match(rules, pattern);
  const tools = await readFile(
    join(root, "server/managed/mcp/guide.mjs"),
    "utf8",
  );
  assert.match(tools, /links: LINK_RULES/);
});
