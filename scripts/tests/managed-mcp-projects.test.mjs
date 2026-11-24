/**
 * DG-260 (RS-23 contract §9): the project tools and the project file guide.
 * The tools are thin wrappers over the project services the
 * `/api/v1/projects` routes use; these tests pin what they forward (the
 * person, the filters, the cursor, `revisionKind: "mcp"`), what they refuse
 * by schema and how a service refusal maps. The guide's example must be a
 * valid project file and its key list the profile table's. The HTTP side
 * (validation, body limits, the documented tool table) is in
 * managed-mcp.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createCursorCodec,
  createCursorPagination,
} from "../../server/managed/cursors.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import { compileInput } from "../../server/managed/mcp/schemas.mjs";
import { instructionsFor } from "../../server/managed/mcp/protocol.mjs";
import { PROJECT_GUIDE } from "../../server/managed/mcp/project-guide.mjs";
import {
  inspectProfileDescriptor,
  profileTable,
} from "../../server/managed/profile-descriptor.mjs";
import { PROJECT_SET_KEYS } from "../../server/managed/project-text.mjs";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ETAG = `"${"a".repeat(43)}"`;
const ETAG2 = `"${"b".repeat(43)}"`;
const now = Date.now();
const actor = {
  id: ID(100),
  tenantId: TENANT,
  objectId: ID(900),
  sessionId: ID(901),
  sessionVersion: "1",
  identityVersion: "1",
  verifiedAt: now - 1,
  expiresAt: now + 3600000,
  writableUntil: now + 3600000,
  eligible: true,
  complete: true,
  groupIds: [],
};
const requestId = ID(999);
const ORIGIN = "https://atlas.example.test";

function fakeProjects(overrides = {}) {
  const calls = [];
  const pagination = createCursorPagination(
    createCursorCodec({ keys: [{ id: "unit", key: Buffer.alloc(32, 9) }] }),
  );
  const method = (name, value) => async (argument) => {
    calls.push([name, argument]);
    if (overrides[name]) return overrides[name](argument);
    return structuredClone(value);
  };
  const projects = {
    pagination,
    tenantId: TENANT,
    listProjects: method("listProjects", {
      items: [{ id: ID(2), name: "Atlas" }],
      nextPosition: null,
      exhausted: true,
      policyVersion: "7",
    }),
    getProject: method("getProject", {
      value: { id: ID(2), kind: "project", etag: ETAG },
      etag: ETAG,
    }),
    createProject: method("createProject", {
      value: {
        folder: { id: ID(50) },
        document: { id: ID(51), kind: "project" },
        extra: "not returned",
      },
      etag: ETAG,
    }),
    setProject: method("setProject", {
      value: { id: ID(2), kind: "project", etag: ETAG2 },
      etag: ETAG2,
    }),
    setProjectStage: method("setProjectStage", {
      value: { id: ID(2), kind: "project", etag: ETAG2 },
      etag: ETAG2,
    }),
    applyToProject: method("applyToProject", { id: ID(60), status: "open" }),
    decideApplication: method("decideApplication", {
      id: ID(60),
      status: "declined",
    }),
    followProject: method("followProject", {
      following: true,
      followerCount: 3,
    }),
    unfollowProject: method("unfollowProject", {
      following: false,
      followerCount: 2,
    }),
    addProjectRelease: method("addProjectRelease", {
      documentId: ID(61),
      created: true,
      version: "v0.1.0",
      date: "2026-10-27",
      revisionId: ID(62),
      etag: ETAG2,
    }),
  };
  return { projects, calls };
}

const toolsWith = (projects, options = {}) =>
  new Map(
    createManagedTools({ projects, ...options }).map((tool) => [
      tool.name,
      tool,
    ]),
  );

const PROJECT_TOOLS = [
  "project_list",
  "project_get",
  "project_create",
  "project_set",
  "project_stage_set",
  "project_apply",
  "project_application_decide",
  "project_follow",
  "project_release_add",
];

test("the project tools exist only with a project adapter", () => {
  const without = toolsWith(undefined);
  for (const name of PROJECT_TOOLS) assert.equal(without.has(name), false);
  const { projects } = fakeProjects();
  const tools = toolsWith(projects);
  for (const name of PROJECT_TOOLS) assert.equal(tools.has(name), true, name);
  assert.equal(tools.get("project_list").write, false);
  assert.equal(tools.get("project_get").write, false);
  assert.equal(tools.get("project_create").write, true);
  assert.equal(tools.get("project_set").write, true);
  assert.equal(tools.get("project_stage_set").write, true);
  for (const name of PROJECT_TOOLS.slice(5))
    assert.equal(tools.get(name).write, true, name);
});

test("DG-262: the people and release tools forward to the project services", async () => {
  const { projects, calls } = fakeProjects();
  const tools = toolsWith(projects);
  const run = (name, args) => tools.get(name).run({ actor, args, requestId });
  assert.deepEqual(
    await run("project_apply", { documentId: ID(2), note: "I map rivers." }),
    { id: ID(60), status: "open" },
  );
  assert.deepEqual(calls.at(-1), [
    "applyToProject",
    { actor, documentId: ID(2), input: { note: "I map rivers." }, requestId },
  ]);
  await run("project_application_decide", {
    documentId: ID(2),
    applicationId: ID(60),
    decision: "decline",
    comment: "Not now",
  });
  assert.deepEqual(calls.at(-1), [
    "decideApplication",
    {
      actor,
      documentId: ID(2),
      applicationId: ID(60),
      input: { decision: "decline", comment: "Not now" },
      requestId,
      revisionKind: "mcp",
    },
  ]);
  assert.deepEqual(
    await run("project_follow", { documentId: ID(2), follow: true }),
    { following: true, followerCount: 3 },
  );
  assert.deepEqual(calls.at(-1), [
    "followProject",
    { actor, documentId: ID(2) },
  ]);
  assert.deepEqual(
    await run("project_follow", { documentId: ID(2), follow: false }),
    { following: false, followerCount: 2 },
  );
  assert.deepEqual(calls.at(-1), [
    "unfollowProject",
    { actor, documentId: ID(2) },
  ]);
  const added = await run("project_release_add", {
    documentId: ID(2),
    changes: [{ type: "new", text: "Rivers" }],
  });
  assert.equal(added.version, "v0.1.0");
  assert.deepEqual(calls.at(-1), [
    "addProjectRelease",
    {
      actor,
      documentId: ID(2),
      input: { changes: [{ type: "new", text: "Rivers" }] },
      requestId,
    },
  ]);
});

test("DG-262: the people and release tools refuse by schema what the services never take", () => {
  const { projects } = fakeProjects();
  const tools = toolsWith(projects);
  const check = (name, good, bad) => {
    const validate = compileInput(tools.get(name).inputSchema).validate;
    for (const value of good)
      assert.equal(validate(value), true, `${name} ${JSON.stringify(value)}`);
    for (const value of bad)
      assert.equal(validate(value), false, `${name} ${JSON.stringify(value)}`);
  };
  const doc = { documentId: ID(2) };
  check(
    "project_apply",
    [
      { ...doc, note: "" },
      { ...doc, note: "x".repeat(1000) },
    ],
    [doc, { ...doc, note: "x".repeat(1001) }, { ...doc, note: "a\u0000" }],
  );
  const app = { ...doc, applicationId: ID(60) };
  check(
    "project_application_decide",
    [
      { ...app, decision: "approve" },
      { ...app, decision: "withdraw" },
      { ...app, decision: "decline", comment: "Later" },
    ],
    [
      { ...app, decision: "maybe" },
      { ...doc, decision: "approve" },
      { ...app, decision: "decline", comment: "x".repeat(1001) },
    ],
  );
  check(
    "project_follow",
    [
      { ...doc, follow: true },
      { ...doc, follow: false },
    ],
    [doc, { ...doc, follow: "yes" }],
  );
  check(
    "project_release_add",
    [
      doc,
      { ...doc, version: "v2.0.0-beta.1", date: "2026-10-27" },
      { ...doc, changes: [{ text: "Plain" }, { type: "fixed", text: "Bug" }] },
    ],
    [
      { ...doc, version: "two" },
      { ...doc, date: "27.10.2026" },
      { ...doc, changes: [{ type: "broke", text: "x" }] },
      { ...doc, changes: [{ text: "a\nb" }] },
      { ...doc, changes: Array.from({ length: 101 }, () => ({ text: "x" })) },
    ],
  );
});

test("project_stage_set forwards the stage and reason as an MCP revision with the etag", async () => {
  const { projects, calls } = fakeProjects();
  const tools = toolsWith(projects, { appOrigin: ORIGIN });
  const moved = await tools.get("project_stage_set").run({
    actor,
    args: { documentId: ID(2), etag: ETAG, stage: "archived", reason: "Done" },
    requestId,
  });
  assert.equal(moved.etag, ETAG2);
  assert.equal(moved.viewUrl, `${ORIGIN}/#m/doc/${ID(2)}`);
  assert.deepEqual(calls.at(-1), [
    "setProjectStage",
    {
      actor,
      documentId: ID(2),
      input: { stage: "archived", reason: "Done" },
      ifMatch: ETAG,
      requestId,
      revisionKind: "mcp",
    },
  ]);
  const validate = compileInput(
    tools.get("project_stage_set").inputSchema,
  ).validate;
  const base = { documentId: ID(2), etag: ETAG };
  assert.equal(validate({ ...base, stage: "testing" }), true);
  for (const bad of [
    { ...base },
    { ...base, stage: "shipped" },
    { ...base, stage: "archived", reason: "x".repeat(501) },
    { ...base, stage: "archived", name: "x" },
    { documentId: ID(2), stage: "testing" },
  ])
    assert.equal(validate(bad), false, JSON.stringify(bad));
  assert.deepEqual(
    Object.keys(tools.get("project_stage_set").inputSchema.properties).sort(),
    // DG-315: editLive, as on every change in Public (public-edit.mjs).
    // DG-383: title, the approval label, checked and never forwarded.
    // DG-343 (D4c): idempotencyKey, as on every write.
    [
      "documentId",
      "editLive",
      "etag",
      "idempotencyKey",
      "reason",
      "stage",
      "title",
    ],
  );
});

test("project_list forwards the person, the filters and the cursor through the sealed pagination", async () => {
  const { projects, calls } = fakeProjects({
    listProjects: ({ position }) => ({
      items: [{ id: position ? ID(3) : ID(2) }],
      nextPosition: position ? null : { after: 1 },
      exhausted: Boolean(position),
      policyVersion: "7",
    }),
  });
  const list = toolsWith(projects).get("project_list");
  const args = { q: "maps", stage: "building", archived: true, limit: 1 };
  const first = await list.run({ actor, args, requestId });
  assert.deepEqual(
    first.items.map((item) => item.id),
    [ID(2)],
  );
  assert.equal(typeof first.nextCursor, "string");
  assert.deepEqual(calls[0][1].filters, {
    q: "maps",
    archived: true,
    stage: "building",
  });
  assert.equal(calls[0][1].actor, actor);
  const second = await list.run({
    actor,
    args: { ...args, cursor: first.nextCursor },
    requestId,
  });
  assert.deepEqual(
    second.items.map((item) => item.id),
    [ID(3)],
  );
  assert.deepEqual(calls[1][1].position, { after: 1 });
  // A cursor is bound to its filters: another query refuses it.
  await assert.rejects(
    list.run({
      actor,
      args: { q: "other", cursor: first.nextCursor },
      requestId,
    }),
  );
});

test("project_get and project_set add the view address; create returns folder, document and etag", async () => {
  const { projects, calls } = fakeProjects();
  const tools = toolsWith(projects, { appOrigin: ORIGIN });
  const read = await tools
    .get("project_get")
    .run({ actor, args: { documentId: ID(2) }, requestId });
  assert.equal(read.etag, ETAG);
  assert.equal(read.viewUrl, `${ORIGIN}/#m/doc/${ID(2)}`);
  assert.equal(read.canvasUrl, undefined);
  const created = await tools.get("project_create").run({
    actor,
    args: {
      parentFolderId: ID(1),
      name: "Atlas",
      slug: "atlas",
      type: "software",
      summary: "Maps",
    },
    requestId,
  });
  assert.deepEqual(created, {
    folder: { id: ID(50) },
    document: { id: ID(51), kind: "project" },
    etag: ETAG,
  });
  const set = await tools.get("project_set").run({
    actor,
    args: { documentId: ID(2), etag: ETAG, summary: null, tags: ["geo"] },
    requestId,
  });
  assert.equal(set.etag, ETAG2);
  assert.equal(set.viewUrl, `${ORIGIN}/#m/doc/${ID(2)}`);
  // Every save is an MCP revision, with the person and the request id.
  const byName = new Map(calls.map(([name, argument]) => [name, argument]));
  assert.deepEqual(byName.get("createProject"), {
    actor,
    input: {
      parentFolderId: ID(1),
      name: "Atlas",
      slug: "atlas",
      type: "software",
      summary: "Maps",
    },
    requestId,
    revisionKind: "mcp",
  });
  assert.deepEqual(byName.get("setProject"), {
    actor,
    documentId: ID(2),
    input: { summary: null, tags: ["geo"] },
    ifMatch: ETAG,
    requestId,
    revisionKind: "mcp",
  });
  // Without a configured origin nothing is invented.
  const plain = await toolsWith(projects)
    .get("project_get")
    .run({ actor, args: { documentId: ID(2) }, requestId });
  assert.equal(Object.hasOwn(plain, "viewUrl"), false);
});

test("project_set and project_create refuse by schema what the services never take", () => {
  const { projects } = fakeProjects();
  const tools = toolsWith(projects);
  const set = compileInput(tools.get("project_set").inputSchema).validate;
  const base = { documentId: ID(2), etag: ETAG };
  assert.equal(set({ ...base, summary: "x" }), true);
  assert.equal(set({ ...base, summary: null }), true);
  for (const bad of [
    { ...base, contributors: [] },
    { ...base, stage: "released" },
    { ...base, nickname: "x" },
    { documentId: ID(2), summary: "x" },
    { ...base, etag: "W/x" },
    { ...base, documentId: "not-a-uuid" },
  ])
    assert.equal(set(bad), false, JSON.stringify(bad));
  // The writable keys are the services' and nothing else.
  assert.deepEqual(
    Object.keys(tools.get("project_set").inputSchema.properties).sort(),
    // DG-315: editLive, as on every change in Public (public-edit.mjs).
    // DG-383: title, the approval label, checked and never forwarded.
    // DG-343 (D4c): idempotencyKey, as on every write, never forwarded.
    [
      "documentId",
      "editLive",
      "etag",
      "idempotencyKey",
      "title",
      ...PROJECT_SET_KEYS,
    ].sort(),
  );
  const create = compileInput(tools.get("project_create").inputSchema).validate;
  const valid = {
    parentFolderId: ID(1),
    name: "Atlas",
    slug: "atlas",
    type: "software",
  };
  assert.equal(create(valid), true);
  for (const bad of [
    { ...valid, stage: "building" },
    { ...valid, owner: { subject: ID(5) } },
    { ...valid, type: "spaceship" },
    { ...valid, slug: "Atlas Maps" },
    { name: "Atlas", slug: "atlas", type: "software" },
  ])
    assert.equal(create(bad), false, JSON.stringify(bad));
  const list = compileInput(tools.get("project_list").inputSchema).validate;
  assert.equal(list({ scope: "mine", archived: false }), true);
  for (const bad of [
    { q: "   " },
    { q: "" },
    { scope: "everyone" },
    { owner: "me" },
    { archived: "true" },
  ])
    assert.equal(list(bad), false, JSON.stringify(bad));
});

test("a service refusal maps as the route's: forbidden is 403 for writes, an unreadable project not-found", () => {
  const { projects } = fakeProjects();
  const tools = toolsWith(projects);
  for (const name of [
    "project_create",
    "project_set",
    "project_stage_set",
    "project_application_decide",
    "project_release_add",
  ]) {
    const mapped = tools.get(name).mapError(new StoreError("forbidden"));
    assert.equal(mapped.status, 403, name);
    assert.equal(mapped.code, "forbidden", name);
  }
  for (const name of PROJECT_TOOLS) {
    const mapped = tools.get(name).mapError(new StoreError("not-found"));
    assert.equal(mapped.status, 404, name);
  }
  const stale = tools
    .get("project_set")
    .mapError(new StoreError("precondition-failed"));
  assert.equal(stale.status, 412);
});

// DG-333: moved from spec_guide to guide verb write.
test("guide offers the project guide only with the project tools", async () => {
  const plain = toolsWith(undefined).get("guide");
  assert.ok(!plain.inputSchema.properties.kind.enum.includes("project"));
  assert.doesNotMatch(
    plain.inputSchema.properties.kind.description,
    /\bproject\b/,
  );
  const { projects } = fakeProjects();
  const guide = toolsWith(projects).get("guide");
  assert.ok(guide.inputSchema.properties.kind.enum.includes("project"));
  const value = await guide.run({
    actor,
    state: {},
    args: { verb: "write", kind: "project" },
    requestId,
  });
  assert.equal(value.kind, "project");
  assert.equal(value.example, PROJECT_GUIDE.example);
  assert.deepEqual(value.keys, PROJECT_GUIDE.keys);
});

test("the project guide's example is a valid project file and its keys are the profile table's", () => {
  const inspected = inspectProfileDescriptor("project", PROJECT_GUIDE.example);
  assert.equal(inspected.valid, true, JSON.stringify(inspected.diagnostics));
  const table = profileTable("project").keys.map((entry) => entry.key);
  assert.deepEqual(Object.keys(PROJECT_GUIDE.keys), table);
  // The example uses every key of the table but archivedReason, which
  // needs stage archived.
  assert.deepEqual(
    Object.keys(inspected.profile).sort(),
    table.filter((key) => key !== "archivedReason").sort(),
  );
  // Read-only in project_set, as the services say.
  assert.match(PROJECT_GUIDE.keys.stage, /Not writable with project_set/);
  assert.match(PROJECT_GUIDE.keys.stage, /project_stage_set/);
  assert.match(PROJECT_GUIDE.keys.contributors, /never by project_set/);
});

test("the server instructions name the project tools only when they are offered", () => {
  const without = instructionsFor(["spec_validate"]);
  assert.doesNotMatch(without, /project/);
  const withProjects = instructionsFor(["spec_validate", ...PROJECT_TOOLS]);
  assert.match(
    withProjects,
    /Projects: guide kind project, then the project_\* tools/,
  );
});
