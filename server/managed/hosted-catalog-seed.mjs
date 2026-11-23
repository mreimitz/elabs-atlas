/**
 * Seeds a tenant's hosted catalog from the release catalog (`RELEASE_CATALOG` of the private
 * content engine: `{ vendors, parts, hierarchy }` source texts). The release fills an empty
 * catalog once. Approved, separately receipted corrections upgrade Generic icon fields, import
 * the curated collection's artwork, consolidate the subject hierarchy against its previous
 * defaults, and add the Illustration Primitives folder and the organization pack's entry
 * upgrade (DG-259, `release.entryUpgrade`) to a catalog seeded before they shipped.
 * Custom fields and later edits survive. Concurrent starts serialize in the same transaction.
 *
 * @param {{ transaction: (fn: (tx: any) => Promise<any>) => Promise<any> }} store
 * @param {{ vendors?: object, parts?: object, hierarchy?: string|null, images?: object[], curation?: object|null, entryUpgrade?: { vendor: string, entry: string }|null }} release
 * @param {{ tenantId: string }} options
 * DG-443: a correction whose stored file is past a catalog YAML bound is skipped (see the
 * repository), and DG-445 one whose corrected file would be; `skipped` then lists each one
 * (`{ upgrade, role, vendor, reason }`, `reason` "stored" or "output", never the text) for the
 * startup log, and is absent when nothing was skipped.
 *
 * @returns {Promise<{ seeded: boolean, version: string, skipped?: { upgrade: string, role: string, vendor: string, reason: "stored" | "output" }[] }>}
 */
export function seedCatalogIfEmpty(store, release, { tenantId }) {
  return store.transaction(async (tx) => {
    const result = await tx.hostedCatalog.seed({ tenantId, release });
    const version = await tx.hostedCatalog.upgradeOfficialIcons({
      tenantId,
      release,
    });
    const collectionVersion = await tx.hostedCatalog.upgradeOfficialCollection({
      tenantId,
      release,
    });
    const curatedVersion = await tx.hostedCatalog.upgradeCuratedGeneric({
      tenantId,
      release,
    });
    const primitivesVersion =
      await tx.hostedCatalog.upgradeIllustrationPrimitives({
        tenantId,
        release,
      });
    const entryVersion = await tx.hostedCatalog.upgradeReleaseEntry({
      tenantId,
      release,
    });
    const skipped = tx.hostedCatalog.skippedUpgrades?.() ?? [];
    return {
      ...result,
      ...(skipped.length ? { skipped } : {}),
      version:
        entryVersion ??
        primitivesVersion ??
        curatedVersion ??
        collectionVersion ??
        version ??
        result.version,
    };
  });
}
