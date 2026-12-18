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
  // 1.12.0 (DG-370) added the manifest's derived link go-tos after this read,
  // 1.13.0 (DG-165) the references answer's diagram view blocks, 1.14.0 (DG-386) the stamp.
  // 1.15.0 (DG-388) the file import routes.
  // 1.16.0 (DG-388) the imported document's source file download.
  // 1.17.0 (DG-333) the MCP skill list and skill download.
  // 1.18.0 (DG-333) every skill at once as one zip (the bundle).
  // 1.19.0 (DG-224) a story's ::slide in its references.
  // 1.20.0 (DG-343) the named rule on a refusal's error body; 1.21.0 (DG-371) a scene's and the story default's autoplay duration.
  // 1.22.0 (DG-389) the release (version, build, commit) of GET /api/version.
  // 1.23.0 (DG-469) the stale pins of the references answer and of a review.
  // 1.24.0 (DG-403) email off: the invitation email's not-sent answer, the fix notice's email off, the announcement 409.
  // 1.25.0 (DG-397) the Better Auth adapter's sign-in, engine sign-out and bridge routes.
  // 1.26.0 (DG-397 B1) sign-in with Google (start, callback) and the adapter's error answer.
  // 1.27.0 (DG-397 B1b) passkey: sign-in (options, verify) and the owner's registration (options, verify).
  // 1.28.0 (DG-477) a folder's listDocuments and listLibrary pages A to Z by title.
  // 1.29.0 (DG-397 B2) the Better Auth sign-in methods route, the error finish as a 303,
  // the fixed {} sign-in answers and 403 for a refused passkey registration.
  // 1.30.0 (DG-397 B3) invitations by email address (listEmailInvitations, inviteEmail,
  // cancelEmailInvitation) and the bridge's 400 for a duplicated cookie.
  // 1.31.0 (DG-113) the old local paths' inventory is x-operation-inventory, no longer
  // x-local-operation-inventory.
  // 1.32.0 (DG-403) the external scheduler trigger runDueJobs, mounted and
  // excluded from MCP (owner 2026-11-30).
  // 1.33.0 (DG-399, landed after 1.40.0) the single sign-on start and OIDC callback routes,
  // inside the auth MCP exclusion.
  // 1.40.0 (DG-401) the setup wizard routes (exchangeSetupToken, getSetupState,
  // putSetupOrganization), mounted and excluded from MCP (owner 2026-11-30).
  // 1.34.0 (DG-487, landed after 1.40.0) listMyRecent, the person's recent work, and
  // its MCP verb activity recent.
  // 1.41.0 (DG-401 slice B) the setup wizard's sign-in and mail tests and saves
  // (startSetupSignInTest, putSetupSignIn, testSetupMail, putSetupMail).
  // 1.36.0 (DG-398, landed after 1.41.0) the invitation accept route, the
  // password reset pair and the methods answer's passwordReset, inside the
  // auth MCP exclusion, and the invitation create answer's delivery and link.
  // 1.42.0 is DG-399 B1's. 1.43.0 (DG-401 slice C1) finishing setup
  // (completeSetup) and the tested administrator in the setup state.
  // 1.44.0 (DG-488, landed after 1.40.0) the Home reads listNeeds, listSince and
  // markHomeSeen; markHomeSeen excluded from MCP (family home-mark, owner 2026-11-30).
  // 1.45.0 (DG-480, landed after DG-488's 1.44.0; 1.33.0 became DG-399 A's)
  // the ranked search answer: stage, counts, timeline, tagCounts, evidence.
  // 1.46.0 (DG-401 slice C2) the setup test's callback returns to /setup;
  // 1.47.0 (DG-504 milestone 1) the optional Idempotency-Key of the three
  // email writes; 1.48.0 (DG-399 B2) the methods answer names sso, and
  // inviteEmail answers 409 email-invitations-off under single sign-on
  // without Google.
  // 1.49.0 (DG-401) email and password name the first administrator.
  // 1.50.0 (DG-504 milestone 2) the optional Idempotency-Key of the five creates.
  // 1.51.0 (DG-508) the sharing summary on listed folders and documents.
  // 1.52.0 (DG-507) the people list carries the stored sign-in address.
  // 1.53.0 (DG-506) inherited grants and General access.
  // 1.54.0 (DG-399) the sign-in settings routes; the methods answer names the protocol.
  // 1.55.0 (DG-509) the methods answer says whether email and password are
  // offered to everyone.
  // 1.56.0 (DG-499) the audit record export.
  // 1.57.0 (DG-400 S0) reserves the SCIM provisioning token scheme and models.
  // 1.58.0 (DG-502) the Home row details.
  // 1.59.0 (DG-493) getMyPins and setMyPins.
  // 1.60.0 (DG-515) the reference search's target.
  // 1.61.0 (DG-495) the Home read listMyPublished; excluded from MCP (family home-published).
  // 1.62.0 (DG-522) the version answer names the edition; no new operation.
  // 1.63.0 (DG-514) find's timeline counted before the range, per kind.
  // 1.64.0 (DG-494) the Home featured publications and announcement.
  // 1.65.0 (DG-486) comment hits carry the ladder's stage, marked ranges, part, thread link and folder.
  // 1.72.0 (DG-534) the save's optional Idempotency-Key.
  // 1.73.0 (DG-534) a whiteboard revision's highestRetiredIds,
  // 1.74.0 (DG-537) the placement states of a whiteboard,
  // 1.75.0 (DG-536) the pictures a whiteboard owns.
  // 1.76.0 (DG-558) the story scene type chart.
  // 1.77.0 (DG-560) the picture link of a chart (getChartRenderImage).
  // 1.78.0 (DG-560) that link opens with a personal API key too.
  // 1.79.0 (DG-574) charts that belong to a document, story or whiteboard.
  // 1.80.0 (DG-579) the browser's first workspace visit.
  // 1.81.0 (DG-537) the asset search finds whiteboards.
  // 1.82.0 (DG-547) theme packages.
  // 1.83.0 (DG-548) designs and packages started empty or as a separate copy.
  // 1.84.0 (DG-536) a Media picture imported from a link.
  // 1.85.0 (DG-551) a theme package's files over a link, a new design in an open package draft.
  // 1.86.0 (DG-541) a whiteboard's comment anchors, Used in for one part, links to a place.
  // 1.87.0 (DG-552) what a design proposal looks like, for who decides on it (getDesignPreview).
  // 1.88.0 (DG-539) a story's whiteboard scene pins its board.
  // 1.89.0 (DG-552) a design draft's preview and its chosen samples (getDesignDraftPreview).
  // 1.90.0 (DG-552 V4) a personal API key opens a draft's preview pictures (owner 2026-12-18).
  // 1.91.0 (DG-540) a document shows a whiteboard by ::whiteboard.
  // 1.92.0 (DG-549) a theme's own font files (uploadThemeFont, getThemeFont).
  // 1.93.0 (DG-570) an approved design draft leaves the lists; an open proposal keeps its draft out of the Trash.
  // 1.94.0 (DG-542) copying a whiteboard (copyWhiteboard).
  // 1.95.0 (DG-581) a document design zone takes on: closing, the closing band.
  // 1.96.0 (DG-557) a history entry that Atlas wrote itself says so.
  // 1.97.0 (DG-542) exporting a whiteboard as a PNG or PDF (createWhiteboardExport, getWhiteboardExport).
  assert.equal(managedContract.info.version, "1.97.0");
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
  // DG-165 moved the current contract to 3.11.0, DG-415 to 3.12.0, DG-411 to 3.13.0
  // DG-429 to 3.14.0, DG-382 to 3.15.0, DG-386 to 3.16.0, DG-335 to 3.17.0, DG-358 to 3.18.0, DG-335 history to 3.19.0, DG-335 media to 3.20.0, DG-335 design to 3.21.0, DG-227 story facade to 4.0.0 and DG-335 comment, proposal, access, activity and trash to 4.1.0, DG-335 E3 (project, product, media stage and promote, story readiness and import-template) to 4.2.0, DG-452 (Media changes in Public need editLive) to 4.3.0, DG-388 (file import planned under DG-453) to 4.4.0, DG-383 (approval title) to 4.5.0, DG-313 (picture descriptions) to 4.6.0, DG-388 (file import tools) to 4.7.0, DG-333 (description contract) to 4.8.0, DG-333 (the skill package through guide) to 4.9.0, DG-343 (client answers, generic retry keys) to 4.10.0, DG-371 (scene durations) to 4.11.0, DG-463 to DG-466 (story template schema, fit=region, render budget) to 4.12.0, DG-467 to 4.13.0, DG-469 (document_write repin) to 4.14.0, DG-471 (illustration line profile) to 4.15.0, DG-477 (folder listings by title) to 4.16.0, DG-472 (figure models in the illustration build tools) to 4.17.0, DG-487 (activity verb recent) to 4.18.0, DG-488 (inbox needs and since) to 4.19.0, DG-481 (find search ranked) to 4.20.0, DG-504 (service retry keys) to 4.21.0, DG-508 (listing sharing summary) to 4.22.0, DG-506 (inherited access and General access) to 4.24.0, DG-499 (admin_audit_list) to 4.25.0, DG-502 (Home row details) to 4.26.0, DG-493 (inbox pins and set-pins) to 4.27.0, DG-515 (find reference target) to 4.28.0, DG-514 (find's timeline counted before the range, per kind) to 4.29.0, DG-486 (find comments) to 4.31.0, DG-533 (whiteboards) to 4.35.0, DG-554 (charts on story slides) to 4.39.0, DG-562 (combined charts) to 4.40.0, DG-534 (whiteboard editing) to 4.41.0, DG-546 (design read and write) to 4.43.0, DG-571 (print roles) to 4.44.0, a story design in a folder (a person publishes it) to 4.45.0, DG-537 (content on a whiteboard) to 4.46.0, DG-536 (images on a whiteboard) to 4.47.0, DG-537 (the version a placement shows) to 4.48.0; 3.10.0 stays in the history.
  assert.ok(
    mcp.includes(
      "The hosted tool contract is now `4.77.0`; `4.77.0` (API contract 1.97.0, DG-542) lets an assistant export a whiteboard",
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
