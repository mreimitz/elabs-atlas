// The pack test kit's default providers (test-kit/render.mjs, `kitProviders`): theme tokens,
// tooltips and React Flow, each the very component instance the app's components read their
// context from, so a component a Vite test server loads finds its provider. Kit-internal.
//
// Loaded on first use, never with the kit: Radix and React Flow decide at module load whether
// there is a DOM (`globalThis.document`), so loading them before `mountDom` installs its window
// would leave their layout effects and portals off for the whole process. `kitProviders` are thin
// components defined here that render the real provider `loadProviders()` loaded.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  createElement,
  useLayoutEffect as reactLayoutEffect,
  useState,
} from "react";
import { PackTestKitError } from "../errors.mjs";

// The theme provider without its side effects: it reads and stores no preference, and it writes
// its theme attributes to an element outside the page, so a check that sets the page's own
// `data-theme` keeps it. A component still reads the theme context (light, the default).
const quiet = {
  storageKey: null,
  motionStorageKey: null,
  decorationStorageKey: null,
  densityStorageKey: null,
  registerStorageKey: null,
};

/**
 * The folder of `name`, a package the UI package's tooltip module depends on or that module
 * itself, resolved from the UI package's own folder: the very files the UI package loads.
 */
function radixFolder(name) {
  const ui = fileURLToPath(import.meta.resolve("@elabs-ai/components-ui"));
  const tooltip = createRequire(ui).resolve("@radix-ui/react-tooltip");
  const entry =
    name === "@radix-ui/react-tooltip"
      ? tooltip
      : createRequire(tooltip).resolve(name);
  let dir = dirname(entry);
  while (!existsSync(join(dir, "package.json")) && dirname(dir) !== dir)
    dir = dirname(dir);
  return dir;
}

/** The ES module of a Radix package the UI package loads (its `import` entry), imported. */
async function importRadix(name) {
  const dir = radixFolder(name);
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const target = manifest.exports?.["."]?.import;
  const file = typeof target === "string" ? target : target?.default;
  if (!file) throw new Error("no import entry in its package.json");
  return import(pathToFileURL(join(dir, file)).href);
}

/**
 * The tooltip provider of the UI package, which is Radix's tooltip provider. Importing the UI
 * package itself loads its stylesheet (it needs the test loader and takes seconds), so the kit
 * imports the module that package imports, resolved from the package's own folder: the same
 * file, so the same context its tooltips read.
 */
async function tooltipProvider() {
  const { Provider } = await importRadix("@radix-ui/react-tooltip");
  if (!Provider) throw new Error("its module has no Provider");
  return Provider;
}

/**
 * Whether Radix, as the UI package loads it, found a DOM when it loaded: its layout-effect hook
 * is React's own then, and a no-op when it loaded without one (the UI package or a component
 * using it was imported before `mountDom`). Null when it cannot be told.
 */
export async function radixFoundDom() {
  try {
    const { useLayoutEffect } = await importRadix(
      "@radix-ui/react-use-layout-effect",
    );
    if (typeof useLayoutEffect !== "function") return null;
    return useLayoutEffect === reactLayoutEffect;
  } catch {
    return null;
  }
}

/** The loaded providers, once `loadProviders()` settled. */
let loaded = null;
let loading = null;
/** Whether a DOM was installed when the providers loaded (null: not loaded yet). */
let loadedWithDom = null;

/** Whether the providers loaded while no DOM was installed (Radix and React Flow then have none). */
export const loadedWithoutDom = () => loadedWithDom === false;

/**
 * Loads the real providers once: `{ ThemeProvider, TooltipProvider, ReactFlowProvider }`.
 * Rendering calls it after `mountDom` installed its window, or for server rendering.
 */
export function loadProviders() {
  loading ??= (async () => {
    loadedWithDom = typeof globalThis.document !== "undefined";
    const [{ ThemeProvider }, { ReactFlowProvider }, TooltipProvider] =
      await Promise.all([
        import("@elabs-ai/components-tokens"),
        import("@xyflow/react"),
        tooltipProvider().catch((error) => {
          throw new PackTestKitError(
            `the tooltip provider of @elabs-ai/components-ui could not be loaded (${error.message})`,
          );
        }),
      ]);
    loaded = { ThemeProvider, TooltipProvider, ReactFlowProvider };
    return loaded;
  })();
  loading.catch(() => {
    loading = null;
    loadedWithDom = null;
  });
  return loading;
}

function real(name) {
  if (!loaded)
    throw new PackTestKitError(
      `kitProviders: the ${name} is not loaded yet; render through renderMarkup or mountDom`,
    );
  return loaded;
}

/** The design system's ThemeProvider, quiet (see above). */
function KitThemeProvider({ children }) {
  const { ThemeProvider } = real("theme provider");
  const [attributeTarget] = useState(() =>
    typeof document === "undefined" ? null : document.createElement("div"),
  );
  return createElement(ThemeProvider, { ...quiet, attributeTarget }, children);
}

/** The UI package's tooltip provider (Radix's). */
function KitTooltipProvider({ children }) {
  const { TooltipProvider } = real("tooltip provider");
  return createElement(TooltipProvider, null, children);
}

/** React Flow's provider. */
function KitReactFlowProvider({ children }) {
  const { ReactFlowProvider } = real("React Flow provider");
  return createElement(ReactFlowProvider, null, children);
}

/** The kit's default providers, outermost first: theme tokens, tooltips, React Flow. */
export const KIT_PROVIDERS = Object.freeze([
  KitThemeProvider,
  KitTooltipProvider,
  KitReactFlowProvider,
]);

/** `element` wrapped in `providers` (a list of components, outermost first). */
export function withProviders(element, providers) {
  if (!Array.isArray(providers))
    throw new PackTestKitError(
      "providers is a list of components, outermost first (kitProviders by default, [] for none)",
    );
  return providers.reduceRight(
    (child, provider) => createElement(provider, null, child),
    element,
  );
}
