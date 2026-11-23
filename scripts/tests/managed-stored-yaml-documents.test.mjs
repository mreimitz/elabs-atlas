/**
 * DG-443 (deliverable C): the document and image readers hold a stored text's YAML to the YAML
 * write bounds (server/managed/safe-yaml.mjs `yamlWriteProblem`, `YAML_WRITE_LIMITS`) before any
 * parser runs on it, so a revision stored before DG-64 (or a Markdown document, whose save never
 * held its YAML to them) that is past a bound is never parsed:
 *
 * - document-inspection.mjs `inspectDocument`: a front matter, a chart's design head or a
 *   research part's front matter past a bound is unreadable YAML (`boundedYaml`), the
 *   front matter's one `yaml-syntax` error also naming the bound;
 * - export-records.mjs `exportFrontMatter`: such a front matter is unreadable (`internal`, no
 *   customer);
 * - markdown-import-plan.mjs `markdownTitle`: such a front matter names no title; `needsFixing`
 *   is true;
 * - image-descriptor.mjs `inspectImageDescriptor`: such a descriptor is invalid, its one
 *   `yaml-syntax` diagnostic also naming the bound;
 * - MCP `template_fields` (document-write-tools.mjs): such a front matter names no field;
 * - MCP `find` parts (document-tools.mjs): such a diagram lists no steps or elements, its note
 *   naming the bound; the tool still answers (no error, no 500).
 *
 * Each over-bound shape here is one the server's bounded read (`safeYaml`) reads without
 * complaint: a `!!pairs` or `!!set` tag, a mapping of 5,100 keys (past the duplicate-key
 * comparison bound) or a `%YAML 1.1` directive. So without the check every reader would read it.
 * Each case has an in-bound control that reads exactly as before.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { safeYaml, yamlWriteProblem } from "../../server/managed/safe-yaml.mjs";
import {
  boundedYaml,
  inspectDocument,
} from "../../server/managed/document-inspection.mjs";
import { exportFrontMatter } from "../../server/managed/export-records.mjs";
import {
  markdownTitle,
  needsFixing,
} from "../../server/managed/markdown-import-plan.mjs";
import { inspectImageDescriptor } from "../../server/managed/image-descriptor.mjs";
import { RESEARCH_BUNDLE_RULES } from "../../server/managed/research-bundle.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { flowAdapter } from "../../server/managed/routes/mcp.mjs";
import {
  classifyMessage,
  createMcpProtocol,
} from "../../server/managed/mcp/protocol.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";

/** A tag the bounds refuse (`tags`) that safeYaml reads as a list of mappings. */
const TAGGED = "extra: !!pairs [ { a: 1 } ]\n";
/** 5,100 keys in one mapping: past the duplicate-key comparison bound, within safeYaml's. */
const MANY_KEYS = Array.from({ length: 5100 }, (_, i) => `k${i}: 1\n`).join("");

test("the over-bound shapes are past a bound, and safeYaml alone reads them", () => {
  assert.equal(yamlWriteProblem(TAGGED)?.bound, "tags");
  assert.equal(safeYaml(TAGGED).ok, true);
  assert.equal(yamlWriteProblem(MANY_KEYS)?.bound, "keyComparisons");
  assert.equal(safeYaml(MANY_KEYS).ok, true);
  assert.equal(boundedYaml(TAGGED).ok, false);
  assert.equal(boundedYaml(TAGGED).bound.bound, "tags");
  assert.deepEqual(boundedYaml("a: 1\n"), { ok: true, value: { a: 1 } });
});

test("inspectDocument: a front matter past a bound is one yaml-syntax error naming it", () => {
  const control = "---\ntitle: Note\n---\n# Body\n";
  assert.deepEqual(inspectDocument(control), { valid: true, diagnostics: [] });
  for (const [yaml, bound] of [
    [`title: Note\n${TAGGED}`, "tags"],
    [MANY_KEYS, "keyComparisons"],
  ]) {
    const text = `---\n${yaml}---\n# Body\n`;
    const { valid, diagnostics } = inspectDocument(text);
    assert.equal(valid, false, bound);
    assert.equal(diagnostics.length, 1, bound);
    const [only] = diagnostics;
    assert.equal(only.code, "yaml-syntax");
    assert.equal(only.severity, "error");
    assert.equal(
      only.message,
      `The front matter is not readable YAML. ${yamlWriteProblem(yaml).message}`,
    );
    assert.match(only.message, /past a server limit/);
    assert.deepEqual(only.range, [0, text.indexOf("# Body")]);
  }
});

test("inspectDocument: a chart's design head past a bound is unreadable YAML", () => {
  const chart = (head) =>
    [
      "# Doc",
      "",
      ':::chart{type="bar" title="T"}',
      head,
      "---",
      "Q,V",
      "Q1,1",
      ":::",
      "",
    ].join("\n");
  const control = inspectDocument(chart("extra: [ { a: 1 } ]"));
  assert.equal(control.valid, true, JSON.stringify(control.diagnostics));
  const over = inspectDocument(chart(TAGGED.trimEnd()));
  assert.equal(over.valid, false);
  assert.ok(
    over.diagnostics.some(
      (d) =>
        d.code === "yaml-syntax" &&
        d.message === "The chart's design is not readable YAML.",
    ),
    JSON.stringify(over.diagnostics),
  );
});

test("inspectDocument: a research part's front matter past a bound is unreadable", () => {
  const topic =
    "---\nkind: research\ntype: Research Topic\ntitle: Bundle\ndescription: One line\ntags: [okf]\nstatus: active\n---\n# Topic\n\nText.\n";
  const rules = RESEARCH_BUNDLE_RULES.notes;
  const part = (extra) =>
    `::part{path="notes/finding"}\n---\ntype: ${rules.type}\ntitle: A title\ndescription: One line.\ntags: [a, b]\nstatus: ${rules.statuses[0]}\ntimestamp: "2026-10-16T09:30:00Z"\n${extra}---\n# Body\n\nText.\n\n# Citations\n\n- A source.\n`;
  const errors = (text) =>
    inspectDocument(text).diagnostics.filter((d) => d.severity === "error");
  assert.deepEqual(errors(topic + part("")), []);
  const over = errors(topic + part(TAGGED));
  assert.equal(over.length, 1, JSON.stringify(over));
  assert.match(over[0].message, /front matter/i);
});

test("exportFrontMatter: a front matter past a bound is unreadable (internal, no customer)", () => {
  const front = (extra) =>
    `---\naudience: customer\ncustomer: ACME\n${extra}---\n# Body\n`;
  assert.deepEqual(exportFrontMatter(front("")), {
    audience: "customer",
    customer: "ACME",
  });
  for (const extra of [TAGGED, MANY_KEYS])
    assert.deepEqual(exportFrontMatter(front(extra)), {
      audience: "internal",
      customer: null,
    });
});

test("markdownTitle and needsFixing: a front matter past a bound names no title and needs fixing", () => {
  const text = (extra) => `---\ntitle: Front\n${extra}---\n# Heading\n`;
  assert.equal(markdownTitle(text(""), "a/b.md"), "Front");
  assert.equal(needsFixing(text("")), false);
  for (const extra of [TAGGED, MANY_KEYS]) {
    assert.equal(markdownTitle(text(extra), "a/b.md"), "Heading");
    assert.equal(needsFixing(text(extra)), true);
  }
});

test("inspectImageDescriptor: a descriptor past a bound is invalid, its one diagnostic naming the bound", () => {
  const body = `asset: "sha256:${"a".repeat(64)}"\ntitle: Logo\n`;
  assert.equal(inspectImageDescriptor(body).valid, true);
  const over = `%YAML 1.1\n---\n${body}`;
  assert.equal(yamlWriteProblem(over)?.bound, "schema");
  assert.equal(safeYaml(over).ok, true);
  const result = inspectImageDescriptor(over);
  assert.equal(result.valid, false);
  assert.equal(result.asset, null);
  assert.deepEqual(result.fields, {});
  assert.equal(result.diagnostics.length, 1);
  assert.equal(result.diagnostics[0].code, "yaml-syntax");
  assert.ok(
    result.diagnostics[0].message.endsWith(
      ` ${yamlWriteProblem(over).message}`,
    ),
    result.diagnostics[0].message,
  );
});

// --- MCP tools over fake route adapters ---------------------------------------------------

const root = fileURLToPath(new URL("../../", import.meta.url));
const placeholders = (
  await runnerImport(`${root}/src/managed/document-placeholders.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const FOLDER = ID(1);
const HEAD = ID(20);
const ACTOR = {
  id: ID(100),
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: Date.now() - 1,
  expiresAt: Date.now() + 3600000,
  writableUntil: Date.now() + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
};

/** One document of `kind` whose head revision holds `yaml`, read through the MCP protocol. */
function callerFor(kind, yaml) {
  const documentId = ID(10);
  const document = {
    id: documentId,
    tenantId: TENANT,
    folderId: FOLDER,
    title: "Stored",
    kind,
    visibility: "shared",
    ownerId: ACTOR.id,
    headRevisionId: HEAD,
    publicationId: null,
    lineage: null,
    deletedAt: null,
    version: "1",
  };
  const notFound = () => new StoreError("not-found");
  const reads = {
    getDocument: async ({ documentId: id }) => {
      if (id !== documentId) throw notFound();
      return { value: document, etag: ETAG };
    },
    getRevision: async ({ documentId: id, revisionId }) => {
      if (id !== documentId || revisionId !== HEAD) throw notFound();
      return { id: HEAD, documentId, yaml };
    },
  };
  const proposals = {
    getPublishedDocument: async () => {
      throw notFound();
    },
  };
  const references = {
    revisionReferences: async () => ({ references: [] }),
    publicationReferences: async () => ({ references: [] }),
  };
  const stub = {};
  const protocol = createMcpProtocol({
    tools: createManagedTools({
      reads,
      writes: stub,
      history: stub,
      deletions: stub,
      personal: stub,
      proposals,
      moves: stub,
      references,
      flow: flowAdapter({
        loadEngine: async () => ({
          flowFromDirectionText: (direction) => ({ yaml: direction }),
          findPlaceholders: placeholders.findPlaceholders,
          fillPlaceholder: placeholders.fillPlaceholder,
        }),
      }),
    }),
  });
  return async (name, args) => {
    const body = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: { documentId, ...args } },
    };
    const response = await protocol.request(classifyMessage(body), {
      actor: ACTOR,
      requestId: "req-1",
      logger: () => {},
      bodyBytes: Buffer.byteLength(JSON.stringify(body)),
      era: "legacy",
    });
    assert.ok(response.result, JSON.stringify(response).slice(0, 2000));
    return {
      ok: response.result.isError !== true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
}

test("MCP template_fields: a front matter past a bound names no field; the tool still answers", async () => {
  const text = (extra) =>
    `---\ntitle: "{{title}}"\n${extra}---\n# Body {#s-b}\n\nFor {{title}}.\n`;
  const control = await callerFor("doc", text(""))("template_fields", {});
  assert.equal(control.ok, true, JSON.stringify(control.value));
  assert.deepEqual(control.value.placeholders[0].fields, ["title"]);
  for (const extra of [TAGGED, MANY_KEYS]) {
    const over = await callerFor("doc", text(extra))("template_fields", {});
    assert.equal(over.ok, true, JSON.stringify(over.value).slice(0, 500));
    assert.equal(over.value.placeholderCount, 1);
    assert.equal(over.value.placeholders[0].name, "title");
    assert.deepEqual(over.value.placeholders[0].fields, []);
  }
});

test("MCP find parts: a diagram past a bound lists no steps or elements, its note naming the bound", async () => {
  const diagram = (extra) =>
    `diagram: "1"\ntitle: Shop\n${extra}nodes:\n  - { id: web, title: Web }\nstory:\n  steps:\n    - { id: st-abc, title: First }\n`;
  const control = await callerFor("diagram", diagram(""))("find", {
    verb: "parts",
  });
  assert.equal(control.ok, true, JSON.stringify(control.value));
  assert.deepEqual(
    control.value.parts.map((p) => `${p.type}:${p.id ?? ""}`),
    ["diagram:", "story:", "step:st-abc", "element:web"],
  );
  const over = await callerFor("diagram", diagram(TAGGED))("find", {
    verb: "parts",
  });
  assert.equal(over.ok, true, JSON.stringify(over.value));
  assert.deepEqual(
    over.value.parts.map((p) => `${p.type}:${p.id ?? ""}`),
    ["diagram:"],
  );
  const note = over.value.notes.find((n) => n.includes("could not be listed"));
  assert.ok(note, JSON.stringify(over.value.notes));
  assert.ok(note.endsWith(yamlWriteProblem(diagram(TAGGED)).message), note);
});
