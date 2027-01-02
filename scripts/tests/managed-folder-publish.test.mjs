/**
 * DG-181 slice C: "Publish folder to Public…" in the browser. The strict guards accept exactly
 * the contract's FolderPublication bodies; the dialog's words, its preview groups and its
 * submit button follow the preview; the review page offers the right decisions; the menus offer
 * the entry only on the folders of the caller's own Personal tree; and the client sends the
 * request shapes the contract names (If-Match and a fresh Idempotency-Key on approve). No
 * network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  SUBJECT,
  contract,
  folder,
  managedSession,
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
const { folderMenuItems } = await load("src/managed/navigation.tsx");
const { folderMenu } = await load("src/explorer/item-context-menu.tsx");
const { folderActionSets, folderRequests } = await load(
  "src/managed/folder-actions.ts",
);
const {
  folderPublishDestinations,
  PublishFolderDialog,
  UnfinishedPublishHeld,
  UnfinishedCheck,
} = await load("src/managed/publish-folder-dialog.tsx");
const { UnfinishedSubmitWarning, UNFINISHED_SUBMIT_LABELS } = await load(
  "src/managed/proposals.tsx",
);
const { actionDialog } = await load("src/managed/action-host.tsx");
const { newUuid } = await load("src/managed/uuid.ts");
const { parseRoute, toHash, setManagedRoutes } = await load(
  "src/routes/use-hash.ts",
);

const NOW = "2026-10-20T10:00:00.000Z";
const SHA = `sha256:${"a".repeat(64)}`;

function valid(name, body, guard) {
  const validate = managedValidator(name);
  assert.equal(
    validate(body),
    true,
    `${name} fixture: ${JSON.stringify(validate.errors)}`,
  );
  return guard(body);
}

function refused(name, body, guard) {
  assert.equal(managedValidator(name)(body), false, `${name} schema accepts`);
  // Each runnerImport loads its own module graph: match the error by name.
  assert.throws(() => guard(body), { name: "ManagedResponseError" });
}

const source = uuid();
const destination = uuid();
const publicFolder = uuid();
const docA = uuid();
const docB = uuid();
const docC = uuid();
const gone = uuid();
const outside = uuid();
const sub = uuid();
const docD = uuid();
const docE = uuid();
const docF = uuid();

function previewBody(overrides = {}) {
  return {
    sourceFolderId: source,
    destinationFolderId: destination,
    publicFolderId: null,
    republish: false,
    mode: "direct",
    access: "everyone",
    people: [],
    accessChoice: true,
    folders: [
      {
        sourceFolderId: source,
        sourceParentId: null,
        name: "Platform",
        depth: 0,
        action: "create",
        publicFolderId: null,
      },
      {
        sourceFolderId: sub,
        sourceParentId: source,
        name: "Existing",
        depth: 1,
        action: "existing",
        publicFolderId: uuid(),
      },
    ],
    items: [
      {
        sourceDocumentId: docA,
        sourceFolderId: source,
        title: "A diagram",
        kind: "diagram",
        action: "create",
        publicDocumentId: null,
      },
      {
        sourceDocumentId: docB,
        sourceFolderId: sub,
        title: "B doc",
        kind: "doc",
        action: "update",
        publicDocumentId: uuid(),
      },
      {
        sourceDocumentId: docC,
        sourceFolderId: sub,
        title: "C kept",
        kind: "doc",
        action: "unchanged",
        publicDocumentId: uuid(),
      },
    ],
    removed: [{ documentId: gone, title: "Old note" }],
    blockers: [],
    ...overrides,
  };
}

function publicationBody(overrides = {}) {
  return {
    id: uuid(),
    mode: "request",
    status: "submitted",
    access: "everyone",
    people: [],
    requesterId: SUBJECT,
    sourceFolderId: source,
    destinationFolderId: destination,
    publicFolderId: publicFolder,
    summary: "Two documents",
    createdAt: NOW,
    decisionActorId: null,
    decisionAt: null,
    decisionComment: null,
    progress: {
      folders: 1,
      foldersDone: 0,
      documents: 2,
      documentsDone: 0,
      batches: 0,
      failure: null,
      stoppedActorId: null,
      stoppedAt: null,
    },
    folders: [
      {
        sourceFolderId: source,
        publicFolderId: publicFolder,
        name: "Platform",
        depth: 0,
        action: "create",
      },
    ],
    items: [
      {
        position: 0,
        sourceDocumentId: docA,
        publicDocumentId: uuid(),
        title: "A diagram",
        kind: "diagram",
        action: "create",
      },
      {
        position: 1,
        sourceDocumentId: docB,
        publicDocumentId: uuid(),
        title: "B doc",
        kind: "doc",
        action: "create",
      },
    ],
    ...overrides,
  };
}

function listEntry(overrides = {}) {
  return {
    id: uuid(),
    mode: "request",
    status: "submitted",
    requesterId: SUBJECT,
    sourceFolderId: source,
    destinationFolderId: destination,
    publicFolderId: publicFolder,
    name: "Platform",
    summary: "",
    itemCount: 2,
    createdAt: NOW,
    decisionAt: null,
    ...overrides,
  };
}

function snapshotBody(overrides = {}) {
  return {
    folderPublicationId: uuid(),
    position: 1,
    sourceDocumentId: docB,
    publicDocumentId: uuid(),
    title: "B doc",
    kind: "doc",
    action: "create",
    contentHash: SHA,
    text: "# B\n",
    ...overrides,
  };
}

test("the guards accept schema-valid folder publication bodies unchanged", () => {
  const preview = previewBody({
    blockers: [
      { code: "nothing-to-publish" },
      { code: "not-owner", documentId: docA },
      { code: "folder-moved", folderId: uuid(), title: "Sub" },
      {
        code: "unpublished-reference",
        documentId: docB,
        title: "B doc",
        reference: `ws/${outside}`,
      },
    ],
  });
  assert.deepEqual(
    valid(
      "FolderPublicationPreview",
      preview,
      fp.parseFolderPublicationPreview,
    ),
    preview,
  );
  const publication = publicationBody();
  assert.deepEqual(
    valid("FolderPublication", publication, fp.parseFolderPublication),
    publication,
  );
  const decided = publicationBody({
    status: "rejected",
    decisionActorId: uuid(),
    decisionAt: NOW,
    decisionComment: "Not yet",
  });
  assert.deepEqual(
    valid("FolderPublication", decided, fp.parseFolderPublication),
    decided,
  );
  // DG-341: a publication part way through its batches, its last batch
  // rolled back at a named document.
  const publishing = publicationBody({
    status: "publishing",
    decisionActorId: uuid(),
    decisionAt: NOW,
    progress: {
      folders: 1,
      foldersDone: 1,
      documents: 2,
      documentsDone: 1,
      batches: 1,
      failure: {
        code: "conflict",
        position: 1,
        documentId: docA,
        title: "A diagram",
        at: NOW,
      },
      stoppedActorId: null,
      stoppedAt: null,
    },
  });
  assert.deepEqual(
    valid("FolderPublication", publishing, fp.parseFolderPublication),
    publishing,
  );
  const list = { items: [listEntry(), listEntry({ status: "approved" })] };
  assert.deepEqual(
    valid("FolderPublicationList", list, fp.parseFolderPublicationList),
    list.items,
  );
  const snapshot = snapshotBody();
  assert.deepEqual(
    valid(
      "FolderPublicationItemSnapshot",
      snapshot,
      fp.parseFolderPublicationItemSnapshot,
    ),
    snapshot,
  );
});

test("the guards refuse what the schemas refuse", () => {
  refused(
    "FolderPublicationPreview",
    { ...previewBody(), extra: true },
    fp.parseFolderPublicationPreview,
  );
  refused(
    "FolderPublicationPreview",
    previewBody({ mode: "maybe" }),
    fp.parseFolderPublicationPreview,
  );
  refused(
    "FolderPublicationPreview",
    previewBody({ blockers: [{ code: "unknown" }] }),
    fp.parseFolderPublicationPreview,
  );
  refused(
    "FolderPublicationPreview",
    previewBody({ blockers: [{ code: "too-deep", note: "x" }] }),
    fp.parseFolderPublicationPreview,
  );
  const { summary: _summary, ...noSummary } = publicationBody();
  refused("FolderPublication", noSummary, fp.parseFolderPublication);
  refused(
    "FolderPublication",
    publicationBody({ status: "changes-requested" }),
    fp.parseFolderPublication,
  );
  refused(
    "FolderPublicationList",
    { items: [listEntry({ itemCount: 1001 })] },
    fp.parseFolderPublicationList,
  );
  // DG-341: the progress is required and its failure codes are closed.
  const { progress: _progress, ...noProgress } = publicationBody();
  refused("FolderPublication", noProgress, fp.parseFolderPublication);
  refused(
    "FolderPublication",
    publicationBody({
      progress: {
        ...publicationBody().progress,
        failure: {
          code: "forbidden",
          position: null,
          documentId: null,
          title: null,
          at: NOW,
        },
      },
    }),
    fp.parseFolderPublication,
  );
  refused(
    "FolderPublicationList",
    { items: [], nextCursor: null },
    fp.parseFolderPublicationList,
  );
  refused(
    "FolderPublicationItemSnapshot",
    snapshotBody({ contentHash: "md5:abc" }),
    fp.parseFolderPublicationItemSnapshot,
  );
});

test("the browser knows every blocker, status and action the contract names", () => {
  const schemas = contract.components.schemas;
  assert.deepEqual(
    [...fp.FOLDER_PUBLICATION_BLOCKERS].sort(),
    [...schemas.FolderPublicationBlocker.properties.code.enum].sort(),
  );
  assert.deepEqual(
    [...fp.FOLDER_PUBLICATION_STATUSES].sort(),
    [...schemas.FolderPublication.properties.status.enum].sort(),
  );
  assert.deepEqual(
    Object.keys(fp.FOLDER_REVIEW_LABELS.status).sort(),
    [...fp.FOLDER_PUBLICATION_STATUSES].sort(),
  );
  assert.deepEqual(
    Object.keys(fp.FOLDER_REVIEW_LABELS.action).sort(),
    [...fp.FOLDER_ITEM_ACTIONS].sort(),
  );
});

test("every blocker is one plain sentence that names what it is about", () => {
  for (const code of fp.FOLDER_PUBLICATION_BLOCKERS) {
    const bare = fp.blockerText({ code });
    assert.ok(bare.length > 10, code);
    assert.doesNotMatch(bare, /undefined|null|“”/, code);
    assert.match(bare, /\.$/, code);
    const named = fp.blockerText({
      code,
      documentId: docA,
      title: "Payments",
      reference: `ws/${outside}`,
    });
    assert.doesNotMatch(named, /undefined|null/, code);
  }
  // A blocker about one document or folder names it.
  for (const code of [
    "folder-moved",
    "not-owner",
    "private-copy",
    "refused-kind",
    "open-proposal",
    "published-elsewhere",
    "copy-deleted",
    "copy-moved",
    "title-too-long",
    "holds-tables",
    "reference-cycle",
    "stale-reference",
    "unpublished-reference",
  ])
    assert.match(
      fp.blockerText({ code, documentId: docA, title: "Payments" }),
      /“Payments”/,
      code,
    );
  assert.equal(
    fp.blockerText({
      code: "unpublished-reference",
      documentId: docB,
      title: "B doc",
      reference: `ws/${outside}`,
    }),
    `“B doc” refers to ws/${outside}, which is outside this folder and not in Public yet.`,
  );
  assert.equal(
    fp.blockerText({
      code: "holds-tables",
      documentId: docA,
      title: "Vendors",
    }),
    "The rows in “Vendors” do not go to Public with a folder.",
  );
  // DG-593: rows a chart shows cannot go at all yet, by themselves neither.
  assert.equal(
    fp.blockerText({
      code: "holds-tables",
      documentId: docA,
      title: "Vendors",
      reads: true,
    }),
    "The rows that “Vendors” shows cannot go to Public yet.",
  );
  // A preview lists at most 400 blockers and says when it found more.
  assert.equal(
    fp.blockerText({ code: "too-many-blockers" }),
    "More than 400 things keep files of this folder out of Public. Only the first ones are listed.",
  );
  assert.equal(
    fp.blockerFix({ code: "too-many-blockers" }),
    "Fix the ones listed and check again, or publish its folders one at a time.",
  );
  // DG-525: the long title may be the Public copy's, so both are named.
  const tooLong = {
    code: "title-too-long",
    documentId: docA,
    title: "Payments",
  };
  assert.equal(
    fp.blockerText(tooLong),
    "“Payments”, or its Public copy, has a title longer than Atlas allows (512 characters).",
  );
  assert.match(fp.blockerFix(tooLong), /this document or its Public copy/);
  assert.match(fp.fileProblem(tooLong).why, /or its Public copy's/);
  // not-owner carries no title: the sentence still reads.
  assert.equal(
    fp.blockerText({ code: "not-owner", documentId: docA }),
    "A document in this folder belongs to someone else. Only your own documents can be published.",
  );
});

test("owner 2026-10-21: every blocker says what to do and opens what it names; nothing to publish is no fault", () => {
  for (const code of fp.FOLDER_PUBLICATION_BLOCKERS) {
    const fix = fp.blockerFix({ code });
    assert.ok(fix.length > 10, code);
    assert.doesNotMatch(fix, /undefined|null|“”/, code);
    assert.match(fix, /\.$/, code);
    assert.notEqual(fix, fp.blockerText({ code }), code);
  }
  assert.equal(
    fp.blockerFix({
      code: "unpublished-reference",
      documentId: docB,
      title: "B doc",
      reference: `ws/${outside}`,
    }),
    `Publish ws/${outside} first, move it into this folder, or remove the reference.`,
  );
  assert.deepEqual(
    fp.blockerTarget({ code: "stale-reference", documentId: docA }),
    { kind: "managed", view: "document", id: docA },
  );
  assert.deepEqual(fp.blockerTarget({ code: "not-owner", documentId: docA }), {
    kind: "managed",
    view: "document",
    id: docA,
  });
  assert.deepEqual(fp.blockerTarget({ code: "open-request" }), {
    kind: "managed",
    view: "reviews",
  });
  assert.equal(fp.blockerTarget({ code: "too-many-documents" }), null);
  assert.equal(
    fp.nothingToPublish({ blockers: [{ code: "nothing-to-publish" }] }),
    true,
  );
  assert.equal(fp.nothingToPublish({ blockers: [] }), false);
  assert.equal(
    fp.nothingToPublish({
      blockers: [{ code: "open-request" }, { code: "nothing-to-publish" }],
    }),
    false,
  );
  assert.doesNotMatch(
    fp.FOLDER_PUBLISH_LABELS.blockersHint,
    /everything listed/,
  );
});

test("the preview groups new folders, created, updated, unchanged and kept items", () => {
  const groups = fp.previewGroups(
    fp.parseFolderPublicationPreview(previewBody()),
  );
  assert.deepEqual(
    groups.folders.map((f) => f.name),
    ["Platform"],
  );
  assert.deepEqual(
    groups.create.map((i) => i.title),
    ["A diagram"],
  );
  assert.deepEqual(
    groups.update.map((i) => i.title),
    ["B doc"],
  );
  assert.deepEqual(
    groups.unchanged.map((i) => i.title),
    ["C kept"],
  );
  assert.deepEqual(groups.removed, [{ documentId: gone, title: "Old note" }]);
  assert.match(fp.FOLDER_PUBLISH_LABELS.removed, /Stay in Public/);
});

test("the submit button follows the preview's mode and stays off while a blocker remains", () => {
  assert.deepEqual(
    fp.submitAction({ mode: "direct", blockers: [], items: [] }),
    {
      mode: "direct",
      label: "Publish now",
      enabled: true,
      leaveOut: false,
    },
  );
  assert.deepEqual(
    fp.submitAction({ mode: "request", blockers: [], items: [] }),
    {
      mode: "request",
      label: "Send for review",
      enabled: true,
      leaveOut: false,
    },
  );
  for (const mode of ["direct", "request"])
    assert.equal(
      fp.submitAction({ mode, blockers: [{ code: "too-deep" }], items: [] })
        .enabled,
      false,
    );
  assert.deepEqual(
    fp.submitAction({ mode: "direct", blockers: [], items: [] }, true),
    {
      mode: "direct",
      label: "Publishing…",
      enabled: false,
      leaveOut: false,
    },
  );
  assert.equal(
    fp.submitAction({ mode: "request", blockers: [], items: [] }, true).label,
    "Sending…",
  );
});

test("a story with an unfinished slide: the check names it, one row per story, and the button says Submit anyway (N9, lead ruling after critic round 3)", async () => {
  const PRICING = "Stop 3, “Pricing”: the content area is empty.";
  const CLOSE = "Stop 5, “Close”: the title area is empty.";
  const base = previewBody();
  const preview = {
    ...base,
    items: [
      ...base.items,
      {
        sourceDocumentId: uuid(),
        sourceFolderId: source,
        title: "Q3 talk",
        kind: "story",
        action: "create",
        publicDocumentId: null,
        unfinished: [PRICING, CLOSE],
      },
    ],
  };
  assert.deepEqual(
    valid(
      "FolderPublicationPreview",
      preview,
      fp.parseFolderPublicationPreview,
    ),
    preview,
  );
  refused(
    "FolderPublicationPreview",
    { ...preview, items: [{ ...preview.items[2], unfinished: [""] }] },
    fp.parseFolderPublicationPreview,
  );
  const story = preview.items.at(-1);
  assert.deepEqual(fp.unfinishedStories(preview), {
    stops: 2,
    stories: [
      {
        id: story.sourceDocumentId,
        title: "Q3 talk",
        sentences: [PRICING, CLOSE],
      },
    ],
  });
  assert.deepEqual(fp.unfinishedStories(base), {
    stops: 0,
    stories: [],
  });
  // A request warns and may still be sent: its approval refuses the story. Nothing is published
  // at that moment, so it says what the single story's submit says.
  assert.deepEqual(
    fp.submitAction({ ...preview, mode: "request", blockers: [] }),
    {
      mode: "request",
      label: "Submit anyway",
      enabled: true,
      leaveOut: false,
    },
  );
  assert.equal(
    fp.FOLDER_PUBLISH_LABELS.submitAnyway,
    UNFINISHED_SUBMIT_LABELS.action,
  );
  assert.equal(
    fp.confirmVariant({ ...preview, mode: "request" }),
    undefined,
    "a request's Submit anyway keeps the primary colour",
  );
  assert.equal(fp.submitAction({ ...base, blockers: [] }).label, "Publish now");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const markup = renderToStaticMarkup(
    createElement(UnfinishedSubmitWarning, {
      stories: fp.unfinishedStories(preview).stories,
      slot: "managed-publish-folder-unfinished",
    }),
  );
  assert.match(markup, /data-slot="managed-publish-folder-unfinished"/);
  assert.match(markup, /2 stops are not filled yet/);
  // A request may be reviewed: its warning says so.
  assert.match(markup, /can be reviewed/);
  assert.equal(markup.match(/<li\b/g)?.length, 1, "one row for the one story");
  // Critic round 3, POLISH 4: the held alert's anatomy, the title on its own line and each stop
  // under it; never two colons chained on one line.
  assert.match(
    markup,
    /<span class="[^"]*\bfont-medium\b[^"]*">Q3 talk<\/span>/,
  );
  for (const sentence of [PRICING, CLOSE])
    assert.ok(
      markup.includes(
        `<span class="block text-meta text-muted-foreground">${sentence}</span>`,
      ),
      sentence,
    );
  assert.doesNotMatch(markup, /”: Stop/);
  // Critic round 4, POLISH 1: the held alert's ink and spacing too; the story's name in the
  // foreground ink, its stops muted, the why line set apart.
  assert.match(
    markup,
    /<div[^>]*class="[^"]*\btext-foreground\b[^"]*"[^>]*><ul/,
    "the rows take the foreground ink",
  );
  assert.ok(
    markup.includes(`<p class="mt-2">${UNFINISHED_SUBMIT_LABELS.why}</p>`),
    "the why line stands apart",
  );
});

test("owner ruling 2026-11-09: a direct folder publication waits for an unfinished story; it never says anyway or reviewed", async () => {
  const PRICING = "Stop 3, “Pricing”: the content area is empty.";
  const base = previewBody();
  const id = uuid();
  const preview = {
    ...base,
    mode: "direct",
    blockers: [],
    items: [
      ...base.items,
      {
        sourceDocumentId: id,
        sourceFolderId: source,
        title: "Q3 talk",
        kind: "story",
        action: "create",
        publicDocumentId: null,
        unfinished: [PRICING],
      },
    ],
  };
  assert.equal(fp.heldByUnfinished(preview), true);
  assert.equal(fp.heldByUnfinished({ ...preview, mode: "request" }), false);
  assert.equal(fp.heldByUnfinished({ ...base, mode: "direct" }), false);
  assert.deepEqual(fp.submitAction(preview), {
    mode: "direct",
    label: "Publish now",
    enabled: false,
    leaveOut: false,
  });
  // A file left out does not let the unfinished story through either.
  const leaving = {
    ...preview,
    blockers: [
      {
        code: "draft-errors",
        documentId: uuid(),
        title: "Old",
        sourceFolderId: sub,
        kept: false,
        count: 1,
      },
    ],
  };
  const leftOut = fp.submitAction(leaving);
  assert.equal(leftOut.leaveOut, true);
  assert.equal(leftOut.enabled, false);
  assert.doesNotMatch(leftOut.label, /anyway/i);
  // Critic round 3, POLISH 1: the held confirm steps back to the gray plate (DG-614), so Open and Check again lead.
  assert.equal(fp.confirmVariant(preview), "secondary");
  assert.equal(fp.confirmVariant(leaving), "secondary");
  assert.equal(fp.confirmVariant({ ...base, mode: "direct" }), undefined);
  assert.equal(fp.confirmVariant(null), undefined);

  const { renderToStaticMarkup } = await import("react-dom/server");
  const { createElement } = await import("react");
  const markup = renderToStaticMarkup(
    createElement(UnfinishedPublishHeld, {
      stories: fp.unfinishedStories(preview).stories,
    }),
  );
  assert.match(markup, /data-slot="managed-publish-folder-unfinished"/);
  assert.match(markup, /A story here cannot be published yet/);
  assert.match(markup, /Q3 talk/);
  assert.match(markup, /Stop 3, “Pricing”: the content area is empty\./);
  assert.match(markup, new RegExp(`href="#m/doc/${id}"|href="[^"]*${id}"`));
  assert.match(markup, /aria-label="Open “Q3 talk”"/);
  assert.match(markup, /cannot be published|published only when/);
  assert.doesNotMatch(markup, /can be reviewed|anyway/i);
  for (const said of [
    fp.FOLDER_PUBLISH_LABELS.unfinishedHeldTitle(2),
    fp.FOLDER_PUBLISH_LABELS.unfinishedHeldWhy,
    fp.FOLDER_PUBLISH_LABELS.unfinishedHeldFooter,
  ])
    assert.doesNotMatch(said, /review|anyway/i, said);
  assert.equal(
    renderToStaticMarkup(createElement(UnfinishedPublishHeld, { stories: [] })),
    "",
  );
  // The review step picks by mode: the hold when direct, the warning for a request.
  const unfinished = fp.unfinishedStories(preview);
  const directly = renderToStaticMarkup(
    createElement(UnfinishedCheck, { direct: true, unfinished }),
  );
  assert.match(directly, /data-held="true"/);
  assert.doesNotMatch(directly, /can be reviewed/);
  const requested = renderToStaticMarkup(
    createElement(UnfinishedCheck, { direct: false, unfinished }),
  );
  assert.doesNotMatch(requested, /data-held/);
  assert.match(requested, /can be reviewed/);
});

test("owner request 2026-11-06: files that cannot go are left out, and the button says so", () => {
  const preview = fp.parseFolderPublicationPreview(previewBody());
  const bad = (code, documentId, title, more = {}) => ({
    code,
    documentId,
    title,
    sourceFolderId: sub,
    kept: false,
    ...more,
  });
  const twoBad = {
    ...preview,
    blockers: [
      bad("draft-errors", docD, "D draft", { count: 2 }),
      bad("private-copy", docE, "E copy"),
      bad("uses-left-out", docE, "E copy", { uses: "D draft" }),
    ],
  };
  assert.deepEqual(fp.submitAction(twoBad), {
    mode: "direct",
    label: "Publish without the 2 files",
    enabled: true,
    leaveOut: true,
  });
  assert.equal(
    fp.submitAction({ ...twoBad, mode: "request" }).label,
    "Send without the 2 files",
  );
  assert.equal(
    fp.submitAction({ ...twoBad, blockers: twoBad.blockers.slice(0, 1) }).label,
    "Publish without the file",
  );
  // A blocker of the whole folder, or nothing else to publish, keeps it off.
  for (const extra of [{ code: "too-deep" }, { code: "nothing-to-publish" }]) {
    const off = fp.submitAction({
      ...twoBad,
      blockers: [...twoBad.blockers, extra],
    });
    assert.equal(off.enabled, false, extra.code);
    assert.equal(off.leaveOut, false, extra.code);
  }

  const plan = fp.reviewPlan(twoBad);
  assert.deepEqual([...plan.leftOut.keys()], [docD, docE]);
  assert.equal(plan.leftOut.get(docE).length, 2);
  assert.deepEqual(
    { ok: plan.ok, bad: plan.bad, nothing: plan.nothing },
    { ok: 3, bad: 2, nothing: false },
  );
  assert.deepEqual(plan.folderBlockers, []);

  assert.deepEqual(fp.fileProblem(twoBad.blockers[0]), {
    label: "2 errors",
    why: "A draft goes once it has no errors.",
  });
  assert.equal(
    fp.fileProblem({ code: "draft-errors", documentId: docD }).label,
    "1 error",
  );
  assert.match(fp.fileProblem(twoBad.blockers[2]).why, /“D draft”/);
  for (const code of fp.FOLDER_PUBLICATION_BLOCKERS) {
    const shown = fp.fileProblem({ code, documentId: docA, title: "A" });
    assert.ok(shown.label.length > 0 && shown.label.length <= 24, code);
    assert.match(shown.why, /\.$/, code);
    assert.doesNotMatch(`${shown.label} ${shown.why}`, /undefined|null/, code);
  }
});

test("owner request 2026-11-06: the Review tree is the folder's own, with left-out files in their folders", () => {
  const preview = fp.parseFolderPublicationPreview(
    previewBody({
      items: [
        ...previewBody().items,
        {
          sourceDocumentId: docF,
          sourceFolderId: null,
          title: "Shared gateway",
          kind: "diagram",
          action: "create",
          publicDocumentId: null,
        },
      ],
      blockers: [
        {
          code: "draft-errors",
          documentId: docD,
          title: "D draft",
          sourceFolderId: sub,
          kept: true,
          count: 6,
        },
      ],
    }),
  );
  const { root, along } = fp.reviewTree(preview);
  const shape = (node) => ({
    name: node.name,
    state: node.state,
    bad: node.bad,
    ...(node.children.length ? { children: node.children.map(shape) } : {}),
  });
  assert.deepEqual(root.map(shape), [
    {
      name: "Platform",
      state: "new-folder",
      bad: 1,
      children: [
        {
          name: "Existing",
          state: "updated",
          bad: 1,
          children: [
            { name: "B doc", state: "updated", bad: 0 },
            { name: "C kept", state: "unchanged", bad: 0 },
            { name: "D draft", state: "left-out", bad: 1 },
          ],
        },
        { name: "A diagram", state: "new", bad: 0 },
      ],
    },
  ]);
  const draft = root[0].children[0].children[2];
  assert.equal(draft.kept, true);
  assert.equal(draft.problems[0].count, 6);
  assert.deepEqual(along.map(shape), [
    { name: "Shared gateway", state: "new", bad: 0 },
  ]);
  // A folder that stays and holds nothing new is unchanged.
  const quiet = fp.reviewTree(
    fp.parseFolderPublicationPreview(
      previewBody({
        items: previewBody().items.filter((i) => i.action === "unchanged"),
      }),
    ),
  );
  assert.equal(quiet.root[0].children[0].state, "unchanged");
});

test("owner report 2026-11-06: an editing copy stays out of a folder; only problems in the file count as to fix", () => {
  const bad = (code, documentId, title, more = {}) => ({
    code,
    documentId,
    title,
    sourceFolderId: sub,
    kept: false,
    ...more,
  });
  // The owner's case: published again, nothing else changed, an editing copy added.
  const again = fp.parseFolderPublicationPreview(
    previewBody({
      items: previewBody().items.filter((i) => i.action === "unchanged"),
      blockers: [
        bad("private-copy", docE, "E copy"),
        { code: "nothing-to-publish" },
      ],
    }),
  );
  const plan = fp.reviewPlan(again);
  assert.deepEqual(
    { bad: plan.bad, fix: plan.fix, nothing: plan.nothing },
    { bad: 1, fix: 0, nothing: true },
  );
  const tree = fp.reviewTree(again);
  assert.deepEqual(
    { bad: tree.root[0].bad, fix: tree.root[0].fix },
    { bad: 1, fix: 0 },
  );
  // Its row names what to do instead, with the verb the file's own menu shows.
  assert.match(fp.fileProblem(again.blockers[0]).why, /Suggest changes…/);
  assert.match(fp.blockerFix(again.blockers[0]), /Suggest changes…/);
  assert.doesNotMatch(
    `${fp.fileProblem(again.blockers[0]).why} ${fp.blockerFix(again.blockers[0])}`,
    /[Pp]ropose/,
  );

  // A file is to fix only when every one of its problems is fixed in the file itself.
  const mixed = fp.reviewPlan({
    ...again,
    blockers: [
      bad("draft-errors", docD, "D draft", { count: 2 }),
      bad("private-copy", docE, "E copy"),
      bad("uses-left-out", docE, "E copy", { uses: "D draft" }),
    ],
  });
  assert.deepEqual({ bad: mixed.bad, fix: mixed.fix }, { bad: 2, fix: 1 });
  const fixable = fp.FOLDER_PUBLICATION_BLOCKERS.filter((code) =>
    fp.fixInFile({ code, documentId: docA }),
  );
  assert.deepEqual(fixable.sort(), [
    "draft-errors",
    "folder-design-system-public",
    "off-brand-public",
    "reference-cycle",
    "stale-reference",
    "unpublished-reference",
    "uses-left-out",
  ]);
});

test("a republication is found among the caller's approved publications of the folder", () => {
  const approved = listEntry({
    status: "approved",
    destinationFolderId: destination,
  });
  assert.equal(
    fp.earlierPublication(
      [listEntry({ status: "rejected" }), approved],
      source,
    ),
    approved,
  );
  assert.equal(
    fp.earlierPublication([listEntry({ status: "withdrawn" })], source),
    null,
  );
  assert.equal(fp.earlierPublication([approved], uuid()), null);
});

test("the review page offers approve and reject to approvers, withdraw to the requester", () => {
  const other = uuid();
  assert.deepEqual(
    fp.folderReviewActions(
      { status: "submitted", requesterId: other },
      SUBJECT,
    ),
    { approve: true, reject: true, withdraw: false },
  );
  assert.deepEqual(
    fp.folderReviewActions(
      { status: "submitted", requesterId: SUBJECT },
      SUBJECT,
    ),
    { approve: false, reject: false, withdraw: true },
  );
  for (const status of ["approved", "rejected", "withdrawn"])
    assert.deepEqual(
      fp.folderReviewActions({ status, requesterId: other }, SUBJECT),
      { approve: false, reject: false, withdraw: false },
    );
  assert.equal(
    fp.folderSubmittedText(listEntry(), SUBJECT, "today"),
    "Submitted by you, today",
  );
  assert.equal(
    fp.folderSubmittedText(listEntry({ mode: "direct" }), SUBJECT, "today"),
    "Published by you, today",
  );
  assert.equal(
    fp.folderSubmittedText(
      listEntry({ requesterId: uuid() }),
      SUBJECT,
      "today",
    ),
    "Submitted today",
  );
  assert.equal(fp.FOLDER_REVIEW_LABELS.documents(1), "Folder with 1 document");
  assert.equal(fp.FOLDER_REVIEW_LABELS.documents(2), "Folder with 2 documents");
});

test("Publish folder to Public… is offered on Personal folders only, never a root or fixed one", () => {
  const actions = {
    personal: true,
    publishFolder: () => undefined,
    move: () => undefined,
    deleteFolder: () => undefined,
  };
  assert.deepEqual(folderMenuItems(actions, true), [
    "move",
    "publish-folder",
    "delete",
  ]);
  // The Personal root and its fixed folders: never.
  assert.ok(!folderMenuItems(actions, true, true).includes("publish-folder"));
  assert.ok(
    !folderMenuItems(actions, true, false, true).includes("publish-folder"),
  );
  // Outside Personal, or without the action: never.
  assert.ok(
    !folderMenuItems({ ...actions, personal: false }, true).includes(
      "publish-folder",
    ),
  );
  assert.ok(
    !folderMenuItems({ ...actions, publishFolder: undefined }, true).includes(
      "publish-folder",
    ),
  );
  assert.deepEqual(
    folderMenuItems(actions, true, false, false, "explorer").slice(0, 1),
    ["open"],
  );

  // The Explorer's item menu, from the session (DG-489: Home's folder tiles, which applied the
  // same rule, went with its Folders band): the same rule, following proposal.submit.
  const personalRoot = folder({
    ownerIds: [SUBJECT],
    accessMode: "restricted",
  });
  const mine = folder({ ownerIds: [SUBJECT], parentId: personalRoot.id });
  const known = [personalRoot, mine];
  const session = managedSession({
    "folder.manage": { allowed: true, reason: "allowed" },
    "resource.move": { allowed: true, reason: "allowed" },
  });
  const explorerItems = (s, personalRootId) =>
    folderMenu(s, mine, known, folderActionSets(s, personalRootId)).items;
  assert.ok(explorerItems(session, personalRoot.id).includes("publish-folder"));
  // Outside the person's Personal tree (its root unknown here): never.
  assert.ok(!explorerItems(session, null).includes("publish-folder"));
  assert.ok(
    !explorerItems(
      managedSession({
        "proposal.submit": { allowed: false, reason: "forbidden" },
      }),
      personalRoot.id,
    ).includes("publish-folder"),
  );
  assert.deepEqual(folderRequests.publish(mine), {
    kind: "publish-folder",
    folder: mine,
  });
  // The action host shows the one dialog for it.
  const element = actionDialog({ kind: "publish-folder", folder: mine });
  assert.equal(element.type.name, PublishFolderDialog.name);
  assert.equal(element.props.folder, mine);
  assert.equal(
    actionDialog({ kind: "publish-folder", folder: mine }, false).props.folder,
    null,
  );
});

test("the destinations are Public's folders with their subfolders, never Catalog (its own area, DG-299)", () => {
  const publicRoot = folder({ slot: "public-root" });
  const diagrams = folder({ parentId: publicRoot.id, slot: "public-assets" });
  // DG-299: Catalog is its own area, not a Public section.
  const catalog = folder({ slot: "catalog-root" });
  const team = folder({ parentId: diagrams.id, name: "Team" });
  const vendor = folder({ parentId: catalog.id, name: "Vendor" });
  const folders = [diagrams, catalog, team, vendor];
  const area = { status: "ready", root: publicRoot, folders, cursor: null };
  assert.deepEqual(
    folderPublishDestinations(area, folders).map((o) => [o.folder.id, o.depth]),
    [
      [diagrams.id, 0],
      [team.id, 1],
    ],
  );
  assert.deepEqual(folderPublishDestinations(null, folders), []);
  assert.deepEqual(
    folderPublishDestinations({ status: "absent" }, folders),
    [],
  );
});

test("an ordinary folder is never offered Products or Projects; a product or project folder only its own section", () => {
  // Owner request 2026-11-06: what the folder is decides a product's or project's place.
  const publicRoot = folder({ slot: "public-root" });
  const assets = folder({ parentId: publicRoot.id, slot: "public-assets" });
  const products = folder({ parentId: publicRoot.id, slot: "public-products" });
  const projects = folder({ parentId: publicRoot.id, slot: "public-projects" });
  const templates = folder({
    parentId: publicRoot.id,
    slot: "public-templates",
  });
  const folders = [assets, products, projects, templates];
  const area = { status: "ready", root: publicRoot, folders, cursor: null };
  const ids = (source) =>
    folderPublishDestinations(area, folders, source).map((o) => o.folder.id);
  assert.deepEqual(ids(null).sort(), [assets.id, templates.id].sort());
  assert.deepEqual(ids({ profile: { kind: "product" } }), [products.id]);
  assert.deepEqual(ids({ profile: { kind: "project" } }), [projects.id]);
});

test("#m/folder-review/<id> is a managed route", () => {
  setManagedRoutes(true);
  try {
    const id = uuid();
    const route = { kind: "managed", view: "folder-review", id };
    assert.equal(toHash(route), `#m/folder-review/${id}`);
    assert.deepEqual(parseRoute(`#m/folder-review/${id}`), route);
    assert.notEqual(
      parseRoute("#m/folder-review/not-a-uuid").view,
      "folder-review",
    );
  } finally {
    setManagedRoutes(false);
  }
  assert.notEqual(parseRoute(`#m/folder-review/${uuid()}`).kind, "managed");
});

test("the client sends the contract's folder publication requests", async () => {
  const created = publicationBody({ mode: "direct", status: "approved" });
  const submitted = publicationBody();
  const approvedBody = {
    ...submitted,
    status: "approved",
    decisionActorId: uuid(),
    decisionAt: NOW,
    decisionComment: null,
  };
  const withdrawn = {
    ...submitted,
    status: "withdrawn",
    decisionActorId: SUBJECT,
    decisionAt: NOW,
    decisionComment: null,
  };
  const snapshot = snapshotBody({ folderPublicationId: submitted.id });
  const listed = listEntry();
  const keys = [];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST /api/v1/folders/${source}/publish-preview`]: () =>
      respond(200, previewBody()),
    "POST /api/v1/folder-publications": () =>
      respond(201, created, { ETag: '"fp-1"' }),
    "GET /api/v1/folder-publications?role=requester": () =>
      respond(200, { items: [listed] }),
    "GET /api/v1/folder-publications?role=reviewer": () =>
      respond(200, { items: [] }),
    [`GET /api/v1/folder-publications/${submitted.id}`]: () =>
      respond(200, submitted, { ETag: '"fp-2"' }),
    [`GET /api/v1/folder-publications/${submitted.id}/items/${docB}`]: () =>
      respond(200, snapshot),
    [`POST /api/v1/folder-publications/${submitted.id}/approve`]: ({
      headers,
    }) => {
      keys.push(headers.get("Idempotency-Key"));
      return respond(201, approvedBody, { ETag: '"fp-3"' });
    },
    [`POST /api/v1/folder-publications/${submitted.id}/decision`]: () =>
      respond(200, withdrawn, { ETag: '"fp-4"' }),
  });
  const client = createManagedClient(fetcher);
  const body = (call) => JSON.parse(call.body);

  // Preview: the destination when one is chosen, nothing for a republication; no If-Match.
  await client.previewFolderPublication(source, {
    destinationFolderId: destination,
  });
  let call = calls.at(-1);
  assert.deepEqual(body(call), { destinationFolderId: destination });
  assert.equal(call.headers.get("If-Match"), null);
  assert.equal(call.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(
    managedValidator("FolderPublicationPreviewRequest")(body(call)),
    true,
  );
  await client.previewFolderPublication(source, {});
  assert.deepEqual(body(calls.at(-1)), {});

  // Create: exactly the schema's keys; an empty summary is left out.
  assert.deepEqual(
    await client.createFolderPublication({
      sourceFolderId: source,
      destinationFolderId: destination,
      summary: "",
    }),
    { value: created, etag: '"fp-1"' },
  );
  call = calls.at(-1);
  assert.deepEqual(body(call), {
    sourceFolderId: source,
    destinationFolderId: destination,
  });
  assert.equal(managedValidator("CreateFolderPublication")(body(call)), true);
  await client.createFolderPublication({
    sourceFolderId: source,
    summary: "Why",
  });
  assert.deepEqual(body(calls.at(-1)), {
    sourceFolderId: source,
    summary: "Why",
  });
  // Owner request 2026-11-06: publishing without the files that cannot go.
  await client.createFolderPublication({
    sourceFolderId: source,
    leaveOut: true,
  });
  assert.deepEqual(body(calls.at(-1)), {
    sourceFolderId: source,
    leaveOut: true,
  });
  assert.equal(
    managedValidator("CreateFolderPublication")(body(calls.at(-1))),
    true,
  );

  assert.deepEqual(await client.listFolderPublications("requester"), [listed]);
  assert.equal(calls.at(-1).body, null);
  assert.deepEqual(await client.listFolderPublications("reviewer"), []);
  assert.deepEqual(await client.getFolderPublication(submitted.id), {
    value: submitted,
    etag: '"fp-2"',
  });
  assert.deepEqual(
    await client.getFolderPublicationItem(submitted.id, docB),
    snapshot,
  );

  // Approve: If-Match from the read, a canonical key per click, `comment` always sent.
  for (let click = 0; click < 2; click += 1) {
    assert.deepEqual(
      await client.approveFolderPublication(
        submitted.id,
        { comment: "" },
        '"fp-2"',
        newUuid(),
      ),
      { value: approvedBody, etag: '"fp-3"' },
    );
    call = calls.at(-1);
    assert.equal(call.headers.get("If-Match"), '"fp-2"');
    assert.deepEqual(body(call), { comment: "" });
    assert.equal(
      managedValidator("FolderPublicationApprove")(body(call)),
      true,
    );
  }
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  const before = calls.length;
  await assert.rejects(
    client.approveFolderPublication(
      submitted.id,
      { comment: "" },
      '"fp-2"',
      "not-a-key",
    ),
    { code: "invalid-request" },
  );
  await assert.rejects(client.getFolderPublication("not-an-id"), {
    code: "invalid-request",
  });
  assert.equal(calls.length, before);

  // Withdraw or reject: If-Match, and no empty comment.
  assert.deepEqual(
    await client.decideFolderPublication(
      submitted.id,
      { decision: "withdraw", comment: "" },
      '"fp-2"',
    ),
    { value: withdrawn, etag: '"fp-4"' },
  );
  call = calls.at(-1);
  assert.equal(call.headers.get("If-Match"), '"fp-2"');
  assert.deepEqual(body(call), { decision: "withdraw" });
  assert.equal(managedValidator("FolderPublicationDecision")(body(call)), true);
});

test("an answer past a limit says only what the server sent", () => {
  const shows = (...codes) =>
    fp.reviewShows({ folderBlockers: codes.map((code) => ({ code })) });
  assert.deepEqual(shows(), { contents: true, counts: true });
  assert.deepEqual(shows("folder-moved"), { contents: true, counts: true });
  assert.deepEqual(shows("too-many-blockers"), {
    contents: true,
    counts: false,
  });
  for (const code of ["too-many-documents", "too-many-folders"])
    assert.deepEqual(shows(code), { contents: false, counts: false }, code);
});
