/** Shared, pure catalog hierarchy contract. Icon identities are independent of reference paths. */
/**
 * The freely licensed base line icons (`lucide/<name>`, ISC; THIRD_PARTY_ICONS.md), the reserved
 * vendor no catalog root may take: one name every caller shares. A document's callout and
 * feature blocks take them under a pack without an illustration icon set (owner decision
 * 2026-11-14, DG-356); a story design that declares this set draws them as slide icons under
 * every pack (DG-357). Here, in the pure hierarchy helper, because the server modules, the local
 * MCP copy of `server/` and the app all import this file.
 */
export const BASE_LINE_ICON_SET = "lucide";
export const EMPTY_HIERARCHY = { version: 1, folders: {}, entries: {} };
const segment = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function validCatalogPath(value) {
  return (
    typeof value === "string" &&
    value.length <= 512 &&
    value.split("/").length <= 9 &&
    value.split("/").every((p) => segment.test(p))
  );
}
const LABEL_LIMIT = 80;
function validLabel(label) {
  return (
    typeof label === "string" &&
    !!label.trim() &&
    label.length <= LABEL_LIMIT &&
    !label.includes("/") &&
    !label.includes("\\") &&
    ![...label].some((char) => char.charCodeAt(0) < 32)
  );
}
/**
 * Optional display layout. `roots` orders the top-level catalog folders; a root marked
 * `group: true` names no vendor and holds every vendor not listed as a root. `labels` gives
 * vendor roots a display name. Neither changes a reference path (`catalog/<vendor>/…`).
 */
function validateLayout(value) {
  if (value.roots !== undefined) {
    if (!Array.isArray(value.roots) || value.roots.length > 64)
      throw new Error("Invalid catalog roots.");
    const seen = new Set();
    let groups = 0;
    for (const root of value.roots) {
      if (
        !root ||
        typeof root !== "object" ||
        !segment.test(root.id) ||
        root.id === "lucide" ||
        seen.has(root.id) ||
        (root.label !== undefined && !validLabel(root.label)) ||
        (root.group !== undefined && typeof root.group !== "boolean")
      )
        throw new Error(`Invalid catalog root: ${root?.id ?? "?"}`);
      seen.add(root.id);
      if (root.group) groups += 1;
    }
    if (groups > 1) throw new Error("Only one catalog root may group vendors.");
  }
  if (value.labels !== undefined) {
    if (
      !value.labels ||
      typeof value.labels !== "object" ||
      Array.isArray(value.labels)
    )
      throw new Error("Invalid catalog labels.");
    for (const [id, label] of Object.entries(value.labels))
      if (!segment.test(id) || !validLabel(label))
        throw new Error(`Invalid catalog label: ${id}`);
  }
}
export function validateHierarchy(value) {
  if (
    !value ||
    value.version !== 1 ||
    !value.folders ||
    typeof value.folders !== "object" ||
    typeof value.entries !== "object" ||
    !value.entries ||
    Array.isArray(value.folders) ||
    Array.isArray(value.entries)
  )
    throw new Error("Invalid catalog folder document.");
  for (const [path, label] of Object.entries(value.folders)) {
    const parts = path.split("/");
    if (
      !validCatalogPath(path) ||
      parts.length < 2 ||
      parts.length > 8 ||
      parts[0] === "lucide" ||
      !validLabel(label)
    )
      throw new Error(`Invalid catalog folder: ${path}`);
    if (
      parts.length > 2 &&
      !Object.hasOwn(value.folders, parts.slice(0, -1).join("/"))
    )
      throw new Error(`Missing parent folder: ${path}`);
  }
  for (const [name, folder] of Object.entries(value.entries)) {
    if (
      !validCatalogPath(name) ||
      name.split("/").length !== 2 ||
      !Object.hasOwn(value.folders, folder) ||
      name.split("/")[0] !== folder.split("/")[0]
    )
      throw new Error(`Invalid catalog placement: ${name}`);
    const full = `${folder}/${name.split("/")[1]}`;
    if (!validCatalogPath(full) || Object.hasOwn(value.folders, full))
      throw new Error(`Catalog entry conflicts with folder: ${full}`);
  }
  validateLayout(value);
  return value;
}
/**
 * The top-level catalog folders in display order: listed vendor roots first, then the group
 * root (holding every other vendor), then any vendor left over when no group root exists.
 * A group root whose id is also a vendor is shown as that vendor.
 */
export function catalogRoots(hierarchy, vendors) {
  const known = new Set(vendors);
  const labels = hierarchy.labels ?? {};
  const roots = hierarchy.roots ?? [];
  const listed = new Set(roots.map((root) => root.id));
  const vendorRoot = (id, label) => ({
    id,
    label: label ?? labels[id] ?? id,
    vendors: [id],
    group: false,
  });
  const rest = [...known]
    .filter((id) => !listed.has(id))
    .sort((a, b) => (labels[a] ?? a).localeCompare(labels[b] ?? b));
  const out = [];
  let grouped = false;
  for (const root of roots) {
    if (root.group && !known.has(root.id)) {
      grouped = true;
      out.push({
        id: root.id,
        label: root.label ?? root.id,
        vendors: rest,
        group: true,
      });
    } else if (known.has(root.id)) out.push(vendorRoot(root.id, root.label));
  }
  if (!grouped) out.push(...rest.map((id) => vendorRoot(id)));
  return out;
}
export function applyHierarchy(entries, hierarchy) {
  validateHierarchy(hierarchy);
  return entries.map((entry) => {
    const folder = hierarchy.entries[entry.name];
    return folder
      ? {
          ...entry,
          legacyName: entry.name,
          folder,
          name: `${folder}/${entry.slug}`,
        }
      : entry;
  });
}

/** Names accepted by references; slash-bearing aliases retain moved/merged catalog IDs. */
export function catalogEntryNames(entry) {
  return [
    ...new Set(
      [
        entry.name,
        entry.legacyName,
        ...(entry.aliases ?? []).filter(
          (alias) => validCatalogPath(alias) && alias.includes("/"),
        ),
      ].filter((name) => typeof name === "string"),
    ),
  ];
}
