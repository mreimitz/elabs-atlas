// DG-233 — root `stages` for architecture diagrams: the dialect (validation, not-for-kind),
// the plan (one ELK partition per stage column, trace `stages.root.*`), the band geometry
// (`src/layout/stage-band.ts`) in LR and TB, and the `stages.unmet` advisory.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkDiagramResolved } = await load("server-surface.ts");
const { architectureLayout, layoutReport } = await load(
  "layout/layout-report.ts",
);
/**
 * DG-233's own modules, loaded inside the tests that need them: before the change they do not
 * exist, so each test then fails on its own assertion instead of the whole file failing to load.
 */
async function optional(path) {
  try {
    return await load(path);
  } catch {
    return {};
  }
}
const bandModule = () => optional("layout/stage-band.ts");

export async function checked(text) {
  const result = await checkDiagramResolved(text, async () => null);
  assert.ok(
    result.spec,
    `compiles to a diagram: ${JSON.stringify(result.issues)}`,
  );
  return result;
}
const errorsOf = async (text) =>
  (await checkDiagramResolved(text, async () => null)).issues.filter(
    (i) => i.severity === "error",
  );

/** A four-stage pipeline: two sources, one ingest, a store zone, two serving nodes. */
const pipeline = ({ direction = "LR", extra = "", pins = {} } = {}) =>
  [
    'diagram: "1"',
    "title: Pipeline",
    `direction: ${direction}`,
    "stages: [Sources, Ingest, Store, Serve]",
    "zones:",
    "  - id: store",
    "    title: Store",
    ...(pins.store ? [`    stage: ${pins.store}`] : []),
    "    children:",
    "      - { id: lake, title: Lake, type: datastore }",
    "      - { id: wh, title: Warehouse, type: datastore }",
    "nodes:",
    "  - { id: crm, title: CRM }",
    "  - { id: erp, title: ERP }",
    `  - { id: ingest, title: Ingest${pins.ingest ? `, stage: ${pins.ingest}` : ""} }`,
    "  - { id: bi, title: BI }",
    `  - { id: api, title: API${pins.api ? `, stage: ${pins.api}` : ""} }`,
    "flows:",
    "  - crm -> ingest",
    "  - erp -> ingest",
    "  - ingest -> lake",
    "  - lake -> wh",
    "  - wh -> bi",
    "  - wh -> api",
    extra,
  ]
    .filter(Boolean)
    .join("\n");

const top = (nodes) =>
  nodes.filter((n) => n.parentId === undefined && !n.hidden);
const centreAlong = (node, direction) =>
  direction === "LR"
    ? node.position.x + (node.width ?? 0) / 2
    : node.position.y + (node.height ?? 0) / 2;

async function laid(text, direction) {
  const input = await checked(text);
  const { result } = await architectureLayout(input, direction);
  assert.equal(result.engine, "elk");
  const { stageBand } = await bandModule();
  return { input, result, band: stageBand?.(result.nodes, direction) };
}

/** Every top-level node's centre lies inside the column its `rootStage` names. */
function assertInColumns(nodes, band, direction) {
  for (const node of top(nodes)) {
    const column = node.data.rootStage?.column;
    assert.equal(typeof column, "number", `${node.id} carries a stage column`);
    const { start, end, label } = band.columns[column];
    const at = centreAlong(node, direction);
    assert.ok(
      at > start && at < end,
      `${node.id} centre ${at} lies in ${label} [${start}, ${end}] (${direction})`,
    );
  }
}

async function fourChevrons(direction) {
  const { result, band } = await laid(pipeline({ direction }), direction);
  assert.ok(band, "a band is drawn");
  assert.equal(band.direction, direction);
  assert.deepEqual(
    band.columns.map((c) => c.label),
    ["Sources", "Ingest", "Store", "Serve"],
  );
  assert.deepEqual(
    band.columns.map((c) => c.members.sort()),
    [["crm", "erp"], ["ingest"], ["store"], ["api", "bi"]],
  );
  // The columns tile the band along the flow, in order, with no gap or overlap.
  band.columns.forEach((c, i) => {
    assert.ok(c.end > c.start, `${c.label} has a length`);
    if (i > 0) assert.equal(c.start, band.columns[i - 1].end);
  });
  const along = direction === "LR" ? "x" : "y";
  const size = direction === "LR" ? "width" : "height";
  assert.equal(band.box[along], band.columns[0].start);
  assert.equal(band.box[along] + band.box[size], band.columns.at(-1).end);
  // The band lies before the content across the flow, clear of every node.
  const across = direction === "LR" ? "y" : "x";
  const acrossSize = direction === "LR" ? "height" : "width";
  for (const node of top(result.nodes))
    assert.ok(
      band.box[across] + band.box[acrossSize] < node.position[across],
      `${node.id} clear of the band`,
    );
  assertInColumns(result.nodes, band, direction);
  // Four chevrons, each pointing along the flow.
  assert.equal(band.columns.length, 4);
  const { chevronPoints } = await bandModule();
  const points = chevronPoints(band, 1);
  assert.equal(points.length, 6);
}

test("stages: [Sources, Ingest, Store, Serve] draws four chevrons and every top-level centre lies in its column (LR)", () =>
  fourChevrons("LR"));

test("stages: [Sources, Ingest, Store, Serve] draws four chevrons and every top-level centre lies in its column (TB)", () =>
  fourChevrons("TB"));

test("turning the direction turns the band: the same file laid out LR and TB", async () => {
  const lr = await laid(pipeline(), "LR");
  const tb = await laid(pipeline(), "TB");
  assert.equal(lr.band.direction, "LR");
  assert.equal(tb.band.direction, "TB");
  // LR: a wide, thin strip; TB: a tall, narrow one.
  assert.ok(lr.band.box.width > lr.band.box.height);
  assert.ok(tb.band.box.height > tb.band.box.width);
});

test("a written stage: Store moves a node to that column although its rank is earlier", async () => {
  // `api` is fed by `crm` alone: rank 1 of 4, which the flows place in Ingest. Written into
  // Store it sits in Store.
  const text = pipeline({ pins: { api: "Store" } }).replace(
    "  - wh -> api",
    "  - crm -> api",
  );
  const unpinned = await checked(text.replace(", stage: Store", ""));
  const { resolveRootStages } = await optional("spec/dialect/stages.ts");
  const inferred = resolveRootStages?.(unpinned.ast);
  assert.equal(inferred?.column.get("api"), 1, "by rank, api is in Ingest");
  for (const direction of ["LR", "TB"]) {
    const { result, band } = await laid(text, direction);
    const api = top(result.nodes).find((n) => n.id === "api");
    assert.equal(api.data.rootStage.column, 2);
    assert.equal(api.data.rootStage.written, true);
    const store = band.columns[2];
    const at = centreAlong(api, direction);
    assert.ok(
      at > store.start && at < store.end,
      `api in Store (${direction})`,
    );
    assertInColumns(result.nodes, band, direction);
    const rules = result.plan.$root.map((e) => e.rule);
    assert.ok(rules.includes("stages.root.columns"));
    assert.ok(rules.includes("stages.root.written"));
    assert.ok(rules.includes("stages.root.inferred"));
  }
});

test("a stage name not in the list is invalid-layout on the key", async () => {
  const [unknown] = await errorsOf(pipeline({ pins: { api: "Serv" } }));
  assert.equal(unknown.code, "invalid-layout");
  assert.equal(unknown.path, "nodes[4].stage");
  assert.match(unknown.message, /no stage "Serv"/);
  assert.equal(unknown.suggestion, "Serve");
  const [zone] = await errorsOf(pipeline({ pins: { store: "Lake" } }));
  assert.equal(zone.code, "invalid-layout");
  assert.equal(zone.path, "zones[0].stage");
  const [beyond] = await errorsOf(pipeline({ pins: { ingest: 5 } }));
  assert.equal(beyond.path, "nodes[2].stage");
  assert.match(beyond.message, /beyond the 4 root stages/);
  const [twice] = await errorsOf(
    pipeline().replace("[Sources, Ingest, Store, Serve]", "[A, B, A]"),
  );
  assert.equal(twice.code, "invalid-layout");
  assert.equal(twice.path, "stages");
});

test("stages is architecture only: another kind reports not-for-kind", async () => {
  const text = [
    'diagram: "2"',
    "kind: sequence",
    "title: Calls",
    "stages: [A, B]",
    "participants:",
    "  - { id: a, title: A }",
    "  - { id: b, title: B }",
    "messages:",
    "  - a -> b: hello",
  ].join("\n");
  const issues = (await checkDiagramResolved(text, async () => null)).issues;
  const found = issues.find((i) => i.path === "stages");
  assert.equal(found?.code, "not-for-kind");
});

test("a count labels the columns 1 to n", async () => {
  const text = pipeline().replace(
    "stages: [Sources, Ingest, Store, Serve]",
    "stages: 4",
  );
  const { band } = await laid(text, "LR");
  assert.deepEqual(
    band.columns.map((c) => c.label),
    ["1", "2", "3", "4"],
  );
});

test("a long stage name fits its chevron: TB wraps it at word breaks, LR ends it in an ellipsis", async () => {
  const { stageLabelLines, STAGE_BAND_THICKNESS, STAGE_LABEL_CHAR } =
    await bandModule();
  const text = pipeline().replace(
    "stages: [Sources, Ingest, Store, Serve]",
    "stages: [Sources, Transformation & analysis, Store, Serve]",
  );
  const tb = (await laid(text.replace("direction: LR", "direction: TB"), "TB"))
    .band;
  const lines = stageLabelLines?.(tb, 1);
  assert.deepEqual(lines, ["Transformation", "& analysis"]);
  for (const line of lines)
    assert.ok(
      line.length * STAGE_LABEL_CHAR <= STAGE_BAND_THICKNESS.TB - 24,
      `"${line}" fits across the TB chevron`,
    );
  // Every line fits along its TB column too.
  const column = tb.columns[1];
  assert.ok(lines.length * 15 <= column.end - column.start, "lines fit along");

  // LR: one line; a name longer than its chevron ends in "…", whole words otherwise.
  const lr = (await laid(text, "LR")).band;
  for (let i = 0; i < lr.columns.length; i++) {
    const [line, ...more] = stageLabelLines(lr, i);
    assert.equal(more.length, 0, "one line in LR");
    const c = lr.columns[i];
    assert.ok(
      line.length * STAGE_LABEL_CHAR <= c.end - c.start,
      `"${line}" fits along ${c.label}`,
    );
    assert.ok(line === c.label || line.endsWith("…"), line);
  }
});

test("stages.unmet: a written stage that contradicts the flow order, with a patch", async () => {
  // ingest written into Serve, but it feeds the Store zone: Serve lies after Store.
  const text = pipeline({ pins: { ingest: "Serve", store: "Store" } });
  const report = await layoutReport(await checked(text));
  const unmet = report.advisories.filter((a) => a.rule === "stages.unmet");
  assert.equal(unmet.length, 1, JSON.stringify(report.advisories));
  const [advisory] = unmet;
  assert.equal(advisory.target, "store");
  assert.match(advisory.message, /`ingest`/);
  assert.deepEqual(advisory.patch, [
    { op: "set", target: "store", key: "stage", value: "Serve" },
  ]);
  // Without the contradiction there is no advisory.
  const clean = await layoutReport(await checked(pipeline()));
  assert.equal(
    clean.advisories.filter((a) => a.rule === "stages.unmet").length,
    0,
  );
});

test("the band is in every picture: the fit and export box, the export selector and the layout sketch", async () => {
  const { drawnBounds, diagramBounds } = await load("chrome/fit-padding.ts");
  const { DRAWN } = await load("io/export.ts");
  const { layoutSketch } = await load("layout/layout-sketch.ts");
  for (const direction of ["LR", "TB"]) {
    const { result, band } = await laid(pipeline({ direction }), direction);
    const nodes = diagramBounds(result.nodes);
    const drawn = drawnBounds(result.nodes);
    // The nodes' box leaves the band out; the drawing's box (fit, story camera, viewer,
    // export frame) takes it in.
    const across = direction === "LR" ? "y" : "x";
    assert.ok(band.box[across] < nodes[across]);
    assert.equal(drawn[across], band.box[across]);
    assert.ok(drawn.x <= band.box.x && drawn.y <= band.box.y);
    const sketch = await layoutSketch(await checked(pipeline({ direction })), {
      direction,
    });
    assert.equal(sketch.drawn.stages, 4);
    for (const label of ["Sources", "Ingest", "Store", "Serve"])
      assert.ok(sketch.svg.includes(`data-stage="${label}"`), label);
  }
  // The export measures the band element the canvas layer draws.
  assert.ok(DRAWN.split(", ").includes('[data-slot="stage-band"]'));
  // Without root stages there is no band and nothing changes.
  const plain = pipeline().replace(
    "stages: [Sources, Ingest, Store, Serve]\n",
    "",
  );
  const { result } = await laid(plain, "LR");
  const { stageBand } = await bandModule();
  assert.equal(stageBand(result.nodes), undefined);
  assert.deepEqual(drawnBounds(result.nodes), diagramBounds(result.nodes));
});

test("the RS-19 high-level reference recreated with root stages: every node within one column of the reference", async () => {
  // Reference placement read from the high-level figure of RS-19
  // (planning/Research/RS-19-editorial-layout-archetypes-for/outputs/2026-10-25-diagram-design-high-level.png,
  // described in outputs/2026-10-25-diagram-design-review.md, rule 1 "phase axis drawn once as
  // a banner"): five chevrons of equal width, each node's x-centre in its column. The
  // orchestration bar (x-centre 676 of 1200) and the identity footer (600 of 1200) stand over
  // the Storage column.
  const reference = {
    sources: 0,
    web: 0,
    ftp: 0,
    db: 0,
    legacy: 0,
    nifi: 1,
    trino: 2,
    minio: 2,
    airflow: 2,
    identity: 2,
    modeling: 3,
    dashboards: 4,
  };
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(
    `${root}workspace/examples/data-platform-stages.yaml`,
    "utf8",
  );
  assert.deepEqual(await errorsOf(text), []);
  const { result, band } = await laid(text, "LR");
  assert.deepEqual(
    band.columns.map((c) => c.label),
    [
      "Data sources",
      "Ingestion",
      "Storage",
      "Transformation & analysis",
      "Visualization",
    ],
  );
  const byId = new Map(result.nodes.map((n) => [n.id, n]));
  const absoluteX = (node) => {
    let x = node.position.x;
    for (let at = node; at.parentId;) {
      at = byId.get(at.parentId);
      x += at.position.x;
    }
    return x;
  };
  const columnAt = (x) =>
    band.columns.findIndex((c) => x >= c.start && x < c.end);
  const drawn = result.nodes.filter((n) => !n.hidden);
  assert.deepEqual(
    drawn.map((n) => n.id).sort(),
    Object.keys(reference).sort(),
  );
  for (const node of drawn) {
    const centre = absoluteX(node) + (node.width ?? 0) / 2;
    const column = columnAt(centre);
    assert.ok(column >= 0, `${node.id} lies under the band`);
    assert.ok(
      Math.abs(column - reference[node.id]) <= 1,
      `${node.id}: column ${column}, reference ${reference[node.id]}`,
    );
  }
});

test("the published viewer keeps root stages and a zone's stage, so the published file draws the same columns", async () => {
  const { sanitizePublishedText } = await load("viewer/manifest.ts");
  // The Store zone written into Serve: by its flows alone it would sit in Store.
  const text = pipeline({ pins: { store: "Serve" } });
  const published = sanitizePublishedText(text);
  assert.match(published, /^stages:/m);
  assert.match(published, /^\s+stage: Serve$/m);
  const columns = async (yaml) => {
    const { result } = await architectureLayout(await checked(yaml), "LR");
    return Object.fromEntries(
      top(result.nodes).map((n) => [n.id, n.data.rootStage?.column]),
    );
  };
  const authored = await columns(text);
  assert.equal(authored.store, 3);
  assert.deepEqual(await columns(published), authored);
});
