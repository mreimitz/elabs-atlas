/**
 * DG-283: an Atlas target inside the Preview modal, read-only and in this page (the hosted
 * Content-Security-Policy keeps `frame-ancestors 'none'`, so Atlas never frames itself).
 *
 * A hosted document is drawn by the shared read-only revision picture (`RevisionPreview`, the
 * picture History and the review pages use) in its `bare` form: only the asset, as the reading
 * view shows it, filling the modal's pane, without History's heading, date, provenance line and
 * frame. A diagram or component on the read-only canvas, a Markdown document through the safe
 * Markdown renderer, an image as its picture, a project as its project file. It shows the
 * revision the reader sees: the head for an author, the current publication for a reader. A
 * catalog entry shows its description and documentation as safe Markdown.
 *
 * DG-318: a product is its product page (`ProductReadingPage`, the page itself, only read), and
 * the Projects board (`#m/projects`) is the board itself, read only (`ManagedProjectsPage
 * readOnly`). Any other Atlas page, a catalog-file document and an unavailable target say there
 * is no preview (the unavailable words are the card's, so they reveal nothing more). Which of
 * these a target gets is `atlasPreviewChoice` and `documentPreviewChoice`.
 *
 * Loaded on demand (`React.lazy` in `link-preview-dialog.tsx`), so the link layer that every
 * surface imports does not pull the canvas renderer in.
 */
import { useEffect, useState } from "react";
import { StatePanel, Text } from "@elabs-ai/components-ui";
import { DocumentationMarkdown } from "../documentation/documentation-markdown";
import { catalogService } from "../catalog/catalog-service";
import type { DocumentKind, ManagedRevision } from "../managed/guards";
import { ManagedProjectsPage } from "../managed/project/projects-board";
import { ProductReadingPage } from "../managed/product/product-page";
import { RevisionPreview } from "../managed/revision-preview";
import { documentBrief, type DocumentBrief } from "./atlas-target";
import type { AtlasTarget } from "./classify-link";
import { LINK_LABELS } from "./link-labels";

/** What the Preview draws for an Atlas target, before anything is read. */
export type AtlasPreviewChoice = "document" | "catalog" | "projects" | "none";

export function atlasPreviewChoice(target: AtlasTarget): AtlasPreviewChoice {
  if (target.kind === "document") return "document";
  if (target.kind === "catalog") return "catalog";
  return target.page === "projects" ? "projects" : "none";
}

/** What a readable document is drawn as: a revision picture of a kind, its page, or nothing. */
export type DocumentPreviewChoice =
  | { kind: "revision"; as: DocumentKind }
  | { kind: "product-page" }
  | { kind: "none" };

export function documentPreviewChoice(
  kind: DocumentKind,
): DocumentPreviewChoice {
  switch (kind) {
    case "diagram":
    case "component":
    case "doc":
    case "image":
    case "project":
      return { kind: "revision", as: kind };
    // Markdown slides and their template are read as Markdown.
    case "story":
    case "story-template":
      return { kind: "revision", as: "doc" };
    case "product":
      return { kind: "product-page" };
    default:
      return { kind: "none" };
  }
}

type Loaded =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "failed" }
  | {
      status: "ready";
      brief: DocumentBrief;
      /** Null for a kind drawn from its own read (a product's page). */
      revision: ManagedRevision | null;
    };

function Message({ children }: { children: string }) {
  return (
    <Text
      as="p"
      variant="body"
      tone="muted"
      data-slot="link-preview-message"
      className="p-6"
    >
      {children}
    </Text>
  );
}

function DocumentPreview({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  useEffect(() => {
    let live = true;
    void (async () => {
      const brief = await documentBrief(id);
      if (brief.status !== "ready") {
        if (live) setLoaded({ status: "unavailable" });
        return;
      }
      if (documentPreviewChoice(brief.kind).kind !== "revision") {
        if (live) setLoaded({ status: "ready", brief, revision: null });
        return;
      }
      const revision = await brief.revision();
      if (live)
        setLoaded(
          revision
            ? { status: "ready", brief, revision }
            : { status: "failed" },
        );
    })();
    return () => {
      live = false;
    };
  }, [id]);
  if (loaded.status === "loading")
    return <StatePanel kind="loading" title={LINK_LABELS.previewLoading} />;
  if (loaded.status === "unavailable")
    return <Message>{LINK_LABELS.unavailableDescription}</Message>;
  if (loaded.status === "failed")
    return <Message>{LINK_LABELS.previewFailed}</Message>;
  const choice = documentPreviewChoice(loaded.brief.kind);
  if (choice.kind === "product-page")
    return (
      <div
        data-slot="link-preview-asset"
        data-preview="product"
        className="h-full min-w-0"
      >
        <ProductReadingPage documentId={id} />
      </div>
    );
  if (choice.kind === "none" || !loaded.revision)
    return <Message>{LINK_LABELS.noPreview}</Message>;
  return (
    <div data-slot="link-preview-asset" className="h-full min-w-0">
      <RevisionPreview
        documentId={id}
        revision={loaded.revision}
        name={LINK_LABELS.previewRegion(loaded.brief.title)}
        kind={choice.as}
        // DG-557: a story's references are counted over another text, a template has none.
        placedCharts={loaded.brief.kind === "doc"}
        bare
      />
    </div>
  );
}

function CatalogPreview({ name }: { name: string }) {
  const entry = catalogService.get(name);
  if (!entry) return <Message>{LINK_LABELS.unavailableDescription}</Message>;
  const text = [entry.description, entry.documentation]
    .filter((part): part is string => Boolean(part?.trim()))
    .join("\n\n");
  if (!text) return <Message>{LINK_LABELS.noPreview}</Message>;
  return (
    <div data-slot="link-preview-asset" className="min-w-0">
      <DocumentationMarkdown text={text} variant="document" />
    </div>
  );
}

export default function AtlasAssetPreview({ target }: { target: AtlasTarget }) {
  switch (atlasPreviewChoice(target)) {
    case "document":
      return target.kind === "document" ? (
        <DocumentPreview id={target.id} />
      ) : null;
    case "catalog":
      return target.kind === "catalog" ? (
        <CatalogPreview name={target.name} />
      ) : null;
    case "projects":
      return (
        <div
          data-slot="link-preview-asset"
          data-preview="projects"
          className="flex h-full min-h-0 min-w-0 flex-col"
        >
          <ManagedProjectsPage readOnly />
        </div>
      );
    case "none":
      return <Message>{LINK_LABELS.noPreview}</Message>;
  }
}
