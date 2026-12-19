import { assertApiVersion } from "./helpers/contract-versions.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import {
  changedSinceVisitTools,
  viewedBy,
} from "../../server/managed/mcp/stats-tools.mjs";
import { createManagedTools } from "../../server/managed/mcp/tools.mjs";
import {
  DEDUP_MS,
  READ_TOOLS,
  createViewServices,
  previousViewCutoff,
  sinceVisitAnswer,
} from "../../server/managed/view-services.mjs";
import { viewRoutes } from "../../server/managed/routes/views.mjs";
import managedContract from "../../server/managed/managed-contract.mjs";

/**
 * DG-379 (RS-33 contract 3 section 4) without a database: the rules that decide
 * whether anything is shown, the route's and the tool's input, and that the
 * tool records no view. The stored views, the 30-minute window, two readers
 * and the permission run in scripts/integration/managed-changed-since-visit.test.mjs.
 */
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const R1 = ID(101),
  R2 = ID(102);
const BEFORE = "# One {#one}\n\nA.\n\n## Two {#two}\n\nB.\n";
const AFTER =
  "# One {#one}\n\nA.\n\n## Two {#two}\n\nC.\n\n## Three {#three}\n";
const NOW = Date.parse("2026-11-22T12:00:00.000Z");
const ENDED = new Date(NOW - 2 * 86400000);
const base = {
  documentId: ID(1),
  revisionId: R2,
  previous: { revisionId: R1, endedAt: ENDED, own: false },
  before: BEFORE,
  after: AFTER,
};
const NOTHING = {
  documentId: ID(1),
  revisionId: R2,
  previous: null,
  changed: [],
};

test("the current view began at the open view's start, else now; the previous one ended 30 minutes before", () => {
  assert.equal(DEDUP_MS, 30 * 60 * 1000);
  assert.equal(
    previousViewCutoff(null, NOW).toISOString(),
    "2026-11-22T11:30:00.000Z",
  );
  assert.equal(
    previousViewCutoff(new Date("2026-11-22T11:50:00.000Z"), NOW).toISOString(),
    "2026-11-22T11:20:00.000Z",
  );
  // A start after the service clock never moves the cutoff past now - 30 min.
  assert.equal(
    previousViewCutoff(new Date("2026-11-22T13:00:00.000Z"), NOW).toISOString(),
    "2026-11-22T11:30:00.000Z",
  );
});

test("a previous view of another revision names the changed sections, in document order", () => {
  assert.deepEqual(sinceVisitAnswer(base), {
    documentId: ID(1),
    revisionId: R2,
    previous: { revisionId: R1, endedAt: ENDED.toISOString() },
    changed: ["two", "three"],
  });
});

test("nothing is shown without a previous view, for the same revision, or for the owner's own draft views", () => {
  assert.deepEqual(sinceVisitAnswer({ ...base, previous: null }), NOTHING);
  assert.deepEqual(
    sinceVisitAnswer({
      ...base,
      previous: { ...base.previous, revisionId: R2 },
    }),
    NOTHING,
  );
  // The previous view was the owner's own draft view.
  assert.deepEqual(
    sinceVisitAnswer({ ...base, previous: { ...base.previous, own: true } }),
    NOTHING,
  );
  // The view shown is the owner's own draft.
  assert.deepEqual(sinceVisitAnswer({ ...base, ownShown: true }), NOTHING);
  // A view row without a revision, and a text that could not be read.
  assert.deepEqual(
    sinceVisitAnswer({
      ...base,
      previous: { ...base.previous, revisionId: null },
    }),
    NOTHING,
  );
  assert.deepEqual(sinceVisitAnswer({ ...base, before: undefined }), NOTHING);
  assert.deepEqual(sinceVisitAnswer({ ...base, after: undefined }), NOTHING);
});

test("another revision whose sections all read the same shows nothing", () => {
  assert.deepEqual(
    sinceVisitAnswer({
      ...base,
      after: `---\ntitle: New\n---\n${BEFORE}\n\n`,
    }),
    NOTHING,
  );
});

test("every answer fits the contract's DocumentChangedSinceVisit", () => {
  const model = managedContract.components.schemas.DocumentChangedSinceVisit;
  assert.deepEqual(model.required, [
    "documentId",
    "revisionId",
    "previous",
    "changed",
  ]);
  assert.equal(model.additionalProperties, false);
  const op =
    managedContract.paths["/api/v1/documents/{documentId}/changed-since-visit"]
      .get;
  assert.equal(op.operationId, "getDocumentChangedSinceVisit");
  assert.equal(op["x-status"], "implemented");
  assert.equal(op["x-authorization-action"], "document.read");
  assert.deepEqual(
    op.parameters.map((p) => [p.name, p.in, p.required]),
    [
      ["documentId", "path", true],
      ["publicationId", "query", false],
      ["revisionId", "query", false],
    ],
  );
  // The contract's own version, not a pin (DG-597).
  assertApiVersion(managedContract.info.version);
  const tool = managedContract["x-managed-mcp"].tools.find(
    (entry) => entry.name === "document_changed_since_visit",
  );
  assert.deepEqual(tool.operations, ["getDocumentChangedSinceVisit"]);
  assert.equal(tool.group, "documents");
});

test("the service refuses both a publication and a revision before reading anything", async () => {
  const views = createViewServices({
    context: {
      store: {
        read: () => assert.fail("no read for a refused input"),
      },
    },
  });
  for (const input of [
    { documentId: ID(1), publicationId: ID(2), revisionId: ID(3) },
    { documentId: "x" },
    { documentId: ID(1), publicationId: "x" },
    { documentId: ID(1), revisionId: "" },
  ])
    await assert.rejects(
      views.changedSinceVisit({ actor: { id: ID(9) }, ...input }),
      { code: "invalid-input" },
      JSON.stringify(input),
    );
});

function routeCall(url, service) {
  const route = viewRoutes.find(
    (r) => r.name === "documents-changed-since-visit",
  );
  assert.equal(route.method, "GET");
  assert.equal(
    route.path,
    "/api/v1/documents/{documentId}/changed-since-visit",
  );
  const res = {
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    writeHead(status) {
      this.status = status;
    },
    end(body) {
      this.body = body;
    },
  };
  const req = {
    url,
    method: "GET",
    headers: { cookie: "__Host-atlas_session=s" },
    headersDistinct: { cookie: ["__Host-atlas_session=s"] },
  };
  return route
    .handler({
      req,
      res,
      params: { documentId: ID(1) },
      dependencies: {
        identity: { authenticate: async () => ({ id: ID(9) }) },
        viewStats: {
          forDocument() {},
          forDocuments() {},
          changedSinceVisit: service,
        },
      },
    })
    .then(
      () => ({ res }),
      (error) => ({ res, error }),
    );
}

test("the route passes the caller and at most one shown version; anything else is 400", async () => {
  const seen = [];
  const service = async (input) => {
    seen.push(input);
    return NOTHING;
  };
  const path = `/api/v1/documents/${ID(1)}/changed-since-visit`;
  await routeCall(`${path}?publicationId=${ID(4)}`, service);
  await routeCall(path, service);
  assert.deepEqual(seen, [
    {
      actor: { id: ID(9) },
      documentId: ID(1),
      publicationId: ID(4),
      revisionId: undefined,
    },
    {
      actor: { id: ID(9) },
      documentId: ID(1),
      publicationId: undefined,
      revisionId: undefined,
    },
  ]);
  for (const query of [
    `?publicationId=${ID(4)}&revisionId=${ID(5)}`,
    "?revisionId=nope",
    `?publicationId=${ID(4)}&publicationId=${ID(4)}`,
    "?window=30d",
  ]) {
    const { error } = await routeCall(`${path}${query}`, service);
    assert.equal(error?.status, 400, query);
  }
  assert.equal(seen.length, 2, "a refused query never reaches the service");
});

test("document_changed_since_visit takes a document and at most one version, and records no view", async () => {
  const calls = [];
  const [definition] = changedSinceVisitTools({
    tool: (d) => d,
    views: {
      changedSinceVisit: async (input) => {
        calls.push(input);
        return NOTHING;
      },
    },
  });
  assert.equal(definition.name, "document_changed_since_visit");
  assert.deepEqual(definition.required, ["documentId"]);
  assert.deepEqual(Object.keys(definition.properties), [
    "documentId",
    "publicationId",
    "revisionId",
  ]);
  await definition.run({
    actor: { id: ID(9) },
    args: { documentId: ID(1), revisionId: ID(5) },
  });
  assert.deepEqual(calls, [
    { actor: { id: ID(9) }, documentId: ID(1), revisionId: ID(5) },
  ]);
  // Not a read of the document: the view hook never records it.
  assert.equal(READ_TOOLS.includes("document_changed_since_visit"), false);
  assert.equal(
    viewedBy("document_changed_since_visit", { documentId: ID(1) }, NOTHING),
    null,
  );
  // Offered with the view services, read-only.
  const stub = {};
  const tools = createManagedTools({
    reads: stub,
    writes: stub,
    history: stub,
    deletions: stub,
    personal: stub,
    proposals: stub,
    moves: stub,
    references: stub,
    views: {
      forDocument: async () => ({}),
      changedSinceVisit: async () => ({}),
    },
  });
  const offered = tools.find((t) => t.name === "document_changed_since_visit");
  assert.ok(offered);
  assert.equal(offered.annotations?.readOnlyHint ?? true, true);
});

test("the MCP docs and the skill reference document the tool at contract 3.10.0", () => {
  const read = (path) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const mcp = read("docs/managed-mcp.md");
  // The current-contract line names the contract's tool version (DG-597:
  // derived, not pinned).
  const current = managedContract["x-managed-mcp"].serverInfo.version;
  assert.ok(
    mcp.includes(
      `The hosted tool contract is now \`${current}\`; \`${current}\` (`,
    ),
  );
  assert.ok(
    mcp.includes(
      "`5.0.0` (API contract 1.99.0, DG-596) is a breaking change: one formula language now serves charts, documents, stories and whiteboards",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.77.0` (API contract 1.97.0, DG-542) lets an assistant export a whiteboard",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.75.0` (API contract 1.96.0, DG-557) marks the history entries Atlas wrote itself",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.74.0` (API contract 1.95.0, DG-581) lets a document design decorate its closing band",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.73.0` (API contract 1.94.0, DG-542) lets an assistant copy a whiteboard",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.72.0` (API contract 1.93.0, DG-570) keeps an approved design draft out of the lists",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.71.0` (API contract 1.92.0, DG-549) lets an assistant give a theme its own font files",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.70.0` (API contract 1.91.0, DG-540) shows a whiteboard in a document",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.68.0` (API contract 1.89.0, DG-552) shows designs on real work",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.67.0` (API contract 1.88.0, DG-539) plays a whiteboard's walkthrough in a story",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.66.0` (API contract 1.86.0, DG-541) recovers and shares the parts of a whiteboard",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.65.0` (API contract 1.85.0, DG-551) moves a whole theme package",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.64.0` (API contract 1.84.0, DG-536) brings pasted notes and cropped pictures to a whiteboard.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.63.0` (API contract unchanged, DG-557) adds the chart form `scale`",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.62.0` (API contract 1.83.0, DG-548) starts designs empty or as a copy",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.61.0` (API contract unchanged, DG-557) adds three settings to a chart's `design`.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.60.0` (no API contract change, DG-538) lets an assistant make layouts on a whiteboard and fill their cells.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.59.0` (API contract unchanged, DG-557) draws the two chart forms",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.58.0` (API contract 1.82.0, DG-547) adds theme packages to `design`",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.57.0` (no API contract change, DG-535) lets an assistant draw and erase on a whiteboard.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.55.0` (no API contract change) lets an assistant manage charts and whiteboards with the tools the other assets use.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.54.0` (API contract 1.79.0, DG-574) lets a chart belong to a document, story or whiteboard.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.53.0` (API contract 1.78.0, DG-560) lets an assistant open a chart's picture itself",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.52.0` (API contract 1.77.0, DG-560) lets an assistant look at a chart and take its data.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.51.0` (API contract unchanged at 1.76.0, DG-545) adds whiteboard precision operations.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.49.0` (API contract 1.76.0, DG-558) gives a step of a chart `series`",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.48.0` (API contract unchanged at 1.75.0, DG-537) lets a whiteboard show a document's approved version.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.47.0` (API contract 1.75.0, DG-536) lets a whiteboard show uploaded pictures.",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.46.0` (API contract 1.74.0, DG-537) adds the `whiteboard` tool's typed operation `place`",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.45.0` (DG-546 follow-up, API contract unchanged at 1.73.0) leaves a story design inside a folder to a person",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.44.0` (DG-571, API contract unchanged at 1.73.0) adds optional print roles to a Basic document design",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.43.0` (DG-546, API contract unchanged at 1.73.0) adds `design` verbs `read`",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.42.0` (API contract unchanged at 1.73.0, DG-562) lets `chart` verb `write` take `operations`",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.41.0` (API contract 1.73.0, DG-534) adds the `whiteboard` tool's typed `write` operations",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.40.0` (API contract unchanged at 1.71.0, DG-561 and DG-562) widens the chart format",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.39.0` (API contract 1.71.0, DG-554) adds the same `::chart-asset{ref=ws/<id>}` directive to a story's slides",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.38.0` (API contract 1.70.0, DG-554) adds the `::chart-asset{ref=ws/<id>}` directive",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.37.0` (DG-554, API contract unchanged at 1.69.0) adds `chart` verb `contract` argument `part`",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.36.0` (API contract 1.69.0, DG-554) adds the opt-in `charts` group",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.35.0` (API contract 1.68.0, DG-533) adds the opt-in `whiteboards` group",
    ),
  );
  assert.ok(
    mcp.includes(
      "`4.34.0` (API contract 1.67.0) adds optional Basic print metrics",
    ),
  );
  assert.ok(
    mcp.includes(
      "`5.11.0` (API contract 1.108.0, DG-475) lets a story step drive an illustration's live figure",
    ),
  );
  assert.ok(mcp.includes("`4.32.0` (DG-525"));
  assert.ok(mcp.includes("`4.25.0` (DG-499"));
  assert.ok(mcp.includes("`4.21.0` (DG-504"));
  assert.ok(mcp.includes("`4.19.0` (DG-488"));
  assert.ok(mcp.includes("`4.18.0` (DG-487"));
  assert.ok(mcp.includes("`4.17.0` (DG-472"));
  assert.ok(mcp.includes("`4.16.0` (DG-477"));
  assert.ok(mcp.includes("`4.15.0` (DG-471"));
  assert.ok(mcp.includes("`4.14.0` (DG-469"));
  assert.ok(mcp.includes("`4.12.0` (DG-463 to DG-466"));
  assert.ok(mcp.includes("`4.13.0` (DG-467 and DG-468"));
  assert.ok(mcp.includes("`4.11.0` (DG-371"));
  assert.ok(mcp.includes("`4.10.0` (DG-343) adds arguments and answer fields"));
  assert.ok(mcp.includes("`4.9.0` (DG-333"));
  assert.ok(mcp.includes("`4.8.0` (DG-333) adds no tool"));
  assert.ok(mcp.includes("`4.7.0` (DG-388) adds two tools"));
  assert.ok(mcp.includes("`4.6.0` (DG-313) changes descriptions only"));
  assert.ok(mcp.includes("`4.5.0` (DG-383) adds one optional argument"));
  assert.ok(mcp.includes("`4.4.0` (DG-388) changes the coverage list only"));
  assert.ok(mcp.includes("`4.3.0` (DG-452) changes behaviour only"));
  assert.ok(mcp.includes("`4.2.0` (DG-335 E3, the last planned operations)"));
  assert.ok(mcp.includes("`3.21.0` (DG-335 design area) adds the `design`"));
  assert.ok(mcp.includes("`3.19.0` (DG-335 history) adds the `history`"));
  assert.ok(mcp.includes("`3.17.0` (DG-335) adds the `lock`"));
  assert.ok(mcp.includes("`3.16.0` (DG-386"));
  assert.ok(mcp.includes("`3.15.0` (DG-382"));
  assert.ok(mcp.includes("`3.13.0` (DG-411"));
  assert.ok(mcp.includes("`3.12.0` (DG-415"));
  assert.ok(mcp.includes("`3.11.0` (DG-165) adds the four Blocks tools"));
  assert.ok(
    mcp.includes(
      "`3.10.0` (RS-33 document reader: DG-379) adds the read-only tool `document_changed_since_visit",
    ),
  );
  assert.match(
    mcp,
    /^\| `document_changed_since_visit` +\| \*\*`documentId`\*\*/m,
  );
  assert.match(
    read("mcp/skills/atlas/references/documents.md"),
    /`document_changed_since_visit \{documentId, publicationId\?, revisionId\?\}` \(tool contract 3\.10\.0/,
  );
  assert.match(
    read("docs/managed-platform-contract.md"),
    /1\.11\.0 \(DG-379, RS-33 contract 3 section 4\) adds `getDocumentChangedSinceVisit`/,
  );
});
