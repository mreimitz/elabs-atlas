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
import { resolveThemeIsDark } from "@elabs-ai/components-tokens";
import {
  contentThemeKey,
  contentThemeRoot,
  type ContentThemeInput,
} from "./content-root.mjs";

const ContentThemeContext = createContext<ContentThemeInput | null>(null);

/** The theme of the nearest scope, or null: the corporate default. */
export const useContentTheme = () => useContext(ContentThemeContext);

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
  if (!theme || !contentThemeKey(theme)) return children;
  const root = contentThemeRoot(scheme ?? (page as "light" | "dark"), theme);
  return (
    <ContentThemeContext.Provider value={theme}>
      <div
        data-slot="content-theme"
        data-atlas-theme={root["data-atlas-theme"]}
        className="contents"
        style={root.style}
      >
        {children}
      </div>
    </ContentThemeContext.Provider>
  );
}
