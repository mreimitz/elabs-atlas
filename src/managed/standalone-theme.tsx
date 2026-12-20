/**
 * DG-324 (owner decision H12, RS-27 concept §3.2): a standalone diagram or illustration takes its
 * own `theme:` (the name Properties › Theme writes, DG-329), else the tenant's default theme,
 * else base. The workspace's canvas draws under that theme and the published viewer embeds its
 * resolved values, so what is published is what the author saw. An embedded one never comes
 * here: it takes its story's or document's theme from the host's `ContentThemeScope`.
 *
 * The theme is resolved by the shared resolver over the published themes only
 * (`loadDiagramTheme`), so a theme draft reaches no diagram until it is
 * approved. A name that is no published theme (a vendor's brand family, `theme: base`) resolves
 * to base, the corporate default, and adds no element. A read that fails draws the default: the
 * canvas never fails for its theme. DG-550: a hosted diagram's canvas waits for that read, so a
 * themed diagram never draws the default look first.
 */
import { useEffect, useState, type ReactNode } from "react";
import type { EffectiveTheme } from "../spec/theme-resolution.mjs";
import { useDiagram } from "../state/diagram-store";
import { isManagedPath } from "../state/managed-path";
import { ContentThemeScope } from "../themes/content-theme-context";
import type {
  ThemeLogoReader,
  loadDiagramTheme,
  loadThemeVersion,
} from "./document-export/designs/zones";
import { managedClient } from "./store";

const KEPT_FOR_MS = 60_000;

type ThemeResolver = typeof loadDiagramTheme;
/** The shared loader, kept out of the workspace's first load. */
const lazyLoader: ThemeResolver = (...args) =>
  import("./document-export/designs/zones").then((zones) =>
    zones.loadDiagramTheme(...args),
  );
let replaced: ThemeResolver | null = null;
const lazyResolver: ThemeResolver = (...args) =>
  (replaced ?? lazyLoader)(...args);

/** Test seam: the loader the canvas and publishing use; null restores the shared one. */
export function replaceStandaloneThemeResolver(
  next: ThemeResolver | null,
): void {
  replaced = next;
}
const kept = new WeakMap<
  object,
  Map<string, { at: number; read: Promise<EffectiveTheme | null> }>
>();

/**
 * The effective theme of a standalone diagram naming `name` (null or empty: the tenant default),
 * kept for a minute per client and name. Null when the Design area is not opened yet or the read
 * fails; a failed read is not kept. `resolve` is the shared loader (a test passes its own copy).
 */
export function loadStandaloneTheme(
  client: ThemeLogoReader,
  name: string | null | undefined,
  resolve: ThemeResolver = lazyResolver,
): Promise<EffectiveTheme | null> {
  const key = typeof name === "string" ? name.trim() : "";
  return keptRead(client, key, () =>
    resolve(client, key ? { theme: key } : {}),
  );
}

type VersionResolver = typeof loadThemeVersion;
const lazyVersionResolver: VersionResolver = (...args) =>
  import("./document-export/designs/zones").then((zones) =>
    zones.loadThemeVersion(...args),
  );

/**
 * DG-608 (reviewer N5): the published theme `name` at `version`, which may be older than its
 * current one: what a theme draft's Published samples draw, under the version they are labelled
 * with. Kept and failing to null as `loadStandaloneTheme` is.
 */
export function loadPublishedThemeVersion(
  client: ThemeLogoReader,
  name: string,
  version: string,
  resolve: VersionResolver = lazyVersionResolver,
): Promise<EffectiveTheme | null> {
  // A theme name is a slug and has no "@": the key never meets a standalone one.
  return keptRead(client, `${name}@${version}`, () =>
    resolve(client, name, version),
  );
}

function keptRead(
  client: ThemeLogoReader,
  key: string,
  start: () => Promise<EffectiveTheme | null>,
): Promise<EffectiveTheme | null> {
  let reads = kept.get(client);
  if (!reads) {
    reads = new Map();
    kept.set(client, reads);
  }
  const held = reads.get(key);
  // A read still under way is shared, and fails to null for every caller, not only the first.
  if (held && Date.now() - held.at < KEPT_FOR_MS)
    return held.read.catch(() => null);
  const read = start();
  const entry = { at: Date.now(), read };
  reads.set(key, entry);
  read.catch(() => {
    if (reads.get(key) === entry) reads.delete(key);
  });
  return read.catch(() => null);
}

/**
 * The theme a standalone diagram at `path` naming `name` draws with: null (the corporate default)
 * for a document that is not hosted. Publishing reads it the same way the canvas does.
 */
export function standaloneThemeFor(
  path: string | null | undefined,
  name: string | null | undefined,
  client: () => ThemeLogoReader = managedClient,
  resolve: ThemeResolver = lazyResolver,
): Promise<EffectiveTheme | null> {
  if (!isManagedPath(path)) return Promise.resolve(null);
  return loadStandaloneTheme(client(), name, resolve);
}

/** How long a hosted diagram's canvas waits for its theme before it draws the default. */
const HOLD_AT_MOST_MS = 3_000;

/**
 * The shown diagram's standalone theme, and whether its canvas waits for it (`held`). DG-550: a
 * hosted diagram draws nothing until its theme is read (at most `HOLD_AT_MOST_MS`, then the
 * default), so a themed diagram never shows the default look first. While a changed `theme:` is
 * read, the theme already drawn stays, so an edit does not blink; another diagram, or a first
 * name after none, waits.
 */
function useStandaloneThemeRead(): {
  theme: EffectiveTheme | null;
  held: boolean;
} {
  const path = useDiagram((s) => s.path);
  const name = useDiagram((s) => s.drawn.ast?.theme ?? null);
  const key = `${path ?? ""}\u0000${name ?? ""}`;
  const managed = isManagedPath(path);
  const [shown, setShown] = useState<{
    key: string;
    path: string | null;
    name: string | null;
    theme: EffectiveTheme | null;
  } | null>(null);
  const [waited, setWaited] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void standaloneThemeFor(path, name).then((theme) => {
      if (live) setShown({ key, path, name, theme });
    });
    return () => {
      live = false;
    };
  }, [key, path, name]);
  const settled = shown?.key === key;
  useEffect(() => {
    if (!managed || settled) return;
    const timer = setTimeout(() => setWaited(key), HOLD_AT_MOST_MS);
    return () => clearTimeout(timer);
  }, [key, managed, settled]);
  if (!managed) return { theme: null, held: false };
  if (settled) return { theme: shown.theme, held: false };
  if (shown && shown.path === path && shown.name)
    return { theme: shown.theme, held: false };
  return { theme: null, held: waited !== key };
}

/** The shown diagram's standalone theme, null until it is read. */
export function useStandaloneTheme(): EffectiveTheme | null {
  return useStandaloneThemeRead().theme;
}

/**
 * Draws `children` (the shown diagram's own canvas, never the shell) under its own theme; a
 * hosted diagram's canvas waits for that theme (`useStandaloneThemeRead`).
 */
export function StandaloneThemeScope({ children }: { children: ReactNode }) {
  const { theme, held } = useStandaloneThemeRead();
  if (held)
    return (
      <div
        data-slot="standalone-theme-pending"
        aria-busy="true"
        className="h-full w-full"
      />
    );
  return <ContentThemeScope theme={theme}>{children}</ContentThemeScope>;
}
