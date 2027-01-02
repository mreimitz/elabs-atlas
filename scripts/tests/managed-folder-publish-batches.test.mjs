/**
 * DG-341 deliverable B: a big folder publishes in batches from the browser. The client sends
 * continue and stop as the contract names them; the loop keeps calling continue until the
 * publication is approved, stops at a failed batch and resumes from it (Try again, or after the
 * dialog is opened again); the dialog finds a publication still running; every new state has
 * plain words, and no text speaks of the old 50-document cap. No network.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  SUBJECT,
  managedValidator,
  respond,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const fp = await load("src/managed/folder-publications.ts");
const { createManagedClient } = await load("src/managed/client.ts");
const { FolderPublicationStatusBadge } = await load(
  "src/managed/folder-publication-rows.tsx",
);

const NOW = "2026-11-10T10:00:00.000Z";
const source = uuid();
const destination = uuid();
const publicFolder = uuid();
const docA = uuid();
const docB = uuid();
const ID = uuid();
const copyA = uuid();
const copyB = uuid();

function progress(overrides = {}) {
  return {
    folders: 3,
    foldersDone: 3,
    documents: 60,
    documentsDone: 0,
    batches: 1,
    failure: null,
    stoppedActorId: null,
    stoppedAt: null,
    ...overrides,
  };
}

const validateBody = managedValidator("FolderPublication");
/** Every fixture body is schema-valid and passes the client's guard before a test uses it. */
function checked(body) {
  assert.equal(validateBody(body), true, JSON.stringify(validateBody.errors));
  assert.deepEqual(fp.parseFolderPublication(body), body);
  return body;
}

function publication(overrides = {}) {
  return checked({
    id: ID,
    mode: "direct",
    status: "publishing",
    access: "everyone",
    people: [],
    requesterId: SUBJECT,
    sourceFolderId: source,
    destinationFolderId: destination,
    publicFolderId: publicFolder,
    summary: "",
    createdAt: NOW,
    decisionActorId: SUBJECT,
    decisionAt: NOW,
    decisionComment: null,
    progress: progress(),
    folders: [
      {
        sourceFolderId: source,
        publicFolderId: publicFolder,
        name: "Customer",
        depth: 0,
        action: "create",
      },
    ],
    items: [
      {
        position: 0,
        sourceDocumentId: docA,
        publicDocumentId: copyA,
        title: "A diagram",
        kind: "diagram",
        action: "create",
      },
      {
        position: 1,
        sourceDocumentId: docB,
        publicDocumentId: copyB,
        title: "B doc",
        kind: "doc",
        action: "create",
      },
    ],
    ...overrides,
  });
}

const tagged = (body, n = 1) => ({ value: body, etag: `"fp-${n}"` });
const at = (done, overrides = {}) =>
  publication({
    progress: progress({ documentsDone: done, batches: 1 + done / 12 }),
    ...overrides,
  });
const approvedAt = () =>
  publication({
    status: "approved",
    progress: progress({ documentsDone: 60, batches: 6 }),
  });
const failedAt = (done) =>
  publication({
    progress: progress({
      documentsDone: done,
      batches: 1 + done / 12,
      failure: {
        code: "locked",
        position: done,
        documentId: docB,
        title: "B doc",
        at: NOW,
      },
    }),
  });

/** A continue that answers `answers` in order, recording each call. */
function scripted(answers) {
  const calls = [];
  return {
    calls,
    step: async (id) => {
      calls.push(id);
      const next = answers.shift();
      assert.ok(next, "continue called more often than scripted");
      return tagged(next, calls.length + 1);
    },
  };
}

test("the client sends continue with {} and no If-Match, and stop through the decision", async () => {
  const stopped = publication({
    status: "stopped",
    progress: progress({
      documentsDone: 24,
      batches: 3,
      stoppedActorId: SUBJECT,
      stoppedAt: NOW,
    }),
  });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST /api/v1/folder-publications/${ID}/continue`]: () =>
      respond(200, at(24), { ETag: '"fp-2"' }),
    [`POST /api/v1/folder-publications/${ID}/decision`]: () =>
      respond(200, stopped, { ETag: '"fp-3"' }),
  });
  const client = createManagedClient(fetcher);

  assert.deepEqual(await client.continueFolderPublication(ID), {
    value: at(24),
    etag: '"fp-2"',
  });
  let call = calls.at(-1);
  assert.equal(call.key, `POST /api/v1/folder-publications/${ID}/continue`);
  assert.deepEqual(JSON.parse(call.body), {});
  assert.equal(
    managedValidator("FolderPublicationContinue")(JSON.parse(call.body)),
    true,
  );
  assert.equal(call.headers.get("If-Match"), null);
  assert.equal(call.headers.get("X-CSRF-Token"), CSRF);

  assert.deepEqual(
    await client.decideFolderPublication(ID, { decision: "stop" }, '"fp-2"'),
    { value: stopped, etag: '"fp-3"' },
  );
  call = calls.at(-1);
  assert.deepEqual(JSON.parse(call.body), { decision: "stop" });
  assert.equal(call.headers.get("If-Match"), '"fp-2"');
  assert.equal(
    managedValidator("FolderPublicationDecision")(JSON.parse(call.body)),
    true,
  );

  // A bad id never leaves the browser.
  const before = calls.length;
  await assert.rejects(client.continueFolderPublication("not-an-id"), {
    code: "invalid-request",
  });
  assert.equal(calls.length, before);
});

test("the loop keeps calling continue until the publication is approved", async () => {
  const { calls, step } = scripted([at(24), at(48), approvedAt()]);
  const seen = [];
  const last = await fp.continueFolderBatches(tagged(at(12)), step, {
    onProgress: (next) => seen.push(next.value.progress.documentsDone),
  });
  assert.equal(last.value.status, "approved");
  assert.equal(last.etag, '"fp-4"');
  assert.deepEqual(calls, [ID, ID, ID]);
  assert.deepEqual(seen, [24, 48, 60]);
  assert.equal(fp.folderBatchState(last.value, false), "done");
  // Nothing to do for a publication that is not publishing.
  const none = scripted([]);
  assert.equal(
    (await fp.continueFolderBatches(tagged(approvedAt()), none.step)).value
      .status,
    "approved",
  );
  assert.equal(none.calls.length, 0);
});

test("a failed batch stops the loop; Try again resumes from it and finishes", async () => {
  const first = scripted([at(24), failedAt(24)]);
  const stopped = await fp.continueFolderBatches(tagged(at(12)), first.step);
  assert.equal(first.calls.length, 2);
  assert.equal(stopped.value.status, "publishing");
  assert.equal(stopped.value.progress.failure.code, "locked");
  assert.equal(fp.folderBatchState(stopped.value, false), "failed");
  assert.equal(fp.folderBatchState(stopped.value, true), "running");

  // Try again: the first call runs although the start carries a failure.
  const again = scripted([at(36), approvedAt()]);
  const done = await fp.continueFolderBatches(stopped, again.step);
  assert.equal(again.calls.length, 2);
  assert.equal(done.value.status, "approved");
});

test("closing pauses the loop; opening again finds the running publication and resumes it", async () => {
  // The dialog closes during the second call: no third call is made.
  let closed = false;
  const run = scripted([at(24), at(36)]);
  const paused = await fp.continueFolderBatches(
    tagged(at(12)),
    async (id) => {
      const next = await run.step(id);
      if (run.calls.length === 2) closed = true;
      return next;
    },
    { paused: () => closed },
  );
  assert.equal(run.calls.length, 2);
  assert.equal(paused.value.progress.documentsDone, 36);
  assert.equal(fp.folderBatchState(paused.value, false), "paused");

  // Opened again: the caller's own list names it, by folder and status.
  const entry = (overrides) => ({
    id: uuid(),
    mode: "direct",
    status: "approved",
    requesterId: SUBJECT,
    sourceFolderId: source,
    destinationFolderId: destination,
    publicFolderId: publicFolder,
    name: "Customer",
    summary: "",
    itemCount: 60,
    createdAt: NOW,
    decisionAt: NOW,
    ...overrides,
  });
  const running = entry({ id: ID, status: "publishing" });
  const own = [
    entry({ sourceFolderId: uuid(), status: "publishing" }),
    entry({ status: "rejected" }),
    running,
  ];
  assert.equal(managedValidator("FolderPublicationList")({ items: own }), true);
  assert.equal(fp.runningPublication(own, source), running);
  assert.equal(fp.runningPublication(own, uuid()), null);

  // Continue publishing resumes it to the end.
  const resume = scripted([at(48), approvedAt()]);
  const done = await fp.continueFolderBatches(paused, resume.step);
  assert.equal(done.value.status, "approved");
  assert.equal(resume.calls.length, 2);

  // A stopped publication that published its first folder makes the next one a republication
  // (the server's anchor); candidates are newest decision first.
  const older = entry({
    status: "approved",
    decisionAt: "2026-11-01T00:00:00.000Z",
  });
  const stopped = entry({ status: "stopped", decisionAt: NOW });
  assert.deepEqual(
    fp.earlierCandidates(
      [older, entry({ status: "withdrawn" }), stopped],
      source,
    ),
    [stopped, older],
  );
});

test("a continue that publishes nothing and records no failure does not spin", async () => {
  const { calls, step } = scripted([at(12)]);
  await assert.rejects(fp.continueFolderBatches(tagged(at(12)), step), {
    name: "FolderBatchStalledError",
  });
  assert.equal(calls.length, 1);
});

test("who may continue and who may stop a publishing publication", () => {
  const other = uuid();
  const direct = publication();
  assert.deepEqual(fp.folderBatchActions(direct, SUBJECT), {
    continue: true,
    stop: true,
  });
  const request = publication({ mode: "request" });
  // The requester of a request may stop it, never continue it (the server answers 404).
  assert.deepEqual(fp.folderBatchActions(request, SUBJECT), {
    continue: false,
    stop: true,
  });
  assert.deepEqual(fp.folderBatchActions(request, other), {
    continue: true,
    stop: true,
  });
  for (const status of ["approved", "stopped", "submitted"])
    assert.deepEqual(
      fp.folderBatchActions(publication({ status }), SUBJECT),
      { continue: false, stop: false },
      status,
    );
  assert.deepEqual(fp.folderBatchActions(direct, null), {
    continue: false,
    stop: false,
  });
  assert.equal(
    fp.folderBatchState(publication({ status: "stopped" }), false),
    "stopped",
  );
  assert.equal(
    fp.folderBatchState(publication({ status: "submitted" }), false),
    null,
  );
});

test("the batch states speak plain words; no text speaks of the old caps", () => {
  const B = fp.FOLDER_BATCH_LABELS;
  assert.equal(
    B.running(progress({ documents: 120, documentsDone: 36 })),
    "Publishing 36 of 120 documents…",
  );
  // Folders go first: while they do, the line counts them.
  assert.equal(
    B.running(progress({ folders: 40, foldersDone: 36, documentsDone: 0 })),
    "Publishing 36 of 40 folders…",
  );
  assert.equal(
    B.done(progress({ documentsDone: 24 })),
    "24 of 60 documents are in Public.",
  );
  assert.equal(B.failureTitle("B doc"), "Publishing stopped at “B doc”");
  assert.equal(B.failureTitle(null), "Publishing stopped at a folder");
  assert.deepEqual(
    Object.keys(B.failure).sort(),
    [...fp.FOLDER_BATCH_FAILURES].sort(),
  );
  for (const code of fp.FOLDER_BATCH_FAILURES) {
    const text = B.failure[code];
    assert.match(text, /^[A-Z].*\.$/, code);
    assert.doesNotMatch(text, /-|undefined|null/, code);
  }
  assert.match(
    B.failureFix(progress({ documentsDone: 24 })),
    /24 documents already published stay in Public/,
  );
  assert.match(
    B.failureFix(progress({ documentsDone: 0 })),
    /^Nothing is published yet/,
  );
  assert.match(
    B.stoppedDetail(progress({ documentsDone: 24 })),
    /^24 of 60 documents went to Public and stay there\./,
  );
  assert.match(B.stopDescription, /already published stays in Public/);
  assert.equal(fp.folderBatchPercent(progress({ documentsDone: 30 })), 52);
  assert.equal(
    fp.folderBatchPercent(
      progress({ folders: 0, documents: 0, foldersDone: 0 }),
    ),
    100,
  );

  // The new blocker reads, says what to do, and is not the open-request sentence.
  assert.equal(
    fp.blockerText({ code: "publishing" }),
    "This folder is still being published.",
  );
  assert.match(fp.blockerFix({ code: "publishing" }), /Continue publishing/);
  assert.equal(fp.FOLDER_REVIEW_LABELS.status.publishing, "Publishing");
  assert.equal(fp.FOLDER_REVIEW_LABELS.status.stopped, "Stopped");

  // Owner 2026-11-10: the 50-document and 25-folder caps are gone from every word shown.
  assert.equal(
    fp.blockerText({ code: "too-many-documents" }),
    "This folder would publish more than 1000 files.",
  );
  assert.equal(
    fp.blockerText({ code: "too-many-folders" }),
    "This folder holds more than 250 folders, itself included.",
  );
  for (const file of [
    "src/managed/folder-publications.ts",
    "src/managed/publish-folder-dialog.tsx",
    "src/managed/folder-publish-progress.tsx",
    "src/managed/folder-publication-rows.tsx",
    "src/reviews/proposal-entry.tsx",
    "src/reviews/decision-block.tsx",
  ]) {
    const text = readFileSync(`${root}/${file}`, "utf8");
    assert.doesNotMatch(
      text,
      /more than 50 documents|more than 25 folders/,
      file,
    );
  }
});

test("publishing and stopped have badges of their own", () => {
  const variants = Object.fromEntries(
    fp.FOLDER_PUBLICATION_STATUSES.map((status) => [
      status,
      FolderPublicationStatusBadge({ status }).props.variant,
    ]),
  );
  assert.equal(variants.publishing, "info");
  assert.equal(variants.stopped, "warning");
  assert.equal(variants.approved, "success");
  assert.equal(
    FolderPublicationStatusBadge({ status: "stopped" }).props.children,
    "Stopped",
  );
});

/** A loop whose continue calls wait on `gates` in order; records what the screen was told. */
function loopWith(answers) {
  const told = { changes: [], finished: [], errors: [], gates: [] };
  const loop = new fp.FolderBatchLoop({
    step: async (id) => {
      await new Promise((resolve) => told.gates.push(resolve));
      return tagged(answers.shift(), told.gates.length + 1);
    },
    change: (next) => told.changes.push(next.value),
    running: () => {},
    error: (message) => told.errors.push(message),
    finished: (last) => told.finished.push(last.value.status),
    describe: String,
  });
  return { loop, told };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("a call still in flight after the dialog moved to another folder does not overwrite it", async () => {
  const { loop, told } = loopWith([at(24)]);
  loop.adopt(tagged(at(12)), true);
  await tick();
  // The dialog now shows another folder's publication.
  const other = publication({ id: uuid(), sourceFolderId: uuid() });
  loop.adopt(tagged(other));
  told.gates[0]();
  await loop.pause();
  assert.equal(loop.latest.value.id, other.id);
  assert.equal(told.changes.at(-1).id, other.id);
  assert.deepEqual(
    told.changes.map((value) => value.id),
    [ID, other.id],
  );
});

test("a run paused by closing never reports finished, even when its last call approved", async () => {
  const { loop, told } = loopWith([approvedAt()]);
  loop.adopt(tagged(at(48)), true);
  await tick();
  const paused = loop.pause();
  told.gates[0]();
  await paused;
  assert.equal(loop.latest.value.status, "approved");
  assert.deepEqual(told.finished, []);

  // Without a pause the same run reports once.
  const free = loopWith([approvedAt()]);
  free.loop.adopt(tagged(at(48)), true);
  await tick();
  free.told.gates[0]();
  await tick();
  await tick();
  assert.deepEqual(free.told.finished, ["approved"]);
});

test("Stop when the last call approved reports it published and records no stop", async () => {
  const decided = [];
  const decide = async (id, etag) => {
    decided.push([id, etag]);
    return tagged(publication({ status: "stopped" }), 9);
  };
  const approved = tagged(approvedAt(), 5);
  const outcome = await fp.stopFolderBatches(
    async () => {},
    () => approved,
    tagged(at(48)),
    decide,
  );
  assert.equal(outcome.kind, "approved");
  assert.equal(outcome.value, approved);
  assert.equal(decided.length, 0);

  // Still publishing: the stop uses the newest ETag.
  const newest = tagged(at(24), 4);
  const stopped = await fp.stopFolderBatches(
    async () => {},
    () => newest,
    tagged(at(12)),
    decide,
  );
  assert.equal(stopped.kind, "stopped");
  assert.deepEqual(decided, [[ID, '"fp-4"']]);
});

test("Continue says so when the running publication is not in the newest 50", async () => {
  const entry = { ...{ id: ID, status: "publishing", sourceFolderId: source } };
  const client = (items) => ({
    listFolderPublications: async () => items,
    getFolderPublication: async (id) => {
      assert.equal(id, ID);
      return tagged(at(12));
    },
  });
  assert.deepEqual(
    await fp.findRunningPublication(client([entry]), source),
    tagged(at(12)),
  );
  assert.equal(await fp.findRunningPublication(client([]), source), null);
  assert.match(
    fp.FOLDER_BATCH_LABELS.runningMissing,
    /could not find this folder's running publication\. Open Reviews/,
  );
});

test("closing is explained once, and paused says it is paused", () => {
  const B = fp.FOLDER_BATCH_LABELS;
  assert.equal(B.runningHint, undefined);
  assert.equal(
    B.pausedDetail,
    "Publishing is paused. Continue to publish the rest, or stop here and keep what is published.",
  );
  assert.match(B.closeHint, /^Closing this keeps what is published/);
});
