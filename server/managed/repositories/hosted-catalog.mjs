import {
  curatedGeneric,
  mergeCuratedGeneric,
} from "../curated-generic-catalog.mjs";
import { createHash, randomUUID } from "node:crypto";
import { row } from "./common.mjs";
import { StoreError } from "../store-errors.mjs";
import {
  officialGenericIcons,
  replaceGenericIcons,
} from "../official-catalog-icons.mjs";
import {
  officialCollection,
  mergeOfficialCollectionParts,
  mergeOfficialCollectionHierarchy,
} from "../official-catalog-collection.mjs";
import {
  PRIMITIVES,
  illustrationPrimitives,
  mergeIllustrationPrimitivesHierarchy,
} from "../illustration-primitives-catalog.mjs";
import { catalogEntryText, withCatalogEntry } from "../catalog-entry-text.mjs";
import { YAML_CATALOG_WRITE_LIMITS, yamlWriteProblem } from "../safe-yaml.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MEDIA_TYPES = new Set(["image/svg+xml", "image/png"]);
/** The database CHECK on a source text (migration 012); services refuse larger texts first. */
export const MAX_SOURCE_BYTES = 4_000_000;
const MAX_TEXT_BYTES = MAX_SOURCE_BYTES;
const MAX_IMAGE_BYTES = 512 * 1024;

/** SHA-256 hex of a source text; an absent text counts as empty (`catalog-core.mjs` revisionOf). */
export const sourceRevision = (text) =>
  createHash("sha256")
    .update(text ?? "")
    .digest("hex");

const bad = () => {
  throw new StoreError("invalid-input");
};
const uuid = (value) =>
  typeof value === "string" && UUID.test(value) ? value : bad();
/** The key a source lives under: the hierarchy has no vendor (stored as ''). */
function key(role, vendor) {
  if (role === "hierarchy") return vendor == null || vendor === "" ? "" : bad();
  if (role !== "vendor" && role !== "parts") bad();
  return typeof vendor === "string" && SLUG.test(vendor) ? vendor : bad();
}
function text(value) {
  if (typeof value !== "string" || Buffer.byteLength(value) > MAX_TEXT_BYTES)
    bad();
  // PostgreSQL text cannot hold NUL.
  if (value.includes("\0")) bad();
  return value;
}

/**
 * The hosted catalog (migration 012): current source texts, uploaded images, one version per
 * tenant and an append-only change history. A tenant's writes are serialized by the lock on its
 * version row, so a revision check and the change it guards commit together.
 */
export function hostedCatalogRepositories(tx) {
  /** Locks the tenant's version row; null when the tenant has no catalog yet. */
  async function lockVersion(tenantId) {
    const found = (
      await tx.query(
        "SELECT version FROM hosted_catalog_versions WHERE tenant_id=$1 FOR UPDATE",
        [tenantId],
      )
    ).rows[0];
    return found ? BigInt(found.version) : null;
  }
  // DG-339: the first version advance of a transaction commits one
  // `catalog.changed` change notice. It names no resource (the version is
  // tenant-wide and every signed-in person reads it) and carries a generated
  // request ID, since no caller of these repository methods passes one.
  let announced = false;
  async function bump(tenantId, version) {
    const next = (version + 1n).toString();
    await tx.query(
      "UPDATE hosted_catalog_versions SET version=$2,updated_at=clock_timestamp() WHERE tenant_id=$1",
      [tenantId, next],
    );
    if (!announced) {
      announced = true;
      tx.outbox.enqueue({
        type: "catalog.changed",
        resourceId: null,
        requestId: `catalog-${randomUUID()}`,
      });
    }
    return next;
  }
  const history = (entry) =>
    tx.query(
      "INSERT INTO hosted_catalog_history(id,tenant_id,version,action,role,vendor,old_revision,new_revision,old_text,new_text,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [
        randomUUID(),
        entry.tenantId,
        entry.version,
        entry.action,
        entry.role,
        entry.vendor,
        entry.oldRevision ?? null,
        entry.newRevision,
        entry.oldText ?? null,
        entry.newText ?? null,
        entry.actorId ?? null,
      ],
    );
  /**
   * DG-443: a startup correction whose stored input (a tenant's text, possibly stored before
   * DG-64) is past a catalog source's YAML write bounds is skipped: nothing is parsed or changed
   * and no receipt is set, so it runs again once the text is repaired, and the rest of the seed
   * transaction still lands. `skippedUpgrades()` lists the skips of this transaction, each with
   * `reason: "stored"`.
   */
  const skipped = [];
  function pastBound(upgrade, rows) {
    const found = rows.filter(
      (r) =>
        typeof r?.source_text === "string" &&
        yamlWriteProblem(r.source_text, YAML_CATALOG_WRITE_LIMITS) !== null,
    );
    for (const r of found)
      skipped.push({
        upgrade,
        role: r.role,
        vendor: r.vendor ?? "",
        reason: "stored",
      });
    return found.length > 0;
  }
  /**
   * DG-445: the same for what a correction would write. A stored text in bounds can merge into
   * one past them (a byte, key or alias bound); a correction with any such output (`changes`:
   * `[{ role, vendor, body }]`) is skipped the same way before anything is written or the
   * version bumped, recorded with `reason: "output"`. Checked before `text`, whose size refusal
   * would fail the whole seed transaction. A body that is not a string is left to `text`.
   */
  function outputPastBound(upgrade, changes) {
    const found = changes.filter(
      ({ body }) =>
        typeof body === "string" &&
        yamlWriteProblem(body, YAML_CATALOG_WRITE_LIMITS) !== null,
    );
    for (const c of found)
      skipped.push({
        upgrade,
        role: c.role,
        vendor: c.vendor ?? "",
        reason: "output",
      });
    return found.length > 0;
  }
  return {
    hostedCatalog: {
      /**
       * The startup corrections this transaction skipped: `[{ upgrade, role, vendor, reason }]`,
       * `reason` "stored" (the stored file is past a bound) or "output" (the corrected file
       * would be).
       */
      skippedUpgrades() {
        return skipped.map((entry) => ({ ...entry }));
      },
      /**
       * Everything a reader needs, or null when the tenant has no catalog yet:
       * `{ version, sources: [{ role, vendor, text, revision }], images: [{ name,
       * mediaType, revision }] }` (no image bytes: `image()` reads one, and the app loads
       * them from `/icons/custom/*`); the hierarchy's vendor is null.
       */
      async read({ tenantId }) {
        uuid(tenantId);
        // DG-337: the version, the sources and the images in one statement
        // (one row per source and per image, or one row without either for
        // a catalog that has neither): sources by role and vendor, then
        // images by name.
        const rows = (
          await tx.query(
            `SELECT v.version,x.batch_kind,x.role,x.vendor,x.source_text,x.revision,x.updated_at,x.name,x.media_type
               FROM hosted_catalog_versions v
               LEFT JOIN LATERAL (
                 SELECT 's' AS batch_kind,s.role,s.vendor,s.source_text,s.revision,s.updated_at,NULL AS name,NULL AS media_type
                   FROM hosted_catalog_sources s WHERE s.tenant_id=v.tenant_id
                 UNION ALL
                 SELECT 'i',NULL,NULL,NULL,i.revision,NULL,i.name,i.media_type
                   FROM hosted_catalog_images i WHERE i.tenant_id=v.tenant_id
               ) x ON true
              WHERE v.tenant_id=$1
              ORDER BY x.batch_kind DESC,x.role,x.vendor,x.name`,
            [tenantId],
          )
        ).rows;
        if (!rows.length) return null;
        const version = rows[0];
        const sources = rows
          .filter((r) => r.batch_kind === "s")
          .map((r) => ({
            role: r.role,
            vendor: r.role === "hierarchy" ? null : r.vendor,
            text: r.source_text,
            revision: r.revision,
            updatedAt: r.updated_at.toISOString(),
          }));
        const images = rows
          .filter((r) => r.batch_kind === "i")
          .map((r) => ({
            name: r.name,
            mediaType: r.media_type,
            revision: r.revision,
          }));
        return { version: version.version, sources, images };
      },
      /**
       * The sources no published Public/Catalog document holds yet (DG-129):
       * what the one-time conversion turns into documents, icons first, then
       * parts, then the hierarchy. `[{ role, vendor, text, holder }]`, vendor
       * null for the hierarchy; `holder` is the document registered for the
       * slot but never published (a conversion whose approval failed), else
       * null.
       */
      async unconvertedSources({ tenantId }) {
        uuid(tenantId);
        return (
          await tx.query(
            "SELECT s.role,s.vendor,s.source_text,r.document_id FROM hosted_catalog_sources s LEFT JOIN catalog_registrations r ON r.role=s.role AND r.vendor IS NOT DISTINCT FROM NULLIF(s.vendor,'') LEFT JOIN documents d ON d.id=r.document_id WHERE s.tenant_id=$1 AND (r.document_id IS NULL OR d.publication_id IS NULL) ORDER BY CASE s.role WHEN 'vendor' THEN 0 WHEN 'parts' THEN 1 ELSE 2 END,s.vendor",
            [tenantId],
          )
        ).rows.map((r) => ({
          role: r.role,
          vendor: r.role === "hierarchy" ? null : r.vendor,
          text: r.source_text,
          holder: r.document_id ?? null,
        }));
      },
      /** The tenant's catalog version (a decimal string), or null when it has no catalog. */
      async version({ tenantId }) {
        uuid(tenantId);
        const found = (
          await tx.query(
            "SELECT version FROM hosted_catalog_versions WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows[0];
        return found ? String(found.version) : null;
      },
      /** One image's bytes, or null. */
      async image({ tenantId, name }) {
        uuid(tenantId);
        if (typeof name !== "string" || !SLUG.test(name)) bad();
        const found = (
          await tx.query(
            "SELECT name,media_type,image_bytes,revision FROM hosted_catalog_images WHERE tenant_id=$1 AND name=$2",
            [tenantId, name],
          )
        ).rows[0];
        return found
          ? {
              name: found.name,
              mediaType: found.media_type,
              bytes: found.image_bytes,
              revision: found.revision,
            }
          : null;
      },
      /**
       * Copies the release catalog into a tenant that has none: `{ vendors, parts, hierarchy }`
       * source texts (the content engine's `RELEASE_CATALOG`) and optional `images`. The tenant's
       * version row is the claim: a concurrent seeder waits on it and then finds it taken, so
       * exactly one seeds and every other call changes nothing. Returns `{ seeded, version }`.
       */
      async seed({ tenantId, release }) {
        tx.write();
        uuid(tenantId);
        const { vendors = {}, parts = {}, hierarchy = null } = release ?? {};
        const sources = [
          ...Object.entries(vendors).map(([v, t]) => ["vendor", v, t]),
          ...Object.entries(parts).map(([v, t]) => ["parts", v, t]),
          ...(typeof hierarchy === "string"
            ? [["hierarchy", null, hierarchy]]
            : []),
        ].map(([role, vendor, body]) => [role, key(role, vendor), text(body)]);
        const claimed = await tx.query(
          "INSERT INTO hosted_catalog_versions(tenant_id,version) VALUES($1,1) ON CONFLICT (tenant_id) DO NOTHING RETURNING version",
          [tenantId],
        );
        if (claimed.rowCount === 0) {
          const current = await lockVersion(tenantId);
          return { seeded: false, version: current.toString() };
        }
        for (const [role, vendor, body] of sources) {
          const revision = sourceRevision(body);
          await tx.query(
            "INSERT INTO hosted_catalog_sources(tenant_id,role,vendor,source_text,revision) VALUES($1,$2,$3,$4,$5)",
            [tenantId, role, vendor, body, revision],
          );
          await history({
            tenantId,
            version: "1",
            action: "seed",
            role,
            vendor,
            newRevision: revision,
          });
        }
        for (const image of release?.images ?? []) {
          const revision = await insertImage(tenantId, image, null);
          await history({
            tenantId,
            version: "1",
            action: "seed",
            role: "image",
            vendor: image.name,
            newRevision: revision,
          });
        }
        return { seeded: true, version: "1" };
      },
      /** Startup-only, one-time approved Generic icon replacement; no general release sync. */
      async upgradeOfficialIcons({ tenantId, release }) {
        tx.write();
        uuid(tenantId);
        const icons = officialGenericIcons(release);
        if (!icons) return null;
        // DG-347: the curated collection's vendor comes from the release's pack curation.
        const curatedVendor = release.curation.vendor;
        const version = await lockVersion(tenantId);
        if (version === null) throw new StoreError("not-found");
        const receipt = (
          await tx.query(
            "SELECT official_icons_v1_at FROM hosted_catalog_versions WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows[0];
        if (receipt.official_icons_v1_at) return version.toString();
        const current = (
          await tx.query(
            "SELECT revision,source_text FROM hosted_catalog_sources WHERE tenant_id=$1 AND role='parts' AND vendor=$2",
            [tenantId, curatedVendor],
          )
        ).rows[0];
        if (
          pastBound("official-icons", [
            current && { ...current, role: "parts", vendor: curatedVendor },
          ])
        )
          return version.toString();
        let next = version.toString();
        if (current) {
          const body = replaceGenericIcons(current.source_text, icons);
          if (body !== current.source_text) {
            if (
              outputPastBound("official-icons", [
                { role: "parts", vendor: curatedVendor, body },
              ])
            )
              return version.toString();
            text(body);
            const revision = sourceRevision(body);
            await tx.query(
              "UPDATE hosted_catalog_sources SET source_text=$2,revision=$3,updated_at=clock_timestamp(),updated_by=NULL WHERE tenant_id=$1 AND role='parts' AND vendor=$4",
              [tenantId, body, revision, curatedVendor],
            );
            next = await bump(tenantId, version);
            await history({
              tenantId,
              version: next,
              action: "upgrade",
              role: "parts",
              vendor: curatedVendor,
              oldRevision: current.revision,
              newRevision: revision,
              oldText: current.source_text,
              newText: body,
            });
          }
        }
        await tx.query(
          "UPDATE hosted_catalog_versions SET official_icons_v1_at=clock_timestamp() WHERE tenant_id=$1",
          [tenantId],
        );
        return next;
      },
      /** Full official collection correction, independently recorded after the icon-only fix. */
      async upgradeOfficialCollection({ tenantId, release }) {
        tx.write();
        uuid(tenantId);
        const collection = officialCollection(release);
        if (!collection) return null;
        const version = await lockVersion(tenantId);
        if (version === null) throw new StoreError("not-found");
        const receipt = (
          await tx.query(
            "SELECT official_collection_v1_at FROM hosted_catalog_versions WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows[0];
        if (receipt.official_collection_v1_at) return version.toString();
        const inputs = [];
        for (const [role, vendor, merge] of [
          ["parts", collection.vendor, mergeOfficialCollectionParts],
          ["hierarchy", "", mergeOfficialCollectionHierarchy],
        ]) {
          const current = (
            await tx.query(
              "SELECT revision,source_text FROM hosted_catalog_sources WHERE tenant_id=$1 AND role=$2 AND vendor=$3",
              [tenantId, role, vendor],
            )
          ).rows[0];
          inputs.push({ role, vendor, merge, current });
        }
        if (
          pastBound(
            "official-collection",
            inputs.map(({ role, vendor, current }) =>
              current ? { ...current, role, vendor } : null,
            ),
          )
        )
          return version.toString();
        const changes = [];
        for (const { role, vendor, merge, current } of inputs) {
          const body = merge(current?.source_text ?? null, collection);
          if (body !== current?.source_text)
            changes.push({ role, vendor, current, body });
        }
        if (outputPastBound("official-collection", changes))
          return version.toString();
        for (const { body } of changes) text(body);
        const next = changes.length
          ? await bump(tenantId, version)
          : version.toString();
        for (const { role, vendor, current, body } of changes) {
          const revision = sourceRevision(body);
          await tx.query(
            "INSERT INTO hosted_catalog_sources(tenant_id,role,vendor,source_text,revision) VALUES($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,role,vendor) DO UPDATE SET source_text=EXCLUDED.source_text,revision=EXCLUDED.revision,updated_at=clock_timestamp(),updated_by=NULL",
            [tenantId, role, vendor, body, revision],
          );
          await history({
            tenantId,
            version: next,
            action: "upgrade",
            role,
            vendor,
            oldRevision: current?.revision ?? null,
            newRevision: revision,
            oldText: current?.source_text ?? null,
            newText: body,
          });
        }
        await tx.query(
          "UPDATE hosted_catalog_versions SET official_collection_v1_at=clock_timestamp() WHERE tenant_id=$1",
          [tenantId],
        );
        return next;
      },
      /** Subject hierarchy and metadata correction, independently receipted with recoverable history. */
      async upgradeCuratedGeneric({ tenantId, release }) {
        tx.write();
        uuid(tenantId);
        const collection = curatedGeneric(release);
        if (!collection) return null;
        const version = await lockVersion(tenantId);
        if (version === null) throw new StoreError("not-found");
        const receipt = (
          await tx.query(
            "SELECT curated_generic_v2_at FROM hosted_catalog_versions WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows[0];
        if (receipt.curated_generic_v2_at) return version.toString();
        const currentSources = (
          await tx.query(
            "SELECT role,vendor,revision,source_text FROM hosted_catalog_sources WHERE tenant_id=$1 AND ((role='parts' AND vendor=$2) OR role='hierarchy')",
            [tenantId, collection.rules.vendor],
          )
        ).rows;
        if (pastBound("curated-generic", currentSources))
          return version.toString();
        const parts = currentSources.find((row) => row.role === "parts");
        const hierarchy = currentSources.find(
          (row) => row.role === "hierarchy",
        );
        const merged = mergeCuratedGeneric(
          {
            parts: parts?.source_text ?? null,
            hierarchy: hierarchy?.source_text ?? null,
          },
          collection,
        );
        const changes = [];
        for (const [role, vendor, current, body] of [
          ["parts", collection.rules.vendor, parts, merged.parts],
          ["hierarchy", "", hierarchy, merged.hierarchy],
        ]) {
          if (body !== current?.source_text)
            changes.push({ role, vendor, current, body });
        }
        if (outputPastBound("curated-generic", changes))
          return version.toString();
        for (const { body } of changes) text(body);
        const next = changes.length
          ? await bump(tenantId, version)
          : version.toString();
        for (const { role, vendor, current, body } of changes) {
          const revision = sourceRevision(body);
          await tx.query(
            "INSERT INTO hosted_catalog_sources(tenant_id,role,vendor,source_text,revision) VALUES($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,role,vendor) DO UPDATE SET source_text=EXCLUDED.source_text,revision=EXCLUDED.revision,updated_at=clock_timestamp(),updated_by=NULL",
            [tenantId, role, vendor, body, revision],
          );
          await history({
            tenantId,
            version: next,
            action: "upgrade",
            role,
            vendor,
            oldRevision: current?.revision ?? null,
            newRevision: revision,
            oldText: current?.source_text ?? null,
            newText: body,
          });
        }
        await tx.query(
          "UPDATE hosted_catalog_versions SET curated_generic_v2_at=clock_timestamp() WHERE tenant_id=$1",
          [tenantId],
        );
        return next;
      },
      /**
       * The Illustration Primitives folder (DG-171, schema 33), independently receipted: the
       * release's vendor file when the tenant has none, and the folder's root and label added
       * to the tenant's hierarchy as text when missing. Exact before/after history; a tenant
       * that already has the folder (a fresh seed) only gets the receipt.
       */
      async upgradeIllustrationPrimitives({ tenantId, release }) {
        tx.write();
        uuid(tenantId);
        const folder = illustrationPrimitives(release);
        if (!folder) return null;
        const version = await lockVersion(tenantId);
        if (version === null) throw new StoreError("not-found");
        const receipt = (
          await tx.query(
            "SELECT illustration_primitives_v1_at FROM hosted_catalog_versions WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows[0];
        if (receipt.illustration_primitives_v1_at) return version.toString();
        const currentSources = (
          await tx.query(
            "SELECT role,vendor,revision,source_text FROM hosted_catalog_sources WHERE tenant_id=$1 AND ((role='vendor' AND vendor=$2) OR role='hierarchy')",
            [tenantId, PRIMITIVES],
          )
        ).rows;
        const vendorSource = currentSources.find((r) => r.role === "vendor");
        const hierarchy = currentSources.find((r) => r.role === "hierarchy");
        // The vendor file is only checked for presence; the hierarchy is parsed.
        if (pastBound("illustration-primitives", [hierarchy]))
          return version.toString();
        const changes = [];
        if (!vendorSource)
          changes.push({
            role: "vendor",
            vendor: PRIMITIVES,
            current: null,
            body: folder.vendor,
          });
        if (hierarchy) {
          const body = mergeIllustrationPrimitivesHierarchy(
            hierarchy.source_text,
            folder,
          );
          if (body !== hierarchy.source_text)
            changes.push({
              role: "hierarchy",
              vendor: "",
              current: hierarchy,
              body,
            });
        }
        if (outputPastBound("illustration-primitives", changes))
          return version.toString();
        for (const { body } of changes) text(body);
        const next = changes.length
          ? await bump(tenantId, version)
          : version.toString();
        for (const { role, vendor, current, body } of changes) {
          const revision = sourceRevision(body);
          await tx.query(
            "INSERT INTO hosted_catalog_sources(tenant_id,role,vendor,source_text,revision) VALUES($1,$2,$3,$4,$5) ON CONFLICT (tenant_id,role,vendor) DO UPDATE SET source_text=EXCLUDED.source_text,revision=EXCLUDED.revision,updated_at=clock_timestamp(),updated_by=NULL",
            [tenantId, role, vendor, body, revision],
          );
          await history({
            tenantId,
            version: next,
            action: "upgrade",
            role,
            vendor,
            oldRevision: current?.revision ?? null,
            newRevision: revision,
            oldText: current?.source_text ?? null,
            newText: body,
          });
        }
        await tx.query(
          "UPDATE hosted_catalog_versions SET illustration_primitives_v1_at=clock_timestamp() WHERE tenant_id=$1",
          [tenantId],
        );
        return next;
      },
      /**
       * The release entry upgrade (DG-259, schema 61; DG-347: named by the organization pack,
       * `release.entryUpgrade` = manifest `catalog.entryUpgrade`, `{ vendor, entry }`),
       * independently receipted: the release's entry text appended to the tenant's vendor file
       * when that file is not yet a published Public/Catalog document and has no entry of that
       * key. Exact before/after history; every other byte of the file stays. A fresh seed, a
       * tenant whose file already has the key (any text), a converted file (the starter
       * products publish it there, `addCatalogEntry`) or a tenant without the file only gets
       * the receipt. A release without an entry upgrade, or whose vendor file lacks the entry,
       * changes nothing (no receipt). The receipt column keeps its historical name.
       */
      async upgradeReleaseEntry({ tenantId, release }) {
        tx.write();
        uuid(tenantId);
        const { vendor, entry } = release?.entryUpgrade ?? {};
        if (typeof vendor !== "string" || typeof entry !== "string")
          return null;
        const entryText = catalogEntryText(
          Object.hasOwn(release?.vendors ?? {}, vendor)
            ? release.vendors[vendor]
            : undefined,
          entry,
        );
        if (entryText === null) return null;
        const version = await lockVersion(tenantId);
        if (version === null) throw new StoreError("not-found");
        const receipt = (
          await tx.query(
            "SELECT official_cloud_entry_v1_at FROM hosted_catalog_versions WHERE tenant_id=$1",
            [tenantId],
          )
        ).rows[0];
        if (receipt.official_cloud_entry_v1_at) return version.toString();
        const current = (
          await tx.query(
            "SELECT s.revision,s.source_text,EXISTS(SELECT 1 FROM catalog_registrations r JOIN documents d ON d.id=r.document_id WHERE r.role='vendor' AND r.vendor=$2 AND d.publication_id IS NOT NULL) AS converted FROM hosted_catalog_sources s WHERE s.tenant_id=$1 AND s.role='vendor' AND s.vendor=$2",
            [tenantId, vendor],
          )
        ).rows[0];
        if (
          current &&
          !current.converted &&
          pastBound("release-entry", [{ ...current, role: "vendor", vendor }])
        )
          return version.toString();
        const body =
          current && !current.converted
            ? withCatalogEntry(current.source_text, entry, entryText)
            : null;
        let next = version.toString();
        if (body !== null && body !== current.source_text) {
          // Unreachable today: withCatalogEntry answers null (receipt, no write) past a bound.
          if (
            outputPastBound("release-entry", [{ role: "vendor", vendor, body }])
          )
            return version.toString();
          next = await bump(tenantId, version);
          const revision = sourceRevision(text(body));
          await tx.query(
            "UPDATE hosted_catalog_sources SET source_text=$3,revision=$4,updated_at=clock_timestamp(),updated_by=NULL WHERE tenant_id=$1 AND role='vendor' AND vendor=$2",
            [tenantId, vendor, body, revision],
          );
          await history({
            tenantId,
            version: next,
            action: "upgrade",
            role: "vendor",
            vendor,
            oldRevision: current.revision,
            newRevision: revision,
            oldText: current.source_text,
            newText: body,
          });
        }
        await tx.query(
          "UPDATE hosted_catalog_versions SET official_cloud_entry_v1_at=clock_timestamp() WHERE tenant_id=$1",
          [tenantId],
        );
        return next;
      },
      /**
       * Replaces one source text if its revision is still `expectedRevision` (the revision of an
       * absent text is the hash of the empty text). A stale revision is `conflict`; a tenant
       * without a catalog is `not-found`. Bumps the catalog version and appends the history in
       * the same transaction. Returns `{ version, revision, oldRevision, changed }`; a text
       * identical to the current one changes nothing.
       */
      async writeSource({
        tenantId,
        role,
        vendor,
        text: body,
        expectedRevision,
        actorId,
      }) {
        tx.write();
        uuid(tenantId);
        uuid(actorId);
        const name = key(role, vendor);
        text(body);
        if (
          typeof expectedRevision !== "string" ||
          !SHA256.test(expectedRevision)
        )
          bad();
        const version = await lockVersion(tenantId);
        if (version === null) throw new StoreError("not-found");
        const current = (
          await tx.query(
            "SELECT revision,source_text FROM hosted_catalog_sources WHERE tenant_id=$1 AND role=$2 AND vendor=$3",
            [tenantId, role, name],
          )
        ).rows[0];
        const oldRevision = current?.revision ?? sourceRevision(null);
        if (oldRevision !== expectedRevision) throw new StoreError("conflict");
        const revision = sourceRevision(body);
        if (current && revision === oldRevision)
          return {
            version: version.toString(),
            revision,
            oldRevision,
            changed: false,
          };
        if (current)
          await tx.query(
            "UPDATE hosted_catalog_sources SET source_text=$4,revision=$5,updated_at=clock_timestamp(),updated_by=$6 WHERE tenant_id=$1 AND role=$2 AND vendor=$3",
            [tenantId, role, name, body, revision, actorId],
          );
        else
          await tx.query(
            "INSERT INTO hosted_catalog_sources(tenant_id,role,vendor,source_text,revision,updated_by) VALUES($1,$2,$3,$4,$5,$6)",
            [tenantId, role, name, body, revision, actorId],
          );
        const next = await bump(tenantId, version);
        await history({
          tenantId,
          version: next,
          action: "write",
          role,
          vendor: name,
          oldRevision: current?.revision ?? null,
          newRevision: revision,
          oldText: current?.source_text ?? null,
          newText: body,
          actorId,
        });
        return { version: next, revision, oldRevision, changed: true };
      },
      /**
       * The projection of one Public/Catalog document (DG-129): its published
       * text becomes the source of its slot, or with `text: null` (the
       * document went to the trash) the slot's source is removed. Unchanged
       * text writes nothing. `actorId` is the person whose approval, write or
       * deletion caused it. Returns `{ version, changed }`; a tenant without
       * a catalog is `unavailable`.
       */
      async project({ tenantId, role, vendor, text: body, actorId }) {
        tx.write();
        uuid(tenantId);
        uuid(actorId);
        const name = key(role, vendor);
        if (body !== null) text(body);
        const version = await lockVersion(tenantId);
        if (version === null) throw new StoreError("unavailable");
        const current = (
          await tx.query(
            "SELECT revision,source_text FROM hosted_catalog_sources WHERE tenant_id=$1 AND role=$2 AND vendor=$3",
            [tenantId, role, name],
          )
        ).rows[0];
        const revision = body === null ? null : sourceRevision(body);
        if (
          (body === null && !current) ||
          (current && revision === current.revision)
        )
          return { version: version.toString(), changed: false };
        if (body === null)
          await tx.query(
            "DELETE FROM hosted_catalog_sources WHERE tenant_id=$1 AND role=$2 AND vendor=$3",
            [tenantId, role, name],
          );
        else if (current)
          await tx.query(
            "UPDATE hosted_catalog_sources SET source_text=$4,revision=$5,updated_at=clock_timestamp(),updated_by=$6 WHERE tenant_id=$1 AND role=$2 AND vendor=$3",
            [tenantId, role, name, body, revision, actorId],
          );
        else
          await tx.query(
            "INSERT INTO hosted_catalog_sources(tenant_id,role,vendor,source_text,revision,updated_by) VALUES($1,$2,$3,$4,$5,$6)",
            [tenantId, role, name, body, revision, actorId],
          );
        const next = await bump(tenantId, version);
        await history({
          tenantId,
          version: next,
          action: body === null ? "remove" : "write",
          role,
          vendor: name,
          oldRevision: current?.revision ?? null,
          newRevision: revision,
          oldText: current?.source_text ?? null,
          newText: body,
          actorId,
        });
        return { version: next, changed: true };
      },
      /**
       * Adds an uploaded image; an existing name is `conflict` (images are never replaced).
       * Returns `{ version, revision }`.
       */
      async addImage({ tenantId, name, mediaType, bytes, actorId }) {
        tx.write();
        uuid(tenantId);
        uuid(actorId);
        const version = await lockVersion(tenantId);
        if (version === null) throw new StoreError("not-found");
        const revision = await insertImage(
          tenantId,
          { name, mediaType, bytes },
          actorId,
        );
        const next = await bump(tenantId, version);
        await history({
          tenantId,
          version: next,
          action: "image",
          role: "image",
          vendor: name,
          newRevision: revision,
          actorId,
        });
        return { version: next, revision };
      },
      /**
       * The change history, newest first. Rows carry `oldText` / `newText` only with
       * `withText: true` (a source can be megabytes).
       */
      async history({ tenantId, limit = 50, withText = false }) {
        uuid(tenantId);
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) bad();
        return (
          await tx.query(
            `SELECT id,version,action,role,vendor,old_revision,new_revision,${withText ? "old_text,new_text," : ""}actor_id,created_at FROM hosted_catalog_history WHERE tenant_id=$1 ORDER BY version DESC,created_at DESC,id DESC LIMIT $2`,
            [tenantId, limit],
          )
        ).rows.map(row);
      },
    },
  };

  async function insertImage(tenantId, image, actorId) {
    const { name, mediaType, bytes } = image ?? {};
    if (
      typeof name !== "string" ||
      !SLUG.test(name) ||
      !MEDIA_TYPES.has(mediaType) ||
      !(bytes instanceof Uint8Array) ||
      bytes.length < 1 ||
      bytes.length > MAX_IMAGE_BYTES
    )
      bad();
    const revision = createHash("sha256").update(bytes).digest("hex");
    const inserted = await tx.query(
      "INSERT INTO hosted_catalog_images(tenant_id,name,media_type,image_bytes,revision,created_by) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (tenant_id,name) DO NOTHING",
      [tenantId, name, mediaType, Buffer.from(bytes), revision, actorId],
    );
    if (inserted.rowCount === 0) throw new StoreError("conflict");
    return revision;
  }
}
