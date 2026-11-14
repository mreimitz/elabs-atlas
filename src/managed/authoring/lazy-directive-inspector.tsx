/**
 * DG-139 step 7: the side panel's one hook into the embed inspector. The inspector, and with it
 * DG-138's figure code, loads only once the editor's text holds a directive line (`::name`), so
 * a document without directives loads nothing.
 */
import { Suspense, lazy, useEffect, useState } from "react";
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";

const Inspector = lazy(() => import("./directive-inspector-entry"));

/** A line that starts a directive (`::` or `:::`), cheap enough to ask on every edit. */
const HAS_DIRECTIVE = /^[ \t]{0,3}::/m;
/** DG-145: or a Markdown image of an attached picture or an Image asset (`asset:` / `ws/`). */
const HAS_IMAGE = /\]\([ \t]*(?:\r?\n[ \t]*)?<?(?:asset:|ws\/)/;

/**
 * Whether the text may hold such an image. Anchored on the `](` of the destination so the check
 * stays linear on a hostile text (many `![` with no `]`); a false match only loads the chunk early.
 */
export function hasImageDestination(text: string): boolean {
  return HAS_IMAGE.test(text);
}

export function LazyDirectiveInspector({
  editor,
  readOnly,
  documentId = null,
  promotable = true,
}: {
  editor: MonacoCodeEditor | null;
  readOnly: boolean;
  /** The document being edited, for the image section's promote. */
  documentId?: string | null;
  /** False for a private copy or draft: its images offer no promote. */
  promotable?: boolean;
}) {
  const [wanted, setWanted] = useState(false);
  useEffect(() => {
    if (!editor || wanted) return;
    const look = () => {
      const value = editor.getModel()?.getValue() ?? "";
      if (HAS_DIRECTIVE.test(value) || hasImageDestination(value))
        setWanted(true);
    };
    look();
    const listeners = [
      editor.onDidChangeModelContent(look),
      editor.onDidChangeModel(look),
    ];
    return () => listeners.forEach((listener) => listener.dispose());
  }, [editor, wanted]);
  if (!editor || !wanted) return null;
  return (
    <Suspense fallback={null}>
      <Inspector
        editor={editor}
        readOnly={readOnly}
        documentId={documentId}
        promotable={promotable}
      />
    </Suspense>
  );
}
