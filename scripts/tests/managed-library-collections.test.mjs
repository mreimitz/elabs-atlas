import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const {
  catalogMenuOffered,
  coOwnsPublicFolder,
  collectionFolderIds,
  hostedCollectionKind,
  hostedCreateFolder,
  hostedCreateInitial,
  inPublicTree,
  libraryFolderKind,
  libraryRoleOf,
  searchManaged,
  sharingOffered,
  sidebarDocuments,
  slotFolderId,
} = (
  await runnerImport(`${root}src/managed/library-collections.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const folder = (id, name, parentId = null, slot) => ({
  id,
  name,
  parentId,
  ...(slot ? { slot } : {}),
});
const doc = (id, title, folderId, kind = "diagram") => ({
  id,
  title,
  folderId,
  kind,
});

// DG-298's layout: Public with its sections (Assets and Products appended at the end, so the
// indices below stay), the former Public Diagrams and Components as ordinary folders under
// Assets, Personal with ordinary folders named like the old fixed ones, and top-level folders
// merely named like fixed ones (DG-127: no name matching).
const areas = [
  folder("pub", "Public", null, "public-root"),
  folder("pd", "Diagrams", "pa"),
  folder("pc", "Components", "pa"),
  folder("pt", "Templates", "pub", "public-templates"),
  folder("pe", "Examples", "pub", "public-examples"),
  folder("pk", "Catalog", null, "catalog-root"),
  folder("me", "Personal"),
  folder("md", "Diagrams", "me"),
  folder("mc", "Components", "me"),
  folder("decoy", "Components"),
  folder("ex", "Examples"),
  folder("pt1", "Starters", "pt"),
  folder("mc1", "UI", "mc"),
  folder("pa", "Assets", "pub", "public-assets"),
  folder("pp", "Products", "pub", "public-products"),
];

test("library kinds come from the slot, never from a folder name", () => {
  // DG-298: the former Public Components is an ordinary folder under Assets; only Templates
  // is a library folder.
  assert.equal(libraryFolderKind(areas[2]), null);
  assert.equal(libraryFolderKind(areas[13]), null);
  assert.equal(libraryFolderKind(areas[3]), "templates");
  // DG-297: a Personal folder named Components is ordinary.
  assert.equal(libraryFolderKind(areas[8]), null);
  assert.equal(libraryFolderKind(folder("decoy", "Components")), null);
  assert.equal(libraryFolderKind(folder("t", " templates ")), null);
  assert.equal(libraryFolderKind(areas[4]), null);
  assert.equal(slotFolderId(areas, "public-templates"), "pt");
  assert.equal(slotFolderId(areas, "personal-components"), null);
  assert.equal(slotFolderId(areas.slice(6), "public-examples"), null);
});

test("search matches every word across documents, folders and catalog names", () => {
  const input = {
    folders: [folder("f", "Data Platform")],
    documents: [doc("1", "Lakehouse overview", "f"), doc("2", "Other", "f")],
    catalog: [
      { name: "aws/lambda", slug: "lambda", label: "Lambda", vendor: "aws" },
    ],
  };
  assert.deepEqual(
    searchManaged("lake over", input).map((h) => [h.kind, h.label, h.detail]),
    [["document", "Lakehouse overview", "Data Platform"]],
  );
  assert.deepEqual(
    searchManaged("data", input).map((h) => h.kind),
    ["folder"],
  );
  assert.deepEqual(
    searchManaged("AWS", input).map((h) => h.kind),
    ["catalog"],
  );
  assert.deepEqual(searchManaged("   ", input), []);
  assert.deepEqual(searchManaged("zzz", input), []);
});

test("DG-259: a product folder and its product file hit with the product's icon facts", () => {
  const PRODUCT = "prod-doc";
  const automate = {
    ...folder("pa", "Qbit Automate", "pp", "public-products"),
    product: {
      documentId: PRODUCT,
      name: "Qbit Automate",
      slug: "automate",
      iconDocumentId: null,
      // DG-311: the icon names another catalog entry than the one the product binds.
      iconCatalog: "catalog/aws/simple-storage-service",
      summary: null,
      catalog: "catalog/qbit/automate",
    },
  };
  const product = {
    iconDocumentId: null,
    iconCatalog: "catalog/aws/simple-storage-service",
    catalog: "catalog/qbit/automate",
  };
  const input = {
    folders: [automate, folder("pl", "Automate notes")],
    documents: [
      doc(PRODUCT, "Qbit Automate", "pa", "product"),
      // Another file in the product folder is no product hit.
      doc("other", "Automate flow", "pa"),
      doc("note", "Automate note", "pl", "product"),
    ],
    catalog: [],
  };
  const hits = (serverHits) =>
    searchManaged("automate", { ...input, serverHits }).map((h) => [
      h.kind,
      h.id,
      h.product ?? null,
    ]);
  assert.deepEqual(hits(undefined), [
    ["document", "other", null],
    ["document", "note", null],
    ["document", PRODUCT, product],
    ["folder", "pl", null],
    ["folder", "pa", product],
  ]);
  const serverHit = (id, folderId, kind) => ({
    id,
    title: id,
    kind,
    folderId,
    source: "head",
    titleMatch: true,
    titleRanges: [],
    matches: [],
  });
  assert.deepEqual(
    hits([
      serverHit(PRODUCT, "pa", "product"),
      serverHit("other", "pa", "diagram"),
      serverHit("hidden", null, "product"),
    ]),
    [
      ["document", PRODUCT, product],
      ["document", "other", null],
      ["document", "hidden", null],
      ["folder", "pl", null],
      ["folder", "pa", product],
    ],
  );
});

test("a new document's role comes from its nearest fixed ancestor", () => {
  // DG-298: no folder makes a component, the former Public Components included.
  assert.equal(libraryRoleOf("pc", areas), "diagram");
  assert.equal(libraryRoleOf("pa", areas), "diagram");
  assert.equal(libraryRoleOf("mc1", areas), "diagram");
  assert.equal(libraryRoleOf("pt", areas), "template");
  assert.equal(libraryRoleOf("pt1", areas), "template");
  assert.equal(libraryRoleOf("md", areas), "diagram");
  assert.equal(libraryRoleOf("pe", areas), "diagram");
  assert.equal(libraryRoleOf("decoy", areas), "diagram");
  assert.equal(libraryRoleOf("unknown", areas), "diagram");
});

test("documents file into collections by kind and fixed folder", () => {
  assert.equal(hostedCollectionKind(doc("1", "A", "pt1"), areas), "template");
  assert.equal(hostedCollectionKind(doc("2", "B", "mc1"), areas), "diagram");
  assert.equal(
    hostedCollectionKind(doc("3", "C", "md", "component"), areas),
    "component",
  );
  assert.equal(hostedCollectionKind(doc("4", "D", "decoy"), areas), "diagram");
  assert.equal(
    hostedCollectionKind(doc("5", "E", "pk", "catalog-entry"), areas),
    null,
  );
});

test("a component is found by its kind anywhere in Public, Templates and Assets included", () => {
  // DG-298 criterion 2: a component approved into Public › Templates and into a nested Assets
  // folder lists in the components Library.
  assert.equal(
    hostedCollectionKind(doc("1", "A", "pt", "component"), areas),
    "component",
  );
  assert.equal(
    hostedCollectionKind(doc("2", "B", "pt1", "component"), areas),
    "component",
  );
  assert.equal(
    hostedCollectionKind(doc("3", "C", "pc", "component"), areas),
    "component",
  );
  assert.equal(
    hostedCollectionKind(doc("4", "D", "pa", "component"), areas),
    "component",
  );
  // A diagram in the former Public Components is a diagram: the folder no longer says otherwise.
  assert.equal(hostedCollectionKind(doc("5", "E", "pc"), areas), "diagram");
  assert.equal(
    hostedCollectionKind(doc("6", "F", "pc", "doc"), areas),
    "diagram",
  );
  // Templates still holds the other templates.
  assert.equal(
    hostedCollectionKind(doc("7", "G", "pt", "doc"), areas),
    "template",
  );
});

test("Catalog lists no catalog files in the sidebar", () => {
  const listing = [
    doc("1", "Folder tree", "pk", "catalog-entry"),
    doc("2", "Icons: aws", "pk", "catalog-entry"),
    doc("3", "Notes", "pk"),
  ];
  assert.deepEqual(
    sidebarDocuments({ slot: "catalog-root" }, listing).map((d) => d.title),
    ["Notes"],
  );
  // A person's own catalog files stay listed in Personal/Catalog, as does any other folder.
  assert.equal(sidebarDocuments({}, listing).length, 3);
  assert.equal(sidebarDocuments({}, listing).length, 3);
});

test("the Public tree is found by its root slot", () => {
  assert.equal(inPublicTree("pub", areas), true);
  assert.equal(inPublicTree("pt1", areas), true);
  assert.equal(inPublicTree("ex", areas), false);
  assert.equal(inPublicTree("md", areas), false);
  assert.equal(inPublicTree("unknown", areas), false);
});

test("sharing is offered on every ordinary folder and never on a fixed one", () => {
  assert.equal(sharingOffered(areas[10]), true);
  assert.equal(sharingOffered(areas[12]), true);
  assert.equal(sharingOffered(areas[11]), true);
  assert.equal(sharingOffered(areas[7]), true); // DG-297: ordinary Personal folder
  assert.equal(sharingOffered(areas[0]), false);
  assert.equal(sharingOffered(areas[3]), false);
});

test("a person co-owns a Public folder through an ordinary folder at or above it", () => {
  const owned = (id, ownerIds) => (f) => (f.id === id ? { ...f, ownerIds } : f);
  const known = [
    ...areas.map((f) => ({ ...f, ownerIds: [] })),
    { ...folder("pd1", "Team", "pd"), ownerIds: ["carol"] },
    { ...folder("pd2", "Deeper", "pd1"), ownerIds: [] },
    { ...folder("pd3", "Sibling", "pd"), ownerIds: [] },
  ];
  assert.equal(coOwnsPublicFolder("carol", "pd1", known), true);
  assert.equal(coOwnsPublicFolder("carol", "pd2", known), true);
  assert.equal(coOwnsPublicFolder("carol", "pd3", known), false);
  assert.equal(coOwnsPublicFolder("carol", "pd", known), false);
  assert.equal(coOwnsPublicFolder(null, "pd1", known), false);
  assert.equal(coOwnsPublicFolder("carol", "unknown", known), false);
  // The administrator recorded as owner of a fixed folder or the root gains nothing below it.
  assert.equal(
    coOwnsPublicFolder("erin", "pd2", known.map(owned("pa", ["erin"]))),
    false,
  );
  // DG-298: the former Public Diagrams is an ordinary folder, so its owner co-owns below it.
  assert.equal(
    coOwnsPublicFolder("erin", "pd2", known.map(owned("pd", ["erin"]))),
    true,
  );
  assert.equal(
    coOwnsPublicFolder("erin", "pd2", known.map(owned("pub", ["erin"]))),
    false,
  );
  // An owner outside Public is not a Public co-owner.
  assert.equal(
    coOwnsPublicFolder("carol", "ex", known.map(owned("ex", ["carol"]))),
    false,
  );
  // A walk that breaks before the Public root proves nothing.
  const orphan = known.filter((f) => f.id !== "pd");
  assert.equal(coOwnsPublicFolder("carol", "pd2", orphan), false);
});

test("collection pages load the fixed folders first, then the rest of Public", () => {
  const ids = collectionFolderIds([folder("a", "A"), ...areas]);
  assert.deepEqual(ids.slice(0, 6), ["pub", "pt", "pe", "pk", "pa", "pp"]);
  // DG-298: Public's ordinary folders (the former sections under Assets) come next.
  assert.deepEqual(ids.slice(6, 9), ["pd", "pc", "pt1"]);
  assert.equal(ids.length, new Set(ids).size);
  assert.ok(ids.includes("a"));
  // DG-297: Personal folders are ordinary, they follow the Public ones.
  assert.ok(ids.includes("md") && ids.includes("mc"));
});

test("a nested Assets folder stays within the bound however many other folders there are", () => {
  const many = Array.from({ length: 150 }, (_, i) =>
    folder(`own${i}`, `Own ${i}`, "me"),
  );
  const ids = collectionFolderIds([...many, ...areas]);
  assert.equal(ids.length, 100);
  assert.ok(ids.includes("pc"), "the former Public Components loads");
  assert.ok(ids.includes("pd"));
  assert.ok(ids.includes("pt1"));
});

test("new documents start at the Personal top, whatever the collection", () => {
  assert.equal(hostedCreateFolder("diagram", "diagrams", areas, "me"), "me");
  assert.equal(hostedCreateFolder("component", "diagrams", areas, "me"), "me");
  assert.equal(hostedCreateFolder("diagram", "components", areas, "me"), "me");
  assert.equal(hostedCreateFolder("diagram", "templates", areas, "me"), "me");
  assert.equal(
    hostedCreateFolder("diagram", "templates", areas, "me", true),
    "pt",
  );
  assert.equal(hostedCreateFolder("component", "diagrams", [], null), null);
  // A Personal folder that still carries a leftover slot is ignored: the root wins.
  const leftover = [
    ...areas,
    folder("old-d", "Documents", "me", "personal-documents"),
    folder("old-c", "Components", "me", "personal-components"),
  ];
  assert.equal(hostedCreateFolder("diagram", "diagrams", leftover, "me"), "me");
  assert.equal(
    hostedCreateFolder("component", "components", leftover, "me"),
    "me",
  );
});

test("catalog menus are for administrators only", () => {
  assert.equal(catalogMenuOffered(true), true);
  assert.equal(catalogMenuOffered(false), false);
});

test("hosted New component and the Components page ask for the component role", () => {
  assert.deepEqual(hostedCreateInitial("component", "diagrams", areas, "me"), {
    folder: "me",
    role: "component",
  });
  assert.deepEqual(hostedCreateInitial("diagram", "components", areas, "me"), {
    folder: "me",
    role: "component",
  });
  assert.deepEqual(hostedCreateInitial("diagram", "diagrams", areas, "me"), {
    folder: "me",
    role: "diagram",
  });
  assert.equal(
    hostedCreateInitial("component", "diagrams", [], null),
    undefined,
  );
});
