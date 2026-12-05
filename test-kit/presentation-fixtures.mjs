// The kit's `presentation-fixtures` view (`core("presentation-fixtures")`, docs/organization-pack.md,
// "The pack test kit"): the runner of the presentation linter fixtures (RS-18 fixture README),
// shared by the DG-221 fixture test (hand-written contract), the DG-222 template test (the
// contract derived from the `corporate` manifest) and a pack's check of its own deck, so each
// holds a contract to exactly the same expectations. It reads the fixtures through the kit's data
// (test-kit/data.mjs): tests/fixtures/presentations/ in a source checkout, the staged copy in the
// builder image, and an entry of the active pack's own deck from pack/<id>/checks/fixtures/presentations/.
// Order does not matter; each expected entry needs its own diagnostic with the same code and
// severity and, where the entry gives them, slide, region, element and stage; a diagnostic left
// over fails unless an entry of its code and severity exists (the README fails only "extra
// diagnostics of other codes"). valid-minimal and the pilot report nothing, warnings included.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { compilePresentation } from "../server/managed/story-compile.mjs";
import { dataRoot } from "./data.mjs";
import { hasTestFixture, readTestFixture } from "./fixtures/layers.mjs";

/** The base fixtures folder (with a trailing separator). */
export const fixtures = join(dataRoot("presentations"), "/");
export const expected = JSON.parse(
  await readFile(`${fixtures}expected.json`, "utf8"),
);

// A fixture is read through the kit's fixture layers (test-kit/fixtures/layers.mjs, as
// `fixturePath` reads one): the base file, else the active pack's; a name in both is refused.
const repositoryPath = (file) => `tests/fixtures/presentations/${file}`;

// The measured rules (L-2xx) need the rendered DOM; DG-223 owns them. Until then their fixtures
// are checked for the static and references stages only, which must report nothing.
export const MEASURED_STAGE = "measured";
const MATCHED_KEYS = ["slide", "region", "element", "stage"];

/** The README's seeded assets; `self` is the fixture under test, `s-a` its embedded slide. */
export function resolverFor(file) {
  const self = `ws/fixture-under-test/${file}`;
  const seeded = {
    "ws/fixture-til-layers": {
      kind: "diagram",
      status: "published",
      stories: [{ name: "How it works", steps: 3 }],
    },
    "ws/fixture-two-paths": { kind: "diagram", status: "published" },
    "ws/fixture-draft-only": { kind: "diagram", status: "draft" },
    "ws/fixture-withdrawn": { kind: "diagram", status: "withdrawn" },
    "ws/fixture-presentation-that-embeds-this": {
      kind: "story",
      status: "published",
      slides: [{ id: "s-embeds", embeds: [{ ref: self, slide: "s-a" }] }],
    },
  };
  return { self, resolve: (ref) => seeded[ref] ?? null };
}

const matches = (entry, diagnostic) =>
  entry.code === diagnostic.code &&
  entry.severity === diagnostic.severity &&
  MATCHED_KEYS.every(
    (key) => entry[key] === undefined || entry[key] === diagnostic[key],
  );

/** Expected entries without a diagnostic and diagnostics the expectations do not allow. */
export function compare(entries, diagnostics) {
  const left = [...diagnostics];
  const missing = [];
  for (const entry of entries) {
    const index = left.findIndex((diagnostic) => matches(entry, diagnostic));
    if (index === -1) missing.push(entry);
    else left.splice(index, 1);
  }
  const extra = left.filter(
    (diagnostic) =>
      !entries.some(
        (entry) =>
          entry.code === diagnostic.code &&
          entry.severity === diagnostic.severity,
      ),
  );
  return { missing, extra };
}

export const describe = (diagnostics) =>
  diagnostics
    .map(
      (d) =>
        `${d.code} ${d.severity} slide=${d.slide} region=${d.region} element=${d.element}: ${d.message}`,
    )
    .join("\n");

/**
 * Whether fixture `file` of expected.json is in the base fixtures folder itself. An entry of
 * the organization's own deck (the pilot) names a file of the active pack's checks
 * (pack/<id>/checks/fixtures/presentations/), and that pack's check runs it.
 */
export const isBaseFixture = (file) => existsSync(`${fixtures}${file}`);

/** Whether fixture `file` is in the base or in the active pack's checks. */
export const hasFixture = (file, options) =>
  hasTestFixture(repositoryPath(file), options);

/** The text of fixture `file`: the base file, else the active pack's; an error naming both when neither exists. */
export const readFixture = (file, options) =>
  readTestFixture(repositoryPath(file), options);

export const lintFiles = (await readdir(`${fixtures}lint`))
  .filter((name) => name.endsWith(".md"))
  .map((name) => `lint/${name}`);

/** Compiles fixture `file` under `contract` and asserts exactly its expected.json `entries`. */
export async function checkFixture(file, entries, contract) {
  const measured = entries.filter((entry) => entry.stage === MEASURED_STAGE);
  const text = await readFixture(file);
  const { diagnostics } = compilePresentation(
    text,
    contract,
    resolverFor(file),
  );
  if (measured.length) {
    assert.equal(
      measured.length,
      entries.length,
      `${file} mixes measured and static expectations`,
    );
    assert.deepEqual(diagnostics, [], describe(diagnostics));
    return;
  }
  assert.ok(
    diagnostics.every((d) => d.stage !== MEASURED_STAGE),
    "the compiler reports no measured rule",
  );
  const { missing, extra } = compare(entries, diagnostics);
  assert.deepEqual(
    { missing, extra },
    { missing: [], extra: [] },
    `reported:\n${describe(diagnostics)}`,
  );
  if (!entries.length) assert.deepEqual(diagnostics, []);
}
