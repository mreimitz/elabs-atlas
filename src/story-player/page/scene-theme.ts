/**
 * The theme settings a story scene's own provider takes from the page it opens in.
 *
 * A scene (a diagram, a slide) draws inside its own `ThemeProvider` so it renders as a separate
 * React tree. That provider writes its settings to the page root on mount; it must write the
 * page's, never its defaults. Without `defaultMotionPreference` it wrote "system" and removed
 * `data-motion-pref`: Atlas's own "reduce motion" setting stopped working once a diagram scene
 * opened (the system setting still worked). Storage is off for every setting, so the scene
 * follows the page and never persists anything of its own.
 */
import type { useTheme } from "@elabs-ai/components-tokens";

type Inherited = Pick<
  ReturnType<typeof useTheme>,
  | "themeDefinitions"
  | "theme"
  | "motionPreference"
  | "decoration"
  | "density"
  | "register"
>;

export function sceneThemeProps(inherited: Inherited) {
  return {
    themes: inherited.themeDefinitions,
    defaultTheme: inherited.theme,
    storageKey: null,
    defaultMotionPreference: inherited.motionPreference,
    motionStorageKey: null,
    defaultDecoration: inherited.decoration,
    decorationStorageKey: null,
    defaultDensity: inherited.density,
    densityStorageKey: null,
    defaultRegister: inherited.register,
    registerStorageKey: null,
  } as const;
}
