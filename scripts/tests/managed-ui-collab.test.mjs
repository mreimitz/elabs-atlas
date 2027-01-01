/**
 * DG-75 step 2 / DG-73 / DG-76 UI: Personal and Shared areas, folder sharing, moves,
 * proposals, review and publications in the browser's managed data layer (src/managed/).
 *
 * Every fixture is first validated with ajv against schema/managed-api.v1.json (or, for
 * `PersonalArea`, the proposed schema in docs/managed-platform-contract.md); the strict
 * guards must accept exactly those bodies and refuse what the schema refuses. Request bodies
 * the client sends are validated against the contract's request schemas. No network.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  CSRF,
  SUBJECT,
  TENANT,
  contract,
  documentBody,
  errorBody,
  folder,
  managedValidator,
  page,
  respond,
  revision,
  scriptedFetch,
  uuid,
} from "./helpers/managed-ui-fixtures.mjs";
import {
  grant,
  movePreview,
  personalArea,
  proposalBody,
  publication,
  review,
  reviewProposal,
} from "./helpers/managed-ui-collab-fixtures.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}/${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const guards = await load("src/managed/guards.ts");
const { createManagedClient } = await load("src/managed/client.ts");
const {
  endpointAreaSource,
  sharedFolderLabel,
  sharedFolderOwner,
  sharedFolderText,
  isColleaguePersonalRoot,
  descendantIds,
} = await load("src/managed/areas.ts");
const { parseRoute, toHash, setManagedRoutes } = await load(
  "src/routes/use-hash.ts",
);

const schemas = contract.components.schemas;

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
  assert.throws(() => guard(body), guards.ManagedResponseError);
}

const ETAG = '"f-1"';

test("new guards accept schema-valid bodies unchanged", () => {
  const area = personalArea(undefined, [folder({ ownerIds: [SUBJECT] })], "c");
  assert.deepEqual(valid("PersonalArea", area, guards.parsePersonalArea), area);
  const g = grant({ role: "folder-owner" });
  const group = grant(
    { role: "contributor" },
    { type: "group", subjectId: null, displayName: "Platform team" },
  );
  assert.deepEqual(valid("Grant", g, guards.parseGrant), g);
  assert.deepEqual(
    valid("GrantPage", page([g, group]), guards.parseGrantPage),
    page([g, group]),
  );
  const m = movePreview({ broadensAccess: true });
  assert.deepEqual(valid("MovePreview", m, guards.parseMovePreview), m);
  // A server from before the field never sends it, and a move that opens no draft leaves it out.
  assert.ok(!Object.hasOwn(guards.parseMovePreview(m), "opensDrafts"));
  const drafts = { ...m, opensDrafts: true };
  assert.deepEqual(
    valid("MovePreview", drafts, guards.parseMovePreview),
    drafts,
  );
  const rp = reviewProposal();
  assert.deepEqual(valid("ReviewProposal", rp, guards.parseReviewProposal), rp);
  const unrecorded = reviewProposal({
    displayMetadataStatus: "unavailable",
    summary: null,
    submittedTitle: "Review submission",
    status: "approved",
    decisionActor: { id: uuid(), displayName: "Olivia Owner" },
    decisionAt: "2026-10-02T12:00:00Z",
    decisionComment: "",
  });
  assert.deepEqual(
    valid("ReviewProposal", unrecorded, guards.parseReviewProposal),
    unrecorded,
  );
  assert.deepEqual(
    valid(
      "ReviewProposalPage",
      page([rp], "next"),
      guards.parseReviewProposalPage,
    ),
    page([rp], "next"),
  );
  const p = proposalBody();
  assert.deepEqual(valid("Proposal", p, guards.parseProposal), p);
  // DG-610: the design the Public copy is redrawn with, and nothing that is no design's name.
  for (const [name, body, parse] of [
    ["Proposal", p, guards.parseProposal],
    ["ReviewProposal", rp, guards.parseReviewProposal],
  ]) {
    const redrawn = { ...body, redrawDesign: "corporate" };
    assert.deepEqual(valid(name, redrawn, parse), redrawn);
    for (const redrawDesign of ["", "Not a name", null, 7, "a".repeat(65)])
      assert.throws(() => parse({ ...body, redrawDesign }));
  }
  const pub = publication({ number: 3 });
  assert.deepEqual(
    valid("PublicPublication", pub, guards.parsePublication),
    pub,
  );
  // DG-593: the approve answer may say that names became ordinary text, as a boolean.
  const named = { ...pub, namesWritten: true };
  assert.deepEqual(
    valid("PublicPublication", named, guards.parsePublication),
    named,
  );
  for (const namesWritten of ["yes", 1, null])
    assert.throws(() => guards.parsePublication({ ...pub, namesWritten }));
  assert.deepEqual(
    valid("PublicPublicationPage", page([pub]), guards.parsePublicationPage),
    page([pub]),
  );
  const r = review();
  const parsed = valid("Review", r, guards.parseReview);
  assert.deepEqual(parsed.proposal, r.proposal);
  assert.deepEqual(parsed.comparison, r.comparison);
  assert.deepEqual(parsed.submitted.root, r.submitted.root);
  assert.deepEqual(parsed.access, r.access);
  const first = review({ base: null });
  first.comparison.baseSnapshotId = null;
  assert.equal(valid("Review", first, guards.parseReview).base, null);
  // N8: a story's unfinished stops ride with the review; absent, nothing is made up.
  assert.equal("unfinished" in parsed, false);
  const unfinished = review({
    unfinished: ["Stop 3, “Pricing”: the content area is empty."],
  });
  assert.deepEqual(valid("Review", unfinished, guards.parseReview).unfinished, [
    "Stop 3, “Pricing”: the content area is empty.",
  ]);
  refused("Review", review({ unfinished: [""] }), guards.parseReview);
});

test("DG-567: a combined proposal links up to five earlier proposals it replaced", () => {
  const proposal = reviewProposal({
    kind: "whiteboard",
    earlierProposalIds: [uuid(), uuid()],
  });
  assert.deepEqual(
    valid("ReviewProposal", proposal, guards.parseReviewProposal),
    proposal,
  );
  for (const earlierProposalIds of [
    [],
    ["not-an-id"],
    Array.from({ length: 6 }, () => uuid()),
  ])
    refused(
      "ReviewProposal",
      { ...proposal, earlierProposalIds },
      guards.parseReviewProposal,
    );
});

test("DG-547: a package proposal names its designs and the Design area its packages", () => {
  const changed = {
    documentId: uuid(),
    kind: "story-template",
    name: "house",
    title: "House look",
    change: "changed",
    currentVersion: "2.1.0",
    proposedVersion: "2.1.1",
    submittedRevisionId: uuid(),
    expectedPublicationId: uuid(),
  };
  const added = { ...changed, change: "added", currentVersion: null };
  const removed = {
    ...changed,
    title: null,
    change: "removed",
    proposedVersion: null,
  };
  const proposal = reviewProposal({
    kind: "design-package",
    packageMembers: [changed, added, removed],
  });
  assert.deepEqual(
    valid("ReviewProposal", proposal, guards.parseReviewProposal),
    proposal,
  );
  for (const bad of [
    { change: "moved" },
    { kind: "doc" },
    { extra: 1 },
    { title: "" },
    { title: 1 },
    { title: "x".repeat(513) },
  ])
    refused(
      "ReviewProposal",
      { ...proposal, packageMembers: [{ ...changed, ...bad }] },
      guards.parseReviewProposal,
    );
  const { root, children } = personalArea();
  const released = {
    documentId: uuid(),
    name: "corporate",
    label: null,
    version: "1.0.1",
    publicationId: uuid(),
    members: [
      {
        documentId: changed.documentId,
        kind: "story-template",
        name: "house",
        version: "2.1.1",
        publicationId: uuid(),
        changed: true,
      },
    ],
  };
  const area = { root, children, packages: [released] };
  assert.deepEqual(valid("DesignArea", area, guards.parseDesignArea), area);
  const { members: _members, ...bare } = released;
  refused("DesignArea", { ...area, packages: [bare] }, guards.parseDesignArea);
});

test("new guards refuse what the schema refuses", () => {
  refused("Grant", { ...grant(), extra: 1 }, guards.parseGrant);
  refused("Grant", grant({ role: "owner" }), guards.parseGrant);
  // A group never carries a subject (the contract's oneOf).
  refused(
    "Grant",
    grant({}, { type: "group", subjectId: uuid() }),
    guards.parseGrant,
  );
  refused(
    "MovePreview",
    { ...movePreview(), sourceEtag: 'W/"x"' },
    guards.parseMovePreview,
  );
  const { broadensAccess: _b, ...noFlag } = movePreview();
  refused("MovePreview", noFlag, guards.parseMovePreview);
  refused(
    "MovePreview",
    { ...movePreview(), opensDrafts: "yes" },
    guards.parseMovePreview,
  );
  refused(
    "ReviewProposal",
    reviewProposal({ displayMetadataStatus: "unavailable" }),
    guards.parseReviewProposal,
  );
  refused(
    "ReviewProposal",
    reviewProposal({ summary: null }),
    guards.parseReviewProposal,
  );
  refused(
    "ReviewProposal",
    reviewProposal({ status: "published" }),
    guards.parseReviewProposal,
  );
  refused(
    "PublicPublication",
    publication({ number: 0 }),
    guards.parsePublication,
  );
  const badSnapshot = review();
  badSnapshot.submitted.root.snapshotId = "snap-1";
  refused("Review", badSnapshot, guards.parseReview);
  const badCapability = review();
  badCapability.access.capabilities["made.up"] = {
    allowed: true,
    reason: "allowed",
  };
  refused("Review", badCapability, guards.parseReview);
  refused(
    "PersonalArea",
    { ...personalArea(), extra: true },
    guards.parsePersonalArea,
  );
  refused("PersonalArea", { root: folder() }, guards.parsePersonalArea);
});

test("planned optional members are accepted when present, never required", () => {
  const shared = folder({ ownerDisplay: "Alice Example" });
  // In the contract since the DG-75 seam.
  assert.equal(managedValidator("Folder")(shared), true);
  assert.deepEqual(guards.parseFolder(shared), shared);
  // Exactly the schema's bounds: any 1-256 character string, nothing more.
  const nul = folder({ ownerDisplay: "A\u0000" });
  assert.equal(managedValidator("Folder")(nul), true);
  assert.deepEqual(guards.parseFolder(nul), nul);
  const long = folder({ ownerDisplay: "x".repeat(257) });
  assert.equal(managedValidator("Folder")(long), false);
  assert.throws(() => guards.parseFolder(long), guards.ManagedResponseError);
  assert.equal(
    managedValidator("Revision")(
      revision({ author: { id: uuid(), displayName: "Alice Example" } }),
    ),
    true,
  );
  const authored = revision({
    author: { id: uuid(), displayName: "Alice Example" },
  });
  assert.equal(managedValidator("Revision")(authored), true);
  assert.deepEqual(guards.parseRevision(authored), authored);
  // Strictness stays: a wrong type, or any other unknown member, is refused.
  assert.throws(
    () => guards.parseFolder({ ...folder(), ownerDisplay: "" }),
    guards.ManagedResponseError,
  );
  assert.throws(
    () => guards.parseRevision({ ...revision(), author: "Alice" }),
    guards.ManagedResponseError,
  );
  assert.throws(
    () => guards.parseFolder({ ...folder(), ownerName: "Alice" }),
    guards.ManagedResponseError,
  );
  assert.deepEqual(Object.keys(guards.PLANNED_OPTIONAL).sort(), [
    "DeletedDocumentItem",
    "Document",
    "Folder",
    "PublishedDocumentItem",
    "Revision",
    // DG-319: a search hit's tags.
    "SearchHit",
  ]);
});

test("new guard enums match the contract", () => {
  assert.deepEqual([...guards.FOLDER_ROLES], schemas.FolderRole.enum);
  assert.deepEqual(
    [...guards.PROPOSAL_STATUSES],
    schemas.ReviewProposal.properties.status.enum,
  );
  assert.deepEqual(
    [...guards.BASE_STATUSES],
    schemas.ReviewProposal.properties.baseStatus.enum,
  );
  assert.deepEqual(
    [...guards.CAPABILITY_NAMES],
    Object.keys(schemas.Capabilities.properties),
  );
  assert.deepEqual(
    [...guards.PRINCIPAL_TYPES],
    schemas.PrincipalDisplay.properties.type.enum,
  );
});

test("the endpoint area source reads Personal and Shared when mounted", async () => {
  const root = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const child = folder({ parentId: root.id, ownerIds: [SUBJECT] });
  const team = folder({ name: "Team" });
  const area = personalArea(root, [child], "more");
  assert.equal(managedValidator("PersonalArea")(area), true);
  const { fetcher, calls } = scriptedFetch({
    "GET /api/v1/personal?limit=100": () =>
      respond(200, area, { ETag: '"root-1"' }),
    "GET /api/v1/personal?cursor=more&limit=100": () =>
      respond(200, personalArea(root, [], null), { ETag: '"root-1"' }),
    "GET /api/v1/shared?limit=100": () => respond(200, page([team])),
  });
  const source = endpointAreaSource(createManagedClient(fetcher));
  const personal = await source.personal();
  assert.equal(personal.status, "ready");
  assert.deepEqual(personal.root, root);
  assert.deepEqual(personal.folders, [child]);
  assert.equal(personal.cursor, "more");
  assert.deepEqual(await source.personalChildren("more"), page([]));
  assert.deepEqual(await source.sharedFolders(null), page([team]));
  // The endpoint lists are top level only: lazy subfolders use the folder index.
  assert.equal(typeof source.folderIndex, "function");
  assert.deepEqual(
    calls.map((c) => c.key),
    [
      "GET /api/v1/personal?limit=100",
      "GET /api/v1/personal?cursor=more&limit=100",
      "GET /api/v1/shared?limit=100",
    ],
  );
});

test("the endpoint area source falls back to the folder list when not mounted", async () => {
  for (const status of [401, 404]) {
    const team = folder();
    let personalCalls = 0;
    let sharedCalls = 0;
    const { fetcher } = scriptedFetch({
      "GET /api/v1/personal?limit=100": () => {
        personalCalls += 1;
        return respond(
          status,
          errorBody(status === 401 ? "authentication-required" : "not-found"),
        );
      },
      "GET /api/v1/shared?limit=100": () => {
        sharedCalls += 1;
        return respond(status, errorBody("authentication-required"));
      },
      "GET /api/v1/folders?limit=100": () => respond(200, page([team], "n")),
      "GET /api/v1/folders?cursor=n&limit=100": () => respond(200, page([])),
    });
    const source = endpointAreaSource(createManagedClient(fetcher));
    assert.deepEqual(await source.personal(), { status: "unavailable" });
    assert.deepEqual(await source.sharedFolders(null), page([team], "n"));
    // The fallback is kept: the next page continues the folder list's own cursor.
    assert.deepEqual(await source.sharedFolders("n"), page([]));
    assert.deepEqual(await source.personal(), { status: "unavailable" });
    assert.equal(personalCalls, 1);
    assert.equal(sharedCalls, 1);
    // The interim Shared list already is the folder index.
    assert.equal(source.folderIndex, undefined);
  }
  // Any other refusal is shown, never silently replaced.
  const { fetcher } = scriptedFetch({
    "GET /api/v1/personal?limit=100": () =>
      respond(503, errorBody("session-read-only")),
  });
  await assert.rejects(
    endpointAreaSource(createManagedClient(fetcher)).personal(),
    { code: "session-read-only" },
  );
});

test("Shared labels a colleague's Personal root by its owner, a shared subfolder by its name", () => {
  assert.deepEqual(sharedFolderLabel(folder({ name: "Team" })), {
    name: "Team",
    from: null,
  });
  // The root: what the server guarantees about every Personal root (a restricted root named
  // "Personal"; docs/managed-policy.md).
  const personalRoot = folder({
    name: "Personal",
    accessMode: "restricted",
    ownerDisplay: "Alice",
  });
  assert.equal(managedValidator("Folder")(personalRoot), true);
  assert.equal(isColleaguePersonalRoot(personalRoot), true);
  assert.deepEqual(sharedFolderLabel(personalRoot), {
    name: "Alice’s Personal",
    from: null,
  });
  // A subfolder of Alice's Personal area shared on its own: GET /api/v1/shared reports it
  // with `parentId: null` too (its parent is not readable), so its own name shows, with
  // where it lives as a hint (wave-2 review of DG-56).
  for (const sub of [
    folder({ name: "Designs", ownerDisplay: "Alice" }),
    folder({
      name: "Designs",
      accessMode: "restricted",
      ownerDisplay: "Alice",
    }),
    folder({ name: "Designs", parentId: uuid(), ownerDisplay: "Alice" }),
    // Named "Personal" but not a restricted root: still a subfolder.
    folder({ name: "Personal", ownerDisplay: "Alice" }),
    folder({
      name: "Personal",
      accessMode: "restricted",
      parentId: uuid(),
      ownerDisplay: "Alice",
    }),
  ]) {
    assert.equal(managedValidator("Folder")(sub), true);
    assert.equal(isColleaguePersonalRoot(sub), false, JSON.stringify(sub));
    assert.deepEqual(sharedFolderLabel(sub), {
      name: sub.name,
      from: "in Alice’s Personal",
    });
  }
  // A team folder never reads as anyone's Personal, whatever its name.
  assert.equal(
    isColleaguePersonalRoot(
      folder({ name: "Personal", accessMode: "restricted" }),
    ),
    false,
  );
  // One line for accessible names and pickers.
  assert.equal(
    sharedFolderText({ name: "Designs", from: "in Alice’s Personal" }),
    "Designs (in Alice’s Personal)",
  );
  assert.equal(sharedFolderText({ name: "Team", from: null }), "Team");
  // Issue #26: whose avatar ends a Shared row: the named owner where the server sends one, else
  // the first owner id with the Personal area's display name; a team folder names nobody.
  assert.equal(sharedFolderOwner(folder({ name: "Team" })), null);
  assert.deepEqual(
    sharedFolderOwner(
      folder({ ownerDisplay: "Alice", ownerIds: [SUBJECT, uuid()] }),
    ),
    { subjectId: SUBJECT, name: "Alice" },
  );
  const named = uuid();
  assert.deepEqual(
    sharedFolderOwner(
      folder({
        ownerDisplay: "Alice",
        ownerIds: [SUBJECT],
        owner: { id: named, displayName: "Alice Example" },
      }),
    ),
    { subjectId: named, name: "Alice Example" },
  );
  assert.deepEqual(
    sharedFolderOwner(folder({ ownerDisplay: "Alice", ownerIds: [] })),
    { subjectId: null, name: "Alice" },
  );
  const a = folder();
  const b = folder({ parentId: a.id });
  const c = folder({ parentId: b.id });
  assert.deepEqual([...descendantIds([a, b, c], a.id)], [b.id, c.id]);
});

test("a Personal subfolder is created without owners", async () => {
  const parent = folder({ ownerIds: [SUBJECT] });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "GET /api/v1/personal?limit=100": () =>
      respond(200, personalArea(parent), { ETag: '"r"' }),
    "POST /api/v1/folders": () =>
      respond(201, folder({ parentId: parent.id, ownerIds: [SUBJECT] })),
  });
  const area = await endpointAreaSource(
    createManagedClient(fetcher),
  ).personal();
  await area.createFolder(parent.id, "Drafts");
  const body = JSON.parse(calls.at(-1).body);
  assert.deepEqual(body, {
    parentId: parent.id,
    name: "Drafts",
    accessMode: "inherited",
    grants: [],
  });
  // A contract-valid CreateFolder (`owners` is optional: the server defaults it in Personal).
  assert.equal(managedValidator("CreateFolder")(body), true);
  const { owners: _o, ...withoutOwners } = schemas.CreateFolder.properties;
  assert.deepEqual(Object.keys(body).sort(), Object.keys(withoutOwners).sort());
});

test("sharing reads grants with their ETag and saves the complete set under If-Match", async () => {
  const f = folder({ ownerIds: [SUBJECT] });
  const me = grant(
    { role: "folder-owner" },
    { subjectId: SUBJECT, displayName: "Dana Example" },
  );
  const team = grant(
    { role: "reader" },
    { type: "group", subjectId: null, displayName: "Platform" },
  );
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/folders/${f.id}/grants`]: () =>
      respond(200, page([me, team]), { ETag: ETAG }),
    [`PUT /api/v1/folders/${f.id}/grants`]: () =>
      respond(200, f, { ETag: '"f-2"' }),
  });
  const client = createManagedClient(fetcher);
  const listed = await client.listGrants(f.id);
  assert.deepEqual(listed, { value: page([me, team]), etag: ETAG });
  const { grantsInput } = await load("src/managed/share-dialog.tsx");
  const added = uuid();
  const input = grantsInput(f.accessMode, [
    ...listed.value.items,
    {
      principal: {
        type: "user",
        tenantId: TENANT,
        objectId: added,
        displayName: "x",
        subjectId: null,
      },
      role: "contributor",
    },
  ]);
  const saved = await client.setGrants(f.id, input, listed.etag);
  assert.deepEqual(saved, { value: f, etag: '"f-2"' });
  const put = calls.at(-1);
  assert.equal(put.headers.get("If-Match"), ETAG);
  assert.equal(put.headers.get("X-CSRF-Token"), CSRF);
  const body = JSON.parse(put.body);
  const validate = managedValidator("SetGrants");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  // Owners are exactly the co-owner users; a group is never an owner.
  assert.deepEqual(body.owners, [
    { type: "user", tenantId: TENANT, objectId: me.principal.objectId },
  ]);
  assert.equal(body.grants.length, 3);
  assert.deepEqual(body.grants[2], {
    principal: { type: "user", objectId: added, tenantId: TENANT },
    role: "contributor",
  });
  // A grant list without an ETag is never trusted for an update.
  const { fetcher: noTag } = scriptedFetch({
    [`GET /api/v1/folders/${f.id}/grants`]: () => respond(200, page([me])),
  });
  await assert.rejects(createManagedClient(noTag).listGrants(f.id), {
    code: "invalid-response",
  });
});

/** A scripted grants + folder server whose folder ETag/accessMode follow `folderReads`. */
function sharingServer(f, grants, grantEtag, folderReads) {
  let folderCalls = 0;
  let grantCalls = 0;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/folders/${f.id}/grants`]: () => {
      grantCalls += 1;
      return respond(200, page(grants), { ETag: grantEtag });
    },
    [`GET /api/v1/folders/${f.id}`]: () => {
      const read = folderReads[Math.min(folderCalls, folderReads.length - 1)];
      folderCalls += 1;
      const body = { ...f, accessMode: read.accessMode };
      assert.equal(managedValidator("Folder")(body), true);
      return respond(200, body, { ETag: read.etag });
    },
    [`PUT /api/v1/folders/${f.id}/grants`]: () =>
      respond(200, f, { ETag: '"f-9"' }),
  });
  return {
    client: createManagedClient(fetcher),
    calls,
    counts: () => ({ grantCalls, folderCalls }),
  };
}

test("sharing saves the access mode read under the same ETag, not the cached folder", async () => {
  const { loadSharing, saveSharing } = await load(
    "src/managed/share-dialog.tsx",
  );
  // The sidebar cached this folder as `inherited`; another owner has since restricted it.
  const cached = folder({ ownerIds: [SUBJECT], accessMode: "inherited" });
  const me = grant(
    { role: "folder-owner" },
    { subjectId: SUBJECT, displayName: "Dana Example" },
  );
  const { client, calls, counts } = sharingServer(cached, [me], '"f-5"', [
    { accessMode: "restricted", etag: '"f-5"' },
  ]);
  const state = await loadSharing(client, cached.id);
  assert.deepEqual(state, {
    grants: [me],
    accessMode: "restricted",
    etag: '"f-5"',
  });
  assert.deepEqual(counts(), { grantCalls: 1, folderCalls: 1 });
  await saveSharing(client, cached.id, state, [me]);
  const put = calls.at(-1);
  assert.equal(put.key, `PUT /api/v1/folders/${cached.id}/grants`);
  assert.equal(put.headers.get("If-Match"), '"f-5"');
  const body = JSON.parse(put.body);
  assert.equal(managedValidator("SetGrants")(body), true);
  // Never silently flipped back to the cached `inherited`.
  assert.equal(body.accessMode, "restricted");
});

test("sharing re-reads once when the folder changes between reads, then reports the change", async () => {
  const { loadSharing, SHARE_LABELS, shareErrorMessage } = await load(
    "src/managed/share-dialog.tsx",
  );
  const f = folder({ ownerIds: [SUBJECT] });
  const me = grant({ role: "folder-owner" }, { subjectId: SUBJECT });

  // One mismatch (the folder moved on to f-6 after the grants read): read the pair again.
  const recovering = sharingServer(f, [me], '"f-6"', [
    { accessMode: "inherited", etag: '"f-7"' },
    { accessMode: "restricted", etag: '"f-6"' },
  ]);
  const state = await loadSharing(recovering.client, f.id);
  assert.equal(state.etag, '"f-6"');
  assert.equal(state.accessMode, "restricted");
  assert.deepEqual(recovering.counts(), { grantCalls: 2, folderCalls: 2 });

  // A persistent mismatch: 409 `conflict`, shown as "changed while editing"; nothing is saved.
  const moving = sharingServer(f, [me], '"f-6"', [
    { accessMode: "inherited", etag: '"f-8"' },
  ]);
  const refused = await loadSharing(moving.client, f.id).catch((e) => e);
  assert.equal(refused.code, "conflict");
  assert.equal(refused.status, 409);
  assert.equal(shareErrorMessage(refused), SHARE_LABELS.stale);
  assert.deepEqual(moving.counts(), { grantCalls: 2, folderCalls: 2 });
  assert.equal(
    moving.calls.some((c) => c.key.startsWith("PUT ")),
    false,
  );
});

test("share refusals read as sentences: stale, not found, read-only", async () => {
  const { shareErrorMessage, SHARE_LABELS } = await load(
    "src/managed/share-dialog.tsx",
  );
  const { ManagedApiError } = await load("src/managed/client.ts");
  for (const code of ["conflict", "precondition-failed"])
    assert.equal(
      shareErrorMessage(new ManagedApiError(409, code, "x")),
      SHARE_LABELS.stale,
    );
  assert.equal(
    shareErrorMessage(new ManagedApiError(404, "not-found", "x")),
    SHARE_LABELS.notFound,
  );
  assert.equal(
    shareErrorMessage(new ManagedApiError(503, "session-read-only", "x")),
    "Editing is paused, try again later.",
  );
});

test("a move previews, then commits that preview with both ETags", async () => {
  const doc = documentBody();
  const dest = uuid();
  const preview = movePreview({
    sourceId: doc.id,
    destinationFolderId: dest,
    broadensAccess: true,
  });
  assert.equal(managedValidator("MovePreview")(preview), true);
  const moved = { ...doc, folderId: dest };
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`POST /api/v1/documents/${doc.id}/move-preview`]: () =>
      respond(200, preview),
    [`POST /api/v1/documents/${doc.id}/move`]: () =>
      respond(200, moved, { ETag: '"doc-9"' }),
    [`POST /api/v1/folders/${dest}/move`]: () =>
      respond(409, errorBody("conflict")),
  });
  const client = createManagedClient(fetcher);
  const got = await client.previewMove("document", doc.id, dest);
  assert.deepEqual(got, preview);
  const previewCall = calls.at(-1);
  assert.equal(previewCall.headers.get("If-Match"), null);
  assert.equal(
    managedValidator("MovePreviewRequest")(JSON.parse(previewCall.body)),
    true,
  );
  const result = await client.commitMove(
    "document",
    doc.id,
    {
      previewId: got.id,
      destinationFolderId: got.destinationFolderId,
      expectedDestinationEtag: got.destinationEtag,
      acknowledgeExposure: true,
    },
    got.sourceEtag,
  );
  assert.deepEqual(result, { value: moved, etag: '"doc-9"' });
  const commit = calls.at(-1);
  assert.equal(commit.headers.get("If-Match"), '"src-1"');
  const body = JSON.parse(commit.body);
  assert.equal(managedValidator("MoveRequest")(body), true);
  assert.equal(body.acknowledgeExposure, true);
  await assert.rejects(
    client.commitMove(
      "folder",
      dest,
      {
        previewId: got.id,
        destinationFolderId: uuid(),
        expectedDestinationEtag: '"d"',
        acknowledgeExposure: false,
      },
      '"s"',
    ),
    { code: "conflict" },
  );
  // A malformed destination ETag is never sent.
  const before = calls.length;
  await assert.rejects(
    client.commitMove(
      "document",
      doc.id,
      {
        previewId: got.id,
        destinationFolderId: dest,
        expectedDestinationEtag: "nope",
        acknowledgeExposure: false,
      },
      '"s"',
    ),
    { code: "precondition-required" },
  );
  assert.equal(calls.length, before);
});

test("move destinations: the subtree of a moved folder is never offered", async () => {
  const { destinationOptions } = await load("src/managed/move-destinations.ts");
  const a = folder({ name: "A" });
  const b = folder({ name: "B", parentId: a.id });
  const c = folder({ name: "C", parentId: b.id });
  const d = folder({ name: "D", parentId: a.id });
  const all = [a, b, c, d];
  assert.deepEqual(
    destinationOptions(all, [a], new Set()).map((o) => [o.label, o.depth]),
    [
      ["A", 0],
      ["B", 1],
      ["C", 2],
      ["D", 1],
    ],
  );
  const excluded = new Set([b.id, ...descendantIds(all, b.id)]);
  assert.deepEqual(
    destinationOptions(all, [a], excluded).map((o) => o.label),
    ["A", "D"],
  );
});

test("DG-299 move destinations: a Catalog item stays in the Catalog, in folders the person manages", async () => {
  // The dialog itself loads the component library; its destinations live apart.
  const { moveDestinationGroups } = await load(
    "src/managed/move-destinations.ts",
  );
  const { coOwnsPublicFolder } = await load(
    "src/managed/library-collections.ts",
  );
  const MOVE_LABELS = {
    personal: "Personal",
    shared: "Shared with me",
    catalog: "Catalog",
  };
  const catalogRoot = folder({
    name: "Catalog",
    slot: "catalog-root",
    ownerIds: [SUBJECT],
  });
  const vendors = folder({
    name: "Vendors",
    parentId: catalogRoot.id,
    ownerIds: [SUBJECT],
  });
  const cloud = folder({ name: "Cloud", parentId: vendors.id });
  const other = folder({ name: "Other", parentId: catalogRoot.id });
  const personalRoot = folder({
    name: "Me",
    slot: "personal-root",
    ownerIds: [SUBJECT],
  });
  const notes = folder({ name: "Notes", parentId: personalRoot.id });
  const team = folder({ name: "Team" });
  const all = [catalogRoot, vendors, cloud, other, personalRoot, notes, team];
  // As `managesFolder` in the Catalog: an administrator, or an owner listed on an ordinary
  // folder at or above it.
  const user = (folder) => coOwnsPublicFolder(SUBJECT, folder.id, all);
  const administrator = () => true;
  const groups = (target, manages = user) =>
    moveDestinationGroups({
      target,
      folders: all,
      manages,
      personalRoot,
      sharedList: [team],
    })
      .filter((g) => g.options.length > 0)
      .map((g) => [g.title, g.options.map((o) => o.label)]);
  const inCloud = {
    kind: "document",
    id: "d1",
    name: "Acme",
    currentFolderId: cloud.id,
    documentKind: "catalog-entry",
  };
  // A Catalog subfolder owner: their folder and those below, never the root (an owner listed
  // on the root counts for nothing) nor another owner's folder; no Personal or Shared.
  assert.deepEqual(groups(inCloud), [
    [MOVE_LABELS.catalog, ["Vendors", "Cloud"]],
  ]);
  // An administrator: the whole Catalog, the root labelled as the area.
  assert.deepEqual(groups(inCloud, administrator), [
    [MOVE_LABELS.catalog, ["Catalog", "Vendors", "Cloud", "Other"]],
  ]);
  // A Catalog folder never moves into itself or below.
  assert.deepEqual(
    groups({
      kind: "folder",
      id: vendors.id,
      name: "Vendors",
      currentFolderId: catalogRoot.id,
    }),
    [],
  );
  // From outside: only a diagram or a component is offered the Catalog (as the server lets
  // it in); a catalog entry, a Markdown document, an unknown kind and a folder are not.
  const outside = (overrides) => ({
    kind: "document",
    id: "d2",
    name: "Thing",
    currentFolderId: notes.id,
    ...overrides,
  });
  const plain = [
    [MOVE_LABELS.personal, ["Personal", "Notes"]],
    [MOVE_LABELS.shared, ["Team"]],
  ];
  for (const documentKind of ["diagram", "component"])
    assert.deepEqual(groups(outside({ documentKind })), [
      ...plain,
      [MOVE_LABELS.catalog, ["Vendors", "Cloud"]],
    ]);
  for (const documentKind of ["catalog-entry", "doc", undefined])
    assert.deepEqual(groups(outside({ documentKind })), plain);
  assert.deepEqual(
    groups({
      kind: "folder",
      id: notes.id,
      name: "Notes",
      currentFolderId: personalRoot.id,
    }),
    [
      [MOVE_LABELS.personal, ["Personal"]],
      [MOVE_LABELS.shared, ["Team"]],
    ],
  );
});

test("proposals: submit, review, decide and approve send contract bodies", async () => {
  const doc = documentBody({ publicationId: uuid() });
  const head = revision({
    id: doc.headRevisionId,
    documentId: doc.id,
    reviewBasePublicationId: doc.publicationId,
  });
  const created = proposalBody({
    targetDocumentId: doc.id,
    submittedDocumentId: doc.id,
    submittedRevisionId: head.id,
    expectedPublicationId: doc.publicationId,
  });
  const r = review();
  const decided = reviewProposal({
    ...r.proposal,
    status: "rejected",
    decisionActor: { id: uuid(), displayName: "Olivia Owner" },
    decisionAt: "2026-10-02T12:00:00Z",
    decisionComment: "Not yet",
  });
  const pub = publication({ number: 4 });
  const keys = [];
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/proposals": () => respond(201, created),
    [`GET /api/v1/proposals/${r.proposal.id}/review`]: () =>
      respond(200, r, { ETag: '"p-1"' }),
    [`POST /api/v1/proposals/${r.proposal.id}/decision`]: () =>
      respond(200, decided, { ETag: '"p-2"' }),
    [`POST /api/v1/proposals/${r.proposal.id}/approve`]: ({ headers }) => {
      keys.push(headers.get("Idempotency-Key"));
      return respond(201, pub, { ETag: '"p-3"' });
    },
    "GET /api/v1/proposals?view=mine&limit=20": () =>
      respond(200, page([r.proposal])),
    "GET /api/v1/proposals?view=reviewable&limit=20": () =>
      respond(400, errorBody("invalid-request")),
    [`GET /api/v1/documents/${doc.id}/publications?limit=20`]: () =>
      respond(200, page([pub], "older")),
  });
  const client = createManagedClient(fetcher);
  const { proposalInput } = await load("src/managed/proposals.tsx");
  assert.deepEqual(
    await client.submitProposal(proposalInput(doc, head, "Ready")),
    created,
  );
  const submitBody = JSON.parse(calls.at(-1).body);
  assert.equal(managedValidator("CreateProposal")(submitBody), true);
  assert.deepEqual(submitBody, {
    targetDocumentId: doc.id,
    submittedDocumentId: doc.id,
    submittedRevisionId: head.id,
    expectedPublicationId: doc.publicationId,
    summary: "Ready",
  });

  const loaded = await client.getReview(r.proposal.id);
  assert.equal(loaded.etag, '"p-1"');
  const decision = await client.decideProposal(
    r.proposal.id,
    { decision: "reject", comment: "Not yet" },
    loaded.etag,
  );
  assert.deepEqual(decision, { value: decided, etag: '"p-2"' });
  assert.equal(calls.at(-1).headers.get("If-Match"), '"p-1"');
  assert.equal(
    managedValidator("DecisionRequest")(JSON.parse(calls.at(-1).body)),
    true,
  );

  const { newUuid } = await load("src/managed/uuid.ts");
  for (let click = 0; click < 2; click += 1) {
    const approved = await client.approveProposal(
      r.proposal.id,
      {
        expectedPublicationId: r.proposal.expectedPublicationId,
        submittedRevisionId: r.proposal.submittedRevisionId,
        comment: "",
      },
      loaded.etag,
      newUuid(),
    );
    assert.deepEqual(approved, { value: pub, etag: '"p-3"' });
    const call = calls.at(-1);
    assert.equal(call.headers.get("If-Match"), '"p-1"');
    assert.equal(
      managedValidator("ApproveRequest")(JSON.parse(call.body)),
      true,
    );
  }
  // One fresh canonical key per click.
  assert.equal(keys.length, 2);
  assert.notEqual(keys[0], keys[1]);
  for (const key of keys)
    assert.match(
      key,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  const before = calls.length;
  await assert.rejects(
    client.approveProposal(
      r.proposal.id,
      {
        expectedPublicationId: null,
        submittedRevisionId: uuid(),
        comment: "",
      },
      loaded.etag,
      "not-a-key",
    ),
    { code: "invalid-request" },
  );
  assert.equal(calls.length, before);

  assert.deepEqual(
    await client.listProposals({ view: "mine", limit: 20 }),
    page([r.proposal]),
  );
  await assert.rejects(
    client.listProposals({ view: "reviewable", limit: 20 }),
    {
      code: "invalid-request",
    },
  );
  assert.deepEqual(
    await client.listPublications(doc.id, { limit: 20 }),
    page([pub], "older"),
  );
});

test("a private copy proposes to its source document", async () => {
  const { proposalInput } = await load("src/managed/proposals.tsx");
  const source = uuid();
  const copy = documentBody({
    visibility: "private",
    lineage: {
      sourceDocumentId: source,
      sourcePublicationId: uuid(),
      sourceRevisionId: uuid(),
    },
  });
  const base = uuid();
  const head = revision({ reviewBasePublicationId: base });
  const input = proposalInput(copy, head, "");
  assert.equal(managedValidator("CreateProposal")(input), true);
  assert.equal(input.targetDocumentId, source);
  assert.equal(input.submittedDocumentId, copy.id);
  assert.equal(input.expectedPublicationId, base);
});

test("Publish to Public proposes into a folder; the published original then proposes to its Public document", async () => {
  const { proposalInput } = await load("src/managed/proposals.tsx");
  const doc = documentBody({ publishedAs: null });
  const head = revision({ id: doc.headRevisionId, documentId: doc.id });
  const target = uuid();
  const input = proposalInput(doc, head, "New", target);
  assert.equal(managedValidator("CreateProposal")(input), true);
  assert.deepEqual(input, {
    submittedDocumentId: doc.id,
    submittedRevisionId: head.id,
    summary: "New",
    targetFolderId: target,
    expectedPublicationId: null,
  });
  const created = proposalBody({
    targetDocumentId: null,
    targetFolderId: target,
    submittedDocumentId: doc.id,
    submittedRevisionId: head.id,
    expectedPublicationId: null,
  });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    "POST /api/v1/proposals": () => respond(201, created),
  });
  const client = createManagedClient(fetcher);
  assert.deepEqual(await client.submitProposal(input), created);
  const body = JSON.parse(calls.at(-1).body);
  assert.equal(managedValidator("CreateProposal")(body), true);
  assert.equal(body.targetFolderId, target);
  assert.equal("targetDocumentId" in body, false);

  // After approval the original carries `publishedAs`: its next proposal goes there.
  const publicDoc = uuid();
  const base = uuid();
  const next = proposalInput(
    { ...doc, publishedAs: publicDoc },
    revision({ reviewBasePublicationId: base }),
    "",
  );
  assert.equal(managedValidator("CreateProposal")(next), true);
  assert.equal(next.targetDocumentId, publicDoc);
  assert.equal(next.expectedPublicationId, base);
});

test("folder proposals: guards keep exactly one target and the created document", () => {
  const folderTarget = uuid();
  const approved = proposalBody({
    targetDocumentId: null,
    targetFolderId: folderTarget,
    status: "approved",
    createdDocumentId: uuid(),
  });
  assert.deepEqual(valid("Proposal", approved, guards.parseProposal), approved);
  const listed = reviewProposal({
    targetDocumentId: null,
    targetFolderId: folderTarget.slice(0, 36),
    targetFolderPath: ["Public", "Diagrams"],
  });
  assert.deepEqual(
    valid("ReviewProposal", listed, guards.parseReviewProposal),
    listed,
  );
  const doc = documentBody({ publishedAs: uuid() });
  assert.deepEqual(valid("Document", doc, guards.parseDocument), doc);
  // Neither or both targets: the schema leaves it to the guard, which refuses.
  for (const body of [
    proposalBody({ targetDocumentId: null }),
    proposalBody({ targetFolderId: folderTarget }),
  ])
    assert.throws(
      () => guards.parseProposal(body),
      guards.ManagedResponseError,
    );
  assert.throws(
    () =>
      guards.parseReviewProposal(reviewProposal({ targetDocumentId: null })),
    guards.ManagedResponseError,
  );
});

test("Publish to Public: offered on own Personal documents, folders of the matching kind", async () => {
  const { publishToPublicOffered, publicDestinations, PUBLIC_SLOTS } =
    await load("src/managed/publish-to-public.tsx");
  const { destinationText } = await load("src/managed/reviews-view.tsx");
  const doc = documentBody({ publishedAs: null });
  assert.equal(publishToPublicOffered(doc, true), true);
  assert.equal(publishToPublicOffered(doc, false), false);
  assert.equal(
    publishToPublicOffered({ ...doc, publishedAs: uuid() }, true),
    false,
  );
  assert.equal(
    publishToPublicOffered(
      {
        ...doc,
        lineage: {
          sourceDocumentId: uuid(),
          sourcePublicationId: uuid(),
          sourceRevisionId: uuid(),
        },
      },
      true,
    ),
    false,
  );
  // DG-129: a catalog entry is published into Public/Catalog like any other kind.
  assert.equal(
    publishToPublicOffered({ ...doc, kind: "catalog-entry" }, true),
    true,
  );
  // An older server sends no `publishedAs`: nothing was published into Public yet.
  const { publishedAs: _p, ...older } = doc;
  assert.equal(publishToPublicOffered(older, true), true);

  // DG-298: Public's sections are Products, Assets, Projects, Templates and Examples; DG-299:
  // Catalog is its own area. The former Diagrams, Documents and Components are ordinary folders
  // under Assets.
  const root = folder({ name: "Public", slot: "public-root" });
  const fixed = Object.fromEntries(
    ["products", "assets", "projects", "templates", "examples"].map((name) => [
      name,
      folder({ parentId: root.id, name, slot: `public-${name}` }),
    ]),
  );
  const former = Object.fromEntries(
    ["diagrams", "documents", "components"].map((name) => [
      name,
      folder({ parentId: fixed.assets.id, name }),
    ]),
  );
  const sub = folder({ parentId: former.diagrams.id, name: "Teams" });
  const catalogRoot = folder({ name: "Catalog", slot: "catalog-root" });
  const catalogSub = folder({ parentId: catalogRoot.id, name: "Drafts" });
  const lookalike = folder({ parentId: root.id, name: "Components" });
  const folders = [
    root,
    ...Object.values(fixed),
    ...Object.values(former),
    sub,
    catalogRoot,
    catalogSub,
    lookalike,
  ];
  const area = { status: "ready", root, folders, cursor: null };
  const ids = (kind) =>
    publicDestinations(kind, area, folders).map((o) => o.folder.id);
  // Assets, Templates and Examples take any kind: a diagram, a document, a picture and a
  // component are offered the same folders, any folder below them included.
  for (const kind of ["diagram", "doc", "image", "component"])
    assert.deepEqual(
      ids(kind),
      [
        fixed.assets.id,
        former.diagrams.id,
        sub.id,
        former.documents.id,
        former.components.id,
        fixed.templates.id,
        fixed.examples.id,
      ],
      kind,
    );
  // Kinds come from slots, never from a folder's name: a top-level "Components" lookalike is
  // never offered. A catalog entry goes into the Catalog area, its root or any folder below it
  // (DG-299), and is not offered Public; a product only into Products, a project only into
  // Projects.
  assert.equal(ids("component").includes(lookalike.id), false);
  const catalogArea = {
    status: "ready",
    root: catalogRoot,
    folders: [catalogSub],
    cursor: null,
  };
  assert.deepEqual(
    publicDestinations("catalog-entry", catalogArea, folders).map(
      (o) => o.folder.id,
    ),
    [catalogRoot.id, catalogSub.id],
  );
  assert.equal(ids("diagram").includes(catalogSub.id), false);
  assert.deepEqual(ids("product"), [fixed.products.id]);
  assert.deepEqual(ids("project"), [fixed.projects.id]);
  // DG-323: a story design goes to Design › Story designs and what is below it, found by its
  // slot though its parent is not the Public root; Public/Templates is no longer offered.
  const designRoot = folder({ name: "Design", slot: "design-root" });
  const designStories = folder({
    parentId: designRoot.id,
    name: "Story designs",
    slot: "design-stories",
  });
  const designSub = folder({ parentId: designStories.id, name: "Seasonal" });
  assert.deepEqual(
    publicDestinations("story-template", area, [
      ...folders,
      designRoot,
      designStories,
      designSub,
    ]).map((o) => o.folder.id),
    [designStories.id, designSub.id],
  );
  assert.deepEqual(ids("story-template"), []);
  assert.deepEqual(PUBLIC_SLOTS["story-template"], ["design-stories"]);
  // DG-327, DG-548: every new design has its one Design section, as the server's registry says.
  const { assetKind } = await import("../../server/managed/asset-kinds.mjs");
  for (const kind of [
    "theme",
    "story-template",
    "document-design",
    "design-package",
  ])
    assert.deepEqual(
      PUBLIC_SLOTS[kind],
      [...assetKind(kind).proposalSlots],
      kind,
    );
  assert.deepEqual(publicDestinations("diagram", null, folders), []);
  assert.deepEqual(
    publicDestinations("diagram", { status: "absent" }, folders),
    [],
  );
  assert.deepEqual(PUBLIC_SLOTS["catalog-entry"], ["catalog-root"]);
  assert.equal(
    [...PUBLIC_SLOTS.diagram, ...PUBLIC_SLOTS.component].includes(
      "catalog-root",
    ),
    false,
  );

  assert.equal(
    destinationText({ targetFolderId: null, targetFolderPath: null }),
    null,
  );
  assert.equal(
    destinationText({
      targetFolderId: sub.id,
      targetFolderPath: ["Public", "Assets", "Diagrams", "Teams"],
    }),
    "New document in Public › Assets › Diagrams › Teams",
  );
  assert.equal(
    destinationText({
      targetFolderId: sub.id,
      targetFolderPath: null,
    }),
    "New document in a Public folder that no longer exists",
  );
});

test("revision authors: the planned display name, else neutral wording", async () => {
  const { revisionAuthor } = await load("src/managed/history-panel.tsx");
  assert.equal(revisionAuthor(revision({ actorId: SUBJECT }), SUBJECT), "You");
  assert.equal(
    revisionAuthor(revision({ actorId: uuid() }), SUBJECT),
    "Another author",
  );
  assert.equal(
    revisionAuthor(
      revision({
        actorId: uuid(),
        author: { id: uuid(), displayName: "Alice Example" },
      }),
      SUBJECT,
    ),
    "Alice Example",
  );
});

test("review routes parse only in managed mode and round-trip", () => {
  const id = uuid(0xbeef);
  setManagedRoutes(false);
  assert.equal(parseRoute("#m/reviews").kind, "home");
  assert.equal(parseRoute(`#m/review/${id}`).kind, "home");
  setManagedRoutes(true);
  try {
    for (const route of [
      { kind: "managed", view: "reviews" },
      { kind: "managed", view: "review", id },
    ])
      assert.deepEqual(parseRoute(toHash(route)), route);
    assert.equal(parseRoute("#m/review/not-a-uuid").kind, "home");
    assert.equal(parseRoute(`#m/review/${id.toUpperCase()}`).kind, "home");
  } finally {
    setManagedRoutes(false);
  }
});

test("move refusals read as sentences: refused, stale, too many checks", async () => {
  const { moveErrorMessage, MOVE_LABELS } = await load(
    "src/managed/move-dialog.tsx",
  );
  const { ManagedApiError } = await load("src/managed/client.ts");
  // 409 on commit: stale preview, widening without acknowledgement, or others' drafts.
  assert.equal(
    moveErrorMessage(new ManagedApiError(409, "conflict", "x")),
    MOVE_LABELS.refused,
  );
  assert.equal(
    moveErrorMessage(new ManagedApiError(412, "precondition-failed", "x")),
    MOVE_LABELS.stale,
  );
  assert.equal(
    moveErrorMessage(new ManagedApiError(429, "capacity-exceeded", "x")),
    MOVE_LABELS.busy,
  );
  assert.equal(
    moveErrorMessage(new ManagedApiError(503, "session-read-only", "x")),
    "Editing is paused, try again later.",
  );
  // DG-325: the server's own sentence reaches the dialog and the drag-and-drop toast. This pins an
  // existing path (`src/managed/move-dialog.tsx`, the fallback to the server's message for a code
  // it does not name): DG-325 changed no client code for it, so it has no fail-without-fix proof.
  assert.equal(
    moveErrorMessage(
      new ManagedApiError(
        409,
        "design-default-in-use",
        "This design is the default. Make another design the default first, then move it.",
        "request-1",
      ),
    ),
    "This design is the default. Make another design the default first, then move it.",
  );
});

// ── Owner requirements of 2026-10-04: name search, New folder… and Delete folder… ─────────

/** A `PrincipalDisplay` for a person in the caller's tenant. */
function person(displayName, overrides = {}) {
  return {
    type: "user",
    tenantId: TENANT,
    objectId: uuid(),
    displayName,
    subjectId: null,
    ...overrides,
  };
}

test("PrincipalPage: the guard accepts exactly what the contract accepts", () => {
  const priya = person("Priya Raman", { subjectId: uuid() });
  const jonas = person("Jonas Berg");
  const body = page([priya, jonas], "next-page");
  assert.deepEqual(
    valid("PrincipalPage", body, guards.parsePrincipalPage),
    body,
  );
  assert.deepEqual(
    valid("PrincipalPage", page([]), guards.parsePrincipalPage),
    page([]),
  );
  // A group never maps to a subject; no extra member; a cursor is never empty; at most 100.
  for (const bad of [
    page([person("Team", { type: "group", subjectId: uuid() })]),
    page([{ ...priya, email: "priya@example.test" }]),
    page([{ ...priya, displayName: "" }]),
    page([{ ...priya, objectId: "not-a-uuid" }]),
    page([priya], ""),
    { items: [priya] },
    page(Array.from({ length: 101 }, (_, n) => person(`P${n}`))),
  ])
    refused("PrincipalPage", bad, guards.parsePrincipalPage);
});

test("name search: GET …/principals with the text, people only, 20 results, strict body", async () => {
  const f = folder({ ownerIds: [SUBJECT] });
  const priya = person("Priya Raman");
  const { searchColleagues, SEARCH_LIMIT } = await load(
    "src/managed/share-dialog.tsx",
  );
  assert.equal(SEARCH_LIMIT, 20);
  const path = `GET /api/v1/folders/${f.id}/principals?query=Pri+R%C3%A9&type=user&limit=20`;
  const { fetcher, calls } = scriptedFetch({
    [path]: () => respond(200, page([priya])),
  });
  const result = await searchColleagues(
    createManagedClient(fetcher),
    f.id,
    "Pri Ré",
  );
  assert.deepEqual(result, page([priya]));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, undefined, "a GET, no command headers");
  assert.equal(calls[0].headers.get("X-CSRF-Token"), null);
  // A body outside the contract is refused as a whole.
  const { fetcher: bad } = scriptedFetch({
    [path]: () => respond(200, page([{ ...priya, mail: "x" }])),
  });
  await assert.rejects(
    searchColleagues(createManagedClient(bad), f.id, "Pri Ré"),
    { code: "invalid-response" },
  );
  // Never sent for a folder ID that is not a canonical UUID.
  await assert.rejects(
    searchColleagues(createManagedClient(fetcher), "../admin", "Pri"),
    { code: "invalid-request" },
  );
});

test("name search: from 2 characters, trimmed, and what each refusal means", async () => {
  const { searchText, searchRefusal } = await load(
    "src/managed/share-dialog.tsx",
  );
  const { ManagedApiError } = await load("src/managed/client.ts");
  assert.equal(searchText(""), null);
  assert.equal(searchText(" P "), null);
  assert.equal(searchText("Pr"), "Pr");
  assert.equal(searchText("  Priya   Raman "), "Priya Raman");
  // Characters, not UTF-16 units: one emoji is one character.
  assert.equal(searchText("😀"), null);
  assert.equal(searchText("😀😀"), "😀😀");
  assert.equal(searchText("n".repeat(129)), null);
  assert.equal(searchText("a\u0000b"), null);
  // No search on this server, or no directory behind it: hide the box, keep the ID field.
  for (const [status, code] of [
    [404, "not-found"],
    [405, "method-not-allowed"],
    [503, "service-unavailable"],
  ])
    assert.equal(
      searchRefusal(new ManagedApiError(status, code, "x")),
      "unavailable",
      `${status}`,
    );
  assert.equal(
    searchRefusal(new ManagedApiError(429, "capacity-exceeded", "x")),
    "busy",
  );
  // A 401 is a session that ended (DG-278), not a server without the search: the sign-in
  // screen replaces the page, so the dialog never says "not available" for it.
  for (const [status, code] of [
    [400, "invalid-request"],
    [401, "authentication-required"],
    [403, "forbidden"],
    [0, "network"],
  ])
    assert.equal(
      searchRefusal(new ManagedApiError(status, code, "x")),
      "error",
    );
});

test("owner 2026-10-21: a lost Microsoft sign-in says so and offers Sign in again", async () => {
  const { searchRefusal, SHARE_LABELS, shareErrorMessage } = await load(
    "src/managed/share-dialog.tsx",
  );
  const { ManagedApiError, needsDirectorySignIn, MANAGED_ERROR_MESSAGES } =
    await load("src/managed/client.ts");
  const lost = new ManagedApiError(
    403,
    "directory-sign-in-required",
    "x",
    "0b9d3dc1-0000-4000-8000-000000000000",
  );
  // The search box stays (it is not "unavailable"): the sentence and the button show under it.
  assert.equal(searchRefusal(lost), "error");
  assert.equal(needsDirectorySignIn(lost), true);
  assert.equal(
    shareErrorMessage(lost),
    MANAGED_ERROR_MESSAGES["directory-sign-in-required"],
  );
  assert.match(shareErrorMessage(lost), /sign in again/);
  assert.equal(SHARE_LABELS.signInAgain, "Sign in again");
  for (const other of [
    new ManagedApiError(403, "forbidden", "x"),
    new ManagedApiError(503, "service-unavailable", "x"),
    new ManagedApiError(403, "consent-required", "x"),
    new Error("directory-sign-in-required"),
  ])
    assert.equal(needsDirectorySignIn(other), false, other.code);
});

test("New folder outside Personal: the person is the owner, read from the parent's grants", async () => {
  const { createOwnedFolder, ownerSelectionFrom, createFolderErrorMessage } =
    await load("src/managed/folder-commands.ts");
  const parent = folder({ ownerIds: [SUBJECT] });
  const me = grant(
    { role: "folder-owner" },
    { subjectId: SUBJECT, displayName: "Dana Example" },
  );
  const reader = grant({ role: "reader" }, { displayName: "Priya Raman" });
  const created = folder({ parentId: parent.id, ownerIds: [SUBJECT] });
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/folders/${parent.id}/grants`]: () =>
      respond(200, page([reader, me]), { ETag: ETAG }),
    "POST /api/v1/folders": () => respond(201, created),
  });
  const subject = { id: SUBJECT, tenantId: TENANT };
  const result = await createOwnedFolder(
    createManagedClient(fetcher),
    subject,
    parent.id,
    "Runbooks",
  );
  assert.deepEqual(result, created);
  const post = calls.at(-1);
  assert.equal(post.headers.get("X-CSRF-Token"), CSRF);
  const body = JSON.parse(post.body);
  const validate = managedValidator("CreateFolder");
  assert.equal(validate(body), true, JSON.stringify(validate.errors));
  const owner = {
    type: "user",
    tenantId: TENANT,
    objectId: me.principal.objectId,
  };
  assert.deepEqual(body, {
    parentId: parent.id,
    name: "Runbooks",
    accessMode: "inherited",
    owners: [owner],
    grants: [{ principal: owner, role: "folder-owner" }],
  });
  // Only the person's own folder-owner grant names them: not a reader grant, not a group.
  assert.equal(ownerSelectionFrom([reader], subject), null);
  assert.equal(
    ownerSelectionFrom(
      [grant({ role: "reader" }, { subjectId: SUBJECT })],
      subject,
    ),
    null,
  );
  // Without it nothing is created, and the dialog says why.
  const { fetcher: noOwner, calls: noOwnerCalls } = scriptedFetch({
    [`GET /api/v1/folders/${parent.id}/grants`]: () =>
      respond(200, page([reader]), { ETag: ETAG }),
  });
  const refused = await createOwnedFolder(
    createManagedClient(noOwner),
    subject,
    parent.id,
    "Runbooks",
  ).catch((e) => e);
  assert.match(createFolderErrorMessage(refused), /cannot make you the owner/);
  assert.equal(
    noOwnerCalls.some((c) => c.key.startsWith("POST ")),
    false,
  );
});

/** What a refused command says for a 401: the session ended (DG-278). */
const ENDED = "Your session has ended. Sign in again to continue.";

/** A scripted folder server: GET answers `etag`; DELETE answers each of `deletes` in turn. */
function deleteServer(f, deletes, gets = []) {
  let deleteCalls = 0;
  let getCalls = 0;
  const { fetcher, calls } = scriptedFetch({
    "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
    [`GET /api/v1/folders/${f.id}`]: () => {
      const answer = gets[getCalls] ?? [200, f];
      getCalls += 1;
      return answer[0] === 200
        ? respond(200, answer[1], { ETag: '"f-4"' })
        : respond(answer[0], errorBody(answer[1]));
    },
    [`DELETE /api/v1/folders/${f.id}`]: () => {
      const answer = deletes[Math.min(deleteCalls, deletes.length - 1)];
      deleteCalls += 1;
      return typeof answer === "function" ? answer() : answer;
    },
  });
  return { client: createManagedClient(fetcher), calls };
}

test("Delete folder: DELETE under the folder's current ETag; 204 is done", async () => {
  const { deleteManagedFolder } = await load("src/managed/folder-commands.ts");
  const f = folder({ ownerIds: [SUBJECT] });
  const { client, calls } = deleteServer(f, [respond(204)]);
  await deleteManagedFolder(client, f.id);
  const del = calls.find((c) => c.key === `DELETE /api/v1/folders/${f.id}`);
  assert.equal(del.headers.get("If-Match"), '"f-4"');
  assert.equal(del.headers.get("X-CSRF-Token"), CSRF);
  assert.equal(del.body, null);
});

test("Delete folder refusals: blocked inside, changed, gone, not available, ended session", async () => {
  const {
    deleteManagedFolder,
    deleteFolderErrorMessage,
    deleteFolderRefusal,
    FOLDER_COMMAND_LABELS,
  } = await load("src/managed/folder-commands.ts");
  const f = folder({ ownerIds: [SUBJECT] });
  const refusal = async (deletes, gets) => {
    const { client } = deleteServer(f, deletes, gets);
    const error = await deleteManagedFolder(client, f.id).catch((e) => e);
    assert.ok(error instanceof Error, "refused");
    return {
      kind: deleteFolderRefusal(error),
      message: deleteFolderErrorMessage(error),
    };
  };
  // GitHub #16: the server's sentence naming what blocks the move is shown as it is; an
  // answer without one gets the general sentence.
  const blocked =
    "Atlas can't move “Team” to the Trash: it holds 1 private document of someone else.";
  assert.deepEqual(
    await refusal([respond(409, errorBody("conflict", blocked))]),
    { kind: "blocked", message: blocked },
  );
  assert.deepEqual(await refusal([new Response(null, { status: 409 })]), {
    kind: "blocked",
    message: FOLDER_COMMAND_LABELS.blocked,
  });
  for (const [status, code] of [
    [412, "precondition-failed"],
    [428, "precondition-required"],
    [404, "not-found"],
  ])
    assert.deepEqual(
      await refusal([respond(status, errorBody(code))]),
      { kind: "stale", message: FOLDER_COMMAND_LABELS.stale },
      `${status}`,
    );
  // A folder that is already gone when its ETag is read.
  assert.equal(
    (await refusal([respond(204)], [[404, "not-found"]])).kind,
    "stale",
  );
  // No route: 405, or a proxy's bare 404 (no contract envelope).
  for (const answer of [
    respond(405, errorBody("method-not-allowed")),
    new Response("Not found", { status: 404 }),
  ])
    assert.deepEqual(await refusal([answer]), {
      kind: "unavailable",
      message: "Deleting folders is not available on this server yet.",
    });
  // A 401 is a session that ended (DG-278), never a missing route: it passes through as it is,
  // with no second read of the folder, even while that read would still answer.
  const signedOut = deleteServer(f, [
    respond(401, errorBody("authentication-required")),
  ]);
  const ended = await deleteManagedFolder(signedOut.client, f.id).catch(
    (e) => e,
  );
  assert.equal(deleteFolderRefusal(ended), "other");
  assert.equal(deleteFolderErrorMessage(ended), ENDED);
  assert.equal(
    signedOut.calls.filter((c) => c.key === `GET /api/v1/folders/${f.id}`)
      .length,
    1,
  );
  assert.equal(
    (await refusal([respond(403, errorBody("forbidden"))])).message,
    FOLDER_COMMAND_LABELS.forbidden,
  );
  assert.equal(
    (await refusal([respond(503, errorBody("session-read-only"))])).message,
    "Editing is paused, try again later.",
  );
});

test("Rename folder: PATCH {name} under the folder's current ETag; refusals say what to do", async () => {
  const {
    renameManagedFolder,
    renameFolderErrorMessage,
    FOLDER_COMMAND_LABELS,
  } = await load("src/managed/folder-commands.ts");
  const f = folder({ ownerIds: [SUBJECT] });
  const server = (answers, gets = []) => {
    let getCalls = 0;
    const { fetcher, calls } = scriptedFetch({
      "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
      [`GET /api/v1/folders/${f.id}`]: () => {
        const answer = gets[getCalls] ?? [200, f];
        getCalls += 1;
        return answer[0] === 200
          ? respond(200, answer[1], { ETag: '"f-4"' })
          : respond(answer[0], errorBody(answer[1]));
      },
      [`PATCH /api/v1/folders/${f.id}`]: () => answers[0],
    });
    return { client: createManagedClient(fetcher), calls };
  };
  const ok = server([
    respond(200, { ...f, name: "Renamed" }, { ETag: '"f-5"' }),
  ]);
  const renamed = await renameManagedFolder(ok.client, f.id, "Renamed");
  assert.equal(renamed.name, "Renamed");
  const patch = ok.calls.find((c) => c.key === `PATCH /api/v1/folders/${f.id}`);
  assert.equal(patch.headers.get("If-Match"), '"f-4"');
  assert.equal(patch.headers.get("X-CSRF-Token"), CSRF);
  assert.deepEqual(JSON.parse(patch.body), { name: "Renamed" });
  const message = async (answer, gets) => {
    const error = await renameManagedFolder(
      server([answer], gets).client,
      f.id,
      "X",
    ).catch((e) => e);
    assert.ok(error instanceof Error, "refused");
    return renameFolderErrorMessage(error);
  };
  assert.equal(
    await message(respond(409, errorBody("conflict"))),
    FOLDER_COMMAND_LABELS.personalRoot,
  );
  for (const [status, code] of [
    [412, "precondition-failed"],
    [428, "precondition-required"],
    [404, "not-found"],
  ])
    assert.equal(
      await message(respond(status, errorBody(code))),
      FOLDER_COMMAND_LABELS.stale,
      `${status}`,
    );
  // No route: 405, or a proxy's bare 404.
  for (const answer of [
    respond(405, errorBody("method-not-allowed")),
    new Response("Not found", { status: 404 }),
  ])
    assert.equal(
      await message(answer),
      FOLDER_COMMAND_LABELS.renameUnavailable,
    );
  // A 401 is a session that ended (DG-278): no second read, no "not available".
  const signedOut = server([
    respond(401, errorBody("authentication-required")),
  ]);
  const ended = await renameManagedFolder(signedOut.client, f.id, "X").catch(
    (e) => e,
  );
  assert.equal(renameFolderErrorMessage(ended), ENDED);
  assert.equal(
    signedOut.calls.filter((c) => c.key === `GET /api/v1/folders/${f.id}`)
      .length,
    1,
  );
  assert.equal(
    await message(respond(403, errorBody("forbidden"))),
    FOLDER_COMMAND_LABELS.renameForbidden,
  );
});

test("Rename document: PATCH {title} under the document's current ETag; refusals say what to do", async () => {
  const {
    renameManagedDocument,
    renameDocumentErrorMessage,
    DOCUMENT_RENAME_LABELS,
  } = await load("src/managed/folder-commands.ts");
  const d = documentBody();
  const server = (answers) => {
    const { fetcher, calls } = scriptedFetch({
      "GET /api/auth/csrf": () => respond(200, { token: CSRF }),
      [`GET /api/v1/documents/${d.id}`]: () =>
        respond(200, d, { ETag: '"d-4"' }),
      [`PATCH /api/v1/documents/${d.id}`]: () => answers[0],
    });
    return { client: createManagedClient(fetcher), calls };
  };
  const ok = server([
    respond(200, { ...d, title: "Renamed", version: "5" }, { ETag: '"d-5"' }),
  ]);
  const renamed = await renameManagedDocument(ok.client, d.id, "Renamed");
  assert.equal(renamed.value.title, "Renamed");
  assert.equal(renamed.etag, '"d-5"');
  const patch = ok.calls.find(
    (c) => c.key === `PATCH /api/v1/documents/${d.id}`,
  );
  assert.equal(patch.headers.get("If-Match"), '"d-4"');
  assert.equal(patch.headers.get("X-CSRF-Token"), CSRF);
  assert.deepEqual(JSON.parse(patch.body), { title: "Renamed" });
  const message = async (answer) => {
    const error = await renameManagedDocument(
      server([answer]).client,
      d.id,
      "X",
    ).catch((e) => e);
    assert.ok(error instanceof Error, "refused");
    return renameDocumentErrorMessage(error);
  };
  for (const [status, code] of [
    [412, "precondition-failed"],
    [428, "precondition-required"],
    [404, "not-found"],
  ])
    assert.equal(
      await message(respond(status, errorBody(code))),
      DOCUMENT_RENAME_LABELS.stale,
      `${status}`,
    );
  for (const answer of [
    respond(405, errorBody("method-not-allowed")),
    new Response("Not found", { status: 404 }),
  ])
    assert.equal(await message(answer), DOCUMENT_RENAME_LABELS.unavailable);
  // A 401 is a session that ended (DG-278): no second read, no "not available".
  const signedOut = server([
    respond(401, errorBody("authentication-required")),
  ]);
  const ended = await renameManagedDocument(signedOut.client, d.id, "X").catch(
    (e) => e,
  );
  assert.equal(renameDocumentErrorMessage(ended), ENDED);
  assert.equal(
    signedOut.calls.filter((c) => c.key === `GET /api/v1/documents/${d.id}`)
      .length,
    1,
  );
  assert.equal(
    await message(respond(403, errorBody("forbidden"))),
    DOCUMENT_RENAME_LABELS.forbidden,
  );
});
