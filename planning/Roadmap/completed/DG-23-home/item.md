---
type: "Roadmap Item"
title: "Home: recents with thumbnails, folder tree + components, health tiles, start-from, search"
description: "Home: recents with thumbnails, folder tree + components, health tiles, start-from, search"
tags: ["roadmap","DG-23","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
release: "R1 week 5 (slimmed 2026-09-27 — see the R1 scope box; re-harden before dispatch)"
effort: "M (2–3 days)"
depends_on: ["DG-21","DG-22"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-27-atlas-v2-plan.md §3.2, V8, V14"
---


# DG-23 Home

> **R1 scope (binding; orchestrator, 2026-09-27, from `docs/2026-09-27-success-plan.md` §3.3 — "Kept: recents, tree, components, start-from templates. Cut: health tiles, search index (tree filter is enough)").** DG-23 now runs in **week 5, after DG-26/27/28**, not in wave 1. Before it is dispatched it gets a re-hardening pass against the merged tree for these changes:
>
> - **Cut:** the health tiles (so the "tile shows 0 before the first load" note is moot) and the global search index (`src/home/search.ts`, `useSearchIndex`); a filter on the tree replaces search. DG-24's entry page "Used in" then needs another source — decide at re-hardening (a scan of the workspace tree is enough).
> - **Start-from templates:** "New from template" lists DG-67's two templates (`workspace/templates/`) and writes the new file under `workspace/customers/` (demo script steps 2 and 12).
> - **Connect strings:** DG-35's `mcp/README.md` is now the source (it ships first); `connect-info.ts` copies it. Claude Desktop uses the `mcp-remote` form (orchestrator ruling). `ATLAS_PROMPTS` lists `author-diagram` **with its required `description` argument** and `fill-catalog` (argument `vendor`); `write-story` arrives with DG-31.

Read `docs/verified-apis.md` → **Atlas wave 1 — home and details card (DG-23, DG-25)** (library lines, the MetricCard and stretched-link facts, the eager glob) and → **Browser checks**, plan §3.2, V8 and V14, then DG-21's `src/workspace/client.ts` and `workspace-store.ts`. DG-21 and DG-22 must be merged first. This item runs in parallel with DG-35 → DG-24 → DG-25; it shares no file with them.

The code is on branch `diagram/harden-w1-ui` at **534755b9** (never merged). Steps 1–4 print their files in full. Steps 5–9 copy a file from that commit with `git show 534755b9:<path> > <path>` and then make the listed edits; each step also gives the file's shape so you can check it. On the branch, DG-22's names come from a local stand-in (`src/routes/dg22-stubs.ts`) and DG-24's from a stub `src/catalog/catalog-service.ts`; **never copy those two files** — the edits below point every import at DG-22's real modules. Do not redesign.

## Finding

- Home is the first screen (`#` and `#home`, DG-22). It must feel like a product, not a file list: thumbnails, a folder tree, the component library with "Used in N", health tiles that link to the fix, and start-from actions.
- **DG-21 supplies everything Home reads:** the tree (`useWorkspace((s) => s.tree)`: every file with `title`, `kind`, `mtime`, `hasThumb`), the recents (`useWorkspace((s) => s.recents)`, newest first, at most 12), `fileUrl` and `thumbPathOf` for the thumbnail, `readFile`, `createUniqueFile`, `workspaceActions.create`, `currentFolder()`, `folderOf()`. Live reload refreshes the tree on every file event.
- **Thumbnails exist only after an edit is saved in the light theme** (at most one every 10 s, a 480×270 PNG since d2f7f0e2). A fresh checkout has none, so the "no preview" art is what most people see first; it must look designed. Step 12b generates and commits the three examples' thumbnails.
- **Examples:** `src/examples/index.ts` `EXAMPLES` has `id`, `label`, `description`, `path` — no `text`. The YAML lives in `workspace/examples/`, so a template copy reads it with `readFile(example.path)`.
- **Library:** `MetricCard` is in ui (ADR 0012; charts re-exports it). At `size="sm"` it drops the icon and the description, where each tile's link lives, so the tiles use the default size. `EmptyState` is deprecated: use `StatePanel`. There is no in-list copy button for a multi-line block that can carry its own name (findings §1).
- **`use:` does not compile until DG-26.** "Used in N", usages and broken references come from a text scan for `use:` lines. `workspace/components/` holds only `.gitkeep`, so the components panel shows its empty state until someone saves a component.
- **DG-24's catalog count.** DG-24 may merge before or after this item. The tile reads DG-24's `catalogService` through an eager `import.meta.glob`: "—" while the file is missing, the count once it exists. No failing import, no edit later (proven both ways during hardening).
- **DG-35 and Home.** DG-35's `touches` still lists `home/start-from.tsx`; the orchestrator ruled DG-35 does not touch Home files. `home/connect-info.ts` is the one place the MCP URL, snippets and prompt names live.
- **Claude Desktop's config form is unverified** (maintainer question): the bare `url` entry, or the `mcp-remote` bridge. It is one constant in `connect-info.ts`.

## Design (binding)

- **Layout** (`home-view.tsx`, max width 7xl, `px-6 py-8`, `gap-10` between sections): an h1 "Home" and the hero row — a search trigger ("Search diagrams", ⌘K hint), "New diagram" (primary), "New from template" (outline), "Connect an LLM" (outline). Then **Recent** (up to 8 cards; 1, 2, 3, 4 columns at base, `sm`, `lg`, `2xl`), **Workspace health** (5 tiles; 1, 2, 3, 5 columns at base, `sm`, `lg`, `2xl`), **Folders** beside **Components** (2 columns from `lg`), and **Broken references** only when there are any. Each section is a `<section aria-labelledby>` with an h2 that takes focus (`tabIndex={-1}`, `focus-ring`).
- **Recents:** DG-21's recents list, else the newest files by mtime. A card is ui `Card interactive`, with the thumbnail (ui `Image`, 16:9, `contain`, lazy, `src` = `fileUrl(thumbPathOf(path))` + `&v=<mtime>` so a new picture is fetched), the title (h3, clamped to two lines), the folder ("Workspace" for the root), "Edited <relative time>" (ui `formatLastOpened` with `useLocale`), and a warning `StatusBadge` ("2 broken references", `Link2Off`) when a `use:` names no file. The whole card is **one link** (stretched-link recipe in verified-apis): one Tab stop, Enter opens `#d/<path>`. No thumbnail → the dotted ground with a `Workflow` glyph and "No preview yet".
- **Health tiles:** `MetricCard` at the default size, `loading` until the tree and the index are ready, `announceLoading={false}`. Diagrams → "Show folders"; Components and Component uses → "Show components"; Broken references → "Show what is broken" (or "None"); Catalog entries without description → "Open the catalog" (`#catalog`), or "—" with "Counted once the catalog is set up". A jump scrolls to the section and focuses its heading.
- **Search:** one index (`search.ts`) over titles, node and zone ids and titles, descriptions and icon names, rebuilt when the tree changes and cached by mtime. Ranking: title exact 1, title prefix 0.95, title contains 0.9, id exact 0.8, id contains 0.7, node title 0.6, icon 0.5, description 0.3. One palette group (`DiagramSearchGroup`, item `value` = the path, `keywords` = title, ids, titles, icons) is mounted in DG-22's ⌘K palette **and** in Home's own `DiagramSearchDialog` (custom `filter` = the ranking). The hero trigger opens DG-22's palette when DG-22 exports a way to open it, else Home's dialog.
- **New diagram:** `workspaceActions.create(currentFolder(), "Untitled diagram")`, then `openDoc(path)` and edit mode. **New from template:** a dialog of the four examples as cards (thumbnail, label, description; each card is one button); picking one runs `readFile(example.path)` → `createUniqueFile(currentFolder(), "<id>.yaml", text)` → `refreshTree()` → `openDoc(path)` → edit mode. A failure shows `toast.error`. `currentFolder()` is the open document's folder, else the workspace root.
- **Connect an LLM:** a `Dialog` (`size="lg"`) with four sections — Server URL and the Claude Code command as `CommandChip`s (one host each, so no dropdown; labels "Copy server URL", "Copy Claude Code command"), the Claude Desktop JSON as a focusable scroll region with its own copy button ("Copy Claude Desktop config", a polite live region says "Copied"), and the three prompt names with one line each. Every string comes from `connect-info.ts`.
- **Components panel:** `StatePanel kind="empty"` when there are none; else a list — thumbnail (96 px), name (link to the file), "Used in N diagrams" (a `Popover` listing them). The description column waits for DG-26's `component:` block.
- **Folders:** DG-22's `WorkspaceTree` (step 9).
- **Strings** live in one `*_LABELS` object per file (`conventions/i18n-strings`). No internal item codes in visible text.

## Steps

### 0. Preconditions and DG-22's names

On a branch from `diagram/atlas-integrate` with DG-21 and DG-22 merged:

```sh
cd apps/diagram
grep -nE "export function (parseRoute|toHash)" src/routes/use-hash.ts        # 2 lines
grep -rnE "export (function|const) openDoc" src                                # 1 line — note the module
ls src/shell/workspace-tree.tsx src/shell/mode-store.ts src/shell/keymap.ts    # all three exist
grep -rln "CommandDialog" src/shell                                            # DG-22's ⌘K palette — note the file
grep -nE "export" src/shell/mode-store.ts                                      # find how edit mode is set for a path
ls src/catalog/catalog-service.ts 2>/dev/null || echo "DG-24 not merged — the catalog tile will show —"
pnpm --filter @elabs-ai/diagram lint:local 2>&1 | tail -1                      # note the baseline count
```

**Check:** the first three commands print what their comments say. Write down: the module that exports `openDoc`, the palette file, the mode-store function that sets `"edit"` for a document (if any), whether DG-22 exports a way to open its palette, and the lint count. Put the palette file's path in this item's PR description as the resolved `touches` entry.

### 1. `src/home/connect-info.ts` (new)

```ts
/**
 * DG-23 — what "Connect an LLM" shows (plan V14, §11): the Atlas MCP endpoint that DG-35 serves
 * from the dev server, the client snippets built from it, and the three prompts. The one place
 * these strings live: DG-35 may import them (its README, its tests); it does not edit this file.
 * React-free.
 */

/** DG-35 serves `/mcp` on the app's dev server; 5180 is the app's fixed dev port. */
export const ATLAS_MCP_URL = "http://localhost:5180/mcp";

/** The server name every snippet registers. */
export const ATLAS_MCP_NAME = "atlas";

/** Claude Code: one command. */
export const CLAUDE_CODE_COMMAND = `claude mcp add --transport http ${ATLAS_MCP_NAME} ${ATLAS_MCP_URL}`;

/**
 * Claude Desktop: the `mcpServers` entry for `claude_desktop_config.json`. Maintainer question
 * (DG-23 findings): the bare `url` form below, or the `mcp-remote` bridge
 * (`{ "command": "npx", "args": ["-y", "mcp-remote", ATLAS_MCP_URL] }`) for Desktop builds that
 * only start local processes. Changing the form is this one constant.
 */
export const CLAUDE_DESKTOP_CONFIG = JSON.stringify(
  { mcpServers: { [ATLAS_MCP_NAME]: { url: ATLAS_MCP_URL } } },
  null,
  2,
);

export interface AtlasPrompt {
  /** The MCP prompt name (`prompts/get`). */
  name: "author-diagram" | "fill-catalog" | "write-story";
  /** Its argument, as the client shows it; absent when it takes none. */
  argument?: string;
  /** One line: what it does. */
  description: string;
}

/** The three prompts DG-35 serves (plan §11). */
export const ATLAS_PROMPTS: readonly AtlasPrompt[] = [
  {
    name: "author-diagram",
    description: "Draw a new diagram from a prose description.",
  },
  {
    name: "fill-catalog",
    argument: "vendor",
    description:
      "Write names, descriptions and docs links for one vendor’s catalog entries.",
  },
  {
    name: "write-story",
    argument: "path",
    description: "Add a guided story to a diagram.",
  },
];
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local 2>&1 | grep -c "error TS"` → `0`; `grep -c "from \"react\"" apps/diagram/src/home/connect-info.ts` → `0`.

### 2. `src/home/search.ts` (new)

```ts
/**
 * DG-23 — the workspace search index (plan §3.2, V8): every diagram and component with its
 * title, node/zone ids and titles, descriptions, icon names and `use:` targets. Built in the
 * browser from DG-21's `/tree` plus one read per file, cached by mtime, so a rebuild after a
 * change reads only what changed. The ranking is one pure function (`rankEntry`) that the
 * palette's cmdk `filter` calls.
 */
import { useEffect, useSyncExternalStore } from "react";
import { normalizeArch, parseArchYaml } from "../spec/dialect";
import { createStore } from "../state/create-store";
import {
  readFile,
  type WorkspaceFile,
  type WorkspaceFileKind,
  type WorkspaceTree,
} from "../workspace/client";
import { useWorkspace } from "../workspace/workspace-store";

export interface SearchEntry {
  path: string;
  /** The YAML `title:`, else the file name. */
  title: string;
  kind: WorkspaceFileKind;
  mtime: number;
  hasThumb: boolean;
  /** Node and zone ids, document order. */
  ids: string[];
  /** Node and zone titles. */
  labels: string[];
  /** Node and zone descriptions, joined by a space. */
  description: string;
  /** Icon names in use (`aws/glue`), each once. */
  icons: string[];
  /**
   * `use:` targets as written (`components/analytics-cloud-tenant`). A text scan: the v0 dialect
   * drops unknown keys, so DG-26's resolver replaces this once `use:` compiles.
   */
  uses: string[];
}

/** How a file's text is read; `client.readFile` in the app, a stub in a test. */
export type ReadText = (
  path: string,
) => Promise<{ text: string; mtime: number }>;

const USE_LINE = /^[\t ]*(?:-[\t ]+)?use:[\t ]*["']?([^"'\s#]+)/gm;

function fileTitle(path: string): string {
  return path.replace(/^.*\//, "").replace(/\.ya?ml$/i, "");
}

/** One file's entry from its text (a YAML error leaves only the tree's fields). */
export function indexText(file: WorkspaceFile, text: string): SearchEntry {
  const entry: SearchEntry = {
    path: file.path,
    title: file.title ?? fileTitle(file.path),
    kind: file.kind,
    mtime: file.mtime,
    hasThumb: file.hasThumb,
    ids: [],
    labels: [],
    description: "",
    icons: [],
    uses: [...text.matchAll(USE_LINE)]
      .map((match) => match[1] ?? "")
      .filter(Boolean),
  };
  const parsed = parseArchYaml(text);
  if (parsed.raw === undefined) return entry;
  const ast = normalizeArch(parsed.raw, parsed.sourceMap).ast;
  if (!ast) return entry;
  const items = [...ast.zones, ...ast.nodes];
  entry.ids = items.map((item) => item.id);
  entry.labels = items.map((item) => item.title);
  entry.description = items
    .map((item) => item.description)
    .filter(Boolean)
    .join(" ");
  entry.icons = [
    ...new Set(items.flatMap((item) => (item.icon ? [item.icon] : []))),
  ];
  return entry;
}

const cache = new Map<string, SearchEntry>();

/** The whole index; unchanged files (same mtime) come from the cache. */
export async function buildIndex(
  tree: WorkspaceTree,
  read: ReadText,
): Promise<SearchEntry[]> {
  const live = new Set(tree.files.map((file) => file.path));
  for (const path of cache.keys()) if (!live.has(path)) cache.delete(path);
  return Promise.all(
    tree.files.map(async (file) => {
      const hit = cache.get(file.path);
      if (hit && hit.mtime === file.mtime) return hit;
      let text = "";
      try {
        text = (await read(file.path)).text;
      } catch {
        // Unreadable (gone between /tree and the read): a title-only entry until the next event.
      }
      const entry = indexText(file, text);
      cache.set(file.path, entry);
      return entry;
    }),
  );
}

const contains = (haystack: string, needle: string) =>
  haystack.toLowerCase().includes(needle);

/**
 * 0 (no match) … 1: title > id > node title > icon > description, plain substring, case-folded.
 * The palette passes this to cmdk as its `filter` (value = the entry's path).
 */
export function rankEntry(entry: SearchEntry, query: string): number {
  const q = query.trim().toLowerCase();
  if (q === "") return 1;
  const title = entry.title.toLowerCase();
  if (title === q) return 1;
  if (title.startsWith(q)) return 0.95;
  if (title.includes(q)) return 0.9;
  if (entry.ids.some((id) => id.toLowerCase() === q)) return 0.8;
  if (entry.ids.some((id) => contains(id, q))) return 0.7;
  if (entry.labels.some((label) => contains(label, q))) return 0.6;
  if (entry.icons.some((icon) => contains(icon, q))) return 0.5;
  if (contains(entry.description, q)) return 0.3;
  return 0;
}

/** cmdk `filter` for a palette whose items are paths (`DiagramSearchGroup`). */
export function diagramFilter(entries: readonly SearchEntry[]) {
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  return (value: string, search: string): number => {
    const entry = byPath.get(value);
    return entry ? rankEntry(entry, search) : 0;
  };
}

/** What matched, for the result row's second line ("node s3-landing", "icon aws/glue"). */
export function matchOf(
  entry: SearchEntry,
  query: string,
):
  | { field: "id" | "label" | "icon" | "description"; text: string }
  | undefined {
  const q = query.trim().toLowerCase();
  if (q === "" || contains(entry.title, q)) return undefined;
  const id = entry.ids.find((value) => contains(value, q));
  if (id) return { field: "id", text: id };
  const label = entry.labels.find((value) => contains(value, q));
  if (label) return { field: "label", text: label };
  const icon = entry.icons.find((value) => contains(value, q));
  if (icon) return { field: "icon", text: icon };
  return contains(entry.description, q)
    ? { field: "description", text: q }
    : undefined;
}

/** A `use:` target names a file in the tree (`components/x` → `components/x.yaml`). */
export function resolvesTo(
  target: string,
  paths: ReadonlySet<string>,
): boolean {
  return [target, `${target}.yaml`, `${target}.yml`].some((candidate) =>
    paths.has(candidate),
  );
}

export interface WorkspaceHealth {
  diagrams: number;
  components: number;
  /** Every `use:` in every file. */
  usages: number;
  /** `use:` targets that name no file (DG-26 replaces the text scan with resolver issues). */
  broken: { path: string; target: string }[];
}

/** Home's health tiles (plan §3.2), from the tree and the index. */
export function workspaceHealth(
  tree: WorkspaceTree,
  entries: readonly SearchEntry[],
): WorkspaceHealth {
  const paths = new Set(tree.files.map((file) => file.path));
  return {
    diagrams: tree.files.filter((file) => file.kind === "diagram").length,
    components: tree.files.filter((file) => file.kind === "component").length,
    usages: entries.reduce((sum, entry) => sum + entry.uses.length, 0),
    broken: entries.flatMap((entry) =>
      entry.uses
        .filter((target) => !resolvesTo(target, paths))
        .map((target) => ({ path: entry.path, target })),
    ),
  };
}

/** The diagrams whose `use:` names `component` (a component's "Used in N"). */
export function usersOf(
  component: string,
  entries: readonly SearchEntry[],
): SearchEntry[] {
  const stem = component.replace(/\.ya?ml$/i, "");
  return entries.filter((entry) =>
    entry.uses.some((target) => target === component || target === stem),
  );
}

const indexStore = createStore<{
  entries: readonly SearchEntry[];
  ready: boolean;
}>({
  entries: [],
  ready: false,
});

let building: WorkspaceTree | null = null;

/** Rebuild for `tree` (the latest call wins). */
export async function refreshSearchIndex(tree: WorkspaceTree): Promise<void> {
  building = tree;
  const entries = await buildIndex(tree, readFile);
  if (building === tree) indexStore.set({ entries, ready: true });
}

/**
 * The index for the workspace tree in `workspace-store`, rebuilt whenever the tree changes
 * (DG-21's live reload refreshes the tree on every file event). `ready` is false until the
 * first build lands.
 */
export function useSearchIndex(): {
  entries: readonly SearchEntry[];
  ready: boolean;
} {
  const tree = useWorkspace((s) => s.tree);
  useEffect(() => {
    if (tree) void refreshSearchIndex(tree);
  }, [tree]);
  return useSyncExternalStore(indexStore.subscribe, indexStore.get);
}
```

**Check:** typecheck → `0`. In the running app's console (async IIFE):

```js
const { buildIndex, rankEntry } = await import("/src/home/search.ts");
const { getTree, readFile } = await import("/src/workspace/client.ts");
const entries = await buildIndex(await getTree(), readFile);
const lakehouse = entries.find((e) => e.path === "examples/lakehouse-aws.yaml");
[
  lakehouse.ids.includes("s3-landing"),
  lakehouse.icons.includes("aws/glue"),
  rankEntry(lakehouse, "s3-landing"),
];
```

→ `[true, true, 0.8]`.

### 3. `src/home/recent-card.tsx` (new)

```tsx
import {
  Card,
  CardMedia,
  Heading,
  Image,
  StatusBadge,
  Text,
  formatLastOpened,
  useLocale,
} from "@elabs-ai/components-ui";
import { Link2Off, Workflow } from "lucide-react";
import { toHash } from "../routes/use-hash";
import { fileUrl, thumbPathOf } from "../workspace/client";
import { folderOf } from "../workspace/workspace-store";

/** The card's strings, in one place (`conventions/i18n-strings`). */
export const RECENT_LABELS = {
  root: "Workspace",
  edited: (when: string) => `Edited ${when}`,
  noPreview: "No preview yet",
  broken: (n: number) =>
    n === 1 ? "1 broken reference" : `${n} broken references`,
} as const;

export interface RecentCardProps {
  path: string;
  title: string;
  /** ms since the epoch (`WorkspaceFile.mtime`). */
  mtime: number;
  /** A thumbnail sits beside the file (`WorkspaceFile.hasThumb`; its path is `thumbPathOf`). */
  hasThumb: boolean;
  /** `use:` targets that name no file in the tree (0 until DG-26 adds `use:`). */
  broken: number;
  /** Heading level inside Home's outline (Home's section headings are h2). */
  level?: 3 | 4;
}

/** The well a card shows when no thumbnail exists yet: the ground, a glyph, a word. */
function NoPreview() {
  return (
    <span className="flex size-full flex-col items-center justify-center gap-1 text-muted-foreground">
      <Workflow aria-hidden="true" className="size-6" />
      <Text variant="meta" tone="muted" as="span">
        {RECENT_LABELS.noPreview}
      </Text>
    </span>
  );
}

/**
 * DG-23 — one recent diagram (plan §3.2): the saved light thumbnail (DG-21, 480×270), title,
 * folder, when it was last edited, and a chip when references are broken. The whole card is
 * one link (stretched-link pattern, as ui `LinkPreview`): Tab reaches it once, Enter opens.
 */
export function RecentCard({
  path,
  title,
  mtime,
  hasThumb,
  broken,
  level = 3,
}: RecentCardProps) {
  const { locale } = useLocale();
  const folder = folderOf(path);
  // `v` changes with the file, so a re-rendered card asks for the new picture (the server
  // ignores unknown params and sends `Cache-Control: no-store`).
  const thumb = hasThumb
    ? `${fileUrl(thumbPathOf(path))}&v=${mtime}`
    : undefined;
  return (
    <Card
      interactive
      // No overflow clip on the card: it would cut the focus ring drawn outside the ::after.
      className="relative flex min-w-0 flex-col"
      data-slot="recent-card"
    >
      <CardMedia
        ground="dots"
        className="block min-h-0 overflow-hidden rounded-t-lg border-b border-border p-0"
      >
        <Image
          src={thumb}
          alt=""
          aspectRatio={16 / 9}
          fit="contain"
          loading="lazy"
          decoding="async"
          fallback={<NoPreview />}
        />
      </CardMedia>
      <div className="flex min-w-0 flex-col gap-1 p-4">
        <Heading
          level={level}
          size="subtitle"
          className="line-clamp-2 break-words"
        >
          <a
            href={toHash({ kind: "doc", path })}
            // Stretched link: the ::after covers the card, and the ring is drawn on it.
            className="after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:focus-ring-static"
          >
            {title}
          </a>
        </Heading>
        <Text variant="meta" tone="muted" className="truncate" translate="no">
          {folder === "" ? RECENT_LABELS.root : folder}
        </Text>
        <Text variant="meta" tone="muted">
          {RECENT_LABELS.edited(formatLastOpened(new Date(mtime), locale))}
        </Text>
        {broken > 0 ? (
          <StatusBadge
            status={{
              label: RECENT_LABELS.broken(broken),
              tone: "warning",
              icon: Link2Off,
            }}
            size="sm"
            className="self-start"
          />
        ) : null}
      </div>
    </Card>
  );
}
```

**Check:** typecheck → `0`; `pnpm --filter @elabs-ai/diagram lint:local 2>&1 | grep -c "focus-ring-only"` → `0`.

### 4. `src/home/health-tiles.tsx` (new)

```tsx
import { useSyncExternalStore, type ReactNode } from "react";
import { Button, MetricCard } from "@elabs-ai/components-ui";
import { Boxes, Link2Off, Shapes, Waypoints, Workflow } from "lucide-react";
import { toHash } from "../routes/use-hash";
import type { WorkspaceHealth } from "./search";

/** The tiles' strings, in one place (`conventions/i18n-strings`). */
export const HEALTH_LABELS = {
  diagrams: "Diagrams",
  components: "Components",
  usages: "Component uses",
  broken: "Broken references",
  catalog: "Catalog entries without description",
  showDiagrams: "Show folders",
  showComponents: "Show components",
  showBroken: "Show what is broken",
  noneBroken: "None",
  openCatalog: "Open the catalog",
  catalogPending: "Counted once the catalog is set up",
} as const;

/** The part of DG-24's catalog contract the tile reads. */
interface CatalogStatsModule {
  catalogService: {
    stats(): { withoutDescription: number };
    subscribe(listener: () => void): () => void;
  };
}

/**
 * DG-24's catalog service when its file exists. An eager glob, not an import: before DG-24
 * merges the pattern matches nothing, the glob is `{}` and the tile shows "—"; once DG-24's
 * `catalog-service.ts` lands the tile counts, with no edit here and no failing import.
 */
const catalogModule = Object.values(
  import.meta.glob<CatalogStatsModule>("../catalog/catalog-service.ts", {
    eager: true,
  }),
)[0];

const noSubscription = () => () => {};

/** Catalog entries without a description, or `undefined` while there is no catalog service. */
function useCatalogWithoutDescription(): number | undefined {
  const service = catalogModule?.catalogService;
  return useSyncExternalStore(
    service ? service.subscribe : noSubscription,
    () => service?.stats().withoutDescription,
  );
}

/** The Home sections a tile jumps to (their headings carry these ids). */
export type HomeSectionId = "home-folders" | "home-components" | "home-broken";

export interface HealthTilesProps {
  /** `undefined` while the tree or the index is still loading. */
  health: WorkspaceHealth | undefined;
  /** Scroll to a Home section and move focus to its heading. */
  onJump: (section: HomeSectionId) => void;
}

function JumpLink({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <Button variant="link" size="sm" className="h-auto px-0" onClick={onClick}>
      {children}
    </Button>
  );
}

/**
 * DG-23 — the workspace's health (plan §3.2): each tile's figure and a link to the list that
 * fixes it. ui `MetricCard` is THE KPI tile (ADR 0012, re-exported by charts); a string value
 * renders verbatim, so the catalog tile shows "—" until DG-24's service exists.
 */
export function HealthTiles({ health, onJump }: HealthTilesProps) {
  const loading = health === undefined;
  const withoutDescription = useCatalogWithoutDescription();
  // Default size ("md"): at "sm" MetricCard drops the icon and the description (the link).
  const tile = { loading, announceLoading: false } as const;
  return (
    <div
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5"
      data-slot="health-tiles"
    >
      <MetricCard
        {...tile}
        label={HEALTH_LABELS.diagrams}
        icon={<Workflow aria-hidden="true" />}
        value={health?.diagrams ?? 0}
        description={
          <JumpLink onClick={() => onJump("home-folders")}>
            {HEALTH_LABELS.showDiagrams}
          </JumpLink>
        }
      />
      <MetricCard
        {...tile}
        label={HEALTH_LABELS.components}
        icon={<Boxes aria-hidden="true" />}
        value={health?.components ?? 0}
        description={
          <JumpLink onClick={() => onJump("home-components")}>
            {HEALTH_LABELS.showComponents}
          </JumpLink>
        }
      />
      <MetricCard
        {...tile}
        label={HEALTH_LABELS.usages}
        icon={<Waypoints aria-hidden="true" />}
        value={health?.usages ?? 0}
        description={
          <JumpLink onClick={() => onJump("home-components")}>
            {HEALTH_LABELS.showComponents}
          </JumpLink>
        }
      />
      <MetricCard
        {...tile}
        label={HEALTH_LABELS.broken}
        icon={<Link2Off aria-hidden="true" />}
        value={health?.broken.length ?? 0}
        description={
          health && health.broken.length > 0 ? (
            <JumpLink onClick={() => onJump("home-broken")}>
              {HEALTH_LABELS.showBroken}
            </JumpLink>
          ) : (
            HEALTH_LABELS.noneBroken
          )
        }
      />
      <MetricCard
        {...tile}
        label={HEALTH_LABELS.catalog}
        icon={<Shapes aria-hidden="true" />}
        value={withoutDescription ?? "—"}
        description={
          withoutDescription === undefined ? (
            HEALTH_LABELS.catalogPending
          ) : (
            <Button asChild variant="link" size="sm" className="h-auto px-0">
              <a href={toHash({ kind: "catalog" })}>
                {HEALTH_LABELS.openCatalog}
              </a>
            </Button>
          )
        }
      />
    </div>
  );
}
```

**Check:** typecheck → `0`. If DG-24 is merged, its `catalogService` must have `stats()` returning `{ withoutDescription }` and `subscribe(listener)` returning an unsubscribe; if not, the glob's type is wrong at runtime — see Stop conditions.

### 5. `src/home/start-from.tsx` (new, from the branch)

```sh
git show 534755b9:apps/diagram/src/home/start-from.tsx > apps/diagram/src/home/start-from.tsx
```

Edits:

- Replace the two lines
  ```ts
  // REFERENCE: the DG-23 builder imports `openDoc` from DG-22's module (planned by DG-22).
  import { openDoc } from "../routes/dg22-stubs";
  ```
  with `import { openDoc } from "<DG-22's module from step 0>";`.
- In `createAndOpen`, after `openDoc(path);`, enter edit mode for `path` with DG-22's mode-store function from step 0. If DG-22 has none, leave the file opening in view mode and write that down in the findings (§3).

Shape of the file: `START_LABELS` ("New diagram", "Untitled diagram", "New from template", "Start from a template", "A copy goes into the current folder and opens for editing.", "Could not create the diagram"); `createAndOpen(create)` (try: `openDoc(await create())`; catch: `toast.error`); `NewDiagramButton` (primary `Button`, `FilePlus` glyph, runs `workspaceActions.create(currentFolder(), START_LABELS.untitled)`); `copyTemplate(example)` (`readFile` → `createUniqueFile(currentFolder(), \`${example.id}.yaml\`, text)`→`refreshTree()`); `TemplateCard`(a`Card interactive`with the example's thumbnail — ui`Image`, fallback `Workflow`— the label in an h3 holding a stretched`<button>`, and the description clamped to three lines); `TemplatePicker`(outline trigger with`LayoutTemplate`, `DialogContent size="xl"`, a 1- then 2-column grid of the four `EXAMPLES`; picking closes the dialog and runs `createAndOpen(() => copyTemplate(example))`).

**Check:** typecheck → `0`; `grep -c "dg22-stubs" apps/diagram/src/home/start-from.tsx` → `0`.

### 6. `src/home/connect-dialog.tsx` (new, from the branch)

```sh
git show 534755b9:apps/diagram/src/home/connect-dialog.tsx > apps/diagram/src/home/connect-dialog.tsx
```

No edits (it imports only ui, lucide and `./connect-info`). Shape: `CONNECT_LABELS`; `SnippetBlock({ text, label, copyLabel })` — a `Text variant="code" as="div" role="region" aria-label tabIndex={0}` with `overflow-x-auto whitespace-pre focus-ring-inset`, an icon `Button` (`aria-label={copyLabel}`, `Copy`/`Check` glyph) driven by `useCopyToClipboard`, and an sr-only `role="status" aria-live="polite"` that says "Copied"; `ConnectDialog()` — outline trigger with `Plug`, `DialogContent size="lg"`, `DialogHeader` (title "Connect an LLM", description), `DialogBody` with four `DialogSection`s: Server URL (`CommandChip`, one host, `labels={{ copy: "Copy server URL", copied: "Copied" }}`), Claude Code (`CommandChip`, "Copy Claude Code command"), Claude Desktop (`SnippetBlock`, "Copy Claude Desktop config", hint "Add this to claude_desktop_config.json, then restart Claude Desktop."), Prompts (a list: `name <argument>` in code type, the description muted).

**Check:** typecheck → `0`.

### 7. `src/home/diagram-search.tsx` (new, from the branch) and DG-22's palette

```sh
git show 534755b9:apps/diagram/src/home/diagram-search.tsx > apps/diagram/src/home/diagram-search.tsx
```

No edits. Shape: `SEARCH_LABELS` ("Search diagrams", placeholder "Search titles, node ids, icons, descriptions…", group "Diagrams", empty "No diagram matches."); `DiagramSearchGroup({ entries, query, onOpen })` — a `CommandGroup` with one `CommandItem` per entry (`value={entry.path}`, `keywords={[title, ...ids, ...labels, ...icons]}`, `Boxes` or `Workflow` glyph, title, and a muted second line "node s3-landing · examples/lakehouse-aws.yaml" from `matchOf`); `DiagramSearchDialog({ open, onOpenChange, entries, onOpen })` — `CommandDialog filter={diagramFilter(entries)} title="Search diagrams"` with a controlled `CommandInput`, `CommandEmpty` and the group.

Then, in DG-22's palette file (step 0), add the group inside its `CommandList`:

```tsx
// DG-23 — every diagram, by title, node id, node title, icon or description.
<DiagramSearchGroup entries={entries} query={query} onOpen={openDoc} />
```

with `const { entries } = useSearchIndex();` in that component, and `query` = the palette's input value if it keeps one (else `""`: only the "what matched" line is lost). Leave the palette's own `filter` as it is: cmdk's default filter matches the items' `keywords`, which carry the ids.

**Check:** typecheck → `0`; `git diff --stat -- <palette file>` shows only the added lines.

### 8. `src/home/components-panel.tsx` (new, from the branch)

```sh
git show 534755b9:apps/diagram/src/home/components-panel.tsx > apps/diagram/src/home/components-panel.tsx
```

Edit: replace the two lines

```ts
// REFERENCE: the DG-23 builder imports `toHash` from "../routes/use-hash" (planned by DG-22).
import { toHash } from "../routes/dg22-stubs";
```

with `import { toHash } from "../routes/use-hash";`.

Shape: `COMPONENTS_LABELS` ("Used in N diagram(s)", "Diagrams using <name>", "No components yet", "A diagram saved under components/ becomes a component that other diagrams can reuse."); `UsedIn` (0 → muted text; else a link-style `PopoverTrigger` opening a list of links to each diagram); `ComponentsPanel({ entries })` — `StatePanel kind="empty"` with `Boxes` when there are no `component` entries, else a `divide-y divide-border-strong` list: a 96 px `Image` thumbnail (fallback `Boxes`), the name as a `focus-ring` link, and `UsedIn`.

**Check:** typecheck → `0`.

### 9. `src/home/home-view.tsx` (new, from the branch)

```sh
git show 534755b9:apps/diagram/src/home/home-view.tsx > apps/diagram/src/home/home-view.tsx
```

Edits:

- Replace the two lines
  ```ts
  // REFERENCE: the DG-23 builder imports these from DG-22's modules (planned by DG-22).
  import { openDoc, toHash } from "../routes/dg22-stubs";
  ```
  with `import { toHash } from "../routes/use-hash";` and `import { openDoc } from "<DG-22's module from step 0>";`.
- In the Folders section, replace the comment `{/* REFERENCE: the builder renders DG-22's WorkspaceTree … */}` and the `<ul>` after it with DG-22's `<WorkspaceTree />` (with whatever props DG-22 gives it). If `WorkspaceTree` only works inside the sidebar (it needs the `Sidebar` context), keep the branch's plain folder list, delete only the comment, and write that down in the findings (§4). Remove the then-unused `Folder` import if you replace the list.
- If DG-22 exports a way to open its ⌘K palette, the hero `CommandTrigger`'s `onClick` calls it and the `DiagramSearchDialog` at the end of the view (with its `searchOpen` state) is removed. Otherwise leave both.

Shape: `HOME_LABELS`; `RECENTS_SHOWN = 8`; `recentFiles(recents, files)`; `jumpTo(id)` (scroll the heading into view, focus it); `SectionHeading` (h2, `size="subtitle"`, `tabIndex={-1}`, `rounded-sm focus-ring`); `HomeView()` reads `tree`, `recents`, `useSearchIndex()`, refreshes the tree once if it is `null`, and renders: header (h1 "Home", hero row), Recent (`StatePanel kind="loading"` while `tree === null`, `StatePanel kind="empty"` "No diagrams yet" / "Start a new diagram or copy a template." when empty, else the grid of `RecentCard`s inside `<ul>`/`<li className="flex">`), Workspace health (`HealthTiles` with `onJump={jumpTo}`), Folders beside Components, Broken references (only when any; a link per diagram plus "use: <target> names no file"), and the search dialog.

**Check:** typecheck → `0`; `grep -rn "dg22-stubs\|REFERENCE" apps/diagram/src/home` prints nothing.

### 10. `src/app.tsx` — Home replaces DG-22's placeholder

Where DG-22 renders the Home placeholder for `{ kind: "home" }`, render `<HomeView />` instead (import `{ HomeView } from "./home/home-view"` with a `// DG-23` comment). Home must scroll vertically inside the shell: if DG-22's container does not scroll, wrap it in `<div className="min-h-0 flex-1 overflow-y-auto">`.

**Check:** typecheck → `0`; `grep -c "HomeView" apps/diagram/src/app.tsx` → `2` (import and use); the placeholder's text no longer appears in `app.tsx`.

### 11. `docs/findings/DG-23-home.md` (new)

Write these sections (fill §3 and §4 from what step 0 found):

```md
# DG-23 — Home: library gaps and open points

## 1. No named copy button for a multi-line block (P4)

`CommandChip` copies one line. editor's `CopyButton` names every button "Copy", so two
on one dialog cannot be told apart. The Claude Desktop block uses `useCopyToClipboard`
with an icon `Button` and its own `aria-label`. A `CopyButton` with a `label` prop, or a
multi-line `CommandChip`, would close this.

## 2. `use:` is a text scan until DG-26

"Used in N", component uses and broken references come from `use:` lines found in the
text (`search.ts` `USE_LINE`). DG-26's resolver replaces the scan; the component
description column waits for its `component:` block.

## 3. Edit mode after "New"

<which mode-store function opens a new file in edit mode, or: "DG-22 has none; new files open in view mode">

## 4. Folders on Home

<"DG-22's WorkspaceTree", or why the plain list stayed>

## 5. Maintainer question — Claude Desktop config

`connect-info.ts` shows `{ "mcpServers": { "atlas": { "url": … } } }`. Some Claude
Desktop builds only start local processes and need the `mcp-remote` bridge instead.
One constant changes it.
```

**Check:** `grep -c "P4" apps/diagram/docs/findings/DG-23-home.md` → `1`; §3 and §4 have no placeholder text left.

### 12. Browser checks

Dev server `pnpm --filter @elabs-ai/diagram dev` (http://localhost:5180), agent-browser at 1440×900, visible tab, a fresh `open` before each check (`docs/verified-apis.md` → **Browser checks**).

- **12a — Home, light.** Open `http://localhost:5180/#home`. There is one h1 "Home"; the hero buttons are named "Search diagrams", "New diagram", "New from template", "Connect an LLM"; the section headings read Recent, Workspace health, Folders, Components. Recent shows the four examples. Screenshot.
- **12b — thumbnails for three examples.** In the light theme, open each of `examples/lakehouse-aws.yaml`, `examples/analytics-cloud-data-gateway.yaml` and `examples/clickhouse-cloud-stack.yaml`, add a comment line `# thumb` at the end in edit mode, wait for "Saved", delete the line, wait for "Saved" and 12 more seconds. Back on Home the three cards show pictures: each card's `img` has `complete === true` and `naturalWidth === 480`. `git status --short apps/diagram/workspace` lists exactly the three new `.thumb.png` files and no `.yaml`. Commit the three PNGs. Screenshot.
- **12c — keyboard.** From the search trigger, Tab moves through the hero buttons, then once per recent card (the card's link, `a[href^="#d/"]`), with a ring around the whole card (screenshot one). Enter on the lakehouse card sets `location.hash` to `#d/examples/lakehouse-aws.yaml`.
- **12d — health.** `[data-slot="health-tiles"]` reads "Diagrams 4 … Components 0 … Component uses 0 … Broken references 0 None …" on a clean checkout (Diagrams counts every `.yaml` outside `components/`, so a local extra file raises it; compare with `git ls-files apps/diagram/workspace`). Activating "Show folders" makes `document.activeElement.id === "home-folders"`. The catalog tile shows "—" and "Counted once the catalog is set up" before DG-24 merges, and a number with "Open the catalog" (`href="#catalog"`) after.
- **12e — search.** Activate "Search diagrams", type `s3-l`: the first item is the lakehouse diagram and its second line reads "node s3-landing · examples/lakehouse-aws.yaml". Enter sets the hash to `#d/examples/lakehouse-aws.yaml`. Then press ⌘K anywhere in the shell, type `s3-landing`: DG-22's palette shows the same diagram under "Diagrams".
- **12f — Connect an LLM.** The dialog shows `http://localhost:5180/mcp`, the command `claude mcp add --transport http atlas http://localhost:5180/mcp`, the JSON block and the three prompt names. The copy buttons are named "Copy server URL", "Copy Claude Code command", "Copy Claude Desktop config"; the JSON region takes focus with Tab. Esc closes and focus returns to "Connect an LLM".
- **12g — New from template.** Pick "ClickHouse Cloud stack": a new file `<current folder>/clickhouse-cloud-stack-2.yaml` (or without `-2` at the root) appears in the tree and opens (in edit mode if §3 found a way). Then trash it (DG-22's tree menu, or `(await import("/src/workspace/workspace-store.ts")).workspaceActions.trash(path)`).
- **12h — New diagram.** "New diagram" creates `<current folder>/untitled-diagram.yaml` with `diagram: "0"` and `title: "Untitled diagram"` and opens it. Trash it after.
- **12i — dark theme.** Switch to dark and repeat 12a. Screenshot.
- **12j — phone width.** At 390×844, `document.documentElement.scrollWidth <= innerWidth` on Home, and the cards stack in one column.

**Check:** each expected value above; screenshots of 12a, 12b, 12c and 12i in the PR; `git status` clean apart from the three committed PNGs.

### 13. Gates

```sh
pnpm --filter @elabs-ai/diagram typecheck:local      # exit 0, no "error TS"
pnpm --filter @elabs-ai/diagram lint:local           # the count from step 0, no new warning
pnpm brand-ui audit --strict apps/diagram/src        # "--strict: exiting 0 (0 blocking style + 0 content-slop)."
pnpm exec prettier --check apps/diagram              # "All matched files use Prettier code style!"
```

**Check:** all four as commented; `git diff --name-only diagram/atlas-integrate -- apps/diagram` lists only paths in `touches` (plus the palette file from step 0).

## Acceptance

- Home renders the recents with real thumbnails after three diagrams were saved (12b), and designed "No preview yet" art where none exist (12a).
- Keyboard: every recent card is one Tab stop with a visible ring, and Enter opens it (12c); a health tile's link moves focus to its section (12d); the Connect dialog returns focus on close (12f).
- Health tiles show the workspace's figures and link to the fix (12d); the catalog tile needs no edit when DG-24 lands.
- "New from template" and "New diagram" create a file in the current folder and open it (12g, 12h).
- Search finds a node id from Home and from the ⌘K palette (12e).
- Light and dark screenshots (12a, 12i); no horizontal scroll at phone width (12j); step 13's gates pass.

## Test / gate

Step 13's four commands and step 12's recorded checks.

## Stop conditions

- A step's Check fails, or the diff touches a path not in `touches`: stop and report.
- `toHash` or `openDoc` is missing, or `toHash({ kind: "doc", path })` does not produce `#d/<path>`: stop and report DG-22's names.
- DG-22 has no ⌘K palette file to mount the group in: stop and ask (Home's own dialog alone does not meet "search in the palette").
- DG-24 is merged and its `catalogService` lacks `stats().withoutDescription` or `subscribe`: stop (the tile's glob type would lie).
- Anything needs a new dependency: stop.
- Committing the thumbnails would also change a `.yaml` file: stop (the comment line was not removed).

## Notes for later items

- **DG-24** can count an entry's usages from this index: `useSearchIndex().entries.filter((e) => e.icons.includes(name))`. If DG-24 merges first, its `usages(name)` waits for this item.
- **DG-26** replaces the `use:` text scan (`USE_LINE`, `resolvesTo`, `usersOf`) with its resolver and adds the components' description column.
- **DG-29** fills DG-22's palette further; the "Diagrams" group stays.
- **DG-35** imports `ATLAS_MCP_URL`, `CLAUDE_CODE_COMMAND`, `CLAUDE_DESKTOP_CONFIG` and `ATLAS_PROMPTS` from `home/connect-info.ts` if it needs them; it does not edit Home files.

## Orchestrator notes and carry-forward (folded in)

- Opus. This rewrite is the hardening the orchestrator note asked for.
- **Runs in parallel with DG-35 → DG-24 → DG-25**: no shared file; `home/connect-info.ts` is DG-23's, and the catalog count needs no edit from either side.
- **Plan §3.2 kept:** recents with thumbnails, folder tree beside components, health tiles that link, start-from, search. "Describe it" is "Connect an LLM" (V14).
- `workspace/workspace-store.ts` was in the old `touches` for usages and health; both live in `home/search.ts`, so the store is read only.
- **Keep branch `diagram/harden-w1-ui` (534755b9) until this item is merged** (orchestrator, 2026-09-27): steps 5–9 read files from it with `git show`. Delete the branch only after DG-23 and DG-25 are on main.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-23-home.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-23
title: "Home: recents with thumbnails, folder tree + components, health tiles, start-from, search"
status: done
release: R1 week 5 (slimmed 2026-09-27 — see the R1 scope box; re-harden before dispatch)
priority: P0
effort: M (2–3 days)
wave: 1
depends_on: [DG-21, DG-22]
blocks: [DG-34]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/home/connect-info.ts (new — the MCP URL, the client snippets, the three prompt names; DG-35 may import it, never edits it)
  - apps/diagram/src/home/search.ts (new — the workspace index, its ranking, health figures, "used in")
  - apps/diagram/src/home/recent-card.tsx (new)
  - apps/diagram/src/home/health-tiles.tsx (new — reads DG-24's catalog service through an eager glob)
  - apps/diagram/src/home/start-from.tsx (new — "New diagram", "New from template")
  - apps/diagram/src/home/connect-dialog.tsx (new — "Connect an LLM")
  - apps/diagram/src/home/diagram-search.tsx (new — the "Diagrams" palette group and Home's search dialog)
  - apps/diagram/src/home/components-panel.tsx (new)
  - apps/diagram/src/home/home-view.tsx (new)
  - apps/diagram/src/app.tsx (existing, DG-22 — the Home placeholder becomes `<HomeView />`)
  - DG-22's ⌘K palette file (existing, DG-22 — one mount of `<DiagramSearchGroup>`; step 0 finds its name)
  - apps/diagram/workspace/examples/*.thumb.png (new — three generated thumbnails, step 12b; the workspace README says thumbnails are versioned with the diagram)
  - apps/diagram/docs/findings/DG-23-home.md (new)
  - read only — src/workspace/client.ts, src/workspace/workspace-store.ts, src/examples/index.ts, src/routes/use-hash.ts, src/shell/workspace-tree.tsx, src/shell/mode-store.ts, src/catalog/catalog-service.ts
source: apps/diagram/docs/2026-09-27-atlas-v2-plan.md §3.2, V8, V14
hardened: 2026-09-27 against diagram/atlas-integrate 61702bd1, re-checked at d2f7f0e2 (thumbnails are PNG now; this item only calls `thumbPathOf`); the code is branch diagram/harden-w1-ui at 534755b9 — typechecked, linted at the 12-warning baseline, audited, Prettier-clean; Home driven in Chromium on :5193 in light and dark with local stand-ins for DG-22's route names and DG-24's catalog service
```
