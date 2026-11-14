// The layering rule of the organization pack (docs/organization-pack.md): base content always
// loads; a pack adds entries and overrides entries by id; it never removes one. Pure, no imports,
// shared by the server, the build and the browser.

/** A pack entry that breaks the layering rule. `message` names the id and the field. */
export class PackLayerError extends Error {
  constructor(message, { id = null, field = null } = {}) {
    super(message);
    this.name = "PackLayerError";
    this.code = "pack-layer-invalid";
    this.id = id;
    this.field = field;
  }
}

const isRecord = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function indexById(entries, key, side) {
  if (!Array.isArray(entries))
    throw new PackLayerError(`${side} entries must be an array`);
  const byId = new Map();
  for (const entry of entries) {
    if (!isRecord(entry))
      throw new PackLayerError(`${side} entry must be an object`);
    const id = entry[key];
    if (typeof id !== "string" || !id)
      throw new PackLayerError(`${side} entry has no ${key}`, { field: key });
    if (byId.has(id))
      throw new PackLayerError(`${side} ${key} "${id}" appears twice`, { id });
    byId.set(id, entry);
  }
  return byId;
}

/**
 * Layers pack entries over base entries by id. Every base entry stays, in base order; a pack
 * entry with a base id is merged over it (shallow: the pack's fields replace the base's); a pack
 * entry with a new id is appended in pack order. With `overridable`, a pack may change only those
 * fields of a base entry, and any other field it sets throws. Inputs are never modified.
 *
 * @param {readonly object[]} base
 * @param {readonly object[]} pack
 * @param {{ key?: string, overridable?: readonly string[] }} [options]
 * @returns {object[]}
 */
export function layerById(base, pack = [], { key = "id", overridable } = {}) {
  const baseById = indexById(base, key, "base");
  const packById = indexById(pack, key, "pack");
  const allowed = overridable ? new Set([key, ...overridable]) : null;
  const result = base.map((entry) => {
    const override = packById.get(entry[key]);
    if (!override) return { ...entry };
    if (allowed)
      for (const field of Object.keys(override))
        if (!allowed.has(field))
          throw new PackLayerError(
            `pack entry "${entry[key]}" may not override "${field}" of a base entry (allowed: ${[...overridable].join(", ") || "none"})`,
            { id: entry[key], field },
          );
    return { ...entry, ...override };
  });
  for (const entry of pack)
    if (!baseById.has(entry[key])) result.push({ ...entry });
  return result;
}

/**
 * Layers a flat pack map over a base map (wording, alias tables): every base key stays, a pack
 * key replaces the base value or adds a key. Inputs are never modified.
 *
 * @template T
 * @param {Readonly<Record<string, T>>} base
 * @param {Readonly<Record<string, T>>} [pack]
 * @returns {Record<string, T>}
 */
export function layerMap(base, pack = {}) {
  if (!isRecord(base)) throw new PackLayerError("base map must be an object");
  if (!isRecord(pack)) throw new PackLayerError("pack map must be an object");
  return { ...base, ...pack };
}
