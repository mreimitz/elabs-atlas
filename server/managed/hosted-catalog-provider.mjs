/**
 * The current hosted catalog as the validation adapter's built-in base (DG-108):
 * `createCatalogCompatibility({ currentCatalog })` asks for `{ vendors, parts, hierarchy,
 * version }` and gets the tenant's database catalog, or null before the catalog is seeded (the
 * adapter then uses the engine's release catalog).
 *
 * The version is re-read at most every `checkMs` (default 2 s; concurrent callers share one
 * query), and the sources are re-read only when it changed. A write made through this process
 * calls `invalidate()`, so its own next request sees it at once; another server instance's write
 * is seen within `checkMs`. A read failure is not cached: the error reaches the caller, which
 * fails closed.
 */
export function createHostedCatalogProvider({
  store,
  tenantId,
  checkMs = 2000,
  clock = Date.now,
}) {
  let cached = null; // { version, value }
  let checkedAt = -Infinity;
  let pending = null;
  let generation = 0;
  async function refresh() {
    const version = await store.read((tx) =>
      tx.hostedCatalog.version({ tenantId }),
    );
    if (version === null) {
      cached = null;
      return null;
    }
    if (cached?.version !== version) {
      const stored = await store.read((tx) =>
        tx.hostedCatalog.read({ tenantId }),
      );
      if (stored === null) {
        cached = null;
        return null;
      }
      const texts = (role) =>
        Object.fromEntries(
          stored.sources
            .filter((source) => source.role === role)
            .map((source) => [source.vendor, source.text]),
        );
      cached = {
        // The version the sources were read at (a write between the two reads is picked up next time).
        version: stored.version,
        value: Object.freeze({
          vendors: Object.freeze(texts("vendor")),
          parts: Object.freeze(texts("parts")),
          hierarchy:
            stored.sources.find((source) => source.role === "hierarchy")
              ?.text ?? null,
          version: stored.version,
        }),
      };
    }
    return cached.value;
  }
  const provider = async () => {
    if (clock() - checkedAt < checkMs) return cached?.value ?? null;
    if (pending) return pending;
    const started = generation;
    const run = refresh()
      .then((value) => {
        // A write that landed while this read ran invalidated it: check again next time.
        if (started === generation) checkedAt = clock();
        return value;
      })
      .finally(() => {
        if (pending === run) pending = null;
      });
    pending = run;
    return run;
  };
  provider.invalidate = () => {
    generation++;
    checkedAt = -Infinity;
    pending = null;
  };
  return provider;
}
