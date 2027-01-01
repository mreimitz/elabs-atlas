/**
 * DG-197 milestones 5 and 6: the rules behind the Publish to Public step and the Propose
 * changes / Publish step, without React:
 *
 * - the folder picker's search keeps a matching folder with the folders above it;
 * - the Public folders offered as a tree, and the mirror of the source folder chosen first;
 * - which Public folders are offered, by the server's placement rule (slots, never names);
 * - who reviews, named from what the client already reads, and the sentence that says so;
 * - an approver's step: Publish now, said so, and the approval after the proposal, which never
 *   loses the proposal when it is refused or fails.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  OTHER,
  SUBJECT,
  folder,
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
const { filterFolderNodes, folderPaths, folderQuery } = await load(
  "src/home/folder-filter.ts",
);
const step = await load("src/managed/publish-step.ts");
const { publicDestinations } = await load("src/managed/publish-to-public.tsx");

const node = (path, name, children = []) => ({ path, name, children });
const names = (nodes) =>
  nodes.map((n) => (n.children.length ? [n.name, names(n.children)] : n.name));

test("the folder search keeps matching folders with the folders above them, any case", () => {
  const tree = [
    node("d", "Diagrams", [
      node("d/q", "Northwind", [node("d/q/s", "SaaS"), node("d/q/c", "Cloud")]),
      node("d/t", "Teams"),
    ]),
    node("e", "Examples", [node("e/s", "Sales")]),
  ];
  assert.equal(folderQuery("  SaA "), "saa");
  assert.deepEqual(filterFolderNodes(tree, ""), tree, "no search, no filter");
  assert.deepEqual(filterFolderNodes(tree, "   "), tree);
  assert.deepEqual(names(filterFolderNodes(tree, "saa")), [
    ["Diagrams", [["Northwind", ["SaaS"]]]],
  ]);
  // "s" is in SaaS and Sales, and in Teams and Examples themselves.
  assert.deepEqual(names(filterFolderNodes(tree, "S")), [
    ["Diagrams", [["Northwind", ["SaaS"]], "Teams"]],
    ["Examples", ["Sales"]],
  ]);
  assert.deepEqual(filterFolderNodes(tree, "nothing"), []);
  // A filtered tree is shown with every kept folder open.
  assert.deepEqual(folderPaths(filterFolderNodes(tree, "cloud")), [
    "d",
    "d/q",
    "d/q/c",
  ]);
  assert.deepEqual(names(tree[0].children[0].children), ["SaaS", "Cloud"]);
});

/**
 * A Public area with its fixed sections (DG-298: Products, Assets, Projects, Templates,
 * Examples, Catalog), the former Diagrams, Documents and Components as ordinary folders under
 * Assets, a team folder and a Figures folder.
 */
function publicArea() {
  const rootFolder = folder({
    name: "Public",
    slot: "public-root",
    ownerIds: [],
  });
  const fixed = Object.fromEntries(
    ["products", "assets", "projects", "templates", "examples"].map((name) => [
      name,
      folder({
        parentId: rootFolder.id,
        name: name[0].toUpperCase() + name.slice(1),
        slot: `public-${name}`,
        ownerIds: [],
      }),
    ]),
  );
  const former = Object.fromEntries(
    ["diagrams", "documents", "components"].map((name) => [
      name,
      folder({
        parentId: fixed.assets.id,
        name: name[0].toUpperCase() + name.slice(1),
        ownerIds: [],
      }),
    ]),
  );
  const northwind = folder({
    parentId: former.diagrams.id,
    name: "Northwind",
    ownerIds: [OTHER],
    owner: { id: OTHER, displayName: "Ann Lee" },
  });
  const saas = folder({ parentId: northwind.id, name: "SaaS", ownerIds: [] });
  const figures = folder({
    parentId: former.documents.id,
    name: "Figures",
    ownerIds: [],
  });
  const folders = [
    rootFolder,
    ...Object.values(fixed),
    ...Object.values(former),
    northwind,
    saas,
    figures,
  ];
  return {
    rootFolder,
    fixed,
    former,
    northwind,
    saas,
    figures,
    folders,
    area: { status: "ready", root: rootFolder, folders, cursor: null },
  };
}

/** DG-299: the Catalog area beside Public, with an ordinary Clouds folder and one below it. */
function catalogArea() {
  const rootFolder = folder({
    name: "Catalog",
    slot: "catalog-root",
    ownerIds: [],
  });
  const clouds = folder({
    parentId: rootFolder.id,
    name: "Clouds",
    ownerIds: [],
  });
  const aws = folder({ parentId: clouds.id, name: "AWS", ownerIds: [OTHER] });
  const folders = [rootFolder, clouds, aws];
  return {
    rootFolder,
    clouds,
    aws,
    folders,
    area: { status: "ready", root: rootFolder, folders, cursor: null },
  };
}

/** A Personal area with its fixed Diagrams folder and a Northwind/SaaS path below it. */
function personalArea() {
  const rootFolder = folder({ name: "Personal", ownerIds: [SUBJECT] });
  const diagrams = folder({
    parentId: rootFolder.id,
    name: "Diagrams",
    ownerIds: [SUBJECT],
  });
  const documents = folder({
    parentId: rootFolder.id,
    name: "Documents",
    ownerIds: [SUBJECT],
  });
  const northwind = folder({
    parentId: diagrams.id,
    name: "northwind",
    ownerIds: [],
  });
  const saas = folder({ parentId: northwind.id, name: "SaaS", ownerIds: [] });
  const drafts = folder({
    parentId: northwind.id,
    name: "Drafts",
    ownerIds: [],
  });
  const notes = folder({ parentId: rootFolder.id, name: "Notes" });
  return {
    rootFolder,
    diagrams,
    documents,
    northwind,
    saas,
    drafts,
    notes,
    folders: [rootFolder, diagrams, documents, northwind, saas, drafts, notes],
  };
}

test("the Public folders become the picker's tree, in the offered order, named by ID", () => {
  const pub = publicArea();
  const options = publicDestinations("diagram", pub.area, pub.folders);
  const tree = step.publicFolderTree(options);
  assert.deepEqual(
    tree.map((n) => n.path),
    [pub.fixed.assets.id, pub.fixed.templates.id, pub.fixed.examples.id],
  );
  assert.deepEqual(names(tree), [
    [
      "Assets",
      [
        ["Diagrams", [["Northwind", ["SaaS"]]]],
        ["Documents", ["Figures"]],
        "Components",
      ],
    ],
    "Templates",
    "Examples",
  ]);
});

test("the offered targets follow the server's slots: no folder is refused by its name", () => {
  const pub = publicArea();
  const cat = catalogArea();
  // Every known folder, the Catalog area's too, as the folder index holds them.
  const known = [...pub.folders, ...cat.folders];
  const offered = (kind) =>
    publicDestinations(kind, pub.area, known).map((o) => o.folder.id);
  // A Figures folder below Public/Assets/Documents is an ordinary subfolder: offered.
  assert.equal(offered("doc").includes(pub.figures.id), true);
  assert.equal(offered("diagram").includes(pub.figures.id), true);
  // DG-298: Assets, Templates and Examples take any kind, a component too, in any folder below.
  const anyKind = [
    pub.fixed.assets.id,
    pub.former.diagrams.id,
    pub.northwind.id,
    pub.saas.id,
    pub.former.documents.id,
    pub.figures.id,
    pub.former.components.id,
    pub.fixed.templates.id,
    pub.fixed.examples.id,
  ];
  for (const kind of ["diagram", "doc", "component"])
    assert.deepEqual(offered(kind), anyKind, kind);
  // DG-299: a catalog entry is offered the Catalog area (which the picker passes for that
  // kind): its root and every folder below, and no Public folder even when all are known.
  const catalogOffered = publicDestinations(
    "catalog-entry",
    cat.area,
    known,
  ).map((o) => o.folder.id);
  assert.deepEqual(catalogOffered, [
    cat.rootFolder.id,
    cat.clouds.id,
    cat.aws.id,
  ]);
  // Products go only to Public/Products and projects only to Public/Projects.
  assert.deepEqual(offered("product"), [pub.fixed.products.id]);
  assert.deepEqual(offered("project"), [pub.fixed.projects.id]);
  for (const ids of [
    offered("diagram"),
    offered("doc"),
    offered("component"),
    catalogOffered,
  ]) {
    assert.equal(ids.includes(pub.rootFolder.id), false);
    assert.equal(ids.includes(pub.fixed.products.id), false);
    assert.equal(ids.includes(pub.fixed.projects.id), false);
  }
  for (const kind of ["diagram", "doc", "component", "product", "project"])
    for (const f of cat.folders)
      assert.equal(offered(kind).includes(f.id), false, kind);
});

test("the mirror of the source folder is chosen: by slot first, then by name, as deep as it matches", () => {
  const pub = publicArea();
  const own = personalArea();
  const folders = [...own.folders, ...pub.folders];
  const options = publicDestinations("diagram", pub.area, folders);
  const mirror = (source, kind = "diagram") =>
    step.mirrorFolderId(
      source,
      folders,
      kind === "diagram"
        ? options
        : publicDestinations(kind, pub.area, folders),
      kind,
    );
  // DG-298: Personal/Diagrams/northwind/SaaS mirrors Public/Assets/Diagrams/Northwind/SaaS, the
  // former Public/Diagrams, inside the kind's own section (names in any case).
  assert.equal(mirror(own.saas.id), pub.saas.id);
  assert.equal(mirror(own.northwind.id), pub.northwind.id);
  assert.equal(mirror(own.diagrams.id), pub.former.diagrams.id);
  // Where the path stops matching, the deepest folder that matched.
  assert.equal(mirror(own.drafts.id), pub.northwind.id);
  // Personal/Documents mirrors Public/Assets/Documents, for a document as for a diagram.
  assert.equal(mirror(own.documents.id, "doc"), pub.former.documents.id);
  assert.equal(mirror(own.documents.id), pub.former.documents.id);
  // Without a kind, an ordinary folder at the top matches only by name; there is no
  // Public/Notes. With a kind, the kind's own section is proposed.
  assert.equal(step.mirrorFolderId(own.notes.id, folders, options), "");
  assert.equal(mirror(own.notes.id), pub.fixed.assets.id);
  // The Personal root itself without a kind, a folder not loaded, or no offered folder: no
  // suggestion.
  assert.equal(step.mirrorFolderId(own.rootFolder.id, folders, options), "");
  assert.equal(mirror(uuid()), "");
  assert.equal(step.mirrorFolderId(own.saas.id, folders, []), "");
  // The source's parents must be loaded up to its root.
  assert.equal(
    step.mirrorFolderId(
      own.saas.id,
      folders.filter((f) => f !== own.diagrams),
      options,
    ),
    "",
  );
  // A mirror is only ever an offered folder: a project's Personal Diagrams source finds only
  // Public/Projects, a component's the former Public/Diagrams that it is now offered.
  assert.equal(mirror(own.diagrams.id, "project"), pub.fixed.projects.id);
  assert.equal(mirror(own.diagrams.id, "component"), pub.former.diagrams.id);
  // DG-323: a story design's own section is Design › Story designs, outside the Public area.
  const designRoot = folder({
    name: "Design",
    slot: "design-root",
    ownerIds: [],
  });
  const designStories = folder({
    parentId: designRoot.id,
    name: "Story designs",
    slot: "design-stories",
    ownerIds: [],
  });
  const designNotes = folder({
    parentId: designStories.id,
    name: "Notes",
    ownerIds: [],
  });
  const withDesign = [...folders, designRoot, designStories, designNotes];
  const designOptions = publicDestinations(
    "story-template",
    pub.area,
    withDesign,
  );
  const designMirror = (source) =>
    step.mirrorFolderId(source, withDesign, designOptions, "story-template");
  // A folder no subfolder of the section is named after: the fixed section is proposed.
  assert.equal(designMirror(own.diagrams.id), designStories.id);
  // A subfolder of the section mirrors a Personal folder of the same name.
  assert.equal(designMirror(own.notes.id), designNotes.id);
  // Public › Templates is not offered, so it is never the mirror.
  assert.equal(
    designOptions.some((o) => o.folder.id === pub.fixed.templates.id),
    false,
  );
});

test("reviewers are named from the server's rule: owners up to a restricted folder, Public's ordinary folders and administrators", () => {
  const pub = publicArea();
  // In Public: administrators and the co-owners of ordinary folders, never a fixed folder's.
  const inNorthwind = step.folderReviewers(SUBJECT, pub.folders, pub.saas.id);
  assert.deepEqual(inNorthwind, {
    you: false,
    administrators: true,
    names: ["Ann Lee"],
    others: 0,
  });
  assert.equal(
    step.reviewerText(inNorthwind),
    "Reviewed by Ann Lee or an administrator.",
  );
  assert.equal(
    step.reviewerText(
      step.folderReviewers(SUBJECT, pub.folders, pub.fixed.assets.id),
    ),
    "Reviewed by an administrator.",
  );
  // The signed-in co-owner is "you".
  assert.equal(
    step.reviewerText(step.folderReviewers(OTHER, pub.folders, pub.saas.id)),
    "Reviewed by you or an administrator.",
  );

  // Outside Public: the document's owner and its folders' owners, up to a restricted folder.
  const third = uuid(9105);
  const fourth = uuid(9106);
  const team = folder({
    name: "Team",
    ownerIds: [fourth],
    owner: { id: fourth, displayName: "Dee Roe" },
  });
  const locked = folder({
    parentId: team.id,
    name: "Locked",
    accessMode: "restricted",
    ownerIds: [OTHER, third],
    owner: { id: OTHER, displayName: "Ann Lee" },
  });
  const inner = folder({ parentId: locked.id, name: "Inner", ownerIds: [] });
  const folders = [team, locked, inner];
  const doc = { id: SUBJECT, display: { id: SUBJECT, displayName: "Bea" } };
  const reviewers = step.folderReviewers(SUBJECT, folders, inner.id, doc);
  assert.deepEqual(reviewers, {
    you: true,
    administrators: false,
    names: ["Ann Lee"],
    others: 1,
  });
  assert.equal(
    step.reviewerText(reviewers),
    "Reviewed by you, Ann Lee or 1 other owner.",
  );
  // Without the restriction, Team's owner reviews too.
  const open = [team, { ...locked, accessMode: "inherited" }, inner];
  assert.equal(
    step.reviewerText(
      step.folderReviewers(OTHER, open, inner.id, {
        id: SUBJECT,
        display: { id: SUBJECT, displayName: "Bea" },
      }),
    ),
    "Reviewed by you, Bea, Dee Roe or 1 other owner.",
  );
  assert.equal(
    step.reviewerText({
      you: false,
      administrators: false,
      names: [],
      others: 2,
    }),
    "Reviewed by 2 other owners.",
  );
  // A walk that does not reach the area's root names no one; nobody known says nothing.
  assert.equal(step.folderReviewers(SUBJECT, [inner], inner.id), null);
  assert.equal(step.reviewerText(null), null);
  assert.equal(
    step.reviewerText(
      step.folderReviewers(SUBJECT, [folder({ ownerIds: [] })], uuid()),
    ),
    null,
  );
});

test("an approver's step says so and its button reads Publish now; everyone else's says Submit", () => {
  const approver = step.proposeStep(true);
  assert.equal(approver.primary, "Publish now");
  assert.equal(approver.primary, step.PUBLISH_STEP_LABELS.publishNow);
  assert.equal(approver.busy, "Publishing…");
  assert.match(approver.selfApproval, /You may approve your own change/);
  assert.match(approver.selfApproval, /Publish now publishes this draft/);
  assert.deepEqual(step.proposeStep(false), {
    primary: "Submit",
    busy: "Submitting…",
    selfApproval: null,
  });
  assert.equal(
    step.PUBLISH_STEP_LABELS.revision("today at 10:00", "Bea"),
    "Draft saved today at 10:00 by Bea",
  );
  assert.equal(
    step.PUBLISH_STEP_LABELS.revision("today at 10:00", null),
    "Draft saved today at 10:00",
  );
});

/** A client that answers the review and each approval as scripted, recording the calls. */
function fakeClient({ allowed = true, approvals = [] } = {}) {
  const calls = [];
  return {
    calls,
    async getReview(id) {
      calls.push(["getReview", id]);
      return {
        etag: '"r-1"',
        value: {
          access: {
            capabilities: { "publication.approve": { allowed } },
          },
        },
      };
    },
    async approveProposal(id, input, etag, key) {
      calls.push(["approveProposal", id, input, etag, key]);
      const next = approvals.shift() ?? { value: { number: 1 } };
      if (next instanceof Error) throw next;
      return next;
    },
  };
}
const proposal = {
  id: "p-1",
  expectedPublicationId: "pub-1",
  submittedRevisionId: "rev-2",
};
const networkError = () =>
  Object.assign(new Error("offline"), { code: "network" });

test("Publish now approves the proposal it made, once, with one key", async () => {
  const client = fakeClient({ approvals: [{ value: { number: 4 } }] });
  const result = await step.approveOwnChange(client, proposal, () => "k-1");
  assert.deepEqual(result, { kind: "published", number: 4 });
  assert.deepEqual(client.calls, [
    ["getReview", "p-1"],
    [
      "approveProposal",
      "p-1",
      {
        expectedPublicationId: "pub-1",
        submittedRevisionId: "rev-2",
        comment: "",
      },
      '"r-1"',
      "k-1",
    ],
  ]);
});

test("DG-593: Publish now passes on that names became text", async () => {
  const client = fakeClient({
    approvals: [{ value: { number: 4, namesWritten: true } }],
  });
  assert.deepEqual(await step.approveOwnChange(client, proposal, () => "k-1"), {
    kind: "published",
    number: 4,
    namesWritten: true,
  });
});

test("a dropped connection retries the approval once with the same key", async () => {
  const client = fakeClient({
    approvals: [networkError(), { value: { number: 5 } }],
  });
  let keys = 0;
  const result = await step.approveOwnChange(client, proposal, () => {
    keys += 1;
    return `k-${keys}`;
  });
  assert.deepEqual(result, { kind: "published", number: 5 });
  const approvals = client.calls.filter(([name]) => name === "approveProposal");
  assert.equal(approvals.length, 2);
  assert.deepEqual(
    approvals.map((call) => call[4]),
    ["k-1", "k-1"],
  );
});

test("a refused or failed approval leaves the proposal submitted, never lost", async () => {
  const refused = fakeClient({ allowed: false });
  assert.deepEqual(await step.approveOwnChange(refused, proposal), {
    kind: "submitted",
    error: null,
  });
  assert.equal(
    refused.calls.some(([name]) => name === "approveProposal"),
    false,
    "no approval the review does not allow",
  );
  const conflict = Object.assign(new Error("stale"), { code: "conflict" });
  const failing = fakeClient({ approvals: [conflict] });
  assert.deepEqual(await step.approveOwnChange(failing, proposal), {
    kind: "submitted",
    error: conflict,
  });
  assert.equal(
    failing.calls.filter(([name]) => name === "approveProposal").length,
    1,
    "only a dropped connection is retried",
  );
  const offline = fakeClient({ approvals: [networkError(), networkError()] });
  const result = await step.approveOwnChange(offline, proposal);
  assert.equal(result.kind, "submitted");
  assert.equal(
    offline.calls.filter(([name]) => name === "approveProposal").length,
    2,
  );
  const unreadable = {
    async getReview() {
      throw new Error("down");
    },
    async approveProposal() {
      assert.fail("not approved without a review");
    },
  };
  assert.equal(
    (await step.approveOwnChange(unreadable, proposal)).kind,
    "submitted",
  );
});
