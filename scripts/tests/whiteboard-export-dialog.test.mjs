/**
 * DG-542 (slice B2): what the "Export whiteboard" dialog offers and sends
 * (src/whiteboard/export/board-export.ts), with fake dependencies:
 *
 * - the PDF's choices are the board's frames, then its steps, in board order, titled as the
 *   exported page titles them;
 * - a selection is sent as the rectangle its objects fill, a frame by its id, the whole board as
 *   the board; a PDF names its pages in the order the person arranged them;
 * - nothing chosen and more than 30 pages each have their sentence;
 * - a page moves by drag or Alt+arrow (`movePage`);
 * - the outcome: saved (file handed over, "Export ready"), cancelled (nothing said), or failed
 *   with the sentence for a changed access, a server without a render service, a busy service,
 *   a page that left the board, or anything else;
 * - the real client's request: path, body and the server's file name.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  BOARD_EXPORT_LABELS: L,
  boardExportChoices,
  boardExportFailure,
  movePage,
  pdfPagesProblem,
  pdfRequest,
  pngRequest,
  pngTargetBox,
  runBoardExport,
  selectionBox,
} = await load("src/whiteboard/export/board-export.ts");
const { sceneOfText } = await load("src/whiteboard/scene.ts");
const { createManagedClient, ManagedApiError, whiteboardExportFileName } =
  await load("src/managed/client.ts");

const BOARD = "11111111-1111-4111-8111-111111111111";
const small = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const scene = (() => {
  const result = sceneOfText(small);
  assert.ok(result.ok);
  return result.scene;
})();

test("choices: the frames, then the steps, in board order, titled as their pages", () => {
  const choices = boardExportChoices(scene);
  assert.deepEqual(
    choices.map((c) => [c.token, c.type, c.id, c.title]),
    [
      ["f0", "frame", "f-ingest", "Ingest path"],
      ["f1", "frame", "f-store", "Storage"],
      ["s0", "step", "st-1", "Where requests enter"],
      ...choices.slice(3).map((c) => [c.token, "step", c.id, c.title]),
    ],
  );
  assert.equal(choices.filter((c) => c.type === "step").length, 3);
  assert.deepEqual(choices[0].box, { x: -200, y: -100, w: 760, h: 520 });
  assert.equal(choices[2].caption, "The ingest API takes every write.");
  assert.deepEqual(boardExportChoices({ ...scene, board: undefined }), []);
});

test("png: a selection goes as the rectangle its objects fill, a frame by id, the board as the board", () => {
  const box = selectionBox(scene, ["n1", "s-api"]);
  // n1 {-160,-40,160,160} and s-api {80,40,200,120}.
  assert.deepEqual(box, { x: -160, y: -40, w: 440, h: 200 });
  assert.equal(selectionBox(scene, ["nothing-here"]), null);
  assert.deepEqual(pngRequest({ kind: "selection", box }, "dark", 3), {
    format: "png",
    theme: "dark",
    scale: 3,
    scope: { type: "rect", rect: box },
  });
  assert.deepEqual(pngRequest({ kind: "frame", id: "f-ingest" }, "light", 2), {
    format: "png",
    theme: "light",
    scale: 2,
    scope: { type: "frame", id: "f-ingest" },
  });
  assert.deepEqual(pngRequest({ kind: "board" }, "light", 1).scope, {
    type: "board",
  });
  assert.deepEqual(pngTargetBox(scene, { kind: "frame", id: "f-store" }), {
    x: 640,
    y: -100,
    w: 520,
    h: 520,
  });
  assert.ok(pngTargetBox(scene, { kind: "board" }));
  assert.equal(pngTargetBox(scene, { kind: "frame", id: "gone" }), null);
});

test("pdf: the pages in the order shown; none, or more than 30, is said", () => {
  assert.deepEqual(
    pdfRequest(
      [
        { type: "frame", id: "f-store" },
        { type: "step", id: "st-1" },
        { type: "frame", id: "f-ingest" },
      ],
      "light",
    ),
    {
      format: "pdf",
      theme: "light",
      pages: [{ frame: "f-store" }, { step: "st-1" }, { frame: "f-ingest" }],
    },
  );
  assert.equal(pdfPagesProblem(0), L.noPages);
  assert.equal(pdfPagesProblem(1), null);
  assert.equal(pdfPagesProblem(30), null);
  assert.equal(pdfPagesProblem(31), L.tooMany);
  assert.equal(L.noPages, "Choose at least one frame or step.");
  assert.equal(L.tooMany, "Choose at most 30 pages.");
});

test("movePage: a page moves up or down; out of range stays in the list; unmoved is a copy", () => {
  const pages = ["a", "b", "c", "d"];
  assert.deepEqual(movePage(pages, 2, 0), ["c", "a", "b", "d"]);
  assert.deepEqual(movePage(pages, 0, 3), ["b", "c", "d", "a"]);
  assert.deepEqual(movePage(pages, 1, 9), ["a", "c", "d", "b"]);
  assert.deepEqual(movePage(pages, 1, -4), ["b", "a", "c", "d"]);
  const same = movePage(pages, 2, 2);
  assert.deepEqual(same, pages);
  assert.notEqual(same, pages);
  assert.deepEqual(pages, ["a", "b", "c", "d"], "the list itself is untouched");
  assert.deepEqual(movePage([], 0, 1), []);
});

const refusal = (status, code) =>
  new ManagedApiError(status, code, "refused", "req-1");

test("failure: each refusal has its sentence; anything else asks to try again", () => {
  assert.deepEqual(boardExportFailure(refusal(409, "export-access-changed")), {
    kind: "failed",
    reason: "access-changed",
    message: "This export was stopped because your access changed.",
  });
  assert.deepEqual(boardExportFailure(refusal(503, "render-unavailable")), {
    kind: "failed",
    reason: "unavailable",
    message: "Export is not available on this server.",
  });
  assert.equal(
    boardExportFailure(refusal(429, "capacity-exceeded")).reason,
    "busy",
  );
  assert.equal(
    boardExportFailure(refusal(422, "target-missing")).reason,
    "missing",
  );
  for (const error of [
    refusal(500, "render-failed"),
    refusal(422, "render-too-large"),
    refusal(503, "service-unavailable"),
    new Error("boom"),
  ])
    assert.deepEqual(boardExportFailure(error), {
      kind: "failed",
      reason: "failed",
      message: "The export could not be made. Try again.",
    });
});

function fakes(answer) {
  const log = [];
  return {
    log,
    deps: {
      client: {
        createWhiteboardExport: async (id, input, signal) => {
          log.push(["request", id, input, signal]);
          return answer(signal);
        },
      },
      saveBlob: (blob, name) => log.push(["save", blob.size, name]),
      done: (message) => log.push(["done", message]),
    },
  };
}

test("run: the file is handed over and confirmed once", async () => {
  const input = pngRequest({ kind: "board" }, "light", 2);
  const { log, deps } = fakes(async () => ({
    blob: new Blob([new Uint8Array([1, 2, 3])]),
    filename: "Ingest review.png",
  }));
  const outcome = await runBoardExport(BOARD, input, deps);
  assert.deepEqual(outcome, { kind: "saved", filename: "Ingest review.png" });
  assert.deepEqual(
    log.map((e) => e.slice(0, 3)),
    [
      ["request", BOARD, input],
      ["save", 3, "Ingest review.png"],
      ["done", "Export ready"],
    ],
  );
});

test("run: Cancel aborts the request and nothing is saved or said", async () => {
  const controller = new AbortController();
  const { log, deps } = fakes(
    (signal) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () =>
          reject(new DOMException("stopped", "AbortError")),
        ),
      ),
  );
  const running = runBoardExport(
    BOARD,
    pdfRequest([{ type: "frame", id: "f-ingest" }], "dark"),
    deps,
    controller.signal,
  );
  controller.abort();
  assert.deepEqual(await running, { kind: "cancelled" });
  assert.equal(log.length, 1, "only the request");
  assert.equal(log[0][3], controller.signal, "the request carries the signal");
});

test("run: a refusal comes back with its sentence and nothing is saved", async () => {
  const { log, deps } = fakes(async () => {
    throw refusal(503, "render-unavailable");
  });
  const outcome = await runBoardExport(
    BOARD,
    pngRequest({ kind: "board" }, "light", 1),
    deps,
  );
  assert.equal(outcome.kind, "failed");
  assert.equal(outcome.reason, "unavailable");
  assert.equal(
    log.some(([kind]) => kind === "save" || kind === "done"),
    false,
  );
});

test("client: POST /documents/{id}/whiteboard-export with the choice, the server's file name", async () => {
  const sent = [];
  const fetcher = async (url, init = {}) => {
    if (String(url).endsWith("/api/auth/csrf"))
      return new Response(JSON.stringify({ token: "t".repeat(40) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    const body = JSON.parse(init.body);
    sent.push({
      url: String(url),
      method: init.method,
      accept: new Headers(init.headers).get("accept"),
      body,
    });
    return new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: {
        "content-type": body.format === "png" ? "image/png" : "application/pdf",
        "content-disposition": `attachment; filename="Ingest review.${body.format}"`,
      },
    });
  };
  const client = createManagedClient(fetcher);
  const png = await client.createWhiteboardExport(
    BOARD,
    pngRequest({ kind: "frame", id: "f-ingest" }, "dark", 2),
  );
  assert.equal(png.filename, "Ingest review.png");
  assert.equal(png.blob.size, 4);
  const pdf = await client.createWhiteboardExport(
    BOARD,
    pdfRequest(
      [
        { type: "frame", id: "f-store" },
        { type: "step", id: "st-1" },
      ],
      "light",
    ),
  );
  assert.equal(pdf.filename, "Ingest review.pdf");
  assert.deepEqual(sent, [
    {
      url: `/api/v1/documents/${BOARD}/whiteboard-export`,
      method: "POST",
      accept: "image/png, application/json",
      body: {
        acknowledgeUngoverned: true,
        format: "png",
        theme: "dark",
        scope: { type: "frame", id: "f-ingest" },
        scale: 2,
      },
    },
    {
      url: `/api/v1/documents/${BOARD}/whiteboard-export`,
      method: "POST",
      accept: "application/pdf, application/json",
      body: {
        acknowledgeUngoverned: true,
        format: "pdf",
        theme: "light",
        pages: [{ frame: "f-store" }, { step: "st-1" }],
      },
    },
  ]);
  assert.equal(whiteboardExportFileName(null, "png"), "whiteboard.png");
  assert.equal(
    whiteboardExportFileName('attachment; filename="../x.png"', "png"),
    "whiteboard.png",
  );
  assert.equal(
    whiteboardExportFileName('attachment; filename="a.pdf"', "png"),
    "whiteboard.png",
  );
});
