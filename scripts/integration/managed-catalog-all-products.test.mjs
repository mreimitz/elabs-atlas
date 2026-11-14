// DG-337 deliverable M: GET /api/catalog/all (`catalog.readAll`) with many Public products.
// Each entry a Public product binds names that product (`entryProducts`, RS-22 §9). The suite
// seeds Public products bound to catalog entries and
//  - measures the read's statements and wall time at 1, 10 and 40 products (logged as
//    `CATALOG-ALL`), so growth in the number of products is visible;
//  - proves the answer is the per-product answer: a frozen copy of the per-product binding
//    (`referenceEntryProducts`, the code before DG-337 M) decides every product again in a
//    read transaction of its own that never enters the folder tree (so a wrong tree entry
//    cannot answer both sides), and a newly composed (cold) services instance answers byte for byte
//    what the warm one answers, before and after a product is updated, republished, deleted,
//    restricted, drafted, moved below a restricted folder and trashed with its folder, for an
//    administrator and for an employee.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { stringify } from "yaml";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { createHostedCatalogServices } from "../../server/managed/catalog-services.mjs";
import { createFolderServices } from "../../server/managed/folder-services.mjs";
import { createGroupAdministratorEvidence } from "../../server/managed/facts.mjs";
import { createServiceContext } from "../../server/managed/service-context.mjs";
import { seedCatalogIfEmpty } from "../../server/managed/hosted-catalog-seed.mjs";
import { indexPublication } from "../../server/managed/search-text.mjs";
import {
  catalogReference,
  entryProducts,
  readable,
} from "../../server/managed/product-catalog.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";
import { parseHierarchyText } from "../../server/catalog-core.mjs";
import { EMPTY_HIERARCHY } from "../../server/catalog-hierarchy.mjs";
import { migrateManaged } from "../migrate-managed.mjs";
import { tenantId } from "../tests/helpers/identity-harness.mjs";

const connectionString = process.env.ATLAS_DB_TEST_URL;
const container = process.env.ATLAS_DB_TEST_CONTAINER;
if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(container ?? "") ||
  !connectionString?.includes("@127.0.0.1:")
)
  throw Error("Run only via scripts/test-managed-db.mjs");

const loadEngine = () => import("../../.managed/content-engine.mjs");

/**
 * The per-product binding as it was before DG-337 M, frozen: every Public product's text
 * parsed on every read, each decided one by one. The new path must answer exactly this.
 */
async function referenceEntryProducts(tx, c, actor, state) {
  const sources = (await tx.hostedCatalog.read({ tenantId }))?.sources ?? [];
  let hierarchy = EMPTY_HIERARCHY;
  try {
    hierarchy = parseHierarchyText(
      sources.find((s) => s.role === "hierarchy")?.text ?? null,
    ).hierarchy;
  } catch {
    // As the view: a hierarchy that needs repair resolves only `vendor/slug`.
  }
  const entryOf = (reference) => {
    const path = String(reference).replace(/^catalog\//, "");
    const parts = path.split("/");
    if (parts.length === 2) return { vendor: parts[0], slug: parts[1] };
    for (const [name, folder] of Object.entries(hierarchy.entries ?? {})) {
      const [vendor, slug] = name.split("/");
      if (`${folder}/${slug}` === path) return { vendor, slug };
    }
    return null;
  };
  const out = new Map();
  for (const p of await tx.products.publicProfiles()) {
    const reference = catalogReference(p.text);
    const entry = reference === null ? null : entryOf(reference);
    if (entry === null) continue;
    const key = `${entry.vendor}/${entry.slug}`;
    if (
      out.has(key) ||
      !(await readable(tx, c, actor, state, p.documentId, p.publicationId))
    )
      continue;
    out.set(key, {
      documentId: p.documentId,
      name:
        inspectProfileDescriptor("product", p.text).profile?.name ?? p.title,
    });
  }
  return out;
}

/** The statement that enters a transaction's folder tree (`folders.prefetchTree`). */
const TREE_STATEMENT =
  "SELECT f.*,octet_length(canonical_catalog_json(to_jsonb(f)))::bigint AS batch_bytes,n.c AS batch_owner_count";

/** Statements sent and their summed time while `fn` runs. */
async function counted(fn) {
  const original = pg.Client.prototype.query;
  let count = 0,
    dbMs = 0,
    trees = 0;
  const statements = new Map();
  pg.Client.prototype.query = function (...args) {
    count++;
    const full = String(args[0]?.text ?? args[0]);
    const text = full.slice(0, 100);
    statements.set(text, (statements.get(text) ?? 0) + 1);
    if (full.startsWith(TREE_STATEMENT)) trees++;
    const started = performance.now();
    const result = original.apply(this, args);
    if (result && typeof result.then === "function")
      result.then(
        () => (dbMs += performance.now() - started),
        () => (dbMs += performance.now() - started),
      );
    return result;
  };
  const started = performance.now();
  try {
    const result = await fn();
    return {
      result,
      count,
      dbMs,
      statements,
      trees,
      ms: performance.now() - started,
    };
  } finally {
    pg.Client.prototype.query = original;
  }
}

const median = (values) =>
  [...values].sort((a, b) => a - b)[values.length >> 1];

test("GET /api/catalog/all binds Public products: cost by count, and the per-product answer", async (t) => {
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  const name = `atlas_catalog_all_${randomUUID().replaceAll("-", "")}`;
  await admin.query(`CREATE DATABASE ${name}`);
  const url = new URL(connectionString);
  url.pathname = `/${name}`;
  await migrateManaged({ connectionString: url.href, ssl: false });
  const store = createPostgresStore({ connectionString: url.href, ssl: false });
  t.after(async () => {
    await store.close();
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
  });

  const now = Date.now();
  const adminGroup = randomUUID();
  async function employee(displayName, groupIds = []) {
    const subject = await store.transaction((tx) =>
      tx.subjects.upsert({ tenantId, objectId: randomUUID(), displayName }),
    );
    const session = await store.transaction((tx) =>
      tx.sessions.create({
        subjectId: subject.id,
        tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
        csrfHash: createHash("sha256").update(randomUUID()).digest("hex"),
        absoluteExpiresAt: new Date(now + 3600000),
        idleExpiresAt: new Date(now + 3600000),
      }),
    );
    return {
      actor: {
        ...subject,
        eligible: true,
        complete: true,
        groupIds,
        verifiedAt: now - 1,
        expiresAt: now + 3600000,
        writableUntil: now + 3600000,
        identityVersion: "1",
        sessionId: session.id,
        sessionVersion: String(session.version),
      },
    };
  }
  const bob = await employee("Bob");
  const erin = await employee("Erin", [adminGroup]);
  const administratorEvidence = createGroupAdministratorEvidence({
    tenantId,
    groupObjectId: adminGroup,
  });
  const settings = { store, tenantId, clock: Date.now, administratorEvidence };
  const catalogServices = () =>
    createHostedCatalogServices({ ...settings, loadEngine });
  const folderServices = createFolderServices({
    ...settings,
    directory: {
      operationTimeoutMs: 1000,
      inspect: async () => {
        throw new Error("no directory in this suite");
      },
      inspectGroup: async () => undefined,
    },
  });

  // The release catalog seeded as startup does, and the Public area.
  // DG-347: the pack's curated collection travels with the release, as composition.mjs passes it.
  const engine = await loadEngine();
  const release = {
    ...engine.RELEASE_CATALOG,
    curation: engine.RELEASE_CURATION ?? null,
    entryUpgrade: engine.RELEASE_ENTRY_UPGRADE ?? null,
  };
  assert.equal(
    (await seedCatalogIfEmpty(store, release, { tenantId })).seeded,
    true,
  );
  const publicArea = await folderServices.ensurePublicArea({
    actor: erin.actor,
    requestId: randomUUID(),
  });
  const productsRoot = publicArea.children["public-products"].id;
  const assetsRoot = publicArea.children["public-assets"].id;

  const warm = catalogServices();
  const first = await warm.readAll({ actor: erin.actor });
  // Bindable entries: vendor entries (parts carry no product), each by its legacy name; the
  // ones the hierarchy files also by their folder path.
  const vendorEntries = first.entries.filter((e) => !e.part);
  assert.ok(vendorEntries.length >= 60, `entries ${vendorEntries.length}`);
  // An entry the hierarchy files (named by its folder path), none of the ones bound by index.
  const pathEntry = vendorEntries
    .slice(50)
    .find((e) => e.name !== e.legacyName);
  assert.ok(pathEntry, "the hierarchy files some entry");

  const audit = (who) => ({
    actorId: who.actor.id,
    action: "catalog-all.fixture",
    requestId: randomUUID(),
  });
  // A product file of realistic size: its description and attributes are parsed as well.
  const productText = (i, catalog, extra = {}) =>
    stringify({
      name: `Product ${i}`,
      slug: `product-${i}`,
      summary: `The product number ${i} of this suite`,
      description: Array.from(
        { length: 20 },
        (_, line) =>
          `Line ${line} of product ${i}: governed, observed, scaled.`,
      ).join("\n"),
      attributes: Object.fromEntries(
        Array.from({ length: 12 }, (_, k) => [`attribute-${k}`, `value ${k}`]),
      ),
      ...(catalog ? { catalog } : {}),
      ...extra,
    });

  let fixed = 0;
  /** A product in its own new folder below `parentId`, published unless `draft`. */
  async function product(i, catalog, options = {}) {
    const {
      parentId = productsRoot,
      draft = false,
      restricted = false,
    } = options;
    return store.transaction(
      async (tx) => {
        const folder = await tx.folders.create({
          audit: audit(erin),
          name: `Product ${i}`,
          ownerIds: [erin.actor.id],
          accessMode: restricted ? "restricted" : "inherited",
          parentId,
        });
        await tx.grants.add({
          folderId: folder.id,
          tenantId,
          principalType: "user",
          objectId: erin.actor.objectId,
          role: "folder-owner",
        });
        // Ids that sort by creation, so "the first product by id" is known.
        const doc = await tx.documents.create({
          id: `00000000-0000-4000-8000-${String(++fixed).padStart(12, "0")}`,
          folderId: folder.id,
          ownerId: erin.actor.id,
          title: `Title ${i}`,
          kind: "product",
          visibility: "shared",
          revision: {
            actorId: erin.actor.id,
            sourceBytes: Buffer.from(productText(i, catalog, options.extra)),
            valid: true,
            schemaVersion: "1",
            rendererVersion: "fixture",
          },
          audit: audit(erin),
        });
        if (!draft) await publish(tx, doc, null);
        return { ...doc, folderId: folder.id };
      },
      { policyMutation: true },
    );
  }

  /** Publishes `doc`'s head revision (the next publication after `previous`). */
  async function publish(tx, doc, previous) {
    const current = await tx.documents.get(doc.id);
    const p = await tx.proposals.insert({
      tenantId,
      targetDocumentId: doc.id,
      submittedDocumentId: doc.id,
      submittedRevisionId: current.headRevisionId,
      expectedPublicationId: previous?.id ?? null,
      authorId: erin.actor.id,
      submittedTitle: current.title,
      submittedKind: current.kind,
      submissionSummary: "Fixture",
      audit: audit(erin),
    });
    await tx.query(
      "UPDATE proposals SET status='approved',decision_comment='',decision_actor_id=$2,decision_at=now(),version=version+1 WHERE id=$1",
      [p.id, erin.actor.id],
    );
    await tx.audit.append({
      ...audit(erin),
      resourceId: p.id,
      resourceVersion: "2",
    });
    const pub = await tx.publications.insert({
      tenantId,
      documentId: doc.id,
      number: Number(previous?.number ?? 0) + 1,
      revisionDocumentId: doc.id,
      revisionId: current.headRevisionId,
      proposalId: p.id,
      authorId: erin.actor.id,
      approverId: erin.actor.id,
      rendererVersion: "fixture",
      audit: audit(erin),
    });
    await tx.query(
      "UPDATE documents SET publication_id=$2,version=version+1 WHERE id=$1",
      [doc.id, pub.id],
    );
    await indexPublication(tx, doc.id, pub.id);
    await tx.audit.append({
      ...audit(erin),
      resourceId: doc.id,
      resourceVersion: (await tx.documents.get(doc.id)).version,
    });
    return pub;
  }

  /** A new head revision of `doc` with `text`, published unless `draft`. */
  async function revise(doc, text, { draft = false } = {}) {
    return store.transaction(async (tx) => {
      const current = await tx.documents.get(doc.id);
      await tx.documents.append({
        documentId: doc.id,
        expectedHeadRevisionId: current.headRevisionId,
        expectedVersion: current.version,
        revision: {
          actorId: erin.actor.id,
          sourceBytes: Buffer.from(text),
          valid: true,
          schemaVersion: "1",
          rendererVersion: "fixture",
          // Reviewed against the current publication, as a save is.
          reviewBasePublicationId: current.publicationId ?? null,
        },
        audit: audit(erin),
      });
      if (draft) return;
      const previous = current.publicationId
        ? await tx.publications.get(current.publicationId)
        : null;
      await publish(tx, doc, previous);
    });
  }

  /** `readAll`'s product per bindable entry, by entry name. */
  const productsOf = (all) =>
    Object.fromEntries(
      all.entries
        .filter((e) => e.product)
        .map((e) => [`${e.vendor}/${e.slug}`, e.product]),
    );

  /**
   * The new binding equals the frozen per-product binding for `who`, each decided in a read
   * transaction of its own (the reference's never enters the folder tree, so each of its
   * folders is read on its own); and the warm services answer byte for byte what fresh ones
   * answer.
   */
  async function sameAnswer(who, label) {
    const now = await store.read(async (tx) => {
      const c = createServiceContext(settings);
      const state = await c.authenticate(tx, who.actor);
      return [...(await entryProducts(tx, c, who.actor, state))];
    });
    const reference = await counted(() =>
      store.read(async (tx) => {
        const c = createServiceContext(settings);
        const state = await c.authenticate(tx, who.actor);
        return [...(await referenceEntryProducts(tx, c, who.actor, state))];
      }),
    );
    assert.equal(reference.trees, 0, `${label}: the reference entered no tree`);
    const before = reference.result;
    assert.deepEqual(now, before, `${label}: entryProducts vs per product`);
    const warmAll = await warm.readAll({ actor: who.actor });
    const coldAll = await catalogServices().readAll({ actor: who.actor });
    assert.equal(
      JSON.stringify(warmAll),
      JSON.stringify(coldAll),
      `${label}: warm vs cold readAll`,
    );
    // Entry order is the catalog's; the binding's is by document id.
    assert.deepEqual(
      productsOf(warmAll),
      Object.fromEntries(
        before.filter(([key]) =>
          warmAll.entries.some(
            (e) => !e.part && `${e.vendor}/${e.slug}` === key,
          ),
        ),
      ),
      `${label}: readAll's products`,
    );
    return { products: productsOf(warmAll), bound: new Map(before) };
  }

  /** The median of five warm reads, after one warm-up, as `who`. */
  async function measure(who) {
    await warm.readAll({ actor: who.actor });
    const runs = [];
    for (let i = 0; i < 5; i++)
      runs.push(await counted(() => warm.readAll({ actor: who.actor })));
    return {
      sent: [...runs[0].statements].map(([sql, n]) => `${n} x ${sql}`),
      statements: Math.max(...runs.map((r) => r.count)),
      ms: Math.round(median(runs.map((r) => r.ms))),
      dbMs: Math.round(median(runs.map((r) => r.dbMs))),
    };
  }

  const made = [];
  const lines = [];
  await t.test("cost of the read by number of Public products", async () => {
    const zero = await measure(bob);
    lines.push(`0\t${zero.statements}\t${zero.ms}\t${zero.dbMs}`);
    const statements = new Map();
    for (const n of [1, 10, 40]) {
      while (made.length < n) {
        const i = made.length;
        made.push(
          await product(
            i,
            `catalog/${vendorEntries[i].vendor}/${vendorEntries[i].slug}`,
          ),
        );
      }
      const m = await measure(bob);
      lines.push(`${n}\t${m.statements}\t${m.ms}\t${m.dbMs}`);
      statements.set(n, m.statements);
      if (n === 40) lines.push(...m.sent.map((r) => `  ${r}`));
      const { products } = await sameAnswer(bob, `${n} products`);
      assert.equal(Object.keys(products).length, n);
    }
    console.log(
      "CATALOG-ALL products\tstatements\twall ms (median of 5)\tdb ms\n" +
        lines.join("\n"),
    );
    // Flat in the number of products: 40 products cost what 10 cost (each product's folder
    // read on its own cost two statements a product before DG-337 M).
    assert.ok(
      statements.get(40) <= statements.get(10),
      `40 products: ${statements.get(40)} statements, 10: ${statements.get(10)}`,
    );
  });

  await t.test(
    "the answer is the per-product answer through updates, deletes, drafts and restricted folders",
    async () => {
      if (made.length < 40) return; // the cost test failed first
      const entry = (i) =>
        `catalog/${vendorEntries[i].vendor}/${vendorEntries[i].slug}`;
      const keyOf = (i) =>
        `${vendorEntries[i].vendor}/${vendorEntries[i].slug}`;
      // A second product naming product 0's entry: product 0 (the first by id) holds it.
      const twin = await product(40, entry(0));
      // A draft (never published): its head is the text, readable only to contributors.
      const draft = await product(41, entry(41), { draft: true });
      // A restricted folder Bob may not read.
      const hidden = await product(42, entry(42), { restricted: true });
      // A product filed by the hierarchy's folder path.
      const byPath = await product(43, `catalog/${pathEntry.name}`);
      // A product in Public/Assets, not below Public/Products: never a binding.
      await product(44, entry(44), { parentId: assetsRoot });
      // A product binding nothing, and one naming no entry.
      await product(45, null);
      await product(46, "catalog/no-such/folder/entry");
      for (const who of [bob, erin]) await sameAnswer(who, "fixture");
      const bobs = (await sameAnswer(bob, "bob")).products;
      const erins = (await sameAnswer(erin, "erin")).products;
      assert.equal(bobs[keyOf(0)].documentId, made[0].id);
      assert.equal(bobs[keyOf(41)], undefined, "a draft is not Bob's");
      assert.equal(erins[keyOf(41)]?.documentId, draft.id);
      assert.equal(bobs[keyOf(42)], undefined, "a hidden product");
      assert.equal(erins[keyOf(42)]?.documentId, hidden.id);
      assert.equal(
        bobs[`${pathEntry.vendor}/${pathEntry.slug}`]?.documentId,
        byPath.id,
      );
      assert.equal(bobs[keyOf(44)], undefined, "not below Public/Products");

      // Updated mid-test: a renamed, republished product answers its new name.
      await revise(
        made[1],
        productText(1, entry(1), { name: "Renamed product" }),
      );
      // A new head that is not published: the publication's text still answers.
      await revise(made[2], productText(2, entry(2), { name: "Unpublished" }), {
        draft: true,
      });
      // A product rebound to another entry releases its first one.
      await revise(made[3], productText(3, entry(47)));
      // A deleted product releases its entry; the twin of product 0 then holds it.
      await store.transaction(
        async (tx) => {
          for (const doc of [made[0], made[4]]) {
            const current = await tx.documents.get(doc.id);
            await tx.documents.softDelete({
              id: doc.id,
              expectedVersion: current.version,
              audit: audit(erin),
            });
          }
        },
        { policyMutation: true },
      );
      // Bob's grant-less view of the restricted folder changes when he is granted it.
      await store.transaction(
        (tx) =>
          tx.grants.add({
            folderId: hidden.folderId,
            tenantId,
            principalType: "user",
            objectId: bob.actor.objectId,
            role: "reader",
          }),
        { policyMutation: true },
      );
      // A product folder moved below a restricted folder Bob holds no grant on.
      const locked = await store.transaction(
        async (tx) => {
          const parent = await tx.folders.create({
            audit: audit(erin),
            name: "Restricted parent",
            ownerIds: [erin.actor.id],
            accessMode: "restricted",
            parentId: productsRoot,
          });
          await tx.grants.add({
            folderId: parent.id,
            tenantId,
            principalType: "user",
            objectId: erin.actor.objectId,
            role: "folder-owner",
          });
          const moving = await tx.folders.get(made[5].folderId);
          await tx.folders.move({
            id: moving.id,
            expectedVersion: moving.version,
            parentId: parent.id,
            audit: audit(erin),
          });
          return parent;
        },
        { policyMutation: true },
      );
      assert.ok(locked.id);
      // A product folder moved to the Trash with its product, as the folder services do.
      await store.transaction(
        async (tx) => {
          const doc = (await tx.documents.lockMany([made[6].id]))[0];
          await tx.documents.softDelete({
            id: doc.id,
            expectedVersion: doc.version,
            withFolderId: made[6].folderId,
            audit: audit(erin),
          });
          await tx.folders.trash({
            rootId: made[6].folderId,
            ids: [made[6].folderId],
            documentIds: [made[6].id],
            actorId: erin.actor.id,
            audit: { ...audit(erin), action: "folder.delete" },
          });
        },
        { policyMutation: true },
      );
      for (const who of [bob, erin]) await sameAnswer(who, "after changes");
      const after = (await sameAnswer(bob, "bob after")).products;
      assert.equal(after[keyOf(1)].name, "Renamed product");
      assert.equal(after[keyOf(2)].name, "Product 2");
      assert.equal(after[keyOf(3)], undefined);
      assert.equal(after[keyOf(47)]?.documentId, made[3].id);
      assert.equal(after[keyOf(0)]?.documentId, twin.id);
      assert.equal(after[keyOf(4)], undefined);
      assert.equal(after[keyOf(42)]?.documentId, hidden.id);
      assert.equal(after[keyOf(5)], undefined, "below a restricted folder");
      assert.equal(after[keyOf(6)], undefined, "in the Trash");
      const erinAfter = (await sameAnswer(erin, "erin after")).products;
      assert.equal(erinAfter[keyOf(5)]?.documentId, made[5].id);
      assert.equal(erinAfter[keyOf(6)], undefined, "in the Trash");
    },
  );
});
