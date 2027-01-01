/**
 * DG-324 (owner decisions H11, H12): the React side of `content-root.mjs`. A host that draws
 * content under a theme (a story's stage, a diagram scene, a figure drawn for a story or a
 * document, the published viewer) wraps what it draws in `ContentThemeScope`; what is drawn reads
 * the theme back through `useContentTheme()` and the custom properties it inherits, so an embedded
 * diagram or illustration takes its host's theme and the application shell around it never does.
 *
 * Without a theme the scope renders its children and nothing else, so the corporate default adds
 * no element and no property (the global fallback, the pack's `theme/themes.css`, stays what paints).
 * A scheme the host fixes is still carried (DG-610), as a value only.
 */
import {
  createContext,
  useContext,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { fillInk, FILL_INK_PROPERTY, resolveColourValue } from "./fill-ink";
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
/**
 * DG-610: the scheme a host draws in when it fixes one, with or without a theme (a figure drawn
 * light on a dark page); null: the page's own.
 */
const DrawnSchemeContext = createContext<"light" | "dark" | null>(null);

/** The theme of the nearest scope, or null: the corporate default. */
export const useContentTheme = () => useContext(ContentThemeContext);

/**
 * DG-610: the custom properties the nearest scope paints and their scheme, as values: for what
 * is drawn outside the scope's element (a portal) and shows its colours. Outside a scope, the
 * corporate fallback's light ones.
 */
export function useContentPaint() {
  const theme = useContentTheme();
  const drawn = useContext(ContentSchemeContext);
  const scheme = theme ? drawn : "light";
  return { scheme, properties: contentThemeRoot(scheme, theme).style };
}

/**
 * DG-415 (RS-36 A1): the ink custom property (`var(--atlas-brand-brand-ink-…)`) that reads best
 * on a box filled with `fill` (`--atlas-brand-<group>-<role>`, or a custom `#rrggbb(aa)`), from
 * the values the nearest scope paints. Outside a scope the pack's `theme/themes.css` paints the
 * corporate theme's light values in both schemes, so those are measured. Undefined without a
 * fill.
 *
 * DG-610: what lies behind a half-transparent colour (another box, a story's stage) is not read.
 * It is measured as laid on the canvas: the app canvas of the scheme the box is drawn in (the
 * host's when it fixes one, else the page's), or the theme's `diagram.ground` on a dark canvas.
 */
export function useFillInk(
  fill: string | undefined,
  darkCanvas = false,
): string | undefined {
  const theme = useContentTheme();
  const scheme = useContext(ContentSchemeContext);
  const drawn = useContext(DrawnSchemeContext);
  const translucent = fill?.startsWith("#") === true && fill.length === 9;
  // Only a half-transparent colour needs to follow the scheme it is drawn in.
  const page = useSyncExternalStore(
    translucent ? subscribePage : subscribeNothing,
    translucent ? pageScheme : lightScheme,
    lightScheme,
  );
  if (!fill) return undefined;
  const painted = theme ? scheme : "light";
  const behind = theme ? scheme : (drawn ?? page);
  const ground = !translucent
    ? undefined
    : darkCanvas
      ? "var(--atlas-brand-diagram-ground)"
      : "var(--canvas)";
  // One measurement per theme, scheme, fill and ground: a scene has many filled boxes.
  const key = `${(theme && contentThemeKey(theme)) || "corporate"}|${painted}|${fill}|${ground ? `${behind}|${ground}` : ""}`;
  let ink = INK_CACHE.get(key);
  if (ink === undefined) {
    const properties = contentThemeRoot(painted, theme).style;
    ink = fillInk(
      fill,
      properties,
      painted,
      resolveColourValue(ground, properties, behind),
    );
    if (INK_CACHE.size > 256) INK_CACHE.clear();
    INK_CACHE.set(key, ink);
  }
  return `var(${FILL_INK_PROPERTY[ink]})`;
}

const subscribeNothing = () => () => undefined;
const lightScheme = () => "light" as const;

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
 * whose page layout splits its children). Without a theme it carries the scheme alone.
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
  if (!theme || !contentThemeKey(theme))
    return (
      <DrawnSchemeContext.Provider value={scheme}>
        {children}
      </DrawnSchemeContext.Provider>
    );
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
  if (!theme || !contentThemeKey(theme))
    return scheme ? (
      <DrawnSchemeContext.Provider value={scheme}>
        {children}
      </DrawnSchemeContext.Provider>
    ) : (
      children
    );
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
