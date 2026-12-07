/**
 * DG-534 save states on the whiteboard page (item "Interaction specification", States table, and
 * the component part of acceptance E7 to E11): the page's body (`ManagedWhiteboard`) under the
 * page's two banners (`ConflictBanner`, `SaveProblemBanner`), driven through the browser's one
 * editing session (`managedEditing()`) and the editor's own keyboard path. The managed client
 * talks to a stand-in server through a scripted fetch: it keeps a revision chain, checks If-Match
 * and dedupes a save by its Idempotency-Key before that check, as `retryFor` does on the server.
 * The save loop's own timers (the 800 ms autosave and the back-off) are held and fired by the
 * test; nothing reaches a network, a server or a database.
 *
 * - E7: three failures in a row show "Not saved." with the reason line, "Try again" and
 *   "Download a copy"; the board stays editable and its undo history survives; Try again stores
 *   one revision holding the edits.
 * - E8: a stale save shows the conflict banner in the item's words; "Compare…" opens the
 *   comparison, "Keep mine" stores one revision on top of theirs, "Use theirs" shows their board
 *   and leaves nothing to undo.
 * - E9: a save whose answer is lost is retried with its key and ends saved, with no conflict
 *   banner and one stored revision.
 * - E10: a save refused for access shows "Editing stopped." with "Download a copy"; the canvas
 *   turns read-only in place, nothing is discarded, and the download holds the edits.
 * - E11 (UI part): a reader gets the view, no editor, no handles and no banner.
 * - Kept edits: unsaved board edits are kept at a clean session end and come back on reopen.
 * - A deleted object that comes back (undo, "Keep mine", a kept draft) keeps its ID and is saved:
 *   the stand-in server refuses a deleted ID with the server's own check.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  CSRF,
  documentBody,
  errorBody,
  respond,
  revision,
} from "./helpers/managed-ui-fixtures.mjs";
import { whiteboardIdChain } from "./helpers/whiteboard-id-chain.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
globalThis.window = window;
globalThis.document = window.document;
for (const name of Object.getOwnPropertyNames(window)) {
  if (name in globalThis) continue;
  const value = window[name];
  globalThis[name] =
    typeof value === "function" && /^[a-z]/.test(name)
      ? value.bind(window)
      : value;
}
// The dialog library dispatches its own events: they must be the document's Event classes.
for (const name of ["Event", "CustomEvent", "KeyboardEvent", "FocusEvent"])
  globalThis[name] = window[name];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = NoResizeObserver;
// No canvas in jsdom: the dot paper's halo mask is skipped, as when a browser refuses a context.
window.HTMLCanvasElement.prototype.getContext = () => null;
window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
globalThis.matchMedia = window.matchMedia;
window.HTMLElement.prototype.getBoundingClientRect = () => ({
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 1200,
  bottom: 800,
  width: 1200,
  height: 800,
});

/**
 * The save loop's timers, held: the autosave delay (800 ms) and the whiteboard's back-off
 * (1 s doubling to 30 s). Every other timer runs as usual.
 */
const SAVE_DELAYS = new Set([800, 1000, 2000, 4000, 8000, 16000, 30000]);
class HeldTimer {
  constructor(callback, ms) {
    this.callback = callback;
    this.ms = ms;
  }
}
const held = new Set();
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
globalThis.setTimeout = (callback, ms, ...rest) => {
  if (!SAVE_DELAYS.has(ms)) return realSetTimeout(callback, ms, ...rest);
  const timer = new HeldTimer(callback, ms);
  held.add(timer);
  return timer;
};
globalThis.clearTimeout = (handle) => {
  if (handle instanceof HeldTimer) held.delete(handle);
  else realClearTimeout(handle);
};
const heldDelays = () => [...held].map((t) => t.ms);

const { runnerImport } = await import("vite");
const ui = (
  await runnerImport(`${root}scripts/tests/helpers/whiteboard-save-entry.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");

const { loadWhiteboard } = await import("../../src/spec/whiteboard-source.mjs");
const {
  everSeenWhiteboardIds,
  retiredWhiteboardIds,
  reusedWhiteboardIdProblems,
} = await import("../../server/managed/whiteboard-ids.mjs");

const SMALL = readFileSync(
  new URL("./fixtures/whiteboards/wb-small.yaml", import.meta.url),
  "utf8",
);
const THEIRS = SMALL.replace(
  "Latency budget is 200 ms",
  "Latency budget is 150 ms",
);
const objectCount = (yaml) =>
  yaml.split("\n").filter((line) => /^ {2}- /.test(line)).length;

/** One whiteboard on a stand-in server; `faults` scripts the save route's next answers. */
function standIn(yaml = SMALL) {
  const head = revision({ yaml });
  const document = documentBody({
    kind: "whiteboard",
    title: "Ingest review",
    headRevisionId: head.id,
  });
  head.documentId = document.id;
  /** `gone`: the board itself no longer reads (moved to Trash, or no access at all). */
  const server = {
    document,
    head,
    etag: '"wb-1"',
    stored: [],
    rereads: 0,
    gone: false,
  };
  const saves = [];
  /** "lost" stores the save and drops the answer, a number answers that status. */
  const faults = [];
  const byKey = new Map();
  /** Promises the next saves wait for before the server answers them. */
  const gates = [];
  const ids = whiteboardIdChain();
  ids.store(head.id, head.yaml);
  let etags = 1;
  const fetcher = async (input, init = {}) => {
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers ?? {});
    const url = String(input);
    if (method === "GET" && url === "/api/auth/csrf")
      return respond(200, { token: CSRF });
    if (method === "GET" && url === `/api/v1/documents/${document.id}`) {
      server.rereads += 1;
      if (server.gone) return respond(404, errorBody("not-found"));
      return respond(200, server.document, { ETag: server.etag });
    }
    if (
      method === "GET" &&
      url.startsWith(`/api/v1/documents/${document.id}/revisions/`)
    ) {
      const id = url.split("/").pop();
      if (id === server.head.id) return respond(200, server.head);
      return respond(404, errorBody("not-found"));
    }
    if (
      method === "POST" &&
      url === `/api/v1/documents/${document.id}/revisions`
    ) {
      const body = JSON.parse(init.body);
      const key = headers.get("Idempotency-Key");
      const entry = { body, key, outcome: "refused" };
      saves.push(entry);
      const fault = faults.shift();
      if (typeof fault === "number")
        return respond(
          fault,
          errorBody(
            fault >= 500
              ? "internal"
              : fault === 403
                ? "forbidden"
                : fault === 404
                  ? "not-found"
                  : "nope",
          ),
        );
      const fingerprint = JSON.stringify(body);
      if (key !== null && byKey.has(key)) {
        const first = byKey.get(key);
        if (first.fingerprint !== fingerprint)
          return respond(409, errorBody("idempotency-conflict"));
        entry.outcome = "replayed";
        return respond(201, first.revision, { ETag: first.etag });
      }
      entry.outcome = "stale";
      if (headers.get("If-Match") !== server.etag)
        return respond(412, errorBody("precondition-failed"));
      const refusal = ids.refusal(
        body.yaml,
        server.head.id,
        body.returnedFromRevisionIds,
      );
      entry.outcome = "refused";
      if (refusal) return respond(refusal.status, refusal.body);
      const saved = revision({
        documentId: document.id,
        parentRevisionId: server.head.id,
        yaml: body.yaml,
      });
      ids.store(saved.id, saved.yaml, saved.parentRevisionId);
      saved.highestRetiredIds = ids.highest(saved.id);
      server.head = saved;
      server.document = { ...server.document, headRevisionId: saved.id };
      server.etag = `"wb-${++etags}"`;
      server.stored.push(saved);
      entry.outcome = "stored";
      if (key !== null)
        byKey.set(key, { fingerprint, revision: saved, etag: server.etag });
      if (fault === "lost") throw new TypeError("Failed to fetch");
      const answer = respond(201, saved, { ETag: server.etag });
      await gates.shift();
      return answer;
    }
    throw new Error(`unexpected request ${method} ${url}`);
  };
  /** Someone else saves `yaml` on the server (the second page of E8). */
  function theirSave(yaml) {
    const saved = revision({
      documentId: document.id,
      parentRevisionId: server.head.id,
      yaml,
    });
    ids.store(saved.id, saved.yaml, saved.parentRevisionId);
    saved.highestRetiredIds = ids.highest(saved.id);
    server.head = saved;
    server.document = { ...server.document, headRevisionId: saved.id };
    server.etag = '"wb-theirs"';
    return saved;
  }
  return { document, head, server, saves, faults, gates, fetcher, theirSave };
}

/** Let the client's promise chain and React settle. */
async function settle() {
  for (let i = 0; i < 12; i++)
    await act(() => new Promise((resolve) => realSetTimeout(resolve, 0)));
}

/** Fire the held save timers once (the autosave, or the next retry). */
async function fireSaves() {
  const due = [...held];
  held.clear();
  await act(async () => due.forEach((t) => t.callback()));
  await settle();
}

const q = (slot) => document.querySelector(`[data-slot="${slot}"]`);
/** Presence as a boolean: a failed assertion never prints a whole DOM node. */
const has = (slot) => q(slot) !== null;
const editor = () => q("whiteboard-editor");
const text = () => ui.markdownTextStore.get().text;
const status = () => ui.managedEditing().store.get().status;
const button = (scope, name) =>
  [...scope.querySelectorAll("button")].find(
    (b) => b.textContent.trim() === name,
  );

async function press(target, key, { mod = false, shift = false } = {}) {
  await act(async () => {
    target.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        metaKey: mod,
        shiftKey: shift,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
}

/** Select all, then move by one arrow step: one command, one history step. */
async function editBoard() {
  const before = text();
  await press(editor(), "a", { mod: true });
  await press(editor(), "ArrowRight");
  assert.notEqual(text(), before, "the move changed the board");
  return text();
}

/**
 * Opens a fresh board as the page does (the session opens it; the body and the banners show)
 * and renders it for an author in edit mode, or a reader.
 */
async function openPage({ editing = true } = {}) {
  const board = standIn();
  ui.configureManaged({ client: ui.createManagedClient(board.fetcher) });
  held.clear();
  const session = ui.managedEditing();
  session.open({
    document: board.document,
    etag: board.server.etag,
    head: board.head,
  });
  const path = ui.managedPath(board.document.id);
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render(
      h(
        "div",
        null,
        editing ? h(ui.ConflictBanner) : null,
        editing
          ? h(ui.SaveProblemBanner, {
              documentId: board.document.id,
              title: board.document.title,
            })
          : null,
        h(ui.ManagedWhiteboard, {
          path,
          savedText: board.head.yaml,
          editing,
          title: board.document.title,
        }),
      ),
    ),
  );
  const close = async () => {
    await act(async () => view.unmount());
    host.remove();
    session.discard();
    held.clear();
  };
  return { ...board, path, close };
}

test("E7: three failures show the banner; the board stays editable, keeps its history, and Try again stores one revision", async () => {
  const page = await openPage();
  try {
    assert.ok(editor(), "the author gets the editor");
    const edited = await editBoard();
    page.faults.push(500, 500, 500);

    await fireSaves(); // the autosave: failure 1
    assert.deepEqual(status(), { kind: "pending" });
    assert.equal(has("managed-save-problem"), false, "no banner yet");
    await fireSaves(); // back-off retry: failure 2
    assert.deepEqual(status(), { kind: "pending" });
    assert.equal(has("managed-save-problem"), false, "no banner yet");
    await fireSaves(); // failure 3: the banner
    const banner = q("managed-save-problem");
    assert.ok(banner, "the banner shows after the third failure");
    assert.equal(banner.getAttribute("data-status"), "failed");
    assert.equal(
      banner.querySelector('[role="alert"]').textContent,
      "Not saved. This whiteboard could not be saved. Your changes are still here.",
    );
    assert.ok(button(banner, "Try again"), "Try again");
    assert.ok(button(banner, "Download a copy"), "Download a copy");
    assert.equal(page.server.stored.length, 0);

    // The board stays editable while the banner shows.
    assert.ok(editor(), "still the editor");
    assert.equal(text(), edited, "the edits stay on screen");

    await act(async () => button(banner, "Try again").click());
    await settle();
    assert.deepEqual(status(), { kind: "saved" });
    assert.equal(has("managed-save-problem"), false, "the banner goes");
    assert.equal(page.server.stored.length, 1, "one new revision");
    assert.equal(page.server.stored[0].yaml, edited, "holding the edits");
    assert.equal(page.saves.length, 4, "three failures and the retry");
    assert.equal(
      new Set(page.saves.map((s) => s.key)).size,
      1,
      "one retry key throughout",
    );

    // The failed saves left the undo history alone: the edit made before them still undoes.
    await press(editor(), "z", { mod: true });
    assert.equal(text(), SMALL, "undo restores the start");
    await press(editor(), "z", { mod: true, shift: true });
    assert.equal(text(), edited, "and redo brings the edit back");
    await fireSaves(); // the redone text is the saved one: nothing new to store
    assert.equal(page.server.stored.length, 1);
  } finally {
    await page.close();
  }
});

test("E8: a stale save shows the conflict banner in the item's words, with Compare…, Keep mine and Use theirs", async () => {
  const page = await openPage();
  try {
    page.theirSave(THEIRS);
    await editBoard();
    await fireSaves();
    assert.equal(status().kind, "conflict");
    const banner = q("managed-conflict");
    assert.ok(banner, "the conflict banner shows");
    assert.equal(banner.getAttribute("role"), "alert");
    const words = [...banner.querySelectorAll("p, span, div")].map((n) =>
      n.textContent.trim(),
    );
    assert.ok(
      words.includes(
        "Someone else saved this whiteboard while you were editing",
      ),
      "the title",
    );
    assert.ok(
      words.includes(
        "Your changes are still here and are not saved. Compare the two versions, then keep yours or take theirs. Both stay in the history.",
      ),
      "the body",
    );
    for (const name of ["Compare…", "Keep mine", "Use theirs"])
      assert.ok(button(banner, name), name);
    assert.ok(editor(), "the board stays editable while the author decides");
    // The comparison itself loads the diff editor on demand, which this runner cannot load;
    // the recovery walk opens it in the browser.
    assert.equal(
      button(banner, "Compare…").getAttribute("aria-haspopup"),
      "dialog",
      "Compare… opens the comparison dialog",
    );
  } finally {
    await page.close();
  }
});

test("E8 on a phone: the conflict banner offers Download a copy and says the version is chosen on a larger screen", async () => {
  const width = window.innerWidth;
  // Below the phone breakpoint (768 px) before the banner first renders.
  window.innerWidth = 390;
  const page = await openPage();
  const blobs = [];
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = (blob) => {
    blobs.push(blob);
    return "blob:held";
  };
  URL.revokeObjectURL = () => {};
  const click = window.HTMLAnchorElement.prototype.click;
  window.HTMLAnchorElement.prototype.click = () => {};
  try {
    page.theirSave(THEIRS);
    const edited = await editBoard();
    await fireSaves();
    assert.equal(status().kind, "conflict");
    const banner = q("managed-conflict");
    assert.ok(banner, "the conflict banner shows");
    assert.equal(banner.getAttribute("role"), "alert");
    assert.equal(
      banner.textContent.replace("Download a copy", "").trim(),
      "Someone else saved this whiteboard. Choose which version to keep on a larger screen.",
    );
    const names = [...banner.querySelectorAll("button")].map((b) =>
      b.textContent.trim(),
    );
    assert.deepEqual(
      names,
      ["Download a copy"],
      "no Compare, Keep mine or Use theirs",
    );
    await act(async () => button(banner, "Download a copy").click());
    assert.equal(blobs.length, 1);
    assert.equal(await blobs[0].text(), edited, "the file holds the edits");
    assert.equal(
      page.server.stored.length,
      0,
      "nothing is chosen on the phone",
    );
  } finally {
    window.innerWidth = width;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    window.HTMLAnchorElement.prototype.click = click;
    await page.close();
  }
});

test("E8: Keep mine stores one revision on top of theirs", async () => {
  const page = await openPage();
  try {
    const theirs = page.theirSave(THEIRS);
    const mine = await editBoard();
    await fireSaves();
    assert.equal(status().kind, "conflict");
    await act(async () => button(q("managed-conflict"), "Keep mine").click());
    await settle();
    assert.deepEqual(status(), { kind: "saved" });
    assert.equal(has("managed-conflict"), false);
    assert.equal(page.server.stored.length, 1, "one revision");
    assert.equal(page.server.stored[0].parentRevisionId, theirs.id);
    assert.equal(page.server.stored[0].yaml, mine);
  } finally {
    await page.close();
  }
});

test("E8: Use theirs shows their board and clears the undo history", async () => {
  const page = await openPage();
  try {
    page.theirSave(THEIRS);
    await editBoard();
    await fireSaves();
    assert.equal(status().kind, "conflict");
    await act(async () => button(q("managed-conflict"), "Use theirs").click());
    await settle();
    assert.deepEqual(status(), { kind: "saved" });
    assert.equal(has("managed-conflict"), false);
    assert.equal(text(), THEIRS, "their board is held");
    assert.ok(editor(), "still editing");
    assert.match(
      editor().textContent,
      /is 150 ms/,
      "the editor draws their board",
    );
    // Nothing to undo: an undo must never write over their revision.
    await press(editor(), "z", { mod: true });
    assert.equal(text(), THEIRS);
    assert.equal(q("whiteboard-status").textContent, "Nothing to undo.");
    await fireSaves();
    assert.equal(page.server.stored.length, 0, "Use theirs sends nothing");
  } finally {
    await page.close();
  }
});

test("E9: a lost acknowledgement is retried with its key and ends saved, with no conflict banner", async () => {
  const page = await openPage();
  try {
    const edited = await editBoard();
    page.faults.push("lost");
    await fireSaves(); // stored, answer lost
    assert.equal(page.server.stored.length, 1);
    assert.deepEqual(status(), { kind: "pending" });
    assert.deepEqual(heldDelays(), [1000], "a retry is scheduled");
    await fireSaves(); // the retry
    assert.deepEqual(
      page.saves.map((s) => s.outcome),
      ["stored", "replayed"],
    );
    assert.equal(page.saves[1].key, page.saves[0].key, "the same retry key");
    assert.deepEqual(status(), { kind: "saved" });
    assert.equal(has("managed-conflict"), false, "no conflict banner");
    assert.equal(has("managed-save-problem"), false, "no failure banner");
    assert.equal(page.server.rereads, 0, "no stale-save re-read");
    assert.equal(page.server.stored.length, 1, "exactly one new revision");
    assert.equal(objectCount(page.server.stored[0].yaml), objectCount(edited));
    assert.equal(page.server.stored[0].yaml, edited);
  } finally {
    await page.close();
  }
});

test("E10: editing stopped turns the canvas read-only in place; the download holds the edits", async () => {
  const page = await openPage();
  const blobs = [];
  const createObjectURL = URL.createObjectURL;
  const revokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = (blob) => {
    blobs.push(blob);
    return "blob:held";
  };
  URL.revokeObjectURL = () => {};
  const click = window.HTMLAnchorElement.prototype.click;
  const downloads = [];
  window.HTMLAnchorElement.prototype.click = function () {
    downloads.push(this.download);
  };
  try {
    const edited = await editBoard();
    page.faults.push(403);
    await fireSaves();
    assert.deepEqual(status(), {
      kind: "read-only",
      message: "You no longer have edit access to this whiteboard.",
    });
    const banner = q("managed-save-problem");
    assert.ok(banner, "the banner shows at once");
    assert.equal(banner.getAttribute("data-status"), "read-only");
    assert.equal(
      banner.querySelector('[role="alert"]').textContent,
      "Editing stopped. You no longer have edit access to this whiteboard.",
    );
    assert.equal(Boolean(button(banner, "Try again")), false, "no Try again");
    assert.ok(button(banner, "Download a copy"));
    assert.deepEqual(heldDelays(), [], "nothing is retried");
    assert.equal(page.server.stored.length, 0, "no revision");

    // Read-only in place: the view on the same held text, no editor, no handles.
    assert.equal(has("whiteboard-editor"), false, "the editor is gone");
    assert.equal(has("whiteboard-selection"), false, "no handles");
    assert.ok(q("whiteboard-view"), "the read-only view shows");
    assert.equal(text(), edited, "nothing is discarded");
    assert.equal(has("whiteboard-images-lost"), false, "no image was sent");
    await press(q("whiteboard-view"), "ArrowRight");
    await press(q("whiteboard-view"), "Delete");
    assert.equal(text(), edited, "keys no longer edit the board");

    await act(async () => button(banner, "Download a copy").click());
    assert.deepEqual(downloads, ["Ingest review.yaml"]);
    assert.equal(blobs.length, 1);
    assert.equal(await blobs[0].text(), edited, "the file holds the edits");
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    window.HTMLAnchorElement.prototype.click = click;
    await page.close();
  }
});

test("DG-536 M10: losing edit access stops an image on its way, and its late answer adds nothing", async () => {
  // jsdom decodes no picture: a stand-in for the browser's.
  const NativeImage = globalThis.Image;
  globalThis.Image = class {
    naturalWidth = 800;
    naturalHeight = 400;
    set src(_) {
      queueMicrotask(() => this.onload());
    }
  };
  const page = await openPage();
  const sent = [];
  ui.configureManaged({
    client: ui.createManagedClient(
      page.fetcher,
      (request) =>
        new Promise((resolve) => sent.push({ ...request, answer: resolve })),
    ),
  });
  try {
    const drop = new window.MouseEvent("drop", {
      bubbles: true,
      cancelable: true,
      clientX: 400,
      clientY: 300,
    });
    Object.defineProperty(drop, "dataTransfer", {
      value: {
        types: ["Files"],
        files: [new File(["x"], "plan.png", { type: "image/png" })],
        getData: () => "",
      },
    });
    await act(async () => editor().dispatchEvent(drop));
    await settle();
    assert.equal(sent.length, 1, "the hosted page sends the file");
    assert.equal(
      sent[0].url,
      `/api/v1/documents/${page.document.id}/media/items`,
    );
    assert.equal(q("whiteboard-upload").dataset.state, "uploading");

    const edited = await editBoard();
    page.faults.push(403);
    await fireSaves();
    assert.equal(status().kind, "read-only");
    assert.equal(sent[0].signal.aborted, true, "the upload is stopped");
    assert.equal(has("whiteboard-upload"), false);
    assert.equal(
      q("whiteboard-images-lost").textContent,
      "This image was not added.",
    );
    await act(async () => sent[0].answer(respond(404, errorBody("not-found"))));
    await settle();
    assert.equal(text(), edited, "nothing arrives later");
    assert.equal(page.server.stored.length, 0);
  } finally {
    globalThis.Image = NativeImage;
    await page.close();
  }
});

test("E10: a save answered 404 on a board that still reads stops editing for access, read-only in place", async () => {
  const page = await openPage();
  try {
    const edited = await editBoard();
    // The server answers a Reader's save with its sanitized 404, as for a board in Trash.
    page.faults.push(404);
    const before = page.server.rereads;
    await fireSaves();
    assert.equal(
      page.server.rereads,
      before + 1,
      "the board is read once more",
    );
    assert.deepEqual(status(), {
      kind: "read-only",
      message: "You no longer have edit access to this whiteboard.",
    });
    const banner = q("managed-save-problem");
    assert.ok(banner, "the banner shows");
    assert.equal(banner.getAttribute("data-status"), "read-only");
    assert.equal(
      banner.querySelector('[role="alert"]').textContent,
      "Editing stopped. You no longer have edit access to this whiteboard.",
    );
    assert.equal(Boolean(button(banner, "Try again")), false, "no Try again");
    assert.ok(button(banner, "Download a copy"));
    assert.deepEqual(heldDelays(), [], "nothing is retried");
    assert.equal(has("whiteboard-editor"), false, "the editor is gone");
    assert.ok(q("whiteboard-view"), "the read-only view shows");
    assert.equal(text(), edited, "nothing is discarded");
  } finally {
    await page.close();
  }
});

test("E10: a save answered 404 on a board that no longer reads keeps the Trash wording", async () => {
  const page = await openPage();
  try {
    const edited = await editBoard();
    page.faults.push(404);
    page.server.gone = true;
    await fireSaves();
    assert.deepEqual(status(), {
      kind: "read-only",
      message: ui.WHITEBOARD_EDITING_LABELS.gone,
    });
    const banner = q("managed-save-problem");
    assert.ok(banner, "the banner shows");
    assert.equal(
      banner.querySelector('[role="alert"]').textContent,
      `Editing stopped. ${ui.WHITEBOARD_EDITING_LABELS.gone}`,
    );
    assert.ok(button(banner, "Download a copy"));
    assert.equal(has("whiteboard-editor"), false, "the editor is gone");
    assert.equal(text(), edited, "nothing is discarded");
  } finally {
    await page.close();
  }
});

test("E11: a reader gets the view: no editor, no handles, no banner", async () => {
  const page = await openPage({ editing: false });
  try {
    assert.equal(has("whiteboard-editor"), false);
    assert.equal(has("whiteboard-selection"), false);
    assert.ok(q("whiteboard-view"));
    assert.equal(has("managed-conflict"), false);
    assert.equal(has("managed-save-problem"), false);
    await press(q("whiteboard-view"), "a", { mod: true });
    await press(q("whiteboard-view"), "Delete");
    assert.equal(text(), SMALL, "a reader's keys change nothing");
    assert.equal(page.saves.length, 0);
  } finally {
    await page.close();
  }
});

test("unsaved board edits are kept at a clean session end and come back as unsaved on reopen", async () => {
  const page = await openPage();
  window.sessionStorage.clear();
  ui.setStorageAccount({ tenantId: "tenant-1", id: "author-1" });
  try {
    const edited = await editBoard();
    assert.deepEqual(status(), { kind: "pending" });
    assert.equal(
      ui.keepForSignIn(ui.managedEditing()),
      true,
      "kept: leaving asks nothing",
    );
    const keys = Object.keys(window.sessionStorage);
    assert.equal(keys.length, 1, "one kept entry");
    assert.equal(
      JSON.parse(window.sessionStorage.getItem(keys[0])).text,
      edited,
    );

    // Signed in again: the board opens with the kept edits, unsaved, and saves them once.
    ui.managedEditing().discard();
    held.clear();
    ui.managedEditing().open({
      document: page.server.document,
      etag: page.server.etag,
      head: page.server.head,
    });
    await settle();
    assert.equal(text(), edited, "the edits come back");
    assert.equal(ui.managedEditing().dirty(), true, "as unsaved changes");
    assert.equal(window.sessionStorage.length, 0, "taken back once");
    await fireSaves();
    assert.deepEqual(status(), { kind: "saved" });
    assert.equal(page.server.stored.length, 1);
    assert.equal(page.server.stored[0].yaml, edited);
  } finally {
    ui.setStorageAccount(null);
    await page.close();
  }
});

/**
 * The page as the app composes it (document-view.tsx): the body gets the head `withOwnSaves`
 * answers. `show(false)` is Done, `show(true)` Edit, which mounts a new editor. The server's
 * answer to a revision read carries its highest retired IDs, from the ever-seen IDs it stores.
 */
async function openAppPage(yaml) {
  const board = standIn(yaml);
  ui.configureManaged({ client: ui.createManagedClient(board.fetcher) });
  held.clear();
  const opened = {
    document: board.document,
    etag: board.server.etag,
    head: { ...board.head, highestRetiredIds: [] },
    published: null,
  };
  const session = ui.managedEditing();
  session.open(opened);
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  const show = (editing) =>
    act(async () => {
      const { head } = ui.withOwnSaves(opened, session.store.get());
      view.render(
        h(
          "div",
          null,
          h(ui.ConflictBanner),
          h(ui.SaveProblemBanner, {
            documentId: board.document.id,
            title: board.document.title,
          }),
          h(ui.ManagedWhiteboard, {
            path: ui.managedPath(board.document.id),
            savedText: head.yaml,
            highestRetiredIds: head.highestRetiredIds,
            editing,
          }),
        ),
      );
    });
  await show(true);
  return {
    ...board,
    show,
    async close() {
      await act(async () => view.unmount());
      host.remove();
      session.discard();
      held.clear();
    },
  };
}

const TWO_NOTES = `title: Notes
whiteboard: 1
objects:
  - id: n1
    type: sticky
    box: { x: 0, y: 0, w: 160, h: 160 }
    text: One
  - id: n2
    type: sticky
    box: { x: 200, y: 0, w: 160, h: 160 }
    text: Two
`;
const ONE_NOTE = TWO_NOTES.slice(0, TWO_NOTES.indexOf("  - id: n2"));
const boardIds = (yaml) =>
  loadWhiteboard(yaml).board.objects.map((object) => object.id);

/** Selects the topmost note (Tab from the canvas goes through the board) and deletes it. */
async function deleteLastNote() {
  await press(editor(), "Tab");
  await press(editor(), "Tab");
  await press(editor(), "Delete");
  assert.deepEqual(boardIds(text()), ["n1"]);
}

/** A new sticky from the keyboard: the tool, then Enter puts it in the middle. */
async function addNote() {
  await press(editor(), "n");
  await press(editor(), "Enter");
  const field = document.querySelector("textarea");
  if (field) await press(field, "Escape");
}

/** The server's own check of the held text against every revision it stored. */
function reusedIds(page) {
  let everSeen = everSeenWhiteboardIds(null, TWO_NOTES);
  let headText = TWO_NOTES;
  for (const { yaml } of page.server.stored) {
    everSeen = everSeenWhiteboardIds(everSeen, yaml);
    headText = yaml;
  }
  return reusedWhiteboardIdProblems(
    text(),
    retiredWhiteboardIds(everSeen, headText),
  );
}

test("DG-534: after a saved delete, Done and Edit, a new object does not take the deleted ID", async () => {
  const page = await openAppPage(TWO_NOTES);
  try {
    await deleteLastNote();
    await fireSaves();
    assert.deepEqual(status(), { kind: "saved" });
    await page.show(false);
    assert.equal(has("whiteboard-editor"), false, "Done shows the view");
    await page.show(true);
    await addNote();
    assert.deepEqual(boardIds(text()), ["n1", "n3"]);
    assert.deepEqual(reusedIds(page), []);
  } finally {
    await page.close();
  }
});

for (const [name, between] of [
  ["before its retry", async () => {}],
  ["after its retry", fireSaves],
])
  test(`DG-534: the same when the delete's answer was lost, Done and Edit ${name}`, async () => {
    const page = await openAppPage(TWO_NOTES);
    try {
      await deleteLastNote();
      page.faults.push("lost");
      await fireSaves();
      assert.equal(page.server.stored.length, 1, "stored, answer lost");
      await between();
      await page.show(false);
      await page.show(true);
      await addNote();
      assert.deepEqual(boardIds(text()), ["n1", "n3"]);
      assert.deepEqual(reusedIds(page), []);
    } finally {
      await page.close();
    }
  });

test("DG-534: an answer that comes after Done and Edit still keeps its deleted ID from a new object", async () => {
  const page = await openAppPage(ONE_NOTE);
  const answers = [];
  try {
    for (let i = 0; i < 2; i += 1)
      page.gates.push(new Promise((resolve) => answers.push(resolve)));
    await addNote();
    assert.deepEqual(boardIds(text()), ["n1", "n2"]);
    await fireSaves();
    await press(editor(), "Delete");
    await page.show(false);
    await page.show(true);
    answers[0]();
    await settle();
    await page.show(true);
    await fireSaves();
    assert.equal(page.server.stored.length, 2, "the delete is stored");
    await addNote();
    assert.deepEqual(boardIds(text()), ["n1", "n3"]);
    answers[1]();
    await settle();
    await fireSaves();
    assert.deepEqual(status(), { kind: "saved" });
  } finally {
    // A save still waiting would hold up the tests after this one.
    for (const answer of answers) answer();
    await settle();
    await page.close();
  }
});

// A guard: it fails when `WhiteboardEditor` no longer gives the saved text's IDs to `rememberIds`.
test("DG-534: a kept draft that comes back never gives a new object the ID of what it deleted", async () => {
  const page = await openAppPage(TWO_NOTES);
  window.sessionStorage.clear();
  ui.setStorageAccount({ tenantId: "tenant-1", id: "author-1" });
  try {
    // Deleted and not saved: the head still holds n2 when the draft comes back.
    await deleteLastNote();
    assert.equal(ui.keepForSignIn(ui.managedEditing()), true);
    ui.managedEditing().discard();
    held.clear();
    await page.show(false);
    ui.managedEditing().open({
      document: page.server.document,
      etag: page.server.etag,
      head: page.server.head,
    });
    await page.show(true);
    assert.deepEqual(boardIds(text()), ["n1"], "the draft is back");
    await addNote();
    assert.deepEqual(boardIds(text()), ["n1", "n3"]);
  } finally {
    ui.setStorageAccount(null);
    await page.close();
  }
});

/** A board of `count` notes n1, n2, ... */
const notes = (count) =>
  `title: Notes\nwhiteboard: 1\nobjects:\n${Array.from(
    { length: count },
    (_, i) =>
      `  - id: n${i + 1}\n    type: sticky\n    box: { x: ${i * 200}, y: 0, w: 160, h: 160 }\n    text: Note ${i + 1}\n`,
  ).join("")}`;

/** Selects everything on the board and deletes it, or only the note reached by `tabs` Tabs. */
async function deleteNote(tabs) {
  await press(editor(), "Escape");
  for (let i = 0; i < tabs; i += 1) await press(editor(), "Tab");
  await press(editor(), "Delete");
}
const undo = () => press(editor(), "z", { mod: true });
const redo = () => press(editor(), "z", { mod: true, shift: true });
const named = (page) => page.saves.at(-1).body.returnedFromRevisionIds;
async function savesAs(page, expected, message) {
  await fireSaves();
  assert.deepEqual(status(), { kind: "saved" }, message);
  assert.equal(page.server.head.yaml, text(), message);
  assert.deepEqual(boardIds(page.server.head.yaml), expected, message);
}

test("DG-534 A: an undo after a saved delete is saved, with the object's old ID; so are the redo and the next undo", async () => {
  const page = await openAppPage(TWO_NOTES);
  try {
    await deleteLastNote();
    await savesAs(page, ["n1"], "delete");
    assert.equal(named(page), undefined, "a delete names no revision");
    await undo();
    assert.equal(text(), TWO_NOTES);
    await savesAs(page, ["n1", "n2"], "undo");
    assert.deepEqual(named(page), [page.head.id]);
    const back = page.server.head.id;
    await redo();
    await savesAs(page, ["n1"], "redo");
    assert.equal(named(page), undefined);
    await undo();
    await savesAs(page, ["n1", "n2"], "undo again");
    assert.deepEqual(named(page), [back], "the head that declared it last");
    await editBoard();
    await savesAs(page, ["n1", "n2"], "an ordinary change");
    assert.equal(named(page), undefined, "nothing comes back");
  } finally {
    await page.close();
  }
});

test("DG-534 A: ten deletes in ten saves, undone together, come back in one save that names one revision", async () => {
  const page = await openAppPage(notes(11));
  try {
    for (let left = 10; left >= 1; left -= 1) {
      await deleteNote(1);
      await fireSaves();
      assert.deepEqual(status(), { kind: "saved" });
      assert.equal(boardIds(text()).length, left);
    }
    assert.equal(page.server.stored.length, 10);
    for (let i = 0; i < 10; i += 1) await undo();
    assert.equal(text(), notes(11));
    await savesAs(page, boardIds(notes(11)), "undone together");
    assert.equal(page.server.stored.length, 11);
    assert.deepEqual(named(page), [page.head.id]);
  } finally {
    await page.close();
  }
});

test("DG-534 A: objects added and deleted in different saves come back with the fewest revisions that cover them", async () => {
  const page = await openAppPage(TWO_NOTES);
  try {
    await deleteLastNote();
    await savesAs(page, ["n1"], "n2 deleted");
    await addNote();
    await savesAs(page, ["n1", "n3"], "n3 added");
    const added = page.server.head.id;
    await press(editor(), "Delete");
    await savesAs(page, ["n1"], "n3 deleted");
    // No one text of this editor holds n2 and n3 together; another tool may write them back.
    await act(async () =>
      ui.markdownTextStore.set({
        text:
          TWO_NOTES +
          "  - id: n3\n    type: sticky\n    box: { x: 9, y: 9, w: 99, h: 99 }\n    text: Three\n",
      }),
    );
    await savesAs(page, ["n1", "n2", "n3"], "both back");
    assert.deepEqual(named(page), [page.head.id, added]);
  } finally {
    await page.close();
  }
});

test("DG-534 A: an undo made before the delete's answer is saved too, however much is done meanwhile", async () => {
  const page = await openAppPage(TWO_NOTES);
  try {
    let answer;
    page.gates.push(new Promise((resolve) => (answer = resolve)));
    await deleteLastNote();
    await fireSaves();
    await undo();
    for (let i = 0; i < 8; i += 1) await editBoard();
    answer();
    await settle();
    await savesAs(page, ["n1", "n2"], "undone during the save");
    assert.deepEqual(named(page), [page.head.id]);
  } finally {
    await page.close();
  }
});

test("DG-534 B: Keep mine over another person's saved delete is accepted", async () => {
  const page = await openAppPage(TWO_NOTES);
  try {
    await editBoard();
    const mine = text();
    page.theirSave(ONE_NOTE);
    await fireSaves();
    assert.equal(status().kind, "conflict");
    await act(async () => button(document, "Keep mine").click());
    await settle();
    assert.deepEqual(status(), { kind: "saved" });
    assert.equal(page.server.head.yaml, mine);
    assert.deepEqual(named(page), [page.head.id]);
  } finally {
    await page.close();
  }
});

test("DG-534 E: a lost answer to a save that names revisions is retried as the same request and stored once", async () => {
  const page = await openAppPage(TWO_NOTES);
  try {
    await deleteLastNote();
    await fireSaves();
    await undo();
    page.faults.push("lost");
    await fireSaves();
    assert.equal(page.server.stored.length, 2, "stored, answer lost");
    await fireSaves();
    assert.deepEqual(status(), { kind: "saved" });
    assert.equal(page.server.stored.length, 2, "stored once");
    const [lost, retry] = page.saves.slice(-2);
    assert.equal(retry.outcome, "replayed");
    assert.equal(retry.key, lost.key);
    assert.deepEqual(retry.body, lost.body);
    assert.deepEqual(retry.body.returnedFromRevisionIds, [page.head.id]);
  } finally {
    await page.close();
  }
});

test("DG-534 F: a refused whiteboard save names the object in the banner that shows a failed save", async () => {
  const page = await openAppPage(TWO_NOTES);
  try {
    await deleteLastNote();
    await fireSaves();
    // Another thing under the deleted ID: no revision proves it.
    await act(async () =>
      ui.markdownTextStore.set({
        text: TWO_NOTES.replace(
          "- id: n2\n    type: sticky",
          "- id: n2\n    type: text",
        ).replace("w: 160, h: 160 }\n    text: Two", "w: 160 }\n    text: Two"),
      }),
    );
    await fireSaves();
    assert.equal(page.saves.at(-1).outcome, "refused");
    assert.equal(page.server.stored.length, 1);
    assert.equal(status().kind, "invalid");
    assert.match(status().message, /objects\[1\]\.id: The ID "n2" belonged to/);
    const banner = q("managed-save-problem");
    assert.ok(banner?.textContent.includes(status().message), "it is seen");
    assert.doesNotMatch(banner.textContent, /Try again/);
    // Fixed (the note gets an ID of its own), the board saves and the banner goes.
    await act(async () =>
      ui.markdownTextStore.set({ text: text().replace("id: n2", "id: n3") }),
    );
    await fireSaves();
    assert.deepEqual(status(), { kind: "saved" });
    assert.equal(has("managed-save-problem"), false);
  } finally {
    await page.close();
  }
});

for (const [name, before] of [
  [
    "its base revision declares it",
    async (page) => {
      await editBoard();
      return () => page.theirSave(ONE_NOTE);
    },
  ],
  [
    "only an earlier head declares it",
    async () => {
      await deleteLastNote();
      await fireSaves();
      await undo();
      return () => {};
    },
  ],
  [
    "the conflict was already shown",
    async (page) => {
      await editBoard();
      page.theirSave(ONE_NOTE);
      await fireSaves();
      assert.equal(status().kind, "conflict");
      return () => {};
    },
  ],
])
  test(`DG-534: a draft kept over a session end brings a deleted object back when ${name}`, async () => {
    const page = await openAppPage(TWO_NOTES);
    ui.setStorageAccount({ tenantId: "tenant-1", id: "person-1" });
    try {
      const meanwhile = await before(page);
      const mine = text();
      assert.equal(ui.keepForSignIn(ui.managedEditing()), true);
      ui.managedEditing().discard();
      held.clear();
      meanwhile();
      await act(async () =>
        ui.managedEditing().open({
          document: page.server.document,
          etag: page.server.etag,
          head: page.server.head,
        }),
      );
      await settle();
      assert.equal(text(), mine);
      if (status().kind === "conflict") await ui.managedEditing().keepMine();
      else await fireSaves();
      await settle();
      assert.deepEqual(status(), { kind: "saved" });
      assert.equal(page.server.head.yaml, mine);
      assert.deepEqual(boardIds(mine), ["n1", "n2"]);
    } finally {
      ui.setStorageAccount(null);
      await page.close();
    }
  });
