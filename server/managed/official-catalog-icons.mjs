import { isAlias, isMap, isScalar, parseDocument } from "yaml";
import { curationRules } from "./curated-generic-catalog.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * Only icon fields of the curated collection's vendor that name its icon set (the release's pack
 * curation, DG-347) are eligible for this one approved replacement.
 */
export function officialGenericIcons(release) {
  const rules = curationRules(release?.curation);
  if (!rules) return null;
  const source = release?.parts?.[rules.vendor];
  if (typeof source !== "string") return null;
  const set = `${rules.iconSet}/`;
  const doc = parseDocument(source);
  if (doc.errors.length || !isMap(doc.contents))
    throw new StoreError("invalid-input");
  const icons = new Map();
  for (const pair of doc.contents.items) {
    const icon = isMap(pair.value) && pair.value.get("icon");
    if (
      isScalar(pair.key) &&
      typeof pair.key.value === "string" &&
      typeof icon === "string" &&
      icon.startsWith(set) &&
      /^[a-z0-9][a-z0-9-]*$/.test(icon.slice(set.length))
    )
      icons.set(pair.key.value, icon);
  }
  return icons.size ? icons : null;
}

/** Patch icon tokens only, retaining custom entries, fields, comments and source bytes. */
export function replaceGenericIcons(source, icons) {
  const doc = parseDocument(source);
  if (doc.errors.length || !isMap(doc.contents))
    throw new StoreError("invalid-input");
  const edits = [];
  for (const pair of doc.contents.items) {
    const icon = isScalar(pair.key) && icons.get(pair.key.value);
    if (!icon) continue;
    if (!isMap(pair.value)) throw new StoreError("invalid-input");
    const value = pair.value.get("icon", true);
    if (value?.value === icon) continue;
    // Changing an anchor could silently change unrelated custom aliases. Refuse
    // that exceptional source rather than changing anything outside this entry.
    if (
      pair.value.anchor ||
      value?.anchor ||
      (value && !isScalar(value) && !isAlias(value))
    )
      throw new StoreError("invalid-input");
    if (value?.range) {
      const [start, end] = value.range;
      const newline = source.slice(start, end).endsWith("\n") ? "\n" : "";
      edits.push({ start, end, text: `${icon}${newline}` });
    } else if (pair.value.flow) {
      const start = pair.value.range[0] + 1;
      edits.push({
        start,
        end: start,
        text: `icon: ${icon}${pair.value.items.length ? ", " : ""}`,
      });
    } else {
      const first = pair.value.items[0]?.key?.range?.[0];
      if (first === undefined) throw new StoreError("invalid-input");
      const start = source.lastIndexOf("\n", first - 1) + 1;
      const indent = source.slice(start, first);
      if (!/^ *$/.test(indent)) throw new StoreError("invalid-input");
      edits.push({ start, end: start, text: `${indent}icon: ${icon}\n` });
    }
  }
  let next = source;
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start))
    next = next.slice(0, start) + text + next.slice(end);
  if (parseDocument(next).errors.length) throw new StoreError("invalid-input");
  return next;
}
