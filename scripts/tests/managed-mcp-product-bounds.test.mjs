/**
 * DG-445 (DG-443 follow-up): a product edit through MCP on a stored product text past a YAML
 * write bound (safe-yaml.mjs `yamlWriteProblem`, `YAML_WRITE_LIMITS`) answers what the product
 * route answers (routes/products.mjs `productEditError`): `validation-failed` (HTTP 422) naming
 * the bound in the server's sentence, and nothing is written. Every product editing tool is
 * driven through the MCP protocol (`tools/call`) over the real product services
 * (project-services.mjs), whose content writes are recorded. A text in bounds is edited as
 * before. A text past a bound is one the parser on that path reads without complaint (a
 * `%YAML 1.1` directive, flow collections nested one past the bound, a `!!binary` tag).
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  YAML_WRITE_LIMITS,
  yamlWriteProblem,
} from "../../server/managed/safe-yaml.mjs";
import { createProjectServices } from "../../server/managed/project-services.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { NOW, fixture } from "./managed-policy-fixtures.mjs";

// Bound to a catalog entry, so product_catalog_set with null changes it without a catalog lookup.
const PRODUCT =
  "# The product\nname: Alpha\nslug: alpha\nsummary: First\ncatalog: catalog/quark/automate\n";
const nested = (n) => `pad: ${"[".repeat(n)}${"]".repeat(n)}\n`;

/** `PRODUCT` past a YAML write bound in each shape the parser reads silently, by the bound. */
const OVER_BOUND = {
  schema: `%YAML 1.1\n---\n${PRODUCT}`,
  flowDepth: PRODUCT + nested(YAML_WRITE_LIMITS.flowDepth + 1),
  tags: `${PRODUCT}blob: !!binary aGVsbG8=\n`,
};

/** Each product editing tool with arguments its service takes (besides documentId and etag). */
const EDITS = [
  ["product_set_default", { kind: "icon", targetDocumentId: null }],
  ["product_people_set", { category: "specialist", subjects: [] }],
  ["product_children_set", { documentIds: [] }],
  ["product_gallery_set", { documentIds: [] }],
  ["product_attributes_set", { attributes: { tier: "gold" }, merge: true }],
  ["product_catalog_set", { catalog: null }],
];

/** Stops a save the test only records. */
class Stop extends Error {}

/**
 * The MCP protocol over the product tools, over project services on the policy fixture with one
 * product whose head is `yaml`, authored by Bob (a contributor of its folder). Content writes
 * (`create`, `save`) and every SQL statement are recorded; a save stops the call.
 */
function harness(yaml) {
  const f = fixture();
  const documentId = randomUUID();
  const revisionId = randomUUID();
  const bob = f.actors.bob;
  f.facts.documents[documentId] = {
    ...f.facts.documents.shared,
    id: documentId,
    kind: "product",
    authorId: bob.id,
    ownerId: bob.id,
    headRevisionId: revisionId,
    publicationId: null,
    lineage: null,
    version: "1",
    title: "Alpha",
  };
  f.facts.revisions[revisionId] = {
    ...f.facts.revisions.draft,
    id: revisionId,
    documentId,
    actorId: bob.id,
    reviewBasePublicationId: null,
    dependencies: [],
    assetIds: [],
    yaml,
    schemaVersion: "1",
  };
  const writes = [];
  const queries = [];
  const tx = {
    query: async (sql) => {
      queries.push(String(sql?.text ?? sql));
      return { rows: [] };
    },
  };
  const context = {
    settings: { tenantId: "00000000-0000-4000-8000-000000000001" },
    store: { read: (step) => step(tx), transaction: (step) => step(tx) },
    authenticate: async () => ({ now: NOW }),
    load: async () => f.facts,
  };
  const noop = async () => {};
  const services = createProjectServices({
    context,
    content: {
      prepareProjectFile: noop,
      placeProjectFile: noop,
      preparedCommands: { prepareSave: noop },
      create: async (args) => {
        writes.push(["create", args]);
        return { value: { id: randomUUID() } };
      },
      save: async (args) => {
        writes.push(["save", args]);
        throw new Stop();
      },
    },
    folders: { createProjectFolder: noop },
  });
  const protocol = createMcpProtocol({
    tools: createManagedTools({ products: services }),
  });
  const call = async (name, args) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name,
          arguments: {
            documentId,
            etag: `"${"a".repeat(43)}"`,
            ...args,
          },
        },
      },
      { actor: bob, bodyBytes: 200, requestId: "test-request" },
    );
    return {
      isError: response.result.isError === true,
      body: JSON.parse(response.result.content[0].text),
    };
  };
  return { call, writes, queries, revision: f.facts.revisions[revisionId] };
}

const MUTATING = /^\s*(insert|update|delete|merge|upsert)\b/i;

test("DG-445: each product editing tool answers a product past a YAML bound with the route's 422 naming the bound, writing nothing", async () => {
  for (const [bound, text] of Object.entries(OVER_BOUND)) {
    const problem = yamlWriteProblem(text);
    assert.equal(problem?.bound, bound, `${bound}: the fixture is past it`);
    for (const [name, args] of EDITS) {
      const label = `${name} ${bound}`;
      const h = harness(text);
      const answer = await h.call(name, args);
      assert.equal(answer.isError, true, label);
      assert.equal(answer.body.code, "validation-failed", label);
      assert.equal(
        answer.body.error,
        `Content failed validation: ${problem.message}`,
        label,
      );
      assert.equal(answer.body.requestId, "test-request", label);
      assert.deepEqual(h.writes, [], `${label}: nothing created or saved`);
      assert.deepEqual(
        h.queries.filter((sql) => MUTATING.test(sql)),
        [],
        `${label}: no write statement`,
      );
      assert.equal(h.revision.yaml, text, `${label}: the head is unchanged`);
    }
  }

  // Control: a product in bounds, and one up to the bound, is edited as before.
  const atBound = PRODUCT + nested(YAML_WRITE_LIMITS.flowDepth);
  assert.equal(yamlWriteProblem(PRODUCT), null, "the control is in bounds");
  assert.equal(yamlWriteProblem(atBound), null, "at the bound reads");
  for (const text of [PRODUCT, atBound])
    for (const [name, args] of EDITS) {
      const h = harness(text);
      const answer = await h.call(name, args);
      // The save was reached (the harness stops it, a 5xx): the edit read and changed the text.
      assert.equal(answer.isError, true, name);
      assert.notEqual(answer.body.code, "validation-failed", name);
      assert.equal(h.writes.length, 1, name);
      assert.equal(h.writes[0][0], "save", name);
      assert.equal(h.writes[0][1].revisionKind, "mcp", name);
      assert.match(h.writes[0][1].input.yaml, /^# The product\nname: Alpha\n/);
    }
});
