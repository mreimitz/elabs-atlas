/** DG-139 step 7: the lazy chunk's entry; it reads the page's references from the workspace. */
import { useContext } from "react";
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";
import { PreviewReferencesContext } from "../markdown-document-workspace";
import { DirectiveInspector } from "./directive-inspector";

export default function DirectiveInspectorEntry({
  editor,
  readOnly,
  documentId,
  promotable,
}: {
  editor: MonacoCodeEditor;
  readOnly: boolean;
  documentId: string | null;
  promotable: boolean;
}) {
  const { references } = useContext(PreviewReferencesContext);
  return (
    <DirectiveInspector
      editor={editor}
      readOnly={readOnly}
      references={references}
      documentId={documentId}
      promotable={promotable}
    />
  );
}
