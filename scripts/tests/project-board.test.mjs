/**
 * DG-261: the Projects board's React-free rules (RS-23 contract §7) — the stage drop
 * (`stage-drop.ts`: who may lift a card, what a drop does, the 412 re-read and single retry)
 * and the board model (filters to query, per-person storage, columns, choices). No browser,
 * no server: the client is a fake that records its calls.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import { uuid } from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const drop = await load("src/managed/stage-drop.ts");
const dragModule = await load("src/managed/drop-move.ts");
const model = await load("src/managed/project/project-board-model.ts");

function card(overrides = {}) {
  return {
    folderId: uuid(),
    documentId: uuid(),
    name: "Atlas",
    slug: "atlas",
    type: "software",
    stage: "building",
    summary: null,
    iconDocumentId: null,
    coverDocumentId: null,
    owner: { id: uuid(), displayName: "Ada Lovelace" },
    contributorCount: 0,
    followerCount: 0,
    tags: [],
    products: [],
    lastRelease: null,
    lastActivityAt: "2026-10-26T10:00:00Z",
    draft: false,
    publicationId: null,
    etag: '"doc-1"',
    permissions: { setStage: true },
    following: false,
    ...overrides,
  };
}

/** An API refusal as the client throws it (matched by name and status). */
function refusal(status, code) {
  const error = new Error(code);
  error.name = "ManagedApiError";
  error.status = status;
  error.code = code;
  return error;
}

/** A fake client: `answers` are the setProjectStage outcomes in order. */
function fakeClient(answers, reread = '"doc-9"') {
  const calls = [];
  return {
    calls,
    async setProjectStage(documentId, etag, input) {
      calls.push(["set", documentId, etag, input]);
      const next = answers.shift();
      if (next instanceof Error) throw next;
      return { etag: next ?? '"after"', project: { stage: input.stage } };
    },
    async getProject(documentId) {
      calls.push(["get", documentId]);
      return { etag: reread };
    },
  };
}

test("only a card with setStage lifts; a non-member's drop does nothing", () => {
  assert.equal(drop.canLift(card()), true);
  assert.equal(drop.canLift(card({ permissions: { setStage: false } })), false);
  assert.equal(drop.canLift(null), false);
  const stranger = card({ permissions: { setStage: false } });
  for (const stage of ["planning", "testing", "released", "archived"])
    assert.equal(drop.decideStageDrop(stranger, stage), "ignore", stage);
  assert.equal(drop.decideStageDrop(null, "testing"), "ignore");
  assert.equal(drop.columnAccepts(stranger, "testing"), false);
});

test("a drop on its own column is a no-op, Archived asks for the reason, others commit", () => {
  const one = card({ stage: "building" });
  assert.equal(drop.decideStageDrop(one, "building"), "ignore");
  assert.equal(drop.columnAccepts(one, "building"), false);
  assert.equal(drop.decideStageDrop(one, "archived"), "reason");
  for (const stage of ["planning", "testing", "released"])
    assert.equal(drop.decideStageDrop(one, stage), "commit", stage);
  assert.equal(
    drop.decideStageDrop(card({ stage: "archived" }), "archived"),
    "ignore",
  );
  assert.equal(
    drop.decideStageDrop(card({ stage: "archived" }), "planning"),
    "commit",
  );
});

test("a card drags in the Explorer's encoding and only the lifted card drops", () => {
  const one = card({ name: "Atlas" });
  assert.equal(drop.MANAGED_DRAG_TYPE, dragModule.MANAGED_DRAG_TYPE);
  const raw = drop.encodeProjectDrag(one);
  assert.deepEqual(dragModule.decodeDrag(raw), {
    kind: "document",
    id: one.documentId,
    name: "Atlas",
    currentFolderId: one.folderId,
  });
  assert.equal(drop.droppedCard(one, raw), one);
  // No in-page lift, another card's payload or a foreign payload drops nothing.
  assert.equal(drop.droppedCard(null, raw), null);
  assert.equal(drop.droppedCard(card(), raw), null);
  assert.equal(drop.droppedCard(one, "not json"), null);
  assert.equal(
    drop.droppedCard(
      one,
      dragModule.encodeDrag({
        kind: "folder",
        id: one.documentId,
        name: "x",
        currentFolderId: null,
      }),
    ),
    null,
  );
  // The board keeps its own lifted card (columns highlight from it).
  drop.setLiftedCard(one);
  assert.equal(drop.liftedCard(), one);
  drop.setLiftedCard(null);
  assert.equal(drop.liftedCard(), null);
});

test("a reason goes only with Archived, trimmed and bounded", () => {
  assert.deepEqual(drop.stageInput("testing", "why"), { stage: "testing" });
  assert.deepEqual(drop.stageInput("archived", "  "), { stage: "archived" });
  assert.deepEqual(drop.stageInput("archived", null), { stage: "archived" });
  assert.deepEqual(drop.stageInput("archived", " Done "), {
    stage: "archived",
    reason: "Done",
  });
  assert.equal(
    drop.stageInput("archived", "x".repeat(600)).reason.length,
    drop.ARCHIVE_REASON_MAX,
  );
});

test("moveStage writes with the card's ETag", async () => {
  const one = card();
  const client = fakeClient(['"doc-2"']);
  const moved = await drop.moveStage(client, one, { stage: "testing" });
  assert.equal(moved.etag, '"doc-2"');
  assert.deepEqual(client.calls, [
    ["set", one.documentId, '"doc-1"', { stage: "testing" }],
  ]);
});

test("a stale ETag re-reads the project and retries exactly once", async () => {
  const one = card();
  const client = fakeClient([refusal(412, "precondition-failed"), '"doc-3"']);
  const moved = await drop.moveStage(client, one, { stage: "released" });
  assert.equal(moved.etag, '"doc-3"');
  assert.deepEqual(client.calls, [
    ["set", one.documentId, '"doc-1"', { stage: "released" }],
    ["get", one.documentId],
    ["set", one.documentId, '"doc-9"', { stage: "released" }],
  ]);
  // A second 412 is the caller's: no third attempt.
  const twice = fakeClient([
    refusal(412, "precondition-failed"),
    refusal(412, "precondition-failed"),
  ]);
  await assert.rejects(drop.moveStage(twice, one, { stage: "released" }), {
    status: 412,
  });
  assert.equal(twice.calls.filter(([kind]) => kind === "set").length, 2);
});

test("other refusals are not retried; a card without an ETag reads first", async () => {
  const one = card();
  const forbidden = fakeClient([refusal(403, "forbidden")]);
  await assert.rejects(drop.moveStage(forbidden, one, { stage: "testing" }), {
    status: 403,
  });
  assert.equal(forbidden.calls.length, 1);
  const bare = fakeClient(['"doc-2"']);
  await drop.moveStage(bare, card({ etag: null, documentId: one.documentId }), {
    stage: "testing",
  });
  assert.deepEqual(bare.calls, [
    ["get", one.documentId],
    ["set", one.documentId, '"doc-9"', { stage: "testing" }],
  ]);
});

test("filters map to the listProjects query; blank and unset ones are not sent", () => {
  assert.deepEqual(model.filtersQuery(model.DEFAULT_PROJECT_FILTERS), {});
  const product = uuid();
  const owner = uuid();
  assert.deepEqual(
    model.filtersQuery({
      q: "  atlas ",
      type: "demo",
      tag: "presales",
      product,
      owner,
      scope: "mine",
      archived: true,
      view: "list",
    }),
    {
      scope: "mine",
      q: "atlas",
      type: "demo",
      tag: "presales",
      product,
      owner,
      archived: true,
    },
  );
  assert.deepEqual(
    model.filtersQuery({ ...model.DEFAULT_PROJECT_FILTERS, q: "   " }),
    {},
  );
  assert.equal(
    model.activeFilterCount({
      ...model.DEFAULT_PROJECT_FILTERS,
      tag: "x",
      scope: "following",
      view: "list",
    }),
    2,
  );
});

/** A Storage stand-in; `broken` throws on every call. */
function memoryStorage(broken = false) {
  const data = new Map();
  const guard = () => {
    if (broken) throw new Error("blocked");
  };
  return {
    data,
    getItem: (key) => (guard(), data.has(key) ? data.get(key) : null),
    setItem: (key, value) => (guard(), data.set(key, String(value))),
    removeItem: (key) => (guard(), data.delete(key)),
  };
}

test("filters persist per person under atlas.projects.filters", () => {
  const storage = memoryStorage();
  const mine = { ...model.DEFAULT_PROJECT_FILTERS, tag: "mcp", view: "list" };
  model.writeFilters("t:ada", mine, storage);
  assert.ok(storage.data.has("atlas.projects.filters"));
  assert.deepEqual(model.readFilters("t:ada", storage), mine);
  // Another account never reads them, and the value is cleared.
  assert.deepEqual(
    model.readFilters("t:bob", storage),
    model.DEFAULT_PROJECT_FILTERS,
  );
  assert.equal(storage.data.has("atlas.projects.filters"), false);
  // No account, no storage, blocked storage or junk: the defaults, never a throw.
  assert.deepEqual(
    model.readFilters(null, storage),
    model.DEFAULT_PROJECT_FILTERS,
  );
  assert.deepEqual(
    model.readFilters("t:ada", null),
    model.DEFAULT_PROJECT_FILTERS,
  );
  const blocked = memoryStorage(true);
  assert.doesNotThrow(() => model.writeFilters("t:ada", mine, blocked));
  assert.deepEqual(
    model.readFilters("t:ada", blocked),
    model.DEFAULT_PROJECT_FILTERS,
  );
  storage.data.set("atlas.projects.filters", "{not json");
  assert.deepEqual(
    model.readFilters("t:ada", storage),
    model.DEFAULT_PROJECT_FILTERS,
  );
});

test("a stored value is read field by field", () => {
  const product = uuid();
  assert.deepEqual(
    model.parseFilters({
      q: 7,
      type: "spaceship",
      // DG-319: tags are free text, at most 40 characters.
      tag: "x".repeat(41),
      product,
      owner: "not-a-uuid",
      scope: "everyone",
      archived: "yes",
      view: "grid",
    }),
    { ...model.DEFAULT_PROJECT_FILTERS, product },
  );
  assert.deepEqual(model.parseFilters([]), model.DEFAULT_PROJECT_FILTERS);
});

test("columns: four stages, Archived only when shown, newest activity first", () => {
  const old = card({ name: "Old", lastActivityAt: "2026-10-01T00:00:00Z" });
  const recent = card({
    name: "Recent",
    lastActivityAt: "2026-10-25T00:00:00Z",
  });
  const gone = card({ name: "Gone", stage: "archived" });
  const columns = model.boardColumns([old, recent, gone], false);
  assert.deepEqual(
    columns.map((column) => column.stage),
    ["planning", "building", "testing", "released"],
  );
  assert.deepEqual(
    columns[1].cards.map((c) => c.name),
    ["Recent", "Old"],
  );
  assert.equal(columns[0].cards.length, 0);
  const all = model.boardColumns([old, recent, gone], true);
  assert.equal(all.at(-1).stage, "archived");
  assert.deepEqual(
    all.at(-1).cards.map((c) => c.name),
    ["Gone"],
  );
});

test("filter choices are the tags, products and owners in use, accumulated", () => {
  const qs = {
    documentId: uuid(),
    name: "Acme Sense",
    iconDocumentId: null,
    catalog: null,
  };
  const ada = { id: uuid(), displayName: "Ada" };
  const first = model.collectChoices([
    card({ tags: ["mcp", "ai"], products: [qs], owner: ada }),
  ]);
  assert.deepEqual(first.tags, ["ai", "mcp"]);
  assert.deepEqual(first.products, [
    { value: qs.documentId, label: "Acme Sense" },
  ]);
  const bob = { id: uuid(), displayName: "Bob" };
  const next = model.collectChoices(
    [card({ tags: ["demo"], owner: bob })],
    first,
  );
  assert.deepEqual(next.tags, ["ai", "demo", "mcp"]);
  assert.deepEqual(
    next.owners.map((o) => o.label),
    ["Ada", "Bob"],
  );
});

test("a moved card takes the new stage and ETag; the phone shows one column", () => {
  const one = card({ stage: "building" });
  const moved = model.movedCard(
    one,
    { stage: "archived", etag: '"doc-2"' },
    new Date("2026-10-26T12:00:00Z"),
  );
  assert.equal(moved.stage, "archived");
  assert.equal(moved.etag, '"doc-2"');
  assert.equal(moved.lastActivityAt, "2026-10-26T12:00:00.000Z");
  assert.equal(model.stillShown(moved, { archived: false }), false);
  assert.equal(model.stillShown(moved, { archived: true }), true);
  const columns = model.boardColumns([card({ stage: "testing" })], false);
  assert.equal(model.phoneStage(columns, null), "testing");
  assert.equal(model.phoneStage(columns, "released"), "released");
  assert.equal(model.phoneStage(columns, "archived"), "testing");
  assert.equal(
    model.phoneStage(model.boardColumns([], false), null),
    "planning",
  );
  assert.deepEqual(model.moveTargets(one), [
    "planning",
    "testing",
    "released",
    "archived",
  ]);
});

test("the card shows three tags and +n, the people count and the release age", () => {
  assert.deepEqual(model.shownTags(["a", "b", "c", "d", "e"]), {
    tags: ["a", "b", "c"],
    more: 2,
  });
  assert.deepEqual(model.shownTags(["a"]), { tags: ["a"], more: 0 });
  assert.equal(model.peopleCount({ contributorCount: 0 }), 1);
  assert.equal(model.peopleCount({ contributorCount: 2 }), 3);
  const now = new Date("2026-10-26T18:00:00Z");
  assert.equal(model.releaseAge("2026-10-26", now), "today");
  assert.equal(model.releaseAge("2026-10-24", now), "2 d");
  assert.equal(model.releaseAge("2026-01-01", now), "2026-01-01");
  assert.equal(model.releaseAge("2026-11-01", now), "2026-11-01");
  assert.equal(model.releaseAge("not a date", now), "not a date");
});

test("the board's route #m/projects parses only in managed mode and round-trips", async () => {
  const { parseRoute, toHash, setManagedRoutes } = await load(
    "src/routes/use-hash.ts",
  );
  setManagedRoutes(false);
  assert.equal(parseRoute("#m/projects").kind, "home");
  setManagedRoutes(true);
  try {
    const route = { kind: "managed", view: "projects" };
    assert.equal(toHash(route), "#m/projects");
    assert.deepEqual(parseRoute("#m/projects"), route);
  } finally {
    setManagedRoutes(false);
  }
});

test("the page's stepper is offered to the owner, a co-owner and an administrator", () => {
  const owner = uuid();
  const helper = uuid();
  const project = { owner: { id: owner }, contributors: [{ id: helper }] };
  assert.equal(model.mayMoveStage(owner, false, project), true);
  assert.equal(model.mayMoveStage(helper, false, project), true);
  assert.equal(model.mayMoveStage(uuid(), false, project), false);
  assert.equal(model.mayMoveStage(uuid(), true, project), true);
  assert.equal(model.mayMoveStage(null, true, project), false);
  assert.equal(model.mayMoveStage(owner, false, null), false);
});
