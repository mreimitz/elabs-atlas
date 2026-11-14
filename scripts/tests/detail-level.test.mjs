// DG-234 — the detail level of the technical lens (faithful | balanced | simplified): the
// compile (folds to the leaf budget, the `overview:` hint, subtitles hidden, the `overview`
// label mode), the layout trace `detail.fold.*`, the dialect key, and the published snapshot.
// The simplified level of the organization pack's gateway example is checked by its own pack
// check of the same name.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const layered = layeredWorkspace();
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`${root}src/${path}`);
const { checkText } = await load("server-surface.ts");
const { ICON_NAMES } = await load("icons/icon-names.ts");
const { layoutReport } = await load("layout/layout-report.ts");
const { createViewerSnapshot } = await load("viewer/create-snapshot.ts");
const { validateSnapshot } = await load("viewer/manifest.ts");
/**
 * DG-234's own module, loaded inside the tests that need it: before the change it does not
 * exist, so each test then fails on its own assertion instead of the whole file failing to load.
 */
async function optional(path) {
  try {
    return await load(path);
  } catch {
    return {};
  }
}
const detailModule = () => optional("spec/compile/detail-level.ts");

const example = (name) => readFile(`${layered}/examples/${name}.yaml`, "utf8");

const compile = (text, detail) =>
  checkText(text, ICON_NAMES, detail ? { detail } : {});
const errorsOf = (text) =>
  compile(text).issues.filter((issue) => issue.severity === "error");

/** Leaves drawn: open leaves plus the outermost folded zones (a fold draws one chip). */
function visibleLeaves(spec, collapsed) {
  const folded = new Set(collapsed);
  const byId = new Map(spec.nodes.map((node) => [node.id, node]));
  const hidden = (node) => {
    for (let p = node.parent; p !== undefined; p = byId.get(p)?.parent)
      if (folded.has(p)) return true;
    return false;
  };
  return spec.nodes.filter(
    (node) =>
      !hidden(node) &&
      (node.type === "arch/zone"
        ? folded.has(node.id)
        : node.type !== "arch/note"),
  ).length;
}

const traceRules = (report, id) =>
  (report.zones.find((zone) => zone.id === id)?.trace ?? []).map(
    (entry) => entry.rule,
  );

/** Three zones; `persistence` holds two stores; the budget alone would fold nothing. */
const HINTED = [
  'diagram: "1"',
  "title: Hinted",
  "overview: { fold: [persistence], focal: gateway }",
  "zones:",
  "  - id: edge",
  "    title: Edge",
  "    children:",
  "      - { id: gateway, title: Gateway, subtitle: Ingress }",
  "  - id: persistence",
  "    title: Persistence",
  "    children:",
  "      - { id: db, title: Database, type: datastore }",
  "      - { id: cache, title: Cache, type: datastore }",
  "nodes:",
  "  - { id: client, title: Client }",
  "flows:",
  "  - client -> gateway: { label: requests, protocol: HTTPS }",
  "  - gateway -> db: { label: writes }",
  "  - db -> cache: { label: warm }",
].join("\n");

test("overview hint folds the named zone and marks the focal, regardless of the budget", async () => {
  const { DETAIL_LEAF_BUDGET } = await detailModule();
  assert.equal(DETAIL_LEAF_BUDGET?.balanced, 12);
  assert.deepEqual(errorsOf(HINTED), []);
  const faithful = compile(HINTED);
  // The faithful level ignores the hint: nothing folded, no focal.
  assert.deepEqual(faithful.view.collapsed, []);
  assert.equal(
    faithful.spec.nodes.some((node) => node.data.focal),
    false,
  );
  for (const level of ["balanced", "simplified"]) {
    const shown = compile(HINTED, level);
    assert.deepEqual(shown.view.collapsed, ["persistence"], level);
    const focal = shown.spec.nodes.filter((node) => node.data.focal);
    assert.deepEqual(
      focal.map((node) => node.id),
      ["gateway"],
      level,
    );
    for (const edge of shown.spec.edges) {
      const touches = edge.source === "gateway" || edge.target === "gateway";
      assert.equal(
        Boolean(edge.data.focal),
        touches,
        `${level} ${edge.id} focal`,
      );
      assert.equal(
        Boolean(edge.data.muted),
        !touches,
        `${level} ${edge.id} muted`,
      );
    }
  }
  // The layout report at a level traces the fold by its reason.
  const report = await layoutReport(faithful, { detail: "balanced" });
  assert.ok(
    traceRules(report, "persistence").includes("detail.fold.hint"),
    JSON.stringify(traceRules(report, "persistence")),
  );
  const plain = await layoutReport(faithful);
  assert.equal(
    traceRules(plain, "persistence").some((rule) => rule.startsWith("detail.")),
    false,
  );
});

test("auto-fold keeps the lakehouse within budget, deepest zone first, deterministically", async () => {
  const text = await example("lakehouse-aws");
  const faithful = compile(text);
  assert.ok(faithful.spec);
  assert.ok(
    visibleLeaves(faithful.spec, faithful.view.collapsed) > 12,
    "the example draws more leaves than either budget",
  );
  const simple = compile(text, "simplified");
  const balanced = compile(text, "balanced");
  assert.ok(visibleLeaves(simple.spec, simple.view.collapsed) <= 7);
  assert.ok(visibleLeaves(balanced.spec, balanced.view.collapsed) <= 12);
  assert.ok(
    balanced.view.collapsed.length < simple.view.collapsed.length,
    "balanced folds less than simplified",
  );
  // Deepest zone first: the private subnet, then its VPC, then the AWS account.
  assert.deepEqual(balanced.view.collapsed, ["private"]);
  assert.deepEqual(simple.view.collapsed, ["private", "vpc", "aws"]);
  // Same input, same folds.
  assert.deepEqual(
    compile(text, "simplified").view.collapsed,
    simple.view.collapsed,
  );
  const report = await layoutReport(faithful, { detail: "simplified" });
  const folded = report.zones.filter((zone) =>
    zone.trace.some((entry) => entry.rule === "detail.fold.auto"),
  );
  assert.ok(folded.length > 0, "the report names the automatic folds");
  for (const zone of folded)
    assert.ok(simple.view.collapsed.includes(zone.id), zone.id);
});

/**
 * Nine leaves, over the simplified budget of 7: `shallow` (top level, 5 leaves, gain 4), `outer`
 * (top level, `o1` and the nested `deep`, gain 3) and `deep` (inside `outer`, 3 leaves, gain 2).
 * The largest gain is `shallow`; the deepest zone is `deep`, and folding it alone is enough.
 */
const DEPTHS = [
  'diagram: "1"',
  "title: Depths",
  "zones:",
  "  - id: shallow",
  "    title: Shallow",
  "    children:",
  "      - { id: s1, title: S1 }",
  "      - { id: s2, title: S2 }",
  "      - { id: s3, title: S3 }",
  "      - { id: s4, title: S4 }",
  "      - { id: s5, title: S5 }",
  "  - id: outer",
  "    title: Outer",
  "    children:",
  "      - { id: o1, title: O1 }",
  "      - id: deep",
  "        title: Deep",
  "        children:",
  "          - { id: d1, title: D1 }",
  "          - { id: d2, title: D2 }",
  "          - { id: d3, title: D3 }",
  "flows:",
  "  - s1 -> o1",
  "  - o1 -> d1",
].join("\n");
const withOverview = (hint) =>
  DEPTHS.replace("title: Depths", `title: Depths\noverview: ${hint}`);

test("auto-fold takes the deepest zone first, not the largest gain", () => {
  assert.deepEqual(errorsOf(DEPTHS), []);
  const shown = compile(DEPTHS, "simplified");
  assert.deepEqual(shown.view.collapsed, ["deep"]);
  assert.ok(visibleLeaves(shown.spec, shown.view.collapsed) <= 7);
});

test("an over-budget hint folds what it names, not the automatic choice", async () => {
  const text = withOverview("{ fold: [shallow] }");
  assert.deepEqual(errorsOf(text), []);
  const shown = compile(text, "simplified");
  assert.deepEqual(shown.view.collapsed, ["shallow"]);
  const report = await layoutReport(compile(text), { detail: "simplified" });
  assert.ok(traceRules(report, "shallow").includes("detail.fold.hint"));
  assert.equal(
    traceRules(report, "deep").some((rule) => rule.startsWith("detail.")),
    false,
  );
});

test("a focal zone stays open: the auto-fold folds another zone instead", () => {
  const text = withOverview("{ focal: deep }");
  assert.deepEqual(errorsOf(text), []);
  const shown = compile(text, "simplified");
  assert.equal(
    shown.spec.nodes.find((node) => node.id === "deep").data.focal,
    true,
  );
  assert.deepEqual(shown.view.collapsed, ["shallow"]);
});

test("simplified draws a nested support zone as a crosscut bar", () => {
  const text = [
    'diagram: "1"',
    "title: Support",
    "zones:",
    "  - id: platform",
    "    title: Platform",
    "    children:",
    "      - { id: api, title: API }",
    "      - { id: worker, title: Worker }",
    "      - id: ops",
    "        title: Operations",
    "        layoutRole: support",
    "        children:",
    "          - { id: logs, title: Logs }",
    "flows:",
    "  - api -> worker",
    "  - logs -> api",
  ].join("\n");
  assert.deepEqual(errorsOf(text), []);
  const ops = (level) =>
    compile(text, level).spec.nodes.find((node) => node.id === "ops").data;
  assert.equal(ops().layoutRole, "support");
  assert.equal(ops("simplified").layoutRole, "crosscut");
  assert.equal(ops("simplified").crosscut, "after");
  assert.equal(ops("balanced").layoutRole, "support");
});

test("overview hint: unknown zones, node ids and an unknown focal are errors", () => {
  const bad = HINTED.replace(
    "overview: { fold: [persistence], focal: gateway }",
    "overview: { fold: [persistence, nowhere, gateway, persistence], focal: ghost }",
  );
  const errors = errorsOf(bad);
  const paths = errors.map((e) => e.path).sort();
  assert.deepEqual(paths, [
    "overview.focal",
    "overview.fold[1]",
    "overview.fold[2]",
    "overview.fold[3]",
  ]);
  // Architecture only.
  const sequence = [
    'diagram: "2"',
    "kind: sequence",
    "title: Calls",
    "overview: { focal: a }",
    "participants:",
    "  - { id: a, title: A }",
    "  - { id: b, title: B }",
    "messages:",
    "  - a -> b: hello",
  ].join("\n");
  assert.ok(
    errorsOf(sequence).some((e) => e.path === "overview"),
    JSON.stringify(errorsOf(sequence)),
  );
});

test("the published snapshot carries the detail level and keeps the overview hint", async () => {
  const snapshot = await createViewerSnapshot({
    text: HINTED,
    theme: "light",
    catalog: [],
    iconNames: new Set(),
    detail: "simplified",
    loadDocument: async (path) => {
      throw new Error(`no document should be needed: ${path}`);
    },
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  assert.equal(snapshot.detail, "simplified");
  assert.match(snapshot.documents["published.yaml"], /overview:/);
  validateSnapshot(structuredClone(snapshot));
  assert.throws(
    () => validateSnapshot({ ...structuredClone(snapshot), detail: "loud" }),
    /detail level/,
  );
  const faithful = await createViewerSnapshot({
    text: HINTED,
    theme: "light",
    catalog: [],
    iconNames: new Set(),
    detail: "faithful",
    loadDocument: async () => {
      throw new Error("none");
    },
    loadIcon: async () => ({
      label: "x",
      src: "data:image/svg+xml;base64,PHN2Zy8+",
    }),
  });
  assert.equal(Object.hasOwn(faithful, "detail"), false);
});

test("the address carries the level; the viewer starts from the address, then the snapshot", async () => {
  const location = { pathname: "/", search: "", hash: "#d/examples/a.yaml" };
  const replaced = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, "window");
  globalThis.window = {
    location,
    history: { state: null, replaceState: (_s, _t, url) => replaced.push(url) },
  };
  try {
    const {
      detailLevelOfSearch,
      searchWithDetailLevel,
      detailLevelActions,
      detailLevelStore,
    } = await optional("shell/detail-level-store.ts");
    assert.equal(detailLevelOfSearch?.("?detail=simplified"), "simplified");
    assert.equal(detailLevelOfSearch("?x=1&detail=balanced"), "balanced");
    assert.equal(detailLevelOfSearch("?detail=loud"), undefined);
    assert.equal(detailLevelOfSearch(""), undefined);
    assert.equal(
      searchWithDetailLevel("?x=1", "simplified"),
      "?x=1&detail=simplified",
    );
    assert.equal(
      searchWithDetailLevel("?detail=balanced&x=1", "faithful"),
      "?x=1",
    );
    assert.equal(searchWithDetailLevel("?detail=balanced", "faithful"), "");

    const level = () => detailLevelStore.get().level;
    // URL first, then the published snapshot, then faithful.
    location.search = "?detail=balanced";
    detailLevelActions.start("simplified");
    assert.equal(level(), "balanced");
    location.search = "?detail=loud";
    detailLevelActions.start("simplified");
    assert.equal(level(), "simplified");
    location.search = "";
    detailLevelActions.start(undefined);
    assert.equal(level(), "faithful");

    // A choice replaces the entry and keeps the path and the hash route.
    detailLevelActions.set("simplified");
    assert.deepEqual(replaced, ["/?detail=simplified#d/examples/a.yaml"]);
  } finally {
    if (saved) Object.defineProperty(globalThis, "window", saved);
    else delete globalThis.window;
  }
});
