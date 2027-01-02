/**
 * DG-542: whiteboard export without a database or a render service. The pure half
 * (src/spec/whiteboard-export.mjs: page tokens, the drawn box, the PNG size and its long-side
 * clamp), the checked input and the page address (server/managed/whiteboard-exports.mjs), then the
 * export service over fakes: what it pins and sends to the render service, when it records, and
 * the private link: who it opens for, how long, and that every refusal looks the same. The
 * records and the read check against PostgreSQL are in
 * scripts/integration/managed-whiteboard-export.test.mjs.
 *
 * Run: node --test scripts/tests/managed-whiteboard-export.test.mjs
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseCursorKeyring } from "../../server/managed/cursors.mjs";
import { commandAudit } from "../../server/managed/service-context.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import {
  WHITEBOARD_EXPORT_LINK_TTL_MS,
  WHITEBOARD_EXPORT_URL_MAX,
  boardExportPageUrl,
  createWhiteboardExports,
  whiteboardExportInput,
} from "../../server/managed/whiteboard-exports.mjs";
import {
  WHITEBOARD_EXPORT_LONG_SIDE,
  WHITEBOARD_EXPORT_MAX_PAGES,
  exportBox,
  exportPageBox,
  exportPageOfToken,
  exportPageToken,
  exportPngSize,
} from "../../src/spec/whiteboard-export.mjs";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

const { board } = loadWhiteboard(
  readFileSync(
    new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
    "utf8",
  ),
);
const TENANT = "11111111-1111-4111-8111-111111111111";
const BOARD = "22222222-2222-4222-8222-222222222222";
const REVISION = "33333333-3333-4333-8333-333333333333";
const PUBLICATION = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";
const ana = {
  id: "person-ana",
  objectId: "66666666-6666-4666-8666-666666666666",
};
const ben = {
  id: "person-ben",
  objectId: "77777777-7777-4777-8777-777777777777",
};
const keys = parseCursorKeyring(`k1:${randomBytes(32).toString("base64url")}`);

const refusal = (code, status) => (error) =>
  error?.code === code && (status === undefined || error.status === status);

test("a PDF page is named by its position on the version, and only a part that is there", () => {
  assert.equal(exportPageToken(board, { type: "frame", id: "f-ingest" }), "f0");
  assert.equal(exportPageToken(board, { type: "frame", id: "f-store" }), "f1");
  assert.equal(exportPageToken(board, { type: "step", id: "st-3" }), "s2");
  assert.equal(exportPageToken(board, { type: "frame", id: "st-1" }), null);
  assert.equal(exportPageToken(board, { type: "step", id: "f-ingest" }), null);
  assert.equal(exportPageToken(board, { type: "shape", id: "s-api" }), null);
  for (const page of [
    { type: "frame", id: "f-store" },
    { type: "step", id: "st-1" },
  ])
    assert.deepEqual(
      exportPageOfToken(board, exportPageToken(board, page)),
      page,
    );
  for (const token of ["f2", "s3", "f01", "x0", "f", "f10000", "", null])
    assert.equal(exportPageOfToken(board, token), null, String(token));
  assert.deepEqual(exportPageBox(board, { type: "frame", id: "f-ingest" }), {
    x: -200,
    y: -100,
    w: 760,
    h: 520,
  });
  assert.ok(exportPageBox(board, { type: "step", id: "st-3" }));
  assert.equal(exportPageBox(board, { type: "step", id: "st-9" }), null);
});

test("the drawn box keeps two decimals and at least one unit; the PNG long side stays at 8,192", () => {
  assert.deepEqual(exportBox({ x: 1.234, y: -0.004, w: 0.2, h: 10.005 }), {
    x: 1.23,
    y: 0,
    w: 1,
    h: 10.01,
  });
  assert.deepEqual(exportPngSize({ w: 760, h: 520 }, 2), {
    width: 1520,
    height: 1040,
  });
  // Too long at this scale: smaller as a whole, not refused.
  assert.deepEqual(exportPngSize({ w: 10000, h: 100 }, 2), {
    width: WHITEBOARD_EXPORT_LONG_SIDE,
    height: 82,
  });
  assert.deepEqual(exportPngSize({ w: 1, h: 100000 }, 3), {
    width: 1,
    height: WHITEBOARD_EXPORT_LONG_SIDE,
  });
});

test("an export's input is checked before anything is read", () => {
  assert.deepEqual(
    whiteboardExportInput({
      format: "png",
      theme: "dark",
      scale: 2,
      scope: { type: "frame", id: "f-ingest" },
    }),
    {
      format: "png",
      theme: "dark",
      scale: 2,
      scope: { type: "frame", id: "f-ingest" },
    },
  );
  assert.deepEqual(
    whiteboardExportInput({
      format: "pdf",
      theme: "light",
      pages: [{ step: "st-1" }, { frame: "f-store" }],
    }).pages,
    [
      { type: "step", id: "st-1" },
      { type: "frame", id: "f-store" },
    ],
  );
  const png = {
    format: "png",
    theme: "light",
    scale: 1,
    scope: { type: "board" },
  };
  const pdf = { format: "pdf", theme: "light", pages: [{ frame: "f-ingest" }] };
  for (const bad of [
    { ...png, format: "svg" },
    { ...png, theme: "sepia" },
    { ...png, scale: 4 },
    { ...png, scale: undefined },
    { ...png, scope: undefined },
    { ...png, scope: { type: "frame" } },
    { ...png, pages: [] },
    { ...pdf, scope: { type: "board" } },
    { ...pdf, scale: 1 },
    { ...pdf, pages: [] },
    { ...pdf, pages: "f0" },
    { ...pdf, pages: [{ frame: 1 }] },
    { ...pdf, pages: [{ shape: "s-api" }] },
    { ...pdf, pages: [{ frame: "f-ingest", step: "st-1" }] },
    { ...pdf, pages: [null] },
  ])
    assert.throws(
      () => whiteboardExportInput(bad),
      refusal("invalid-request", 400),
      JSON.stringify(bad),
    );
  assert.throws(
    () =>
      whiteboardExportInput({
        ...pdf,
        pages: Array.from({ length: WHITEBOARD_EXPORT_MAX_PAGES + 1 }, () => ({
          frame: "f-ingest",
        })),
      }),
    refusal("too-many-pages", 422),
  );
});

test("the page address names one version, the theme and what to draw, within its length", () => {
  assert.equal(
    boardExportPageUrl(BOARD, {
      revisionId: REVISION,
      theme: "dark",
      png: {
        box: { x: -200, y: -100.5, w: 760, h: 520 },
        width: 1520,
        height: 1041,
      },
    }),
    `/#board-export/${BOARD}&revision=${REVISION}&theme=dark&png=-200,-100.5,760,520&size=1520x1041`,
  );
  assert.equal(
    boardExportPageUrl(BOARD, {
      revisionId: null,
      publicationId: PUBLICATION,
      theme: "light",
      pages: ["s0", "f1"],
    }),
    `/#board-export/${BOARD}&publication=${PUBLICATION}&theme=light&pdf=s0,f1`,
  );
  const longest = boardExportPageUrl(BOARD, {
    revisionId: REVISION,
    theme: "light",
    pages: Array.from(
      { length: WHITEBOARD_EXPORT_MAX_PAGES },
      (_, at) => `s${at + 9970}`,
    ),
  });
  assert.ok(longest && longest.length <= WHITEBOARD_EXPORT_URL_MAX);
  assert.equal(
    boardExportPageUrl("x".repeat(WHITEBOARD_EXPORT_URL_MAX), {
      revisionId: REVISION,
      theme: "light",
      pages: ["f0"],
    }),
    null,
  );
});

/** The export service over fakes; `state` changes what the fakes answer. */
function service({
  configured = true,
  publicationId = null,
  drawn,
  keptBytes,
  recording,
  content = board,
} = {}) {
  const state = {
    readable: true,
    publication: publicationId,
    kind: "whiteboard",
  };
  const jobs = [];
  const recorded = [];
  const logged = [];
  let now = Date.parse("2026-12-18T10:00:00Z");
  const exports = createWhiteboardExports({
    exports: {
      configured,
      async whiteboard(job) {
        jobs.push(job);
        if (drawn) return drawn(job);
        if (job.kind === "pdf")
          return {
            pdf: Buffer.from("%PDF"),
            pageCount: job.pageUrl.split("pdf=")[1].split(",").length,
          };
        const [width, height] = job.pageUrl
          .split("size=")[1]
          .split("x")
          .map(Number);
        return { png: Buffer.from("PNG"), width, height };
      },
    },
    scopes: {
      async version({ documentId }) {
        if (!state.readable) throw new StoreError("not-found");
        return {
          documentId,
          revisionId: REVISION,
          publicationId: state.publication,
          title: "Ingest review",
          board: content,
        };
      },
    },
    records: {
      async recordWhiteboardExport(entry) {
        // As the real records do: no request ID, no record.
        commandAudit(entry.actor, "export.record", entry.requestId);
        recorded.push(entry);
        recording?.(entry);
        return {
          id: `record-${recorded.length}`,
          documentId: entry.documentId,
        };
      },
    },
    reads: {
      async getDocument() {
        if (!state.readable) throw new StoreError("not-found");
        return { value: { kind: state.kind } };
      },
      async getRevision({ revisionId }) {
        if (revisionId !== REVISION) throw new StoreError("not-found");
        return { id: revisionId };
      },
    },
    proposals: {
      async getPublishedDocument() {
        if (!state.readable) throw new StoreError("not-found");
        return {
          document: { kind: state.kind },
          publication: { id: state.publication },
        };
      },
    },
    keys,
    tenantId: TENANT,
    origin: "https://atlas.example",
    logger: (entry) => logged.push(entry),
    clock: () => now,
    ...(keptBytes === undefined ? {} : { keptBytes }),
  });
  return {
    exports,
    state,
    jobs,
    recorded,
    logged,
    later: (ms) => {
      now += ms;
    },
  };
}

const PNG = {
  actor: ana,
  documentId: BOARD,
  format: "png",
  theme: "light",
  scale: 2,
  scope: { type: "frame", id: "f-ingest" },
  requestId: "request-png",
};
const PDF = {
  actor: ana,
  documentId: BOARD,
  format: "pdf",
  theme: "dark",
  pages: [{ step: "st-1" }, { frame: "f-store" }],
  requestId: "request-pdf",
};

test("a PNG pins the version read, draws its box at its size, then records", async () => {
  const { exports, jobs, recorded } = service();
  const result = await exports.export(PNG);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].revisionId, REVISION);
  assert.equal(jobs[0].publicationId, undefined);
  assert.equal(jobs[0].kind, "png");
  assert.equal(
    jobs[0].pageUrl,
    `/#board-export/${BOARD}&revision=${REVISION}&theme=light&png=-200,-100,760,520&size=1520x1040`,
  );
  assert.equal(jobs[0].width, 1520);
  assert.deepEqual(recorded, [
    {
      actor: ana,
      documentId: BOARD,
      revisionId: REVISION,
      publicationId: undefined,
      format: "png",
      requestId: "request-png",
    },
  ]);
  assert.equal(result.contentType, "image/png");
  assert.equal(result.filename, "ingest-review.png");
  assert.deepEqual([result.width, result.height], [1520, 1040]);
  assert.deepEqual(result.box, { x: -200, y: -100, w: 760, h: 520 });
  assert.equal(result.publicationId, null);
});

test("DG-593: an export says when the board holds a placed item, which is drawn empty", async () => {
  const whole = { ...PNG, scope: { type: "board" } };
  const drawn = async (content) =>
    await service({ content }).exports.export(whole);
  // The shared fixture holds a placed document.
  assert.equal((await drawn(board)).placed, true);
  const picture = {
    ...board,
    objects: [{ id: "im1", type: "image", box: { x: 0, y: 0, w: 10, h: 10 } }],
  };
  assert.equal((await drawn(picture)).placed, true);
  const drawnAll = {
    ...board,
    objects: board.objects.filter((object) => object.type !== "placement"),
  };
  assert.ok(!("placed" in (await drawn(drawnAll))));
});

test("a PDF read through a publication pins the publication and keeps the page order", async () => {
  const { exports, jobs, recorded } = service({ publicationId: PUBLICATION });
  const result = await exports.export(PDF);
  assert.equal(jobs[0].publicationId, PUBLICATION);
  assert.equal(jobs[0].revisionId, undefined);
  assert.match(jobs[0].pageUrl, /&publication=4{8}-.*&theme=dark&pdf=s0,f1$/);
  assert.equal(jobs[0].width, undefined);
  assert.equal(recorded[0].publicationId, PUBLICATION);
  assert.equal(result.contentType, "application/pdf");
  assert.equal(result.pageCount, 2);
  assert.deepEqual(result.pages, [{ step: "st-1" }, { frame: "f-store" }]);
});

test("nothing is drawn or recorded without a render service, for a missing part or a wrong drawing", async () => {
  const off = service({ configured: false });
  await assert.rejects(
    off.exports.export(PNG),
    refusal("render-unavailable", 503),
  );
  assert.equal(off.exports.configured, false);
  assert.equal(off.jobs.length + off.recorded.length, 0);

  const missing = service();
  await assert.rejects(
    missing.exports.export({ ...PNG, scope: { type: "frame", id: "f-gone" } }),
    refusal("target-missing", 422),
  );
  await assert.rejects(
    missing.exports.export({
      ...PDF,
      pages: [{ step: "st-1" }, { step: "st-9" }],
    }),
    refusal("target-missing", 422),
  );
  await assert.rejects(
    missing.exports.export({ ...PNG, documentId: "not-a-board" }),
    refusal("not-found"),
  );
  assert.equal(missing.jobs.length + missing.recorded.length, 0);

  const wrong = service({
    drawn: () => ({ png: Buffer.from("PNG"), width: 10, height: 10 }),
  });
  await assert.rejects(
    wrong.exports.export(PNG),
    refusal("render-failed", 500),
  );
  assert.equal(wrong.jobs.length, 1);
  assert.equal(
    wrong.recorded.length,
    0,
    "no record of a drawing not handed out",
  );
});

test("a link answers the kept file to the same person on the same board for five minutes", async () => {
  const { exports, later } = service();
  assert.equal(exports.linked, true);
  const link = await exports.link(PNG);
  assert.equal(link.file, undefined, "the answer carries no file");
  assert.equal(link.recordId, "record-1");
  assert.equal(link.placed, true, "the board holds a placed item");
  const url = new URL(link.url);
  assert.equal(url.origin, "https://atlas.example");
  assert.equal(url.pathname, `/api/v1/documents/${BOARD}/whiteboard-export`);
  const token = url.searchParams.get("token");
  assert.equal(
    Date.parse(link.expiresAt) - Date.parse("2026-12-18T10:00:00Z"),
    WHITEBOARD_EXPORT_LINK_TTL_MS,
  );
  const served = await exports.serve({ actor: ana, documentId: BOARD, token });
  assert.deepEqual(served, {
    file: Buffer.from("PNG"),
    contentType: "image/png",
    filename: "ingest-review.png",
  });
  later(WHITEBOARD_EXPORT_LINK_TTL_MS - 1);
  await exports.serve({ actor: ana, documentId: BOARD.toUpperCase(), token });
});

test("every refused link is the same not-found; only the log says why", async () => {
  const run = service();
  const { exports, state, logged, later } = run;
  const { url } = await exports.link(PNG);
  const token = new URL(url).searchParams.get("token");
  const refused = async (input, reason) => {
    logged.length = 0;
    await assert.rejects(
      exports.serve({ actor: ana, documentId: BOARD, token, ...input }),
      refusal("not-found", 404),
      reason,
    );
    assert.deepEqual(
      logged.filter(
        (entry) => entry.event === "whiteboard-export-link-refused",
      ),
      [{ event: "whiteboard-export-link-refused", reason }],
    );
  };
  await refused({ actor: ben }, "unopened");
  await refused({ actor: { ...ana, id: "person-other" } }, "other-person");
  await refused({ documentId: OTHER }, "other-board");
  await refused({ token: `${token.slice(0, -2)}AA` }, "unopened");
  await refused({ token: "x".repeat(2049) }, "malformed");
  await refused({ token: "" }, "malformed");
  state.kind = "story";
  await refused({}, "not-a-whiteboard");
  state.kind = "whiteboard";
  state.readable = false;
  await refused({}, "read-refused");
  state.readable = true;
  later(WHITEBOARD_EXPORT_LINK_TTL_MS);
  await refused({}, "expired");
});

test("a link to a publication stops when the board publishes again", async () => {
  const { exports, state, logged } = service({ publicationId: PUBLICATION });
  const { url } = await exports.link(PDF);
  const token = new URL(url).searchParams.get("token");
  const served = await exports.serve({ actor: ana, documentId: BOARD, token });
  assert.equal(served.contentType, "application/pdf");
  assert.equal(served.filename, "ingest-review.pdf");
  state.publication = OTHER;
  await assert.rejects(
    exports.serve({ actor: ana, documentId: BOARD, token }),
    refusal("not-found", 404),
  );
  assert.equal(logged.at(-1).reason, "other-publication");
});

test("a file too large to keep answers no link, and without keys there are no links", async () => {
  const { exports } = service({ keptBytes: 2 });
  const answer = await exports.link(PNG);
  assert.equal(answer.url, null);
  assert.equal(answer.expiresAt, null);
  assert.equal(answer.recordId, "record-1");

  const unlinked = createWhiteboardExports({
    exports: { configured: true, whiteboard: async () => ({}) },
    scopes: { version: async () => ({}) },
    records: { recordWhiteboardExport: async () => ({}) },
  });
  assert.equal(unlinked.linked, false);
  await assert.rejects(unlinked.link(PNG), refusal("render-unavailable", 503));
  await assert.rejects(
    unlinked.serve({ actor: ana, documentId: BOARD, token: "t" }),
    refusal("not-found", 404),
  );
});

test("a cancelled export draws nothing; cancelled while recording, it keeps no file", async () => {
  const early = service();
  await assert.rejects(
    early.exports.link({ ...PNG, signal: AbortSignal.abort() }),
    refusal("render-cancelled", 503),
  );
  assert.equal(early.jobs.length + early.recorded.length, 0);

  // Room for one kept file: a second one would push the first out.
  let during;
  const late = service({ keptBytes: 3, recording: () => during?.abort() });
  const first = await late.exports.link(PNG);
  during = new AbortController();
  await assert.rejects(
    late.exports.link({ ...PNG, signal: during.signal }),
    refusal("render-cancelled", 503),
  );
  assert.equal(late.recorded.length, 2, "the write that began is not cut");
  const token = new URL(first.url).searchParams.get("token");
  const served = await late.exports.serve({
    actor: ana,
    documentId: BOARD,
    token,
  });
  assert.equal(served.file.toString(), "PNG");
});
