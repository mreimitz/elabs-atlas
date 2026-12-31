import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { runnerImport } from "vite";
import { loadOrganizationPack } from "../server/organization-pack.mjs";
import presentationTemplate from "../server/managed/story-template-schema.mjs";
import theme from "../server/managed/theme-schema.mjs";
import documentDesign from "../server/managed/document-design-schema.mjs";
import whiteboard from "../src/spec/whiteboard-schema.mjs";
import chart from "../src/spec/chart-json-schema.mjs";
import table from "../src/spec/table-json-schema.mjs";
import form from "../src/spec/form-json-schema.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const runner = { root, configFile: false, logLevel: "error" };
const { module } = await runnerImport(
  fileURLToPath(new URL("../src/spec/dialect/schema.ts", import.meta.url)),
  runner,
);
// DG-354: schema/ holds the neutral (canonical) spelling; a pack that renames dialect keys or
// style profiles ships the same schema in its own spelling (`dialect.schemas`, docs/organization-pack.md).
const { NO_DIALECT_ALIASES, ACTIVE_DIALECT_ALIASES } = (
  await runnerImport(
    fileURLToPath(new URL("../src/spec/dialect/aliases.ts", import.meta.url)),
    runner,
  )
).module;
// DG-26 — v1 and (DG-91) v2 from here on: the v0 file stays on disk, frozen, for v0 fixtures.
mkdirSync(new URL("../schema/", import.meta.url), { recursive: true });
for (const [file, schema] of [
  ["arch-diagram.v1.schema.json", module.buildArchSchema(NO_DIALECT_ALIASES)],
  ["arch-diagram.v2.schema.json", module.buildArchSchemaV2(NO_DIALECT_ALIASES)],
  // DG-222: the story-template manifest; its source is the managed module.
  ["story-template.v1.json", presentationTemplate],
  // DG-320: the theme and the document design; their sources are managed modules too.
  ["theme.v1.json", theme],
  ["document-design.v1.json", documentDesign],
  // DG-533: the whiteboard source; its source is the shared spec module.
  ["whiteboard.v1.json", whiteboard],
  // DG-554: the chart source; its source is the shared spec module.
  ["chart.v1.json", chart],
  // DG-584: the table, workbook and form source; its source is the shared spec module.
  ["table.v1.json", table],
  // DG-590: the form source by itself; its source is the shared spec module.
  ["form.v1.json", form],
]) {
  writeFileSync(
    new URL(`../schema/${file}`, import.meta.url),
    `${JSON.stringify(schema, null, 2)}\n`,
  );
  console.log(`${file}: ${Object.keys(schema.$defs ?? {}).length} $defs`);
}

// DG-354: the active pack's spelled schemas, as data inside the pack (formatted here: the
// `schema:build` script's prettier call lists schema/ only).
const pack = loadOrganizationPack();
const spelled = {
  "arch-diagram.v1.schema.json": () =>
    module.buildArchSchema(ACTIVE_DIALECT_ALIASES),
  "arch-diagram.v2.schema.json": () =>
    module.buildArchSchemaV2(ACTIVE_DIALECT_ALIASES),
};
for (const [file, path] of Object.entries(
  pack.manifest.dialect?.schemas ?? {},
)) {
  if (!spelled[file])
    throw new Error(`pack ${pack.id}: no schema named ${file}`);
  const target = join(pack.directory, path);
  mkdirSync(dirname(target), { recursive: true });
  const text = await format(JSON.stringify(spelled[file](), null, 2), {
    ...(await resolveConfig(target)),
    filepath: target,
  });
  writeFileSync(target, text);
  console.log(`pack ${pack.id}: ${path}`);
}
