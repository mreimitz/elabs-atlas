/**
 * DG-88 — the app's one theme preference: Light, Dark or System (PRODUCT.md promises all three;
 * the names are the copy table's `THEME_COPY`, the stored values unchanged).
 * The provider (`main.tsx`) owns the applied theme; this store owns what the person chose, keeps
 * it in `localStorage`, and resolves "system" against the OS scheme. Every switcher (the top bar,
 * the tab strip, Settings) reads and writes this one preference, so none of them can disagree.
 */
import { useEffect, useSyncExternalStore } from "react";
import { useTheme } from "@elabs-ai/components-tokens";
import { createStore } from "../state/create-store";
import {
  DARK_THEME,
  LIGHT_THEME,
  THEME_PREFERENCE_STORAGE_KEY,
  THEME_STORAGE_KEY,
} from "../themes/app-theme";

/** The pack's light or dark theme name (`app-theme.ts`), or "system". */
export type ThemeChoice = string;

const STORAGE_KEY = THEME_PREFERENCE_STORAGE_KEY;
/** brand-ui's own `ThemeSwitcher` flag from before the preference was app-owned. */
const LEGACY_SYSTEM_KEY = "brand-ui-theme-system";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function readStored(): ThemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === LIGHT_THEME || stored === DARK_THEME || stored === "system")
      return stored;
    if (localStorage.getItem(LEGACY_SYSTEM_KEY) === "1") return "system";
    const applied = localStorage.getItem(THEME_STORAGE_KEY);
    if (applied === DARK_THEME) return DARK_THEME;
  } catch {
    // Storage unavailable: Light.
  }
  return LIGHT_THEME;
}

export function prefersDark(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(DARK_QUERY).matches
  );
}

/** The theme a choice resolves to right now. */
export function resolveTheme(choice: ThemeChoice): string {
  if (choice === "system") return prefersDark() ? DARK_THEME : LIGHT_THEME;
  return choice;
}

export const themePreferenceStore = createStore<{ choice: ThemeChoice }>({
  choice: typeof window === "undefined" ? LIGHT_THEME : readStored(),
});

export function setThemeChoice(choice: ThemeChoice): void {
  themePreferenceStore.set({ choice });
  try {
    localStorage.setItem(STORAGE_KEY, choice);
    // Keep brand-ui's uncontrolled switchers (if any remain) in step.
    if (choice === "system") localStorage.setItem(LEGACY_SYSTEM_KEY, "1");
    else localStorage.removeItem(LEGACY_SYSTEM_KEY);
  } catch {
    // Storage unavailable: the choice holds for this session.
  }
}

export function useThemeChoice(): ThemeChoice {
  return useSyncExternalStore(
    themePreferenceStore.subscribe,
    () => themePreferenceStore.get().choice,
    () => LIGHT_THEME,
  );
}

/**
 * Mount once under the `ThemeProvider`: applies the choice, and follows the OS while it is
 * "system". Renders nothing.
 */
export function ThemePreferenceSync(): null {
  const choice = useThemeChoice();
  const { setTheme } = useTheme();
  // Apply once on mount and whenever the OS scheme changes under "system". A pick is applied by
  // the control that took it (the switcher's or the tiles' view transition), never here: an
  // immediate `setTheme` would land before the transition's snapshot and kill the wipe.
  useEffect(() => {
    setTheme(resolveTheme(themePreferenceStore.get().choice));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only
  }, []);
  useEffect(() => {
    if (choice !== "system" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(DARK_QUERY);
    const follow = () => setTheme(resolveTheme("system"));
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, [choice, setTheme]);
  return null;
}
