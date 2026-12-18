/**
 * DG-549 part 2: the page loads a theme's own font files under their private names
 * (src/spec/theme-typefaces.mjs), so a content root's `--atlas-typeface-<role>` draws with them.
 *
 * Each file is registered once per page (`document.fonts`, a `FontFace` per name, weight and
 * style), from the published file's embedded copy when the page has one (the offline viewer,
 * `provideEmbeddedThemeFonts`) and otherwise from the store (`GET /api/v1/theme-fonts`). Only the
 * private name is ever registered, never the family's own, so the application's fonts stay as the
 * edition ships them. A file that does not load is left out: the surface falls through to the font
 * it draws without the theme, and the failure is kept for `themeTypefaceFailures()`.
 */
import { useEffect } from "react";
import { typefaceFaces } from "../spec/theme-typefaces.mjs";
import { themeFontReadPath } from "./theme-font-client";

type Typefaces = Record<string, unknown> | null | undefined;

const registered = new Map<string, Promise<boolean>>();
const failures = new Map<string, { family: string; file: string }>();
let embedded: Record<string, string> = {};
let offline = false;

/**
 * The embedded copies of a published file's font files, by bare hash (data addresses). Once
 * called, the page is offline: a file without an embedded copy is never read from the network.
 */
export function provideEmbeddedThemeFonts(
  fonts: Record<string, string> | null,
) {
  embedded = fonts ? { ...fonts } : {};
  offline = true;
}

/** The files that did not load on this page, `{ family, file }` each. */
export function themeTypefaceFailures(): { family: string; file: string }[] {
  return [...failures.values()];
}

const sourceOf = (hash: string, file: string): string | null =>
  embedded[hash] ?? (offline ? null : themeFontReadPath(file));

/**
 * Registers every file of `typefaces` under its private name; resolves when all have loaded or
 * failed. Safe to call again: a file is fetched once per page.
 */
export function loadThemeTypefaces(typefaces: Typefaces): Promise<boolean[]> {
  if (typeof document === "undefined" || typeof FontFace !== "function")
    return Promise.resolve([]);
  return Promise.all(
    typefaceFaces(typefaces).map((face) => {
      const key = `${face.name}/${face.hash}/${face.weight}/${face.style}`;
      let loading = registered.get(key);
      const source = sourceOf(face.hash, face.file);
      if (!loading && source === null) {
        failures.set(key, { family: face.family, file: face.file });
        loading = Promise.resolve(false);
        registered.set(key, loading);
      }
      if (!loading) {
        const font = new FontFace(face.name, `url(${JSON.stringify(source)})`, {
          weight: String(face.weight),
          style: face.style,
          display: "block",
        });
        document.fonts.add(font);
        loading = font.load().then(
          () => true,
          () => {
            document.fonts.delete(font);
            failures.set(key, { family: face.family, file: face.file });
            return false;
          },
        );
        registered.set(key, loading);
      }
      return loading;
    }),
  );
}

/** Loads `typefaces` (`loadThemeTypefaces`) while the caller is mounted. */
export function useThemeTypefaces(typefaces: Typefaces) {
  useEffect(() => {
    if (typefaces) void loadThemeTypefaces(typefaces);
  }, [typefaces]);
}

/**
 * The attribute a content root carries when its theme draws the body through a typeface
 * (`[data-atlas-typeface]` in src/index.css puts `--atlas-typeface-body` before the inherited
 * font); empty otherwise.
 */
export function typefaceRootAttributes(
  style: Readonly<Record<string, string>> | undefined,
): { "data-atlas-typeface"?: "" } {
  return style?.["--atlas-typeface-body"] ? { "data-atlas-typeface": "" } : {};
}
