/**
 * DG-534: how the editor draws one scene item: the read-only view's own renderer
 * (`whiteboard-view.tsx` `SceneShape`), so an edited board looks exactly as it reads. Memoised by
 * item: the store hands an object the same item until its geometry or text changes, so a drag
 * frame re-draws only the objects it moves.
 */
import { memo } from "react";
import { SceneShape } from "../whiteboard-view";

export const EditorShape = memo(SceneShape);
