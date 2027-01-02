// DG-299: who may change the Public-scope catalog. An administrator changes
// any catalog file; the owner or co-owner of a Catalog subfolder (a curator)
// changes only the files whose holding document lies in that folder or below
// it; a reader changes none; the standalone image upload is administrators
// only (lead decision 2026-11-01). The services run against a fake
// transaction and an injected facts loader; every decision comes from the
// real policy evaluator over the shared fixture. The PostgreSQL side of
// `ownsInCatalog` is covered in
// scripts/integration/managed-catalog-area-migration.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createHostedCatalogServices } from "../../server/managed/catalog-services.mjs";
import { StoreError } from "../../server/managed/store-errors.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { releaseDesignText } from "./helpers/release-design.mjs";

const DESIGN_CATALOG_TEXT = releaseDesignText();

const TENANT = randomUUID();
const PEOPLE = ["alice", "bob", "carol", "dana", "erin"];
const ADMINISTRATOR = "erin";

/** The fixture's tenant, subject and directory ids as the UUIDs the services require. */
const ids = new Map([["T", TENANT]]);
for (const who of PEOPLE) {
  ids.set(who, randomUUID());
  ids.set(`entra-${who}`, randomUUID());
}
const remap = (value) => {
  if (typeof value === "string") return ids.get(value) ?? value;
  if (Array.isArray(value)) return value.map(remap);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [ids.get(k) ?? k, remap(v)]),
    );
  return value;
};

const EVERYONE = {
  principal: { tenantId: "T", type: "everyone-signed-in", objectId: "T" },
  role: "reader",
};
/**
 * The Catalog area of managed-catalog-area.test.mjs: the root (dana), Vendors
 * below it co-owned by carol, Cloud below Vendors with no grant of carol's
 * own, and Other below the root owned by bob. One catalog document per file:
 * acme's in Vendors and Cloud, beta's in Other, gamma's and the folder tree
 * in the root.
 */
function catalogFacts() {
  const f = fixture();
  const base = f.facts.folders["public-team"];
  const add = (id, parentId, ownerIds, extra = {}) => {
    f.facts.folders[id] = { ...base, id, parentId, ownerIds, ...extra };
    f.facts.grants[id] = ownerIds.map((who) => f.grant(who, "folder-owner"));
    f.facts.personalAreas[id] = null;
  };
  add("catalog", null, ["dana"], {
    accessMode: "restricted",
    slot: "catalog-root",
  });
  f.facts.grants.catalog.push(EVERYONE);
  add("catalog-vendors", "catalog", ["dana", "carol"]);
  add("catalog-cloud", "catalog-vendors", ["dana"]);
  add("catalog-other", "catalog", ["bob"]);
  const holder = (id, folderId, role, vendor) => {
    f.facts.documents[id] = {
      ...f.facts.documents.catalog,
      id,
      folderId,
      ownerId: "dana",
      authorId: "dana",
      catalogSource: { format: "atlas-catalog-v1", role, vendor },
    };
  };
  holder("acme-vendor", "catalog-vendors", "vendor", "acme");
  holder("acme-parts", "catalog-cloud", "parts", "acme");
  holder("beta-vendor", "catalog-other", "vendor", "beta");
  holder("beta-parts", "catalog-other", "parts", "beta");
  holder("gamma-parts", "catalog", "parts", "gamma");
  holder("tree", "catalog", "hierarchy", null);
  return remap(f);
}

/** Holder document of each (role, vendor) file; `orphan` has none. */
const HOLDERS = new Map([
  ["vendor:acme", "acme-vendor"],
  ["parts:acme", "acme-parts"],
  ["vendor:beta", "beta-vendor"],
  ["parts:beta", "beta-parts"],
  ["parts:gamma", "gamma-parts"],
  ["hierarchy:null", "tree"],
]);
const part = (slug) =>
  `${slug}:\n  name: ${slug}\n  kind: service\n  description: A part.\n`;
const SOURCES = [
  ...["acme", "beta", "gamma", "orphan"].flatMap((vendor) => [
    { role: "vendor", vendor, text: "{}\n" },
    { role: "parts", vendor, text: part("box") },
  ]),
  {
    role: "hierarchy",
    vendor: null,
    text: "version: 1\nroots:\n  - id: vendors\n    label: Vendors\n    group: true\nfolders:\n  acme/sub: Sub\nentries: {}\n",
  },
];
const PNG = `data:image/png;base64,${Buffer.from("89504e470d0a1a0a0000", "hex").toString("base64")}`;

/** Owners of an ordinary Catalog folder (the `ownsInCatalog` read). */
const CURATORS = new Set(["bob", "carol", "dana"]);

function world() {
  const facts = catalogFacts();
  const people = Object.fromEntries(
    PEOPLE.map((who) => [
      who,
      { ...facts.actors[ids.get(who)], sessionId: randomUUID() },
    ]),
  );
  const bySession = new Map(Object.values(people).map((a) => [a.sessionId, a]));
  const subject = (id) => {
    const actor = Object.values(people).find((a) => a.id === id);
    return {
      id,
      tenantId: TENANT,
      objectId: actor.objectId,
      atlasAdministrator: actor === people[ADMINISTRATOR],
    };
  };
  const curators = new Set([...CURATORS].map((who) => people[who].objectId));
  const images = [],
    published = [],
    holderReads = [],
    catalogReads = [],
    designReads = [];
  const catalog = { version: "1" };
  const design = { folded: false };
  const tx = (writable) => ({
    policyEpoch: 1,
    canWrite() {
      return Boolean(writable);
    },
    write() {
      if (!writable) throw new StoreError("read-only-transaction");
    },
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: bySession.get(id).id }),
    },
    subjects: { get: async (id) => subject(id) },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: { get: async ({ id }) => subject(id) },
        folders: {
          ownsInCatalog: async ({ objectId }) => curators.has(objectId),
        },
      }),
    },
    // The Design family is not under test: no pieces, nothing seeded, and (DG-323) a tenant
    // whose frozen changes are not folded yet, so the pieces come from the (empty) frozen rows.
    designChanges: {
      fold: async () => {
        designReads.push("fold");
        return design.folded ? { themeDocumentId: TENANT } : null;
      },
      seed: async () => {},
      seeds: async () => [],
      pieceRows: async () => [],
      artRows: async () => [],
      layoutRows: async () => [],
    },
    // A folded tenant with no design publication: its default theme's artwork is empty.
    designRecords: {
      designPublications: async () => [],
      defaults: async () => ({}),
    },
    // No Public product binds an entry.
    products: { publicProfiles: async () => [] },
    hostedCatalog: {
      version: async () => {
        catalogReads.push("version");
        return catalog.version;
      },
      read: async () => {
        catalogReads.push("read");
        return { version: catalog.version, sources: SOURCES, images: [] };
      },
      addImage: async (image) => {
        images.push(image);
      },
    },
    catalogs: {
      holder: async ({ role, vendor }) => {
        holderReads.push(`${role}:${vendor}`);
        return HOLDERS.get(`${role}:${vendor}`) ?? null;
      },
      publishedFiles: async () =>
        [...HOLDERS].map(([slot, documentId]) => {
          const [role, vendor] = slot.split(":");
          return {
            role,
            vendor: vendor === "null" ? null : vendor,
            documentId,
            publicationId: `${documentId}-p`,
            displayMetadata: { status: "recorded", title: documentId },
          };
        }),
    },
  });
  const services = createHostedCatalogServices({
    store: {
      read: (fn) => fn(tx(false)),
      transaction: (fn) => fn(tx(true)),
    },
    tenantId: TENANT,
    clock: () => NOW,
    administratorEvidence: { configured: false },
    factsLoader: {
      load: async () => ({
        ...structuredClone(facts.facts),
        readRemaining: {},
      }),
    },
    loadEngine: () => ({
      ICON_INDEX: {},
      ICON_NAMES: [],
      RELEASE_CATALOG: {},
      DESIGN_CATALOG_TEXT,
    }),
    publisher: () => ({
      publish: async (change) => {
        published.push(`${change.role}:${change.vendor}`);
        return true;
      },
    }),
  });
  return {
    services,
    people,
    images,
    published,
    holderReads,
    catalogReads,
    catalog,
    designReads,
    design,
  };
}

const edit = (vendor) => ({
  vendor,
  slug: "box",
  part: true,
  fields: { description: "Edited." },
});
const remove = (vendor) => ({ vendor, slug: "box", part: true });
const forbidden = { name: "StoreError", code: "forbidden" };

test("a Catalog subfolder owner edits and deletes a file held in their folder or below", async () => {
  const w = world();
  const carol = w.people.carol;
  // acme's parts are held in Cloud, below Vendors (carol co-owns Vendors).
  assert.deepEqual(
    await w.services.editEntry({ actor: carol, input: edit("acme") }),
    { vendor: "acme", slug: "box", file: "catalog/parts/acme.yaml" },
  );
  await w.services.removeEntry({ actor: carol, input: remove("acme") });
  assert.deepEqual(w.published, ["parts:acme", "parts:acme"]);
  // bob owns Other, which holds beta's parts.
  await w.services.editEntry({ actor: w.people.bob, input: edit("beta") });
  assert.deepEqual(w.published.at(-1), "parts:beta");
});

test("the same owner is refused a file held in another Catalog folder or in the root", async () => {
  const w = world();
  const carol = w.people.carol;
  for (const vendor of ["beta", "gamma"]) {
    await assert.rejects(
      w.services.editEntry({ actor: carol, input: edit(vendor) }),
      forbidden,
    );
    await assert.rejects(
      w.services.removeEntry({ actor: carol, input: remove(vendor) }),
      forbidden,
    );
  }
  // bob's Other is a sibling of Vendors: acme is not his.
  await assert.rejects(
    w.services.editEntry({ actor: w.people.bob, input: edit("acme") }),
    forbidden,
  );
  assert.deepEqual(w.published, []);
});

test("a reader of the Catalog changes nothing, even before any file is planned", async () => {
  const w = world();
  const alice = w.people.alice;
  await assert.rejects(
    w.services.editEntry({ actor: alice, input: edit("acme") }),
    forbidden,
  );
  await assert.rejects(
    w.services.removeEntry({ actor: alice, input: remove("acme") }),
    forbidden,
  );
  await assert.rejects(w.services.gate({ actor: alice }), forbidden);
  assert.deepEqual(w.holderReads, []);
  assert.deepEqual(w.published, []);
});

test("a file with no holding document is refused to a curator, not to an administrator", async () => {
  const w = world();
  await assert.rejects(
    w.services.editEntry({ actor: w.people.carol, input: edit("orphan") }),
    forbidden,
  );
  assert.deepEqual(w.holderReads, ["parts:orphan"]);
  assert.deepEqual(w.published, []);
  await w.services.editEntry({
    actor: w.people[ADMINISTRATOR],
    input: edit("orphan"),
  });
  assert.deepEqual(w.published, ["parts:orphan"]);
});

test("a new item from a picture checks every file it writes before storing the picture", async () => {
  const w = world();
  const carol = w.people.carol;
  const item = (vendor, folder = vendor) => ({
    vendor,
    folder,
    name: "Widget",
    data: PNG,
  });
  // beta's icons file lies in Other.
  await assert.rejects(
    w.services.createEntry({ actor: carol, input: item("beta") }),
    forbidden,
  );
  // acme's icons file is hers, the folder tree (written for a subfolder) is the root's.
  await assert.rejects(
    w.services.createEntry({ actor: carol, input: item("acme", "acme/sub") }),
    forbidden,
  );
  assert.deepEqual(w.holderReads, [
    "vendor:beta",
    "vendor:acme",
    "hierarchy:null",
  ]);
  assert.deepEqual(w.images, []);
  assert.deepEqual(w.published, []);
  // Filed at the vendor's top level, the item writes only her icons file.
  const added = await w.services.createEntry({
    actor: carol,
    input: item("acme"),
  });
  assert.equal(added.name, "acme/widget");
  assert.equal(w.images.length, 1);
  assert.deepEqual(w.published, ["vendor:acme"]);
});

test("the standalone image upload is administrators only", async () => {
  const w = world();
  const upload = { name: "logo-x", data: PNG };
  for (const who of ["carol", "bob", "alice"])
    await assert.rejects(
      w.services.addImage({ actor: w.people[who], input: upload }),
      forbidden,
    );
  assert.deepEqual(w.images, []);
  const added = await w.services.addImage({
    actor: w.people[ADMINISTRATOR],
    input: upload,
  });
  assert.equal(added.name, "custom/logo-x");
  assert.equal(w.images.length, 1);
});

test("the catalog read says per file whether this person may change it", async () => {
  const w = world();
  const editable = async (who, scope) =>
    Object.fromEntries(
      (await w.services.readAll({ actor: w.people[who], scope })).files.map(
        (file) => [`${file.role}:${file.vendor}`, file.editable],
      ),
    );
  const none = Object.fromEntries([...HOLDERS.keys()].map((k) => [k, false]));
  const all = Object.fromEntries([...HOLDERS.keys()].map((k) => [k, true]));
  assert.deepEqual(await editable(ADMINISTRATOR), all);
  assert.deepEqual(await editable("alice"), none);
  assert.deepEqual(await editable("carol"), {
    ...none,
    "vendor:acme": true,
    "parts:acme": true,
  });
  assert.deepEqual(await editable("bob"), {
    ...none,
    "vendor:beta": true,
    "parts:beta": true,
  });
});

test("a fresh process reads the stored catalog with its version once, then checks only the version", async () => {
  // DG-337: the first read of a services instance cannot hit the cache, so it
  // reads the catalog with its version in one statement, never the version
  // row first; later reads check the version and reuse the cached base, and a
  // newer version reads the texts again.
  const w = world();
  const files = async () =>
    (await w.services.readAll({ actor: w.people[ADMINISTRATOR] })).files.map(
      (file) => `${file.role}:${file.vendor}`,
    );
  const first = await files();
  assert.deepEqual(w.catalogReads, ["read"]);
  assert.deepEqual(await files(), first);
  assert.deepEqual(w.catalogReads, ["read", "version"]);
  w.catalog.version = "2";
  assert.deepEqual(await files(), first);
  assert.deepEqual(w.catalogReads, ["read", "version", "version", "read"]);
  assert.deepEqual(await files(), first);
  assert.deepEqual(w.catalogReads, [
    "read",
    "version",
    "version",
    "read",
    "version",
  ]);
});

test("a tenant seen folded is remembered by its services; one not folded yet is read again", async () => {
  // DG-337: the fold row is permanent, so once a read sees it the services
  // stop reading it; "not folded" is never remembered (the starter run folds
  // at any time). The design entries are the same either way here: the frozen
  // rows and the default theme's artwork are both empty.
  const w = world();
  const design = async () =>
    (await w.services.readAll({ actor: w.people.bob })).design.entries.map(
      (entry) => entry.name,
    );
  const release = await design();
  assert.ok(release.length > 0);
  assert.deepEqual(await design(), release);
  assert.deepEqual(w.designReads, ["fold", "fold"]);
  w.design.folded = true;
  assert.deepEqual(await design(), release);
  assert.deepEqual(await design(), release);
  assert.deepEqual(w.designReads, ["fold", "fold", "fold"]);
});
