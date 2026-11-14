/**
 * DG-146 step 3: one set of research bundle rules. The rules table is the OKF profile's; the
 * server's save-time inspection and the browser's live diagnostics give the same bundle and topic
 * diagnostics for one shared set of fixtures; the problem list shows each of them once and keeps
 * every server diagnostic the browser does not compute (the parser's part diagnostics among them).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (path) =>
  (
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const client = await load("src/managed/document-front-matter.ts");
const clientKinds = await load("src/managed/document-kinds.ts");
const { inspectDocument } = await import(
  `${root}server/managed/document-inspection.mjs`
);
const { RESEARCH_BUNDLE_RULES } = await import(
  `${root}server/managed/research-bundle.mjs`
);
const { documentKind } = await import(
  `${root}server/managed/document-kinds.mjs`
);

test("the rules table is the OKF profile's types, statuses and citation rule", () => {
  // Read by this test only, from the repository root; the runtime never reads it.
  const profile = JSON.parse(
    readFileSync(`${root}.claude/okf/okf-profile.json`, "utf8"),
  );
  assert.deepEqual(Object.keys(RESEARCH_BUNDLE_RULES).sort(), [
    "notes",
    "outputs",
    "sources",
    "topic",
  ]);
  for (const [folder, rule] of Object.entries(RESEARCH_BUNDLE_RULES)) {
    assert.ok(Object.hasOwn(profile.types, rule.type), folder);
    assert.deepEqual([...rule.statuses], profile.types[rule.type], folder);
    assert.equal(
      rule.citations,
      profile.citation_required_types.includes(rule.type),
      folder,
    );
  }
  assert.equal(RESEARCH_BUNDLE_RULES.topic.type, "Research Topic");
  // The fields a part is checked for are the profile's required fields.
  assert.deepEqual([...profile.required_fields].sort(), [
    "description",
    "status",
    "tags",
    "timestamp",
    "title",
    "type",
  ]);
  // The research kind's topic choices are the profile's topic type and statuses.
  const field = (name) =>
    documentKind("research").fields.find((f) => f.name === name);
  assert.deepEqual([...field("type").values], ["Research Topic"]);
  assert.deepEqual(
    [...field("status").values],
    profile.types["Research Topic"],
  );
});

// ── shared fixtures ─────────────────────────────────────────────────────────────────────

const TOPIC = [
  "---",
  "kind: research",
  "type: Research Topic",
  "title: Topic",
  "description: One line",
  "tags: [okf]",
  "status: active",
  "---",
  "# Topic",
  "",
  "Text.",
  "",
].join("\n");
const FRONT = {
  notes: "type: Research Note\nstatus: draft\n",
  outputs: "type: Research Output\nstatus: review\n",
  sources: "type: Source Reference\nstatus: captured\n",
};
const part = (path, edit = (f) => f, body = "Text.\n\n# Citations\n\n- x\n") =>
  `::part{path="${path}"}\n---\n${edit(`${FRONT[path.split("/")[0]]}title: T\ndescription: D\ntags: [a]\n`)}---\n${body}`;
const VALID =
  TOPIC +
  part("notes/a") +
  part("outputs/b", (f) => `${f}timestamp: 2026-10-16T10:00:00Z\n`) +
  part("sources/c", (f) => f, "Captured.\n");

const FIXTURES = {
  valid: VALID,
  validCrlf: VALID.replaceAll("\n", "\r\n"),
  wrongTypeForFolder:
    TOPIC +
    part("notes/a", (f) => f.replace("Research Note", "Source Reference")),
  partTypedTopic:
    TOPIC +
    part("outputs/a", (f) => f.replace("Research Output", "Research Topic")),
  missingType:
    TOPIC + part("notes/a", (f) => f.replace("type: Research Note\n", "")),
  wrongStatus: TOPIC + part("sources/a", (f) => f.replace("captured", "final")),
  missingStatus:
    TOPIC + part("notes/a", (f) => f.replace("status: draft\n", "")),
  blankTitle:
    TOPIC + part("notes/a", (f) => f.replace("title: T", 'title: "  "')),
  missingTitle: TOPIC + part("notes/a", (f) => f.replace("title: T\n", "")),
  numberTitle:
    TOPIC + part("notes/a", (f) => f.replace("title: T", "title: 3")),
  twoLineDescription:
    TOPIC +
    part("notes/a", (f) =>
      f.replace("description: D", "description: |\n  one\n  two"),
    ),
  emptyTags: TOPIC + part("notes/a", (f) => f.replace("tags: [a]", "tags: []")),
  blankTag:
    TOPIC + part("notes/a", (f) => f.replace("tags: [a]", "tags: [a, ' ']")),
  textTags: TOPIC + part("notes/a", (f) => f.replace("tags: [a]", "tags: a")),
  badTimestamp: TOPIC + part("notes/a", (f) => `${f}timestamp: 2026-10-16\n`),
  impossibleTimestamp:
    TOPIC + part("notes/a", (f) => `${f}timestamp: 2026-02-30T10:00:00Z\n`),
  numberTimestamp: TOPIC + part("notes/a", (f) => `${f}timestamp: 20261016\n`),
  unreadablePart: TOPIC + part("notes/a", () => "type: [\n"),
  aliasPart: TOPIC + part("notes/a", (f) => `${f}x: &y 1\nz: *y\n`),
  listPart: TOPIC + part("notes/a", () => "- a\n- b\n"),
  emptyPartFront: TOPIC + part("notes/a", () => ""),
  overBudgetPart:
    TOPIC + part("notes/a", (f) => `${f}x: [${"1,".repeat(30000)}1]\n`),
  noCitations:
    TOPIC +
    part("notes/a", (f) => f, "Text.\n") +
    part("outputs/b", (f) => f, "Text.\n## Citations\n"),
  citationsInFence:
    TOPIC + part("notes/a", (f) => f, "Text.\n\n```\n# Citations\n```\n"),
  emptyBody: TOPIC + part("sources/a", (f) => f, "\n  \n"),
  nonAscii:
    TOPIC.replace("Text.", "Café ünïcode 😀 text.") +
    part("notes/ä-x") +
    part("notes/b", (f) => f.replace("tags: [a]", "tags: []")),
  topicStatusOutside: VALID.replace("status: active", "status: draft"),
  topicTypeOutside: VALID.replace(
    "type: Research Topic",
    "type: Research Note",
  ),
  topicStatusMissing: VALID.replace("status: active\n", ""),
  topicStatusNumber: VALID.replace("status: active", "status: 3"),
  parserReported:
    TOPIC +
    '::part{path="notes/a"}\nno front matter\n' +
    '::part{path="notes/b"}\n---\ntype: x\n',
  duplicatePath:
    TOPIC +
    part("notes/a") +
    part("notes/a", (f) => f.replace("tags: [a]", "tags: []")),
  manyParts:
    TOPIC +
    Array.from({ length: 120 }, (_, i) =>
      part(`notes/n${i}`, (f) => f.replace("tags: [a]", "tags: []"), "Text.\n"),
    ).join(""),
};

const server = (text) =>
  inspectDocument(text)
    .diagnostics.filter((d) => d.path !== "")
    .map((d) => ({
      code: d.code,
      severity: d.severity,
      path: d.path,
      message: d.message,
      ...(d.path.startsWith("parts/") ? { range: d.range } : {}),
    }));
const browser = (text) =>
  client.frontMatterIssues(text).map((d) => ({
    code: d.code,
    severity: d.severity,
    path: d.path,
    message: d.message,
    ...(d.path.startsWith("parts/") ? { range: d.range } : {}),
  }));

for (const [name, text] of Object.entries(FIXTURES))
  test(`the server and the browser give the same bundle diagnostics: ${name}`, () => {
    assert.deepEqual(browser(text), server(text));
  });

test("the fixtures cover every bundle code, both severities and the topic choices", () => {
  const all = Object.values(FIXTURES).flatMap(server);
  const seen = new Set(all.map((d) => `${d.code}:${d.severity}`));
  for (const expected of [
    "yaml-syntax:error",
    "wrong-type:error",
    "missing-field:error",
    "wrong-field-type:error",
    "not-in-enum:error",
    "missing-field:warning",
    "not-in-enum:warning",
  ])
    assert.ok(seen.has(expected), expected);
  assert.deepEqual(server(FIXTURES.valid), []);
  assert.ok(server(FIXTURES.manyParts).length >= 120);
});

test("the outline of a new research document has no diagnostics on either side", () => {
  const text = clientKinds.outlineFor("research", 'A topic: with "quotes"');
  assert.match(text, /^---\nkind: research\ntype: Research Topic\n/);
  assert.match(text, /\nstatus: planned\n---\n/);
  assert.deepEqual(inspectDocument(text), { valid: true, diagnostics: [] });
  assert.deepEqual(client.frontMatterIssues(text), []);
});

// ── the problem list: each message once, the parser's diagnostics kept ──────────────────────

const { mapScopedDiagnostic } = await import(
  `${root}server/managed/projections.mjs`
);
/**
 * A diagnostic as the server stores and returns it (source-selection.mjs maps an inspection's
 * diagnostics with mapScopedDiagnostic): no `path`, a generic scoped message, the same range.
 */
const asApi = (d) => {
  const api = mapScopedDiagnostic(d);
  assert.ok(!Object.hasOwn(api, "path"));
  assert.match(api.message, /^The selected content /);
  assert.deepEqual(api.range, d.range);
  return api;
};

test("computedByClient keeps the parser's part diagnostics and drops the server's copies of client messages", () => {
  const text =
    VALID.replace("status: active", "status: draft").replace(
      "title: Topic\n",
      "",
    ) +
    '::part{path="notes/x"}\nno front matter\n' +
    '::part{path="drafts/y"}\n---\n- a\n---\n' +
    part("outputs/z", (f) => f.replace("tags: [a]", "tags: []"), "Text.\n");
  const saved = inspectDocument(text).diagnostics;
  const computed = client.computedByClient(text);
  const kept = saved.filter((d) => !computed(asApi(d)));
  const dropped = saved.filter((d) => computed(asApi(d)));
  // Kept: exactly the diagnostics without a path (the parser's), none of the client's.
  assert.deepEqual(
    kept.map((d) => [d.code, d.severity]),
    [
      ["missing-field", "error"],
      ["not-in-enum", "error"],
    ],
  );
  assert.ok(kept.every((d) => d.path === ""));
  assert.match(text.slice(...kept[0].range), /^::part\{path="notes\/x"\}/);
  // Dropped: exactly the kind and bundle diagnostics, which the client shows itself.
  assert.deepEqual(
    dropped.map((d) => d.path),
    ["title", "status", "parts/outputs/z:tags", "parts/outputs/z"],
  );
  assert.deepEqual(
    client.frontMatterIssues(text).map((d) => d.path),
    dropped.map((d) => d.path),
  );
});

test("computedByClient keeps what the client does not compute", () => {
  const text =
    TOPIC + part("notes/a", (f) => f.replace("tags: [a]", "tags: []"));
  const [bundle] = inspectDocument(text).diagnostics;
  const computed = client.computedByClient(text);
  assert.equal(computed(asApi(bundle)), true);
  // The message is not compared (the saved one is generic); the bundle rule's own one matches too.
  assert.equal(computed({ ...asApi(bundle), message: bundle.message }), true);
  // Another stage, code, range or severity is not the client's.
  for (const changed of [
    { stage: "reference" },
    { code: "wrong-type" },
    { range: [bundle.range[0] + 1, bundle.range[1]] },
    { severity: "warning" },
  ])
    assert.equal(computed({ ...asApi(bundle), ...changed }), false);
  // A non-research saved text computes no bundle messages: none of them is dropped.
  assert.equal(
    client.computedByClient(text.replace("kind: research\n", ""))(
      asApi(bundle),
    ),
    false,
  );
  // A kind code starting after the front matter (the body parser's) is kept; one ranged over
  // the front matter (a document kind's copy, of either severity) is dropped.
  const front = { stage: "dialect", code: "not-in-enum", message: "m" };
  assert.equal(
    computed({ ...front, severity: "warning", range: [0, 10] }),
    true,
  );
  assert.equal(computed({ ...front, severity: "error", range: [0, 10] }), true);
  assert.equal(
    computed({
      ...front,
      severity: "error",
      range: [TOPIC.length, TOPIC.length + 5],
    }),
    false,
  );
  assert.equal(computed({ ...front, severity: "error" }), false);
});
