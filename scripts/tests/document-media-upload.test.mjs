/**
 * DG-157 task 6: the picture upload queue, the paste path into Media, and the insert text. The
 * queue runs on a fake upload function; the paste path on a fake editor and a fake toast.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const queueModule = await load("src/managed/authoring/media-upload-queue.ts");
const images = await load("src/managed/authoring/images.ts");
const { mediaNameProblem } = await load("src/managed/document-media.ts");
const { ManagedApiError } = await load("src/managed/client.ts");

const ASSET = "0b8f6c1e-3a52-4d7e-9c41-5f2a7d9e1b30";
const file = (name, type = "image/png") =>
  new File([new Uint8Array([1, 2, 3, 4])], name, { type });
const itemFor = (n, over = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  folderId: null,
  name: `Picture ${n}`,
  kind: "picture",
  assetId: `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
  contentType: "image/png",
  byteLength: 4,
  contentHash: `sha256:${"a".repeat(64)}`,
  createdAt: "2026-10-17T10:00:00.000Z",
  createdBy: null,
  linkedInHead: false,
  etag: '"e"',
  ...over,
});

/** A fake upload whose calls the test settles by hand. */
function fakeUpload() {
  const calls = [];
  const upload = (f, input, options) =>
    new Promise((resolve, reject) => {
      const call = {
        file: f,
        input,
        options,
        resolve: (item) => resolve(item ?? itemFor(calls.length)),
        reject,
      };
      options.signal.addEventListener("abort", () =>
        reject(new DOMException("The upload was cancelled.", "AbortError")),
      );
      calls.push(call);
    });
  return { calls, upload };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const statuses = (queue) => queue.get().map((e) => e.state.status);

test("default names: no extension, trimmed, 100 characters, Picture when empty", () => {
  const { defaultMediaName } = queueModule;
  assert.equal(defaultMediaName("Shot (1).png"), "Shot (1)");
  assert.equal(defaultMediaName("  spaced  .png"), "spaced");
  assert.equal(defaultMediaName("archive.tar.png"), "archive.tar");
  assert.equal(defaultMediaName("noext"), "noext");
  assert.equal(defaultMediaName(".png"), ".png", "a leading dot is a name");
  assert.equal(defaultMediaName("   .png"), "Picture");
  assert.equal(defaultMediaName("  "), "Picture");
  assert.equal([...defaultMediaName(`${"x".repeat(150)}.png`)].length, 100);
  assert.equal([...defaultMediaName(`${"😀".repeat(120)}.png`)].length, 100);
});

test("default names drop bidi controls but keep zero-width joiners", () => {
  const { defaultMediaName } = queueModule;
  assert.equal(defaultMediaName("in\u202Egnp.exe.png"), "ingnp.exe");
  assert.equal(
    defaultMediaName(
      "\u202A\u202B\u202C\u202D\u202Ea\u2066\u2067\u2068\u2069b.png",
    ),
    "ab",
  );
  assert.equal(defaultMediaName("\u202E.png"), "Picture");
  const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
  assert.equal(defaultMediaName(`${family}.png`), family);
});

test("one request at a time, in order, with progress and a checking phase", async () => {
  const { calls, upload } = fakeUpload();
  const queue = queueModule.createMediaUploadQueue({ upload });
  queue.add([file("a.png"), file("b.png"), file("c.png")], "folder-1");
  await tick();
  assert.equal(calls.length, 1, "concurrency 1");
  assert.deepEqual(statuses(queue), ["uploading", "waiting", "waiting"]);
  assert.deepEqual(calls[0].input, { name: "a", folderId: "folder-1" });

  calls[0].options.onProgress(2, 4);
  assert.deepEqual(queue.get()[0].state, {
    status: "uploading",
    sent: 2,
    total: 4,
  });
  calls[0].options.onProgress(4, 4);
  assert.equal(queue.get()[0].state.status, "checking");

  calls[0].resolve();
  await tick();
  assert.equal(queue.get()[0].state.status, "added");
  assert.equal(calls.length, 2, "the next file starts after the first");
  assert.equal(calls[1].file.name, "b.png");
  calls[1].resolve();
  await tick();
  calls[2].resolve();
  await tick();
  assert.deepEqual(statuses(queue), ["added", "added", "added"]);
  assert.deepEqual(
    calls.map((c) => c.file.name),
    ["a.png", "b.png", "c.png"],
  );
});

test("a failure shows the error's own message, then Retry uploads that file again", async () => {
  const { calls, upload } = fakeUpload();
  const queue = queueModule.createMediaUploadQueue({ upload });
  const [first] = queue.add([file("a.png"), file("b.png")], null);
  await tick();
  calls[0].reject(
    new ManagedApiError(422, "validation-failed", "That picture is too big."),
  );
  await tick();
  assert.deepEqual(queue.get()[0].state, {
    status: "failed",
    message: "That picture is too big.",
    retryable: true,
  });
  assert.equal(calls.length, 2, "the queue goes on with the next file");
  // A dropped connection reads as its own sentence, not the generic one.
  calls[1].reject(
    new Error("The upload took too long or the connection dropped."),
  );
  await tick();
  assert.equal(
    queue.get()[1].state.message,
    "The upload took too long or the connection dropped.",
  );
  queue.retry(first);
  await tick();
  assert.equal(calls.length, 3);
  assert.equal(calls[2].file.name, "a.png");
  assert.deepEqual(calls[2].input, { name: "a", folderId: null });
  calls[2].resolve();
  await tick();
  assert.equal(queue.get()[0].state.status, "added");
});

test("remove drops a waiting or failed file, never one in flight or added", async () => {
  const { calls, upload } = fakeUpload();
  const queue = queueModule.createMediaUploadQueue({ upload });
  const [a, b, c] = queue.add(
    [file("a.png"), file("b.png"), file("c.png")],
    null,
  );
  await tick();
  queue.remove(a);
  assert.equal(queue.get().length, 3, "in flight stays");
  queue.remove(b);
  assert.deepEqual(
    queue.get().map((e) => e.id),
    [a, c],
  );
  calls[0].reject(new ManagedApiError(422, "x", "No."));
  await tick();
  queue.remove(a);
  assert.deepEqual(
    queue.get().map((e) => e.id),
    [c],
  );
  calls[1].resolve();
  await tick();
  queue.remove(c);
  assert.equal(queue.get().length, 1, "an added file stays");
});

test("closing cancels the waiting files and aborts the running upload; added ones stay", async () => {
  const { calls, upload } = fakeUpload();
  const queue = queueModule.createMediaUploadQueue({ upload });
  queue.add([file("a.png"), file("b.png"), file("c.png")], null);
  await tick();
  calls[0].resolve();
  await tick();
  assert.equal(calls.length, 2);
  queue.cancelAll();
  await tick();
  assert.equal(calls[1].options.signal.aborted, true);
  assert.deepEqual(statuses(queue), ["added", "cancelled", "cancelled"]);
  assert.equal(calls.length, 2, "nothing starts after the close");
});

test("a type the client knows is unsupported fails at once with the paste sentence and is not uploaded", async () => {
  const { calls, upload } = fakeUpload();
  const queue = queueModule.createMediaUploadQueue({ upload });
  const [bad] = queue.add([file("a.gif", "image/gif"), file("b.png")], null);
  await tick();
  assert.deepEqual(queue.get()[0].state, {
    status: "failed",
    message: images.IMAGE_LABELS.type,
    retryable: false,
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file.name, "b.png");
  queue.retry(bad);
  await tick();
  assert.equal(calls.length, 1, "retrying an unsupported type does nothing");
});

test("a subscriber hears every change, and the announcements follow the files", async () => {
  const { calls, upload } = fakeUpload();
  const queue = queueModule.createMediaUploadQueue({ upload });
  let heard = 0;
  const off = queue.subscribe(() => (heard += 1));
  let before = queue.get();
  const spoken = [];
  const step = () => {
    const after = queue.get();
    spoken.push(...queueModule.announcementsBetween(before, after));
    before = after;
  };
  queue.add([file("a.png"), file("b.png")], null);
  step();
  calls[0].options.onProgress(4, 4);
  step();
  calls[0].resolve();
  await tick();
  step();
  calls[1].reject(new ManagedApiError(422, "x", "Not a picture."));
  await tick();
  step();
  assert.deepEqual(spoken, [
    "Uploading a.png.",
    "a.png added.",
    "Uploading b.png.",
    "b.png failed. Not a picture.",
    "1 of 2 pictures added.",
  ]);
  off();
  const count = heard;
  queue.remove(queue.get()[1].id);
  assert.equal(heard, count, "an unsubscribed listener hears nothing");
  assert.equal(
    queueModule.summarySentence([queue.get()[0]]),
    "1 of 1 picture added",
  );
});

test("status sentences", () => {
  const s = queueModule.statusSentence;
  assert.equal(s({ status: "waiting" }), "Waiting");
  assert.equal(s({ status: "uploading", sent: 1, total: 4 }), "Uploading, 25%");
  assert.equal(s({ status: "checking" }), "Checking");
  assert.equal(s({ status: "cancelled" }), "Cancelled");
});

// ── Paste ──────────────────────────────────────────────────────────────────────────────

function fakeEditor(text) {
  const state = { text, marks: new Set() };
  const host = {
    mark: () => {
      const mark = { at: state.text.length };
      state.marks.add(mark);
      return mark;
    },
    place: (mark, insert) => {
      state.marks.delete(mark);
      state.text =
        state.text.slice(0, mark.at) + insert + state.text.slice(mark.at);
      return true;
    },
    release: (mark) => state.marks.delete(mark),
  };
  return { state, host };
}
const idleEditing = () => ({
  holdSaves: () => () => {},
  idle: async () => {},
});
function fakeToast() {
  const log = [];
  return {
    log,
    loading: (message, o) => log.push(["loading", message, o.id]),
    dismiss: (id) => log.push(["dismiss", id]),
    error: (message, o) => log.push(["error", message, o.id, o.description]),
  };
}
function fakeClient(outcome) {
  const calls = [];
  return {
    calls,
    uploadMediaPicture: async (documentId, input) => {
      calls.push({ documentId, input });
      if (outcome instanceof Error) throw outcome;
      return { value: itemFor(9, { assetId: ASSET }), etag: '"e"' };
    },
  };
}

test("a pasted picture goes to Media's top level as 'Pasted picture', shows the notice, links it and dismisses the notice", async () => {
  const { state, host } = fakeEditor("Intro\n");
  const client = fakeClient();
  const toast = fakeToast();
  const written = [];
  const outcome = await images.attachPastedPicture({
    file: file("clip.png"),
    host,
    editing: idleEditing(),
    upload: (f) =>
      images.uploadPastedPicture(client, "doc-1", f, (run) => {
        written.push("write");
        return run();
      }),
    stillCurrent: () => true,
    notices: toast,
    noticeId: "n1",
  });
  assert.equal(outcome, "inserted");
  assert.equal(state.text, `Intro\n![clip](asset:${ASSET})`);
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].documentId, "doc-1");
  assert.equal(client.calls[0].input.name, "Pasted picture");
  assert.equal(client.calls[0].input.contentType, "image/png");
  assert.equal("folderId" in client.calls[0].input, false, "no folder sent");
  assert.deepEqual(written, ["write"]);
  assert.deepEqual(toast.log, [
    ["loading", "Adding picture…", "n1"],
    ["dismiss", "n1"],
  ]);
});

test("a failed paste upload replaces the notice in place with the error and changes nothing", async () => {
  const { state, host } = fakeEditor("Intro\n");
  const client = fakeClient(
    new ManagedApiError(422, "validation-failed", "That image is not allowed."),
  );
  const toast = fakeToast();
  const outcome = await images.attachPastedPicture({
    file: file("clip.png"),
    host,
    editing: idleEditing(),
    upload: (f) => images.uploadPastedPicture(client, "doc-1", f),
    stillCurrent: () => true,
    notices: toast,
    noticeId: "n1",
  });
  assert.equal(outcome, "failed");
  assert.equal(state.text, "Intro\n");
  assert.deepEqual(toast.log, [
    ["loading", "Adding picture…", "n1"],
    ["error", images.IMAGE_LABELS.failed, "n1", "That image is not allowed."],
  ]);
});

test("the paste rules are unchanged: one picture is ours, text wins", () => {
  const one = file("a.png");
  assert.equal(images.decidePaste([one]).kind, "one");
  assert.equal(images.decidePaste([one], "some text").kind, "ignore");
  assert.equal(images.decidePaste([one, file("b.png")]).kind, "several");
});

// ── Insert text ────────────────────────────────────────────────────────────────────────

test("ticked pictures insert in order, one link each, separated by blank lines", () => {
  const text = images.insertMarkdownFor([
    { name: "Overview", assetId: "a1" },
    { name: "Figure 1.2 (draft) [x]", assetId: "a2" },
    { name: "", assetId: "a3" },
  ]);
  assert.equal(
    text,
    "![Overview](asset:a1)\n\n![Figure 1.2 draft x](asset:a2)\n\n![image](asset:a3)",
  );
  assert.equal(images.insertMarkdownFor([]), "");
});

// ── Dialog logic ───────────────────────────────────────────────────────────────────────

test("list box keys: arrows, Home and End move, Space ticks, Enter inserts", () => {
  const k = queueModule.listboxKey;
  assert.deepEqual(k("ArrowDown", 0, 3), { kind: "move", index: 1 });
  assert.deepEqual(k("ArrowDown", 2, 3), { kind: "move", index: 2 });
  assert.deepEqual(k("ArrowUp", 0, 3), { kind: "move", index: 0 });
  assert.deepEqual(k("Home", 2, 3), { kind: "move", index: 0 });
  assert.deepEqual(k("End", 0, 3), { kind: "move", index: 2 });
  assert.deepEqual(k(" ", 1, 3), { kind: "toggle" });
  assert.deepEqual(k("Enter", 1, 3), { kind: "insert" });
  assert.deepEqual(k("a", 1, 3), { kind: "none" });
  assert.deepEqual(k("Enter", 0, 0), { kind: "none" });
});

test("the list box shows this dialog's pictures first and ticks nothing", () => {
  const added = itemFor(5, { name: "Zeta" });
  const entries = [
    {
      id: "u1",
      file: file("z.png"),
      name: "Zeta",
      folderId: null,
      state: { status: "added", item: added },
    },
    {
      id: "u2",
      file: file("f.png"),
      name: "F",
      folderId: null,
      state: { status: "failed", message: "x", retryable: true },
    },
  ];
  const listing = {
    folders: [],
    items: [itemFor(2, { name: "Beta" }), added, itemFor(1, { name: "Alpha" })],
  };
  const pictures = queueModule.listboxPictures(entries, listing);
  assert.deepEqual(
    pictures.map((p) => p.name),
    ["Zeta", "Alpha", "Beta"],
  );
  // Before the listing reloads, the just-added picture is already there.
  assert.deepEqual(
    queueModule.listboxPictures(entries, null).map((p) => p.name),
    ["Zeta"],
  );
});

test("folder options and paths", () => {
  const folder = (id, parentId, name) => ({
    id,
    parentId,
    name,
    createdAt: "",
    etag: "",
  });
  const folders = [
    folder("f1", null, "Diagrams"),
    folder("f2", "f1", "Q3"),
    folder("f3", null, "Alpha"),
  ];
  const options = queueModule.folderOptions({ folders, items: [] });
  assert.deepEqual(
    options.map((o) => [o.value, o.label, o.depth]),
    [
      ["top", "Media", 0],
      ["f3", "Alpha", 1],
      ["f1", "Diagrams", 1],
      ["f2", "Q3", 2],
    ],
  );
  assert.equal(queueModule.folderPath(folders, "f2"), "Media / Diagrams / Q3");
  assert.equal(queueModule.folderPath(folders, null), "Media");
});

test("default names never keep control characters and always pass the name rule", () => {
  const { defaultMediaName } = queueModule;
  assert.equal(defaultMediaName("a\tb\nc.png"), "a b c");
  assert.equal(defaultMediaName("a \t\n  b.png"), "a b");
  assert.equal(defaultMediaName("\u0007\u0000.png"), "Picture");
  for (const name of ["x\u0001y.png", "\n\n", `${"a\n".repeat(80)}.png`])
    assert.equal(
      mediaNameProblem(defaultMediaName(name)),
      null,
      JSON.stringify(name),
    );
  assert.ok(/^[^\p{Cc}]+$/u.test(defaultMediaName("p\u0085q\u009f.png")));
});

test("a folder created a moment ago is a choice before the listing contains it", () => {
  const folder = (id, parentId, name) => ({
    id,
    parentId,
    name,
    createdAt: "",
    etag: "",
  });
  const made = folder("f9", null, "New");
  const listing = { folders: [folder("f1", null, "Old")], items: [] };
  assert.deepEqual(
    queueModule.folderOptions(listing, [made]).map((o) => o.value),
    ["top", "f9", "f1"],
  );
  const values = queueModule.folderOptions(listing, [made]).map((o) => o.value);
  assert.ok(values.includes("f9"));
  // Once the listing has it, it is not listed twice.
  const both = { folders: [...listing.folders, made], items: [] };
  assert.equal(
    queueModule.folderOptions(both, [made]).filter((o) => o.value === "f9")
      .length,
    1,
  );
  assert.ok(
    queueModule.folderOptions(null, [made]).some((o) => o.value === "f9"),
  );
});

test("Escape inside the folder-name field stays in the field", () => {
  const inside = {
    closest: (s) => (s === "[data-media-folder-name]" ? {} : null),
  };
  const outside = { closest: () => null };
  assert.equal(queueModule.escapeStaysInFolderName(inside), true);
  assert.equal(queueModule.escapeStaysInFolderName(outside), false);
  assert.equal(queueModule.escapeStaysInFolderName(null), false);
});
