/**
 * DG-420 (owner decision 2026-11-22: read and write): the MCP design tools theme_read,
 * theme_write, story_template_read and story_template_write over fake route adapters, through
 * the real protocol (gate, argument validation, error mapping). Administrators only: anyone else
 * gets the refusal an unknown id gets, before any argument is examined. A write checks the text
 * first by a dry-run save, never saves over a published design (a design draft, then the
 * ordinary save into it), and a stale expectedRevision writes nothing. The real services
 * (policy, audit, the draft and the approval) run in the hosted-design-review DB suite.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { createMcpProtocol } from "../../server/managed/mcp/protocol.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { MCP_BODY_BYTES } from "../../server/managed/mcp/transport.mjs";
import {
  DESIGN_DIAGNOSTICS,
  DESIGN_TOOL_KINDS,
} from "../../server/managed/mcp/design-tools.mjs";
import { groupOf } from "../../server/managed/mcp/groups.mjs";
import { MCP_CONTRACT_VERSION } from "../../server/managed/mcp/authoring-capabilities.mjs";
import { MAX_THEME_LENGTH } from "../../server/managed/theme.mjs";
import { MAX_TEMPLATE_LENGTH } from "../../server/managed/story-template.mjs";

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const ADMIN = { id: ID(1), objectId: ID(101) };
const OWNER = { id: ID(2), objectId: ID(102) };
const THEME = ID(10),
  TEMPLATE = ID(11),
  DIAGRAM = ID(12),
  DRAFT = ID(13),
  NEW_DRAFT = ID(14),
  PUBLICATION = ID(20),
  TEMPLATE_PUBLICATION = ID(21),
  HEAD = ID(30),
  DRAFT_HEAD = ID(31),
  NEW_DRAFT_HEAD = ID(32),
  SAVED = ID(40);
const fixture = (name) =>
  readFileSync(
    new URL(`../../tests/fixtures/design/${name}`, import.meta.url),
    "utf8",
  );
/** Valid texts: the fixture theme (corporate 1.0.0) and story template (corporate 1.2.0). */
const THEME_TEXT = fixture("corporate.theme.yaml");
const TEMPLATE_TEXT = fixture("corporate.story-template.yaml");
const themeAt = (version) =>
  THEME_TEXT.replace(/^version: .*$/m, `version: ${version}`);
const templateAt = (version) =>
  TEMPLATE_TEXT.replace(/^version: .*$/m, `version: ${version}`);

/** The tools over fake adapters that record every call; ADMIN alone passes the gate. */
function world({ invalid = false, failSave = false } = {}) {
  const calls = [];
  const documents = new Map([
    [
      THEME,
      {
        id: THEME,
        kind: "theme",
        visibility: "shared",
        ownerId: OWNER.id,
        headRevisionId: HEAD,
        publicationId: PUBLICATION,
        text: THEME_TEXT,
      },
    ],
    [
      TEMPLATE,
      {
        id: TEMPLATE,
        kind: "story-template",
        visibility: "shared",
        ownerId: OWNER.id,
        headRevisionId: HEAD,
        publicationId: TEMPLATE_PUBLICATION,
        text: TEMPLATE_TEXT,
      },
    ],
    [
      DIAGRAM,
      {
        id: DIAGRAM,
        kind: "diagram",
        visibility: "shared",
        ownerId: OWNER.id,
        headRevisionId: HEAD,
        publicationId: PUBLICATION,
        text: 'diagram: "1"\n',
      },
    ],
    [
      DRAFT,
      {
        id: DRAFT,
        kind: "theme",
        visibility: "private",
        ownerId: ADMIN.id,
        headRevisionId: DRAFT_HEAD,
        publicationId: null,
        text: THEME_TEXT,
      },
    ],
  ]);
  const view = ({ text: _text, ...document }) => document;
  const adapters = {
    admin: {
      gate: async ({ actor }) => {
        calls.push(["gate", actor.id]);
        if (actor.id !== ADMIN.id) throw new StoreError("not-found");
      },
    },
    reads: {
      getDocument: async ({ documentId }) => {
        calls.push(["getDocument", documentId]);
        const found = documents.get(documentId);
        if (!found) throw new StoreError("not-found");
        return { value: view(found), etag: ETAG };
      },
      getRevision: async ({ documentId, revisionId }) => {
        calls.push(["getRevision", documentId, revisionId]);
        const found = documents.get(documentId);
        if (!found || found.headRevisionId !== revisionId)
          throw new StoreError("not-found");
        return { id: revisionId, yaml: found.text };
      },
    },
    writes: {
      saveRevision: async (input) => {
        calls.push(["saveRevision", structuredClone(input)]);
        const target = documents.get(input.documentId);
        if (input.dryRun) {
          if (!invalid) return { dryRun: true, valid: true, diagnostics: [] };
          // A shared document refuses an invalid text; a private draft reports it.
          if (target.visibility === "shared")
            throw new StoreError("invalid-content");
          return {
            dryRun: true,
            valid: false,
            diagnostics: [
              {
                code: "theme-schema",
                severity: "error",
                path: "/brand",
                message: "brand must be an object",
              },
            ],
          };
        }
        if (failSave) throw new StoreError("precondition-failed");
        target.headRevisionId = SAVED;
        target.text = input.input.yaml;
        return {
          value: {
            id: SAVED,
            documentId: input.documentId,
            yaml: input.input.yaml,
            valid: true,
            diagnostics: [],
          },
          etag: `"${"b".repeat(43)}"`,
        };
      },
    },
    copies: {
      createCopy: async () => {
        throw new Error("never a plain copy");
      },
      createDesignDraft: async (input) => {
        calls.push(["createDesignDraft", structuredClone(input)]);
        const source = [...documents.values()].find(
          (d) => d.publicationId === input.input.sourcePublicationId,
        );
        documents.set(NEW_DRAFT, {
          id: NEW_DRAFT,
          kind: source.kind,
          visibility: "private",
          ownerId: input.actor.id,
          headRevisionId: NEW_DRAFT_HEAD,
          publicationId: null,
          text: source.text,
        });
        return {
          value: {
            id: ID(50),
            documentId: NEW_DRAFT,
            authorId: input.actor.id,
            lineage: null,
            kind: source.kind,
            basePublicationId: source.publicationId,
            sourceVersion: "1.0.0",
            currentVersion: "1.0.0",
          },
        };
      },
    },
  };
  const tools = createManagedTools(adapters);
  const protocol = createMcpProtocol({ tools });
  const call = async (name, args, actor = ADMIN) => {
    const response = await protocol.request(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      },
      {
        actor,
        bodyBytes: 1024,
        requestId: randomUUID(),
        logger: { info() {}, error() {} },
      },
    );
    return {
      isError: response.result?.isError === true,
      value: JSON.parse(response.result.content[0].text),
    };
  };
  const written = () =>
    calls.filter(
      ([name, input]) =>
        name === "createDesignDraft" ||
        (name === "saveRevision" && input.dryRun !== true),
    );
  return { calls, documents, tools, call, written };
}

const without = ({ requestId: _requestId, ...rest }) => rest;
const NAMES = Object.values(DESIGN_TOOL_KINDS).flatMap(({ read, write }) => [
  read,
  write,
]);

test("the four design tools are admin-group tools with their weights, limits and schemas", () => {
  const { tools } = world();
  const byName = new Map(tools.map((entry) => [entry.name, entry]));
  assert.deepEqual(NAMES.sort(), [
    "story_template_read",
    "story_template_write",
    "theme_read",
    "theme_write",
  ]);
  for (const name of NAMES) {
    assert.ok(byName.has(name), name);
    assert.equal(groupOf(name), "admin", name);
  }
  for (const { read, write, maxLength } of Object.values(DESIGN_TOOL_KINDS)) {
    const reader = byName.get(read),
      writer = byName.get(write);
    assert.equal(reader.write, false);
    assert.equal(reader.cost, 2);
    assert.deepEqual(reader.inputSchema.required, ["documentId"]);
    assert.equal(writer.write, true);
    assert.equal(writer.cost, 4);
    assert.equal(writer.maxBodyBytes, MCP_BODY_BYTES);
    assert.deepEqual(writer.inputSchema.required, [
      "documentId",
      "expectedRevision",
      "text",
    ]);
    const { validate } = compileInput(writer.inputSchema);
    const args = {
      documentId: THEME,
      expectedRevision: HEAD,
      text: "x",
    };
    assert.equal(validate(args), true);
    assert.equal(validate({ ...args, text: "" }), false, "an empty text");
    assert.equal(validate({ ...args, text: "x".repeat(maxLength) }), true);
    assert.equal(
      validate({ ...args, text: "x".repeat(maxLength + 1) }),
      false,
      "over the kind's text limit",
    );
    assert.equal(validate({ ...args, expectedRevision: "HEAD" }), false);
    assert.equal(validate({ ...args, summary: "y".repeat(501) }), false);
    assert.equal(validate({ ...args, etag: ETAG }), false, "no etag argument");
  }
  assert.equal(DESIGN_TOOL_KINDS.theme.maxLength, MAX_THEME_LENGTH);
  assert.equal(
    DESIGN_TOOL_KINDS["story-template"].maxLength,
    MAX_TEMPLATE_LENGTH,
  );
  assert.equal(MCP_CONTRACT_VERSION, "4.49.0"); // DG-382 to 3.15.0, DG-386 to 3.16.0, DG-335 to 3.17.0, DG-358 to 3.18.0, DG-335 history to 3.19.0, DG-335 media to 3.20.0, DG-335 design to 3.21.0, DG-227 story facade to 4.0.0, DG-335 comment, proposal, access, activity and trash to 4.1.0, DG-335 E3 (project, product, media stage and promote, story readiness and import-template) to 4.2.0, DG-452 (Media changes in Public need editLive) to 4.3.0, DG-388 (file import planned under DG-453) to 4.4.0, DG-383 (approval title) to 4.5.0, DG-313 (picture descriptions) to 4.6.0, DG-388 (file import tools) to 4.7.0, DG-333 (description contract) to 4.8.0, DG-333 (the skill package through guide) to 4.9.0, DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0, DG-463 to DG-466 to 4.12.0, DG-467 to 4.13.0, DG-469 (document_write repin) to 4.14.0, DG-471 (illustration line profile) to 4.15.0, DG-477 (folder listings by title) to 4.16.0, DG-472 (figure models in the illustration build tools) to 4.17.0, DG-487 (activity verb recent) to 4.18.0, DG-488 (inbox needs and since) to 4.19.0, DG-481 (find search ranked) to 4.20.0, DG-504 (service retry keys) to 4.21.0, DG-508 (listing sharing summary) to 4.22.0, DG-506 (inherited access and General access) to 4.24.0, DG-499 (admin_audit_list) to 4.25.0, DG-502 (Home row details) to 4.26.0, DG-493 (inbox pins and set-pins) to 4.27.0, DG-515 (find reference target) to 4.28.0, DG-514 (find's timeline counted before the range, per kind) to 4.29.0, DG-494 (admin_home_featured) to 4.30.0, DG-486 (find comments) to 4.31.0
});

test("without the administration or copy adapter there are no design tools", () => {
  const names = (adapters) =>
    createManagedTools(adapters)
      .map((entry) => entry.name)
      .filter((name) => NAMES.includes(name));
  assert.deepEqual(names({ reads: {}, writes: {}, copies: {} }), []);
  assert.deepEqual(names({ reads: {}, writes: {}, admin: {} }), []);
  assert.deepEqual(
    names({ reads: {}, writes: {}, admin: {}, copies: {} }).sort(),
    [...NAMES].sort(),
  );
});

test("anyone but an administrator gets the unknown id's refusal, before any argument or service", async () => {
  const w = world();
  for (const name of NAMES) {
    const write = name.endsWith("_write");
    const known = write
      ? { documentId: THEME, expectedRevision: HEAD, text: THEME_TEXT }
      : { documentId: THEME };
    const owner = await w.call(name, known, OWNER);
    const unknown = await w.call(name, { ...known, documentId: ID(99) });
    const invalid = await w.call(name, { nonsense: 1 }, OWNER);
    assert.equal(owner.isError, true, name);
    assert.equal(owner.value.code, "not-found", name);
    assert.deepEqual(without(owner.value), without(unknown.value), name);
    assert.deepEqual(without(invalid.value), without(owner.value), name);
  }
  // The refused calls reached the gate alone: nothing but the administrator's unknown-id
  // reads went past it.
  assert.deepEqual(
    w.calls.filter(([name]) => name !== "gate" && name !== "getDocument"),
    [],
  );
  assert.ok(
    w.calls
      .filter(([name]) => name === "getDocument")
      .every(([, id]) => id === ID(99)),
  );
});

test("a read returns the head text, its name and version, and the revision and publication ids", async () => {
  const w = world();
  const theme = await w.call("theme_read", { documentId: THEME });
  assert.equal(theme.isError, false, JSON.stringify(theme.value));
  assert.equal(theme.value.text, THEME_TEXT);
  assert.equal(theme.value.kind, "theme");
  assert.equal(theme.value.name, "corporate");
  assert.equal(theme.value.version, "1.0.0");
  assert.equal(theme.value.revisionId, HEAD);
  assert.equal(theme.value.publicationId, PUBLICATION);
  assert.equal(theme.value.etag, ETAG);
  assert.equal(theme.value.draft, false);
  assert.equal(theme.value.document.id, THEME);

  const template = await w.call("story_template_read", {
    documentId: TEMPLATE,
  });
  assert.equal(template.isError, false, JSON.stringify(template.value));
  assert.equal(template.value.text, TEMPLATE_TEXT);
  assert.equal(template.value.name, "corporate");
  assert.equal(template.value.version, "1.2.0");
  assert.equal(template.value.publicationId, TEMPLATE_PUBLICATION);

  const draft = await w.call("theme_read", { documentId: DRAFT });
  assert.equal(draft.value.draft, true);
  assert.equal(draft.value.publicationId, null);
  assert.equal(w.written().length, 0, "a read writes nothing");
});

test("another kind is the unknown id's not-found, for reads and writes", async () => {
  const w = world();
  const unknown = await w.call("theme_read", { documentId: ID(99) });
  for (const [name, documentId] of [
    ["theme_read", TEMPLATE],
    ["theme_read", DIAGRAM],
    ["story_template_read", THEME],
  ]) {
    const { isError, value } = await w.call(name, { documentId });
    assert.equal(isError, true);
    assert.deepEqual(without(value), without(unknown.value), name);
  }
  const write = await w.call("story_template_write", {
    documentId: THEME,
    expectedRevision: HEAD,
    text: TEMPLATE_TEXT,
  });
  assert.equal(write.value.code, "not-found");
  assert.equal(w.written().length, 0);
});

test("a stale expectedRevision is conflict and nothing is checked or written", async () => {
  const w = world();
  const { isError, value } = await w.call("theme_write", {
    documentId: THEME,
    expectedRevision: ID(77),
    text: themeAt("1.1.0"),
  });
  assert.equal(isError, true);
  assert.equal(value.code, "conflict");
  assert.deepEqual(
    w.calls.filter(([name]) => name === "saveRevision"),
    [],
    "not even a dry run",
  );
  assert.equal(w.written().length, 0);
});

test("a text with errors is validation-failed with its diagnostics and no draft", async () => {
  const w = world({ invalid: true });
  const text = `${themeAt("1.1.0")}nonsense-key: 7\n`;
  const shared = await w.call("theme_write", {
    documentId: THEME,
    expectedRevision: HEAD,
    text,
  });
  assert.equal(shared.isError, true);
  assert.equal(shared.value.code, "validation-failed");
  assert.equal(shared.value.valid, false);
  // The shared design's refusal carries no schema diagnostics: the text's own are added.
  assert.ok(shared.value.diagnosticCount >= 1, JSON.stringify(shared.value));
  assert.ok(shared.value.diagnostics.length <= DESIGN_DIAGNOSTICS);
  assert.ok(
    shared.value.diagnostics.every((d) => d.severity === "error"),
    JSON.stringify(shared.value.diagnostics),
  );
  assert.equal(shared.value.draft, undefined, "no draft was made");

  const draft = await w.call("theme_write", {
    documentId: DRAFT,
    expectedRevision: DRAFT_HEAD,
    text,
  });
  assert.equal(draft.value.code, "validation-failed");
  assert.deepEqual(draft.value.diagnostics, [
    {
      code: "theme-schema",
      severity: "error",
      path: "/brand",
      message: "brand must be an object",
    },
  ]);
  assert.equal(draft.value.diagnosticCount, 1);
  assert.equal(w.written().length, 0, "nothing was written");
  assert.equal(w.documents.get(DRAFT).text, THEME_TEXT);
});

test("a write to a published design makes a draft and saves there; the design is unchanged", async () => {
  for (const [name, documentId, publicationId, text] of [
    ["theme_write", THEME, PUBLICATION, themeAt("1.1.0")],
    [
      "story_template_write",
      TEMPLATE,
      TEMPLATE_PUBLICATION,
      templateAt("1.3.0"),
    ],
  ]) {
    const w = world();
    const { isError, value } = await w.call(name, {
      documentId,
      expectedRevision: HEAD,
      text,
      summary: "Accent",
    });
    assert.equal(isError, false, JSON.stringify(value));
    const saves = w.calls.filter(([method]) => method === "saveRevision");
    // First the dry run on the design itself, under the read's etag and revision.
    assert.equal(saves[0][1].documentId, documentId);
    assert.equal(saves[0][1].dryRun, true);
    assert.equal(saves[0][1].ifMatch, ETAG);
    assert.equal(saves[0][1].input.expectedRevisionId, HEAD);
    assert.equal(saves[0][1].input.yaml, text);
    assert.equal(saves[0][1].input.schemaVersion, "1");
    // Then the draft from the current publication, and the ordinary save into the draft.
    assert.deepEqual(
      w.written().map(([method, input]) => [method, input.input ?? input]),
      [
        ["createDesignDraft", { sourcePublicationId: publicationId }],
        [
          "saveRevision",
          {
            schemaVersion: "1",
            summary: "Accent",
            expectedRevisionId: NEW_DRAFT_HEAD,
            yaml: text,
          },
        ],
      ],
    );
    assert.equal(w.written()[1][1].documentId, NEW_DRAFT);
    assert.equal(w.written()[1][1].dryRun, undefined);
    assert.deepEqual(value.draft, {
      documentId: NEW_DRAFT,
      created: true,
      basePublicationId: publicationId,
      sourceVersion: "1.0.0",
      currentVersion: "1.0.0",
    });
    assert.equal(value.revision.id, SAVED);
    assert.equal(value.revision.yaml, undefined, "no text in the answer");
    assert.equal(value.diagnosticCount, 0);
    assert.match(value.next, /proposal_submit/);
    assert.ok(value.next.includes(documentId));
    assert.ok(value.next.includes(publicationId));
    // The published design itself is untouched.
    assert.equal(w.documents.get(documentId).headRevisionId, HEAD);
    assert.notEqual(w.documents.get(documentId).text, text);
  }
});

test("a write to the caller's own draft saves into it, with no new draft", async () => {
  const w = world();
  const text = themeAt("1.2.0");
  const { isError, value } = await w.call("theme_write", {
    documentId: DRAFT,
    expectedRevision: DRAFT_HEAD,
    text,
  });
  assert.equal(isError, false, JSON.stringify(value));
  assert.equal(value.draft.created, false);
  assert.equal(value.draft.documentId, DRAFT);
  assert.deepEqual(
    w.written().map(([method, input]) => [method, input.documentId]),
    [["saveRevision", DRAFT]],
  );
  assert.equal(w.written()[0][1].input.expectedRevisionId, DRAFT_HEAD);
  assert.equal(w.documents.get(DRAFT).text, text);
});

test("a design without a publication is refused before anything is written", async () => {
  const w = world();
  w.documents.get(THEME).publicationId = null;
  const { isError, value } = await w.call("theme_write", {
    documentId: THEME,
    expectedRevision: HEAD,
    text: THEME_TEXT,
  });
  assert.equal(isError, true);
  assert.equal(value.code, "invalid-request");
  assert.equal(w.written().length, 0);
});

test("DG-546: the caller's own never-published shared design is written in place", async () => {
  // A new theme lands shared in its author's Personal area; the alias writes it as design
  // (verb write) does, never refusing it as a design without a publication.
  const w = world();
  Object.assign(w.documents.get(DRAFT), { visibility: "shared" });
  const text = themeAt("1.2.0");
  const { isError, value } = await w.call("theme_write", {
    documentId: DRAFT,
    expectedRevision: DRAFT_HEAD,
    text,
  });
  assert.equal(isError, false, JSON.stringify(value));
  assert.equal(value.kind, "theme");
  assert.equal(value.draft.created, false);
  assert.deepEqual(
    w.written().map(([method, input]) => [method, input.documentId]),
    [["saveRevision", DRAFT]],
  );
  assert.match(value.next, /targetFolderId/);
});

test("a draft made whose save then fails is named in the refusal", async () => {
  const w = world({ failSave: true });
  const { isError, value } = await w.call("theme_write", {
    documentId: THEME,
    expectedRevision: HEAD,
    text: themeAt("1.1.0"),
  });
  assert.equal(isError, true);
  assert.equal(value.code, "conflict");
  assert.equal(value.draft.documentId, NEW_DRAFT);
  assert.equal(value.draft.created, true);
});
