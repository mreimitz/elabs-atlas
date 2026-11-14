import {
  catalogLookupOf,
  type CatalogLookup,
} from "../spec/dialect/catalog-refs";
import { catalogNameOf } from "../spec/dialect/ids";
import type { ComponentFiles } from "../spec/compose/resolver";
import { refFileOf } from "../spec/dialect/ids";
import type { ComponentSource, RenderSnapshot } from "./guards";
import {
  unavailableCatalogEntry,
  unavailableComponentText,
} from "./asset-access";

/**
 * The compiler's component file map for a managed render snapshot: each pinned component text
 * under the workspace path the compiler asks for. A component the snapshot lacks stays absent,
 * so the compiler keeps its "unavailable" diagnostic. DG-110 step 5: a component whose own
 * document the reader may open keeps the snapshot's `source` on its entry, which is how "Open
 * diagram" (`componentDocumentPath`) learns the hosted document; without one it is not offered.
 */
export function snapshotComponentFiles(
  snapshot:
    | (Pick<RenderSnapshot, "components"> &
        Partial<Pick<RenderSnapshot, "unavailable">>)
    | null
    | undefined,
): ComponentFiles {
  const files = new Map<
    string,
    { text: string; mtime: number; source?: ComponentSource }
  >();
  for (const component of snapshot?.components ?? []) {
    const path = refFileOf(component.reference);
    if (!path) continue;
    files.set(
      path,
      component.source
        ? { text: component.yaml, mtime: 0, source: component.source }
        : { text: component.yaml, mtime: 0 },
    );
  }
  // DG-301: a part the reader cannot read is drawn as "Not available to you", never missing.
  for (const mark of snapshot?.unavailable ?? []) {
    if (mark.part !== "component") continue;
    const path = refFileOf(mark.reference);
    if (path && !files.has(path))
      files.set(path, { text: unavailableComponentText(), mtime: 0 });
  }
  return files;
}

/** Only frozen metadata may resolve a managed revision, including aliases requested at save. */
export function snapshotCatalog(
  snapshot:
    | (Pick<RenderSnapshot, "catalog"> &
        Partial<Pick<RenderSnapshot, "unavailable">>)
    | null
    | undefined,
): CatalogLookup {
  const entries = snapshot?.catalog ?? [];
  const lookup = new Map(
    catalogLookupOf(entries.map((item) => item.catalogEntry)),
  );
  for (const item of entries) {
    for (const reference of [item.reference, ...item.requestedReferences]) {
      const name = catalogNameOf(reference);
      if (name) lookup.set(name, item.catalogEntry);
    }
  }
  // DG-301: a catalog part the reader cannot read is drawn as "Not available to you".
  for (const mark of snapshot?.unavailable ?? []) {
    if (mark.part !== "catalog") continue;
    const entry = unavailableCatalogEntry(mark.reference);
    if (entry && !lookup.has(entry.name)) lookup.set(entry.name, entry);
  }
  return lookup;
}
