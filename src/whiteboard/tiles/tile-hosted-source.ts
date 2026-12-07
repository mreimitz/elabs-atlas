/** DG-537: a placed asset as the hosted reads answer it. */
import type { PublishedDocument, RenderSnapshot } from "../../managed/guards";
import type { SourceRead } from "./tile-loader";

/** A source with the published text its read already brought. */
export interface HostedSource extends SourceRead {
  readonly snapshot: RenderSnapshot | null;
}

/** The current publication of `asset`: its approved version, sealed with everything it draws. */
export function publishedSource(
  asset: string,
  { document, publication, snapshot }: PublishedDocument,
): HostedSource {
  return {
    asset,
    title: document.title,
    kind: document.kind,
    revisionId: snapshot.root.revisionId,
    publicationId: publication.id,
    approvedId: publication.id,
    snapshot,
  };
}
