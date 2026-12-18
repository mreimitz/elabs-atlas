import technical from "./profiles/atlas-clean.yaml?raw";
import visual from "./profiles/marketecture.yaml?raw";
import { loadProfiles } from "./load-profiles";
import { profilesWithLook } from "./theme-look";
import { dialectStyle } from "../themes/base-theme-data.mjs";
import { layerMap } from "../spec/pack-layering.mjs";
import {
  ACTIVE_DIALECT_ALIASES,
  styleSpelling,
  type DialectAliases,
} from "../spec/dialect/aliases";

/** The base profiles' texts by canonical id (`CANONICAL_PROFILES`, resolve-style.ts). */
export const BASE_PROFILE_SOURCES: Readonly<Record<string, string>> =
  Object.freeze({ "atlas-clean": technical, marketecture: visual });

/**
 * DG-354 — the bundled profile texts by the id the active pack stores (`styleSpelling`): the
 * base profiles, each replaced by the pack's own file when it names one (`dialect.profiles`, by
 * canonical id; its `profile:` field is the pack's spelling). A base profile the pack spells
 * otherwise without shipping a file of its own is the base text under the spelled id.
 */
export function builtinProfileSources(
  packProfiles: Readonly<Record<string, string>> = dialectStyle.profiles,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): Map<string, string> {
  const layered = layerMap(BASE_PROFILE_SOURCES, packProfiles);
  return new Map(
    Object.entries(layered).map(([canonical, text]) => {
      const id = styleSpelling(canonical, aliases);
      return [
        id,
        id === canonical || Object.hasOwn(packProfiles, canonical)
          ? text
          : text.replace(/^profile: .*$/m, `profile: ${id}`),
      ];
    }),
  );
}

const loaded = loadProfiles(builtinProfileSources());
if (loaded.issues.length)
  throw new Error(
    `Invalid bundled styles: ${loaded.issues.map((issue) => issue.message).join(" ")}`,
  );
/**
 * DG-550: the shipped profiles carry the base package's diagram look (`dialectStyle.look`, what
 * an edition's own profiles draw differently from the base ones), so a theme's look merges over
 * the edition's. The pack's files draw the same values; the pack check
 * (scripts/tests/theme-diagram-look.test.mjs) proves the base profiles plus that look alone give
 * the edition's look.
 */
export const BUILTIN_PROFILES = profilesWithLook(
  loaded.profiles,
  dialectStyle.look,
);
