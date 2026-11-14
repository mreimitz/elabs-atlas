import { StoreError } from "./store-errors.mjs";

/**
 * DG-319: the one normalisation of a tag (owner design "Tags everywhere",
 * 2026-11-07). A tag is free text: trimmed, every run of whitespace (and every
 * control or bidirectional-override character) one space, Unicode NFC, 1 to
 * TAG_MAX_LENGTH characters (code points, as PostgreSQL's char_length counts
 * them). Two tags are the same when their keys (lower case) are equal; an item
 * keeps the first spelling. Tag text is user data: it is stored and shown as
 * plain text and never interpreted.
 */
export const TAG_MAX_LENGTH = 40;
/** Tags on one document or folder. */
export const TAG_MAX_COUNT = 32;
/** Suggestions in one answer. */
export const TAG_SUGGESTION_LIMIT = 20;

const SPACE_LIKE =
  // Controls (C0, DEL, C1), line/paragraph separators, bidi embeddings,
  // overrides and isolates, and every whitespace character.
  // eslint-disable-next-line no-control-regex -- control characters become a space on purpose.
  /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069\s]+/gu;

/** The normalised label of `raw`, or null when nothing (or too much) is left. */
export function normalizeTag(raw) {
  if (typeof raw !== "string") return null;
  const label = raw
    .toWellFormed()
    .normalize("NFC")
    .replace(SPACE_LIKE, " ")
    .trim();
  if (!label || [...label].length > TAG_MAX_LENGTH) return null;
  return label;
}

/** The case-insensitive identity of a normalised label. */
export const tagKey = (label) => label.toLowerCase();

/**
 * A request's list of tags as stored: each normalised, the first spelling of
 * a key kept, in order. Anything that is not a string, a tag that normalises
 * to nothing or is too long, or more than TAG_MAX_COUNT distinct tags is
 * `invalid-input` (nothing is silently dropped).
 */
export function normalizeTagList(list) {
  if (!Array.isArray(list) || list.length > TAG_MAX_COUNT * 4)
    throw new StoreError("invalid-input");
  const out = [],
    seen = new Set();
  for (const raw of list) {
    const label = normalizeTag(raw);
    if (label === null) throw new StoreError("invalid-input");
    const key = tagKey(label);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  if (out.length > TAG_MAX_COUNT) throw new StoreError("invalid-input");
  return out;
}

/**
 * A change request `{tags}` (replace) or `{add?, remove?}` applied to
 * `current` (stored labels, in order). `remove` matches keys; `add` appends
 * the tags not yet present. Returns the new list, validated as above.
 */
export function applyTagChange(current, input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new StoreError("invalid-input");
  const keys = Object.keys(input);
  if (keys.includes("tags")) {
    if (keys.length !== 1) throw new StoreError("invalid-input");
    return normalizeTagList(input.tags);
  }
  if (!keys.length || keys.some((k) => k !== "add" && k !== "remove"))
    throw new StoreError("invalid-input");
  const removed = new Set(
    input.remove === undefined
      ? []
      : normalizeTagList(input.remove).map(tagKey),
  );
  const added = input.add === undefined ? [] : normalizeTagList(input.add);
  const kept = current.filter((label) => !removed.has(tagKey(label)));
  return normalizeTagList([...kept, ...added]);
}

/**
 * The `tag:` terms of a search query: `tag:word` or `tag:"two words"`
 * (case-insensitive `tag:`). Returns `{ tags, rest }`: the normalised tags (at
 * most 8, else `invalid-input`) and the query without them.
 */
export const SEARCH_TAG_TERMS = 8;
export function searchTagTerms(query) {
  const tags = [];
  const rest = String(query)
    .replace(/(^|\s)tag:(?:"([^"]*)"|(\S+))/giu, (_, lead, quoted, bare) => {
      const label = normalizeTag(quoted ?? bare);
      if (label === null) throw new StoreError("invalid-input");
      if (!tags.some((t) => tagKey(t) === tagKey(label))) tags.push(label);
      return lead;
    })
    .trim();
  if (tags.length > SEARCH_TAG_TERMS) throw new StoreError("invalid-input");
  return { tags, rest };
}

/**
 * The valid `tags` of a project file's YAML profile, normalised, distinct by
 * key, at most TAG_MAX_COUNT (the startup adoption and, until it has run, a
 * project card). Invalid entries are skipped, not refused: the file is data.
 */
export function profileTags(profile) {
  if (!Array.isArray(profile?.tags)) return [];
  const out = [],
    seen = new Set();
  for (const raw of profile.tags) {
    const label = normalizeTag(raw);
    if (label === null || seen.has(tagKey(label))) continue;
    seen.add(tagKey(label));
    out.push(label);
  }
  return out.slice(0, TAG_MAX_COUNT);
}

/** The lower-cased key a suggestion query matches (empty or absent: any). */
export function suggestionKey(query) {
  if (query === undefined || query === null) return "";
  if (typeof query !== "string" || query.length > 200)
    throw new StoreError("invalid-input");
  return tagKey(query.trim().replace(/\s+/gu, " "));
}
