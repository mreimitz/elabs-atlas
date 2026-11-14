/**
 * DG-158: how a person works on a document (owner decision 2026-10-18: the same model as a
 * diagram's bar, three independent choices):
 * - `layout`: what Edit shows: the editor alone, the editor beside the result (`split`), or
 *   the result alone;
 * - `editor`: the visual editor or the Markdown source;
 * - `presentation`: the visual editor's toolbar. DG-194 (owner decision 2026-10-24): chosen in
 *   Settings › Personal, not in the toolbar: the top bar plus the bubble over a selection
 *   (`both`, the default) or the top bar only (`fixed`). The retired floating-only choice
 *   (`floating`) is read as the default, so nobody who chose it loses the bubble.
 * The result's own view (Web or pages) is `preview-view-store.ts`. All remembered per
 * account (`account-storage.ts`), like the open tabs.
 */
import { useSyncExternalStore } from "react";
import { createStore } from "../state/create-store";
import {
  onStorageAccount,
  readAccountValue,
  writeAccountValue,
} from "../managed/account-storage";
import type { ToolbarPresentation } from "./visual-editor";

export type DocumentEditor = "visual" | "source";
export type DocumentLayout = "editor" | "split" | "result";

export interface DocumentEditorPreferences {
  editor: DocumentEditor;
  layout: DocumentLayout;
  presentation: ToolbarPresentation;
}

const STORAGE = "document-editor";
const DEFAULTS: DocumentEditorPreferences = {
  editor: "visual",
  layout: "split",
  presentation: "both",
};
const EDITORS: readonly DocumentEditor[] = ["visual", "source"];
const LAYOUTS: readonly DocumentLayout[] = ["editor", "split", "result"];
const PRESENTATIONS: readonly ToolbarPresentation[] = ["fixed", "both"];

/** The first shape (`mode`: source | visual | split) read as today's choices. */
function upgraded(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const stored = value as { mode?: string; presentation?: string };
  const { mode } = stored;
  // DG-194: the floating-only toolbar is gone; it reads as the top bar plus the bubble.
  const presentation =
    stored.presentation === "floating" ? "both" : stored.presentation;
  if (presentation !== stored.presentation) value = { ...stored, presentation };
  if (mode === "source")
    return { editor: "source", layout: "split", presentation };
  if (mode === "visual")
    return { editor: "visual", layout: "editor", presentation };
  if (mode === "split")
    return { editor: "visual", layout: "split", presentation };
  return value;
}

function valid(value: unknown): value is DocumentEditorPreferences {
  const v = upgraded(value) as DocumentEditorPreferences | null;
  return (
    typeof v === "object" &&
    v !== null &&
    EDITORS.includes(v.editor) &&
    LAYOUTS.includes(v.layout) &&
    PRESENTATIONS.includes(v.presentation)
  );
}

function read(): DocumentEditorPreferences {
  const stored = readAccountValue<unknown>(STORAGE, valid, DEFAULTS);
  return upgraded(stored) as DocumentEditorPreferences;
}

export const editorModeStore = createStore<DocumentEditorPreferences>(read());

onStorageAccount(() => {
  editorModeStore.set(read());
});

function write(patch: Partial<DocumentEditorPreferences>): void {
  editorModeStore.set((state) => {
    const next = { ...state, ...patch };
    writeAccountValue(STORAGE, next);
    return next;
  });
}

export const editorModeActions = {
  setEditor(editor: DocumentEditor): void {
    write({ editor });
  },
  setLayout(layout: DocumentLayout): void {
    write({ layout });
  },
  setPresentation(presentation: ToolbarPresentation): void {
    write({ presentation });
  },
};

export function useEditorPreferences(): DocumentEditorPreferences {
  return useSyncExternalStore(
    editorModeStore.subscribe,
    editorModeStore.get,
    editorModeStore.get,
  );
}

/** The layout a phone can show: the editor beside the result becomes the editor alone. */
export function phoneLayout(
  layout: DocumentLayout,
  phone: boolean,
): DocumentLayout {
  return phone && layout === "split" ? "editor" : layout;
}
