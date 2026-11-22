/**
 * DG-165: `::block{ref="blk/<id>"}` in a document body, read and drawn. The embeds extension
 * (`../document-embeds-extension.tsx`) places one `DocumentBlock` per such leaf on every surface
 * that draws a body through it: the editor's preview, the Web and Pages views and the PDF.
 *
 * Which version (owner decision, DG-165): the document's own preview draws the block's latest
 * version (`getBlock` without `revisionId`); a publication's view draws the block version its
 * revision pins (`getBlock` with the publication's `revisionId`), also for a block deleted since.
 * The references answer says which: a publication's answer carries its `publicationId`.
 *
 * The block is read when it nears its scroll area (at once on a print view, the read handed to its
 * `track` until the drawing is committed). One read per block and version is shared; a failed one
 * is forgotten, so the next drawing asks again. A missing, refused or deleted block, a failed read
 * and a definition that cannot be drawn all draw "This block is not available."; an internal block
 * draws nothing for a customer.
 *
 * DG-165 part 8b: a diagram view draws what its caller's `diagram` function draws for it (the
 * body extension and the block page hand it `DiagramViewFigure`, the `::diagram` figure); without
 * one it draws "This block is not available.". The figure is not imported here: that would pull
 * this module into the largest import cycle, through the body extension.
 */
import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  BLOCK_ASSET_LABELS,
  BlockAssetDrawing,
  BlockPending,
  BlockUnavailable,
} from "../../document-editor/blocks/block-asset-views";
import {
  blockDrawingOf,
  type BlockDrawing,
  type DiagramViewModel,
} from "../../document-editor/blocks/block-assets";
import type { BrandBlockModel } from "../../document-editor/blocks/brand-blocks";
import type { BlockKind } from "../document-blocks";
import {
  assetIdOfUrl,
  assetUrlFor,
  type AssetSource,
} from "../document-assets";
import { managedClient } from "../store";
import { startNear, useFigureDisplay } from "./figure-display";

export type DocumentBlockState =
  | { status: "pending" }
  | {
      status: "ready";
      title: string;
      kind: BlockKind;
      drawing: BlockDrawing;
    }
  | { status: "unavailable" };

const READ_LIMIT = 64;
const reads = new Map<string, Promise<DocumentBlockState>>();
const settled = new Map<string, DocumentBlockState>();

/** The read of one block's version: its latest (`revisionId` null) or a revision's pin. */
export function documentBlockKey(
  documentId: string,
  blockId: string,
  revisionId: string | null,
): string {
  return `${documentId}:${blockId}:${revisionId ?? "latest"}`;
}

function remember<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key);
  if (map.size >= READ_LIMIT) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

/**
 * Reads one block (shared per block and version) and says what it draws as. Never rejects: a
 * refusal or a failed read is `unavailable`, and is not kept for the next drawing.
 */
export function readDocumentBlock(
  documentId: string,
  blockId: string,
  revisionId: string | null,
): Promise<DocumentBlockState> {
  const key = documentBlockKey(documentId, blockId, revisionId);
  const known = reads.get(key);
  if (known) return known;
  const reading = managedClient()
    .getBlock(documentId, blockId, revisionId ? { revisionId } : {})
    .then(
      ({ value }): DocumentBlockState =>
        // The latest version of a deleted block is gone; a revision's pin still shows it.
        value.deleted && !revisionId
          ? { status: "unavailable" }
          : {
              status: "ready",
              title: value.title,
              kind: value.kind,
              drawing: blockDrawingOf(value),
            },
      (): DocumentBlockState => ({ status: "unavailable" }),
    )
    .then((state) => {
      if (state.status !== "ready" && reads.get(key) === reading)
        reads.delete(key);
      remember(settled, key, state);
      return state;
    });
  remember(reads, key, reading);
  return reading;
}

/**
 * Forgets what was read of one block (every version), so its next drawing reads it again: for
 * the block's editor after a save.
 */
export function forgetDocumentBlock(documentId: string, blockId: string): void {
  const prefix = `${documentId}:${blockId}:`;
  for (const map of [reads, settled])
    for (const key of [...map.keys()])
      if (key.startsWith(prefix)) map.delete(key);
}

/** Test seam: forget every block read. */
export function forgetDocumentBlocks(): void {
  reads.clear();
  settled.clear();
}

/** A hero's picture as a block draws it: an `asset:` picture from the body's route, else its alt. */
function heroPictures(
  model: BrandBlockModel,
  source: AssetSource | null,
): { picture?: ReactElement; background?: ReactElement } {
  if (model.kind !== "hero") return {};
  const url = (src: string) => {
    const assetId = assetIdOfUrl(src);
    return assetId && source ? assetUrlFor(source, assetId) : null;
  };
  const out: { picture?: ReactElement; background?: ReactElement } = {};
  if (model.picture) {
    const src = url(model.picture.src);
    out.picture = src ? (
      <img
        src={src}
        alt={model.picture.alt}
        loading="lazy"
        className="block h-auto w-full"
      />
    ) : model.picture.alt ? (
      <span className="text-caption text-muted-foreground">
        {model.picture.alt}
      </span>
    ) : undefined;
  }
  if (model.background) {
    const src = url(model.background.src);
    if (src)
      out.background = (
        <div data-part="background" aria-hidden="true">
          <img src={src} alt="" loading="lazy" />
        </div>
      );
  }
  return out;
}

export interface DocumentBlockProps {
  blockId: string;
  /** Draws a diagram view's figure; absent, a diagram view is not available. */
  diagram?: DrawDiagramView;
  /** The directive is internal: a customer sees nothing of it. */
  internal: boolean;
  /** The document whose body shows the block; null until the references answer. */
  documentId: string | null;
  /** The revision whose pin is shown (a publication's); null: the latest version. */
  revisionId: string | null;
  /** Where the body's images come from (a hero's picture). */
  source: AssetSource | null;
}

/** A diagram view's figure, drawn by the caller (`DiagramViewFigure`). */
export type DrawDiagramView = (model: DiagramViewModel) => ReactNode;

/** What one block shows, given what was read of it. */
export function DocumentBlockView({
  blockId,
  state,
  source,
  diagram,
}: {
  blockId: string;
  state: DocumentBlockState;
  source: AssetSource | null;
  /** Draws a diagram view's figure; absent, a diagram view is not available. */
  diagram?: DrawDiagramView;
}) {
  const drawing = state.status === "ready" ? state.drawing : null;
  return (
    <div
      data-slot="document-block"
      data-block-id={blockId}
      data-block-kind={state.status === "ready" ? state.kind : undefined}
      data-state={
        state.status === "ready" && drawing?.kind === "unreadable"
          ? "unavailable"
          : state.status
      }
      className="min-w-0"
    >
      {state.status === "pending" ? (
        <BlockPending />
      ) : state.status === "unavailable" || !drawing ? (
        <BlockUnavailable />
      ) : drawing.kind === "unreadable" ? (
        <BlockUnavailable title={state.title} />
      ) : (
        <BlockAssetDrawing
          drawing={drawing}
          {...(drawing.kind === "brand"
            ? heroPictures(drawing.model, source)
            : {})}
          {...(drawing.kind === "diagram-view" && diagram
            ? { diagram: diagram(drawing) }
            : {})}
        />
      )}
    </div>
  );
}

export function DocumentBlock({
  blockId,
  diagram,
  internal,
  documentId,
  revisionId,
  source,
}: DocumentBlockProps) {
  const { audience, eager, track } = useFigureDisplay();
  const hidden = internal && audience === "customer";
  const key = documentId
    ? documentBlockKey(documentId, blockId, revisionId)
    : null;
  const target = useRef<HTMLDivElement>(null);
  const [answer, setAnswer] = useState<{
    key: string;
    state: DocumentBlockState;
  }>();
  const state: DocumentBlockState =
    answer && answer.key === key
      ? answer.state
      : ((key ? settled.get(key) : undefined) ?? { status: "pending" });
  // A print view waits until the drawing is committed, so its pictures are in the page.
  const committed = useRef<(() => void) | null>(null);
  useEffect(() => {
    const element = target.current;
    if (hidden || !documentId || !key || !element) return;
    let live = true;
    const stop = startNear(
      element,
      () => {
        if (track && !settled.has(key))
          track(new Promise<void>((done) => (committed.current = done)));
        readDocumentBlock(documentId, blockId, revisionId).then((next) => {
          if (live) setAnswer({ key, state: next });
          else committed.current?.();
        });
      },
      eager,
    );
    return () => {
      live = false;
      stop();
      committed.current?.();
      committed.current = null;
    };
  }, [hidden, documentId, blockId, revisionId, key, eager, track]);
  useEffect(() => {
    if (state.status === "pending") return;
    committed.current?.();
    committed.current = null;
  }, [state.status]);
  if (hidden) return null;
  return (
    <div ref={target} className="min-w-0">
      <DocumentBlockView
        blockId={blockId}
        state={state}
        source={source}
        diagram={diagram}
      />
    </div>
  );
}

export { BLOCK_ASSET_LABELS };
