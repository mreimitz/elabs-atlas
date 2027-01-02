// DG-593: the "Mine" catalog view names a shared file a person reads only through its
// publication by the title recorded with that publication, never by the draft's newer one.
// The real services and `personalCatalog` run against a fake transaction and an injected facts
// loader; every decision comes from the real policy evaluator over the shared fixture.
// The list of Public files runs the real repository function over a fake `tx.query`: its rows
// carry the document's title and the recorded one, so reading the wrong one fails here. The SQL
// join itself is only proven on a database (hosted-catalog-routes.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createHostedCatalogServices } from "../../server/managed/catalog-services.mjs";
import { catalogRepositories } from "../../server/managed/repositories/catalog.mjs";
import { fixture, NOW } from "./managed-policy-fixtures.mjs";
import { releaseDesignText } from "./helpers/release-design.mjs";

const DESIGN_CATALOG_TEXT = releaseDesignText();

const TENANT = randomUUID();
const PEOPLE = ["alice", "bob", "carol", "dana", "restricted-owner"];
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

const DESCRIPTOR = {
  format: "atlas-catalog-v1",
  role: "vendor",
  vendor: "aws",
};
const entry = (slug) =>
  `${slug}:\n  name: ${slug}\n  kind: service\n  description: A part.\n`;
const PUBLISHED = "Published name";
const DRAFT = "Draft name nobody published";

/**
 * One catalog file in the team folder: published at `k1`, with a newer title on the document and
 * a newer draft `k2` (`head` "k1": only renamed, so its head is still the published revision).
 * Alice reads the team folder (publications only), Bob contributes to it.
 */
function world(
  displayMetadata = { status: "recorded", title: PUBLISHED },
  publicRows = [],
  head = "k2",
) {
  const f = fixture();
  const { documents, revisions, publications } = f.facts;
  Object.assign(documents.catalog, {
    headRevisionId: head,
    title: DRAFT,
    catalogSource: DESCRIPTOR,
  });
  revisions.k1.yaml = entry("published-part");
  revisions.k2 = {
    ...revisions.k1,
    id: "k2",
    yaml: entry("draft-part"),
    reviewBasePublicationId: "kp",
  };
  publications.kp.displayMetadata = displayMetadata;
  const { facts, actors } = remap(f);
  const people = Object.fromEntries(
    PEOPLE.map((who) => [
      who,
      { ...actors[ids.get(who)], sessionId: randomUUID() },
    ]),
  );
  const bySession = new Map(Object.values(people).map((a) => [a.sessionId, a]));
  const subject = (id) => ({
    id,
    tenantId: TENANT,
    objectId: Object.values(people).find((a) => a.id === id).objectId,
    atlasAdministrator: false,
  });
  const tx = () => ({
    policyEpoch: 1,
    canWrite: () => false,
    sessions: {
      getValid: async ({ id }) => ({ id, subjectId: bySession.get(id).id }),
    },
    subjects: { get: async (id) => subject(id) },
    readModels: {
      withMetadataBudget: () => ({
        metadataConsumption: () => ({ total: 0 }),
        subjects: { get: async ({ id }) => subject(id) },
        folders: { ownsInCatalog: async () => false },
        catalogs: {
          readOwnCatalogDocuments: async () => ({
            documents: [],
            complete: true,
          }),
          readSharedCatalogCandidates: async () => ({
            documents: [
              {
                documentId: "catalog",
                headRevisionId: head,
                publicationId: "kp",
                descriptor: { ...DESCRIPTOR },
              },
            ],
            complete: true,
          }),
        },
      }),
    },
    designChanges: {
      fold: async () => null,
      seed: async () => {},
      seeds: async () => [],
      pieceRows: async () => [],
      artRows: async () => [],
      layoutRows: async () => [],
    },
    designRecords: {
      designPublications: async () => [],
      defaults: async () => ({}),
    },
    products: { publicProfiles: async () => [] },
    hostedCatalog: {
      version: async () => "1",
      read: async () => ({ version: "1", sources: [], images: [] }),
    },
    catalogs: catalogRepositories({ query: async () => ({ rows: publicRows }) })
      .catalogs,
  });
  const services = createHostedCatalogServices({
    store: { read: (fn) => fn(tx()), transaction: (fn) => fn(tx()) },
    tenantId: TENANT,
    clock: () => NOW,
    administratorEvidence: { configured: false },
    factsLoader: {
      load: async () => ({ ...structuredClone(facts), readRemaining: {} }),
    },
    loadEngine: () => ({
      ICON_INDEX: {},
      ICON_NAMES: [],
      RELEASE_CATALOG: {},
      DESIGN_CATALOG_TEXT,
    }),
  });
  return {
    async publicFiles(who) {
      return (await services.readAll({ actor: people[who] })).files;
    },
    async mine(who) {
      const answer = await services.readAll({
        actor: people[who],
        scope: "mine",
      });
      return {
        files: answer.files,
        slugs: answer.entries.map((e) => e.slug),
      };
    },
  };
}

const shared = (title) => ({
  role: "vendor",
  vendor: "aws",
  documentId: "catalog",
  publicationId: "kp",
  title,
  origin: "shared",
  editable: false,
});

test("a person who reads only the publication gets the title recorded with it, and one who reads neither gets nothing", async () => {
  const w = world();
  assert.deepEqual(await w.mine("restricted-owner"), { files: [], slugs: [] });
  const answer = await w.mine("alice");
  // The publication's text, so the read really went through the publication.
  assert.deepEqual(answer.slugs, ["published-part"]);
  assert.deepEqual(answer.files, [shared(PUBLISHED)]);
});

test("a publication without a recorded title gives the neutral one", async () => {
  const answer = await world({ status: "unavailable", title: null }).mine(
    "alice",
  );
  assert.deepEqual(answer.files, [shared("Published document")]);
});

test("one services instance gives a draft reader the current title and text and the other reader the published ones, in either order", async () => {
  const w = world();
  for (const [who, title, slug] of [
    ["bob", DRAFT, "draft-part"],
    ["alice", PUBLISHED, "published-part"],
    ["bob", DRAFT, "draft-part"],
    ["alice", PUBLISHED, "published-part"],
  ])
    assert.deepEqual(
      await w.mine(who),
      { files: [shared(title)], slugs: [slug] },
      who,
    );
});

test("a file that was only renamed keeps its published title for a person who reads only the publication", async () => {
  const w = world(undefined, [], "k1");
  for (const [who, title] of [
    ["alice", PUBLISHED],
    ["bob", DRAFT],
  ])
    assert.deepEqual(
      await w.mine(who),
      { files: [shared(title)], slugs: ["published-part"] },
      who,
    );
});

/** A registered Public file as the query answers it, for a slot nothing else fills. */
const publicRow = (recorded) => ({
  role: "parts",
  vendor: "gcp",
  document_id: "public-doc",
  publication_id: "public-publication",
  title: DRAFT,
  display_status: recorded?.status ?? null,
  recorded_title: recorded?.title ?? null,
});
const publicFile = (title) => ({
  role: "parts",
  vendor: "gcp",
  documentId: "public-doc",
  publicationId: "public-publication",
  title,
  origin: "public",
  editable: false,
});

/** The Public file as both views give it to Alice and to Bob, who reads drafts. */
async function assertPublicTitle(recorded, title) {
  const w = world(undefined, [publicRow(recorded)]);
  for (const who of ["alice", "bob"]) {
    // deepEqual also holds the answer to these keys: no `displayMetadata`.
    assert.deepEqual(await w.publicFiles(who), [publicFile(title)], who);
    const inMine = (await w.mine(who)).files.find((f) => f.vendor === "gcp");
    assert.deepEqual(inMine, publicFile(title), who);
  }
}

test("a Public file is named by the title recorded with its publication, in both views and for a draft reader too", () =>
  assertPublicTitle({ status: "recorded", title: PUBLISHED }, PUBLISHED));

test("a Public file whose publication recorded no title has the neutral one", () =>
  assertPublicTitle(
    { status: "unavailable", title: null },
    "Published document",
  ));

test("a Public file whose publication has no display record has the neutral title", () =>
  assertPublicTitle(null, "Published document"));
