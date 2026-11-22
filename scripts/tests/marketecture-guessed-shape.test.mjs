// DG-426 — a marketecture that draws nothing says so (`empty-marketecture`, a warning), and the
// keys of a guessed shape (bands of tiles) name the shape to write; every marketecture the
// product ships stays free of both.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

import { BASE_DIALECT_FIXTURES } from "./helpers/dialect-fixtures.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
import { KIND_GUIDES } from "../../server/managed/mcp/kind-guide.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const opts = { root, configFile: false, logLevel: "error" };
const { module: m } = await runnerImport(
  join(root, "scripts/tests/fixtures/marketecture-entry.ts"),
  opts,
);
const { module: guide } = await runnerImport(
  join(root, "src/spec/dialect/layout-guide.ts"),
  opts,
);
const { module: home } = await runnerImport(
  join(root, "src/home/starters.ts"),
  opts,
);
const catalog = m.bundledCatalog();
const issuesOf = (text) =>
  m.checkArchYaml(text, m.ICON_NAMES, { catalog }).issues;
const mk = (body) => `diagram: "2"\nkind: marketecture\ntitle: T\n${body}`;
const BAND =
  "regions:\n  - type: band\n    title: A\n    children:\n      - X\n";
const empties = (issues) =>
  issues.filter((i) => i.code === "empty-marketecture");

test("a marketecture with no region to draw gets one empty-marketecture warning, placed", () => {
  for (const [body, path, line] of [
    ["", "kind", 2], // regions not written: on kind
    ["regions: []\n", "regions", 4],
    ["regions:\n", "regions", 4], // an empty value reads as null
  ]) {
    const found = empties(issuesOf(mk(body)));
    assert.equal(found.length, 1, JSON.stringify(body));
    assert.equal(found[0].severity, "warning");
    assert.equal(found[0].path, path, JSON.stringify(body));
    assert.equal(found[0].range?.start.line, line, JSON.stringify(body));
    assert.match(found[0].message, /draws nothing/);
    assert.match(found[0].message, /regions:/);
  }
  // A warning only: the file still checks and compiles.
  const result = m.checkText(mk(""), m.ICON_NAMES, {});
  assert.ok(result.ast?.marketecture, "compiles to a marketecture");
  assert.equal(
    result.issues.filter((i) => i.severity === "error").length,
    0,
    JSON.stringify(result.issues),
  );
  // A region to draw: no warning. A wrong-typed regions value is wrong-type, not repeated.
  assert.deepEqual(empties(issuesOf(mk(BAND))), []);
  const typed = issuesOf(mk("regions: x\n"));
  assert.deepEqual(empties(typed), []);
  assert.ok(typed.some((i) => i.code === "wrong-type" && i.path === "regions"));
});

test("bands, layers or rows at the root name regions with type: band; still unknown-prop", () => {
  for (const key of ["bands", "layers", "rows"]) {
    const issues = issuesOf(
      mk(`${key}:\n  - title: A\n    tiles:\n      - label: X\n`),
    );
    const hit = issues.find((i) => i.path === key);
    assert.equal(hit?.code, "unknown-prop", key);
    assert.equal(hit.severity, "warning", key);
    assert.match(hit.message, new RegExp(`^"${key}" is not a key`), key);
    assert.match(hit.message, /regions:/, key);
    assert.match(hit.message, /type: band/, key);
    assert.match(hit.message, /children:/, key);
    // Nothing is drawn, so the sheet says so too.
    assert.equal(empties(issues).length, 1, key);
  }
});

test("tiles or items on a region, at any depth, name children; other unknown keys keep their words", () => {
  const issues = issuesOf(
    mk(
      [
        "regions:",
        "  - type: band",
        "    title: A",
        "    tiles: [X]",
        "    children:",
        "      - type: row",
        "        title: B",
        "        items: [Y]",
        "        children:",
        "          - label: Z",
        "            colour: red",
        "",
      ].join("\n"),
    ),
  );
  const at = (path) => issues.find((i) => i.path === path);
  for (const path of ["regions[0].tiles", "regions[0].children[0].items"]) {
    assert.equal(at(path)?.code, "unknown-prop", path);
    assert.match(at(path).message, /under children:/, path);
  }
  // A key outside the guessed shape keeps the generic message.
  assert.equal(
    at("regions[0].children[0].children[0].colour")?.message,
    '"colour" is not a prop of Tile.',
  );
  // The root `items` is a marketecture key (the item style); it is not reworded or reported.
  assert.equal(
    issuesOf(mk(`items: classic\n${BAND}`)).find((i) => i.path === "items"),
    undefined,
  );
});

/** Every marketecture YAML the product ships or shows an author. */
function shippedMarketectures() {
  const out = [];
  const walk = (dir, label) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const at = join(dir, e.name);
      if (e.isDirectory()) walk(at, `${label}/${e.name}`);
      else if (e.name.endsWith(".yaml")) {
        const text = readFileSync(at, "utf8");
        if (/^kind: marketecture$/m.test(text))
          out.push([`${label}/${e.name}`, text]);
      }
    }
  };
  walk(layeredWorkspace(), "workspace");
  // The base fixtures that expect no issue (the others list theirs, checked elsewhere).
  for (const name of readdirSync(BASE_DIALECT_FIXTURES)) {
    if (!/marketecture.*\.yaml$/.test(name)) continue;
    const text = readFileSync(join(BASE_DIALECT_FIXTURES, name), "utf8");
    if (!/^# expect:/m.test(text)) out.push([`fixture ${name}`, text]);
  }
  out.push(["built-in blank", home.BUILT_IN_MARKETECTURE_BLANK]);
  out.push(["MCP kind guide example", KIND_GUIDES.marketecture.example]);
  for (const r of guide.layoutGuide("marketecture").recipes)
    out.push([`layout guide: ${r.title}`, r.yaml]);
  return out;
}

test("every shipped marketecture stays free of empty-marketecture and unknown keys", () => {
  const all = shippedMarketectures();
  assert.ok(all.length >= 12, `found ${all.length}`);
  for (const [label, text] of all) {
    const found = issuesOf(text).filter(
      (i) => i.code === "empty-marketecture" || i.code === "unknown-prop",
    );
    assert.deepEqual(
      found.map((i) => `${i.code} @ ${i.path}`),
      [],
      label,
    );
  }
});
