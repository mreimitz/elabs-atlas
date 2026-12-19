/**
 * DG-547: the browser side of theme packages, without a browser: how the Themes page groups a
 * package's designs, what a package draft's page shows and writes, where a packaged design's draft
 * goes for review, and how a package proposal reads in Reviews. The screens themselves: the walk's
 * `designAreaWalk`, `designReviewWalk` and `designPackageWalk`.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { revision } from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const server = await ssrTestServer(root);
after(() => server.close());
const load = (path) => server.ssrLoadModule(`/src/${path}`);
const model = await load("design/design-model.ts");
const dialog = await load("design/new-draft-dialog.tsx");
const page = await load("managed/profile/package-draft-model.ts");
const editing = await load("managed/editing/managed-editing.ts");
const chrome = await load("managed/document-chrome.tsx");
const draftPackage = await load("managed/design-draft-package.ts");
const proposals = await load("managed/proposals.tsx");
const { approvesOwnProposal } = await load("managed/self-approval.ts");
const { barControls } = await load("shell/bar-controls.ts");
const entry = await load("reviews/proposal-entry.tsx");
const impact = await load("reviews/design-impact-model.ts");
const decision = await load("reviews/decision-block.tsx");
const { REVIEW_LABELS } = await load("managed/reviews-view.tsx");
const { ManagedApiError } = await load("managed/client.ts");

const uuid = (n) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const member = (n, kind, name, version = "1.0.0") => ({
  documentId: uuid(n),
  kind,
  name,
  version,
  publicationId: uuid(n + 100),
});
const PACK = {
  documentId: uuid(1),
  name: "north-star",
  label: null,
  version: "1.0.0",
  publicationId: uuid(101),
  members: [
    member(2, "document-design", "report"),
    member(3, "story-template", "deck", "1.2.0"),
    member(4, "theme", "north"),
  ],
};
const TEXT = `# The owner's note
package: north-star
version: 1.0.0 # raise me
theme: north
theme-version: 1.0.0
story-designs:
  deck: 1.2.0
document-designs:
  report: 1.0.0
`;

test("a package is named by its label, else by its name as words", () => {
  assert.equal(model.packageLabel(PACK), "North star");
  assert.equal(model.packageLabel({ ...PACK, label: "  " }), "North star");
  assert.equal(model.packageLabel({ ...PACK, label: "Polaris" }), "Polaris");
});

test("a design's versions read as a step only when they differ", () => {
  assert.equal(model.memberVersions("1.0.0", "1.1.0"), "1.0 to 1.1");
  assert.equal(model.memberVersions("1.0.0", "1.0.0"), "1.0");
  assert.equal(model.memberVersions(null, "1.0.0"), "1.0");
  assert.equal(model.memberVersions("1.0.0", null), "1.0");
  assert.equal(model.memberVersions(null, null), null);
});

test("the Themes page groups a package's designs, its theme first, and keeps the other themes", () => {
  const shown = {
    theme: ["base", "north"],
    "story-template": ["deck", "loose-deck"],
    "document-design": ["report"],
  };
  const { groups, loose } = model.packageGroups([PACK], shown);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].members, [
    { kind: "theme", name: "north" },
    { kind: "story-template", name: "deck" },
    { kind: "document-design", name: "report" },
  ]);
  assert.deepEqual(loose, ["base"]);
  // The same name in another section is another design.
  assert.equal(
    model.packageHolding([PACK], "document-design", "deck"),
    undefined,
  );
  assert.equal(model.packageHolding([PACK], "story-template", "deck"), PACK);
  // No packages, or none of a package's designs readable: the plain list of before.
  assert.deepEqual(model.packageGroups(undefined, shown), {
    groups: [],
    loose: ["base", "north"],
  });
  assert.deepEqual(
    model.packageGroups([PACK], {
      theme: ["base"],
      "story-template": [],
      "document-design": [],
    }),
    { groups: [], loose: ["base"] },
  );
});

test("New draft tells a packaged design's person nothing about a version they do not set", () => {
  const chosen = { version: "1.1.0" };
  const draft = (extra) => ({
    packageDraftId: uuid(9),
    sourceVersion: "1.1.0",
    currentVersion: "1.1.0",
    ...extra,
  });
  assert.match(
    dialog.draftNotice(draft({ packageDraftId: null }), chosen),
    /Raise its version above 1\.1/,
  );
  assert.equal(dialog.draftNotice(draft(), chosen), "Draft started.");
  // The package draft already held this design: the person's own work opens, and they are told.
  assert.match(
    dialog.draftNotice(draft({ sourceVersion: "1.0.0" }), chosen),
    /already have a draft of this design, started from 1\.0\./,
  );
});

test("a package draft's page lists its designs and marks what the server says changed", () => {
  const draft = page.readPackageDraft(TEXT);
  assert.equal(draft.name, "north-star");
  assert.equal(draft.version, "1.0.0");
  const bump = {
    members: [
      {
        documentId: uuid(4),
        draftId: uuid(40),
        kind: "theme",
        name: "north",
        change: "changed",
        currentVersion: "1.0.0",
        proposedVersion: "1.1.0",
        reasons: ["A value changed."],
      },
    ],
  };
  const rows = page.packageDraftRows(draft, PACK, bump);
  assert.deepEqual(
    rows.map((row) => [row.name, row.change, row.currentVersion, row.edit]),
    [
      ["north", "changed", "1.0.0", { draftId: uuid(40) }],
      ["deck", null, "1.2.0", { publicationId: uuid(103) }],
      ["report", null, "1.0.0", { publicationId: uuid(102) }],
    ],
  );
  assert.equal(rows[0].nextVersion, "1.1.0");
  assert.deepEqual(rows[0].reasons, ["A value changed."]);
});

test("a design the text adds or leaves out is marked, and has no Edit there", () => {
  const draft = page.readPackageDraft(
    TEXT.replace("deck: 1.2.0", "pitch: 2.0.0"),
  );
  const rows = page.packageDraftRows(draft, PACK, { members: [] });
  const row = (name) => rows.find((candidate) => candidate.name === name);
  assert.equal(row("pitch").change, "added");
  assert.equal(row("pitch").nextVersion, "2.0.0");
  assert.equal(row("pitch").edit, null);
  assert.equal(row("deck").change, "removed");
  assert.equal(row("deck").nextVersion, null);
  assert.equal(row("deck").edit, null);
});

test("DG-548: a new package marks no row and opens each design's own draft", () => {
  const member = (kind, name, n) => ({
    kind,
    name,
    draftId: uuid(n),
    change: "added",
    currentVersion: null,
    proposedVersion: "1.0.0",
    reasons: [],
  });
  const bump = {
    members: [
      member("theme", "north", 41),
      member("story-template", "deck", 42),
      member("document-design", "report", 43),
    ],
  };
  const draft = page.readPackageDraft(TEXT.replace("1.2.0", "1.0.0"));
  assert.deepEqual(
    page
      .packageDraftRows(draft, undefined, bump)
      .map((row) => [row.name, row.change, row.nextVersion, row.edit]),
    [
      ["north", null, "1.0.0", { draftId: uuid(41) }],
      ["deck", null, "1.0.0", { draftId: uuid(42) }],
      ["report", null, "1.0.0", { draftId: uuid(43) }],
    ],
  );
  // A new design in a draft of a published package is marked, and opens its draft too.
  const added = page
    .packageDraftRows(
      page.readPackageDraft(TEXT.replace("deck: 1.2.0", "pitch: 1.0.0")),
      PACK,
      { members: [member("story-template", "pitch", 44)] },
    )
    .find((row) => row.name === "pitch");
  assert.equal(added.change, "added");
  assert.deepEqual(added.edit, { draftId: uuid(44) });
});

test("a text that is no package shows the published designs instead of failing", () => {
  for (const text of ["package: [", "just words", "- a\n- b\n", ""])
    assert.equal(page.readPackageDraft(text), null, JSON.stringify(text));
  assert.equal(page.packageDraftRows(null, PACK, null).length, 3);
  assert.deepEqual(page.packageDraftRows(null, undefined, null), []);
});

test("the version field writes one value and keeps the rest of the file", () => {
  assert.equal(
    page.withPackageVersion(TEXT, " 1.1.0 "),
    TEXT.replace("version: 1.0.0 # raise me", "version: 1.1.0 # raise me"),
  );
  for (const version of ["1.1.0", "2.0.0", " 1.0.1 "])
    assert.equal(page.isPackageVersion(version), true, version);
  for (const version of ["", "1.1", "v1.1.0", "1.1.0-rc.1", "one"])
    assert.equal(page.isPackageVersion(version), false, version);
});

test("a package draft is saved as written, never with a diagram's ids", () => {
  const codec = editing.saveCodec("design-package");
  assert.equal(codec.prepare(TEXT, TEXT), TEXT);
  assert.equal(codec, editing.saveCodec("theme"));
  assert.match(
    editing.editingLabels("design-package").tooLarge,
    /theme package file/,
  );
});

test("a theme package has no diagram control, and nobody approves their own by sending it", () => {
  assert.equal(barControls("design-package").diagram, false);
  assert.equal(barControls("design-package").history, false);
  assert.equal(
    proposals.proposalLabels("design-package"),
    proposals.PACKAGE_PROPOSAL_LABELS,
  );
  const me = uuid(7);
  const own = (kind) =>
    approvesOwnProposal(
      { subject: { id: me } },
      {
        kind,
        ownerId: me,
        folderId: uuid(8),
        lineage: null,
        publishedAs: null,
      },
      [],
    );
  assert.equal(own("diagram"), true);
  assert.equal(own("design-package"), false);
});

test("a design's copy or a new design can be a packaged design's draft, a published one cannot", () => {
  const maybe = (kind, lineage, publicationId = null) =>
    draftPackage.maybePackagedDraft({ kind, lineage, publicationId });
  const lineage = { sourceDocumentId: uuid(4) };
  for (const kind of ["theme", "story-template", "document-design"]) {
    assert.equal(maybe(kind, lineage), true);
    assert.equal(maybe(kind, null), true);
    assert.equal(maybe(kind, null, uuid(5)), false);
  }
  for (const kind of ["design-package", "doc", "story"]) {
    assert.equal(maybe(kind, lineage), false);
    assert.equal(maybe(kind, null), false);
  }
});

test("a packaged design's File menu opens the package draft; a package's has no submit", () => {
  const PERMISSIONS = {
    read: true,
    edit: true,
    rename: true,
    submit: true,
    publish: true,
    readOnlyReason: null,
  };
  const entries = (kind, { packaged = null, suggest = false, yaml } = {}) =>
    chrome.managedFileMenuEntries(
      {
        document: { publicationId: null, kind, lineage: null },
        head: yaml ? { ...revision(), yaml } : revision(),
        permissions: { ...PERMISSIONS, submit: !suggest },
        settled: true,
      },
      true,
      false,
      null,
      { inPersonal: true, suggest },
      null,
      packaged,
    );
  const submit = (kind, packaged = null, suggest = false) =>
    entries(kind, { packaged, suggest }).find(({ id }) => id === "submit");
  const packaged = { packageId: uuid(1), packageDraftId: uuid(9) };
  for (const kind of ["theme", "story-template", "document-design"]) {
    assert.equal(submit(kind, packaged).label, "Open package draft", kind);
    assert.equal(submit(kind).label, "Suggest changes…", kind);
    // DG-548: a new package has no published one yet; its designs open its draft all the same.
    assert.equal(
      submit(kind, { packageId: null, packageDraftId: uuid(9) }).label,
      "Open package draft",
      kind,
    );
  }
  assert.equal(submit("design-package"), undefined);
  assert.equal(submit("design-package", null, true), undefined);
  // Its text has no fields to fill in, whatever its description says.
  assert.ok(
    !entries("design-package", { yaml: "description: '{{name}}'\n" }).some(
      ({ id }) => id === "properties",
    ),
  );
});

test("a package proposal lists each design with its change and its versions", () => {
  const row = (n, kind, name, change, currentVersion, proposedVersion) => ({
    documentId: uuid(n),
    kind,
    name,
    title: null,
    change,
    currentVersion,
    proposedVersion,
    submittedRevisionId: uuid(20 + n),
    expectedPublicationId: uuid(40 + n),
  });
  const members = [
    // DG-326: a design is named by its document's title, as the Design area names it.
    {
      ...row(4, "theme", "north", "changed", "1.0.0", "1.1.0"),
      title: "House look",
    },
    row(5, "story-template", "pitch", "added", null, "2.0.0"),
    row(3, "story-template", "deck", "removed", "1.2.0", null),
    {
      ...row(6, "document-design", "memo", "added", null, "1.0.0"),
      expectedPublicationId: null,
    },
  ];
  const viewFor = (isAuthor) =>
    new JSDOM(
      renderToStaticMarkup(
        createElement(entry.PackageMembers, { members, isAuthor }),
      ),
    ).window.document;
  const rows = (view) =>
    [...view.querySelectorAll("[data-package-member]")].map((item) => [
      item.dataset.packageMember,
      item.dataset.packageChange,
      item.querySelector("a")?.getAttribute("aria-label") ?? null,
      item.querySelector('[data-slot="badge"]')?.textContent ?? null,
    ]);
  const view = viewFor(true);
  // DG-326: a changed design's versions say it changed; only an added or removed one has a badge.
  const published = [
    ["theme:north", "changed", "Open House look", null],
    ["story-template:pitch", "added", "Open Pitch", "Added"],
    ["story-template:deck", "removed", "Open Deck", "Removed"],
  ];
  assert.deepEqual(rows(view), [
    ...published,
    ["document-design:memo", "added", "Open Memo", "Added"],
  ]);
  // DG-548: a design that was never published is its author's private draft: no one else opens it.
  assert.deepEqual(rows(viewFor(false)), [
    ...published,
    ["document-design:memo", "added", null, "Added"],
  ]);
  assert.match(view.body.textContent, /House look/);
  assert.doesNotMatch(view.body.textContent, /North/);
  assert.match(view.body.textContent, /Designs in this proposal · 4/);
  assert.match(view.body.textContent, /Theme · 1\.0 to 1\.1/);
  assert.equal(
    renderToStaticMarkup(
      createElement(entry.PackageMembers, { members: [], isAuthor: true }),
    ),
    "",
  );
});

test("a package proposal is a design proposal: it waits for its impact report and opens in Themes", () => {
  assert.ok(impact.DESIGN_PROPOSAL_KINDS.includes("design-package"));
  assert.deepEqual(
    impact.followerRoute("design-package", uuid(1)),
    impact.followerRoute("theme", uuid(1)),
  );
});

test("a design proposed before its package existed says where the change goes, not reload", () => {
  const PLAIN_CONFLICT = "Request conflicts with current state.";
  const refused = (rule) =>
    Object.assign(new ManagedApiError(409, "conflict", PLAIN_CONFLICT), {
      rule,
    });
  const told = (caught, options = {}) =>
    decision.proposalRefusal(caught, {
      deciding: "approve",
      gated: true,
      isPackage: false,
      ...options,
    });
  const member = told(refused("design-package-member"));
  assert.equal(member.message, REVIEW_LABELS.packageMemberApproval);
  assert.match(member.message, /approved together with its theme package/);
  assert.match(member.message, /make the change in the theme package/);
  assert.equal(member.stale, false, "no Reload: reading again changes nothing");
  // A conflict without the rule stays what it was.
  assert.deepEqual(
    [
      told(refused(undefined)),
      told(refused(undefined), { isPackage: true }),
    ].map(({ stale, message }) => [stale, message]),
    [
      [true, REVIEW_LABELS.staleApproval],
      [true, REVIEW_LABELS.packageStaleBody],
    ],
  );
});
