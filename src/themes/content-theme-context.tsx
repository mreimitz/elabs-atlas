/**
 * DG-324 (owner decisions H11, H12): the React side of `content-root.mjs`. A host that draws
 * content under a theme (a story's stage, a diagram scene, a figure drawn for a story or a
 * document, the published viewer) wraps what it draws in `ContentThemeScope`; what is drawn reads
 * the theme back through `useContentTheme()` and the custom properties it inherits, so an embedded
 * diagram or illustration takes its host's theme and the application shell around it never does.
 *
 * Without a theme the scope renders its children and nothing else, so the corporate default adds
 * no element and no property (the global fallback, the pack's `theme/themes.css`, stays what paints).
 */
import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { fillInk, FILL_INK_PROPERTY } from "./fill-ink";
import { resolveThemeIsDark } from "@elabs-ai/components-tokens";
import {
  contentThemeKey,
  contentThemeRoot,
  resolveContentTheme,
  type ContentThemeInput,
} from "./content-root.mjs";
import {
  typefaceRootAttributes,
  useThemeTypefaces,
} from "../design/theme-typefaces-client";

const ContentThemeContext = createContext<ContentThemeInput | null>(null);
/** DG-415: the scheme the nearest scope paints in; outside a scope, the corporate fallback's light. */
const ContentSchemeContext = createContext<"light" | "dark">("light");

/** The theme of the nearest scope, or null: the corporate default. */
export const useContentTheme = () => useContext(ContentThemeContext);

/**
 * DG-415 (RS-36 A1): the ink custom property (`var(--atlas-brand-brand-ink-…)`) that reads best
 * on a box filled with `fill` (`--atlas-brand-<group>-<role>`), from the values the nearest scope
 * paints. Outside a scope the pack's `theme/themes.css` paints the corporate theme's light values
 * in both schemes, so those are measured. Undefined without a fill.
 */
export function useFillInk(fill: string | undefined): string | undefined {
  const theme = useContentTheme();
  const scheme = useContext(ContentSchemeContext);
  if (!fill) return undefined;
  const painted = theme ? scheme : "light";
  // One measurement per theme, scheme and fill: a scene has many filled boxes.
  const key = `${(theme && contentThemeKey(theme)) || "corporate"}|${painted}|${fill}`;
  let ink = INK_CACHE.get(key);
  if (ink === undefined) {
    const properties = contentThemeRoot(painted, theme).style;
    ink = fillInk(fill, properties, painted);
    if (INK_CACHE.size > 256) INK_CACHE.clear();
    INK_CACHE.set(key, ink);
  }
  return `var(${FILL_INK_PROPERTY[ink]})`;
}

const INK_CACHE = new Map<string, ReturnType<typeof fillInk>>();

function subscribePage(onChange: () => void): () => void {
  if (typeof MutationObserver !== "function") return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "class", "style"],
  });
  return () => observer.disconnect();
}

const pageScheme = () => (resolveThemeIsDark() ? "dark" : "light");

/**
 * DG-324: the theme for what `children` read through `useContentTheme()`, with no element: for a
 * host whose own root already carries `contentThemeRoot(scheme, theme)` (the document print root,
 * whose page layout splits its children). Without a theme it renders its children and nothing else.
 */
export function ContentThemeValues({
  theme,
  scheme,
  children,
}: {
  theme: ContentThemeInput | null | undefined;
  scheme: "light" | "dark";
  children: ReactNode;
}) {
  // DG-549: the theme's own font files load under their private names.
  useThemeTypefaces(theme ? resolveContentTheme(theme).typefaces : null);
  if (!theme || !contentThemeKey(theme)) return children;
  return (
    <ContentThemeContext.Provider value={theme}>
      <ContentSchemeContext.Provider value={scheme}>
        {children}
      </ContentSchemeContext.Provider>
    </ContentThemeContext.Provider>
  );
}

/**
 * Carries `theme` for what it wraps. `scheme` is the page's own unless the host fixes one
 * (print takes `light`). The element is `display: contents`, so it adds no box.
 */
export function ContentThemeScope({
  theme,
  scheme,
  children,
}: {
  theme: ContentThemeInput | null | undefined;
  scheme?: "light" | "dark";
  children: ReactNode;
}) {
  const page = useSyncExternalStore(subscribePage, pageScheme, () => "light");
  // DG-549: the theme's own font files load under their private names.
  useThemeTypefaces(theme ? resolveContentTheme(theme).typefaces : null);
  if (!theme || !contentThemeKey(theme)) return children;
  const painted = scheme ?? (page as "light" | "dark");
  const root = contentThemeRoot(painted, theme);
  return (
    <ContentThemeContext.Provider value={theme}>
      <ContentSchemeContext.Provider value={painted}>
        <div
          data-slot="content-theme"
          data-atlas-theme={root["data-atlas-theme"]}
          {...typefaceRootAttributes(root.style)}
          className="contents"
          style={root.style}
        >
          {children}
        </div>
      </ContentSchemeContext.Provider>
    </ContentThemeContext.Provider>
  );
}
