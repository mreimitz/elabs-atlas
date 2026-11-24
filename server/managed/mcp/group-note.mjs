/**
 * The group note of a served text (DG-343, milestone "Core finishes the
 * flow"): a guide section or prompt that names a tool outside the core group
 * says in which group each such tool is, and that one `tools_enable` save and
 * one reconnect list them. Derived from the text and the tool registry, so a
 * tool added to another group is named with its group without anyone
 * remembering to write it.
 */

/** Tool-shaped words: lower case with at least one underscore. */
const TOOL_WORD = /\b[a-z]+(?:_[a-z]+)+\b/g;

/**
 * DG-343: a facade's bare name where a text calls it: the word before
 * "verb" ("story (verb write)", "design, verb draft", "find with verb
 * catalog", 'guide {verb: "start"}', quoted or not).
 */
const FACADE_CALL =
  /\b([a-z]+)\b(?=\s*(?:\(|,|\bwith\b)?\s*\{?\s*(?:\\?")?verbs?\b)/g;

/** Every tool-shaped word and facade call a text names, once each. */
export function namedToolWords(text) {
  return new Set([
    ...(text.match(TOOL_WORD) ?? []),
    ...[...text.matchAll(FACADE_CALL)].map((match) => match[1]),
  ]);
}

/**
 * The note for `text`, or null when it names no tool outside core.
 * `groupOfName(name)` is the tool's group, undefined for a word that is no
 * tool. `lead` is prepended (the guide's own sentence).
 */
export function groupNote(text, groupOfName) {
  const byGroup = new Map();
  for (const name of namedToolWords(text)) {
    const group = groupOfName(name);
    if (group === undefined || group === "core") continue;
    byGroup.set(group, [...(byGroup.get(group) ?? []), name]);
  }
  if (byGroup.size === 0) return null;
  const parts = [...byGroup].map(
    ([group, names]) => `${group} group: ${names.sort().join(", ")}`,
  );
  return `Tools outside core named here are out of reach until their group is listed (one tools_enable save, then one reconnect). ${parts.join("; ")}.`;
}
