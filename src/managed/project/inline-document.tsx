/**
 * DG-260: a Markdown document read inline on a profile page (a project's About card): the
 * version a reader sees (its current publication when it has one, else, for the authors of a
 * draft, its head revision), drawn with the extensions and the references of the document's own
 * page, so its embedded diagrams, parts and pictures draw here too. A document the reader may
 * not open says so; nothing else of it is fetched. DG-338: the read is remembered with the page
 * (`page-cache.ts`), so a page shown again draws the document at once and reads it again in the
 * background. DG-338 (pages in one hop): the page's resolve names the version (`assetVersion`),
 * so the text is one request and its references a second one beside it, not after it; only an
 * asset the resolve named no version for is read the older way (the document, then its head).
 */
import { Component, useContext, useMemo, type ReactNode } from "react";
import { Button, StatePanel, Text } from "@elabs-ai/components-ui";
import { DocumentationMarkdown } from "../../documentation/documentation-markdown";
import type { AssetSource } from "../document-assets";
import { ConvertedChartsProvider } from "../converted-charts";
import type { ConvertedChart } from "../guards";
import { maskPartHeads } from "../bundle-parts-extension";
import { markdownBody } from "../markdown-source";
import { usePageRead } from "../page-cache";
import {
  ResolvePending,
  assetVersion,
  readAssetText,
  type AssetVersion,
} from "./asset-read";
import { managedClient } from "../store";
import {
  referencesScope,
  useBodyExtensions,
  useDocumentReferences,
  type ReferencesSource,
} from "../use-document-references";
import type { AssetView } from "./project-view";

export const INLINE_DOCUMENT_LABELS = {
  loading: "Opening the document…",
  restricted: "You cannot read this document.",
  unavailable: "This document could not be opened.",
  crashed: "This document could not be shown.",
  retry: "Retry",
} as const;

/** What the read keeps: the text and where its pictures and references come from. */
interface Read {
  text: string;
  source: AssetSource;
  /** The publication, or the document's head revision, its references are read for. */
  at: AssetVersion;
  /** DG-557: the converted charts of `text`. */
  convertedCharts?: ConvertedChart[];
}

/** The older two-step read, for an asset the resolve named no version for. */
async function load(
  documentId: string,
  published: boolean,
  signal: AbortSignal,
): Promise<Read> {
  const client = managedClient();
  if (published) {
    const publication = await client.getPublishedDocument(documentId, signal);
    return {
      text: publication.snapshot.root.yaml,
      source: {
        kind: "publication",
        publicationId: publication.publication.id,
      },
      at: { publicationId: publication.publication.id },
      convertedCharts: publication.snapshot.root.convertedCharts,
    };
  }
  const { value: document } = await client.getDocument(documentId, signal);
  const revision = await client.getRevision(
    document.id,
    document.headRevisionId,
    signal,
  );
  return {
    text: revision.yaml,
    source: { kind: "document", revisionId: revision.id },
    at: { documentId: document.id, revisionId: revision.id },
    convertedCharts: revision.convertedCharts,
  };
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? (
      <Text tone="muted">{INLINE_DOCUMENT_LABELS.crashed}</Text>
    ) : (
      this.props.children
    );
  }
}

function versionText(at: AssetVersion | null, published: boolean): string {
  if (at === null) return published ? "published" : "head";
  return "publicationId" in at
    ? `p:${at.publicationId}`
    : `r:${at.documentId}:${at.revisionId}`;
}

export function InlineDocument({
  asset,
  retry = false,
}: {
  asset: AssetView;
  /** DG-257: a failed read offers Retry in place (a product's documentation). */
  retry?: boolean;
}) {
  const restricted = asset.status === "restricted";
  const { documentId } = asset;
  const published = asset.publicationId !== null;
  const waiting = useContext(ResolvePending);
  const at = assetVersion(asset);
  const version = versionText(at, published);
  const { state: loaded, retry: again } = usePageRead<Read>(
    restricted || (at === null && waiting)
      ? null
      : ["inline-document", documentId],
    {
      read: (signal) =>
        at !== null
          ? readAssetText(at, signal)
          : load(documentId, published, signal),
    },
    { version },
  );
  const read = loaded.kind === "ready" ? loaded.value : null;
  const body = useMemo(
    () => (read ? markdownBody(maskPartHeads(read.text)) : ""),
    [read],
  );
  // The references are read beside the text when the version is known up front.
  const referenceAt = at ?? read?.at ?? null;
  const referenceKey =
    referenceAt === null ? null : versionText(referenceAt, false);
  const referencesSource = useMemo<ReferencesSource | undefined>(
    () =>
      referenceAt === null
        ? undefined
        : { client: managedClient(), ...referenceAt },
    // The version's text names it; a new object for the same version reads nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [referenceKey],
  );
  const references = useDocumentReferences(referencesSource, "live");
  const extensions = useBodyExtensions(
    body,
    references,
    referencesScope(referencesSource),
    read?.source,
  );
  if (restricted)
    return <Text tone="muted">{INLINE_DOCUMENT_LABELS.restricted}</Text>;
  if (loaded.kind === "loading")
    return <StatePanel kind="loading" title={INLINE_DOCUMENT_LABELS.loading} />;
  if (loaded.kind === "failed")
    return retry ? (
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Text tone="muted">{INLINE_DOCUMENT_LABELS.unavailable}</Text>
        <Button
          type="button"
          variant="link"
          className="h-auto p-0"
          onClick={again}
        >
          {INLINE_DOCUMENT_LABELS.retry}
        </Button>
      </div>
    ) : (
      <Text tone="muted">{INLINE_DOCUMENT_LABELS.unavailable}</Text>
    );
  return (
    <div data-slot="profile-inline-document" className="min-w-0">
      <Boundary>
        <ConvertedChartsProvider charts={read?.convertedCharts}>
          <DocumentationMarkdown
            text={body}
            extensions={extensions}
            variant="document"
          />
        </ConvertedChartsProvider>
      </Boundary>
    </div>
  );
}
