/**
 * DG-537: a source too large for the read budget of one document never fails the board it is
 * placed on (server/managed/whiteboard-placements.mjs), and who learns that a source has no
 * approved version. The real service and the real policy run
 * over a context whose `load` spends a budget as `createServiceContext` does. The same on
 * PostgreSQL, with the real loader: scripts/integration/managed-whiteboard-placement.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createWhiteboardPlacements } from "../../server/managed/whiteboard-placements.mjs";
import { requireDecision } from "../../server/managed/service-context.mjs";
import { evaluatePolicy } from "../../server/managed/policy.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";

const BUDGET = 100;
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [BOARD, ORDINARY, LARGE, HIDDEN, TWICE, UNKNOWN] = [1, 2, 3, 4, 5, 6].map(
  uuid,
);
const placement = (asset, resolution = "live") => ({ asset, resolution });
const RESTRICTED = { access: "restricted" };
const boardText = (assets) =>
  `title: Board\nwhiteboard: 1\nobjects:\n${assets
    .map(
      (asset, i) =>
        `  - { id: p${i}, type: placement, asset: ${asset}, resolution: live, box: { x: 0, y: 0, w: 100, h: 100 } }\n`,
    )
    .join("")}`;

/**
 * The policy fixture's document `shared` (a newer draft than its publication, in a folder where
 * alice reads, bob contributes and dana owns) once per entry of `documents`:
 * `{head, publication}` what loading each costs, `hidden` in a folder none of them reads,
 * `trashed`, `yaml` of a board, `fault` thrown by the load of that document, `change(facts, id)`
 * its facts.
 */
function world(documents, { prefetch = async () => {} } = {}) {
  const factsOf = (id) => {
    const { hidden, trashed, yaml, change } = documents[id];
    const facts = JSON.parse(
      JSON.stringify(fixture().facts)
        .replaceAll('"shared"', JSON.stringify(id))
        .replaceAll('"p8"', JSON.stringify(`p8:${id}`))
        .replaceAll('"r8"', JSON.stringify(`r8:${id}`))
        .replaceAll('"draft"', JSON.stringify(`draft:${id}`)),
    );
    // "shared" is also the name of a visibility.
    for (const d of Object.values(facts.documents))
      if (d.visibility === id) d.visibility = "shared";
    const d = facts.documents[id];
    if (hidden) d.folderId = "restricted";
    if (trashed) d.deletedAt = NOW;
    if (yaml) {
      d.kind = "whiteboard";
      for (const r of ["draft", "r8"])
        facts.revisions[`${r}:${id}`].yaml = yaml;
    }
    change?.(facts, id);
    return facts;
  };
  const tx = {
    query: async (_sql, [ids]) => ({
      rows: ids
        .filter((id) => documents[id])
        .map((id) => ({ id, trashed: documents[id].trashed === true })),
    }),
    readModels: {
      withMetadataBudget: () => ({ documents: { prefetchRecords: prefetch } }),
    },
  };
  const service = createWhiteboardPlacements({
    context: {
      store: { read: (fn) => fn(tx) },
      settings: { tenantId: "T" },
      authenticate: async () => ({
        now: NOW,
        readBudget: { metadataBytes: BUDGET, rawBytes: BUDGET },
      }),
      async load(_tx, _actor, state, _action, resource) {
        const published = resource.kind === "publication";
        const id = published ? resource.id.slice("p8:".length) : resource.id;
        const { fault, head = 1, publication = 1 } = documents[id];
        if (fault) throw fault;
        const left =
          state.readBudget.rawBytes - (published ? publication : head);
        if (left < 0) throw new StoreError("read-budget-exceeded");
        state.readBudget = { ...state.readBudget, rawBytes: left };
        return factsOf(id);
      },
    },
  });
  const { actors } = fixture();
  return {
    sources: (who, placements) =>
      service.sources({ actor: actors[who], placements }),
    placements: (who, documentId) =>
      service.placements({ actor: actors[who], documentId }),
  };
}
const published = (id) => ({
  access: "ok",
  resolvedRevisionId: `r8:${id}`,
  kind: "diagram",
  source: "publication",
});
const head = (id) => ({
  access: "ok",
  resolvedRevisionId: `draft:${id}`,
  kind: "diagram",
  source: "head",
});

test("a source over the read budget is restricted like an unknown ID, readable or not, and the others keep their answers", async () => {
  const w = world({
    [ORDINARY]: {},
    [LARGE]: { head: BUDGET + 1, publication: BUDGET + 1 },
    [HIDDEN]: { head: BUDGET + 1, hidden: true },
  });
  const all = [HIDDEN, LARGE, ORDINARY, UNKNOWN].map((id) => placement(id));
  for (const [who, ok] of [
    ["alice", published],
    ["bob", head],
  ]) {
    const [hidden, large, ordinary, unknown] = await w.sources(who, all);
    assert.deepEqual(unknown, RESTRICTED, who);
    assert.deepEqual(hidden, unknown, who);
    assert.deepEqual(large, unknown, who);
    assert.deepEqual(ordinary, ok(ORDINARY), who);
  }
});

test("a reader's publication read has the whole budget, whatever the head's read used", async () => {
  // Each load fits the budget, the two together do not.
  const w = world({ [TWICE]: { head: 60, publication: 60 } });
  assert.deepEqual(await w.sources("alice", [placement(TWICE)]), [
    published(TWICE),
  ]);
  // The same for the approved version a person who reads the head is shown.
  assert.deepEqual(await w.sources("bob", [placement(TWICE, "approved")]), [
    { ...head(TWICE), resolvedRevisionId: `r8:${TWICE}` },
  ]);
});

test("a source whose approved version or Trash read is over the budget is restricted in every placement", async () => {
  const w = world({
    [ORDINARY]: {},
    [LARGE]: { publication: BUDGET + 1 },
    [TWICE]: { trashed: true },
    [HIDDEN]: { trashed: true, head: BUDGET + 1 },
  });
  assert.deepEqual(
    await w.sources("dana", [
      placement(LARGE),
      placement(LARGE, "approved"),
      placement(ORDINARY, "approved"),
      placement(TWICE),
      placement(HIDDEN),
    ]),
    [
      RESTRICTED,
      RESTRICTED,
      { ...head(ORDINARY), resolvedRevisionId: `r8:${ORDINARY}` },
      { access: "missing" },
      RESTRICTED,
    ],
  );
});

test("the board's own read and the shared set read still refuse the whole answer, and a fault is never restricted", async () => {
  const yaml = boardText([ORDINARY, LARGE]);
  const sources = { [ORDINARY]: {}, [LARGE]: { head: BUDGET + 1 } };
  const code = (expected) => (e) =>
    e instanceof StoreError && e.code === expected;
  // The control: the same board with its large source.
  const fits = world({ ...sources, [BOARD]: { yaml } });
  assert.deepEqual(await fits.placements("bob", BOARD), {
    revisionId: `draft:${BOARD}`,
    placements: [
      { id: "p0", access: "ok", resolvedRevisionId: `draft:${ORDINARY}` },
      { id: "p1", access: "restricted" },
    ],
  });
  await assert.rejects(
    world({ ...sources, [BOARD]: { yaml, head: BUDGET + 1 } }).placements(
      "bob",
      BOARD,
    ),
    code("capacity-exceeded"),
  );
  await assert.rejects(
    world(sources, {
      prefetch: async () => {
        throw new StoreError("read-budget-exceeded");
      },
    }).sources("bob", [placement(ORDINARY)]),
    code("capacity-exceeded"),
  );
  for (const fault of [new StoreError("unavailable"), new Error("a defect")])
    await assert.rejects(
      world({ [ORDINARY]: {}, [LARGE]: { fault } }).sources("bob", [
        placement(ORDINARY),
        placement(LARGE),
      ]),
      (e) => e === fault,
    );
});

test("an approved placement without a publication says so to a person who reads the head, and to nobody else; the route drops it", async () => {
  const unpublished = (facts, id) => {
    facts.documents[id].publicationId = null;
  };
  const yaml = boardText([ORDINARY, TWICE]).replaceAll(
    "resolution: live",
    "resolution: approved",
  );
  const w = world({
    [ORDINARY]: {},
    [TWICE]: { change: unpublished },
    [HIDDEN]: { change: unpublished, hidden: true },
    [BOARD]: { yaml },
  });
  const all = [ORDINARY, TWICE, HIDDEN, UNKNOWN].map((id) =>
    placement(id, "approved"),
  );
  const { resolvedRevisionId: _head, ...noVersion } = head(TWICE);
  assert.deepEqual(await w.sources("bob", all), [
    { ...head(ORDINARY), resolvedRevisionId: `r8:${ORDINARY}` },
    { ...noVersion, unapproved: true },
    RESTRICTED,
    RESTRICTED,
  ]);
  // alice reads publications only: without one she reads nothing of the document.
  assert.deepEqual(await w.sources("alice", all), [
    published(ORDINARY),
    RESTRICTED,
    RESTRICTED,
    RESTRICTED,
  ]);
  // A live placement of the same document has its head.
  assert.deepEqual(await w.sources("bob", [placement(TWICE)]), [head(TWICE)]);
  assert.deepEqual((await w.placements("bob", BOARD)).placements, [
    { id: "p0", access: "ok", resolvedRevisionId: `r8:${ORDINARY}` },
    { id: "p1", access: "ok" },
  ]);
});

test("an approved version that a person who reads the head may not read is not reported as none", async () => {
  // The publication shows a component from a folder bob does not read; the draft does not.
  const w = world({
    [ORDINARY]: {},
    [TWICE]: {
      change: (facts) => {
        facts.documents.component.folderId = "restricted";
      },
    },
  });
  const { resolvedRevisionId: _head, ...noVersion } = head(TWICE);
  assert.deepEqual(
    await w.sources("bob", [
      placement(TWICE),
      placement(TWICE, "approved"),
      placement(ORDINARY, "approved"),
    ]),
    [
      head(TWICE),
      noVersion,
      { ...head(ORDINARY), resolvedRevisionId: `r8:${ORDINARY}` },
    ],
  );
});

/** Every size limit of the policy's closure, passed by the facts of one document. */
const bothRevisions = (change) => (facts, id) => {
  for (const r of ["draft", "r8"]) change(facts.revisions[`${r}:${id}`], facts);
};
const PAST_A_LIMIT = {
  bytes: bothRevisions((r, { limits }) => {
    r.byteLength = limits.maxClosureBytes + 1;
  }),
  references: bothRevisions((r, { limits }) => {
    r.assetIds = Array.from(
      { length: limits.maxClosureNodes + 1 },
      (_, i) => `a${i}`,
    );
  }),
  // The source's bytes fit, the picture it shows does not.
  pictures: (facts, id) => {
    bothRevisions((r) => {
      r.assetIds = ["large"];
    })(facts, id);
    facts.assets.large = {
      id: "large",
      tenantId: "T",
      status: "validated",
      contentHash: `sha256:${"a".repeat(64)}`,
      byteLength: facts.limits.maxClosureBytes,
      owners: ["draft", "r8"].map((r) => ({
        documentId: id,
        revisionId: `${r}:${id}`,
      })),
    };
  },
};

test("a source past one of the policy's size limits is restricted like an unknown ID; an unknown size still fails the read", async () => {
  for (const [limit, change] of Object.entries(PAST_A_LIMIT)) {
    const w = world({
      [ORDINARY]: {},
      [LARGE]: { change },
      [HIDDEN]: { change, hidden: true },
    });
    for (const [who, ok] of [
      ["alice", published],
      ["bob", head],
    ])
      assert.deepEqual(
        await w.sources(
          who,
          [HIDDEN, LARGE, ORDINARY, UNKNOWN].map((id) => placement(id)),
        ),
        [RESTRICTED, RESTRICTED, ok(ORDINARY), RESTRICTED],
        `${limit}, ${who}`,
      );
  }
  // The same policy code for a size that is not known: never "restricted".
  const broken = world({
    [ORDINARY]: {},
    [LARGE]: {
      change: bothRevisions((r) => {
        r.byteLength = null;
      }),
    },
  });
  await assert.rejects(
    broken.sources("bob", [placement(ORDINARY), placement(LARGE)]),
    (e) =>
      e instanceof StoreError &&
      e.code === "unavailable" &&
      e.cause.code === "policy-unavailable",
  );
});

test("outside the placements read a size limit stays the policy-unavailable it was; only the error's cause names it", () => {
  for (const [limit, change] of Object.entries(PAST_A_LIMIT)) {
    const { facts, actors } = fixture();
    const [id, revisionId] = ["shared", "draft"];
    // `change` names revisions as `world` does.
    const named = Object.create(facts, {
      revisions: {
        value: {
          [`draft:${id}`]: facts.revisions.draft,
          [`r8:${id}`]: facts.revisions.r8,
        },
      },
    });
    change(named, id);
    for (const owner of facts.assets.large?.owners ?? [])
      owner.revisionId = owner.revisionId.split(":")[0];
    const decision = evaluatePolicy({
      facts,
      actor: actors.bob,
      now: NOW,
      action: "document.read",
      resource: { kind: "document", id, revisionId },
      operation: {},
    });
    assert.deepEqual(
      decision,
      { allowed: false, code: "policy-unavailable", policyVersion: "9" },
      limit,
    );
    assert.throws(
      () => requireDecision(decision),
      (e) =>
        e instanceof StoreError &&
        e.code === "unavailable" &&
        e.cause.code === "capacity-exceeded" &&
        /policy\.mjs/.test(e.cause.site) &&
        !/withinLimit/.test(e.cause.site),
      limit,
    );
  }
});
