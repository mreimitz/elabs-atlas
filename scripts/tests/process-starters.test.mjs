// DG-94 P4b — the four process starters in workspace/starters/process/: metadata, body, zero
// compile issues, a scene valid against PROCESS_DEFINITIONS, zero geometry errors in TB and LR,
// the sales hand-off acceptance checks (no edge-node crossing, clear labels), the Create dialog
// list, and the four new personas. The folder is user-editable, so no test asserts that nothing
// else is in it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

// The icon a base catalog part draws under the active pack: the base entry, overlaid by the pack's
// own part file of the same vendor (a pack may give the base people its own icon set).
const PACK_PART_FILES = Object.entries(loadOrganizationPack().files)
  .filter(([key]) => key.startsWith("catalog.parts."))
  .map(([, file]) => file);
function partIcon(vendor, slug) {
  let icon = parse(
    readFileSync(join(root, `catalog/parts/${vendor}.yaml`), "utf8"),
  )?.[slug]?.icon;
  for (const file of PACK_PART_FILES)
    if (basename(file) === `${vendor}.yaml`)
      icon = parse(readFileSync(file, "utf8"))?.[slug]?.icon ?? icon;
  assert.ok(icon, `${vendor}/${slug} has an icon`);
  return icon;
}
// ssrLoadModule (not runnerImport): the layout family loads elkjs lazily.
const server = await ssrTestServer(root);
after(() => server.close());
const m = await server.ssrLoadModule(
  join(root, "scripts/tests/fixtures/process-starters-entry.ts"),
);
const catalog = m.bundledCatalog();
const startersDir = join(root, "workspace/starters/process");
const STARTERS = {
  blank: { label: "Blank", steps: 3, lanes: 0 },
  swimlanes: { label: "With swimlanes", steps: 9, lanes: 3 },
  approval: { label: "Approval", steps: 9, lanes: 3 },
  "sales-handoff": { label: "Sales hand-off", steps: 17, lanes: 3 },
};
const IDS = Object.keys(STARTERS).sort();
const text = (id) => readFile(join(startersDir, `${id}.yaml`), "utf8");
const describe = (i) =>
  `${i.code} @ ${i.range?.start?.line}:${i.range?.start?.col} ${i.message}`;
const withDirection = (source, direction) =>
  source
    .replace(/^direction: \w+\n/m, "")
    .replace(/^kind: process$/m, `kind: process\ndirection: ${direction}`);
const checked = (source) => {
  const r = m.checkText(source, m.ICON_NAMES, { catalog });
  return {
    ...r,
    // Until drawing is switched on, this is the one issue a process file carries.
    issues: r.issues.filter((i) => i.code !== "kind-not-implemented"),
  };
};
const geometry = (layout, spec) => m.checkProcessGeometry(layout, spec);
const errorsOf = (found) =>
  found
    .filter((i) => i.severity === "error")
    .map((i) => `${i.code}: ${i.message}`);
const infoOf = (found) =>
  found.filter((i) => i.severity === "info").map((i) => `${i.code}:${i.ids}`);

for (const [id, expected] of Object.entries(STARTERS)) {
  test(`${id}: exists, metadata, body and v2 header`, async () => {
    const source = await text(id);
    const { label, summary } = m.starterMeta(source);
    assert.equal(label, expected.label);
    assert.ok(summary && summary.length <= 140, `${id}: summary`);
    const body = m.starterBody(source, "process");
    assert.equal(body, source.replace(/^# starter-(label|summary):.*\n/gm, ""));
    assert.ok(body.startsWith('diagram: "2"\nkind: process\n'), id);
    assert.ok(!/^# starter-/m.test(body));
  });

  test(`${id}: compiles with zero issues and a valid scene`, async () => {
    const r = checked(await text(id));
    assert.deepEqual(r.issues.map(describe), []);
    assert.ok(r.ast?.process, `${id}: has a process`);
    const { spec } = m.compileProcess(r.ast);
    assert.deepEqual(
      m.validateFlowSpec(spec, m.PROCESS_DEFINITIONS),
      [],
      `${id}: scene valid against PROCESS_DEFINITIONS`,
    );
    assert.equal(
      spec.nodes.filter((n) => n.type === "proc/step").length,
      expected.steps,
      `${id}: steps`,
    );
    assert.equal(
      spec.nodes.filter((n) => n.type === "proc/lane").length,
      expected.lanes,
      `${id}: lanes`,
    );
    assert.ok(r.ast.title && r.ast.description, `${id}: title, description`);
  });

  for (const direction of ["TB", "LR"]) {
    test(`${id}: zero geometry errors in ${direction}`, async () => {
      const { ast } = checked(withDirection(await text(id), direction));
      const { spec, view } = m.compileProcess(ast);
      const layout = await m.layoutProcess(spec, view);
      assert.equal(layout.direction, direction);
      assert.deepEqual(errorsOf(geometry(layout, spec)), []);
    });
  }
}

test("sales-handoff: no edge crosses a node, a label or a header; labels clear in TB and LR", async () => {
  for (const direction of ["TB", "LR"]) {
    const { ast } = checked(
      withDirection(await text("sales-handoff"), direction),
    );
    const { spec, view } = m.compileProcess(ast);
    const layout = await m.layoutProcess(spec, view);
    const found = geometry(layout, spec);
    const clear = found.filter((i) =>
      /^(edge-crosses-|label-overlap)/.test(i.code),
    );
    assert.deepEqual(clear.map(describe), [], direction);
    // Both decisions branch on distinct sides, Yes and No labelled at the origin.
    for (const d of ["qualified", "accepted"]) {
      const outs = layout.next.filter((n) => n.id.startsWith(`${d}->`));
      assert.equal(outs.length, 2);
      assert.notEqual(
        outs[0].sourceSide,
        outs[1].sourceSide,
        `${d} ${direction}`,
      );
      assert.deepEqual(outs.map((o) => o.label?.lines.join(" ")).sort(), [
        "No",
        "Yes",
      ]);
    }
    // The only info item is the one reported loop.
    assert.deepEqual(infoOf(found), ["back-edge:revise->merge"], direction);
  }
});

test("sales-handoff: a condition, a default, a story order, a story, an annotation and a subprocess", async () => {
  const source = await text("sales-handoff");
  const { ast } = checked(source);
  const { spec } = m.compileProcess(ast);
  const next = spec.edges.filter((e) => e.type === "proc/next");
  assert.ok(next.some((e) => e.data?.condition));
  assert.ok(next.some((e) => e.data?.default === true));
  const steps = next
    .map((e) => e.data?.step)
    .filter((s) => typeof s === "number")
    .sort((a, b) => a - b);
  assert.deepEqual(
    steps,
    Array.from({ length: steps.length }, (_, i) => i + 1),
  );
  assert.ok(steps.length >= 8);
  assert.ok((ast.story?.steps?.length ?? 0) >= 3);
  assert.ok(source.includes("type: annotation"));
  assert.ok(source.includes("type: subprocess"));
});

test("approval: the requester has its own lane and holds the request and the revise step", async () => {
  const { ast } = checked(await text("approval"));
  const steps = new Map(ast.process.steps.map((s) => [s.id, s.lane]));
  assert.equal(steps.get("request"), "employee");
  assert.equal(steps.get("revise"), "employee");
  assert.equal(steps.get("review"), "manager");
  assert.equal(steps.get("record"), "finance");
  assert.deepEqual(
    ast.process.lanes.map((l) => l.id),
    ["employee", "manager", "finance"],
  );
});

test("the Create dialog lists the four process starters, Blank first", async () => {
  const sources = await Promise.all(
    IDS.map(async (id) => ({
      path: `starters/process/${id}.yaml`,
      text: await text(id),
    })),
  );
  const list = m.listStarters("process", sources);
  assert.deepEqual(
    list.map((e) => e.id),
    ["blank", "approval", "sales-handoff", "swimlanes"],
  );
  assert.deepEqual(
    list.map((e) => e.label),
    ["Blank", "Approval", "Sales hand-off", "With swimlanes"],
  );
  assert.ok(list.every((e) => e.description.length > 0 && !e.unreadable));
});

const PERSONAS = [
  ["developer", "Developer", "source", partIcon("generic", "developer")],
  [
    "data-steward",
    "Data steward",
    "support",
    partIcon("generic", "data-steward"),
  ],
  ["executive", "Executive", "consumer", partIcon("generic", "executive")],
  [
    "support-engineer",
    "Support engineer",
    "support",
    partIcon("generic", "support-engineer"),
  ],
];

test("the four new personas read in both catalog readers under People, with a layout role, and are offered to a process", async () => {
  const disk = await import(join(root, "server/catalog-fs.mjs"));
  const live = await disk.readAll(new Set(m.ICON_NAMES));
  assert.deepEqual(live.problems, []);
  for (const [reader, entries] of [
    ["server", live.entries],
    ["client", m.BUNDLED_CATALOG.entries],
  ]) {
    for (const [slug, label, role, icon] of PERSONAS) {
      const e = entries.find((c) => c.vendor === "generic" && c.slug === slug);
      assert.ok(e, `${reader}: ${slug}`);
      assert.equal(e.name, `generic/people/${slug}`, `${reader}: ${slug} path`);
      assert.equal(e.folder, "generic/people", `${reader}: ${slug} folder`);
      assert.equal(e.label, label);
      assert.equal(e.kind, "actor");
      assert.equal(e.icon, icon);
      assert.ok(e.tags.includes("people"));
      assert.equal(e.layoutRole, role, `${reader}: ${slug} layoutRole`);
      assert.equal(e.usableIn, undefined, `${reader}: ${slug} usableIn`);
    }
  }
  // The server's kind search (what MCP offers) lists them for a process.
  const offered = disk
    .search(live.entries, "", { limit: 10_000, usableIn: "process" })
    .map((e) => e.name);
  for (const [slug] of PERSONAS)
    assert.ok(offered.includes(`generic/people/${slug}`));
});

test("a lane that refs a new persona takes its title and icon, by the canonical and the legacy ref", () => {
  for (const form of ["generic/people/", "generic/"]) {
    const source = [
      'diagram: "2"',
      "kind: process",
      "lanes:",
      ...PERSONAS.map(([slug]) => `  - ref: catalog/${form}${slug}`),
      "steps:",
      ...PERSONAS.map(([slug]) => `  - { id: s-${slug}, lane: ${slug} }`),
      "",
    ].join("\n");
    const r = checked(source);
    assert.deepEqual(r.issues.map(describe), [], form);
    assert.deepEqual(
      r.ast.process.lanes.map((l) => [l.title, l.icon]),
      PERSONAS.map(([, label, , icon]) => [label, icon]),
      form,
    );
  }
});
