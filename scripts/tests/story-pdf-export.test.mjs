/**
 * DG-226 (owner decision 2026-11-20): what the hosted app's story PDF export sends and does
 * (src/story-player/export/story-pdf.ts), with fake dependencies: the routes listed main route
 * first, the version taken from the view the person reads, the request body naming the route
 * only when it is not the main route and the revision only for a draft, one toast from
 * "Preparing" to the saved file or the reason, one export at a time per story, and the real
 * client's request (path, body, file name from the server's header).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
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
const {
  downloadStoryPdf,
  STORY_PDF_LABELS,
  storyPdfRequest,
  storyPdfRoutes,
  storyPdfVersion,
} = await load("src/story-player/export/story-pdf.ts");
const { createManagedClient, pdfFileName } = await load(
  "src/managed/client.ts",
);

const STORY = "11111111-1111-4111-8111-111111111111";
const REVISION = "22222222-2222-4222-8222-222222222222";

test("routes: the main route first, named; others in the story's order", () => {
  const routes = storyPdfRoutes({
    routes: [
      { id: "rt-short", title: "Short tour", stops: [] },
      { id: "rt-default", title: "", default: true, stops: [] },
      { id: "rt-blank", title: "  ", stops: [] },
    ],
  });
  assert.deepEqual(routes, [
    { id: "rt-default", main: true, title: STORY_PDF_LABELS.mainRoute },
    { id: "rt-short", main: false, title: "Short tour" },
    { id: "rt-blank", main: false, title: STORY_PDF_LABELS.untitled },
  ]);
});

test("version: the published story, the head revision, or not exportable", () => {
  assert.deepEqual(storyPdfVersion("publication-live", REVISION), {
    kind: "publication",
  });
  assert.deepEqual(storyPdfVersion("revision-live", REVISION), {
    kind: "draft",
    revisionId: REVISION,
  });
  assert.deepEqual(storyPdfVersion("revision-live", undefined), {
    kind: "unsupported",
  });
  assert.deepEqual(storyPdfVersion("publication-approved", REVISION), {
    kind: "unsupported",
  });
  assert.deepEqual(storyPdfVersion("revision-pinned", REVISION), {
    kind: "unsupported",
  });
});

test("request: the route only when it is not the main route; the revision only for a draft", () => {
  const publication = { kind: "publication" };
  const draft = { kind: "draft", revisionId: REVISION };
  assert.deepEqual(
    storyPdfRequest(publication, { id: "rt-default", main: true }),
    {},
  );
  assert.deepEqual(
    storyPdfRequest(publication, { id: "rt-short", main: false }),
    { route: "rt-short" },
  );
  assert.deepEqual(storyPdfRequest(draft, { id: "rt-short", main: false }), {
    route: "rt-short",
    revisionId: REVISION,
  });
  assert.deepEqual(storyPdfRequest(draft, { id: "rt-default", main: true }), {
    revisionId: REVISION,
  });
});

function fakeDeps({ fail = null, hold = null } = {}) {
  const log = [];
  return {
    log,
    deps: {
      client: {
        async createStoryPdf(storyId, input) {
          log.push(["request", storyId, input]);
          if (hold) await hold;
          if (fail) throw fail;
          return { blob: new Blob(["%PDF"]), filename: "story.pdf" };
        },
      },
      saveBlob: (blob, name) => log.push(["save", name, blob.size]),
      toast: {
        loading: (message) => {
          log.push(["loading", message]);
          return 7;
        },
        success: (message, options) => log.push(["success", message, options]),
        error: (message, options) => log.push(["error", message, options]),
      },
      message: (error) => `said: ${error.message}`,
    },
  };
}

test("download: one toast from preparing to saved, the file handed over", async () => {
  const { deps, log } = fakeDeps();
  const outcome = await downloadStoryPdf(
    STORY,
    { kind: "draft", revisionId: REVISION },
    { id: "rt-short", main: false },
    deps,
  );
  assert.equal(outcome, "saved");
  assert.deepEqual(log, [
    ["loading", STORY_PDF_LABELS.exporting],
    ["request", STORY, { route: "rt-short", revisionId: REVISION }],
    ["save", "story.pdf", 4],
    ["success", STORY_PDF_LABELS.saved("story.pdf"), { id: 7 }],
  ]);
});

test("download: a refusal replaces the toast with its reason and saves nothing", async () => {
  const { deps, log } = fakeDeps({ fail: new Error("no such route") });
  const outcome = await downloadStoryPdf(
    STORY,
    { kind: "publication" },
    { id: "rt-gone", main: false },
    deps,
  );
  assert.equal(outcome, "failed");
  assert.equal(
    log.some(([kind]) => kind === "save"),
    false,
  );
  assert.deepEqual(log.at(-1), [
    "error",
    STORY_PDF_LABELS.failed,
    { id: 7, description: "said: no such route" },
  ]);
});

test("download: a second press while the first runs sends nothing; an unsupported version sends nothing", async () => {
  let release;
  const hold = new Promise((resolve) => (release = resolve));
  const { deps, log } = fakeDeps({ hold });
  const first = downloadStoryPdf(
    STORY,
    { kind: "publication" },
    { id: "rt-default", main: true },
    deps,
  );
  const second = await downloadStoryPdf(
    STORY,
    { kind: "publication" },
    { id: "rt-short", main: false },
    deps,
  );
  assert.equal(second, "busy");
  release();
  assert.equal(await first, "saved");
  assert.equal(log.filter(([kind]) => kind === "request").length, 1);
  // Once the first is done, the story can be exported again.
  assert.equal(
    await downloadStoryPdf(
      STORY,
      { kind: "publication" },
      { id: "rt-short", main: false },
      deps,
    ),
    "saved",
  );

  const other = fakeDeps();
  assert.equal(
    await downloadStoryPdf(
      STORY,
      { kind: "unsupported" },
      { id: "rt-default", main: true },
      other.deps,
    ),
    "unsupported",
  );
  assert.equal(
    other.log.some(([kind]) => kind === "request"),
    false,
  );
});

test("client: POST /stories/{id}/pdf with the route and revision, the server's file name", async () => {
  const sent = [];
  const fetcher = async (url, init = {}) => {
    if (String(url).endsWith("/api/auth/csrf"))
      return new Response(JSON.stringify({ token: "t".repeat(40) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    sent.push({
      url: String(url),
      method: init.method,
      body: JSON.parse(init.body),
    });
    return new Response(new Uint8Array([37, 80, 68, 70]), {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": 'attachment; filename="Platform tour.pdf"',
      },
    });
  };
  const client = createManagedClient(fetcher);
  const pdf = await client.createStoryPdf(STORY, {
    route: "rt-short",
    revisionId: REVISION,
  });
  assert.equal(pdf.filename, "Platform tour.pdf");
  assert.equal(pdf.blob.size, 4);
  await client.createStoryPdf(STORY);
  assert.deepEqual(sent, [
    {
      url: `/api/v1/stories/${STORY}/pdf`,
      method: "POST",
      body: {
        acknowledgeUngoverned: true,
        route: "rt-short",
        revisionId: REVISION,
      },
    },
    {
      url: `/api/v1/stories/${STORY}/pdf`,
      method: "POST",
      body: { acknowledgeUngoverned: true },
    },
  ]);
  assert.equal(pdfFileName(null), "story.pdf");
  assert.equal(pdfFileName('attachment; filename="../x.pdf"'), "story.pdf");
  assert.equal(pdfFileName('attachment; filename="notes.txt"'), "story.pdf");
});
