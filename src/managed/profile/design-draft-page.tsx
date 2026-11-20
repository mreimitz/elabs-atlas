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
 * versions) come from the Design area's read (`loadHostedDesign`), once per page. A document
 * design draft also reads the published version of its design once (what it overrides, which
 * the Design area's read leaves out), so the editor marks what the draft changed.
 */
import { useIsMobile } from "@elabs-ai/components-ui";
import { useCallback, useEffect, useMemo, useState } from "react";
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
import {
  DesignViewProvider,
  type DesignRoute,
  type DesignView,
} from "../../design/design-shared";
import {
  emptyHostedDesign,
  loadHostedDesign,
  type HostedDesign,
} from "../../design/design-source";
import { StoryDesignEditor } from "../../design/story-design-editor";
import { ThemeEditor } from "../../design/theme-editor";
import { navigate as navigateHash } from "../../routes/use-hash";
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

type DraftKind = "theme" | "story-template" | "document-design";

/**
 * The published designs as last read. The page to read and the Form are separate mounts of the
 * page (`ProfileContent`), so Edit and Done would otherwise show the loading skeleton while the
 * read repeats; the page draws the last read at once and refreshes it behind.
 */
let lastHosted: HostedDesign | null = null;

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
  const shown = useShownManagedDocument(path)?.document;
  const title = shown?.title ?? "";
  const documentId = shown?.id;
  const phone = useIsMobile();
  const [hosted, setHosted] = useState<HostedDesign | null>(lastHosted);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    loadHostedDesign(managedClient(), designPieces(), controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return;
        lastHosted = next;
        setHosted(next);
      },
      // Without the published designs the draft still draws, over the shipped base.
      () => {
        if (!controller.signal.aborted)
          setHosted((kept) => kept ?? emptyHostedDesign(designPieces()));
      },
    );
    return () => controller.abort();
  }, [attempt]);

  // Only the Form changes the draft, never for a reader. A phone draws no editing control: the
  // editors leave them out themselves and say where to change the draft (§6).
  const mayEdit = !readOnly;
  const formEdits = form && mayEdit;
  const editable = formEdits && !phone;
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
    }),
    [text, status, documentId, formEdits, mayEdit, path, toggle, form],
  );
  const retry = useCallback(() => {
    lastHosted = null;
    setHosted(null);
    setAttempt((value) => value + 1);
  }, []);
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
          {kind === "theme" ? (
            <ThemeEditor name={title} draft={draft} />
          ) : kind === "document-design" ? (
            <DocumentDesignEditor name={title} draft={draft} />
          ) : (
            <StoryDesignEditor name={title} draft={draft} />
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
