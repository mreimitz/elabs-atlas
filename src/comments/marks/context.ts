import { createContext, useContext } from "react";
import type { CommentMarksValue } from "./types";

/** No provider: no threads and not visible, so a canvas outside a comment host draws nothing
 * (thumbnails, previews, the published viewer). */
const NO_MARKS: CommentMarksValue = {
  threads: [],
  visible: false,
  focusedThreadId: null,
  onFocus() {},
  onOpen() {},
  onOpenMany() {},
};

/** DG-207-b: the threads a canvas draws as marks; DG-207-a's comment host provides it. */
export const CommentMarksContext = createContext<CommentMarksValue>(NO_MARKS);

export function useCommentMarks(): CommentMarksValue {
  return useContext(CommentMarksContext);
}
