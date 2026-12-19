import type { CSSProperties } from "react";
import type { StyleFlow, StyleProfile } from "./types";
import { THEME_LOOK, type ThemeLookProfile } from "./theme-look";
/** Fixed-profile colors are scoped to a lens, including its portaled chrome. */
export function profileVariables(profile: StyleProfile): CSSProperties {
  if (profile.ground.followTheme) return {};
  return {
    "--canvas": profile.ground.fill,
    "--background": profile.ground.fill,
    "--foreground": profile.typography.text,
    "--muted-foreground": profile.typography.muted,
    "--card": profile.roles.zone.fill,
    "--card-foreground": profile.typography.text,
    "--surface-muted": profile.roles.other.fill,
    "--surface-elevated": profile.roles.zone.fill,
    "--muted": profile.roles.zone.fill,
    "--flow-minimap-node": profile.typography.muted,
    "--flow-minimap-mask": `color-mix(in srgb, ${profile.ground.fill} 65%, transparent)`,
    "--popover": profile.roles.zone.fill,
    "--popover-foreground": profile.typography.text,
    "--accent": profile.roles.other.fill,
    "--accent-foreground": profile.roles.other.text,
    color: profile.typography.text,
    fontFamily:
      profile.typography.family === "inherit"
        ? undefined
        : // DG-549: a theme's own body font (a private name) first, when the scope has one.
          "var(--atlas-typeface-body, Inter), Inter, var(--font-sans)",
  } as CSSProperties;
}

type FlowShape = Partial<Pick<StyleFlow, "width" | "dash" | "marker">>;
/** The non-colour look of a profile a lens draws; a field left out keeps the lens's own drawing. */
export interface ProfileShape {
  zoneRadius?: number;
  zoneAccentHeight?: number;
  titleWeight?: StyleProfile["boxes"]["title"]["weight"];
  titleAlign?: StyleProfile["boxes"]["title"]["align"];
  itemIcon?: StyleProfile["boxes"]["items"]["icon"];
  itemBullet?: StyleProfile["boxes"]["items"]["bullet"];
  flows: { data: FlowShape; control: FlowShape };
  arrowheads?: StyleProfile["flows"]["arrowheads"];
}
const at = (value: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>(
    (node, key) =>
      node && typeof node === "object"
        ? (node as Record<string, unknown>)[key]
        : undefined,
    value,
  );
const defined = <T extends object>(value: T): T =>
  Object.fromEntries(
    Object.entries(value).filter(([, v]) => v !== undefined),
  ) as T;
/**
 * DG-550: what a lens draws besides colour. A fixed profile draws all of it. A profile that
 * follows the application's theme takes its colours from the application (`profileVariables`
 * gives none) and, of the rest, only what the theme's diagram look wrote (theme-look.ts
 * `THEME_LOOK`): every other field is left out, so the lens draws it as it always has and a
 * diagram under a theme without a look is unchanged.
 */
export function profileShape(profile: StyleProfile | undefined): ProfileShape {
  if (!profile) return { flows: { data: {}, control: {} } };
  const source: unknown = profile.ground.followTheme
    ? (profile as ThemeLookProfile)[THEME_LOOK]
    : profile;
  const flow = (kind: "data" | "control"): FlowShape =>
    defined({
      width: at(source, "flows", kind, "width") as FlowShape["width"],
      dash: at(source, "flows", kind, "dash") as FlowShape["dash"],
      marker: at(source, "flows", kind, "marker") as FlowShape["marker"],
    });
  return defined({
    zoneRadius: at(source, "zones", "radius") as ProfileShape["zoneRadius"],
    zoneAccentHeight: at(
      source,
      "zones",
      "accentHeight",
    ) as ProfileShape["zoneAccentHeight"],
    titleWeight: at(
      source,
      "boxes",
      "title",
      "weight",
    ) as ProfileShape["titleWeight"],
    titleAlign: at(
      source,
      "boxes",
      "title",
      "align",
    ) as ProfileShape["titleAlign"],
    itemIcon: at(source, "boxes", "items", "icon") as ProfileShape["itemIcon"],
    itemBullet: at(
      source,
      "boxes",
      "items",
      "bullet",
    ) as ProfileShape["itemBullet"],
    flows: { data: flow("data"), control: flow("control") },
    arrowheads: at(source, "flows", "arrowheads") as ProfileShape["arrowheads"],
  });
}
