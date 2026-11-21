/** Types of story-pairing.mjs: the four pairing rules of the element identity contract (DG-366). */

export type PairingRule = "id" | "role" | "text" | "ref";

/** One element of a scene, as the pairing sees it. */
export interface ElementDescriptor {
  /** Names the element for the caller; unique on its side. */
  key: string;
  /** Its `data-id`. */
  id?: string;
  /** `title` or `subtitle`. */
  role?: string;
  /** Block kind (`paragraph`, `list`, `table`, `code`, `quote`, `heading`), embed kind or primitive. */
  kind: string;
  /** Its text; white space is collapsed before comparing. */
  text?: string;
  /** An embed's reference. */
  ref?: string;
  /** The key of its nearest describable ancestor on the same side. */
  inside?: string;
}

export interface DescriptorPairing {
  /** `[fromKey, toKey, rule]`, in rule order, then in the entered side's document order. */
  pairs: [fromKey: string, toKey: string, rule: PairingRule][];
  /** Keys of the entered side left unpaired, in document order. */
  enter: string[];
  /** Keys of the side left that stay unpaired, in document order. */
  leave: string[];
  /** Entered keys of the pairs that move themselves: no ancestor of theirs is paired. */
  geometry: string[];
}

export declare const BLOCK_KINDS: readonly [
  "paragraph",
  "list",
  "table",
  "code",
  "quote",
  "heading",
];
export declare const PAIRING_RULES: readonly ["id", "role", "text", "ref"];

export declare function pairDescriptors(
  from: readonly ElementDescriptor[],
  to: readonly ElementDescriptor[],
): DescriptorPairing;
