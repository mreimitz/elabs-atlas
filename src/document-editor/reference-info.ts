/**
 * DG-177: what the settings window knows about a reference's target, from the page (the surface
 * knows no Atlas store): its name, its own title and description (a ticked text starts from
 * them), a story's steps, and an answer that draws a reference the saved revision does not hold
 * yet (just inserted or changed). DG-195: and where it lives, for the editor's header.
 */
import type { DocumentReferences } from "../managed/document-embeds";

export interface ReferenceInfo {
  /** What the reference shows, by name ("Halo check", "AWS Lambda"). */
  label?: string;
  /** The target's own title and description. */
  title?: string;
  description?: string;
  /** A story's steps, in order. */
  steps?: readonly { value: string; title?: string }[];
  /** An answer resolving this reference alone, for the preview. */
  references?: DocumentReferences | null;
  /** DG-195: where the target lives, outermost first ("Personal", "Diagrams"). */
  location?: readonly string[];
  /** DG-195: a workspace target is a component, not a diagram. */
  component?: boolean;
}

/** A reference picked (the `@` menu, Replace): the directive the picker would insert. */
export interface PickedReference {
  name: string;
  attributes: Record<string, string>;
}

/**
 * DG-195: the page's reference list and preview, drawn as the block editor's Replace step inside
 * its own dialog. It loads when it mounts; `onChoice` hears the directive the chosen target makes,
 * or null while nothing complete is chosen.
 */
export interface ReferenceListProps {
  onChoice: (choice: PickedReference | null) => void;
}
