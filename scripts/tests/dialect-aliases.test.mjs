// DG-354 — the file-format vocabulary through the organization pack (docs/organization-pack.md,
// "Dialect aliases"): the core reads, checks and compiles canonical names (an ERD entity's
// `hints`, the issue code `bad-hint`, the theme `base`); a pack table's spellings read as those
// names, are located and worded as written, and reach the core through the build-provided
// module. The organization pack's own spellings are checked by its pack check of the same name.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { ssrTestServer } from "./helpers/vite-server.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
/** The base modules this file reads: the dialect, the ERD compiler, the schemas, the editor's
 * completions, the icon names, the viewer manifest and the theme resolution. */
const MODULES = {
  "src/spec/dialect/index.ts": [
    "checkArchYaml",
    "normalizeArch",
    "parseArchYaml",
  ],
  "src/spec/compile/compile-erd.ts": ["compileErd"],
  "src/spec/dialect/schema.ts": ["buildArchSchemaV2", "erdSchemas"],
  "src/editor/yaml-schema.ts": ["schemasAt"],
  "src/icons/icon-names.ts": ["ICON_NAMES"],
  "src/viewer/manifest.ts": ["sanitizePublishedText"],
  "src/spec/theme-resolution.mjs": ["BASE_ALIASES"],
};
/**
 * Load `names` from each source module in `modules` through `load` (one at a time, so a module
 * graph is evaluated once and in order). Every module and name is on the tree before the alias
 * tables, so this file loads there too and its tests fail for the right reason (revert proof).
 */
const loadNames = async (load, modules) => {
  const out = {};
  for (const [path, names] of Object.entries(modules)) {
    const mod = await load(path);
    for (const name of names) out[name] = mod[name];
  }
  return out;
};
const server = await ssrTestServer(root);
after(() => server.close());
const m = await loadNames(
  (path) => server.ssrLoadModule(join(root, path)),
  MODULES,
);
const quiet = { log: () => {} };
// A pack table of the test's own (the parameter every alias reader takes): it spells the
// canonical hints key `model` and the issue code bad-hint `bad-model`.
const SPELLED = {
  keys: { model: "hints" },
  themes: {},
  issueCodes: { "bad-hint": "bad-model" },
  labels: {},
  styles: {},
};
const NEUTRAL = {
  keys: {},
  themes: {},
  issueCodes: {},
  labels: {},
  styles: {},
};
/** The alias helpers (src/spec/dialect/aliases.ts), loaded by the tests that need them. */
const aliasesModule = () =>
  server.ssrLoadModule(join(root, "src/spec/dialect/aliases.ts"));
/** The hints key as the active pack spells it (`hints` when it spells none). */
const ACTIVE_HINTS = (await aliasesModule()).keySpelling("hints");

const erd = (entity) =>
  `diagram: "2"\nkind: erd\nentities:\n  - name: sales\n${entity}    columns: [id pk]\n`;
/** normalize with an explicit alias table: the issues and the first entity's AST. */
const normalized = (text, aliases) => {
  const parsed = m.parseArchYaml(text);
  const out = m.normalizeArch(parsed.raw, parsed.sourceMap, { aliases });
  return { issues: out.issues, entity: out.ast?.erd?.entities?.[0] };
};

test("neutral table: a pack spelling is an ordinary unknown key, hints: reads as before", () => {
  const unknown = normalized(erd("    model: { role: fact }\n"), NEUTRAL);
  assert.deepEqual(
    unknown.issues.map((i) => [i.code, i.path]),
    [["unknown-prop", "entities[0].model"]],
  );
  assert.equal(unknown.entity.hints, undefined);
  const read = normalized(erd("    hints: { role: fact }\n"), NEUTRAL);
  assert.deepEqual(read.issues, []);
  assert.equal(read.entity.hints.role, "fact");
  // With a pack table that spells it, the same model: reads as the hints, with no issue.
  const aliased = normalized(erd("    model: { role: fact }\n"), SPELLED);
  assert.deepEqual(aliased.issues, []);
  assert.equal(aliased.entity.hints.role, "fact");
});

test("the alias tables reach the core through the build-provided module, the same in Node and the build", async () => {
  const { baseThemeDataSource, dialectAliases: aliasesOfPack } =
    await import("../../server/organization-pack-plugin.mjs");
  const { dialectAliases: sourceAliases } =
    await import("../../src/themes/base-theme-data.mjs");
  const { dialectAliasTables } = await aliasesModule();
  const active = loadOrganizationPack(quiet);
  assert.deepEqual(sourceAliases, aliasesOfPack(active));
  assert.ok(
    baseThemeDataSource(active).includes(
      `export const dialectAliases = ${JSON.stringify(aliasesOfPack(active))};`,
    ),
  );
  const neutral = loadOrganizationPack({ id: "neutral", ...quiet });
  assert.deepEqual(aliasesOfPack(neutral), {
    keys: {},
    themes: {},
    issueCodes: {},
    labels: {},
    styles: {},
  });
  assert.deepEqual(dialectAliasTables(aliasesOfPack(neutral)), NEUTRAL);
});

test("the published viewer keeps an entity's hints under the key as written (canonical or the pack's)", () => {
  for (const key of [ACTIVE_HINTS, "hints"]) {
    const out = parse(
      m.sanitizePublishedText(
        erd(`    ${key}: { role: fact, source: lib://a.qvd, private: x }\n`),
      ),
    );
    assert.deepEqual(out.entities[0][key], { role: "fact" }, key);
  }
});

test("a wrong-typed pack spelling is located and worded as written, never as the canonical key", () => {
  const { issues } = normalized(erd("    model: 5\n"), SPELLED);
  assert.deepEqual(
    issues.map((i) => [i.code, i.path, i.message]),
    [
      [
        "wrong-type",
        "entities[0].model",
        '"entities[0].model" must be an object.',
      ],
    ],
  );
  // The canonical key, read with the neutral table, is checked and worded the same way.
  assert.deepEqual(
    normalized(erd("    hints: 5\n"), NEUTRAL).issues.map((i) => [
      i.code,
      i.path,
      i.message,
    ]),
    [
      [
        "wrong-type",
        "entities[0].hints",
        '"entities[0].hints" must be an object.',
      ],
    ],
  );
});
