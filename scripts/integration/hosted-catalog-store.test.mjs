import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { parse, stringify } from "yaml";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { migrateManaged } from "../migrate-managed.mjs";
import {
  FRESH_MIGRATION,
  MIGRATION_FILES,
  earlierReceiptName,
  migratedFrom,
  withNeutralIconsReceipt,
} from "./migration-expectations.mjs";
import { createPostgresStore } from "../../server/managed/postgres.mjs";
import { seedCatalogIfEmpty as seedReleaseIfEmpty } from "../../server/managed/hosted-catalog-seed.mjs";
import { loadOrganizationPack } from "../../server/organization-pack.mjs";
import {
  layeredIconIndex,
  packCuration,
  packEntryUpgrade,
} from "../../server/organization-pack-plugin.mjs";
import { layeredCatalogTexts } from "../../server/pack-catalog-files.mjs";
import { sourceRevision } from "../../server/managed/repositories/hosted-catalog.mjs";
import {
  catalogEntryNames,
  validateHierarchy,
} from "../../server/catalog-hierarchy.mjs";
import { mergeCatalog } from "../../server/catalog-core.mjs";

// DG-354: before the neutral catalog receipts migration the icon and
// collection receipts carry the names migrations 014 and 015 gave them; a
// fixture that writes them at such a schema uses those names, and the
// migration fills the neutral columns from them.
const EARLIER_ICONS_RECEIPT = earlierReceiptName("official_icons_v1_at");
const EARLIER_COLLECTION_RECEIPT = earlierReceiptName(
  "official_collection_v1_at",
);
import { activePack, noPackContent } from "./helpers/active-pack.mjs";

if (
  process.env.ATLAS_DB_TEST_HARNESS !== "disposable-v1" ||
  !/^atlas-storage-test-[a-f0-9-]+$/.test(
    process.env.ATLAS_DB_TEST_CONTAINER ?? "",
  ) ||
  !process.env.ATLAS_DB_TEST_URL?.includes("@127.0.0.1:")
)
  throw new Error("Run only via scripts/test-managed-db.mjs");

// DG-347: the organization pack's curated collection travels with every release, as the startup
// seed (composition.mjs) passes it; the shipped catalog is catalog/ with the pack layered over it.
const curation = packCuration(loadOrganizationPack());
const entryUpgrade = packEntryUpgrade(loadOrganizationPack());
const shipped = await layeredCatalogTexts();
const seedCatalogIfEmpty = (store, release, options) =>
  seedReleaseIfEmpty(store, { curation, entryUpgrade, ...release }, options);
// DG-347: the shipped icon index, the base index with the pack's icon sets.
const shippedIconIndex = () => layeredIconIndex(loadOrganizationPack());

const release = {
  vendors: { acme: "# acme\nwidget:\n  kind: service\n" },
  parts: { acme: "# parts\n{}\n" },
  hierarchy: "folders: {}\n",
};
// Pin the pre-curation collection used by historical schema 13/14 tests. The
// live catalog now contains the curated v2 release and is tested separately.
// The collection is the active pack's curation (DG-347); a pack without one
// skips the cases that upgrade it.
const NO_CURATION = noPackContent("curated catalog collection");
const historicalBaseline = curation
  ? JSON.parse(
      await readFile(activePack.files["catalog.curation.baseline"], "utf8"),
    )
  : null;
const historicalGenericText =
  historicalBaseline && stringify(historicalBaseline.parts);
const historicalHierarchyText =
  historicalBaseline &&
  stringify({
    version: 1,
    folders: historicalBaseline.folders,
    entries: historicalBaseline.entries,
  });
const code = (c) => (error) => error.code === c;
const PNG = Buffer.from("89504e470d0a1a0a00", "hex");

for (const fromSchema of [13, 14]) {
  test(`full official collection upgrades schema ${fromSchema} with all real release icons`, async (t) => {
    if (!curation) return t.skip(NO_CURATION);
    const admin = new pg.Client({
      connectionString: process.env.ATLAS_DB_TEST_URL,
    });
    const db = `atlas_collection_${randomUUID().replaceAll("-", "")}`;
    const prefix = await mkdtemp(join(tmpdir(), "atlas-collection-prefix-"));
    let store;
    try {
      const genericText = historicalGenericText;
      const hierarchyText = historicalHierarchyText;
      const releaseParts = parse(genericText);
      const releaseHierarchy = parse(hierarchyText);
      const keys = Object.keys(releaseParts).filter((id) =>
        id.startsWith("qds-"),
      );
      const folders = Object.keys(releaseHierarchy.folders).filter(
        (path) =>
          path === curation.retiredFolder ||
          path.startsWith(`${curation.retiredFolder}/`),
      );
      assert.equal(
        keys.length,
        549,
        "full supplied library, not only mapped semantic icons",
      );
      assert.equal(folders.length, 15);
      const semanticParts = Object.fromEntries(
        Object.entries(releaseParts).filter(([id]) => !id.startsWith("qds-")),
      );
      assert.equal(Object.keys(semanticParts).length, 132);
      const [collision] = keys;
      const oldParts = {
        ...semanticParts,
        [collision]: {
          name: "Administrator title",
          icon: "custom/previous",
          documentation: "Keep this text",
          tags: ["custom"],
        },
        "private-entry": { name: "Custom", icon: "custom/my-logo" },
      };
      const oldHierarchy = structuredClone(releaseHierarchy);
      for (const folder of folders) delete oldHierarchy.folders[folder];
      for (const id of keys) delete oldHierarchy.entries[`generic/${id}`];
      oldHierarchy.folders["generic/custom"] = "My own folder";
      oldHierarchy.entries[`generic/${collision}`] = "generic/custom";
      oldHierarchy.entries["generic/private-entry"] = "generic/custom";
      const oldGenericText = `# User comment remains\n${stringify(oldParts)}`;
      const oldHierarchyText = `# User hierarchy comment remains\n${stringify(oldHierarchy)}`;
      const nextRelease = {
        parts: { generic: genericText },
        hierarchy: hierarchyText,
      };
      await admin.connect();
      await admin.query(`CREATE DATABASE ${db}`);
      const url = new URL(process.env.ATLAS_DB_TEST_URL);
      url.pathname = `/${db}`;
      for (const file of MIGRATION_FILES.slice(0, fromSchema))
        await copyFile(
          new URL(`../../server/managed/migrations/${file}`, import.meta.url),
          join(prefix, file),
        );
      await migrateManaged({
        connectionString: url.href,
        ssl: false,
        directory: prefix,
      });
      store = createPostgresStore({ connectionString: url.href, ssl: false });
      const tenantId = randomUUID();
      const fixture = async () =>
        store.transaction(async (tx) => {
          await tx.hostedCatalog.seed({
            tenantId,
            release: {
              parts: { generic: oldGenericText },
              hierarchy: oldHierarchyText,
            },
          });
          if (fromSchema === 14) {
            // Simulate the already deployed icon-only release, with its own permanent receipt.
            await tx.hostedCatalog.upgradeOfficialIcons({
              tenantId,
              release: {
                curation,
                parts: { generic: stringify(semanticParts) },
              },
            });
          }
        });
      if (fromSchema === 14) {
        // Today's service writes the icon receipt under its neutral name (DG-354); at schema 14
        // the column carries its earlier name, so the fixture lends it today's for the call.
        const fixtureClient = new pg.Client({ connectionString: url.href });
        await fixtureClient.connect();
        try {
          await withNeutralIconsReceipt(fixtureClient, fixture);
        } finally {
          await fixtureClient.end();
        }
      } else await fixture();
      assert.deepEqual(
        await migrateManaged({ connectionString: url.href, ssl: false }),
        migratedFrom(fromSchema),
      );
      const results = await Promise.all(
        Array.from({ length: 3 }, () =>
          seedCatalogIfEmpty(store, nextRelease, { tenantId }),
        ),
      );
      assert.ok(
        results.every(
          (result) => !result.seeded && result.version === results[0].version,
        ),
      );
      const read = () =>
        store.read((tx) => tx.hostedCatalog.read({ tenantId }));
      const catalog = await read();
      const parts = catalog.sources.find(
        (source) => source.role === "parts" && source.vendor === "generic",
      );
      const hierarchy = catalog.sources.find(
        (source) => source.role === "hierarchy",
      );
      const merged = parse(parts.text);
      const layout = validateHierarchy(parse(hierarchy.text));
      assert.equal(Object.keys(merged).length, 132 + 549 + 1);
      for (const id of keys) {
        assert.equal(merged[id].icon, releaseParts[id].icon, id);
        assert.equal(
          layout.entries[`generic/${id}`],
          releaseHierarchy.entries[`generic/${id}`],
          id,
        );
      }
      for (const folder of folders)
        assert.equal(layout.folders[folder], releaseHierarchy.folders[folder]);
      const iconIndex = shippedIconIndex();
      const live = mergeCatalog({
        index: iconIndex,
        iconNames: new Set(Object.keys(iconIndex)),
        vendors: new Map(),
        parts: new Map([["generic", parts.text]]),
        hierarchyText: hierarchy.text,
      });
      const officialEntries = live.entries.filter(
        (entry) => entry.vendor === "generic" && entry.slug.startsWith("qds-"),
      );
      assert.equal(
        officialEntries.length,
        549,
        "all imported icons are exposed by the catalog read model",
      );
      for (const entry of officialEntries) {
        assert.equal(
          entry.folder,
          releaseHierarchy.entries[`generic/${entry.slug}`],
        );
        assert.equal(entry.name, `${entry.folder}/${entry.slug}`);
      }
      for (const [id, entry] of Object.entries(semanticParts))
        assert.deepEqual(merged[id], entry);
      assert.equal(merged[collision].name, "Administrator title");
      assert.equal(merged[collision].documentation, "Keep this text");
      assert.deepEqual(merged[collision].tags, ["custom"]);
      assert.deepEqual(merged["private-entry"], oldParts["private-entry"]);
      assert.equal(layout.folders["generic/custom"], "My own folder");
      assert.equal(layout.entries["generic/private-entry"], "generic/custom");
      assert.ok(parts.text.includes("# User comment remains"));
      assert.ok(hierarchy.text.includes("# User hierarchy comment remains"));
      const history = await store.read((tx) =>
        tx.hostedCatalog.history({ tenantId, withText: true }),
      );
      const changes = history.filter(
        (row) => row.version === catalog.version && row.action === "upgrade",
      );
      assert.equal(changes.length, 2);
      for (const change of changes) {
        assert.equal(change.actorId, null);
        assert.equal(change.oldRevision, sourceRevision(change.oldText));
        assert.equal(change.newRevision, sourceRevision(change.newText));
      }
      const receipt = await store.read((tx) =>
        tx.query(
          "SELECT official_icons_v1_at,official_collection_v1_at FROM hosted_catalog_versions WHERE tenant_id=$1",
          [tenantId],
        ),
      );
      assert.ok(receipt.rows[0].official_icons_v1_at);
      assert.ok(receipt.rows[0].official_collection_v1_at);
      // Later icon and folder edits survive both startup corrections.
      const actor = await store.transaction((tx) =>
        tx.subjects.upsert({
          tenantId,
          objectId: randomUUID(),
          displayName: "Owner",
        }),
      );
      merged[collision].icon = "custom/later-choice";
      layout.entries[`generic/${collision}`] = "generic/custom";
      const laterParts = stringify(merged),
        laterHierarchy = stringify(layout);
      for (const [role, vendor, body, revision] of [
        ["parts", "generic", laterParts, parts.revision],
        ["hierarchy", null, laterHierarchy, hierarchy.revision],
      ])
        await store.transaction((tx) =>
          tx.hostedCatalog.writeSource({
            tenantId,
            role,
            vendor,
            text: body,
            expectedRevision: revision,
            actorId: actor.id,
          }),
        );
      await seedCatalogIfEmpty(store, nextRelease, { tenantId });
      const restarted = await read();
      assert.equal(
        restarted.sources.find((source) => source.role === "parts").text,
        laterParts,
      );
      assert.equal(
        restarted.sources.find((source) => source.role === "hierarchy").text,
        laterHierarchy,
      );
      assert.equal(
        (await store.read((tx) => tx.hostedCatalog.history({ tenantId })))
          .length,
        history.length + 2,
      );

      // A full fresh installation creates all entries at version one and records both receipts.
      const fresh = randomUUID();
      assert.deepEqual(
        await seedCatalogIfEmpty(store, nextRelease, { tenantId: fresh }),
        { seeded: true, version: "1" },
      );
      const freshCatalog = await store.read((tx) =>
        tx.hostedCatalog.read({ tenantId: fresh }),
      );
      assert.equal(
        freshCatalog.sources.find((source) => source.role === "parts").text,
        genericText,
      );
      const freshReceipt = await store.read((tx) =>
        tx.query(
          "SELECT official_collection_v1_at FROM hosted_catalog_versions WHERE tenant_id=$1",
          [fresh],
        ),
      );
      assert.ok(freshReceipt.rows[0].official_collection_v1_at);

      // A broken hierarchy aborts the entire startup, including the first icon correction.
      const broken = randomUUID();
      await store.transaction((tx) =>
        tx.hostedCatalog.seed({
          tenantId: broken,
          release: {
            parts: { generic: oldGenericText },
            hierarchy: "version: 1\nfolders: {bad: Invalid}\nentries: {}\n",
          },
        }),
      );
      await assert.rejects(
        seedCatalogIfEmpty(store, nextRelease, { tenantId: broken }),
        code("invalid-input"),
      );
      const failed = await store.read((tx) =>
        tx.hostedCatalog.read({ tenantId: broken }),
      );
      assert.equal(failed.version, "1");
      assert.equal(
        failed.sources.find((source) => source.role === "parts").text,
        oldGenericText,
      );
      const failedReceipt = await store.read((tx) =>
        tx.query(
          "SELECT official_icons_v1_at,official_collection_v1_at FROM hosted_catalog_versions WHERE tenant_id=$1",
          [broken],
        ),
      );
      assert.equal(failedReceipt.rows[0].official_icons_v1_at, null);
      assert.equal(failedReceipt.rows[0].official_collection_v1_at, null);
    } finally {
      await store?.close();
      await admin
        .query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`)
        .catch(() => {});
      await admin.end();
      await rm(prefix, { recursive: true, force: true });
    }
  });
}

test("curated Generic catalog upgrades a schema 15 tenant once and keeps old references", async (t) => {
  if (!curation) return t.skip(NO_CURATION);
  const admin = new pg.Client({
    connectionString: process.env.ATLAS_DB_TEST_URL,
  });
  const db = `atlas_curated_generic_${randomUUID().replaceAll("-", "")}`;
  const prefix = await mkdtemp(join(tmpdir(), "atlas-curated-generic-"));
  let store;
  try {
    const curatedGenericText = shipped.parts.generic;
    const curatedHierarchyText = shipped.hierarchy;
    const curatedParts = parse(curatedGenericText);
    const curatedHierarchy = validateHierarchy(parse(curatedHierarchyText));
    assert.equal(parse(curatedHierarchyText).genericCuration, 2);
    const curatedIds = Object.keys(curatedParts).filter((id) =>
      id.startsWith("qds-"),
    );

    // Start from the immutable pre-curation collection shipped to schema 15.
    const oldParts = structuredClone(historicalBaseline.parts);
    const oldHierarchy = {
      version: 1,
      folders: structuredClone(historicalBaseline.folders),
      entries: structuredClone(historicalBaseline.entries),
    };
    const oldQdsIds = Object.keys(oldParts).filter((id) =>
      id.startsWith("qds-"),
    );
    assert.equal(oldQdsIds.length, 549);
    const customizedDuplicate = "qds-accounts-contacts";
    oldParts[customizedDuplicate].name = "My customer directory";
    oldParts[customizedDuplicate].description =
      "Owner-authored description that must survive curation.";
    oldParts[customizedDuplicate].documentation = "Keep this custom field.";
    oldParts[customizedDuplicate].tags = ["customer", "owner-edited"];
    const customPart = {
      name: "Team asset",
      icon: "custom/team-asset",
      kind: "service",
      description: "A locally managed catalog part.",
    };
    oldParts["team-asset"] = customPart;
    oldHierarchy.folders["generic/custom"] = "Team assets";
    oldHierarchy.entries["generic/team-asset"] = "generic/custom";
    const oldGenericText = `# Owner-authored catalog\n${stringify(oldParts)}`;
    const oldHierarchyText = `# Owner-authored hierarchy\n${stringify(oldHierarchy)}`;

    await admin.connect();
    await admin.query(`CREATE DATABASE ${db}`);
    const url = new URL(process.env.ATLAS_DB_TEST_URL);
    url.pathname = `/${db}`;
    for (const file of MIGRATION_FILES.slice(0, 15))
      await copyFile(
        new URL(`../../server/managed/migrations/${file}`, import.meta.url),
        join(prefix, file),
      );
    assert.deepEqual(
      await migrateManaged({
        connectionString: url.href,
        ssl: false,
        directory: prefix,
      }),
      { version: 15, applied: 15 },
    );
    store = createPostgresStore({ connectionString: url.href, ssl: false });
    const tenantId = randomUUID();
    await store.transaction(async (tx) => {
      await tx.hostedCatalog.seed({
        tenantId,
        release: {
          parts: { generic: oldGenericText },
          hierarchy: oldHierarchyText,
        },
      });
      // Simulate a tenant that already received the icon and full-collection fixes.
      await tx.query(
        `UPDATE hosted_catalog_versions SET ${EARLIER_ICONS_RECEIPT}=clock_timestamp(), ${EARLIER_COLLECTION_RECEIPT}=clock_timestamp() WHERE tenant_id=$1`,
        [tenantId],
      );
    });
    const before = await store.read((tx) =>
      tx.hostedCatalog.read({ tenantId }),
    );
    const beforeParts = before.sources.find(
      (source) => source.role === "parts" && source.vendor === "generic",
    );
    const beforeHierarchy = before.sources.find(
      (source) => source.role === "hierarchy",
    );
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      migratedFrom(15),
    );

    const curatedRelease = {
      parts: { generic: curatedGenericText },
      hierarchy: curatedHierarchyText,
    };
    assert.deepEqual(
      await seedCatalogIfEmpty(store, curatedRelease, { tenantId }),
      { seeded: false, version: "2" },
    );
    const read = () => store.read((tx) => tx.hostedCatalog.read({ tenantId }));
    const upgraded = await read();
    assert.equal(upgraded.version, "2");
    const partsSource = upgraded.sources.find(
      (source) => source.role === "parts" && source.vendor === "generic",
    );
    const hierarchySource = upgraded.sources.find(
      (source) => source.role === "hierarchy",
    );
    const mergedParts = parse(partsSource.text);
    const mergedHierarchy = validateHierarchy(parse(hierarchySource.text));
    const mergedQdsIds = Object.keys(mergedParts).filter((id) =>
      id.startsWith("qds-"),
    );
    assert.ok(mergedQdsIds.length < oldQdsIds.length);
    assert.equal(mergedQdsIds.length, curatedIds.length + 1);
    assert.equal(
      mergedParts[customizedDuplicate].name,
      "My customer directory",
    );
    assert.equal(
      mergedParts[customizedDuplicate].description,
      "Owner-authored description that must survive curation.",
    );
    assert.equal(
      mergedParts[customizedDuplicate].documentation,
      "Keep this custom field.",
    );
    assert.deepEqual(mergedParts[customizedDuplicate].tags, [
      "customer",
      "owner-edited",
    ]);
    assert.deepEqual(mergedParts["team-asset"], customPart);
    assert.equal(mergedHierarchy.folders["generic/custom"], "Team assets");
    assert.equal(
      mergedHierarchy.entries["generic/team-asset"],
      "generic/custom",
    );
    for (const id of curatedIds) {
      const expected = curatedParts[id];
      if (!Object.hasOwn(mergedParts, id)) continue;
      assert.equal(mergedParts[id].name, expected.name, id);
      assert.equal(mergedParts[id].description, expected.description, id);
      assert.deepEqual(mergedParts[id].tags, expected.tags, id);
      assert.equal(
        mergedHierarchy.entries[`generic/${id}`],
        curatedHierarchy.entries[`generic/${id}`],
        id,
      );
    }

    // A retired identity remains resolvable through both its short and former folder path.
    const oldReference = "qds-analytics-dashboard";
    const targetId = Object.entries(curatedParts).find(([, entry]) =>
      entry.aliases?.includes(`generic/${oldReference}`),
    )?.[0];
    assert.ok(targetId, `the curated release aliases ${oldReference}`);
    const acceptedNames = catalogEntryNames({
      name: `generic/${targetId}`,
      aliases: mergedParts[targetId].aliases,
    });
    assert.ok(acceptedNames.includes(`generic/${oldReference}`));
    const oldFolder = historicalBaseline.entries[`generic/${oldReference}`];
    assert.ok(acceptedNames.includes(`${oldFolder}/${oldReference}`));

    const history = await store.read((tx) =>
      tx.hostedCatalog.history({ tenantId, withText: true }),
    );
    const upgrades = history.filter(
      (row) => row.version === upgraded.version && row.action === "upgrade",
    );
    assert.equal(upgrades.length, 2);
    for (const [role, oldSource, newSource] of [
      ["parts", beforeParts.text, partsSource.text],
      ["hierarchy", beforeHierarchy.text, hierarchySource.text],
    ]) {
      const change = upgrades.find(
        (row) =>
          row.role === role &&
          row.vendor === (role === "parts" ? "generic" : ""),
      );
      assert.ok(change);
      assert.equal(change.oldText, oldSource);
      assert.equal(change.newText, newSource);
      assert.equal(change.oldRevision, sourceRevision(oldSource));
      assert.equal(change.newRevision, sourceRevision(newSource));
      assert.equal(change.actorId, null);
    }
    const receipt = () =>
      store.read((tx) =>
        tx.query(
          "SELECT official_icons_v1_at,official_collection_v1_at,curated_generic_v2_at FROM hosted_catalog_versions WHERE tenant_id=$1",
          [tenantId],
        ),
      );
    const firstReceipt = (await receipt()).rows[0];
    assert.ok(firstReceipt.official_icons_v1_at);
    assert.ok(firstReceipt.official_collection_v1_at);
    assert.ok(firstReceipt.curated_generic_v2_at);

    assert.deepEqual(
      await seedCatalogIfEmpty(store, curatedRelease, { tenantId }),
      { seeded: false, version: "2" },
    );
    const restarted = await read();
    assert.equal(
      restarted.sources.find((source) => source.role === "parts").text,
      partsSource.text,
    );
    assert.equal(
      restarted.sources.find((source) => source.role === "hierarchy").text,
      hierarchySource.text,
    );
    assert.equal(
      (await receipt()).rows[0].curated_generic_v2_at.getTime(),
      firstReceipt.curated_generic_v2_at.getTime(),
    );
    assert.equal(
      (await store.read((tx) => tx.hostedCatalog.history({ tenantId }))).length,
      history.length,
    );

    // A fresh tenant seeds directly at version one, with no follow-up upgrade bump.
    const freshTenantId = randomUUID();
    assert.deepEqual(
      await seedCatalogIfEmpty(store, curatedRelease, {
        tenantId: freshTenantId,
      }),
      { seeded: true, version: "1" },
    );
    const freshCatalog = await store.read((tx) =>
      tx.hostedCatalog.read({ tenantId: freshTenantId }),
    );
    assert.equal(freshCatalog.version, "1");
    const freshReceipt = await store.read((tx) =>
      tx.query(
        "SELECT curated_generic_v2_at FROM hosted_catalog_versions WHERE tenant_id=$1",
        [freshTenantId],
      ),
    );
    assert.ok(freshReceipt.rows[0].curated_generic_v2_at);
    assert.equal(
      (
        await store.read((tx) =>
          tx.hostedCatalog.history({ tenantId: freshTenantId }),
        )
      ).filter((row) => row.action === "upgrade").length,
      0,
    );
  } finally {
    await store?.close();
    await admin
      .query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`)
      .catch(() => {});
    await admin.end();
    await rm(prefix, { recursive: true, force: true });
  }
});

test("official Generic icons upgrade an existing catalog once, atomically with recoverable history", async (t) => {
  if (!curation) return t.skip(NO_CURATION);
  const admin = new pg.Client({
    connectionString: process.env.ATLAS_DB_TEST_URL,
  });
  const db = `atlas_catalog_upgrade_${randomUUID().replaceAll("-", "")}`;
  const prefix = await mkdtemp(join(tmpdir(), "atlas-catalog-schema13-"));
  let store;
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${db}`);
    const url = new URL(process.env.ATLAS_DB_TEST_URL);
    url.pathname = `/${db}`;
    for (const file of MIGRATION_FILES.slice(0, 13))
      await copyFile(
        new URL(`../../server/managed/migrations/${file}`, import.meta.url),
        join(prefix, file),
      );
    assert.deepEqual(
      await migrateManaged({
        connectionString: url.href,
        ssl: false,
        directory: prefix,
      }),
      { version: 13, applied: 13 },
    );
    store = createPostgresStore({ connectionString: url.href, ssl: false });
    const tenantId = randomUUID();
    const actor = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId,
        objectId: randomUUID(),
        displayName: "Admin",
      }),
    );
    const oldGeneric =
      "# Administrator notes\nusers:\n  name: Custom name\n  icon: custom/people # custom icon is deliberately replaced once\n  documentation: |\n    Keep my documentation.\ncustom: {name: Custom, icon: custom/logo}\n";
    const oldRelease = {
      vendors: {
        acme: "acme: {icon: acme/acme, name: My Acme}\n",
        other: "other: {icon: custom/logo}\n",
      },
      parts: { generic: oldGeneric },
      hierarchy: "folders: {}\n",
    };
    const nextRelease = {
      ...oldRelease,
      parts: {
        generic: `users: {name: Users, icon: ${curation.iconSet}/people}\ndeleted: {icon: ${curation.iconSet}/cloud}\n`,
      },
    };
    await store.transaction((tx) =>
      tx.hostedCatalog.seed({ tenantId, release: oldRelease }),
    );
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      migratedFrom(13),
    );
    const runs = await Promise.all(
      Array.from({ length: 3 }, () =>
        seedCatalogIfEmpty(store, nextRelease, { tenantId }),
      ),
    );
    assert.ok(runs.every((r) => r.version === "2" && r.seeded === false));
    const read = () => store.read((tx) => tx.hostedCatalog.read({ tenantId }));
    let catalog = await read();
    const generic = catalog.sources.find(
      (s) => s.role === "parts" && s.vendor === "generic",
    );
    const upgradedText = oldGeneric.replace(
      "custom/people",
      `${curation.iconSet}/people`,
    );
    assert.equal(generic.text, upgradedText);
    assert.equal(
      catalog.sources.find((s) => s.vendor === "acme").text,
      oldRelease.vendors.acme,
    );
    assert.equal(
      catalog.sources.find((s) => s.vendor === "other").text,
      oldRelease.vendors.other,
    );
    assert.equal(
      catalog.sources.find((s) => s.role === "hierarchy").text,
      oldRelease.hierarchy,
    );
    const history = await store.read((tx) =>
      tx.hostedCatalog.history({ tenantId, withText: true }),
    );
    const upgrades = history.filter((h) => h.action === "upgrade");
    assert.equal(upgrades.length, 1);
    assert.equal(upgrades[0].actorId, null);
    assert.equal(upgrades[0].oldText, oldGeneric);
    assert.equal(upgrades[0].newText, upgradedText);
    assert.equal(upgrades[0].oldRevision, sourceRevision(oldGeneric));
    assert.equal(upgrades[0].newRevision, sourceRevision(upgradedText));

    // The receipt, not the current icon value, decides whether to upgrade again.
    const later = upgradedText.replace(
      `${curation.iconSet}/people`,
      "custom/later-choice",
    );
    await store.transaction((tx) =>
      tx.hostedCatalog.writeSource({
        tenantId,
        role: "parts",
        vendor: "generic",
        text: later,
        expectedRevision: generic.revision,
        actorId: actor.id,
      }),
    );
    await seedCatalogIfEmpty(store, nextRelease, { tenantId });
    catalog = await read();
    assert.equal(catalog.version, "3");
    assert.equal(
      catalog.sources.find((s) => s.vendor === "generic").text,
      later,
    );

    // Fresh seeds are immediately marked too, despite requiring no source edit/history.
    const fresh = randomUUID();
    assert.deepEqual(
      await seedCatalogIfEmpty(store, nextRelease, { tenantId: fresh }),
      { seeded: true, version: "1" },
    );
    const freshActor = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId: fresh,
        objectId: randomUUID(),
        displayName: "Admin",
      }),
    );
    await store.transaction((tx) =>
      tx.hostedCatalog.writeSource({
        tenantId: fresh,
        role: "parts",
        vendor: "generic",
        text: oldGeneric,
        expectedRevision: sourceRevision(nextRelease.parts.generic),
        actorId: freshActor.id,
      }),
    );
    await seedCatalogIfEmpty(store, nextRelease, { tenantId: fresh });
    assert.equal(
      (
        await store.read((tx) => tx.hostedCatalog.read({ tenantId: fresh }))
      ).sources.find((s) => s.vendor === "generic").text,
      oldGeneric,
    );

    // A parse failure rolls back the receipt and all writes; the next start retries.
    const broken = randomUUID();
    await store.transaction((tx) =>
      tx.hostedCatalog.seed({
        tenantId: broken,
        release: { parts: { generic: "users: [" } },
      }),
    );
    await assert.rejects(
      seedCatalogIfEmpty(store, nextRelease, { tenantId: broken }),
      code("invalid-input"),
    );
    const receipt = await store.read((tx) =>
      tx.query(
        "SELECT official_icons_v1_at,version FROM hosted_catalog_versions WHERE tenant_id=$1",
        [broken],
      ),
    );
    assert.equal(receipt.rows[0].official_icons_v1_at, null);
    assert.equal(receipt.rows[0].version, "1");
    const repairActor = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId: broken,
        objectId: randomUUID(),
        displayName: "Admin",
      }),
    );
    await store.transaction((tx) =>
      tx.hostedCatalog.writeSource({
        tenantId: broken,
        role: "parts",
        vendor: "generic",
        text: oldGeneric,
        expectedRevision: sourceRevision("users: ["),
        actorId: repairActor.id,
      }),
    );
    assert.equal(
      (await seedCatalogIfEmpty(store, nextRelease, { tenantId: broken }))
        .version,
      "3",
    );
  } finally {
    await rm(prefix, { recursive: true, force: true });
    await store?.close();
    await admin
      .query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`)
      .catch(() => {});
    await admin.end();
  }
});

test("hosted catalog: seed once, revision-checked writes, version and history", async () => {
  const admin = new pg.Client({
    connectionString: process.env.ATLAS_DB_TEST_URL,
  });
  const db = `atlas_hosted_catalog_${randomUUID().replaceAll("-", "")}`;
  let store;
  try {
    await admin.connect();
    await admin.query(`CREATE DATABASE ${db}`);
    const url = new URL(process.env.ATLAS_DB_TEST_URL);
    url.pathname = `/${db}`;
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      FRESH_MIGRATION,
    );
    store = createPostgresStore({ connectionString: url.href, ssl: false });
    const tenantId = randomUUID();
    const other = randomUUID();
    const actor = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId,
        objectId: randomUUID(),
        displayName: "Admin",
      }),
    );
    const read = (id = tenantId) =>
      store.read((tx) => tx.hostedCatalog.read({ tenantId: id }));

    // No catalog yet.
    assert.equal(await read(), null);
    await assert.rejects(
      store.transaction((tx) =>
        tx.hostedCatalog.writeSource({
          tenantId,
          role: "vendor",
          vendor: "acme",
          text: "x: 1\n",
          expectedRevision: sourceRevision(null),
          actorId: actor.id,
        }),
      ),
      code("not-found"),
    );

    // Concurrent first starts seed exactly once.
    const results = await Promise.all([
      seedCatalogIfEmpty(store, release, { tenantId }),
      seedCatalogIfEmpty(store, release, { tenantId }),
      seedCatalogIfEmpty(store, release, { tenantId }),
    ]);
    assert.equal(results.filter((r) => r.seeded).length, 1);
    let catalog = await read();
    assert.equal(catalog.version, "1");
    assert.equal(catalog.sources.length, 3);
    assert.deepEqual(
      catalog.sources.map((s) => [s.role, s.vendor]),
      [
        ["hierarchy", null],
        ["parts", "acme"],
        ["vendor", "acme"],
      ],
    );
    const vendor = catalog.sources.find((s) => s.role === "vendor");
    assert.equal(vendor.text, release.vendors.acme);
    assert.equal(vendor.revision, sourceRevision(release.vendors.acme));
    assert.equal(
      (await store.read((tx) => tx.hostedCatalog.history({ tenantId }))).length,
      3,
    );

    // A second seed is a no-op, even with different release content.
    assert.deepEqual(
      await seedCatalogIfEmpty(
        store,
        { vendors: { other: "changed: true\n" } },
        { tenantId },
      ),
      { seeded: false, version: "1" },
    );
    assert.equal((await read()).sources.length, 3);
    // Another tenant has its own, still empty, catalog.
    assert.equal(await read(other), null);

    // A write with the current revision succeeds and bumps the version.
    const edited = `${release.vendors.acme}gadget:\n  kind: actor\n`;
    const write = (text, expectedRevision, extra = {}) =>
      store.transaction((tx) =>
        tx.hostedCatalog.writeSource({
          tenantId,
          role: "vendor",
          vendor: "acme",
          text,
          expectedRevision,
          actorId: actor.id,
          ...extra,
        }),
      );
    const done = await write(edited, vendor.revision);
    assert.equal(done.version, "2");
    assert.equal(done.revision, sourceRevision(edited));
    assert.equal(done.oldRevision, vendor.revision);
    catalog = await read();
    assert.equal(catalog.version, "2");
    assert.equal(catalog.sources.find((s) => s.role === "vendor").text, edited);

    // A stale revision is refused and changes nothing.
    await assert.rejects(
      write("stale: true\n", vendor.revision),
      code("conflict"),
    );
    catalog = await read();
    assert.equal(catalog.version, "2");
    assert.equal(catalog.sources.find((s) => s.role === "vendor").text, edited);

    // Identical text changes nothing (no version bump, no history).
    assert.equal((await write(edited, done.revision)).changed, false);
    assert.equal((await read()).version, "2");

    // Racing writers quoting the same revision: one wins, the other conflicts.
    const race = await Promise.allSettled([
      write("a: 1\n", done.revision),
      write("b: 2\n", done.revision),
    ]);
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(
      race.find((r) => r.status === "rejected").reason.code,
      "conflict",
    );
    assert.equal((await read()).version, "3");

    // A new source file starts from the revision of the empty text.
    const created = await store.transaction((tx) =>
      tx.hostedCatalog.writeSource({
        tenantId,
        role: "vendor",
        vendor: "newco",
        text: "{}\n",
        expectedRevision: sourceRevision(null),
        actorId: actor.id,
      }),
    );
    assert.equal(created.version, "4");
    // DG-339: every committed version advance (2, 3 and 4; the seed creates
    // version 1 and the losing racer commits nothing) wrote one
    // catalog.changed notice that names no resource.
    const catalogNotices = async () =>
      (
        await store.read((tx) => tx.outbox.list({ after: "0", limit: 100 }))
      ).filter((e) => e.type === "catalog.changed");
    assert.deepEqual(
      (await catalogNotices()).map((e) => e.resourceId),
      [null, null, null],
    );

    // Images are add-only; the same name is a conflict.
    const added = await store.transaction((tx) =>
      tx.hostedCatalog.addImage({
        tenantId,
        name: "logo",
        mediaType: "image/png",
        bytes: PNG,
        actorId: actor.id,
      }),
    );
    assert.equal(added.version, "5");
    assert.equal((await catalogNotices()).length, 4, "an image is a change");
    await assert.rejects(
      store.transaction((tx) =>
        tx.hostedCatalog.addImage({
          tenantId,
          name: "logo",
          mediaType: "image/png",
          bytes: PNG,
          actorId: actor.id,
        }),
      ),
      code("conflict"),
    );
    const image = await store.read((tx) =>
      tx.hostedCatalog.image({ tenantId, name: "logo" }),
    );
    assert.deepEqual(image.bytes, PNG);
    assert.equal((await read()).version, "5");
    assert.equal((await read()).images.length, 1);

    // History: seed rows, then one row per change with who, role and both revisions.
    const history = await store.read((tx) =>
      tx.hostedCatalog.history({ tenantId, limit: 100 }),
    );
    assert.deepEqual(
      history.map((h) => [h.version, h.action, h.role]).slice(0, 4),
      [
        ["5", "image", "image"],
        ["4", "write", "vendor"],
        ["3", "write", "vendor"],
        ["2", "write", "vendor"],
      ],
    );
    assert.equal(history.length, 3 + 4);
    const second = history.find((h) => h.version === "2");
    assert.equal(second.actorId, actor.id);
    assert.equal(second.oldRevision, vendor.revision);
    assert.equal(second.newRevision, sourceRevision(edited));
    assert.ok(
      history.filter((h) => h.action === "seed").every((h) => !h.actorId),
    );

    // History keeps the text: both sides of an edit, no old text for a create, none for seed rows
    // or images; the plain listing does not carry texts, and a catalog read carries no image bytes.
    const texts = await store.read((tx) =>
      tx.hostedCatalog.history({ tenantId, limit: 100, withText: true }),
    );
    assert.equal(second.oldText, undefined);
    const edit = texts.find((h) => h.version === "2");
    assert.equal(edit.oldText, release.vendors.acme);
    assert.equal(edit.newText, edited);
    assert.equal(sourceRevision(edit.oldText), edit.oldRevision);
    assert.equal(sourceRevision(edit.newText), edit.newRevision);
    const create = texts.find((h) => h.version === "4");
    assert.equal(create.oldRevision, null);
    assert.equal(create.oldText, null);
    assert.equal(create.newText, "{}\n");
    assert.ok(
      texts
        .filter((h) => h.action === "seed" || h.action === "image")
        .every((h) => h.oldText === null && h.newText === null),
    );
    assert.equal((await read()).images[0].bytes, undefined);
    assert.equal((await read()).images[0].name, "logo");

    // History and images are immutable at the database.
    const c = new pg.Client({ connectionString: url.href });
    await c.connect();
    try {
      await assert.rejects(c.query("DELETE FROM hosted_catalog_history"));
      await assert.rejects(
        c.query("UPDATE hosted_catalog_images SET name='x'"),
      );
    } finally {
      await c.end();
    }
  } finally {
    await store?.close();
    await admin
      .query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`)
      .catch(() => {});
    await admin.end();
  }
});

test("Illustration Primitives reach a tenant seeded before them, once, keeping every other byte", async () => {
  const admin = new pg.Client({
    connectionString: process.env.ATLAS_DB_TEST_URL,
  });
  const db = `atlas_primitives_${randomUUID().replaceAll("-", "")}`;
  const prefix = await mkdtemp(join(tmpdir(), "atlas-primitives-"));
  let store;
  try {
    const fromRepo = (path) =>
      readFile(new URL(`../../${path}`, import.meta.url), "utf8");
    const primitivesText = await fromRepo(
      "catalog/illustration-primitives.yaml",
    );
    const hierarchyText = shipped.hierarchy;
    const genericText = shipped.parts.generic;
    const ROOT =
      "  - id: illustration-primitives\n    label: Illustration Primitives\n";
    const LABEL = "  illustration-primitives: Illustration Primitives\n";
    // The release before the folder shipped: the same file without its root and label.
    const previousHierarchy = hierarchyText
      .replace(ROOT, "")
      .replace(LABEL, "");
    assert.equal(
      previousHierarchy.length,
      hierarchyText.length - ROOT.length - LABEL.length,
    );
    // The tenant's own edits since: a comment, a renamed root, a label and a folder of its own.
    const tenantHierarchy = `# Our catalog layout, edited by hand\n${previousHierarchy
      .replace("    label: Capabilities\n", "    label: What we do # ours\n")
      .replace("  aws: AWS\n", "  aws: AWS\n  team-tools: Team tools\n")
      .replace("folders:\n", "folders:\n  team-tools/internal: Internal\n")}`;
    const acmeText = "# Team-owned vendor\nwidget:\n  kind: service # keep\n";
    const expectedHierarchy = tenantHierarchy
      .replace("  - id: vendors\n", `${ROOT}  - id: vendors\n`)
      .replace("  k8s: Kubernetes\n", `${LABEL}  k8s: Kubernetes\n`);
    assert.notEqual(expectedHierarchy, tenantHierarchy);
    const nextRelease = {
      vendors: { "illustration-primitives": primitivesText },
      parts: { generic: genericText },
      hierarchy: hierarchyText,
    };

    await admin.connect();
    await admin.query(`CREATE DATABASE ${db}`);
    const url = new URL(process.env.ATLAS_DB_TEST_URL);
    url.pathname = `/${db}`;
    // Schema just before the receipt column.
    const before = MIGRATION_FILES.indexOf(
      "033-illustration-primitives-catalog.sql",
    );
    assert.ok(before > 0);
    for (const file of MIGRATION_FILES.slice(0, before))
      await copyFile(
        new URL(`../../server/managed/migrations/${file}`, import.meta.url),
        join(prefix, file),
      );
    assert.deepEqual(
      await migrateManaged({
        connectionString: url.href,
        ssl: false,
        directory: prefix,
      }),
      { version: before, applied: before },
    );
    store = createPostgresStore({ connectionString: url.href, ssl: false });
    const tenantId = randomUUID();
    await store.transaction(async (tx) => {
      await tx.hostedCatalog.seed({
        tenantId,
        release: {
          vendors: { acme: acmeText },
          parts: { generic: genericText },
          hierarchy: tenantHierarchy,
        },
      });
      // A tenant that already received the earlier one-time corrections.
      await tx.query(
        `UPDATE hosted_catalog_versions SET ${EARLIER_ICONS_RECEIPT}=clock_timestamp(), ${EARLIER_COLLECTION_RECEIPT}=clock_timestamp(), curated_generic_v2_at=clock_timestamp() WHERE tenant_id=$1`,
        [tenantId],
      );
    });
    assert.deepEqual(
      await migrateManaged({ connectionString: url.href, ssl: false }),
      migratedFrom(before),
    );

    // Two servers start at once: the folder arrives exactly once.
    const starts = await Promise.all([
      seedCatalogIfEmpty(store, nextRelease, { tenantId }),
      seedCatalogIfEmpty(store, nextRelease, { tenantId }),
    ]);
    assert.deepEqual(starts, [
      { seeded: false, version: "2" },
      { seeded: false, version: "2" },
    ]);
    const read = (id = tenantId) =>
      store.read((tx) => tx.hostedCatalog.read({ tenantId: id }));
    const source = (catalog, role, vendor = null) =>
      catalog.sources.find((s) => s.role === role && s.vendor === vendor);
    const upgraded = await read();
    assert.equal(upgraded.version, "2");
    assert.equal(
      source(upgraded, "vendor", "illustration-primitives").text,
      primitivesText,
    );
    assert.equal(source(upgraded, "hierarchy").text, expectedHierarchy);
    assert.equal(source(upgraded, "vendor", "acme").text, acmeText);
    assert.equal(source(upgraded, "parts", "generic").text, genericText);

    // The catalog as the server merges it: a root of its own, its label, its eight drawings.
    const hierarchy = validateHierarchy(
      parse(source(upgraded, "hierarchy").text),
    );
    const root = hierarchy.roots.find(
      (r) => r.id === "illustration-primitives",
    );
    assert.equal(root.label, "Illustration Primitives");
    assert.ok(
      hierarchy.roots.indexOf(root) < hierarchy.roots.findIndex((r) => r.group),
    );
    assert.equal(
      hierarchy.labels["illustration-primitives"],
      "Illustration Primitives",
    );
    assert.equal(hierarchy.labels["team-tools"], "Team tools");
    const index = shippedIconIndex();
    const merged = mergeCatalog({
      index,
      iconNames: new Set(Object.keys(index)),
      vendors: new Map(
        upgraded.sources
          .filter((s) => s.role === "vendor")
          .map((s) => [s.vendor, s.text]),
      ),
      parts: new Map(),
      hierarchyText: source(upgraded, "hierarchy").text,
    });
    assert.equal(
      merged.entries.filter((e) => e.vendor === "illustration-primitives")
        .length,
      8,
    );

    // Exact, recoverable history: both changes at the new version, no person.
    const history = await store.read((tx) =>
      tx.hostedCatalog.history({ tenantId, withText: true }),
    );
    const upgrades = history.filter((row) => row.action === "upgrade");
    assert.deepEqual(
      upgrades.map((row) => [row.version, row.role, row.vendor]).sort(),
      [
        ["2", "hierarchy", ""],
        ["2", "vendor", "illustration-primitives"],
      ],
    );
    for (const row of upgrades) {
      assert.equal(row.actorId, null);
      const [oldText, newText] =
        row.role === "hierarchy"
          ? [tenantHierarchy, expectedHierarchy]
          : [null, primitivesText];
      assert.equal(row.oldText, oldText);
      assert.equal(row.newText, newText);
      assert.equal(
        row.oldRevision,
        oldText === null ? null : sourceRevision(oldText),
      );
      assert.equal(row.newRevision, sourceRevision(newText));
    }
    const receipt = (id = tenantId) =>
      store
        .read((tx) =>
          tx.query(
            "SELECT illustration_primitives_v1_at FROM hosted_catalog_versions WHERE tenant_id=$1",
            [id],
          ),
        )
        .then((r) => r.rows[0].illustration_primitives_v1_at);
    const firstReceipt = await receipt();
    assert.ok(firstReceipt);

    // An administrator takes the root out again; the next start leaves that alone.
    const actor = await store.transaction((tx) =>
      tx.subjects.upsert({
        tenantId,
        objectId: randomUUID(),
        displayName: "Admin",
      }),
    );
    await store.transaction((tx) =>
      tx.hostedCatalog.writeSource({
        tenantId,
        role: "hierarchy",
        vendor: null,
        text: tenantHierarchy,
        expectedRevision: sourceRevision(expectedHierarchy),
        actorId: actor.id,
      }),
    );
    assert.deepEqual(
      await seedCatalogIfEmpty(store, nextRelease, { tenantId }),
      { seeded: false, version: "3" },
    );
    const restarted = await read();
    assert.equal(source(restarted, "hierarchy").text, tenantHierarchy);
    assert.equal(
      (await store.read((tx) => tx.hostedCatalog.history({ tenantId }))).length,
      history.length + 1,
    );
    assert.equal((await receipt()).getTime(), firstReceipt.getTime());

    // A fresh tenant seeds the folder directly: only the receipt, no upgrade, no bump.
    const fresh = randomUUID();
    assert.deepEqual(
      await seedCatalogIfEmpty(store, nextRelease, { tenantId: fresh }),
      { seeded: true, version: "1" },
    );
    const seeded = await read(fresh);
    assert.equal(seeded.version, "1");
    assert.equal(source(seeded, "hierarchy").text, hierarchyText);
    assert.equal(
      source(seeded, "vendor", "illustration-primitives").text,
      primitivesText,
    );
    assert.ok(await receipt(fresh));
    assert.equal(
      (
        await store.read((tx) => tx.hostedCatalog.history({ tenantId: fresh }))
      ).filter((row) => row.action === "upgrade").length,
      0,
    );
  } finally {
    await store?.close();
    await admin
      .query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`)
      .catch(() => {});
    await admin.end();
    await rm(prefix, { recursive: true, force: true });
  }
});
