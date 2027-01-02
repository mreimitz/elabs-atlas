/**
 * A document's Properties window (owner request 2026-10-19): the fields to fill in (DG-140) open
 * from the File menu's "Properties…" instead of a panel under the editor. The pane that edits the
 * text renders it with its own fill wiring (`sourceFieldsProps`), so a fill stays one undo step in
 * the source editor; outside Edit the workspace renders it read-only. DG-329: it is also the home
 * of what a document draws with: a story's and a document's Design, a diagram's Theme, each written
 * through the same `onChange`, one undo step.
 */
import {
  lazy,
  Suspense,
  useCallback,
  useState,
  useSyncExternalStore,
} from "react";
import { Dialog } from "@elabs-ai/components-ui";
import type { HostedDesign } from "../design/design-source";
import { diagramActions, useDiagram } from "../state/diagram-store";
import { DialogShell } from "../shell/dialog-shell";
import { useKeptTop } from "../shell/kept-top";
import {
  MORE_BELOW_FADE,
  useEdgeInWords,
  useMoreBelow,
} from "../home/more-below";
import { focusFileMenu } from "../io/document-controls";
import { BrandSwitch, brandKindOf } from "./brand-switch";
import { DesignChoicePanel } from "./design-choice-panel";
import { DESIGN_PROPERTIES_LABELS } from "./design-properties-labels";
import { DesignNoticeSlot } from "./design-notice-slot";
import { PropertiesPanelLoading } from "./design-block-loading";
import { DocumentFieldsPanel } from "./document-fields-panel";
import { findPlaceholders } from "./document-placeholders";
import { StoryWaitingScreenLoading } from "./story-waiting-screen-section";
import {
  managedDocumentActions,
  managedDocumentStore,
  useManagedDocumentDialog,
} from "./document-store";

/**
 * DG-228 D4: a story's design panel, loaded on demand. Its compare draws slides with the player's
 * slide view (and that view's font stylesheet), which stays out of the eager graph.
 */
const StoryTemplatePanel = lazy(() =>
  import("./story-template-panel").then((module) => ({
    default: module.StoryTemplatePanel,
  })),
);
const StoryWaitingScreenPanel = lazy(() =>
  import("./story-waiting-screen-panel").then((module) => ({
    default: module.StoryWaitingScreenPanel,
  })),
);
const DocumentDesignPanel = lazy(() =>
  import("./design-properties").then((module) => ({
    default: module.DocumentDesignPanel,
  })),
);
const DiagramThemePanel = lazy(() =>
  import("./design-properties").then((module) => ({
    default: module.DiagramThemePanel,
  })),
);

/**
 * DG-329 P32: the window's body says when more of it is below its edge. The version list unfolds
 * downward (the window keeps its top), so its actions and the fields can sit under the fold: the
 * body then fades its last pixels, as Create's short lists do, and stops fading at its end. P35:
 * and it ends where that fade falls on a line of text, not in the empty room between two parts,
 * where the fade would have nothing to fade (its foot rises by at most that room; its top, and
 * what the person pressed, stay). A ref for the window, which finds its body.
 */
function useBodyMoreBelow() {
  const mark = useMoreBelow<HTMLElement>();
  const edge = useEdgeInWords<HTMLElement>("text");
  return useCallback(
    (content: HTMLElement | null) => {
      // P41: `null` passes on, so the body's parts let go of it when the window goes.
      const body =
        content?.querySelector<HTMLElement>("[data-dialog-shell-body]") ?? null;
      const unmark = mark(body);
      const unedge = edge(body);
      return () => {
        unedge?.();
        unmark?.();
      };
    },
    [mark, edge],
  );
}

/**
 * P38: a control reached by Tab comes to rest above the body's fade (16 px at its foot), never
 * under it, ring and all.
 */
const BODY_CLEARS_FADE = "scroll-pb-4";

/** The hosted document on show, or null. */
function useShownDocument(): {
  id: string;
  kind: string;
  folderId: string;
} | null {
  const read = () => managedDocumentStore.get().shown?.document ?? null;
  return useSyncExternalStore(managedDocumentStore.subscribe, read, read);
}

export const PROPERTIES_LABELS = {
  title: "Properties",
  description: "Fill in the fields this document leaves open.",
  notEditing:
    "The fields this document leaves open. Switch to Edit to fill them in.",
  listOnly: "The fields this document leaves open.",
  // A story or document opens with its Design; the fields follow it, often below the fold.
  storyDescription:
    "See this story's design, and fill in the fields it leaves open.",
  storyNotEditing:
    "This story's design, and the fields it leaves open. Switch to Edit to fill them in.",
  storyListOnly: "This story's design, and the fields it leaves open.",
  docDescription:
    "See this document's design, and fill in the fields it leaves open.",
  docNotEditing:
    "This document's design, and the fields it leaves open. Switch to Edit to fill them in.",
  docListOnly: "This document's design, and the fields it leaves open.",
  designOnly: "The design this document uses.",
  designOnlyStory: "The design this story uses.",
  themeOnly: "The theme this diagram uses.",
  loadingTemplate: "Loading the design…",
  close: "Close",
} as const;

export function DocumentPropertiesDialog({
  text,
  onChange,
  readOnly,
  editing = true,
  loadDesigns,
}: {
  text: string;
  onChange: (next: string) => void;
  /** The person may not write this document: the fields are listed only. */
  readOnly: boolean;
  /** False outside Edit: the fields are listed, with a word on where to fill them in. */
  editing?: boolean;
  /** Where the panels read the designs and themes; by default, the Design area. */
  loadDesigns?: () => Promise<HostedDesign>;
}) {
  const canFill = editing && !readOnly;
  const open = useManagedDocumentDialog() === "properties";
  const shown = useShownDocument();
  const storyId = shown?.kind === "story" ? shown.id : null;
  const isDocument = shown?.kind === "doc";
  const isDiagram = shown?.kind === "diagram";
  // Whether the window lists fields is settled when it opens: filling the last one in keeps them.
  // Where a conflict notice is drawn: above the design cards (DG-611).
  const [notice, setNotice] = useState<HTMLElement | null>(null);
  const [opened, setOpened] = useState({ open: false, fields: false });
  if (opened.open !== open)
    setOpened({ open, fields: findPlaceholders(text).length > 0 });
  const close = () => managedDocumentActions.closeDialog();
  const keptTop = useKeptTop(open);
  const bodyMoreBelow = useBodyMoreBelow();
  const placeWindow = keptTop.ref;
  // P41: brand-ui's `DialogContent` drops the cleanup this returns; each part lets go on `null`.
  // The body's edge is measured before the window is placed, so the window centres on its height.
  const windowRef = useCallback(
    (content: HTMLElement | null) => {
      const unmark = bodyMoreBelow(content);
      const unplace = placeWindow(content);
      return () => {
        unplace?.();
        unmark?.();
      };
    },
    [placeWindow, bodyMoreBelow],
  );
  const designOnly = (storyId !== null || isDocument) && !opened.fields;
  const panelKind = storyId
    ? "story"
    : isDocument
      ? "doc"
      : isDiagram
        ? "diagram"
        : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogShell
        size="md"
        variant="read-only"
        data-slot="document-properties"
        ref={windowRef}
        onPointerDownCapture={keptTop.keep}
        onKeyDownCapture={keptTop.keep}
        // A design choice's toast (Undo) is outside the window: a click on it keeps the window open.
        onInteractOutside={(event) => {
          const target = event.target;
          if (
            target instanceof Element &&
            target.closest("[data-sonner-toaster]")
          )
            event.preventDefault();
        }}
        title={PROPERTIES_LABELS.title}
        description={
          isDiagram
            ? PROPERTIES_LABELS.themeOnly
            : designOnly
              ? storyId
                ? PROPERTIES_LABELS.designOnlyStory
                : PROPERTIES_LABELS.designOnly
              : canFill
                ? storyId
                  ? PROPERTIES_LABELS.storyDescription
                  : isDocument
                    ? PROPERTIES_LABELS.docDescription
                    : PROPERTIES_LABELS.description
                : readOnly
                  ? storyId
                    ? PROPERTIES_LABELS.storyListOnly
                    : isDocument
                      ? PROPERTIES_LABELS.docListOnly
                      : PROPERTIES_LABELS.listOnly
                  : storyId
                    ? PROPERTIES_LABELS.storyNotEditing
                    : isDocument
                      ? PROPERTIES_LABELS.docNotEditing
                      : PROPERTIES_LABELS.notEditing
        }
        closeLabel={PROPERTIES_LABELS.close}
        bodyClassName={`flex flex-col gap-3 ${BODY_CLEARS_FADE} ${MORE_BELOW_FADE}`}
        // The Design comes first and stands above the fields: Tab starts there, with the body at its
        // top, not in a first field the block has pushed down. A list of fields alone keeps the rule.
        onOpenAutoFocus={
          storyId || isDocument
            ? (event) => {
                event.preventDefault();
                (event.currentTarget as HTMLElement | null)?.focus({
                  preventScroll: true,
                });
              }
            : undefined
        }
        // Closing hands keyboard focus back to the File menu it opened from.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          focusFileMenu();
        }}
      >
        <div
          data-slot="design-notice"
          ref={setNotice}
          className="empty:hidden"
        />
        {storyId || isDocument || isDiagram ? (
          <DesignChoicePanel
            text={text}
            designKey={storyId ? "template" : isDocument ? "design" : "theme"}
            folderId={shown?.folderId ?? ""}
            canWrite={editing && !readOnly}
            reason={
              storyId || isDocument
                ? readOnly
                  ? DESIGN_PROPERTIES_LABELS.readOnly(
                      storyId ? "story" : "document",
                    )
                  : DESIGN_PROPERTIES_LABELS.notEditing
                : null
            }
            onChange={onChange}
          />
        ) : null}
        {/* DG-610: under the design cards. */}
        {shown && brandKindOf(shown.kind) ? (
          <BrandSwitch
            key={shown.id}
            text={text}
            documentId={shown.id}
            kind={brandKindOf(shown.kind)!}
            folderId={shown.folderId}
            canWrite={canFill}
            mayEdit={!readOnly}
            reason={
              canFill
                ? null
                : readOnly
                  ? DESIGN_PROPERTIES_LABELS.brand.readOnly(
                      isDiagram ? "diagram" : storyId ? "story" : "document",
                    )
                  : DESIGN_PROPERTIES_LABELS.brand.notEditing
            }
            onChange={onChange}
          />
        ) : null}
        <DesignNoticeSlot.Provider value={notice}>
          <Suspense
            fallback={
              panelKind ? (
                <PropertiesPanelLoading
                  kind={panelKind}
                  text={text}
                  readOnly={readOnly}
                  editing={editing}
                  hideChoice
                />
              ) : null
            }
          >
            {storyId ? (
              <StoryTemplatePanel
                documentId={storyId}
                text={text}
                onChange={onChange}
                readOnly={!canFill}
                mayEdit={!readOnly}
                loadDesigns={loadDesigns}
                hideChoice
              />
            ) : null}
            {isDocument ? (
              <DocumentDesignPanel
                text={text}
                onChange={onChange}
                readOnly={readOnly}
                editing={editing}
                load={loadDesigns}
                hideChoice
              />
            ) : null}
            {isDiagram ? (
              <DiagramThemePanel
                text={text}
                onChange={onChange}
                readOnly={readOnly}
                editing={editing}
                load={loadDesigns}
                hideChoice
              />
            ) : null}
          </Suspense>
        </DesignNoticeSlot.Provider>
        {/* Its own wait: the slide editor it brings is large, and the Design above needs none of it. */}
        {storyId ? (
          <Suspense
            fallback={
              <StoryWaitingScreenLoading text={text} readOnly={!canFill} />
            }
          >
            <StoryWaitingScreenPanel
              documentId={storyId}
              text={text}
              onChange={onChange}
              readOnly={!canFill}
            />
          </Suspense>
        ) : null}
        {isDiagram || designOnly ? null : (
          <DocumentFieldsPanel
            text={text}
            onChange={onChange}
            readOnly={!canFill}
            alwaysShown
          />
        )}
      </DialogShell>
    </Dialog>
  );
}

/** A standalone diagram's Properties: the text the diagram store holds, one write per choice. */
export function DiagramPropertiesDialog({
  readOnly,
  editing,
}: {
  readOnly: boolean;
  editing: boolean;
}) {
  const text = useDiagram((s) => s.text);
  return (
    <DocumentPropertiesDialog
      text={text}
      onChange={diagramActions.setText}
      readOnly={readOnly}
      editing={editing}
    />
  );
}
