/**
 * DG-327 step 1b (owner decision 2026-11-10): a design draft's document page draws the Design
 * area's own editor, never a look-alike: a theme draft the theme editor, a story design draft the
 * story design editor, a document design draft (DG-328) the document design editor. The page keeps everything a text document has: its editing session holds
 * the draft's text (autosave, If-Match, the conflict and save-problem banners), its top bar is
 * the editor's bar (the name, the save state, the Form/Source switch) and Suggest changes in the
 * File menu proposes it. The editor's own bar, Propose, Discard draft, Undo/Redo and Source
 * toggle are therefore not drawn here (`DesignView.embedded`, the editors' `draft`).
 *
 * The page to read (View) shows the editor read only; the Form (Edit) lets the person change the
 * draft; Source shows the draft's YAML beside the read-only editor. A phone reads only: its
 * editor draws no editing control (§6), and a reader of someone else's draft reads only too.
 *
 * The published designs the draft builds on (its parent theme, the artwork, a story design's
 * versions) come from the Design area's read (`useHostedDesign`), once per page. A document
 * design draft also reads the published version of its design once (what it overrides, which
 * the Design area's read leaves out), so the editor marks what the draft changed.
 *
 * DG-608 (C7): whoever may change the draft reads, for each saved version, how many documents
 * publishing it would move, in one quiet line above the editor (none while nothing moves), with
 * See impact opening the draft's preview on real work.
 */
import { Button, useIsMobile } from "@elabs-ai/components-ui";
import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { parse } from "yaml";
import { designPieces } from "../../catalog/design-catalog";
import {
  DesignDataProvider,
  type DesignData,
  type DesignSectionKey,
} from "../../design/design-data";
import type { DesignDraftSource } from "../../design/design-draft";
import { DocumentDesignEditor } from "../../design/document-design-editor";
import { documentOverridesOf } from "../../design/document-design-text.mjs";
import { draftImpactLine } from "../../design/draft-impact-line.mjs";
import {
  DesignViewProvider,
  type DesignRoute,
  type DesignView,
} from "../../design/design-shared";
import { emptyHostedDesign } from "../../design/design-source";
import { StoryDesignEditor } from "../../design/story-design-editor";
import { RowChecksProvider } from "../../design/row-checks";
import { ThemeEditor } from "../../design/theme-editor";
import { useDesignDraftImpact } from "../../reviews/use-design-impact";
import { navigate as navigateHash } from "../../routes/use-hash";
import { openAction } from "../action-host";
import { useShownManagedDocument } from "../document-store";
import {
  markdownTextActions,
  useManagedEditing,
} from "../editing/use-managed-editing";
import {
  revealDocumentSource,
  useMarkdownText,
} from "../markdown-document-workspace";
import { managedClient } from "../store";
import type { ProfilePageProps } from "./profile-area";
import { useThemeChecks } from "./use-theme-checks";
import { useHostedDesign } from "./use-hosted-design";

// DG-608 (C6): the draft's real samples, loaded with the figure renderer only on a theme draft.
const ThemeSamplesPanel = lazy(
  () => import("../../reviews/theme-samples-panel"),
);

type DraftKind = "theme" | "story-template" | "document-design";

/** The Design area section a route of the editors names (only reached by a link the bar drew). */
function sectionOf(route: DesignRoute): DesignSectionKey | undefined {
  switch (route.surface) {
    case "themes":
    case "theme":
    case "artwork":
      return "themes";
    case "stories":
    case "story":
      return "stories";
    case "documents":
    case "document":
      return "documents";
    default:
      return undefined;
  }
}

function DesignDraftPage({
  kind,
  path,
  form,
  toggle,
  readOnly,
}: ProfilePageProps & { kind: DraftKind }) {
  const text = useMarkdownText();
  const status = useManagedEditing((state) => state.status.kind);
  const shownDocument = useShownManagedDocument(path);
  const shown = shownDocument?.document;
  const title = shown?.title ?? "";
  const documentId = shown?.id;
  const phone = useIsMobile();
  const { hosted, retry } = useHostedDesign();

  // Only the Form changes the draft, never for a reader. A phone draws no editing control: the
  // editors leave them out themselves and say where to change the draft (§6).
  const mayEdit = !readOnly;
  const formEdits = form && mayEdit;
  const editable = formEdits && !phone;
  // C7: counted for whoever may change the draft only (anyone else is refused, so nobody asks).
  const headId = shownDocument?.head.id ?? null;
  const impact = draftImpactLine(
    useDesignDraftImpact(mayEdit ? (documentId ?? null) : null, headId),
  );
  // DG-609: the imported values of this theme still marked Check this, drawn on their rows;
  // DG-652: and the imported slide layouts of a story design, drawn on their layout.
  const rowChecks = useThemeChecks(
    (kind === "theme" || kind === "story-template") && mayEdit
      ? (documentId ?? null)
      : null,
    headId,
  );
  // DG-629: a theme draft copied as a new theme marks its changes against the copied source.
  const sourceText = useCopiedSourceText(
    kind === "theme" ? (shown?.copiedFromPublicationId ?? null) : null,
  );
  const draft = useMemo<DesignDraftSource>(
    () => ({
      text,
      apply: markdownTextActions.setText,
      status,
      documentId,
      editable: formEdits,
      mayEdit,
      // A change the Form cannot write is made in the page's Source, at its place.
      reveal: (at) => revealDocumentSource(path, at),
      inSource: toggle && !form,
      samples:
        kind === "theme" && documentId && shown && mayEdit
          ? (scheme) => (
              <Suspense fallback={null}>
                <ThemeSamplesPanel
                  documentId={documentId}
                  headId={headId}
                  scheme={scheme}
                  onChooseSamples={() =>
                    openAction({ kind: "design-preview", document: shown })
                  }
                />
              </Suspense>
            )
          : undefined,
      ...(sourceText === null ? {} : { sourceText }),
    }),
    [
      text,
      status,
      documentId,
      formEdits,
      mayEdit,
      path,
      toggle,
      form,
      kind,
      shown,
      headId,
      sourceText,
    ],
  );
  const view = useMemo<DesignView>(
    () => ({
      state: hosted ? "filled" : "loading",
      navigate: (route) =>
        navigateHash({
          kind: "managed",
          view: "design",
          section: sectionOf(route),
        }),
      phone,
      canEdit: formEdits,
      retry,
      embedded: true,
    }),
    [hosted, phone, formEdits, retry],
  );
  const draftName = useMemo(() => {
    if (kind !== "document-design") return null;
    try {
      const manifest: unknown = parse(text);
      const name =
        manifest && typeof manifest === "object"
          ? (manifest as Record<string, unknown>).design
          : null;
      return typeof name === "string" ? name : null;
    } catch {
      return null;
    }
  }, [kind, text]);
  const published = useMemo(
    () => (draftName ? hosted?.entries.get(`documents:${draftName}`) : null),
    [hosted, draftName],
  );
  const overrides = usePublishedOverrides(published?.document.id ?? null);
  const data = useMemo<DesignData>(() => {
    const read = (hosted ?? emptyHostedDesign(designPieces())).data;
    if (!overrides || !draftName) return read;
    return {
      ...read,
      documentDesigns: read.documentDesigns.map((entry) =>
        entry.name === draftName ? { ...entry, overrides } : entry,
      ),
    };
  }, [hosted, overrides, draftName]);

  return (
    <DesignDataProvider value={data}>
      <DesignViewProvider value={view}>
        <div
          className="flex min-h-0 min-w-0 flex-1 flex-col"
          data-design-draft={kind}
          data-design-draft-editable={editable ? "" : undefined}
          data-design-ready={hosted ? "" : undefined}
        >
          {impact && shown ? (
            <p
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-meta text-muted-foreground"
              data-slot="design-draft-impact"
            >
              <span role="status">{impact}</span>
              {/* A labelled control that is not the accent: the gray plate. */}
              <Button
                variant="secondary"
                size="sm"
                aria-haspopup="dialog"
                onClick={() =>
                  openAction({ kind: "design-preview", document: shown })
                }
              >
                See impact
              </Button>
            </p>
          ) : null}
          {kind === "theme" ? (
            <RowChecksProvider value={rowChecks}>
              <ThemeEditor name={title} draft={draft} />
            </RowChecksProvider>
          ) : kind === "document-design" ? (
            <DocumentDesignEditor name={title} draft={draft} />
          ) : (
            <RowChecksProvider value={rowChecks}>
              <StoryDesignEditor name={title} draft={draft} />
            </RowChecksProvider>
          )}
        </div>
      </DesignViewProvider>
    </DesignDataProvider>
  );
}

export function ThemeDraftPage(props: ProfilePageProps) {
  return <DesignDraftPage {...props} kind="theme" />;
}

export function StoryDesignDraftPage(props: ProfilePageProps) {
  return <DesignDraftPage {...props} kind="story-template" />;
}

export function DocumentDesignDraftPage(props: ProfilePageProps) {
  return <DesignDraftPage {...props} kind="document-design" />;
}

/**
 * DG-629: the text of the publication a copied theme draft came from, read once per publication:
 * what its changes are marked against. `null` while it is read, and when it cannot be (a source
 * the person may no longer read marks nothing and says nothing).
 */
function useCopiedSourceText(publicationId: string | null) {
  const [read, setRead] = useState<{ id: string; text: string } | null>(null);
  useEffect(() => {
    if (!publicationId) return;
    const controller = new AbortController();
    managedClient()
      .getPublicationSnapshot(publicationId, controller.signal)
      .then(
        (source) => {
          if (controller.signal.aborted) return;
          setRead({ id: publicationId, text: source.snapshot.root.yaml });
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [publicationId]);
  return read && read.id === publicationId ? read.text : null;
}

/**
 * What the published version of a document design overrides (its colours, fonts and logo), read
 * once per design: the baseline the editor marks the draft's changes against. `null` while it
 * is read, or when it cannot be (the editor then marks against the design's pages alone).
 */
function usePublishedOverrides(documentId: string | null) {
  const [read, setRead] = useState<{
    id: string;
    overrides: ReturnType<typeof documentOverridesOf>;
  } | null>(null);
  useEffect(() => {
    if (!documentId) return;
    const controller = new AbortController();
    managedClient()
      .getPublishedDocument(documentId, controller.signal)
      .then(
        (published) => {
          if (controller.signal.aborted) return;
          let manifest: unknown = null;
          try {
            manifest = parse(published.snapshot.root.yaml);
          } catch {
            return;
          }
          setRead({ id: documentId, overrides: documentOverridesOf(manifest) });
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [documentId]);
  return read && read.id === documentId ? read.overrides : null;
}
