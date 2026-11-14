/**
 * DG-194: the highlight `:mark[text]` in the safe Markdown renderer, drawn as the editor draws
 * it (`HIGHLIGHT_CLASS`). Any other text directive draws as before (its text only).
 */
import type { MarkdownExtension } from "../documentation/documentation-markdown";
import {
  HIGHLIGHT_CLASS,
  HIGHLIGHT_NAME,
} from "../document-editor/engine/highlight";

export const highlightExtension: MarkdownExtension = {
  nodes: {
    textDirective: (node, children, key) =>
      (node as { name?: string }).name === HIGHLIGHT_NAME ? (
        <mark
          key={key}
          data-slot="document-highlight"
          className={HIGHLIGHT_CLASS}
        >
          {children}
        </mark>
      ) : (
        (children ?? node.value ?? null)
      ),
  },
};
