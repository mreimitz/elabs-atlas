/**
 * DG-286 M6b: what the reader may open of an element link's Atlas target (concept §8.3). The node
 * badge and the reader's node card ask this for every `ws/` link: while the target is read, when
 * it is unavailable, and once it is readable with its kind and title.
 *
 * It is DG-283's link lookup (`useAtlasTarget`: one cached `readDocumentOrPublished`, as the
 * document page reads it), so a link on a node and the same link in a document agree. Any failed
 * read is "unavailable": a missing target and one the reader may not read look the same, and
 * nothing of the target (title, kind, folder) is returned for it.
 *
 * The published viewer swaps this module for `src/viewer/adapters/element-link-access.ts`: a
 * published page links to no hosted document (DG-147), and the publisher leaves no `ws/` link in
 * it.
 */
import { useAtlasTarget } from "../links/atlas-target";
import type { DocumentKind } from "./guards";

export type LinkAccess =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; kind?: DocumentKind; title: string };

/** The reader's access to the hosted document `id`. */
export function useLinkAccess(id: string): LinkAccess {
  const model = useAtlasTarget({ kind: "document", id }, false);
  if (model.status !== "ready") return { status: model.status };
  return { status: "ready", kind: model.kind, title: model.title };
}
