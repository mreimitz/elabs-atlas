/**
 * DG-260: the project page's data (`src/managed/project/project-view.ts`) and how a profile
 * page fills the content area (`src/managed/profile/profile-area.ts`): the edited text's order
 * named by the server's answer, the tab counts, and the grant set Make co-owner saves. Pure
 * modules only: no browser, no request.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const view = await load("src/managed/project/project-view.ts");
const area = await load("src/managed/profile/profile-area.ts");
const descriptor = await load("src/managed/project/project-descriptor.ts");

const A = "0b8e2c1a-4f5d-4b6e-8a7c-1d2e3f4a5b6c";
const B = "1c9f3d2b-5a6e-4c7f-9b8d-2e3f4a5b6c7d";
const C = "2d0a4e3c-6b7f-4d8a-8c9e-3f4a5b6c7d8e";
const OWNER = "3e1b5f4d-7c8a-4e9b-9d0f-4a5b6c7d8e9f";
const JANA = "4f2c6a5e-8d9b-4fa0-8e1a-5b6c7d8e9fa0";

const TEXT = `name: Atlas
slug: atlas
type: software
stage: building
image: ws/${A}
gallery: [ws/${B}, ws/${C}]
related: [ws/${C}]
products: [ws/${A}]
owner: {subject: ${OWNER}}
contributors:
  - {subject: ${JANA}, since: 2026-09-12}
attributes: {team: Presales, regions: [emea, apac]}
`;

function resolvedProject() {
  return {
    name: "Atlas (saved)",
    slug: "atlas",
    type: "software",
    stage: "building",
    summary: null,
    archivedReason: null,
    image: {
      documentId: A,
      kind: "image",
      title: "Logo",
      status: "published",
      publicationId: null,
      caption: null,
      alt: "Atlas logo",
    },
    about: null,
    releases: null,
    gallery: [
      {
        documentId: C,
        kind: "image",
        title: "Editor",
        status: "draft",
        publicationId: null,
        headRevisionId: "00000000-0000-4000-8000-0000000000c1",
        caption: "The editor",
        alt: null,
      },
    ],
    owner: { id: OWNER, displayName: "Manuel" },
    contributors: [{ id: JANA, displayName: "Jana", since: "2026-09-12" }],
    products: [
      {
        documentId: A,
        name: "Acme Cloud",
        iconDocumentId: null,
        catalog: "catalog/acme/acme-cloud",
      },
    ],
    related: [],
    links: [],
    tags: [],
    attributes: [],
  };
}

test("the page follows the text's order and names what the server resolved", () => {
  const draft = descriptor.readProjectDraft(TEXT);
  const model = view.projectPageModel(draft, resolvedProject());
  // The text's name wins over the saved one: an edit shows at once.
  assert.equal(model.name, "Atlas");
  assert.deepEqual(
    model.gallery.map((p) => [p.documentId, p.title, p.caption]),
    [
      [B, null, null],
      [C, "Editor", "The editor"],
    ],
  );
  assert.equal(model.gallery[0].kind, "image");
  assert.equal(model.image.alt, "Atlas logo");
  assert.deepEqual(model.related, [
    {
      documentId: C,
      kind: null,
      title: null,
      status: null,
      publicationId: null,
      headRevisionId: null,
    },
  ]);
  // DG-338: a draft names the head revision the server resolved, so its section reads it at once.
  assert.equal(
    model.gallery[1].headRevisionId,
    "00000000-0000-4000-8000-0000000000c1",
  );
  // A server before contract 1.6.0 names no icon: none is passed on.
  assert.deepEqual(model.products, [
    {
      documentId: A,
      name: "Acme Cloud",
      iconDocumentId: null,
      catalog: "catalog/acme/acme-cloud",
      icon: null,
    },
  ]);
  // DG-338: the icon document's version the server resolved reaches the chip, which reads it
  // in one request.
  const named = resolvedProject();
  const icon = {
    documentId: C,
    kind: "image",
    title: "Mark",
    status: "draft",
    publicationId: null,
    headRevisionId: "00000000-0000-4000-8000-0000000000c2",
  };
  named.products[0] = {
    ...named.products[0],
    iconDocumentId: C,
    icon,
  };
  assert.deepEqual(view.projectPageModel(draft, named).products[0].icon, icon);
  assert.deepEqual(model.owner, { id: OWNER, displayName: "Manuel" });
  assert.deepEqual(model.contributors, [
    { id: JANA, displayName: "Jana", since: "2026-09-12" },
  ]);
});

test("without the server's answer the page lists ids and keeps the text's values", () => {
  const model = view.projectPageModel(descriptor.readProjectDraft(TEXT), null);
  assert.equal(model.type, "software");
  assert.equal(model.image.title, null);
  assert.equal(model.contributors[0].displayName, null);
  assert.equal(model.owner.displayName, null);
  // An empty text falls back to the saved values for the header.
  const empty = view.projectPageModel(
    descriptor.readProjectDraft("{}"),
    resolvedProject(),
  );
  assert.equal(empty.name, "Atlas (saved)");
  assert.equal(empty.stage, "building");
  assert.deepEqual(empty.owner, { id: OWNER, displayName: "Manuel" });
});

test("an attribute's value reads as one line of text", () => {
  assert.equal(view.attributeText(["emea", "apac"]), "emea, apac");
  assert.equal(view.attributeText(3), "3");
});

function grant(subjectId, role, type = "user") {
  return {
    id: `g-${subjectId ?? type}`,
    principal: {
      type,
      tenantId: "t",
      objectId: `o-${subjectId ?? type}`,
      displayName: "x",
      subjectId,
    },
    role,
  };
}

test("Make co-owner raises the person's grant and keeps the rest", () => {
  const grants = [
    grant(OWNER, "folder-owner"),
    grant(JANA, "contributor"),
    grant(null, "reader", "group"),
  ];
  assert.deepEqual([...view.coOwnerSubjects(grants)], [OWNER]);
  const rows = view.coOwnerRows(grants, JANA, false);
  assert.deepEqual(
    rows.map((r) => [r.principal.subjectId, r.principal.type, r.role]),
    [
      [OWNER, "user", "folder-owner"],
      [JANA, "user", "folder-owner"],
      [null, "group", "reader"],
    ],
  );
  // Inside Public only a person's Co-owner grant counts; the rest is not sent.
  assert.deepEqual(
    view.coOwnerRows(grants, JANA, true).map((r) => r.principal.subjectId),
    [OWNER, JANA],
  );
  // No grant for the person: nothing to raise.
  assert.equal(view.coOwnerRows(grants, A, false), null);
});

test("a profile page reads, becomes its Form, or shows its file", () => {
  const at = (editing, editor, phone) =>
    area.profileArea({ editing, editor, phone });
  assert.equal(at(false, "visual", false), "read");
  assert.equal(at(false, "source", true), "read");
  assert.equal(at(true, "visual", false), "form");
  assert.equal(at(true, "visual", true), "form");
  assert.equal(at(true, "source", false), "source-beside");
  assert.equal(at(true, "source", true), "source");
  assert.equal(area.profileSourceReadOnly("source-beside", true), false);
  assert.equal(area.profileSourceReadOnly("source", true), true);
  assert.equal(area.profileSourceReadOnly("source-beside", false), true);
});
