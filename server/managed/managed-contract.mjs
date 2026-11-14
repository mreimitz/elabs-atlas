/**
 * DG-354: the hosted API contract (schema/managed-api.v1.json) with the active organization
 * pack's values filled in. The contract names no organization: a value that only the pack
 * knows (the stored colour scheme names) is written as the OpenAPI extension
 * `"x-atlas-pack-values": "<vocabulary>"`, and the server replaces it, in place, with
 * `"enum": [<the pack's values>]` before any validator is compiled. With a pack the schema is
 * therefore exactly the enumeration it was before, key order included, so request checks,
 * projections and MCP tool schemas refuse the same values as when the list was written out.
 *
 * Vocabularies (docs/managed-platform-contract.md, "Organization pack values"):
 * - `theme.schemes`: the pack's `theme.schemes.light` then `theme.schemes.dark`.
 * - `style.profiles`: `atlas-clean`, then the visual profile in the pack's spelling.
 * - `style.visualChoices`: `inherit`, then the visual profile in the pack's spelling.
 */
import rawContract from "../../schema/managed-api.v1.json" with { type: "json" };
import {
  styleProfiles,
  styleVisualChoices,
  themeSchemes,
} from "./organization.mjs";

/** The extension keyword a pack-supplied enumeration is written as. */
export const PACK_VALUES_KEYWORD = "x-atlas-pack-values";

/** The vocabularies the contract may name, from the active pack. */
export const PACK_VOCABULARIES = Object.freeze({
  "theme.schemes": themeSchemes,
  "style.profiles": styleProfiles,
  "style.visualChoices": styleVisualChoices,
});

/**
 * A deep copy of `value` with every `x-atlas-pack-values` keyword replaced, at the same
 * position, by `enum` holding that vocabulary's values. An unknown vocabulary, or one with no
 * values, throws: a contract that asks for values the server cannot supply never starts.
 */
export function resolvePackValues(value, vocabularies = PACK_VOCABULARIES) {
  if (Array.isArray(value))
    return value.map((item) => resolvePackValues(item, vocabularies));
  if (value === null || typeof value !== "object") return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (key !== PACK_VALUES_KEYWORD) {
      out[key] = resolvePackValues(item, vocabularies);
      continue;
    }
    const values =
      typeof item === "string" && Object.hasOwn(vocabularies, item)
        ? vocabularies[item]
        : undefined;
    if (!Array.isArray(values) || values.length === 0)
      throw new Error(
        `The managed contract names the pack vocabulary ${JSON.stringify(item)}, which the server does not supply.`,
      );
    out.enum = [...values];
  }
  return out;
}

/** The contract with the active pack's values (see above). */
const managedContract = resolvePackValues(rawContract);
export default managedContract;
