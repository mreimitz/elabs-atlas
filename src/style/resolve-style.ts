import {
  STYLE_CANVASES,
  type ResolvedStyle,
  type StyleIssue,
  type StyleLens,
  type StyleProfile,
  type StyleProvenance,
  type StyleSelection,
  type ThemeBinding,
  type WorkspaceStyleConfig,
} from "./types";
import { dialectStyle } from "../themes/base-theme-data.mjs";
import {
  ACTIVE_DIALECT_ALIASES,
  canonicalStyle,
  styleSpelling,
  type DialectAliases,
} from "../spec/dialect/aliases";

/** DG-354: each lens's built-in profile by canonical id; the pack may spell an id otherwise. */
export const CANONICAL_PROFILES: Readonly<Record<StyleLens, string>> =
  Object.freeze({ technical: "atlas-clean", visual: "marketecture" });

/** The family of a theme outside the pack's theme family: no hero. */
export const NEUTRAL_THEME_FAMILY = "neutral";

/** The pack's theme family (`dialect.themeFamily`): `{ name, hero? }`, or null. */
export type ThemeFamily = { readonly name: string; readonly hero?: string };
const ACTIVE_THEME_FAMILY: ThemeFamily | null = dialectStyle.themeFamily;

/** The built-in profile id of `lens` as the pack stores it. */
export function defaultProfileId(
  lens: StyleLens,
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
): string {
  return styleSpelling(CANONICAL_PROFILES[lens], aliases);
}

/** Whether `themeName` is the pack's theme family: its name, or its name and `-…` (any case). */
export function inThemeFamily(
  themeName: string,
  family: ThemeFamily | null = ACTIVE_THEME_FAMILY,
): boolean {
  if (!family) return false;
  const name = themeName.toLowerCase();
  return name === family.name || name.startsWith(`${family.name}-`);
}

export function themeBindingFor(
  themeName: string,
  family: ThemeFamily | null = ACTIVE_THEME_FAMILY,
): ThemeBinding {
  const own = inThemeFamily(themeName, family);
  return {
    family: own ? family!.name : NEUTRAL_THEME_FAMILY,
    hero: own ? (family!.hero ?? null) : null,
    profiles: {
      technical: defaultProfileId("technical"),
      visual: defaultProfileId("visual"),
    },
    // A lens changes abstraction, never the application's chosen light/dark theme.
    followTheme: true,
  };
}
/**
 * Issues of a style selection. A lens takes `inherit` or its built-in profile, written as the
 * pack spells it or by its canonical id (`aliases.styles`); the message names the pack's spelling.
 * DG-416: a diagram's selection also takes `canvas` (`default` or `dark`; DG-468 `none`); `lensesOnly` (the
 * workspace `styles:`) refuses it as an unknown lens, as before.
 */
export function selectionIssues(
  value: unknown,
  path: readonly (string | number)[] = [],
  aliases: DialectAliases = ACTIVE_DIALECT_ALIASES,
  options: { lensesOnly?: boolean } = {},
): StyleIssue[] {
  const issue = (suffix: string[], message: string): StyleIssue => ({
    code: "style-selection",
    path: [...path, ...suffix],
    message,
  });
  if (!value || typeof value !== "object" || Array.isArray(value))
    return [issue([], "Style selection must be an object.")];
  return Object.entries(value).flatMap(([key, value]) =>
    key === "canvas" && !options.lensesOnly
      ? (STYLE_CANVASES as readonly unknown[]).includes(value)
        ? []
        : [
            issue(
              [key],
              `Use ${STYLE_CANVASES.slice(0, -1).join(", ")} or ${STYLE_CANVASES.at(-1)} for the canvas.`,
            ),
          ]
      : !Object.hasOwn(CANONICAL_PROFILES, key)
        ? [issue([key], "Unknown style lens.")]
        : value !== "inherit" &&
            (typeof value !== "string" ||
              canonicalStyle(value, aliases) !==
                CANONICAL_PROFILES[key as StyleLens])
          ? [
              issue(
                [key],
                `Use inherit or ${defaultProfileId(key as StyleLens, aliases)} for this lens.`,
              ),
            ]
          : [],
  );
}
export function resolveStyle(context: {
  theme: ThemeBinding;
  workspace?: WorkspaceStyleConfig;
  diagram?: StyleSelection;
  profiles: ReadonlyMap<string, StyleProfile>;
}): ResolvedStyle {
  const { theme, workspace, diagram, profiles } = context;
  const issues: StyleIssue[] = [];
  if (workspace?.styles)
    issues.push(
      ...selectionIssues(
        workspace.styles,
        ["workspace", "styles"],
        ACTIVE_DIALECT_ALIASES,
        { lensesOnly: true },
      ),
    );
  if (diagram) issues.push(...selectionIssues(diagram, ["style"]));
  const provenance = {} as Record<StyleLens, StyleProvenance>;
  const resolve = (lens: StyleLens): StyleProfile => {
    let id = theme.profiles[lens];
    let level: StyleProvenance["level"] = "theme";
    const inherited: string[] = [];
    for (const [source, selection] of [
      ["workspace", workspace?.styles],
      ["diagram", diagram],
    ] as const) {
      const next = selection?.[lens];
      if (!next || next === "inherit") {
        inherited.push(source);
        continue;
      }
      if (selectionIssues({ [lens]: next }).length) continue;
      // DG-354: the canonical id and the pack's spelling select the same profile.
      id = defaultProfileId(lens);
      level = source;
    }
    let profile = profiles.get(id);
    if (!profile || profile.lens !== lens) {
      issues.push({
        code: "style-profile-missing",
        path: [level, lens],
        message: `Profile “${id}” is unavailable for ${lens}.`,
      });
      id = defaultProfileId(lens);
      profile = profiles.get(id);
    }
    if (!profile || profile.lens !== lens)
      throw new Error(
        `Required built-in style profile “${id}” is unavailable.`,
      );
    provenance[lens] = { level, profile: id, theme: theme.family, inherited };
    return theme.followTheme && lens === "visual"
      ? { ...profile, ground: { ...profile.ground, followTheme: true } }
      : profile;
  };
  return {
    technical: resolve("technical"),
    visual: resolve("visual"),
    // DG-416: a property of the diagram, never of the workspace or the app's light/dark mode.
    ...(diagram?.canvas === "dark" && { canvas: "dark" as const }),
    // DG-468: `none` draws no ground panel; like dark, never the workspace's or the app's.
    ...(diagram?.canvas === "none" && { canvas: "none" as const }),
    hero: theme.hero,
    provenance,
    issues,
  };
}
