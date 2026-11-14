import { test } from "node:test";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { contractFromManifest } from "../../../server/managed/story-template.mjs";
import { iconInventory } from "../../../server/managed/content-compatibility.mjs";
import * as engine from "../../../.managed/content-engine.mjs";
import {
  checkFixture,
  expected,
  isBaseFixture,
} from "../../../scripts/tests/helpers/presentation-fixtures.mjs";

// DG-221 step 7 for this pack's own deck (checks/fixtures/presentations/, the pilot): its
// expected.json entries under the contract the server compiles from the pack's corporate story
// design, with the icon inventory the server gives it. The base fixtures run in
// scripts/tests/presentation-fixtures.test.mjs.
const manifest = parse(
  readFileSync(
    new URL(
      "../workspace/templates/corporate.story-template.yaml",
      import.meta.url,
    ),
    "utf8",
  ),
);
const contract = contractFromManifest(manifest, {
  icons: iconInventory(engine, manifest),
});

for (const [file, entries] of Object.entries(expected))
  if (!isBaseFixture(file))
    test(`fixture ${file}`, () => checkFixture(file, entries, contract));
