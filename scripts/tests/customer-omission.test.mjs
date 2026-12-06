/**
 * DG-138 step 6: customer omission (`src/viewer/customer-omission.ts`). Each removal on its own
 * with the exact customer text (every other byte kept), components and references, the
 * compiled result (no new diagnostics, no internal node), the text (no removed id, title or
 * description, comments included), identity without internal elements, a corpus property run
 * over the checked-in diagrams, and the figure renderer's customer branch (accepted, keyed
 * apart, laid out again without the internal elements).
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseDocument } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  BASE_DIALECT_FIXTURES,
  BASE_KIND_CORPUS,
} from "./helpers/dialect-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// A live server, not `runnerImport`: the layout loads ELK lazily, as the renderer does.
const server = await ssrTestServer(root);
after(() => server.close());
const M = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/customer-omission-entry.ts`,
);

const lines = (...rows) => rows.join("\n") + "\n";
const noFiles = new Map();
const compile = (text, files = noFiles) => M.compileText(text, { files });
const issueKeys = (compiled) =>
  compiled.issues.map(
    (entry) => `${entry.severity} ${entry.code}: ${entry.message}`,
  );
/** Every diagnostic of `after` was already there before the omission. */
function noNewDiagnostics(before, after) {
  const known = new Set(issueKeys(before));
  assert.deepEqual(
    issueKeys(after).filter((entry) => !known.has(entry)),
    [],
    "the customer text has new diagnostics",
  );
}
const nodeIds = (compiled) => compiled.graph.nodes.map((node) => node.id);
/** No removed id, title or description anywhere in `text`, comments included. */
function leaksNothing(text, words) {
  for (const word of words) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.doesNotMatch(
      text,
      new RegExp(`(?<![\\w-])${escaped}(?![\\w-])`, "i"),
      `"${word}" is still in the customer text`,
    );
  }
}

test("an internal node is removed with its lines; every other byte stays", () => {
  const text = lines(
    "diagram: 1",
    "title: Shop # the shop",
    "nodes:",
    "  - id: web",
    "    title: Web",
    "  - id: secret",
    "    title: Secret",
    "    audience: internal",
    "  - id: db",
    "    title: DB",
  );
  assert.equal(
    M.customerText(text),
    lines(
      "diagram: 1",
      "title: Shop # the shop",
      "nodes:",
      "  - id: web",
      "    title: Web",
      "  - id: db",
      "    title: DB",
    ),
  );
});

test("an internal zone is removed with everything inside it, nested or by parent", () => {
  const text = lines(
    "diagram: 1",
    "zones:",
    "  - id: shop",
    "    title: Shop",
    "    children:",
    "      - id: web",
    "        title: Web",
    "  - id: back",
    "    title: Back Office",
    "    audience: internal",
    "    children:",
    "      - id: ledger",
    "        title: Ledger",
    "      - id: inner",
    "        title: Inner",
    "        children:",
    "          - id: deep",
    "            title: Deep",
    "nodes:",
    "  - id: clerk",
    "    title: Clerk",
    "    parent: back",
    "  - id: guest",
    "    title: Guest",
    "flows:",
    "  - guest -> web",
    "  - clerk -> ledger",
  );
  const out = M.customerText(text);
  assert.equal(
    out,
    lines(
      "diagram: 1",
      "zones:",
      "  - id: shop",
      "    title: Shop",
      "    children:",
      "      - id: web",
      "        title: Web",
      "nodes:",
      "  - id: guest",
      "    title: Guest",
      "flows:",
      "  - guest -> web",
    ),
  );
  assert.deepEqual(nodeIds(compile(out)).sort(), ["guest", "shop", "web"]);
});

test("a flow touching a removed node goes, in each flow form", () => {
  const text = lines(
    "diagram: 1",
    "nodes:",
    "  - { id: a, title: A }",
    "  - { id: b, title: B }",
    "  - { id: x, title: X, audience: internal }",
    "flows:",
    "  - a -> b",
    "  - a -> x",
    "  - x <- b",
    '  - "x <-> a": both ways',
    "  - { from: b, to: x, label: object }",
    "  - b -> a",
  );
  assert.equal(
    M.customerText(text),
    lines(
      "diagram: 1",
      "nodes:",
      "  - { id: a, title: A }",
      "  - { id: b, title: B }",
      "flows:",
      "  - a -> b",
      "  - b -> a",
    ),
  );
});

test("a chain is cut at the removed node: both hops go, no bridging flow, both ends stay", () => {
  const text = lines(
    "diagram: 1",
    "nodes:",
    "  - { id: a, title: A }",
    "  - { id: x, title: Relay, audience: internal }",
    "  - { id: c, title: C }",
    "flows:",
    "  - a -> x",
    "  - x -> c",
  );
  const out = M.customerText(text);
  assert.equal(
    out,
    lines(
      "diagram: 1",
      "nodes:",
      "  - { id: a, title: A }",
      "  - { id: c, title: C }",
      "flows: []",
    ),
  );
  const compiled = compile(out);
  assert.equal(compiled.ok, true);
  assert.deepEqual(nodeIds(compiled).sort(), ["a", "c"]);
  assert.equal(compiled.graph.edges.length, 0);
});

test("a zone left empty goes, repeated upwards; a zone empty as written stays", () => {
  const text = lines(
    "diagram: 1",
    "zones:",
    "  - id: outer",
    "    title: Outer",
    "    children:",
    "      - id: middle",
    "        title: Middle",
    "        children:",
    "          - id: x",
    "            title: X",
    "            audience: internal",
    "  - id: kept",
    "    title: Kept",
    "    children:",
    "      - { id: k, title: K }",
    "      - { id: y, title: Y, audience: internal }",
    "  - id: placeholder",
    "    title: Placeholder",
    "    kind: generic",
  );
  assert.equal(
    M.customerText(text),
    lines(
      "diagram: 1",
      "zones:",
      "  - id: kept",
      "    title: Kept",
      "    children:",
      "      - { id: k, title: K }",
      "  - id: placeholder",
      "    title: Placeholder",
      "    kind: generic",
    ),
  );
});

test("notes, supports, acts and qualified references naming a removed id go; peers and stages stay", () => {
  const text = lines(
    "diagram: 1",
    "acts:",
    "  - [front, vault]",
    "  - [back]",
    "zones:",
    "  - id: front",
    "    title: Front",
    "    peers: compare",
    "    stages: [In, Out]",
    "    children:",
    "      - id: lane1",
    "        title: Lane 1",
    "        children:",
    "          - { id: a, title: A, stage: In }",
    "          - { id: b, title: B, stage: Out, supports: [a, s] }",
    "          - { id: s, title: S, audience: internal }",
    "  - id: vault",
    "    title: Vault",
    "    audience: internal",
    "    children:",
    "      - { id: v, title: V }",
    "  - id: back",
    "    title: Back",
    "    children:",
    "      - id: c",
    "        title: C",
    "        supports:",
    "          - t",
    "      - { id: t, title: T, audience: internal }",
    "flows:",
    "  - a -> b",
    "  - b -> c",
    "notes:",
    "  - { at: s, text: private }",
    "  - at: v",
    "    text: also private",
    "  - { at: a, text: public }",
  );
  const before = compile(text);
  assert.equal(before.ok, true, issueKeys(before).join("\n"));
  const out = M.customerText(text);
  assert.equal(
    out,
    lines(
      "diagram: 1",
      "acts:",
      "  - [front]",
      "  - [back]",
      "zones:",
      "  - id: front",
      "    title: Front",
      "    peers: compare",
      "    stages: [In, Out]",
      "    children:",
      "      - id: lane1",
      "        title: Lane 1",
      "        children:",
      "          - { id: a, title: A, stage: In }",
      "          - { id: b, title: B, stage: Out, supports: [a] }",
      "  - id: back",
      "    title: Back",
      "    children:",
      "      - id: c",
      "        title: C",
      "flows:",
      "  - a -> b",
      "  - b -> c",
      "notes:",
      "  - { at: a, text: public }",
    ),
  );
  noNewDiagnostics(before, compile(out));
});

test("story: callouts on removed elements go, targets shrink, a step left without targets goes", () => {
  const text = lines(
    "diagram: 1",
    "nodes:",
    "  - { id: a, title: A }",
    "  - { id: b, title: B }",
    "  - { id: x, title: X, audience: internal }",
    "flows:",
    "  - a -> b",
    "  - b -> x",
    "story:",
    "  steps:",
    "    - id: st-one",
    "      title: One",
    "      targets: [a, x, b -> x, a -> b]",
    "      callouts:",
    "        - { at: x, text: hidden }",
    "        - { at: a, text: shown }",
    "    - id: st-two",
    "      title: Two",
    "      targets:",
    "        - x",
    "        - b -> x",
    "      callouts:",
    "        - { at: x, text: hidden }",
    "    - id: st-three",
    "      title: Three",
    "      targets: [b]",
    "      callouts:",
    "        - { at: x, text: only hidden }",
  );
  const before = compile(text);
  const out = M.customerText(text);
  assert.equal(
    out,
    lines(
      "diagram: 1",
      "nodes:",
      "  - { id: a, title: A }",
      "  - { id: b, title: B }",
      "flows:",
      "  - a -> b",
      "story:",
      "  steps:",
      "    - id: st-one",
      "      title: One",
      "      targets: [a, a -> b]",
      "      callouts:",
      "        - { at: a, text: shown }",
      "    - id: st-three",
      "      title: Three",
      "      targets: [b]",
    ),
  );
  noNewDiagnostics(before, compile(out));
  // Every step gone: the story stays explicitly empty, so no implicit story appears instead.
  const only = lines(
    "diagram: 1",
    "nodes:",
    "  - { id: a, title: A }",
    "  - { id: x, title: X, audience: internal }",
    "flows:",
    "  - a -> x: { step: 1 }",
    "story:",
    "  steps:",
    "    - title: Hidden",
    "      targets: [x]",
  );
  assert.equal(
    M.customerText(only),
    lines(
      "diagram: 1",
      "nodes:",
      "  - { id: a, title: A }",
      "flows: []",
      "story:",
      "  steps: []",
    ),
  );
});

const tenant = lines(
  "diagram: 1",
  "title: Tenant",
  "nodes:",
  "  - id: app",
  "    title: App",
  "  # keys never leave the tenant",
  "  - id: keys",
  "    title: Key Store",
  "    description: HSM-backed key custody",
  "    audience: internal",
  "flows:",
  "  - app -> keys",
);
const tenantFiles = new Map([
  ["parts/tenant.yaml", { text: tenant, mtime: 1 }],
]);
const withTenant = (extra = []) =>
  lines(
    "diagram: 1",
    "nodes:",
    "  - id: client",
    "    title: Client",
    "  - id: tenant",
    "    title: Tenant",
    "    ref: ws/parts/tenant",
    "    expand: true",
    ...extra,
    "flows:",
    "  - client -> tenant.app",
    "  - client -> tenant.keys",
    "story:",
    "  steps:",
    "    - title: App",
    "      targets: [tenant.app, tenant.keys]",
    "      callouts:",
    "        - { at: tenant.keys, text: custody }",
  );

test("components: an internal element inside an expanded reference is left out before composition", () => {
  const source = { yaml: withTenant(), files: tenantFiles, catalog: undefined };
  const before = compile(source.yaml, source.files);
  assert.equal(before.ok, true, issueKeys(before).join("\n"));
  assert.ok(nodeIds(before).includes("tenant.keys"));
  const customer = M.customerSource(source);
  assert.notEqual(customer, source);
  assert.equal(
    source.files.get("parts/tenant.yaml").text,
    tenant,
    "input kept",
  );
  const part = customer.files.get("parts/tenant.yaml");
  assert.equal(part.mtime, 1);
  assert.equal(
    part.text,
    lines(
      "diagram: 1",
      "title: Tenant",
      "nodes:",
      "  - id: app",
      "    title: App",
      "flows: []",
    ),
  );
  assert.equal(
    customer.yaml,
    lines(
      "diagram: 1",
      "nodes:",
      "  - id: client",
      "    title: Client",
      "  - id: tenant",
      "    title: Tenant",
      "    ref: ws/parts/tenant",
      "    expand: true",
      "flows:",
      "  - client -> tenant.app",
      "story:",
      "  steps:",
      "    - title: App",
      "      targets: [tenant.app]",
    ),
  );
  const after = compile(customer.yaml, customer.files);
  assert.deepEqual(nodeIds(after).sort(), ["client", "tenant", "tenant.app"]);
  noNewDiagnostics(before, after);
  leaksNothing(customer.yaml + part.text, [
    "keys",
    "tenant.keys",
    "Key Store",
    "HSM-backed key custody",
    "custody",
  ]);
});

test("components: a reference node marked internal is removed with its expansion", () => {
  const source = {
    yaml: withTenant(["    audience: internal"]),
    files: tenantFiles,
    catalog: undefined,
  };
  const before = compile(source.yaml, source.files);
  assert.equal(before.ok, true, issueKeys(before).join("\n"));
  assert.ok(nodeIds(before).includes("tenant.app"));
  const customer = M.customerSource(source);
  assert.equal(
    customer.yaml,
    lines(
      "diagram: 1",
      "nodes:",
      "  - id: client",
      "    title: Client",
      "flows: []",
      "story:",
      "  steps: []",
    ),
  );
  const after = compile(customer.yaml, customer.files);
  assert.deepEqual(nodeIds(after), ["client"]);
  noNewDiagnostics(before, after);
});

const mixed = lines(
  "diagram: 1",
  "title: Payments",
  "zones:",
  "  - id: edge",
  "    title: Edge",
  "    children:",
  "      - id: gw",
  "        title: Gateway",
  "      # The vault keeps the signing keys.",
  "      - id: vault",
  "        title: Secret Vault",
  "        description: Holds signing keys",
  "        audience: internal",
  "      - id: api",
  "        title: Public API",
  "  - id: ops # operations corner",
  "    title: Ops Corner",
  "    description: Runbooks and pager",
  "    audience: internal",
  "    children:",
  "      - id: pager",
  "        title: Pager Bridge",
  "  - id: lab",
  "    title: Lab",
  "    children:",
  "      - id: sandbox",
  "        title: Sandbox Rig",
  "        audience: internal",
  "nodes:",
  "  - id: user",
  "    title: User",
  "  - id: audit",
  "    title: Audit Trail",
  "    parent: edge",
  "    supports: [vault, gw]",
  "flows:",
  "  - user -> gw",
  "  - gw -> vault # sign",
  "  - vault -> api",
  '  - "pager -> api": wakes',
  "  - { from: api, to: sandbox, label: tests }",
  "  # replies skip the Secret Vault",
  "  - api -> user",
  "notes:",
  "  - { at: vault, text: rotated nightly }",
  "  - { at: gw, text: entry point }",
  "story:",
  "  steps:",
  "    - title: Request",
  "      targets: [user, gw, vault]",
  "      callouts:",
  "        - { at: vault, text: signs }",
  "        - { at: gw, text: checks }",
  "    - title: Backstage",
  "      targets: [ops, gw -> vault]",
  "    - title: Answer",
  "      targets: [api -> user] # back to the user, not to ops",
);

test("the customer text compiles without new diagnostics and names nothing it left out", () => {
  const before = compile(mixed);
  assert.equal(before.ok, true, issueKeys(before).join("\n"));
  const out = M.customerText(mixed);
  const after = compile(out);
  assert.equal(after.ok, true);
  noNewDiagnostics(before, after);
  assert.deepEqual(
    nodeIds(after).sort(),
    ["api", "audit", "edge", "gw", "user"]
      .concat(nodeIds(after).filter((id) => id.startsWith("note")))
      .sort(),
  );
  leaksNothing(out, [
    "vault",
    "Secret Vault",
    "Holds signing keys",
    "signing keys",
    "ops",
    "Ops Corner",
    "Runbooks and pager",
    "pager",
    "Pager Bridge",
    "sandbox",
    "Sandbox Rig",
    "lab",
    "rotated nightly",
  ]);
  // Comments on kept lines that name nothing removed stay.
  assert.match(out, /\n {2}- id: user\n/);
  assert.doesNotMatch(out, /back to the user/, "names ops: removed");
});

/** Every checked-in diagram: workspace files, test fixtures, the base corpus and valid dialect
 * fixtures (read only). */
function corpus() {
  const files = [];
  // Product and project descriptors, not diagrams. DG-533: whiteboards are no diagrams either
  // (their fixtures include deliberately broken YAML); their own format tests read them.
  const descriptors = join(root, "scripts/tests/fixtures/profile-descriptor");
  const whiteboards = join(root, "scripts/tests/fixtures/whiteboards");
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (
          name !== "_trash" &&
          name !== "node_modules" &&
          path !== descriptors &&
          path !== whiteboards
        )
          walk(path);
      } else if (/\.ya?ml$/.test(name)) files.push(path);
    }
  };
  walk(join(root, "workspace"));
  // DG-348: the active organization pack's starter files live in its starters folder.
  const packStarters = loadOrganizationPack({ root }).files["starters.folder"];
  if (packStarters) walk(packStarters);
  walk(join(root, "scripts/tests/fixtures"));
  // DG-353: the base's own frozen corpus and valid dialect fixtures, so the corpus holds enough
  // diagrams in every checkout, the one without an organization pack included.
  walk(BASE_KIND_CORPUS);
  for (const name of readdirSync(BASE_DIALECT_FIXTURES))
    if (/^valid-.*\.ya?ml$/.test(name))
      files.push(join(BASE_DIALECT_FIXTURES, name));
  return files;
}

test("nothing internal: the same string comes back, for every checked-in diagram", () => {
  const files = corpus();
  assert.ok(files.length > 20);
  let checked = 0;
  for (const path of files) {
    const text = readFileSync(path, "utf8");
    if (/audience:\s*internal/.test(text)) continue;
    assert.equal(M.customerText(text), text, path);
    const source = { yaml: text, files: noFiles, catalog: undefined };
    assert.equal(M.customerSource(source), source, path);
    checked++;
  }
  assert.ok(checked > 20);
});

test("corpus: marking real elements internal never adds a diagnostic and never draws them", () => {
  let tried = 0;
  for (const name of corpus()) {
    const text = readFileSync(name, "utf8");
    const compiled = compile(text);
    if (
      !compiled.ast ||
      (compiled.ast.kind ?? "architecture") !== "architecture" ||
      compiled.issues.some((entry) => entry.severity === "error")
    )
      continue;
    const elements = [...compiled.ast.zones, ...compiled.ast.nodes];
    if (elements.length < 3) continue;
    // Three runs per diagram, each marking every third element (zones first, then nodes).
    for (const offset of [0, 1, 2]) {
      const doc = parseDocument(text);
      const marked = elements.filter((_, index) => index % 3 === offset);
      for (const element of marked) {
        const keys = element.path
          .split(/\.|\[(\d+)\]/)
          .filter(Boolean)
          .map((key) => (/^\d+$/.test(key) ? Number(key) : key));
        doc.setIn([...keys, "audience"], "internal");
      }
      const internal = String(doc);
      const before = compile(internal);
      const out = M.customerText(internal);
      const after = compile(out);
      const where = `${name.slice(root.length)} (offset ${offset})`;
      noNewDiagnostics(before, after);
      const drawn = new Set(nodeIds(after));
      for (const element of marked)
        assert.equal(drawn.has(element.id), false, `${where}: ${element.id}`);
      tried++;
    }
  }
  assert.ok(tried >= 30, `only ${tried} runs`);
});

test("figure: a customer request is accepted, keyed apart, and laid out again without internal elements", async () => {
  const part = {
    documentId: "00000000-0000-4000-8000-000000000101",
    revisionId: "00000000-0000-4000-8000-000000000103",
  };
  const internal = { part, lens: "technical" };
  const customer = { ...internal, audience: "customer" };
  assert.equal(M.unsupportedFigure(customer), null);
  assert.notEqual(
    M.figureKey(customer, "light"),
    M.figureKey(internal, "light"),
  );
  assert.equal(
    M.figureKey({ ...internal, audience: "internal" }, "light"),
    M.figureKey(internal, "light"),
  );

  const source = { yaml: mixed, files: noFiles, catalog: undefined };
  assert.equal(M.audienceSource(source, undefined), source);
  assert.equal(M.audienceSource(source, "internal"), source);
  const seen = M.audienceSource(source, "customer");
  assert.equal(seen.yaml, M.customerText(mixed));

  const laid = async (yaml) => {
    const compiled = compile(yaml);
    assert.equal(compiled.ok, true);
    const nodes = compiled.graph.nodes.map((n) => {
      const width = n.type === "arch/note" ? 224 : (n.width ?? 150);
      const height = n.type === "arch/note" ? 72 : (n.height ?? 80);
      return { ...n, width, height, measured: { width, height } };
    });
    const result = await M.layoutDiagram(nodes, compiled.graph.edges, {
      direction: compiled.spec.layout.direction,
      noteAnchors: compiled.view.noteAnchors,
      collapse: compiled.view.collapsed,
    });
    const top = result.nodes.filter((n) => !n.parentId);
    const box = {
      width:
        Math.max(
          ...top.map((n) => n.position.x + (n.width ?? n.measured?.width ?? 0)),
        ) - Math.min(...top.map((n) => n.position.x)),
      height:
        Math.max(
          ...top.map(
            (n) => n.position.y + (n.height ?? n.measured?.height ?? 0),
          ),
        ) - Math.min(...top.map((n) => n.position.y)),
    };
    return { ids: result.nodes.map((n) => n.id), box };
  };
  const full = await laid(mixed);
  const cut = await laid(seen.yaml);
  for (const id of ["vault", "ops", "pager", "lab", "sandbox"]) {
    assert.ok(full.ids.includes(id), id);
    assert.equal(cut.ids.includes(id), false, id);
  }
  assert.notDeepEqual(
    cut.box,
    full.box,
    "the customer figure was not laid out again",
  );
  assert.ok(cut.box.width * cut.box.height < full.box.width * full.box.height);
});

test("figure: the renderer draws what the customer text has (fail fast, nothing mounted)", async () => {
  const savedDocument = globalThis.document;
  const mounted = [];
  globalThis.document = {
    createElement: (tag) => {
      mounted.push(tag);
      throw new Error("mounted");
    },
  };
  const part = {
    documentId: "00000000-0000-4000-8000-000000000101",
    revisionId: "00000000-0000-4000-8000-000000000103",
  };
  const request = (extra) => ({
    part,
    lens: "technical",
    theme: "light",
    ...extra,
  });
  try {
    const allInternal = {
      yaml: lines(
        "diagram: 1",
        "nodes:",
        "  - { id: x, title: X, audience: internal }",
        "story:",
        "  steps:",
        "    - { id: st-hid, title: Hidden, targets: [x] }",
      ),
      files: noFiles,
      catalog: undefined,
    };
    const signal = new AbortController().signal;
    // Internal readers get the node (the stage is mounted); customers get nothing to draw.
    await assert.rejects(
      M.drawFigure(allInternal, request({}), signal),
      /mounted/,
    );
    await assert.rejects(
      M.drawFigure(allInternal, request({ audience: "customer" }), signal),
      (error) =>
        error instanceof M.FigureDrawError &&
        /nothing to draw/.test(error.message),
    );
    // A step whose targets were all internal is a step the customer story does not have.
    const step = {
      ...allInternal,
      yaml: allInternal.yaml.replace(
        "nodes:",
        "nodes:\n  - { id: a, title: A }",
      ),
    };
    await assert.rejects(
      M.drawFigure(
        step,
        request({ audience: "customer", step: "st-hid" }),
        signal,
      ),
      (error) =>
        error instanceof M.FigureUnsupportedError && error.reason === "step",
    );
    // Text that cannot be cut exactly is refused, never drawn with its internal elements.
    const broken = { ...allInternal, yaml: allInternal.yaml + "nodes: []\n" };
    await assert.rejects(
      M.drawFigure(broken, request({ audience: "customer" }), signal),
      (error) => error instanceof M.FigureDrawError,
    );
    assert.equal(mounted.length, 1);
  } finally {
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  }
});

test("fail closed: invalid YAML or aliases with something to leave out throw, never leak", () => {
  assert.throws(
    () =>
      M.customerText("diagram: 1\nnodes:\n  - { id: x, audience: internal\n"),
    M.CustomerOmissionError,
  );
  const aliased = lines(
    "diagram: 1",
    "nodes:",
    "  - &n { id: a, title: A }",
    "  - { id: x, title: X, audience: internal }",
    "flows:",
    "  - a -> x",
  );
  assert.throws(
    () => M.customerText(aliased + "title: *n\n"),
    M.CustomerOmissionError,
  );
});

// Security review follow-ups (items 1 to 4): each test below failed before its fix.

test("comments: a removed entry's own trailing comments go with it (middle, last, only)", () => {
  const web = ["  - id: a", "    title: Web", "    # web tier, kept"];
  const vault = [
    "  - id: x",
    "    title: Vault",
    "    audience: internal",
    "    # root credentials live on the HSM in rack 4",
  ];
  const api = ["  # the API's own note", "  - id: b", "    title: API"];
  // Middle: the deeper comment is the vault's; one at the next dash's indentation is the API's.
  assert.equal(
    M.customerText(lines("diagram: 1", "nodes:", ...web, ...vault, ...api)),
    lines("diagram: 1", "nodes:", ...web, ...api),
  );
  // Last: its trailing comment lines go too, blank lines between them included.
  assert.equal(
    M.customerText(
      lines(
        "diagram: 1",
        "nodes:",
        ...web,
        ...vault,
        "",
        "    # rotated by hand",
        "title: Shop",
      ),
    ),
    lines("diagram: 1", "nodes:", ...web, "title: Shop"),
  );
  // Only: nothing of it stays under the emptied list.
  assert.equal(
    M.customerText(lines("diagram: 1", "title: Shop", "nodes:", ...vault)),
    lines("diagram: 1", "title: Shop", "nodes: []"),
  );
});

test("fail closed: an escaped audience key is read as the compiler reads it; an invalid one throws", () => {
  const escaped = lines(
    "diagram: 1",
    "nodes:",
    "  - id: a",
    "    title: Web",
    "  - id: x",
    "    title: Vault",
    '    "\\x61udience": internal',
  );
  const parsed = M.parseArchYaml(escaped);
  const { ast } = M.normalizeArch(parsed.raw, parsed.sourceMap);
  assert.equal(ast.nodes.find((node) => node.id === "x").audience, "internal");
  assert.equal(
    M.customerText(escaped),
    lines("diagram: 1", "nodes:", "  - id: a", "    title: Web"),
  );
  // The compiler reads `Internal` as no audience; the author may believe the element hidden.
  assert.throws(
    () =>
      M.customerText(
        lines(
          "diagram: 1",
          "nodes:",
          "  - id: x",
          "    title: Vault",
          "    audience: Internal",
        ),
      ),
    M.CustomerOmissionError,
  );
});

const figurePart = {
  documentId: "00000000-0000-4000-8000-000000000201",
  revisionId: "00000000-0000-4000-8000-000000000203",
};

test("story: a customer chapter lists the kept steps by their internal numbers; a lost number is refused", async () => {
  const told = {
    yaml: lines(
      "diagram: 1",
      "nodes:",
      "  - { id: a, title: Ask }",
      "  - { id: x, title: Vault, audience: internal }",
      "  - { id: b, title: Reply }",
      "story:",
      "  steps:",
      "    - { title: Question, targets: [a] }",
      "    - { title: Backstage, text: keys move, targets: [x] }",
      "    - { title: Answer, targets: [b] }",
    ),
    files: noFiles,
    catalog: undefined,
  };
  const outline = (story) =>
    story.steps.map((step) => [step.number, step.title]);
  assert.deepEqual(outline(M.storyOfSource(told)), [
    [1, "Question"],
    [2, "Backstage"],
    [3, "Answer"],
  ]);
  const customer = M.storyOfSource(told, "customer");
  assert.deepEqual(outline(customer), [
    [1, "Question"],
    [3, "Answer"],
  ]);
  assert.doesNotMatch(JSON.stringify(customer), /Backstage|keys move|Vault/);
  // A number names the same step for every audience, or none.
  const inputs = (extra) =>
    M.figureInputs(told, { part: figurePart, lens: "technical", ...extra });
  assert.throws(
    () => inputs({ audience: "customer", step: 2 }),
    (error) =>
      error instanceof M.FigureUnsupportedError && error.reason === "step",
  );
  for (const number of [1, 3])
    assert.equal(
      inputs({ audience: "customer", step: number }).step.title,
      inputs({ step: number }).step.title,
    );
  // The renderer keeps a part's story per audience.
  const renderer = M.createFigureRenderer({
    load: async () => told,
    draw: async () => {
      throw new Error("not drawn here");
    },
    story: (source, audience) => M.storyOfSource(source, audience),
    theme: () => "light",
    createUrl: () => "blob:figure",
    revokeUrl: () => {},
  });
  assert.equal((await renderer.story(figurePart)).steps.length, 3);
  assert.deepEqual(
    outline(await renderer.story(figurePart, undefined, "customer")),
    [
      [1, "Question"],
      [3, "Answer"],
    ],
  );
  assert.equal(renderer.peekStory(figurePart).steps.length, 3);
  assert.equal(renderer.peekStory(figurePart, "customer").steps.length, 2);
});

test("figure: inside a customer display, a request naming the internal audience still draws for the customer", async () => {
  const source = {
    yaml: lines(
      "diagram: 1",
      "nodes:",
      "  - { id: a, title: Ask }",
      "  - { id: x, title: Vault, audience: internal }",
      "  - { id: b, title: Reply }",
      "story:",
      "  steps:",
      "    - { title: Question, targets: [a] }",
      "    - { title: Backstage, text: keys move, targets: [x] }",
      "    - { title: Answer, targets: [b] }",
    ),
    files: noFiles,
    catalog: undefined,
  };
  // The drawing is what the off-screen figure lays out: the request's audience's compiled
  // graph (`figureInputs`), its node ids and titles carried in the figure's url.
  const renderer = M.createFigureRenderer({
    load: async () => source,
    draw: async (from, request) => ({
      svg: M.figureInputs(from, request)
        .compiled.graph.nodes.map((node) => `${node.id}=${node.data?.title}`)
        .join(" "),
      width: 1,
      height: 1,
    }),
    story: (from, audience) => M.storyOfSource(from, audience),
    theme: () => "light",
    createUrl: (svg) => `figure:${svg}`,
    revokeUrl: () => {},
  });
  const request = { part: figurePart, lens: "technical", theme: "light" };
  // Both audiences drawn and kept: which one the hook takes decides what the page shows.
  const internal = await renderer.render({ ...request, audience: "internal" });
  const customer = await renderer.render({ ...request, audience: "customer" });
  assert.match(internal.url, /\bx=Vault\b/, "the internal figure has the node");
  assert.doesNotMatch(customer.url, /Vault|\bx=/);
  await renderer.story(figurePart, undefined, "internal");
  await renderer.story(figurePart, undefined, "customer");

  const Figure = ({ asked }) => {
    const state = M.useFigure(asked, { current: null });
    return h(
      "output",
      null,
      state.status === "ready" ? state.figure.url : state.status,
    );
  };
  const Story = ({ audience }) => {
    const state = M.useFigureStory(figurePart, { current: null }, audience);
    return h(
      "output",
      null,
      state.status === "ready"
        ? state.story.steps.map((step) => step.title).join(",")
        : state.status,
    );
  };
  const drawn = (display, element) =>
    renderToStaticMarkup(
      h(M.FigureDisplayContext.Provider, { value: display }, element),
    );
  const customerDisplay = { audience: "customer", eager: true, theme: "light" };
  const readingDisplay = { audience: "internal", eager: false };
  M.replaceFigureRenderer(renderer);
  try {
    for (const asked of [
      { ...request, audience: "internal" },
      { ...request, audience: "customer" },
      request,
    ]) {
      const html = drawn(customerDisplay, h(Figure, { asked }));
      assert.equal(html, `<output>${customer.url}</output>`, asked.audience);
      assert.doesNotMatch(html, /Vault/);
    }
    for (const audience of ["internal", "customer", undefined]) {
      const html = drawn(customerDisplay, h(Story, { audience }));
      assert.equal(html, "<output>Question,Answer</output>", audience);
      assert.doesNotMatch(html, /Backstage/);
    }
    // The reading page (internal) still draws what the request asks for.
    assert.equal(
      drawn(readingDisplay, h(Figure, { asked: request })),
      `<output>${internal.url}</output>`,
    );
    assert.equal(
      drawn(readingDisplay, h(Story, { audience: undefined })),
      "<output>Question,Backstage,Answer</output>",
    );
  } finally {
    M.replaceFigureRenderer(null);
  }
});

test("figure: a customer visual figure checks and draws from the customer component files", () => {
  const source = { yaml: withTenant(), files: tenantFiles, catalog: undefined };
  const visual = (extra) =>
    M.figureInputs(source, { part: figurePart, lens: "visual", ...extra })
      .visual;
  const tenantText = (inputs) =>
    inputs.sources.files.get("parts/tenant.yaml").text;
  // The premise: an internal reader's visual figure has the component's internal element.
  assert.match(tenantText(visual({})), /Key Store/);
  // The sources the box check and the canvas both read are the customer's.
  const customer = visual({ audience: "customer" });
  assert.doesNotMatch(tenantText(customer), /Key Store|HSM|keys/);
  assert.doesNotMatch(customer.sources.yaml, /tenant\.keys/);
});

// Second review round (items A and B): each test below failed before its fix.

test("comments: a flow collection that loses an entry loses every comment inside it", () => {
  const vault = "{id: vault, audience: internal}";
  // Its own trailing comment, last entry.
  assert.equal(
    M.customerText(
      lines(
        "diagram: 1",
        "nodes: [",
        "  {id: web},",
        `  ${vault}  # stores the Falcon master keys`,
        "]",
      ),
    ),
    lines("diagram: 1", "nodes: [", "  {id: web}", "]"),
  );
  // A comment line above it, middle entry.
  assert.equal(
    M.customerText(
      lines(
        "diagram: 1",
        "nodes: [",
        "  {id: web},",
        "  # Falcon master keys live here",
        `  ${vault},`,
        "  {id: api}",
        "]",
      ),
    ),
    lines("diagram: 1", "nodes: [", "  {id: web},", "  {id: api}", "]"),
  );
  // After the closing bracket, on one line; and when the list is emptied.
  assert.equal(
    M.customerText(
      lines("diagram: 1", `nodes: [{id: web}, ${vault}]  # Falcon keys here`),
    ),
    lines("diagram: 1", "nodes: [{id: web}]"),
  );
  assert.equal(
    M.customerText(
      lines("diagram: 1", "title: Shop", `nodes: [${vault}]  # Falcon keys`),
    ),
    lines("diagram: 1", "title: Shop", "nodes: []"),
  );
});

test("fail closed: every audience mark is honoured or refused, through aliases and skipped entries", () => {
  // An invalid value behind an alias.
  assert.throws(
    () =>
      M.customerText(
        lines(
          "diagram: 1",
          "x: &f {id: falcon, audience: Internal, title: Project Falcon}",
          "nodes: [*f]",
        ),
      ),
    M.CustomerOmissionError,
  );
  // An entry the compiler skips: nothing else is left out, yet the mark is not honoured.
  const skipped = lines(
    "diagram: 1",
    "zones:",
    "  - id: z",
    "    ref: something",
    "    audience: internal",
    "    title: Project Falcon",
    "nodes:",
    "  - id: web",
  );
  assert.ok(!M.normalizeArch(M.parseArchYaml(skipped).raw).ast?.zones.length);
  assert.throws(() => M.customerText(skipped), M.CustomerOmissionError);
  // A mark on a map that is no zone or node.
  assert.throws(
    () =>
      M.customerText(
        lines(
          "diagram: 1",
          "nodes:",
          "  - id: web",
          "    data: { audience: internal }",
        ),
      ),
    M.CustomerOmissionError,
  );
  // No mark, or only customer marks: the same string.
  const open = lines(
    "diagram: 1",
    "nodes:",
    "  - { id: web, audience: customer }",
    "  - { id: api, audience: ~ }",
  );
  assert.equal(M.customerText(open), open);
  // An alias in the diagram's own text fails closed when only a referenced file loses something.
  const aliased = {
    yaml: lines(
      "diagram: 1",
      "nodes:",
      "  - id: client",
      "    title: &t Client",
      "    description: *t",
      "  - id: tenant",
      "    title: Tenant",
      "    ref: ws/parts/tenant",
      "    expand: true",
    ),
    files: tenantFiles,
    catalog: undefined,
  };
  assert.throws(() => M.customerSource(aliased), M.CustomerOmissionError);
});
