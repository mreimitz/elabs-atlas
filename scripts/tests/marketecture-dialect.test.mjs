// DG-93 D2a — the marketecture vocabulary: the children shape, derived ids, the arrow sugar,
// catalog supply, positioned diagnostics, the v2 schema branch, editor completions, the scene
// compiler and its lane-grid contract, and the single pipeline switch (left off).
import assert from "node:assert/strict";
import {
  BASE_DIALECT_FIXTURES,
  layeredDialectFixtures,
} from "./helpers/dialect-fixtures.mjs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import { runnerImport } from "vite";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/marketecture-entry.ts"),
  { root, configFile: false, logLevel: "error" },
);
const catalog = m.bundledCatalog();
const check = (text, sources = {}) => m.checkText(text, m.ICON_NAMES, sources);
const mk = (body) => `diagram: "2"\nkind: marketecture\n${body}`;
const label = (i) => `${i.code} @ ${i.range?.start.line}:${i.range?.start.col}`;
/** Issues other than the expected kind-not-implemented, as `code@line:col`. */
const codes = (result) =>
  result.issues
    .filter((i) => i.code !== "kind-not-implemented")
    .map((i) => `${i.code}@${i.range?.start.line}:${i.range?.start.col}`);
const fixturesDir = layeredDialectFixtures();
const fixture = (name) => readFile(join(fixturesDir, name), "utf8");
/** A base dialect fixture (src/spec/dialect/__fixtures__/), whichever pack is active. */
const baseFixture = (name) =>
  readFile(join(BASE_DIALECT_FIXTURES, name), "utf8");
const ids = (ast) => {
  const out = [];
  const visit = (c) => {
    out.push(c.id);
    if (c.item === "region") c.children.forEach(visit);
  };
  ast.marketecture.regions.forEach(visit);
  return out;
};

// The base fixtures are checked here; an organization pack's own fixtures (their tiles may name its
// capability catalog) are checked by its pack check (pack/<id>/checks/<this file name>).
test("every base marketecture fixture reports exactly its expected, positioned issues", async () => {
  const names = (await readdir(BASE_DIALECT_FIXTURES)).filter((n) =>
    /marketecture.*\.yaml$/.test(n),
  );
  assert.equal(names.length, 11); // DG-417: the three deck fixtures (RS-36 F1–F3)
  for (const name of names) {
    const text = await baseFixture(name);
    const expected = [...text.matchAll(/^# expect: (.+)$/gm)]
      .map((x) => x[1].trim())
      .sort();
    const r = m.checkArchYaml(text, m.ICON_NAMES, { catalog });
    assert.deepEqual(r.issues.map(label).sort(), expected, name);
    for (const i of r.issues) assert.ok(i.range, `${name}: ${i.code} unplaced`);
    for (const [, at, want] of text.matchAll(
      /^# expect-suggestion: (\S+ @ \S+) = (.+)$/gm,
    ))
      assert.equal(
        r.issues.find((i) => label(i) === at)?.suggestion,
        want.trim(),
        `${name}: ${at}`,
      );
    // The pipeline (switched off) never produces a flow-spec issue for them.
    const c = check(text, { catalog });
    assert.deepEqual(
      c.issues.filter((i) => i.stage === "flow-spec"),
      [],
      name,
    );
  }
});

test("children: regions by type, tiles by label or ref (a string is a tile), captions by text, badges by badge", () => {
  const r = check(
    mk(
      "regions:\n  - type: panel\n    title: Platform\n    children:\n      - Ingest\n      - { label: Analyze, size: card, members: [Apps, { label: Charts, icon: lucide/users }] }\n      - text: One sentence.\n      - badge: New\n      - type: grid\n        columns: 2\n        children: [A, B]\n",
    ),
  );
  assert.deepEqual(codes(r), []);
  const [panel] = r.ast.marketecture.regions;
  assert.deepEqual(
    panel.children.map((c) => [c.item, c.id]),
    [
      ["tile", "ingest"],
      ["tile", "analyze"],
      ["caption", "caption"],
      ["badge", "new"],
      ["region", "grid"],
    ],
  );
  assert.equal(panel.id, "platform");
  assert.equal(panel.children[0].form, "string");
  assert.equal(panel.children[0].size, "tile");
  assert.deepEqual(panel.children[1].members, [
    { label: "Apps" },
    { label: "Charts", icon: "lucide/users" },
  ]);
  assert.equal(panel.children[4].columns, 2);
});

test("derived ids: from ref, label, title or kind; de-duplicated; never an authored id", () => {
  const r = check(
    mk(
      'regions:\n  - type: row\n    title: Main row\n    children:\n      - Ingest\n      - Ingest\n      - { id: ingest-2, label: Authored }\n      - ref: catalog/acme-capabilities/mcp\n      - ref: ws/components/acme-cloud-tenant\n      - "9 lives"\n      - "→"\n      - text: a\n      - text: b\n  - type: band\n',
    ),
  );
  assert.deepEqual(codes(r), []);
  assert.deepEqual(ids(r.ast), [
    "main-row",
    "ingest",
    "ingest-3",
    "ingest-2",
    "mcp",
    "acme-cloud-tenant",
    "tile-9-lives",
    "tile",
    "caption",
    "caption-2",
    "band",
  ]);
  assert.equal(m.slugId("Gen AI — assistants"), "gen-ai-assistants");
  assert.equal(m.slugId("Ünïcödé"), "unicode");
  // Deterministic for a given text.
  const again = check(mk("regions:\n  - type: row\n    children: [A, A, A]\n"));
  assert.deepEqual(ids(again.ast), ["row", "a", "a-2", "a-3"]);
});

test("arrows: a -> b, a -> b: label, a -> b: { … }, or a mapping; derived ids <from>-><to>", () => {
  const r = check(
    mk(
      "regions:\n  - id: a\n    type: band\n  - id: b\n    type: band\narrows:\n  - a -> b\n  - a -> b: powers\n  - a -> b:\n      route: elbow\n      label: feeds\n  - { id: back, from: b, to: a, route: straight }\n",
    ),
  );
  assert.deepEqual(codes(r), []);
  assert.deepEqual(
    r.ast.marketecture.arrows.map((x) => [
      x.form,
      x.id,
      x.from,
      x.to,
      x.label,
      x.route,
    ]),
    [
      ["string", "a->b", "a", "b", undefined, undefined],
      ["shorthand", "a->b#2", "a", "b", "powers", undefined],
      ["shorthand", "a->b#3", "a", "b", "feeds", "elbow"],
      ["object", "back", "b", "a", undefined, "straight"],
    ],
  );
  // A sugar end is positioned on its own id.
  const bad = check(
    mk("regions:\n  - id: a\n    type: band\narrows:\n  - a -> zz\n"),
  );
  assert.deepEqual(codes(bad), ["unknown-endpoint@7:10"]);
});

test("not-for-kind rejects the architecture keys; shared root keys stay valid", () => {
  assert.deepEqual(m.NOT_FOR_KIND.marketecture, [
    "zones",
    "nodes",
    "flows",
    "direction",
    "nodeStyle",
    "visual",
    "labelMode",
    "labelPlacement",
    "acts",
    "stages", // DG-233
    "overview", // DG-234
  ]);
  const r = check(
    mk(
      'title: T\ndescription: D\ndocumentation: "# Doc"\ntheme: acme\nlegend: none\nlayout: manual\nstyles: {}\ncomponent: { state: draft }\nnodes: [{ id: a }]\nregions:\n  - { id: main, type: row, children: [X] }\nnotes:\n  - { at: main, text: n }\nstory:\n  steps:\n    - { title: s, targets: [main, x] }\n',
    ),
  );
  assert.deepEqual(codes(r), ["not-for-kind@11:1"]);
  assert.deepEqual(r.ast.nodes, [], "rejected keys are not read");
  assert.equal(r.ast.layout, "manual");
  // Notes and story targets name marketecture ids.
  const bad = check(
    mk(
      "regions:\n  - { id: main, type: row }\nnotes:\n  - { at: nope, text: n }\nstory:\n  steps:\n    - title: s\n      targets: [main, nope]\n      callouts: [{ at: nope, text: c }]\n",
    ),
  );
  assert.deepEqual(codes(bad), [
    "unknown-note-target@6:11",
    "unknown-story-target@10:23",
    "unknown-story-target@11:24",
  ]);
  // Other kinds never read the vocabulary.
  for (const head of ['diagram: "2"\nkind: architecture\n', 'diagram: "1"\n']) {
    const other = check(`${head}regions:\n  - { type: row }\n`);
    assert.equal(Object.hasOwn(other.ast, "marketecture"), false, head);
    assert.ok(
      other.issues.some(
        (i) => i.code === "unknown-prop" && i.path === "regions",
      ),
      head,
    );
  }
});

test("the v2 schema's marketecture branch accepts the valid fixtures and rejects the invalid ones", async () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  const schema = JSON.parse(
    await readFile(join(root, "schema/arch-diagram.v2.schema.json"), "utf8"),
  );
  const v2 = ajv.compile(schema);
  for (const name of [
    "valid-marketecture-min.yaml",
    "valid-marketecture-overview.yaml",
  ])
    assert.ok(
      v2(parse(await baseFixture(name))),
      `${name}: ${ajv.errorsText(v2.errors)}`,
    );
  for (const name of [
    "invalid-marketecture-arch-keys.yaml",
    "invalid-marketecture-region-keys.yaml",
    "invalid-marketecture-tiles.yaml",
    "invalid-marketecture-arrows.yaml",
    "invalid-marketecture-misplaced.yaml",
  ])
    assert.equal(v2(parse(await baseFixture(name))), false, name);
  const branch = schema.oneOf.find(
    (b) => b.properties.kind?.const === "marketecture",
  );
  for (const key of m.NOT_FOR_KIND.marketecture)
    assert.equal(key in branch.properties, false, key);
  for (const key of ["regions", "arrows", "notes", "story", "title"])
    assert.ok(key in branch.properties, key);
  assert.equal("if" in branch, false, "no position rule without nodes");
});

test("editor completions offer the marketecture keys only in a marketecture file", () => {
  const keys = (path, text) =>
    [
      ...new Set(
        m.schemasAt(path, text).flatMap((s) => Object.keys(s.properties ?? {})),
      ),
    ].sort();
  const text = mk("");
  const rootKeys = keys([], text);
  for (const key of ["regions", "arrows", "notes", "story"])
    assert.ok(rootKeys.includes(key), key);
  for (const key of m.NOT_FOR_KIND.marketecture)
    assert.equal(rootKeys.includes(key), false, key);
  for (const other of [
    'diagram: "2"\nkind: sequence\n',
    'diagram: "2"\n',
    'diagram: "1"\n',
  ])
    assert.equal(keys([], other).includes("regions"), false, other);
  const region = keys(["regions", 0], text);
  for (const key of ["type", "children", "weight"])
    assert.ok(region.includes(key), key);
  // DG-94 P1 refine 2: `columns` and `connector` belong to one region type (TYPE_OWNED_KEYS), so
  // an entry without a type is offered neither; a grid offers `columns`, a row `connector`
  // (kind-shared.test.mjs, "refine2 7").
  for (const key of ["columns", "connector"])
    assert.equal(region.includes(key), false, key);
  assert.ok(
    keys(["regions", 0], mk("regions:\n  - { type: grid }\n")).includes(
      "columns",
    ),
  );
  // A child offers region, tile, caption and badge keys; nested children resolve too.
  const child = keys(["regions", 0, "children", 0], text);
  for (const key of [
    "type",
    "label",
    "size",
    "ref",
    "text",
    "badge",
    "members",
  ])
    assert.ok(child.includes(key), key);
  assert.ok(
    keys(["regions", 0, "children", 0, "children", 1], text).includes("size"),
  );
  assert.deepEqual(keys(["arrows", 0], text), [
    "direction", // DG-417
    "from",
    "id",
    "label",
    "protocol",
    "protocolRef",
    "route",
    "secure",
    "to",
  ]);
});

/** The scene the family would read: compile with the switch on, then project as the canvas does. */
const sceneOf = (ast) => {
  const { spec } = m.compileMarketecture(ast);
  return m.toReactFlow(spec, m.MARKETECTURE_DEFINITIONS);
};

test("laneGridDocumentFromScene rebuilds the document the AST describes; layoutLaneGrid lays it out cleanly", async () => {
  // The minimal file in `classic` (no per-item style fields), against a hand-written document.
  const min = check(
    (await fixture("valid-marketecture-min.yaml")).replace(
      "kind: marketecture",
      "kind: marketecture\nitems: classic",
    ),
  ).ast;
  const expected = {
    root: {
      item: "region",
      type: "stack",
      id: "@marketecture",
      children: [
        {
          item: "region",
          type: "row",
          id: "row",
          children: [
            { item: "tile", id: "ingest", label: "Ingest", size: "tile" },
            { item: "tile", id: "analyze", label: "Analyze", size: "tile" },
            { item: "tile", id: "act", label: "Act", size: "tile" },
          ],
        },
      ],
    },
    arrows: [],
  };
  assert.deepEqual(m.marketectureDocument(min), expected);
  assert.deepEqual(m.laneGridDocumentFromScene(sceneOf(min)), expected);
  // Every valid fixture: scene → document round trip, then a layout with no geometry issue.
  for (const name of [
    "valid-marketecture-min.yaml",
    "valid-marketecture-overview.yaml",
  ]) {
    const ast = check(await baseFixture(name), { catalog }).ast;
    const doc = m.laneGridDocumentFromScene(sceneOf(ast));
    assert.deepEqual(doc, m.marketectureDocument(ast), name);
    const layout = m.layoutLaneGrid(doc);
    assert.deepEqual(m.checkLaneGridGeometry(layout), [], name);
    assert.deepEqual(layout.unrouted, [], name);
    assert.equal(layout.arrows.length, (doc.arrows ?? []).length, name);
  }
  const full = m.layoutLaneGrid(
    m.marketectureDocument(
      check(await baseFixture("valid-marketecture-overview.yaml"), { catalog })
        .ast,
    ),
  );
  assert.equal(full.connectors.length, 2, "two chevrons between three columns");
  assert.deepEqual([...new Set(full.tiles.map((t) => t.size))].sort(), [
    "bullet",
    "card",
    "chip",
    "tile",
  ]);
  assert.deepEqual([...new Set(full.regions.map((x) => x.type))].sort(), [
    "band",
    "column",
    "grid",
    "hub",
    "panel",
    "row",
    "stack",
  ]);
});

test("reported mistakes are left out of the scene, never drawn twice", async () => {
  for (const name of [
    "invalid-marketecture-duplicate-id.yaml",
    "invalid-marketecture-arrows.yaml",
  ]) {
    const ast = check(await fixture(name)).ast;
    const { spec } = m.compileMarketecture(ast);
    assert.deepEqual(
      m.validateFlowSpec(spec, m.MARKETECTURE_DEFINITIONS),
      [],
      name,
    );
    const layout = m.layoutLaneGrid(m.laneGridDocumentFromScene(sceneOf(ast)));
    assert.deepEqual(layout.unrouted, [], name);
  }
  const dup = m.compileMarketecture(
    check(await fixture("invalid-marketecture-duplicate-id.yaml")).ast,
  ).spec;
  assert.deepEqual(
    dup.nodes.map((n) => n.id),
    ["@marketecture", "main", "ingest", "tail"],
  );
  // Refine round 1: the arrow whose authored id repeats the tile's authored id was reported
  // duplicate-id; it stays out of the scene, so no node and edge share an id.
  assert.deepEqual(dup.edges, []);
  const arrows = m.compileMarketecture(
    check(await fixture("invalid-marketecture-arrows.yaml")).ast,
  ).spec;
  assert.deepEqual(arrows.edges, []);
});

/** Ids that name both a scene node and a scene edge. */
const clashes = (spec) => {
  const nodeIds = new Set(spec.nodes.map((n) => n.id));
  return spec.edges.map((e) => e.id).filter((id) => nodeIds.has(id));
};

// Refine round 1 (code review): arrows share the id space, so a derived id must step around an
// authored arrow id, and a default arrow id around every entry id.
test("a derived id never takes an authored arrow id, and a default arrow id never takes an entry id", async () => {
  const r = check(
    mk(
      "regions:\n  - id: a\n    type: row\n    children:\n      - Sync\n  - id: b\n    type: band\narrows:\n  - { id: sync, from: a, to: b }\n",
    ),
  );
  assert.deepEqual(codes(r), [], "no duplicate-id");
  assert.equal(r.ok, true);
  const tile = r.ast.marketecture.regions[0].children[0];
  assert.deepEqual([tile.id, tile.idWritten], ["sync-2", false]);
  assert.equal(r.ast.marketecture.arrows[0].id, "sync");
  const { spec } = m.compileMarketecture(r.ast);
  assert.deepEqual(m.validateFlowSpec(spec, m.MARKETECTURE_DEFINITIONS), []);
  assert.deepEqual(clashes(spec), []);
  assert.deepEqual(
    spec.nodes.map((n) => n.id),
    ["@marketecture", "a", "sync-2", "b"],
  );
  assert.deepEqual(
    spec.edges.map((e) => e.id),
    ["sync"],
  );
  // `<from>-><to>` can only meet an entry id that is itself invalid (bad-id: ids have no ">"),
  // but it still steps around it rather than clash in the scene.
  const odd = check(
    mk(
      'regions:\n  - id: a\n    type: row\n    children:\n      - { id: "a->b", label: Odd }\n  - id: b\n    type: band\narrows:\n  - a -> b\n',
    ),
  );
  assert.deepEqual(codes(odd), ["bad-id@7:15"]);
  assert.equal(odd.ast.marketecture.arrows[0].id, "a->b#2");
  assert.deepEqual(clashes(m.compileMarketecture(odd.ast).spec), []);
  // No fixture's scene has a node and an edge with one id.
  for (const name of (await readdir(fixturesDir)).filter((n) =>
    /marketecture.*\.yaml$/.test(n),
  ))
    assert.deepEqual(
      clashes(m.compileMarketecture(check(await fixture(name)).ast).spec),
      [],
      name,
    );
});
