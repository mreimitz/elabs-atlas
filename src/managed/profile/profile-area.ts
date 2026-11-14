/**
 * DG-260: how a profile document's page (a project's, later a product's) fills the content area.
 * Its file is YAML held as plain text (the same editing store, autosave, lock and presence as a
 * Markdown document), but its page is not a preview: reading shows the profile page; Edit shows
 * the same page as its Form ("as the Products page": the page itself becomes the editor), or the
 * file's YAML beside the live page (Source). A phone has no room beside: Source shows the file
 * alone, read only (editing is desktop-first, RS-23 concept board).
 *
 * The page component itself comes from the kind (`project-page.tsx`), so this module and the
 * text workspace stay free of any one kind.
 */
import { createContext, type ComponentType } from "react";
import type { DocumentEditor } from "../../document-editor/editor-mode-store";

/** What a profile page is drawn with. */
export interface ProfilePageProps {
  /** The page's text-store path (`state/managed-path.ts`). */
  path: string;
  /** The page is the Form: its fields edit the file. */
  form: boolean;
  /** The Form/Source switch shows in the tab row (while Edit is on). */
  toggle: boolean;
  /** Nothing may be changed (a reader, a publication, a phone's Source). */
  readOnly: boolean;
}

/** A profile kind's page and its source pane's name. */
export interface ProfileWorkspace {
  /**
   * The kind's page, which is also its Form unless `form` is false. `null`: the kind has no
   * page, so its file shows alone, with no Form/Source switch.
   */
  Page: ComponentType<ProfilePageProps> | null;
  /**
   * DG-257: `false` when a kind's page is not a Form: Edit shows the file beside the page, with
   * no Form/Source switch. Absent: the page is the Form (the project and the product page).
   */
  form?: boolean;
  /** The source editor's accessible name ("Project file (YAML)"). */
  sourceLabel: string;
}

/** Set while the text workspace shows a profile document. */
export const ProfileWorkspaceContext = createContext<ProfileWorkspace | null>(
  null,
);

/**
 * What the area shows: the page to read, the page as its Form, the file beside the live page,
 * or (a phone) the file alone.
 */
export type ProfileArea = "read" | "form" | "source-beside" | "source";

export function profileArea({
  editing,
  editor,
  phone,
  page = true,
}: {
  editing: boolean;
  editor: DocumentEditor;
  phone: boolean;
  /** The kind has a page and Form (`ProfileWorkspace.Page`); without one Edit is the source. */
  page?: boolean;
}): ProfileArea {
  if (!editing) return "read";
  if (editor === "visual" && page) return "form";
  return phone ? "source" : "source-beside";
}

/**
 * The source pane may change the file: only while editing (a kind without a page shows its file
 * while reading too) and never on a phone (desktop-first editing).
 */
export function profileSourceReadOnly(
  area: ProfileArea,
  editable: boolean,
): boolean {
  return !editable || area === "source" || area === "read";
}
