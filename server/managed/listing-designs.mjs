/**
 * DG-611-c: the design a folder or document listing shows beside each item, decided for a whole
 * page at once (never one read per item).
 *
 * - `folderDesigns(tx, items, { readsPackage })` sets `design` on each folder DTO of `items`:
 *   `{ packageId, inherited }` from the folder's nearest folder design system (the folder's own
 *   setting, else its nearest ancestor's), `packageId` null when `readsPackage(packageId)` is
 *   false (FolderDesignSystem's rule: `document.read` on the package), `inherited` true when an
 *   ancestor supplies it; null when no folder up the chain names one. One statement for the
 *   page (`folderDesignSystems.nearest`), none when the page's folder read already loaded it
 *   (projects.mjs `profilesAndFolderTags`, RS-28), plus one decision per distinct package.
 * - `documentDesigns(tx, items, { readable, mayRead, tenantId })` sets `design` on each
 *   document DTO of `items` whose kind takes a design (story, document, diagram):
 *   `{ name, chosen }`, `name` the label of the design system its head resolves to (the asset's
 *   own choice, else its nearest folder's system, else the workspace default; design-systems.mjs
 *   `resolvedSystem`, the rule usage counts by), null when that system's current publication is
 *   one `mayRead(publicationId)` refuses or the design belongs to no design system; `chosen`
 *   true when the asset names its own design (theme-resolution.mjs `followsFolder` false). Other
 *   kinds get `design: null`. A fixed number of statements for the page: in a read-only
 *   transaction one (`designRecords.listingReads`: the head texts, the folders' nearest
 *   settings and the design index `loadVisitedIndex` reads, RS-28), else the head texts (one),
 *   the folders' nearest settings (one) and the design index (three); plus one decision per
 *   distinct design publication.
 *
 * Neither changes what the listing holds; a store without folder design systems (a test double,
 * an older schema) leaves the items unchanged.
 */
import { followsFolder } from "../../src/spec/theme-resolution.mjs";
import {
  MAX_DESIGN_PUBLICATIONS,
  RESOLVER_KIND,
  loadVisitedIndex,
  resolveSubject,
  subjectData,
} from "./design-resolution.mjs";
import { resolvedSystem, systemLabel } from "./design-systems.mjs";

/** Stored document kinds whose list items carry a design. */
export const LISTING_DESIGN_KINDS = Object.freeze(["story", "doc", "diagram"]);

const valueOf = (item) =>
  item &&
  typeof item === "object" &&
  item.value &&
  typeof item.value === "object"
    ? item.value
    : item;

/** Memoises an async yes/no per key, so a page decides each key once. */
function once(decide) {
  const seen = new Map();
  return async (key) => {
    if (!seen.has(key)) seen.set(key, Boolean(await decide(key)));
    return seen.get(key);
  };
}

export async function folderDesigns(tx, items, { readsPackage }) {
  const folders = (items ?? []).map(valueOf).filter((f) => f?.id);
  if (!folders.length || typeof tx.folderDesignSystems?.nearest !== "function")
    return;
  const nearest = await tx.folderDesignSystems.nearest(
    folders.map((f) => f.id),
  );
  const reads = once(readsPackage);
  for (const folder of folders) {
    const found = nearest.get(folder.id);
    folder.design = found
      ? {
          packageId: (await reads(found.packageId)) ? found.packageId : null,
          inherited: found.folderId !== folder.id,
        }
      : null;
  }
}

export async function documentDesigns(
  tx,
  items,
  {
    readable,
    mayRead,
    tenantId,
    // The design index and the resolver; a unit test passes stubs.
    load = loadVisitedIndex,
    resolve = resolveSubject,
  },
) {
  const documents = (items ?? []).map(valueOf).filter((d) => d?.id);
  if (
    !documents.length ||
    typeof tx.folderDesignSystems?.nearest !== "function" ||
    typeof tx.designRecords?.revisionTexts !== "function"
  )
    return;
  const content = documents.filter(
    (d) =>
      LISTING_DESIGN_KINDS.includes(d.kind) &&
      typeof d.headRevisionId === "string",
  );
  for (const d of documents) d.design = null;
  if (!content.length) return;
  const heads = content.map((d) => d.headRevisionId);
  const folderIds = [
    ...new Set(content.map((d) => d.folderId).filter(Boolean)),
  ];
  // RS-28: in a read transaction one statement loads the head texts, the folders' nearest
  // settings and the design index together; the reads below then send none of their own.
  const together =
    typeof tx.designRecords.listingReads === "function"
      ? await tx.designRecords.listingReads({
          revisionIds: [...new Set(heads)],
          folderIds,
          limit: MAX_DESIGN_PUBLICATIONS,
          tenantId: tenantId ?? null,
        })
      : null;
  const texts =
    together?.texts ?? (await tx.designRecords.revisionTexts(heads));
  const nearest = await tx.folderDesignSystems.nearest(folderIds);
  const subjects = content.map((d) => {
    const found = nearest.get(d.folderId);
    return {
      kind: d.kind,
      data: subjectData(d.kind, texts.get(d.headRevisionId)),
      records: null,
      publicationId: d.publicationId ?? null,
      documentId: d.id,
      folder: found
        ? { folderId: found.folderId, packageId: found.packageId }
        : null,
    };
  });
  const loaded = await load(tx, { readable, tenantId, subjects });
  const systemOf = resolvedSystem({ packages: loaded.packages ?? [] });
  const reads = once(mayRead);
  for (let at = 0; at < content.length; at += 1) {
    const subject = subjects[at];
    const resolution = await resolve(subject, loaded, { view: "live" });
    const system = resolution ? systemOf(resolution) : null;
    content[at].design = {
      name:
        system === null
          ? null
          : system.entry === null
            ? systemLabel(null)
            : (await reads(system.entry.publicationId))
              ? systemLabel(system.entry)
              : null,
      chosen: !followsFolder(RESOLVER_KIND[subject.kind], subject.data),
    };
  }
}
