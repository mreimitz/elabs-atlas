/**
 * DG-331 (Index milestone): a Markdown document (stored kind `doc`) is searchable by its body,
 * its headings and its heading ids, each its own field, through the same code the hosted index
 * (`searchIndexText`) and the hosted matcher (`matchDocumentText`) share. Before DG-331 both read
 * the Markdown as YAML and found no field at all, so a Markdown document was found by its title
 * only.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const spec = await load("src/spec/search-fields.ts");
// Loaded tolerantly so the tests also run (and fail) on a tree without it.
let markdown;
try {
  markdown = await load("src/spec/markdown-search-fields.ts");
} catch {
  markdown = { markdownSearchFields: () => [] };
}

const RUNBOOK = [
  "---",
  "kind: whitepaper",
  "audience: secretaudience",
  "---",
  "",
  "# Night Operations {#s-night}",
  "",
  "The **warehouse** restarts at [midnight](https://example.com/clock).",
  "A second line of the same paragraph.",
  "",
  "## Recovery _steps_ ##",
  "",
  "- Drain the `queue`",
  "- Restart the gateway",
  "",
  "> Escalate to the on-call lead.",
  "",
  '::diagram{ref="ws/0b9c6a3e-0000-4000-8000-000000000001" caption="Failover topology"}',
  "",
  ':::callout{icon="acme-generic/bell" title="Pager rule"}',
  "Never page twice.",
  ":::",
  "",
  "```sql",
  "SELECT reconciliation FROM ledger;",
  "```",
  "",
  "![Rack diagram](ws/0b9c6a3e-0000-4000-8000-000000000002)",
  "",
].join("\n");

test("markdownSearchFields: headings with their ids, text blocks and directive text, in order", () => {
  assert.deepEqual(markdown.markdownSearchFields(RUNBOOK), [
    { title: "Night Operations", id: "s-night" },
    {
      description:
        "The warehouse restarts at midnight . A second line of the same paragraph.",
    },
    { title: "Recovery steps" },
    { description: "Drain the queue Restart the gateway" },
    { description: "Escalate to the on-call lead." },
    { description: "Failover topology" },
    { description: "Pager rule" },
    { description: "Never page twice." },
    { description: "SELECT reconciliation FROM ledger;" },
    { description: "Rack diagram" },
  ]);
});

test("markdownSearchFields never throws and leaves out front matter, addresses and machine attributes", () => {
  for (const text of ["", "---\n", "```\nunclosed", "#", "# {#only-id}", ":::"])
    assert.ok(Array.isArray(markdown.markdownSearchFields(text)), text);
  assert.deepEqual(markdown.markdownSearchFields("# {#only-id}"), [
    { id: "only-id" },
  ]);
  const all = JSON.stringify(markdown.markdownSearchFields(RUNBOOK));
  for (const absent of ["secretaudience", "example.com", "acme-generic", "ws/"])
    assert.equal(all.includes(absent), false, absent);
});

test("a Markdown document's index text holds its body, heading and heading id words, each its own line", () => {
  const text = spec.searchIndexText(RUNBOOK, "doc");
  const lines = text.split(spec.SEARCH_INDEX_SEPARATOR);
  assert.ok(lines.includes("night operations"), text);
  assert.ok(lines.includes("s-night"), text);
  assert.ok(lines.includes("recovery steps"), text);
  assert.ok(
    lines.some((line) => line.includes("warehouse restarts")),
    text,
  );
  assert.equal(text.includes("secretaudience"), false);
});

test("the matcher finds a Markdown document by a body word, a heading word and a heading id", () => {
  const match = (query) =>
    spec.matchDocumentText({
      title: "Runbook",
      text: RUNBOOK,
      query,
      kind: "doc",
    });
  const body = match("restarts");
  assert.ok(body, "body word");
  assert.deepEqual(
    body.reasons.map((r) => r.field),
    ["description"],
  );
  const heading = match("recovery");
  assert.ok(heading, "heading word");
  assert.deepEqual(
    heading.reasons.map((r) => r.field),
    ["boxTitle"],
  );
  const id = match("s-night");
  assert.ok(id, "heading id");
  assert.equal(id.reasons[0].field, "id");
  // Every word must match somewhere; one field may explain each.
  assert.ok(match("warehouse gateway"));
  assert.equal(match("warehouse absentword"), null);
  // The front matter is configuration, not text.
  assert.equal(match("secretaudience"), null);
});

test("for Markdown the index text matches a query exactly when the matcher does", () => {
  const index = spec.searchIndexText(RUNBOOK, "doc");
  const title = "Runbook";
  const stored = `${spec.normalizeText(title)}${spec.SEARCH_INDEX_SEPARATOR}${index}`;
  for (const query of [
    "runbook",
    "restarts",
    "WAREHOUSE",
    "night operations",
    "s-night",
    "recovery steps",
    "queue gateway",
    "topology",
    "pager",
    "reconciliation",
    "rack",
    "midnight",
    "example",
    "secretaudience",
    "absent",
  ]) {
    const matcher =
      spec.matchDocumentText({ title, text: RUNBOOK, query, kind: "doc" }) !==
      null;
    const indexed = spec
      .queryWords(query)
      .every((word) => stored.includes(word));
    assert.equal(indexed, matcher, query);
  }
});

test("a YAML document's fields do not change: Markdown is read as Markdown only for kind doc", () => {
  const yaml =
    'diagram: "1"\ntitle: Shop\nnodes:\n  - id: wh\n    title: Warehouse\n';
  assert.equal(
    spec.searchIndexText(yaml),
    spec.searchIndexText(yaml, "diagram"),
  );
  assert.equal(spec.searchIndexText(yaml), "wh\nwarehouse");
  // Without the kind a Markdown text is read as YAML, as before (no fields).
  assert.equal(spec.searchIndexText("# Runbook\n\nThe warehouse.\n"), "");
});
