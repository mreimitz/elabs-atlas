---
type: "Roadmap Item"
title: "Undo/redo, share URL (compressed YAML in the hash), load/save .yaml"
description: "Undo/redo, share URL (compressed YAML in the hash), load/save .yaml"
tags: ["roadmap","DG-16","P1"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P1"
effort: "S (1 day)"
depends_on: ["DG-14"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §6, §10 (persistence: files + URL hash, no backend)"
---


# DG-16 Undo, share, files

Read `docs/verified-apis.md` → **Wave 3 (DG-14 … DG-18)**, **ui**, **State (DG-12)** and **Browser checks**, then DG-14's item (Design "Wave-3 seams", step 8's helpers). DG-14 must be merged first: undo restores text through `editActions.applyEdit`, keyboard delete comes back in DG-14, `focusCanvasElement` and `WORKSPACE_ID` are DG-14's, and the toast host is DG-14's `<Toaster />` in `main.tsx`. This item runs in parallel with DG-15, DG-17 and DG-18 (the report's parallel-safety plan). It is the only wave-3 item that edits `main.tsx`, `focus-canvas.ts` and the store; in `top-bar.tsx` it replaces only its own slot lines.

Every code block below is copied from branch `diagram/harden3-w3-dg16` (commit 29d9986c: DG-14's code de5a482d plus this item). `git diff de5a482d diagram/harden3-w3-dg16 -- apps/diagram` is exactly steps 1–6. It typechecked, linted, passed Prettier and the audit on its own; step 7's checks were driven on the merged DG-14…18 tree. **Type the files in exactly as given** (or cherry-pick the branch's commit after `de5a482d` onto `diagram/integrate` once DG-14 is merged, then run every Check). Do not redesign.

## Finding

- **Text is the one source of truth** (plan D2), so undo is a text history. `diagramStore` (`state/diagram-store.ts:56`) holds `text`, `loadedText` and `loadCount`; `loadText` bumps `loadCount`, which marks a new document. DG-14's `editActions.applyEdit` flushes a pending compile and applies a text edit at once. `registry/blocks/flow-builder/use-undo-redo.ts` is a node-level precedent, not used: a text history is simpler and covers every edit.
- **Monaco keeps its own undo stack** while it has focus, and merges programmatic edits into one step (DG-14 findings §8).
- **No backend** (plan §10). `CompressionStream` / `DecompressionStream("deflate-raw")` are platform APIs (only Chromium was driven); base64url is done by hand (`btoa`). The DG-18 hash `#present` must be able to sit next to `doc`.
- **ui.** `IconButton` (`packages/ui/src/components/icon-button/icon-button.tsx:17`, `label` L30) has no slot for a shortcut hint (findings §1). `ConfirmDialog` (`confirm-dialog.tsx:91`) has no trigger, so focus falls to `<body>` on close (findings §3; DG-13's workaround). `toast` (`sonner.tsx:103`) is dropped if published before `<Toaster />` subscribes (findings §2); DG-14 mounts it before `<App />`. `DropdownMenu*` from `packages/ui/src/index.ts:192`.
- **Focus after undo.** An element an undo brings back is staged invisible until its layout lands (DG-12 `stageGraph`), and an invisible element takes no focus: DG-14's `focusCanvasElement` stopped at the first try.

## Design (binding)

- **A text history** (`state/history.ts`). Every change to the store's text is a step: typing, an inspector edit, a canvas delete, a DG-15 drag or re-layout, a top-bar toggle. Changes less than `COALESCE_MS = 500` apart are one step; a burst that ends where it began leaves no step. `HISTORY_LIMIT = 200`, oldest dropped first. Loading a document (an example, a file, a share link) starts a new history. — Plan D2; the item's numbers.
- **Undo and redo restore text through `editActions.applyEdit(() => text)`.** — DG-14's one edit path; the compile and canvas follow as for any edit.
- **Keys.** ⌘/Ctrl+Z undoes; ⇧⌘/Ctrl+Z and Ctrl+Y redo — anywhere except Monaco, a form field or an open dialog, which keep their own. Monaco's own undo is a text change, so it also becomes a step here. — The split the item asked to document.
- **Focus follows only when the key came from the canvas** (or `<body>` / the workspace, where a delete leaves it): to the first element the step brought back, else to the canvas element that had focus. `focusCanvasElement` keeps trying until the element actually has focus (30 frames), then falls back to the workspace. — Carry-forward: undo covers keyboard delete and restores focus to the restored element.
- **Undo and Redo buttons** are ghost `IconButton`s with `aria-disabled` (not `disabled`: the last undo would disable the focused button and drop focus to `<body>`) and `aria-keyshortcuts`. No visible `Kbd`: `IconButton` has no slot, and a shortcut in `label` would join the accessible name. — Findings §1; the item's "Kbd hints" become `aria-keyshortcuts`, marked `P4`.
- **Share link = `#doc=<deflate-raw, base64url>`**, read with `URLSearchParams` so `present` (DG-18) can follow. The hash is written **only** by "Copy share link", through `location.replace` (no reload, no new Back step), then copied to the clipboard with a toast giving the length; if the clipboard refuses, the toast says the link is in the address bar. — Item: hash updates off by default.
- **Decoding is bounded**: more than `MAX_DOC_BYTES = 1_000_000` inflated bytes, malformed base64 or invalid UTF-8 throws. — A crafted link must not freeze the tab.
- **Startup link.** `main.tsx` awaits `loadSharedDoc()` before the first render; the history starts after it, so Undo stops at the shared document. A link that cannot be read leaves the example and shows one toast once the Toaster is mounted (`takeBootFailure`). — No flash of the seed; findings §2.
- **A link pasted into an open tab** (only the hash changes) opens like a file.
- **Opening over edits asks first.** "Open “<name>”?" (destructive, "Replace my edits" / "Keep editing"); unedited text is replaced at once. Focus returns by hand after the dialog. — DG-13's examples do the same; findings §3.
- **Files.** "Open…" clicks a hidden `<input type="file" accept=".yaml,.yml,application/yaml,text/yaml">`; the file must be UTF-8 and at most `MAX_DOC_BYTES`. "Save as YAML" downloads the text byte for byte as `<title slug>.yaml` (`diagram.yaml` without a title) and marks it saved (`fileActions.markSaved` → `loadedText = text`). No File System Access API. — One path that works in every browser; the item made it optional.
- **Edited = `text !== loadedText`**; a `beforeunload` guard asks while edited. — Item change 3.
- **Top bar (DG-14 slots).** `DocumentControls` is always mounted (it owns the file input, the dialog and the `hashchange` listener) and takes `compact`: the wide bar shows Undo, Redo and a "File" menu; the compact bar keeps Undo and Redo and puts Open…, Save as YAML and Copy share link first in "Diagram options" (`DocumentMenuItems`).
- **DG-12's rules.** No node writer, no fit; `deleteKeyCode` untouched.

## Steps

### 1. `src/state/diagram-store.ts` — `fileActions` (appended)

```diff
diff --git a/apps/diagram/src/state/diagram-store.ts b/apps/diagram/src/state/diagram-store.ts
--- a/apps/diagram/src/state/diagram-store.ts
+++ b/apps/diagram/src/state/diagram-store.ts
@@ -186,3 +186,12 @@ export const editActions = {
     diagramStore.set((state) => ({ revealRequest: state.revealRequest + 1 }));
   },
 };
+
+// ── DG-16 ───────────────────────────────────────────────────────────────────────────────
+
+export const fileActions = {
+  /** Saved to a file: the current text is the one "loaded" (not edited), no new canvas. */
+  markSaved() {
+    diagramStore.set((state) => ({ loadedText: state.text }));
+  },
+};
```

**Check:** `pnpm --filter @elabs-ai/diagram typecheck:local 2>&1 | grep -c "error TS"` → `0`; the DG-14 section above is unchanged (`git diff de5a482d -- apps/diagram/src/state/diagram-store.ts | grep -c "^-[^-]"` → `0`).

### 2. `src/panes/focus-canvas.ts` — wait until the element has focus

```diff
diff --git a/apps/diagram/src/panes/focus-canvas.ts b/apps/diagram/src/panes/focus-canvas.ts
--- a/apps/diagram/src/panes/focus-canvas.ts
+++ b/apps/diagram/src/panes/focus-canvas.ts
@@ -21,9 +21,11 @@ export function focusCanvasElement(id: string | null): void {
   let frames = MAX_FRAMES;
   const attempt = () => {
     const element = id === null ? null : canvasElement(id);
-    if (element) {
-      element.focus();
-    } else if (id !== null && --frames > 0) {
+    element?.focus();
+    // DG-16: an element restored by undo is staged invisible until its layout lands, and
+    // an invisible element takes no focus: keep trying until it has it.
+    if (element && document.activeElement === element) return;
+    if (id !== null && --frames > 0) {
       requestAnimationFrame(attempt);
     } else {
       document.getElementById(WORKSPACE_ID)?.focus();
```

**Check:** typecheck → `0`.

### 3. `src/state/history.ts` (new)

```ts
/**
 * DG-16 — undo and redo as a TEXT history (plan D2: the YAML is the one source of truth).
 * Every change to the store's text is a step: typing, an inspector edit, a canvas delete,
 * a drag or a re-layout under `layout: manual`, a top-bar toggle. Changes less than
 * `COALESCE_MS` apart are one step, so a typed word or a burst of arrow-key moves undoes
 * at once. Loading a document (an example, a file, a share link) starts a new history.
 *
 * Monaco keeps its own history while it has focus: ⌘/Ctrl+Z inside the editor is Monaco's,
 * outside it is this one. Monaco's own undo is a text change like any other, so it
 * becomes a step here too.
 */
import { useSyncExternalStore } from "react";
import { focusCanvasElement } from "../panes/focus-canvas";
import { WORKSPACE_ID } from "../shell/diagram-shell";
import { createStore } from "./create-store";
import type { CompiledDiagram } from "./compile-text";
import { diagramStore, editActions } from "./diagram-store";

/** Steps kept; the oldest is dropped first. */
export const HISTORY_LIMIT = 200;
/** Text changes closer together than this are one step. */
export const COALESCE_MS = 500;

interface Counts {
  undo: number;
  redo: number;
}

const counts = createStore<Counts>({ undo: 0, redo: 0 });
let past: string[] = [];
let future: string[] = [];
/** The text the history last saw. */
let current = "";
let lastChange = Number.NEGATIVE_INFINITY;
let loadCount = -1;
let restoring = false;

function publish() {
  counts.set({ undo: past.length, redo: future.length });
}

function onStoreChange() {
  const state = diagramStore.get();
  if (state.loadCount !== loadCount) {
    loadCount = state.loadCount;
    past = [];
    future = [];
    current = state.text;
    lastChange = Number.NEGATIVE_INFINITY;
    publish();
    return;
  }
  if (state.text === current) return;
  const now = performance.now();
  if (!restoring) {
    if (now - lastChange > COALESCE_MS) {
      past.push(current);
      if (past.length > HISTORY_LIMIT) past.shift();
    } else if (past.at(-1) === state.text) {
      past.pop(); // the burst ended where it began: nothing to undo
    }
    future = [];
    lastChange = now;
  }
  current = state.text;
  publish();
}

/** Start recording. Called once, before the first render (main.tsx). */
export function installHistory(): () => void {
  loadCount = -1;
  onStoreChange();
  return diagramStore.subscribe(onStoreChange);
}

/** Every node and edge id the canvas draws. */
function drawnIds(compiled: CompiledDiagram): Set<string> {
  const graph = compiled.graph;
  return new Set([
    ...(graph?.nodes.map((node) => node.id) ?? []),
    ...(graph?.edges.map((edge) => edge.id) ?? []),
  ]);
}

/** The canvas node or edge that has focus, if any. */
function focusedCanvasId(): string | null {
  const active = document.activeElement;
  const element = active?.closest<HTMLElement>(".react-flow__node, .react-flow__edge");
  return element?.dataset.id ?? null;
}

/**
 * Put `text` back as one text edit. With `focus`, keyboard focus follows the change: to
 * the first element the step brought back (an undone delete), else back to the canvas
 * element that had it (a re-layout may re-render it).
 */
function restore(text: string, focus: boolean) {
  const before = drawnIds(diagramStore.get().drawn);
  const had = focusedCanvasId();
  restoring = true;
  try {
    editActions.applyEdit(() => text);
  } finally {
    restoring = false;
  }
  lastChange = Number.NEGATIVE_INFINITY; // the next edit is a new step
  if (!focus) return;
  const back = [...drawnIds(diagramStore.get().drawn)].find((id) => !before.has(id));
  if (back !== undefined) focusCanvasElement(back);
  else if (had !== null) focusCanvasElement(had);
}

export const historyActions = {
  /** `focus`: move keyboard focus to what the step brought back (keyboard use). */
  undo(focus = false): boolean {
    const text = past.pop();
    if (text === undefined) return false;
    future.push(current);
    restore(text, focus);
    publish();
    return true;
  },
  redo(focus = false): boolean {
    const text = future.pop();
    if (text === undefined) return false;
    past.push(current);
    restore(text, focus);
    publish();
    return true;
  },
};

export function useHistoryCounts(): Counts {
  return useSyncExternalStore(counts.subscribe, counts.get);
}

/** Where ⌘/Ctrl+Z belongs to someone else: Monaco, a form field, an open dialog. */
function ownsUndo(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      '.monaco-editor, input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"]',
    ) !== null
  );
}

/** The key came from the canvas, or from nowhere in particular (after a delete). */
function fromCanvas(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target === document.body || target.id === WORKSPACE_ID || target.closest(".react-flow") !== null
  );
}

/**
 * ⌘/Ctrl+Z undoes, ⇧⌘/Ctrl+Z and Ctrl+Y redo, anywhere but in Monaco, a form field or a
 * dialog. Focus follows the change only when the key came from the canvas.
 */
export function onHistoryKeyDown(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return;
  const key = event.key.toLowerCase();
  const redo = (key === "z" && event.shiftKey) || (key === "y" && event.ctrlKey);
  if ((key !== "z" && !redo) || ownsUndo(event.target)) return;
  event.preventDefault();
  const focus = fromCanvas(event.target);
  if (redo) historyActions.redo(focus);
  else historyActions.undo(focus);
}
```

**Check:** typecheck → `0`; `grep -cE "HISTORY_LIMIT = 200|COALESCE_MS = 500" apps/diagram/src/state/history.ts` → `2`.

### 4. `src/io/share-url.ts` and `src/io/files.ts` (new)

`src/io/share-url.ts`:

```ts
/**
 * DG-16 — a share link carries the YAML itself (plan §10: no backend): the text is
 * compressed with the platform's `CompressionStream("deflate-raw")` and base64url-encoded
 * into the hash, `#doc=<…>`. The hash is written only by "Copy share link", never on every
 * edit. The hash is read as `key=value` pairs (`URLSearchParams`), so a later parameter
 * (DG-18 `present`) can sit next to `doc`.
 */
import { diagramActions } from "../state/diagram-store";

/** The hash parameter that holds the document. */
export const DOC_PARAM = "doc";

/** Refuse to inflate more than this: a crafted link must not blow up the tab. */
export const MAX_DOC_BYTES = 1_000_000;

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

/** The text, compressed and base64url-encoded. */
export async function encodeDoc(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return toBase64Url(new Uint8Array(await new Response(stream).arrayBuffer()));
}

/** The inverse of `encodeDoc`; throws on a malformed value or past `MAX_DOC_BYTES`. */
export async function decodeDoc(value: string): Promise<string> {
  const stream = new Blob([fromBase64Url(value)])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value: chunk } = await reader.read();
    if (done) break;
    size += chunk.byteLength;
    if (size > MAX_DOC_BYTES) {
      await reader.cancel();
      throw new Error(`The shared document is larger than ${MAX_DOC_BYTES} bytes.`);
    }
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** The `doc` value in a hash (`#doc=…&…`), or `null`. */
export function docParam(hash: string): string | null {
  return new URLSearchParams(hash.replace(/^#/, "")).get(DOC_PARAM);
}

/** This page's URL with the hash `#doc=<text>` (a dev route such as `#icons` is dropped). */
export async function shareUrl(text: string): Promise<string> {
  const params = new URLSearchParams({ [DOC_PARAM]: await encodeDoc(text) });
  const { origin, pathname, search } = window.location;
  return `${origin}${pathname}${search}#${params.toString()}`;
}

let bootFailed = false;

/**
 * Startup: a `#doc=` link replaces the example seed before the first render (main.tsx).
 * A link that cannot be read leaves the seed; `takeBootFailure` tells the UI once.
 */
export async function loadSharedDoc(): Promise<void> {
  const value = docParam(window.location.hash);
  if (value === null) return;
  try {
    diagramActions.loadText(await decodeDoc(value));
  } catch {
    bootFailed = true;
  }
}

/** `true` once when the startup link could not be read. */
export function takeBootFailure(): boolean {
  const failed = bootFailed;
  bootFailed = false;
  return failed;
}
```

`src/io/files.ts`:

```ts
/**
 * DG-16 — open and save `.yaml` files (plan §10: no backend). Open reads the file the
 * person picked in a file input; Save downloads the text as it is, byte for byte, named
 * after the diagram's title. React-free.
 */
import { MAX_DOC_BYTES } from "./share-url";

/** The file input's `accept`. */
export const YAML_ACCEPT = ".yaml,.yml,application/yaml,text/yaml";

/** `Lakehouse on AWS` → `lakehouse-on-aws.yaml`; no title → `diagram.yaml`. */
export function yamlFileName(title: string | undefined): string {
  const slug = (title ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return `${slug || "diagram"}.yaml`;
}

/** The file's text; throws past `MAX_DOC_BYTES` or when it is not UTF-8. */
export async function readYamlFile(file: File): Promise<string> {
  if (file.size > MAX_DOC_BYTES) {
    throw new Error(`The file is larger than ${MAX_DOC_BYTES} bytes.`);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
}

/** Download `text` as `name`, unchanged. */
export function downloadYaml(text: string, name: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/yaml" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Revoked on the next task: the download has started from the click.
  setTimeout(() => URL.revokeObjectURL(url));
}

/** Ask before the tab closes or reloads while `edited()` (the browser shows its own prompt). */
export function guardUnload(edited: () => boolean): () => void {
  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    if (edited()) event.preventDefault();
  };
  window.addEventListener("beforeunload", onBeforeUnload);
  return () => window.removeEventListener("beforeunload", onBeforeUnload);
}
```

**Check:** typecheck → `0`; `grep -c "from \"react\"" apps/diagram/src/io/files.ts apps/diagram/src/io/share-url.ts` → `0` each.

### 5. `src/io/document-controls.tsx` (new) and `src/shell/top-bar.tsx` (DG-14's slots)

`src/io/document-controls.tsx`:

```tsx
/**
 * DG-16 — the top bar's document controls: Undo and Redo (the text history), and a File
 * menu with Open…, Save as YAML and Copy share link. Opening over edited text asks first,
 * like DG-13's examples. A share link pasted into this tab (only the hash changes, so the
 * page does not reload) opens the same way. The compact top bar keeps Undo and Redo and
 * shows the File actions in its options menu (`DocumentMenuItems`).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, Download, FolderOpen, Link, Redo2, Undo2 } from "lucide-react";
import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@elabs-ai/components-ui";
import { diagramActions, diagramStore, fileActions } from "../state/diagram-store";
import { historyActions, useHistoryCounts } from "../state/history";
import { downloadYaml, readYamlFile, yamlFileName, YAML_ACCEPT } from "./files";
import { decodeDoc, docParam, shareUrl, takeBootFailure } from "./share-url";

/** The controls' strings, in one place (`conventions/i18n-strings`). */
const DOCUMENT_LABELS = {
  undo: "Undo",
  redo: "Redo",
  file: "File",
  open: "Open…",
  save: "Save as YAML",
  share: "Copy share link",
  sharedLink: "the shared link",
  replaceTitle: (name: string) => `Open “${name}”?`,
  replaceDescription: "Your edits to the current diagram will be replaced. This cannot be undone.",
  replaceConfirm: "Replace my edits",
  keepEditing: "Keep editing",
  copied: "Share link copied",
  copiedDetail: (length: number) =>
    `${length} characters. The diagram travels inside the link; nothing is uploaded.`,
  copyFailed: "Could not copy the link",
  copyFailedDetail: "The link is in the address bar.",
  openFailed: (name: string) => `Could not open “${name}”`,
  linkFailed: "This share link could not be read",
  linkFailedDetail: "The diagram you had open is still here.",
  linkFailedAtStart: "The example diagram is shown instead.",
} as const;

interface IncomingDoc {
  name: string;
  text: string;
}

function save() {
  const { text, compiled } = diagramStore.get();
  downloadYaml(text, yamlFileName(compiled.ast?.title));
  fileActions.markSaved();
}

async function share() {
  const url = await shareUrl(diagramStore.get().text);
  // A fragment navigation that replaces this entry: no reload, no new Back step. The
  // `hashchange` it fires finds the same text and does nothing.
  window.location.replace(url);
  try {
    await navigator.clipboard.writeText(url);
    toast.success(DOCUMENT_LABELS.copied, {
      description: DOCUMENT_LABELS.copiedDetail(url.length),
    });
  } catch {
    toast.error(DOCUMENT_LABELS.copyFailed, { description: DOCUMENT_LABELS.copyFailedDetail });
  }
}

/** Opens the platform file picker: the always-mounted `DocumentControls` registers it. */
let pickFile: (() => void) | null = null;

export interface DocumentControlsProps {
  /** The compact top bar: Undo and Redo only; the File actions are in its options menu. */
  compact: boolean;
}

/**
 * Always mounted: it owns the file input, the replace dialog and the share-link listener,
 * whichever bar is showing.
 */
export function DocumentControls({ compact }: DocumentControlsProps) {
  const { undo, redo } = useHistoryCounts();
  const [pending, setPending] = useState<IncomingDoc | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  // P4: library gap — ConfirmDialog has no trigger, so Radix returns focus to none and it
  // lands on <body> (DG-13's workaround, docs/findings/DG-13-examples-review.md).
  const returnFocusTo = useRef<HTMLElement | null>(null);

  /** Replace the text, asking first when it has edits (the destructive-action rule). */
  const open = useCallback((doc: IncomingDoc) => {
    const { text, loadedText } = diagramStore.get();
    if (doc.text === text) return;
    if (text === loadedText) {
      diagramActions.loadText(doc.text);
      return;
    }
    returnFocusTo.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : menuTrigger.current;
    setPending(doc);
  }, []);

  const closeDialog = () => {
    setPending(null);
    setTimeout(() => returnFocusTo.current?.focus());
  };

  // A share link that failed to load at startup (main.tsx), once the Toaster is mounted.
  useEffect(() => {
    if (takeBootFailure()) {
      toast.error(DOCUMENT_LABELS.linkFailed, { description: DOCUMENT_LABELS.linkFailedAtStart });
    }
  }, []);

  // A share link pasted into this tab: only the hash changes.
  useEffect(() => {
    const onHashChange = () => {
      const value = docParam(window.location.hash);
      if (value === null) return;
      decodeDoc(value).then(
        (text) => open({ name: DOCUMENT_LABELS.sharedLink, text }),
        () =>
          toast.error(DOCUMENT_LABELS.linkFailed, {
            description: DOCUMENT_LABELS.linkFailedDetail,
          }),
      );
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, [open]);

  useEffect(() => {
    pickFile = () => fileInput.current?.click();
    return () => {
      pickFile = null;
    };
  }, []);

  return (
    <>
      {/* P4: library gap — IconButton has no shortcut hint (a Kbd in its tooltip); the
          shortcut is announced through aria-keyshortcuts. docs/findings/DG-16-undo-share-files.md.
          `aria-disabled`, not `disabled`: the last undo would disable the button that holds
          focus and drop it to <body>. An empty history makes the action a no-op. */}
      <IconButton
        label={DOCUMENT_LABELS.undo}
        icon={<Undo2 />}
        variant="ghost"
        size="icon-sm"
        aria-disabled={undo === 0}
        className="aria-disabled:opacity-50"
        aria-keyshortcuts="Control+Z Meta+Z"
        onClick={() => historyActions.undo()}
      />
      <IconButton
        label={DOCUMENT_LABELS.redo}
        icon={<Redo2 />}
        variant="ghost"
        size="icon-sm"
        aria-disabled={redo === 0}
        className="aria-disabled:opacity-50"
        aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        onClick={() => historyActions.redo()}
      />
      {compact ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={menuTrigger} variant="ghost" size="sm">
              {DOCUMENT_LABELS.file}
              <ChevronDown aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <FileItems />
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {/* The platform file picker; "Open…" clicks it. */}
      <input
        ref={fileInput}
        type="file"
        accept={YAML_ACCEPT}
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = ""; // the same file can be picked again
          if (!file) return;
          readYamlFile(file).then(
            (text) => open({ name: file.name, text }),
            (error: unknown) =>
              toast.error(DOCUMENT_LABELS.openFailed(file.name), {
                description: error instanceof Error ? error.message : undefined,
              }),
          );
        }}
      />
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) closeDialog();
        }}
        tone="destructive"
        title={pending ? DOCUMENT_LABELS.replaceTitle(pending.name) : ""}
        description={DOCUMENT_LABELS.replaceDescription}
        confirmLabel={DOCUMENT_LABELS.replaceConfirm}
        cancelLabel={DOCUMENT_LABELS.keepEditing}
        onConfirm={() => {
          // ConfirmDialog stays open on confirm; the app closes it.
          if (pending) diagramActions.loadText(pending.text);
          closeDialog();
        }}
      />
    </>
  );
}

/** Open…, Save as YAML, Copy share link: the File menu's items, in either bar. */
function FileItems() {
  return (
    <>
      <DropdownMenuItem onSelect={() => pickFile?.()}>
        <FolderOpen aria-hidden="true" />
        {DOCUMENT_LABELS.open}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={save}>
        <Download aria-hidden="true" />
        {DOCUMENT_LABELS.save}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => void share()}>
        <Link aria-hidden="true" />
        {DOCUMENT_LABELS.share}
      </DropdownMenuItem>
    </>
  );
}

/** The compact top bar's file entries, first in its options menu (top-bar.tsx). */
export function DocumentMenuItems() {
  return (
    <>
      <FileItems />
      <DropdownMenuSeparator />
    </>
  );
}
```

`src/shell/top-bar.tsx`:

```diff
diff --git a/apps/diagram/src/shell/top-bar.tsx b/apps/diagram/src/shell/top-bar.tsx
--- a/apps/diagram/src/shell/top-bar.tsx
+++ b/apps/diagram/src/shell/top-bar.tsx
@@ -28,7 +28,7 @@ import { useEditorVisibility, type EditorVisibility } from "./editor-visibility"
 
 // DG-15 import slot
 
-// DG-16 import slot
+import { DocumentControls, DocumentMenuItems } from "../io/document-controls"; // DG-16
 
 // DG-17 import slot
 
@@ -118,7 +118,7 @@ export function TopBar() {
       >
         {title ?? TOP_BAR_LABELS.untitled}
       </Heading>
-      {/* DG-16 slot: undo, redo and the File menu */}
+      <DocumentControls compact={compact} />
 
       <div className="flex-1" />
       {compact ? (
@@ -269,7 +269,7 @@ function DiagramOptionsMenu({
         align="end"
         className="max-h-(--radix-dropdown-menu-content-available-height) overflow-y-auto"
       >
-        {/* DG-16 menu slot: open, save, share */}
+        <DocumentMenuItems />
 
         <DropdownMenuLabel>{TOP_BAR_LABELS.direction}</DropdownMenuLabel>
         <DropdownMenuRadioGroup
```

**Check:** typecheck → `0`; `grep -c "DG-16 slot\|DG-16 menu slot" apps/diagram/src/shell/top-bar.tsx` → `0`; at 1440×900 the bar shows `button "Undo"`, `button "Redo"` and `button "File"` after the heading; at 1280×720 "Diagram options" starts with Open…, Save as YAML, a separator, Copy share link.

### 6. `src/main.tsx` — the startup link, history and unload guard

```diff
diff --git a/apps/diagram/src/main.tsx b/apps/diagram/src/main.tsx
--- a/apps/diagram/src/main.tsx
+++ b/apps/diagram/src/main.tsx
@@ -14,24 +14,43 @@ import { registerIconPacks } from "./icons/register-packs";
 // DG-14: one toast host for wave 3 (DG-16 and DG-17 both toast), mounted here so they
 // build in parallel.
 import { Toaster } from "@elabs-ai/components-ui";
+// DG-16: the text history, the unload guard and share links.
+import { guardUnload } from "./io/files";
+import { loadSharedDoc } from "./io/share-url";
+import { diagramStore } from "./state/diagram-store";
+import { installHistory, onHistoryKeyDown } from "./state/history";
 
 registerIconPacks();
 
-createRoot(document.getElementById("root")!).render(
-  <StrictMode>
-    <ThemeProvider
-      themes={[
-        ...BUILT_IN_THEME_DEFINITIONS,
-        ...orgThemes,
-        ...clickhouseThemes,
-        ...salesforceThemes,
-        ...snowflakeThemes,
-      ]}
-      defaultTheme="light"
-    >
-      {/* Before <App />: its effects run first, so a toast from App's first effects shows. */}
-      <Toaster />
-      <App />
-    </ThemeProvider>
-  </StrictMode>,
-);
+function render() {
+  createRoot(document.getElementById("root")!).render(
+    <StrictMode>
+      <ThemeProvider
+        themes={[
+          ...BUILT_IN_THEME_DEFINITIONS,
+          ...orgThemes,
+          ...clickhouseThemes,
+          ...salesforceThemes,
+          ...snowflakeThemes,
+        ]}
+        defaultTheme="light"
+      >
+        {/* Before <App />: its effects run first, so a toast from App's first effects shows. */}
+        <Toaster />
+        <App />
+      </ThemeProvider>
+    </StrictMode>,
+  );
+}
+
+// DG-16: a share link (`#doc=…`) replaces the seed before the first render; the history
+// starts after it, so the shared document is where Undo stops.
+void loadSharedDoc().then(() => {
+  installHistory();
+  window.addEventListener("keydown", onHistoryKeyDown);
+  guardUnload(() => {
+    const { text, loadedText } = diagramStore.get();
+    return text !== loadedText;
+  });
+  render();
+});
```

**Check:** typecheck → `0`; `grep -c "<Toaster />" apps/diagram/src/main.tsx` → `1` (still before `<App />`).

### 7. Browser checks — the recorded session

Dev server **restarted after the last file change** (DG-14 step 8); agent-browser at 1440×900; a fresh `open` before each check; `window.__rects` / `__moved` / `__r0` from DG-15 step 7 and `window.__changed` from DG-14 step 8.

- **16a — typing bursts are steps** (run during hardening):

  ```js
  (async () => {
    const { diagramStore, diagramActions } =
      await import("/src/state/diagram-store.ts");
    const { historyActions } = await import("/src/state/history.ts");
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const seed = diagramStore.get().text;
    // Three keystrokes 100 ms apart: one step.
    for (const title of ["AWS Glue 2", "AWS Glue 20", "AWS Glue 200"]) {
      diagramActions.setText(
        diagramStore.get().text.replace(/title: AWS Glue.*/, `title: ${title}`),
      );
      await sleep(100);
    }
    await sleep(600);
    // A second burst after a pause: a second step.
    diagramActions.setText(
      diagramStore.get().text.replace("title: Amazon MSK", "title: MSK"),
    );
    await sleep(600);
    const buttons = () =>
      ["Undo", "Redo"].map((name) =>
        document
          .querySelector(`button[aria-label="${name}"]`)
          .getAttribute("aria-disabled"),
      );
    const afterTyping = buttons();
    historyActions.undo();
    const oneBack = diagramStore.get().text.includes("title: AWS Glue 200");
    historyActions.undo();
    const atSeed = diagramStore.get().text === seed;
    const bottom = historyActions.undo();
    historyActions.redo();
    const redone = diagramStore.get().text.includes("title: AWS Glue 200");
    return { afterTyping, oneBack, atSeed, bottom, redone };
  })();
  ```

  Expected: `{ afterTyping: ["false", "true"], oneBack: true, atSeed: true, bottom: false, redone: true }`.

- **16b — an inspector edit and a manual drag are one step each** (run during hardening, merged tree). Inspector: open it, select `msk`, click the Title field, End, type ` (Kafka)` → the text has `title: Amazon MSK (Kafka)` and Undo is enabled; one `historyActions.undo()` → the text equals the seed, Undo `aria-disabled="true"`, the field reads "Amazon MSK". Drag: "Manual", install `__rects`, `drag.sh glue 40 0` (glue moves 37.9 px); one undo → the text equals the text right after "Manual" and `__moved(__r0, __rects())` = `{ missing: [], maxDelta: 0 }`; a second undo → the seed.
- **16c — undo a keyboard delete, focus comes back** (run during hardening). Install `__rects` and `__changed`; focus `msk`, Enter, Delete → focus `dbx-jobs`, 18 nodes; Control+Z (from the canvas) → `{ changed: 0, picture: { missing: [], maxDelta: 0 }, focus: "msk", ring: true }` (`ring` = `document.activeElement.matches(":focus-visible")`).
- **16d — share link round trip** (run during hardening):

  ```js
  (async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const { shareUrl, decodeDoc, docParam } =
      await import("/src/io/share-url.ts");
    const text = diagramStore.get().text;
    const url = await shareUrl(text);
    const back = await decodeDoc(docParam(new URL(url).hash));
    window.__share = { url, text };
    return {
      yamlBytes: new Blob([text]).size,
      urlLength: url.length,
      roundTrip: back === text,
    };
  })();
  ```

  Expected: `{ yamlBytes: 3371, urlLength: 1494, roundTrip: true }`. Opened in a new tab: the same text, `__moved` against the first tab's record `{ missing: [], maxDelta: 0 }`, `location.hash` starts `#doc=tVb`, Undo `aria-disabled="true"`. **Ceiling:** a generated 48,661-byte YAML (229 nodes) encodes to a 10,249-character URL; opened in a fresh tab it gives the identical text (SHA-256 equal) and draws 229 nodes. The app's own ceiling is the 1,000,000-byte inflate cap; other browsers' URL limits were not measured.

- **16e — save and reopen** (run during hardening). Stub the download:

  ```js
  (() => {
    // Catch the download instead of saving a file: record its name and bytes.
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (!this.download) return click.call(this);
      window.__saved = fetch(this.href).then(async (r) => ({
        name: this.download,
        text: await r.text(),
      }));
    };
    return "stubbed";
  })();
  ```

  Edit the text (`title: AWS Glue` → `title: AWS Glue ETL`; it is now edited), "File" → "Save as YAML", then:

  ```js
  (async () => {
    const { diagramStore } = await import("/src/state/diagram-store.ts");
    const { readYamlFile } = await import("/src/io/files.ts");
    const saved = await window.__saved;
    const { text, loadedText } = diagramStore.get();
    const reread = await readYamlFile(new File([saved.text], saved.name));
    return {
      name: saved.name,
      identical: saved.text === text,
      reopened: reread === text,
      clean: text === loadedText,
    };
  })();
  ```

  Expected: `{ name: "lakehouse-on-aws-with-databricks-and-snowflake.yaml", identical: true, reopened: true, clean: true }`. The native file picker was not driven (agent-browser cannot); `readYamlFile` is the code behind it.

- **16f — bad links** (run during hardening). A fresh page at `/#doc=AAAA` → toast "This share link could not be read" / "The example diagram is shown instead.", the example drawn (19 nodes). With the app open, setting the hash to `#doc=AAAA` → the same title with "The diagram you had open is still here.", nothing replaced.
- **16g — a link pasted over edits** (run during hardening). Edit the text, focus "Redo", set `location.hash` to another document's `#doc=…` → alertdialog "Open “the shared link”?" with "Keep editing" and "Replace my edits". "Keep editing" → text unchanged, focus back on "Redo". Again, "Replace my edits" → the shared text, Undo `aria-disabled="true"` (a new history), not edited, focus on "Redo".
- **16h — unload guard** (run during hardening): with edits, `window.dispatchEvent(new Event("beforeunload", { cancelable: true }))` → `defaultPrevented === true`. The browser's own prompt was not driven.
- **16i — Monaco's own undo** (not run): with the editor focused, ⌘/Ctrl+Z undoes Monaco's last change and the top-bar history gains that change as a step.
- **16j — themes, greyscale, keyboard** (run during hardening on the pre-62aa5f55 scratch tree, not re-run on the merged tree): the File menu in light, dark, org-light and greyscale and a toast in light (screenshots); Tab reaches Undo, Redo and File; no console errors.

**Check:** each expected value above; screenshots of 16c, 16d (new tab) and 16g in the PR.

### 8. `docs/findings/DG-16-undo-share-files.md` (new)

```markdown
# DG-16 — undo, share links and files: library gaps

Measured while hardening DG-16 (2026-09-26) against `diagram/integrate` at `de58eeb6`, in the
app's dev server (React 19 StrictMode) and in `agent-browser`.

## 1. `IconButton` cannot show a keyboard shortcut

- **Where:** `packages/ui/src/components/icon-button/icon-button.tsx:17-49`
  (`IconButtonProps`: `label`, `icon`, `size`, `disabledReason`, `side`). The tooltip text is
  `label`, or `label — disabledReason` (`:80`).
- **Evidence:** the plan asks for Undo and Redo with their shortcut shown. There is no slot
  for a `Kbd` in the tooltip. Putting the shortcut into `label` would also put it into the
  accessible name.
- **App workaround:** `io/document-controls.tsx` passes `aria-keyshortcuts` through to the
  button, which announces the shortcut. Nothing is shown visually.
- **Proposed API:** `IconButton` `shortcut?: string[]`, for example `["⌘", "Z"]`. It renders
  `Kbd`s in the tooltip, outside the accessible name, and sets `aria-keyshortcuts`.

## 2. A toast from the first effects is lost unless `Toaster` mounts before them

- **Where:** ui `Toaster` (`packages/ui/src/components/sonner/sonner.tsx:80`), which wraps
  sonner 1.7.4. The host subscribes to `toast()` in an effect, and a toast published before
  that subscription is dropped.
- **Evidence:** a share link that cannot be read is reported from `DocumentControls`'s
  first effect. With `<Toaster />` placed after `<App />`, no toast appeared. Placed
  before `<App />`, the toast "This share link could not be read" showed.
- **App workaround:** `main.tsx` renders `<Toaster />` before `<App />`, with a comment
  saying why. DG-14 mounts it there, once for every wave-3 item that toasts.
- **Proposed fix:** a note in the `Toaster` docs, or a `Toaster` that shows toasts queued
  before it mounted.

## 3. `ConfirmDialog` without a trigger drops focus

This is the same gap as DG-13 (`DG-13-examples-review.md`). The "Open over edits" dialog
returns focus by hand, the way DG-13 does (`setTimeout(() => element.focus())`).
```

The header's `de58eeb6` is where the gaps were first measured; every section was re-checked on the 62aa5f55 tree (step 7).

**Check:** `git diff de5a482d -- apps/diagram/src | grep -c '^+.*P4: library gap'` → `2` (§1 in `document-controls.tsx`'s Undo button comment, §3 at `returnFocusTo`; §2 is DG-14's `main.tsx` comment).

### 9. Gates

```sh
pnpm --filter @elabs-ai/diagram typecheck:local      # exit 0, no "error TS"
pnpm --filter @elabs-ai/diagram lint:local           # "✖ 12 problems (0 errors, 12 warnings)", all conventions/i18n-strings
pnpm brand-ui audit --strict apps/diagram/src        # "--strict: exiting 0 (0 blocking style + 0 content-slop)."
pnpm exec prettier --check apps/diagram              # "All matched files use Prettier code style!"
```

Measured on `diagram/harden3-w3-dg16` alone and on the merged tree. Then step 7.

## Acceptance

- Typing, an inspector edit and a manual drag are each one undo step; undo restores the YAML and the picture; redo re-applies (16a, 16b).
- Undoing a keyboard delete brings the element back and focuses it (16c).
- A shared URL opened in a fresh tab shows the identical diagram; a 48 KB YAML fits in a 10,249-character URL (16d).
- Save then reopen gives the identical text; a saved document is not "edited" (16e).
- A bad link says so and keeps the diagram; a link over edits asks first (16f, 16g).

## Test / gate

Step 9's four commands and step 7's recorded session.

## Stop conditions

- A step's Check fails, or the diff touches a path not in `touches`: stop and report.
- Undo from the canvas leaves focus on `<body>`: stop (the carry-forward).
- The hash changes while typing: the share link is being written on edit; stop.
- A visible shortcut hint would need an app-local tooltip or a change to `IconButton`: stop — findings §1 is the route.
- Anything needs a dependency (for example a compression library): stop; `CompressionStream` is the design.

## Notes for later items

- **DG-18:** `#present` sits next to `doc` (`#doc=…&present`); `docParam` reads `doc` only. A presentation link is "Copy share link" followed by Present (open question 4 in the hardening report).
- **DG-15 and DG-17** need nothing from this item; every DG-15 gesture is already one step.
- **DG-19** harvests findings §1–§3.

## Orchestrator notes and carry-forward (folded in)

- Opus (was sonnet); this rewrite is the hardening the orchestrator note asked for.
- **Runs in parallel with DG-15, DG-17 and DG-18**: disjoint files except `top-bar.tsx`, where each item replaces only its own DG-14 slot lines.
- **Wave-1 carry-forward:** undo covers keyboard delete (DG-14) and restores focus to the restored element (Design; 16c).
- **Plan §6/§10 kept:** undo/redo, share URL, open/save — nothing dropped. The File System Access API was optional and is not used.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-16-undo-share-files.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-16
title: "Undo/redo, share URL (compressed YAML in the hash), load/save .yaml"
status: done
priority: P1
effort: S (1 day)
wave: 3
depends_on: [DG-14]
blocks: [DG-19]
agent: brand-ui-component-builder
model: opus
touches:
  - apps/diagram/src/state/history.ts (new — the text history and its keyboard handler)
  - apps/diagram/src/state/diagram-store.ts (existing, DG-14 — appends the `// ── DG-16` block with `fileActions.markSaved`)
  - apps/diagram/src/io/share-url.ts (new — `#doc=` encode/decode, the startup link)
  - apps/diagram/src/io/files.ts (new — open, save, the unload guard)
  - apps/diagram/src/io/document-controls.tsx (new — Undo, Redo, the File menu, the replace dialog)
  - apps/diagram/src/panes/focus-canvas.ts (existing, DG-14 — keep trying until the element has focus)
  - apps/diagram/src/shell/top-bar.tsx (existing, DG-14 slots — `DocumentControls`, `DocumentMenuItems`)
  - apps/diagram/src/main.tsx (existing, DG-14 — the startup link before the first render, history, unload guard)
  - apps/diagram/docs/findings/DG-16-undo-share-files.md (new)
source: apps/diagram/docs/2026-09-26-plan.md §6, §10 (persistence: files + URL hash, no backend)
hardened: 2026-09-26 against diagram/integrate 62aa5f55 plus DG-14 (de5a482d); the code below is branch diagram/harden3-w3-dg16 (29d9986c) — typechecked, linted with 12 warnings (all conventions/i18n-strings, the baseline), audited, Prettier-clean on that branch alone; driven in Chromium at 1440×900 on the merged DG-14…18 tree (diagram/harden3-w3-merge); library lines read at 62aa5f55
```
