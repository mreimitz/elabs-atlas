/**
 * The application theme of the active organization pack (docs/organization-pack.md, "Theme").
 * The pack names its two stored colour schemes (`theme.schemes`) and its browser storage prefix
 * (`theme.storagePrefix`); its stylesheets (`theme.fonts`, `theme.css`) style
 * `[data-theme="<scheme name>"]`. Core code never spells a scheme name: it takes the names from
 * here, and core CSS keys light and dark on the neutral marker
 * `data-color-scheme="light" | "dark"`, which sits on every element that carries a pack scheme in
 * `data-theme`. (`data-scheme` is taken: the Design area's preview scheme of a content theme.)
 */
import { defineTheme, type ThemeDefinition } from "@elabs-ai/components-tokens";
import { pack } from "virtual:atlas-pack";
import { THEME_COPY } from "../shell/copy";

/** A colour scheme, as core code and core CSS (`data-color-scheme`) name it. */
export type ColourScheme = "light" | "dark";

/** The pack's stored theme names, per scheme. */
export const SCHEME_NAMES: Readonly<Record<ColourScheme, string>> =
  Object.freeze({
    light: pack.theme.schemes.light,
    dark: pack.theme.schemes.dark,
  });
/** The pack's light theme name (the default theme). */
export const LIGHT_THEME = SCHEME_NAMES.light;
/** The pack's dark theme name. */
export const DARK_THEME = SCHEME_NAMES.dark;

/** The stored theme name of `scheme`. */
export const themeName = (scheme: ColourScheme): string => SCHEME_NAMES[scheme];

/** The scheme of a stored theme name, or undefined for a name the pack does not own. */
export function schemeOf(
  name: string | null | undefined,
): ColourScheme | undefined {
  if (name === LIGHT_THEME) return "light";
  if (name === DARK_THEME) return "dark";
  return undefined;
}

/** The attributes an element carries to draw in `scheme`: the pack's theme and the marker. */
export const schemeAttributes = (scheme: ColourScheme) =>
  ({
    "data-theme": SCHEME_NAMES[scheme],
    "data-color-scheme": scheme,
  }) as const;

/** Browser storage keys of the organization (`theme.storagePrefix`). */
export const THEME_STORAGE_KEY = `${pack.theme.storagePrefix}-theme`;
export const THEME_PREFERENCE_STORAGE_KEY = `${pack.theme.storagePrefix}-theme-preference`;

/** The pack's theme family: register on <ThemeProvider themes={…}>. */
export const appThemes: ThemeDefinition[] = [
  defineTheme({
    value: LIGHT_THEME,
    label: THEME_COPY.light,
    dark: false,
    family: pack.id,
    familyLabel: pack.organization.shortName,
  }),
  defineTheme({
    value: DARK_THEME,
    label: THEME_COPY.dark,
    dark: true,
    family: pack.id,
  }),
];

/** Sets or clears `data-color-scheme` on `element` to match its `data-theme`. */
export function markScheme(element: Element): void {
  const scheme = schemeOf(element.getAttribute("data-theme"));
  if (scheme === undefined) element.removeAttribute("data-color-scheme");
  else if (element.getAttribute("data-color-scheme") !== scheme)
    element.setAttribute("data-color-scheme", scheme);
}

/**
 * Keeps `data-color-scheme` in step with `data-theme` on `root` and every attached element under it
 * whose theme changes (the theme provider's target among them). A mutation observer runs before
 * the next paint and before a view transition takes its new snapshot, so the marker never lags
 * the theme. An element rendered with a scheme from the start carries `schemeAttributes`.
 */
export function installSchemeMarker(
  root: Element = document.documentElement,
): () => void {
  markScheme(root);
  const observer = new MutationObserver((records) => {
    for (const record of records)
      if (record.target instanceof Element) markScheme(record.target);
  });
  observer.observe(root, {
    attributes: true,
    attributeFilter: ["data-theme"],
    subtree: true,
  });
  return () => observer.disconnect();
}
