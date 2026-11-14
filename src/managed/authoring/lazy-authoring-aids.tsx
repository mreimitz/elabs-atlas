/**
 * DG-139: the source pane's one hook into the authoring aids. The aids (slash menu, reference
 * completion) load only when an editor is mounted, so the reader bundle never holds them.
 */
import { Suspense, lazy } from "react";
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";
import type { SourceInserts } from "../../document-editor/source-tools";

import { aidsEnabled } from "./acceptance";

const AuthoringAids = lazy(() => import("./authoring-aids"));

export function LazyAuthoringAids({
  editor,
  readOnly,
  path,
  onInserts,
}: {
  /** DG-158: the source toolbar's Picture and Reference, served by the aids. */
  onInserts?: (inserts: SourceInserts | null) => void;
  /** The mounted source editor; nothing renders before it exists. */
  editor: MonacoCodeEditor | null;
  readOnly: boolean;
  /** The document's managed path. */
  path: string;
}) {
  // A read-only editor gets no aids, so its chunk is never loaded.
  if (!editor || !aidsEnabled(readOnly)) return null;
  return (
    <Suspense fallback={null}>
      <AuthoringAids
        editor={editor}
        readOnly={readOnly}
        path={path}
        onInserts={onInserts}
      />
    </Suspense>
  );
}
