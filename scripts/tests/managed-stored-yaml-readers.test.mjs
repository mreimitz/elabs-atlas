// DG-441: the stored-text readers that parse YAML hold it to the YAML write bounds
// (safe-yaml.mjs `yamlWriteProblem`) before any parser runs: a revision, a catalog file or a
// block definition stored before DG-64 may be past one. Each guarded reader is driven through
// its exported function with a text past a bound the parser itself would read (a mapping of
// 5,001 keys, past the duplicate-key comparisons of one 5,000-key mapping; a `%YAML 1.1`
// directive; an alias in catalog text), asserting the reader's refusal, plus an in-bound
// control that reads as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  YAML_CATALOG_WRITE_LIMITS,
  yamlWriteProblem,
} from "../../server/managed/safe-yaml.mjs";
import {
  diagramChanges,
  revisionDigest,
  useDigestEngine,
  useDigestLogger,
} from "../../server/managed/revision-digest.mjs";
import {
  componentFields,
  linkedComponentYaml,
  storedOccurrences,
} from "../../server/managed/component-services.mjs";
import {
  catalogEntryText,
  hasCatalogEntry,
  withCatalogEntry,
} from "../../server/managed/catalog-entry-text.mjs";
import {
  blockViewTarget,
  validateBlockDefinition,
} from "../../server/managed/block-kinds.mjs";

/** `n` top-level `sK: K` lines: past `keyComparisons` from 5,001 keys on. */
const keys = (n, prefix = "s") =>
  Array.from({ length: n }, (_, i) => `${prefix}${i}: ${i}\n`).join("");

const DIAGRAM =
  'diagram: "1"\ntitle: Shop\nnodes:\n  - id: a\n    title: Alpha\n';
/** A diagram the parsers read (5,001 settings) but the write bounds refuse. */
const OVER = `${DIAGRAM}${keys(5001)}`;

test("the over-bound inputs are past exactly the bound named, the controls within every bound", () => {
  assert.equal(yamlWriteProblem(OVER)?.bound, "keyComparisons");
  assert.equal(yamlWriteProblem(DIAGRAM), null);
  assert.equal(
    yamlWriteProblem("a: &x 1\nb: *x\n", YAML_CATALOG_WRITE_LIMITS)?.bound,
    "aliases",
  );
});

/**
 * A content engine whose `checkText` records every text it is given and draws one node per
 * `nodes` entry it finds by line (no YAML parse of its own).
 */
function spyEngine() {
  const seen = [];
  return {
    seen,
    ICON_NAMES: [],
    checkText(text) {
      seen.push(text);
      const nodes = [...text.matchAll(/^ {2}- id: (\w+)$/gm)].map((m) => ({
        id: m[1],
        type: "arch/service",
        data: { title: m[1] },
      }));
      return { spec: { nodes, edges: [] } };
    },
  };
}

test("revision-digest: a stored source past a bound reaches neither the engine nor safeYaml; it compares as unreadable text", () => {
  const engine = spyEngine();
  const changes = diagramChanges(engine, OVER, DIAGRAM);
  assert.ok(
    !engine.seen.includes(OVER),
    "the engine never read the over-bound text",
  );
  // Unreadable text has no elements and no settings: the newer text's node and title
  // (`diagram` is no setting) are added, and none of the 5,001 settings of the over-bound text is reported removed.
  assert.deepEqual(
    changes.map((c) => [c.kind, c.id ?? c.name, c.change]),
    [
      ["node", "a", "added"],
      ["setting", "title", "added"],
    ],
  );
  // The same over-bound text on the newer side.
  const later = spyEngine();
  assert.ok(
    !diagramChanges(later, DIAGRAM, OVER).some((c) => c.change === "added"),
  );
  assert.ok(!later.seen.includes(OVER));
});

test("revision-digest: in-bound sources compare as before (control)", () => {
  const engine = spyEngine();
  const after = `${DIAGRAM}  - id: b\n    title: Beta\ndirection: LR\n`;
  const changes = diagramChanges(engine, DIAGRAM, after);
  assert.deepEqual(engine.seen, [DIAGRAM, after]);
  assert.deepEqual(
    changes.map((c) => [c.kind, c.id ?? c.name, c.change]),
    [
      ["node", "b", "added"],
      ["setting", "direction", "added"],
    ],
  );
});

test("revision-digest: the history.digest hook reads a parent past a bound as unreadable, never parsing it", async () => {
  const engine = spyEngine();
  useDigestEngine(async () => engine);
  const logged = [];
  useDigestLogger((entry) => logged.push(entry));
  const tx = (parent) => ({
    async query(sql) {
      if (sql.startsWith("SELECT source_bytes"))
        return { rows: [{ source_bytes: Buffer.from(parent) }] };
      return { rows: [] };
    },
  });
  const event = Object.freeze({
    documentId: "11111111-1111-4111-8111-111111111111",
    kind: "diagram",
    parentRevisionId: "33333333-3333-4333-8333-333333333333",
    sourceBytes: Buffer.from(DIAGRAM),
    revisionId: "44444444-4444-4444-8444-444444444444",
  });
  const over = await revisionDigest(tx(OVER), event);
  assert.ok(!engine.seen.includes(OVER));
  assert.equal(over.removed, 0, "no setting of the over-bound parent is read");
  assert.equal(over.added, 2);
  // Control: an in-bound parent equal to the revision digests no change.
  const same = await revisionDigest(tx(DIAGRAM), event);
  assert.equal(same.added + same.changed + same.removed, 0);
  assert.deepEqual(logged, []);
});

const COMPONENT =
  'diagram: "1"\ntitle: Queue\nkind: architecture\ncomponent:\n  catalog: catalog/aws/sqs\n  icon: aws-sqs\n';
const COMPONENT_OVER = `${COMPONENT}${keys(5001)}`;

test("component-services: componentFields reads a stored text past a bound as unreadable", () => {
  assert.deepEqual(componentFields(COMPONENT_OVER), { valid: false });
  // Control.
  assert.deepEqual(componentFields(COMPONENT), {
    valid: true,
    catalogRef: "catalog/aws/sqs",
    icon: "aws-sqs",
    title: "Queue",
    kind: "architecture",
    description: null,
  });
});

test("component-services: linking a component whose stored head is past a bound is the 422 the save would answer, nothing parsed", () => {
  const entry = { name: "aws/sns", icon: "aws-sns" };
  assert.throws(
    () => linkedComponentYaml(COMPONENT_OVER, entry),
    (error) =>
      error.name === "StoreError" &&
      error.code === "invalid-content" &&
      error.yamlLimit === true &&
      error.diagnostics.length === 1 &&
      error.diagnostics[0].code === "content-unreadable" &&
      /duplicate-key check/.test(error.diagnostics[0].message),
  );
  // Control: the catalog reference replaced, the icon kept.
  assert.equal(
    linkedComponentYaml(COMPONENT, entry),
    COMPONENT.replace("catalog/aws/sqs", "catalog/aws/sns"),
  );
  // Unreadable YAML stays invalid-input.
  assert.throws(
    () => linkedComponentYaml("a: [\n", entry),
    (error) => error.code === "invalid-input",
  );
});

test("component-services: a replacement candidate past a bound is not indexed; the review reports it as the document's problem", () => {
  const indexed = [];
  const index = (text) => {
    indexed.push(text);
    return [{ id: "a", start: 0, end: 1 }];
  };
  assert.throws(
    () => storedOccurrences(OVER, index),
    (error) =>
      error.name === "OccurrenceError" &&
      error.yamlLimit === true &&
      /past a server limit/.test(error.message),
  );
  assert.deepEqual(indexed, [], "the engine never indexed it");
  // Control.
  assert.deepEqual(storedOccurrences(DIAGRAM, index), [
    { id: "a", start: 0, end: 1 },
  ]);
  assert.deepEqual(indexed, [DIAGRAM]);
});

/** A tenant catalog file stored before DG-64 with an alias (a catalog source takes none). */
const CATALOG = "aws-s3:\n  label: S3\n  icon: aws-s3\n";
const CATALOG_ALIAS =
  "aws-s3:\n  label: &l S3\n  icon: aws-s3\naws-sqs:\n  label: *l\n";
const ENTRY = "aws-sns:\n  label: SNS\n  icon: aws-sns\n";

test("catalog-entry-text: a vendor entry past the catalog bounds is no entry", () => {
  const vendor = `${CATALOG}aws-sns:\n  label: &l SNS\n  title: *l\n`;
  assert.equal(catalogEntryText(vendor, "aws-sns"), null);
  // Control.
  assert.equal(catalogEntryText(`${CATALOG}${ENTRY}`, "aws-sns"), ENTRY);
});

test("catalog-entry-text: a stored catalog file past the catalog bounds is unreadable (null)", () => {
  assert.equal(hasCatalogEntry(CATALOG_ALIAS, "aws-s3"), null);
  assert.equal(hasCatalogEntry(CATALOG_ALIAS, "aws-sns"), null);
  assert.equal(withCatalogEntry(CATALOG_ALIAS, "aws-sns", ENTRY), null);
  // Control.
  assert.equal(hasCatalogEntry(CATALOG, "aws-s3"), true);
  assert.equal(hasCatalogEntry(CATALOG, "aws-sns"), false);
});

test("catalog-entry-text: an entry text, or the appended result, past the catalog bounds is never produced", () => {
  // The entry carries an alias.
  assert.equal(
    withCatalogEntry(
      CATALOG,
      "aws-sns",
      "aws-sns:\n  label: &l SNS\n  title: *l\n",
    ),
    null,
  );
  // A file of 5,000 entries holds the bounds; one more is past the duplicate-key comparisons.
  const full = keys(5000, "e");
  assert.equal(
    yamlWriteProblem(full, YAML_CATALOG_WRITE_LIMITS),
    null,
    "the file alone is within the bounds",
  );
  assert.equal(withCatalogEntry(full, "aws-sns", ENTRY), null);
  // Control.
  assert.equal(
    withCatalogEntry(CATALOG, "aws-sns", ENTRY),
    `${CATALOG}${ENTRY}`,
  );
});

const VIEW = "ref: ws/0b0e0c5e-1f6a-4c3b-9d2e-7a8b9c0d1e2f\nlens: technical\n";

test("block-kinds: a stored definition past a bound is the problem naming it, never parsed", () => {
  // A %YAML 1.1 directive (the YAML 1.1 schema): the parser reads this definition as valid.
  const v11 = `%YAML 1.1\n---\n${VIEW}`;
  const checked = validateBlockDefinition("diagram-view", v11);
  assert.equal(checked.ok, false);
  assert.deepEqual(
    checked.problems.map((p) => p.path),
    [""],
  );
  assert.match(checked.problems[0].message, /%YAML 1\.1 directive/);
  // The stored reader (a save's pins) draws no view of it.
  assert.equal(blockViewTarget("diagram-view", v11), null);
  // Past the key comparisons (a datatable takes up to 1 MiB): one problem naming that bound,
  // not the unknown-key problems of 5,001 keys.
  const TABLE = "data: |\n  a,b\n  1,2\n";
  const many = validateBlockDefinition("datatable", `${TABLE}${keys(5001)}`);
  assert.equal(many.ok, false);
  assert.equal(many.problems.length, 1);
  assert.match(many.problems[0].message, /duplicate-key check/);
  // Control.
  assert.equal(validateBlockDefinition("datatable", TABLE).ok, true);
  assert.equal(validateBlockDefinition("diagram-view", VIEW).ok, true);
  assert.equal(
    blockViewTarget("diagram-view", VIEW),
    "0b0e0c5e-1f6a-4c3b-9d2e-7a8b9c0d1e2f",
  );
});
