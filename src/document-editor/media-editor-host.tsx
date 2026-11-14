/**
 * DG-161: the media editor over the editor's selected picture or figure. A picture's address
 * comes from the page's resolver (`asset:` → the content route); a diagram figure is drawn
 * first (`useFigure`, through the document's resolved references) and the drawn picture is
 * what the crop is placed on. Apply writes the directive (`engine/media.ts`) and closes.
 *
 * DG-177: the one settings window for every reference kind. The page tells it about the target
 * (`hooks.useReferenceInfo`: its name, own title, a story's steps, and an answer for a
 * reference the saved revision does not hold yet); the preview is the page's own drawing of
 * the directive with the window's values (`DocumentEmbed`). DG-185: an included document's
 * window edits only its title heading; it has no Replace.
 *
 * DG-195: Replace is a step inside the window: it draws the page's reference list and preview
 * (`hooks.ReferenceList`) and takes only a target of the same kind. The header names the target
 * with its kind and where it lives (`ReferenceInfo.location`); an uploaded picture lives with
 * this document.
 *
 * DG-194: the node toolbar's Replace opens the window on that step (`startStep="replace"`), so
 * there is one way to pick a new target; Escape in the step goes back to the settings. Its
 * Caption on opens the window on the settings with the Footer ticked, empty and focused
 * (`startStep="caption"`, owner decision 2026-10-27): Cancel leaves no caption.
 *
 * DG-161: the window's "% | px" switch converts at the width of the text the target stands
 * in (`textWidthAt`), so the picture keeps its size when the unit changes. GitHub #20: it also
 * gets the picture's own width (`ownWidthAt`, or the drawn figure's), to tell whether left,
 * centre and right can show.
 */
import { useContext, useMemo, useRef, useState } from "react";
import { DocumentEmbed } from "../managed/figures/document-embed";
import { useFigure } from "../managed/figures/render-figure";
import type { FigureRequest } from "../managed/figures/figure-renderer";
import type { DocumentReferences } from "../managed/document-embeds";
import {
  applyMedia,
  mediaValueOf,
  referenceAttributes,
  type MediaTarget,
  type ReferenceKind,
} from "./engine/media";
import type { AtlasEditorHandle } from "./engine/create-editor";
import type { DirectiveAttributes } from "./engine/schema";
import { editorEmbedEntry } from "./embed-entry";
import {
  MEDIA_EDITOR_LABELS,
  MediaEditorDialog,
  type MediaEditorValue,
} from "./media-editor";
import type { ReferenceInfo } from "./reference-info";
import { ownWidthAt, textWidthAt } from "./node-sizes";
import { EditorReferencesContext } from "./references-context";
import type { VisualEditorHooks } from "./visual-editor";

type DirectiveKind = Exclude<ReferenceKind, "image">;

const NO_ATTRIBUTES: DirectiveAttributes = {};
const noInfo = (): ReferenceInfo => ({});

function useFigureRequest(
  kind: ReferenceKind,
  attributes: DirectiveAttributes,
  references: DocumentReferences | null,
): FigureRequest | null {
  return useMemo(() => {
    if (kind !== "diagram" || !references) return null;
    const reference = attributes.ref;
    const embed = references.embeds.find(
      (entry) =>
        entry.name === "diagram" &&
        entry.reference === reference &&
        entry.target,
    );
    if (!embed?.target) return null;
    const lens = attributes.lens === "visual" ? "visual" : "technical";
    return {
      part: {
        documentId: embed.target.documentId,
        revisionId: embed.target.revisionId,
        publicationId: embed.target.publicationId,
      },
      lens,
    };
  }, [kind, attributes, references]);
}

/** The page's drawing of a directive with the window's values; nothing while it cannot draw. */
function ReferencePreview({
  kind,
  attributes,
  references,
}: {
  kind: DirectiveKind;
  attributes: DirectiveAttributes;
  references: DocumentReferences | null;
}) {
  const written = JSON.stringify(attributes);
  const entry = useMemo(
    () => editorEmbedEntry(kind, JSON.parse(written), references),
    [kind, written, references],
  );
  return entry ? <DocumentEmbed entry={entry} /> : null;
}

export function MediaEditorHost({
  target,
  handle,
  resolveImageSrc,
  hooks,
  startStep = null,
  onClose,
}: {
  target: MediaTarget | null;
  handle: AtlasEditorHandle;
  resolveImageSrc?: (src: string) => string;
  hooks?: VisualEditorHooks;
  /**
   * DG-194: the step the window opens on (the node toolbar's Replace), or the caption field it
   * opens focused on (its Caption on); null: the settings.
   */
  startStep?: "replace" | "caption" | null;
  onClose: () => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const saved = useContext(EditorReferencesContext);
  const [swap, setSwap] = useState<Pick<
    MediaEditorValue,
    "ref" | "step" | "node"
  > | null>(null);
  const kind: ReferenceKind =
    !target || target.kind === "inline-image" ? "image" : target.kind;
  const written =
    target && target.kind !== "inline-image"
      ? target.attributes
      : NO_ATTRIBUTES;
  // What the reference shows now: as written, or the target chosen with Replace.
  const current = useMemo<DirectiveAttributes>(
    () =>
      swap
        ? {
            ...written,
            ...(swap.ref ? { ref: swap.ref } : {}),
            ...(swap.node ? { node: swap.node } : {}),
          }
        : written,
    [written, swap],
  );
  const useInfo = hooks?.useReferenceInfo ?? noInfo;
  const info = useInfo(kind, current);
  const references = info.references ?? saved;
  const request = useFigureRequest(kind, current, references);
  const figure = useFigure(request, anchor);
  const initial = useMemo<MediaEditorValue>(
    () =>
      target
        ? mediaValueOf(target)
        : { framing: { align: "left" }, alt: "", caption: "" },
    [target],
  );
  if (!target) return null;
  const textWidth = textWidthAt(handle, target.pos);
  const isFigure = kind === "diagram";
  const imageSrc =
    target.kind === "inline-image" ? target.src : (written.src ?? "");
  const src = isFigure
    ? figure.status === "ready"
      ? figure.figure.url
      : null
    : kind === "image"
      ? resolveImageSrc
        ? resolveImageSrc(imageSrc)
        : imageSrc
      : null;
  const ratio =
    isFigure && figure.status === "ready" && figure.figure.height
      ? figure.figure.width / figure.figure.height
      : null;
  // GitHub #20: the drawn figure's own width (a target chosen with Replace has its own), or
  // the page's drawing of the picture; the window turns alignment off where it cannot show.
  const cap = Number(current.height);
  const ownWidth =
    isFigure && figure.status === "ready"
      ? ratio && cap > 0 && figure.figure.height > cap
        ? cap * ratio
        : figure.figure.width
      : ownWidthAt(handle, target.pos);
  const directive = kind === "image" ? null : kind;
  const List = hooks?.ReferenceList;
  const t = MEDIA_EDITOR_LABELS;
  const location = info.location?.length
    ? info.location.join(" / ")
    : undefined;
  return (
    <>
      {/* The figure renderer draws when this anchor is on screen; the dialog is. */}
      <div ref={anchor} aria-hidden className="absolute size-px" />
      <MediaEditorDialog
        open
        src={src}
        kind={kind}
        initial={initial}
        ratio={ratio}
        textWidth={textWidth}
        ownWidth={ownWidth}
        suggested={{ title: info.title, description: info.description }}
        steps={info.steps}
        swap={swap}
        startOnReplace={startStep === "replace"}
        startOnCaption={startStep === "caption"}
        source={
          directive
            ? {
                label: info.label ?? current.ref ?? "",
                ...(location ? { location } : {}),
                ...(info.component ? { component: true } : {}),
                ...(current.ref?.startsWith("ws/")
                  ? { openHref: `#m/doc/${current.ref.slice(3)}` }
                  : {}),
              }
            : {
                label: initial.alt || t.kinds.image,
                location: t.uploaded,
              }
        }
        replace={
          List && directive && directive !== "include"
            ? {
                List,
                onPick: (spec) =>
                  setSwap({
                    ref: spec.attributes.ref,
                    step: spec.attributes.step ?? null,
                    node: spec.attributes.node,
                  }),
              }
            : undefined
        }
        preview={
          directive
            ? (value) => (
                <ReferencePreview
                  kind={directive}
                  attributes={referenceAttributes(directive, written, value)}
                  references={references}
                />
              )
            : undefined
        }
        onClose={onClose}
        onApply={(value) => {
          const view = handle.view();
          const tr = applyMedia(view.state, target, value);
          if (tr) view.dispatch(tr);
          onClose();
          view.focus();
        }}
      />
    </>
  );
}
