// DG-532 S6: the study's hosted board. Saves go under the document's If-Match and
// expectedRevisionId; a stale save is refused (412 or 409) and the person's edits are kept and
// re-applied on the newer head; a lost acknowledgement is resolved by reading the head, so a save
// that landed is adopted and never written twice. A fake server stands in for the hosted routes;
// it answers as `prepareSave` does (If-Match first, then expectedRevisionId).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  boardText,
  confirmSave,
  keepMyEdits,
  openHostedBoard,
  saveHostedBoard,
  sameValue,
} from "../../src/whiteboard-study/hosted-board.ts";
// Read through the namespace, so a tree without it still reaches the assertions.
import * as hostedBoard from "../../src/whiteboard-study/hosted-board.ts";
import { WB_SMALL } from "../../src/whiteboard-study/sample-board.ts";
import { loadWhiteboard } from "../../src/spec/whiteboard-source.mjs";

class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/** One hosted whiteboard: a revision chain, an ETag per head, and switches for failures. */
function fakeServer(board = WB_SMALL) {
  const revisions = [
    {
      id: "r1",
      parentRevisionId: null,
      yaml: boardText(board),
      schemaVersion: "1",
    },
  ];
  const state = { fail: null, saves: 0 };
  const head = () => revisions.at(-1);
  const etag = () => `"e-${head().id}"`;
  const api = {
    async getDocument() {
      return { value: { headRevisionId: head().id }, etag: etag() };
    },
    async getRevision(_doc, id) {
      const found = revisions.find((r) => r.id === id);
      if (!found) throw new ApiError(404, "not-found");
      return { ...found };
    },
    async saveRevision(_doc, input, ifMatch) {
      if (state.fail === "500") throw new ApiError(500, "internal");
      // A dropped request: no answer, and nothing written.
      if (state.fail === "drop") throw new ApiError(0, "network");
      if (ifMatch !== etag()) throw new ApiError(412, "precondition-failed");
      if (input.expectedRevisionId !== head().id)
        throw new ApiError(409, "conflict");
      const diagnostics = loadWhiteboard(input.yaml).diagnostics;
      if (diagnostics.length) throw new ApiError(422, "invalid-source");
      state.saves += 1;
      revisions.push({
        id: `r${revisions.length + 1}`,
        parentRevisionId: head().id,
        yaml: input.yaml,
        schemaVersion: input.schemaVersion,
      });
      // A lost acknowledgement: the write landed, the answer never arrives.
      if (state.fail === "lost") throw new ApiError(0, "network");
      return { value: { id: head().id }, etag: etag() };
    },
    async uploadMediaPicture() {
      return { value: { id: "entry1", assetId: "m1" }, etag: '"m"' };
    },
  };
  /** Another tab's save on the current head. */
  const otherSave = (edit) => {
    const parsed = structuredClone(
      revisions.length === 1 ? board : boardOf(head().yaml),
    );
    revisions.push({
      id: `r${revisions.length + 1}`,
      parentRevisionId: head().id,
      yaml: boardText(edit(parsed)),
      schemaVersion: "1",
    });
  };
  return { api, state, revisions, head, otherSave };
}

const boardOf = (yaml) => {
  const { board } = loadWhiteboard(yaml);
  assert.ok(board, "the head loads");
  return board;
};
const ids = (board) => board.objects.map((o) => o.id);
const count = (board, id) => board.objects.filter((o) => o.id === id).length;
const sticky = (id, x, text) => ({
  id,
  type: "sticky",
  box: { x, y: 400, w: 160, h: 160 },
  text,
  color: "accent-1",
});
const withObject = (board, object) => ({
  ...board,
  objects: [...board.objects, object],
});
const moved = (board, id, x) => ({
  ...board,
  objects: board.objects.map((o) =>
    o.id === id ? { ...o, box: { ...o.box, x } } : o,
  ),
});

test("a save writes one revision under If-Match and expectedRevisionId", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  assert.equal(base.revisionId, "r1");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  const outcome = await saveHostedBoard(server.api, base, mine);
  assert.equal(outcome.kind, "saved");
  assert.equal(outcome.base.revisionId, "r2");
  assert.equal(outcome.base.etag, '"e-r2"');
  assert.equal(server.state.saves, 1);
  // An unchanged board is not saved again.
  const again = await saveHostedBoard(server.api, outcome.base, mine);
  assert.equal(again.kind, "saved");
  assert.equal(server.state.saves, 1);
});

test("a failed save (500) writes nothing; Try again saves once", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  server.state.fail = "500";
  const failed = await saveHostedBoard(server.api, base, mine);
  assert.deepEqual(failed, { kind: "failed", status: 500 });
  server.state.fail = null;
  const retried = await confirmSave(server.api, base, mine, null);
  assert.equal(retried.kind, "saved");
  assert.equal(server.revisions.length, 2);
  assert.equal(count(boardOf(server.head().yaml), "n9"), 1);
});

test("a lost acknowledgement is adopted on Try again, never written twice", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  server.state.fail = "lost";
  const lost = await saveHostedBoard(server.api, base, mine);
  assert.equal(lost.kind, "lost");
  assert.equal(server.revisions.length, 2, "the write landed");
  server.state.fail = null;
  const confirmed = await confirmSave(server.api, base, mine, lost.sentYaml);
  assert.equal(confirmed.kind, "saved");
  assert.equal(confirmed.base.revisionId, "r2", "adopted the landed save");
  assert.equal(server.revisions.length, 2, "no second revision");
  assert.equal(server.state.saves, 1);
});

test("a lost acknowledgement then a later edit saves only the later edit", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const first = withObject(base.board, sticky("n9", 0, "Mine"));
  server.state.fail = "lost";
  const lost = await saveHostedBoard(server.api, base, first);
  server.state.fail = null;
  const later = moved(first, "n9", 32);
  const confirmed = await confirmSave(server.api, base, later, lost.sentYaml);
  assert.equal(confirmed.kind, "saved");
  assert.equal(server.revisions.length, 3);
  assert.equal(server.revisions[2].parentRevisionId, "r2");
  const head = boardOf(server.head().yaml);
  assert.equal(count(head, "n9"), 1);
  assert.equal(head.objects.find((o) => o.id === "n9").box.x, 32);
});

test("a lost save that never landed is written on Try again", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  const confirmed = await confirmSave(server.api, base, mine, boardText(mine));
  assert.equal(confirmed.kind, "saved");
  assert.equal(server.revisions.length, 2);
});

test("a stale save is refused; Try again stays stale instead of overwriting", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  server.otherSave((b) => withObject(b, sticky("n8", -400, "Theirs")));
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  assert.deepEqual(await saveHostedBoard(server.api, base, mine), {
    kind: "stale",
  });
  // A stale etag with the right revision ID is 412; the reverse is 409; both are stale.
  const head = await openHostedBoard(server.api, "doc");
  assert.equal(
    (await saveHostedBoard(server.api, { ...base, etag: head.etag }, mine))
      .kind,
    "stale",
  );
  assert.equal(
    (await confirmSave(server.api, base, mine, boardText(mine))).kind,
    "stale",
    "a head the save did not write is someone else's",
  );
  assert.equal(server.revisions.length, 2, "nothing overwritten");
});

test("Reload and keep my changes: both saves' edits, each exactly once", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  server.otherSave((b) =>
    moved(withObject(b, sticky("n8", -400, "Theirs")), "s2", 208),
  );
  const mine = moved(
    withObject(base.board, sticky("n9", 0, "Mine")),
    "n1",
    -432,
  );
  assert.equal((await saveHostedBoard(server.api, base, mine)).kind, "stale");
  const head = await openHostedBoard(server.api, "doc");
  const merged = keepMyEdits(base.board, mine, head.board);
  const saved = await saveHostedBoard(server.api, head, merged);
  assert.equal(saved.kind, "saved");
  const final = boardOf(server.head().yaml);
  assert.equal(count(final, "n8"), 1, "their sticky");
  assert.equal(count(final, "n9"), 1, "my sticky");
  assert.equal(
    final.objects.find((o) => o.id === "s2").box.x,
    208,
    "their move",
  );
  assert.equal(final.objects.find((o) => o.id === "n1").box.x, -432, "my move");
  assert.equal(final.objects.length, WB_SMALL.objects.length + 2);
});

/** How many revisions in the chain hold a sticky with `text`, more than once. */
const doubled = (server, text) =>
  server.revisions
    .filter(
      (r) => boardOf(r.yaml).objects.filter((o) => o.text === text).length > 1,
    )
    .map((r) => r.id);

test("a lost acknowledgement, then another tab's save: keep writes my edit once", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  server.state.fail = "lost";
  const lost = await saveHostedBoard(server.api, base, mine);
  assert.equal(lost.kind, "lost");
  server.state.fail = null;
  // Another tab saves r3 on top of the save that landed as r2.
  server.otherSave((b) => withObject(b, sticky("n8", -400, "Theirs")));
  const confirmed = await confirmSave(server.api, base, mine, lost.sentYaml);
  assert.equal(confirmed.kind, "stale", "the head is not the sent text");
  assert.equal(confirmed.adopted?.revisionId, "r2", "my landed save is found");
  assert.equal(confirmed.adopted.yaml, lost.sentYaml);
  assert.equal(server.revisions.length, 3, "Try again wrote nothing");
  // Reload and keep my changes, from the adopted base.
  const head = await openHostedBoard(server.api, "doc");
  const merged = keepMyEdits(confirmed.adopted.board, mine, head.board);
  const saved = await saveHostedBoard(server.api, head, merged);
  assert.equal(saved.kind, "saved");
  assert.equal(server.revisions.length, 3, "my edit is in the head already");
  const final = boardOf(server.head().yaml);
  assert.equal(
    final.objects.filter((o) => o.text === "Mine").length,
    1,
    "one Mine sticky",
  );
  assert.equal(count(final, "n8"), 1, "their sticky");
  assert.deepEqual(doubled(server, "Mine"), [], "no revision holds it twice");
});

test("the head holds the sent text on another parent: stale, nothing adopted", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  const sentYaml = boardText(mine);
  // Another tab adds n8, then writes exactly my text on top of it.
  server.otherSave((b) => withObject(b, sticky("n8", -400, "Theirs")));
  server.otherSave(() => structuredClone(mine));
  assert.equal(server.head().yaml, sentYaml);
  assert.equal(server.head().parentRevisionId, "r2");
  const confirmed = await confirmSave(server.api, base, mine, sentYaml);
  assert.deepEqual(confirmed, { kind: "stale" });
  assert.equal(server.revisions.length, 3, "nothing written");
});

test("a failed read while looking for my save settles as failed", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  server.state.fail = "lost";
  const lost = await saveHostedBoard(server.api, base, mine);
  server.state.fail = null;
  server.otherSave((b) => withObject(b, sticky("n8", -400, "Theirs")));
  const api = {
    ...server.api,
    async getRevision(doc, id) {
      if (id === "r2") throw new ApiError(500, "internal");
      return server.api.getRevision(doc, id);
    },
  };
  assert.deepEqual(await confirmSave(api, base, mine, lost.sentYaml), {
    kind: "failed",
    status: 500,
  });
});

/** `n` raw revisions on the head, each another tab's save of `yaml` (no parsing, so fast). */
const pushOthers = (server, n, yaml) => {
  for (let k = 0; k < n; k++)
    server.revisions.push({
      id: `r${server.revisions.length + 1}`,
      parentRevisionId: server.head().id,
      yaml,
      schemaVersion: "1",
    });
};

test("my save is found under a long chain of other saves (no 20-revision bound)", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  server.state.fail = "lost";
  const lost = await saveHostedBoard(server.api, base, mine);
  server.state.fail = null;
  for (let n = 0; n < 25; n++) server.otherSave((b) => moved(b, "s2", n * 8));
  const confirmed = await confirmSave(server.api, base, mine, lost.sentYaml);
  assert.equal(confirmed.kind, "stale");
  assert.equal(confirmed.adopted?.revisionId, "r2", "found 25 saves back");
});

test("past the read ceiling the outcome is unchecked, not stale", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  server.state.fail = "lost";
  const lost = await saveHostedBoard(server.api, base, mine);
  server.state.fail = null;
  pushOthers(server, 10, boardText(moved(mine, "s2", 8)));
  let reads = 0;
  const api = {
    ...server.api,
    async getRevision(doc, id) {
      reads += 1;
      return server.api.getRevision(doc, id);
    },
  };
  const confirmed = await confirmSave(api, base, mine, lost.sentYaml, 5);
  assert.deepEqual(confirmed, { kind: "unchecked" });
  // The head's own read, then at most 5 along the chain.
  assert.ok(reads <= 6, `read ${reads} revisions`);
  assert.equal(server.revisions.length, 12, "nothing written");
});

test("a revision the study can't read, met while looking for my save, settles as failed", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const mine = withObject(base.board, sticky("n9", 0, "Mine"));
  // The text the lost save sent is one the study can't parse; another tab saved after it.
  const unreadable = "kind: whiteboard\nobjects: [\n";
  pushOthers(server, 1, unreadable);
  pushOthers(server, 1, boardText(mine));
  const confirmed = await confirmSave(server.api, base, mine, unreadable);
  assert.equal(confirmed.kind, "failed", JSON.stringify(confirmed));
  assert.equal(confirmed.status, 422);
});

test("Discard my changes: the head as the other save left it", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  server.otherSave((b) => withObject(b, sticky("n8", -400, "Theirs")));
  const head = await openHostedBoard(server.api, "doc");
  assert.deepEqual(ids(head.board), [...ids(base.board), "n8"]);
});

test("keepMyEdits: an ID both sides added gets a fresh ID and its references follow", () => {
  const base = structuredClone(WB_SMALL);
  const head = withObject(base, sticky("n4", -400, "Theirs"));
  const mine = {
    ...withObject(base, sticky("n4", 0, "Mine")),
  };
  mine.objects = mine.objects.map((o) =>
    o.id === "f2" ? { ...o, members: [...o.members, "n4"] } : o,
  );
  mine.objects.push({
    id: "c9",
    type: "connector",
    from: { object: "n4", anchor: "left" },
    to: { object: "s2", anchor: "right" },
  });
  const merged = keepMyEdits(base, mine, head);
  assert.equal(merged.objects.find((o) => o.id === "n4").text, "Theirs");
  const mineNow = merged.objects.find(
    (o) => o.type === "sticky" && o.text === "Mine",
  );
  assert.notEqual(mineNow.id, "n4");
  assert.equal(
    merged.objects.find((o) => o.id === "c9").from.object,
    mineNow.id,
  );
  assert.ok(
    merged.objects.find((o) => o.id === "f2").members.includes(mineNow.id),
  );
  assert.equal(new Set(ids(merged)).size, merged.objects.length);
  assert.deepEqual(loadWhiteboard(boardText(merged)).diagnostics, []);
});

test("keepMyEdits: two people drawing the same sticky under one ID keep both", () => {
  const base = structuredClone(WB_SMALL);
  const drawn = sticky("n4", 0, "");
  const head = withObject(base, drawn);
  const mine = withObject(base, structuredClone(drawn));
  const merged = keepMyEdits(base, mine, head);
  const blanks = merged.objects.filter(
    (o) => o.type === "sticky" && o.text === "",
  );
  assert.equal(blanks.length, 2, "theirs and mine");
  assert.equal(new Set(ids(merged)).size, merged.objects.length);
});

test("keepMyEdits: my edit of an object the other save removed comes back under a new ID", () => {
  const base = structuredClone(WB_SMALL);
  const head = { ...base, objects: base.objects.filter((o) => o.id !== "n3") };
  const mine = moved(base, "n3", 832);
  const merged = keepMyEdits(base, mine, head);
  assert.equal(count(merged, "n3"), 0, "a removed ID is never reused");
  const back = merged.objects.filter(
    (o) => o.type === "sticky" && o.box.x === 832,
  );
  assert.equal(back.length, 1);
});

test("keepMyEdits: my removal stays removed; untouched objects keep the head's version", () => {
  const base = structuredClone(WB_SMALL);
  const head = moved(base, "s3", 512);
  const mine = { ...base, objects: base.objects.filter((o) => o.id !== "t1") };
  const merged = keepMyEdits(base, mine, head);
  assert.equal(count(merged, "t1"), 0);
  assert.equal(merged.objects.find((o) => o.id === "s3").box.x, 512);
});

test("sameValue ignores key order and undefined keys", () => {
  assert.ok(sameValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 }));
  assert.ok(sameValue({ a: 1, x: undefined }, { a: 1 }));
  assert.ok(!sameValue({ a: 1 }, { a: 2 }));
  assert.ok(!sameValue([1], { 0: 1 }));
});

// ---- The editor's link (`useHostedBoard`), rendered in a DOM ----------------------------------

let hookModule = null;
/** Sets up a DOM once and loads the hook through Vite (it imports the managed client). */
async function loadHook() {
  if (hookModule) return hookModule;
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM("<!doctype html><html><body></body></html>", {
    pretendToBeVisual: true,
    url: "http://localhost/",
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  for (const name of Object.getOwnPropertyNames(dom.window))
    if (/^[A-Z]/.test(name) && !(name in globalThis))
      globalThis[name] = dom.window[name];
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { runnerImport } = await import("vite");
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const hook = (
    await runnerImport(`${root}/src/whiteboard-study/use-hosted-board.ts`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
  const React = await import("react");
  const { createRoot } = await import("react-dom/client");
  hookModule = { hook, React, createRoot };
  return hookModule;
}

const RETIRED = new Set();

/** Renders `useHostedBoard` on `initial`; `seen.link` is its latest value, `seen.edit` an edit. */
async function mountLink(api, initial, mediaDocumentId = null) {
  const { hook, React, createRoot } = await loadHook();
  const seen = {};
  function Probe() {
    const [board, setBoard] = React.useState(initial.board);
    const boardRef = React.useRef(board);
    const replaceBoard = React.useCallback((next) => {
      boardRef.current = next;
      setBoard(next);
    }, []);
    seen.link = hook.useHostedBoard({
      initial,
      mediaDocumentId,
      board,
      boardRef,
      replaceBoard,
      retired: RETIRED,
      api,
    });
    seen.board = board;
    seen.edit = replaceBoard;
    return null;
  }
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  React.act(() => reactRoot.render(React.createElement(Probe)));
  const wait = (ms = 0) =>
    React.act(async () => {
      await new Promise((r) => setTimeout(r, ms));
      for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    });
  return {
    seen,
    act: React.act,
    wait,
    /** Past the save pause, and the save's answer. */
    saved: () => wait(hook.SAVE_PAUSE_MS + 100),
    unmount: () => React.act(() => reactRoot.unmount()),
  };
}

test("the editor: lost acknowledgement, another tab's save, keep: my edit once", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const view = await mountLink(server.api, base);
  try {
    server.state.fail = "lost";
    view.act(() =>
      view.seen.edit(withObject(view.seen.board, sticky("n9", 0, "Mine"))),
    );
    await view.saved();
    assert.equal(view.seen.link.saveState, "lost");
    server.state.fail = null;
    server.otherSave((b) => withObject(b, sticky("n8", -400, "Theirs")));
    view.act(() => view.seen.link.tryAgain());
    await view.wait();
    assert.equal(view.seen.link.saveState, "stale");
    assert.equal(server.revisions.length, 3, "Try again wrote nothing");
    view.act(() => view.seen.link.keepMine());
    await view.wait();
    assert.equal(view.seen.link.saveState, "saved");
    await view.saved();
    assert.equal(view.seen.link.saveState, "saved");
    assert.equal(server.revisions.length, 3, "my edit is in the head already");
    const final = boardOf(server.head().yaml);
    assert.equal(
      final.objects.filter((o) => o.text === "Mine").length,
      1,
      "one Mine sticky",
    );
    assert.equal(count(final, "n8"), 1, "their sticky");
    assert.deepEqual(doubled(server, "Mine"), [], "no revision holds it twice");
    assert.equal(
      view.seen.board.objects.filter((o) => o.text === "Mine").length,
      1,
      "the editor shows it once",
    );
  } finally {
    view.unmount();
  }
});

test("the editor: Discard my changes also drops a failed upload and records its filed pictures", async () => {
  const server = fakeServer();
  let uploads = 0;
  const api = {
    ...server.api,
    async uploadMediaPicture() {
      uploads += 1;
      if (uploads === 2) throw new ApiError(0, "network");
      return {
        value: { id: `entry${uploads}`, assetId: `m${uploads}` },
        etag: '"m"',
      };
    },
  };
  const base = await openHostedBoard(api, "doc");
  const view = await mountLink(api, base, "media-doc");
  const info = console.info;
  const notes = [];
  console.info = (...args) => notes.push(args.join(" "));
  try {
    let placed = null;
    const file = (name) => new File(["x"], name, { type: "image/png" });
    view.act(() =>
      view.seen.link.uploadPictures([file("a.png"), file("b.png")], (ids) => {
        placed = ids;
      }),
    );
    await view.wait();
    assert.equal(view.seen.link.problem, "upload", "the upload failed");
    // A stale save at the same time: the person discards their changes.
    server.otherSave((b) => withObject(b, sticky("n8", -400, "Theirs")));
    view.act(() =>
      view.seen.edit(withObject(view.seen.board, sticky("n9", 0, "Mine"))),
    );
    await view.saved();
    assert.equal(view.seen.link.saveState, "stale");
    view.act(() => view.seen.link.discardMine());
    await view.wait();
    assert.equal(view.seen.link.saveState, "saved");
    assert.equal(view.seen.link.problem, null, "no upload left pending");
    assert.equal(placed, null, "nothing placed");
    assert.deepEqual(view.seen.link.orphanMediaIds, ["m1"]);
    assert.ok(
      notes.some((n) => n.includes("m1")),
      "noted on the console",
    );
    view.act(() => view.seen.link.tryAgain());
    await view.wait();
    assert.equal(uploads, 2, "Try again uploads nothing after a discard");
  } finally {
    console.info = info;
    view.unmount();
  }
});

/** One sticky with `text` on the server's head, exactly once. */
const textOnce = (server, text) =>
  boardOf(server.head().yaml).objects.filter((o) => o.text === text).length;

test("the editor: two lost answers in a row, an edit between: saved, each sticky once", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const view = await mountLink(server.api, base);
  try {
    server.state.fail = "lost";
    view.act(() =>
      view.seen.edit(withObject(view.seen.board, sticky("n9", 0, "Mine"))),
    );
    await view.saved();
    assert.equal(view.seen.link.saveState, "lost");
    view.act(() =>
      view.seen.edit(withObject(view.seen.board, sticky("n10", 200, "Second"))),
    );
    // Try again adopts r2 and saves the later edit as r3; that answer is lost too.
    view.act(() => view.seen.link.tryAgain());
    await view.wait();
    assert.equal(view.seen.link.saveState, "lost");
    assert.equal(server.revisions.length, 3);
    server.state.fail = null;
    view.act(() => view.seen.link.tryAgain());
    await view.wait();
    assert.equal(view.seen.link.saveState, "saved", "no false stale");
    assert.equal(server.revisions.length, 3, "r3 adopted, nothing rewritten");
    assert.equal(textOnce(server, "Mine"), 1);
    assert.equal(textOnce(server, "Second"), 1);
    assert.deepEqual(doubled(server, "Mine"), []);
    assert.deepEqual(doubled(server, "Second"), []);
  } finally {
    view.unmount();
  }
});

test("the editor: a save that never landed, an edit, then a landed lost save: saved, each once", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const view = await mountLink(server.api, base);
  try {
    server.state.fail = "drop";
    view.act(() =>
      view.seen.edit(withObject(view.seen.board, sticky("n9", 0, "Mine"))),
    );
    await view.saved();
    assert.equal(view.seen.link.saveState, "lost");
    assert.equal(server.revisions.length, 1, "the first save never landed");
    view.act(() =>
      view.seen.edit(withObject(view.seen.board, sticky("n10", 200, "Second"))),
    );
    // Try again writes r2 on r1; its answer is lost.
    server.state.fail = "lost";
    view.act(() => view.seen.link.tryAgain());
    await view.wait();
    assert.equal(view.seen.link.saveState, "lost");
    assert.equal(server.revisions.length, 2);
    server.state.fail = null;
    view.act(() => view.seen.link.tryAgain());
    await view.wait();
    assert.equal(view.seen.link.saveState, "saved", "no false stale");
    assert.equal(server.revisions.length, 2, "r2 adopted, nothing rewritten");
    assert.equal(textOnce(server, "Mine"), 1);
    assert.equal(textOnce(server, "Second"), 1);
  } finally {
    view.unmount();
  }
});

test("the editor: unchecked offers only Discard; keep writes nothing", async () => {
  const server = fakeServer();
  const base = await openHostedBoard(server.api, "doc");
  const view = await mountLink(server.api, base);
  try {
    server.state.fail = "lost";
    const mine = withObject(view.seen.board, sticky("n9", 0, "Mine"));
    view.act(() => view.seen.edit(mine));
    await view.saved();
    assert.equal(view.seen.link.saveState, "lost");
    server.state.fail = null;
    // More saves from another tab than the walk may read.
    const ceiling = hostedBoard.CONFIRM_WALK_CEILING;
    assert.equal(typeof ceiling, "number");
    pushOthers(
      server,
      ceiling + 2,
      boardText(withObject(mine, sticky("n8", -400, "Theirs"))),
    );
    const length = server.revisions.length;
    view.act(() => view.seen.link.tryAgain());
    await view.wait();
    assert.equal(view.seen.link.problem, "unchecked");
    assert.equal(view.seen.link.saveState, "stale");
    view.act(() => view.seen.link.keepMine());
    await view.saved();
    assert.equal(server.revisions.length, length, "keep wrote nothing");
    assert.equal(view.seen.link.problem, "unchecked");
    view.act(() => view.seen.link.discardMine());
    await view.wait();
    assert.equal(view.seen.link.saveState, "saved");
    assert.equal(view.seen.link.problem, null);
    assert.ok(
      view.seen.board.objects.some((o) => o.id === "n8"),
      "the head",
    );
    assert.equal(server.revisions.length, length, "discard wrote nothing");
  } finally {
    view.unmount();
  }
});

test("the editor: Cancel after a failed second upload places nothing and records the first", async () => {
  const server = fakeServer();
  let uploads = 0;
  const api = {
    ...server.api,
    async uploadMediaPicture() {
      uploads += 1;
      if (uploads === 2) throw new ApiError(0, "network");
      return {
        value: { id: `entry${uploads}`, assetId: `m${uploads}` },
        etag: '"m"',
      };
    },
  };
  const base = await openHostedBoard(api, "doc");
  const view = await mountLink(api, base, "media-doc");
  const info = console.info;
  console.info = () => {};
  try {
    let placed = null;
    const file = (name) => new File(["x"], name, { type: "image/png" });
    view.act(() =>
      view.seen.link.uploadPictures([file("a.png"), file("b.png")], (ids) => {
        placed = ids;
      }),
    );
    await view.wait();
    assert.equal(view.seen.link.problem, "upload");
    view.act(() => view.seen.link.cancelUpload());
    await view.wait();
    assert.equal(view.seen.link.problem, null);
    assert.equal(placed, null, "nothing placed");
    assert.deepEqual(view.seen.link.orphanMediaIds, ["m1"]);
    assert.equal(server.revisions.length, 1, "nothing saved");
  } finally {
    console.info = info;
    view.unmount();
  }
});
