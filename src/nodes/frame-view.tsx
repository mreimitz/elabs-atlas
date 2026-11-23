/**
 * DG-116 — a frame: a referenced diagram of another kind drawn read-only inside its host (a node,
 * a participant, a tile or region, a tree node, an ERD table, a process subprocess).
 *
 * The diagram inside is compiled from the same workspace files the host's own compile read, with
 * the frame's scope (its reference chain and the budget left), and laid out in its own kind's
 * layout in a nested canvas the size the compile gave (`frame.width` × `frame.height`), zoomed to
 * fit. Nothing inside is selected, dragged, connected or deleted; a card opens on hover and on `?`
 * as on the canvas. Once laid out it reports its natural size (`reportFrameSize`), which the next
 * compile caps and zooms.
 */
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  cn,
} from "@elabs-ai/components-ui";
import { ReactFlowProvider, type Node } from "../compat/flow";
import { catalogVersion, onCatalogChange } from "../catalog/catalog-bundle";
import {
  PreviewCanvas,
  type LivePreview,
} from "../interaction/component-preview";
import { CompositeActionContext } from "../interaction/composite-actions";
import {
  DETAILS_CARD_CLASS,
  DETAILS_CARD_OFFSET,
} from "../interaction/details-card-class";
import { interactionActions } from "../interaction/interaction-store";
import { ReadonlyNodeDetails } from "../interaction/readonly-node-details";
import type { CompiledFrame } from "../spec/compose/frame-types";
import { compileText } from "../state/compile-text";
import { currentComponentFiles } from "../state/component-files";
import { currentDocumentCatalog } from "../state/document-catalog";
import { useDiagram } from "../state/diagram-store";
import {
  currentFrameSizes,
  framesOutdated,
  reportFrameSize,
  useFrameSizesVersion,
} from "../state/frame-sizes";
import { StoryHighlightContext } from "../story/highlight-context";

export const FRAME_LABELS = {
  image: (title: string) => `Diagram ${title}, drawn in its frame`,
  unavailable: "This diagram can't be drawn here.",
};

/** The diagram drawn inside a frame, compiled with the frame's scope; null when unreadable. */
function useFrameCompiled(frame: CompiledFrame) {
  // Component refresh publishes the files before replacing compiled (as `ComponentPreview`).
  useDiagram((state) => state.compiled);
  const catalog = useSyncExternalStore(
    onCatalogChange,
    catalogVersion,
    catalogVersion,
  );
  const sizesVersion = useFrameSizesVersion();
  const files = currentComponentFiles();
  const file = files.get(frame.path);
  const text = file && "text" in file ? file.text : null;
  const last = useRef<{
    text: string;
    files: unknown;
    catalog: number;
    compiled: ReturnType<typeof compileText>;
  } | null>(null);
  return useMemo(() => {
    if (text === null) return (last.current = null);
    // A size reported for a frame nested inside recompiles only when it changes one here.
    const previous = last.current;
    if (
      previous &&
      previous.text === text &&
      previous.files === files &&
      previous.catalog === catalog &&
      !framesOutdated(previous.compiled.spec?.nodes, currentFrameSizes())
    )
      return previous;
    last.current = {
      text,
      files,
      catalog,
      compiled: compileText(text, {
        files,
        catalog: currentDocumentCatalog(),
        frame: frame.scope,
        frameSizes: currentFrameSizes(),
      }),
    };
    return last.current;
    // `catalog` and `sizesVersion` are the versions the compile reads through.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, files, catalog, sizesVersion, frame.scope.budget, frame.key]);
}

export default FrameView;

export function FrameView({
  frame,
  title,
  className,
}: {
  frame: CompiledFrame;
  /** The host's name, for the frame's accessible label. */
  title: string;
  className?: string;
}) {
  const drawn = useFrameCompiled(frame);
  const compiled = drawn?.compiled ?? null;
  const box = useRef<HTMLDivElement>(null);
  const [card, setCard] = useState<{
    node: Node;
    rect: { left: number; top: number; width: number; height: number };
    by: "pointer" | "keyboard";
  } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const anchorOf = useCallback((element: Element) => {
    const frameBox = box.current!;
    const outer = frameBox.getBoundingClientRect();
    const inner = element.getBoundingClientRect();
    // The frame sits on a zoomed canvas: screen pixels back to the frame's own.
    const scale = frameBox.offsetWidth ? outer.width / frameBox.offsetWidth : 1;
    return {
      left: (inner.left - outer.left) / scale,
      top: (inner.top - outer.top) / scale,
      width: inner.width / scale,
      height: inner.height / scale,
    };
  }, []);

  const live: LivePreview = useMemo(
    () => ({
      onNatural: (size) => reportFrameSize(frame.key, size),
      onNodeMouseEnter: (event: ReactMouseEvent, node: Node) => {
        if (event.buttons !== 0) return;
        // The host's own card gives way to the card of what is under the pointer.
        interactionActions.closeCard();
        clearTimeout(timer.current);
        const element = event.currentTarget as Element;
        timer.current = setTimeout(
          () => setCard({ node, rect: anchorOf(element), by: "pointer" }),
          150,
        );
      },
      onNodeMouseLeave: () => {
        clearTimeout(timer.current);
        timer.current = setTimeout(
          () => setCard((open) => (open?.by === "pointer" ? null : open)),
          200,
        );
      },
    }),
    [frame.key, anchorOf],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!target.classList.contains("react-flow__node")) return;
    // Inner ids may repeat the host diagram's own: the outer canvas never sees these keys.
    event.stopPropagation();
    if (event.key === "Escape") return setCard(null);
    if (event.key !== "?") return;
    const id = target.dataset.id ?? "";
    const node = compiled?.graph?.nodes.find((n) => n.id === id);
    if (!node) return;
    event.preventDefault();
    setCard({ node, rect: anchorOf(target), by: "keyboard" });
  };

  const available =
    compiled?.ok && compiled.graph && compiled.spec && compiled.view;
  return (
    <div
      ref={box}
      data-slot="kind-frame"
      data-frame-kind={frame.kind}
      data-frame-path={frame.path}
      data-frame-pending={frame.pending ? "" : undefined}
      className={cn(
        "nodrag nopan nowheel relative shrink-0 overflow-hidden rounded-md border border-border bg-background",
        className,
      )}
      // DG-116: the size the compile gave (a computed box, as a canvas node's own size is).
      style={{ width: frame.width, height: frame.height }}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {available && compiled.graph!.nodes.length ? (
        <CompositeActionContext.Provider value={null}>
          <StoryHighlightContext.Provider value={null}>
            <ReactFlowProvider key={`${frame.key}:${drawn!.text}`}>
              <PreviewCanvas
                compiled={compiled}
                title={FRAME_LABELS.image(title)}
                particles={false}
                live={live}
              />
            </ReactFlowProvider>
          </StoryHighlightContext.Provider>
        </CompositeActionContext.Provider>
      ) : (
        <div
          role="status"
          className="absolute inset-0 grid place-items-center p-4 text-meta text-muted-foreground"
        >
          {FRAME_LABELS.unavailable}
        </div>
      )}
      <Popover
        open={card !== null}
        onOpenChange={(open) => {
          if (!open) setCard(null);
        }}
      >
        <PopoverAnchor asChild>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute"
            style={
              card
                ? {
                    left: card.rect.left,
                    top: card.rect.top,
                    width: card.rect.width,
                    height: card.rect.height,
                  }
                : undefined
            }
          />
        </PopoverAnchor>
        <PopoverContent
          data-slot="details-card"
          data-frame-card=""
          side="right"
          sideOffset={DETAILS_CARD_OFFSET}
          className={DETAILS_CARD_CLASS}
          onMouseEnter={() => clearTimeout(timer.current)}
          onMouseLeave={live.onNodeMouseLeave}
          onOpenAutoFocus={(event) => {
            if (card?.by === "pointer") event.preventDefault();
          }}
        >
          {card ? <ReadonlyNodeDetails node={card.node} /> : null}
        </PopoverContent>
      </Popover>
    </div>
  );
}
