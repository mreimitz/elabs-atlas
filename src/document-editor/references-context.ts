/**
 * DG-158: what the page tells the editor's directive views about the document's references
 * (the resolved embeds of the saved text), so a card can show a part's title and status. The
 * document workspace provides it; the views read it.
 */
import { createContext } from "react";
import type { DocumentReferences } from "../managed/document-embeds";

export const EditorReferencesContext = createContext<DocumentReferences | null>(
  null,
);

/**
 * Owner report 2026-10-18: opens the settings of the reference at a document position (the
 * picture or figure editor today). The visual editor provides it; a view's Edit button and a
 * double-click call it.
 */
export const ReferenceEditContext = createContext<
  ((pos: number) => void) | null
>(null);
