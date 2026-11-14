/**
 * DG-158: how an Atlas directive looks inside the visual editor. A leaf (`::diagram`, `::story`,
 * `::element`, `::catalog`, `::include`, `::part`) is a card: its kind, its reference and, when
 * the page's references resolve it, the part's title and status. A container (`:::internal`,
 * `:::guidance`, an override) is a framed region with a head and an editable body. Both are
 * real React views (prosemirror-adapter), so later items replace a card with a live figure
 * without changing the schema. DG-167: a whitepaper block has its own view
 * (`whitepaper-view.tsx`).
 *
 * Owner report 2026-10-18: a reference the page can draw (a resolved diagram, story, element or
 * include, any catalog entry) is drawn here as the page draws it (`DocumentEmbed`); the card
 * stays for one the saved revision does not resolve yet. A picture or figure has an Edit button
 * (on hover, focus or selection) and opens its settings on a double-click; so does an include of
 * a whole document (DG-185: its title heading).
 */
import { useNodeViewContext } from "@prosemirror-adapter/react";
import { Badge, Button, cn } from "@elabs-ai/components-ui";
import {
  BookOpen,
  Bookmark,
  Box,
  EyeOff,
  FileInput,
  Lightbulb,
  Package,
  Pencil,
  Shapes,
  type LucideIcon,
} from "lucide-react";
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { NodeSelection } from "@milkdown/kit/prose/state";
import {
  EditorReferencesContext,
  ReferenceEditContext,
} from "../references-context";
import { editorEmbedEntry } from "../embed-entry";
import { DocumentEmbed } from "../../managed/figures/document-embed";
import { DOCUMENT_EMBED_LABELS } from "../../managed/figures/embed-placeholder";
import type { DirectiveAttributes } from "../engine/schema";
import { REFERENCE_SETTINGS, isEditableReference } from "../engine/media";
import {
  NODE_WIDTH_PERCENT,
  draggedWidthPercent,
  snapWidthPercent,
  widthPercentNode,
} from "../node-tools";
import { PageBreakMark } from "../../managed/figures/structure-block";
import { ColumnsDirectiveView } from "./columns-view";
import { FramedPicture } from "../../managed/figures/framed-picture";
import { framingOf, type FramingAlign } from "../../managed/figures/framing";
import { slotsOf } from "../../illustration/inline";
import { ImageSrcContext } from "./image-view";
import { isWhitepaperBlock } from "../../managed/blocks/whitepaper-blocks";
import { WhitepaperDirectiveView } from "./whitepaper-view";
import { DecorationView } from "./decoration-view";

export const DIRECTIVE_VIEW_LABELS = {
  unknown: "Directive",
  internal: "Internal — readers will not see this",
  guidance: "Guidance — not part of the document",
  override: "Local override of the part's text",
  part: "Part",
  edit: "Edit",
  resizeWidth: "Width: drag, or use the arrow keys",
} as const;

/** Events the Edit button keeps from the editor (a mouse down would start a block drag). */
const BUTTON_EVENTS = ["mousedown", "keydown", "dragstart"] as const;

const ICONS: Record<string, LucideIcon> = {
  diagram: Shapes,
  story: BookOpen,
  element: Box,
  catalog: Package,
  include: FileInput,
  part: Bookmark,
  internal: EyeOff,
  guidance: Lightbulb,
};

function kindLabel(name: string): string {
  const names = DOCUMENT_EMBED_LABELS.names as Record<string, string>;
  if (name in names) return names[name]!;
  if (name === "part") return DIRECTIVE_VIEW_LABELS.part;
  return DIRECTIVE_VIEW_LABELS.unknown;
}

/** The reference a directive names (`ref`, or `path` for a part). */
export function referenceOf(attrs: DirectiveAttributes): string | null {
  return attrs.ref ?? attrs.path ?? null;
}

/** The attribute summary shown after the reference (everything but the reference itself). */
export function attributeSummary(attrs: DirectiveAttributes): string {
  return Object.entries(attrs)
    .filter(([key]) => key !== "ref" && key !== "path")
    .map(([key, value]) => `${key}=${value}`)
    .join("  ");
}

/** The drawn box a picture's or figure's framing sizes (its `figure`). */
const FRAME_BOX = "figure[data-align]";

/** Keeps a control's events from the editor (a mouse down would start a block drag). */
function useStopEvents(ref: { current: HTMLElement | null }) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const stop = (event: Event) => event.stopPropagation();
    for (const type of BUTTON_EVENTS) element.addEventListener(type, stop);
    return () => {
      for (const type of BUTTON_EVENTS) element.removeEventListener(type, stop);
    };
  });
}

/**
 * DG-194: a picture's or figure's side handle. Dragging it sets the width the settings window's
 * Width slider sets (`widthPercentNode`: percent of the text width in steps of 5, 100 the
 * picture's own width); the arrow keys move it a step, as a chart's handle does. The toolbar's
 * Width and the window's slider are the keyboard alternative. It sits on the box's right edge,
 * or its left edge when the box is aligned right.
 */
function WidthHandle({
  container,
  align,
  selected,
}: {
  container: { current: HTMLDivElement | null };
  align: FramingAlign;
  selected: boolean;
}) {
  const { view, getPos } = useNodeViewContext();
  const handle = useRef<HTMLButtonElement>(null);
  const [edge, setEdge] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const frameOf = () =>
    container.current?.querySelector<HTMLElement>(FRAME_BOX) ?? null;
  // Measured after every render, and whenever the drawn box comes, goes or changes: the figure
  // draws it only once it has loaded (again after each change of its attributes), which need
  // not change the reference's own size. A passive effect: the reference's own ref (`container`)
  // is set only after this child's layout effects have run.
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    const resized = new ResizeObserver(() => measure());
    let observed: HTMLElement | null = null;
    const measure = () => {
      const frame = frameOf();
      if (frame !== observed) {
        if (observed) resized.unobserve(observed);
        if (frame) resized.observe(frame);
        observed = frame;
      }
      if (!frame) return setEdge(null);
      const outer = root.getBoundingClientRect();
      const inner = frame.getBoundingClientRect();
      const x = (align === "right" ? inner.left : inner.right) - outer.left;
      const y = inner.top - outer.top + inner.height / 2;
      setEdge((now) => (now && now.x === x && now.y === y ? now : { x, y }));
    };
    measure();
    resized.observe(root);
    const changed = new MutationObserver(() => measure());
    changed.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["style", "data-align"],
    });
    return () => {
      resized.disconnect();
      changed.disconnect();
    };
  });
  const write = (percent: number) => {
    const pos = getPos();
    if (pos === undefined) return;
    const { selection } = view.state;
    if (!(selection instanceof NodeSelection && selection.from === pos))
      view.dispatch(
        view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)),
      );
    const tr = widthPercentNode(view.state, percent);
    if (tr) view.dispatch(tr);
  };
  const start = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const frame = frameOf();
    const root = container.current;
    if (!frame || !root || event.button !== 0) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const startWidth = frame.getBoundingClientRect().width;
    const column = root.clientWidth || startWidth;
    const written = frame.style.width;
    const { clientX } = event;
    let percent: number | null = null;
    setDragging(true);
    const move = (e: PointerEvent) => {
      percent = draggedWidthPercent(
        startWidth,
        e.clientX - clientX,
        column,
        align,
      );
      // A preview while dragging; the written width replaces it.
      frame.style.width = `${percent}%`;
    };
    const end = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
      frame.style.width = written;
      setDragging(false);
      if (percent !== null) write(percent);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };
  const keys = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const frame = frameOf();
    const root = container.current;
    if (!frame || !root) return;
    const now =
      (frame.getBoundingClientRect().width / Math.max(1, root.clientWidth)) *
      100;
    write(snapWidthPercent(now) + step * NODE_WIDTH_PERCENT.step);
  };
  // Native listeners, as the Edit button's: the editor must not see the handle's mouse down (a
  // block drag) or its keys (a caret move). Its arrow keys are handled here too, since a key
  // stopped on the way up never reaches React's own listener.
  useEffect(() => {
    const element = handle.current;
    if (!element) return;
    const stop = (event: Event) => event.stopPropagation();
    const onKey = (event: KeyboardEvent) => {
      event.stopPropagation();
      keys(event);
    };
    element.addEventListener("mousedown", stop);
    element.addEventListener("dragstart", stop);
    element.addEventListener("keydown", onKey);
    return () => {
      element.removeEventListener("mousedown", stop);
      element.removeEventListener("dragstart", stop);
      element.removeEventListener("keydown", onKey);
    };
  });
  if (!edge) return null;
  return (
    <button
      ref={handle}
      type="button"
      data-resize="width"
      aria-label={DIRECTIVE_VIEW_LABELS.resizeWidth}
      onPointerDown={start}
      style={{ left: `${edge.x}px`, top: `${edge.y}px` }}
      className={cn(
        "focus-ring absolute h-10 w-2 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize touch-none rounded-full bg-primary opacity-0 transition-opacity group-hover/reference:opacity-100 focus-visible:opacity-100",
        (selected || dragging) && "opacity-100",
      )}
    />
  );
}

/**
 * Owner report 2026-10-18: a drawn reference: the page's drawing, the selection ring, and for a
 * picture or figure an Edit button and a double-click that open its settings. DG-194: one sized
 * in percent of the text width has a side handle (`WidthHandle`).
 */
function DrawnReference({
  name,
  attributes,
  selected,
  children,
}: {
  name: string;
  attributes: DirectiveAttributes;
  selected: boolean;
  children: ReactNode;
}) {
  const { getPos } = useNodeViewContext();
  const edit = useContext(ReferenceEditContext);
  const button = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const open =
    edit && isEditableReference(name, attributes)
      ? () => {
          const pos = getPos();
          if (pos !== undefined) edit(pos);
        }
      : null;
  useStopEvents(button);
  const sized =
    open !== null &&
    (REFERENCE_SETTINGS as Record<string, { width: string | null }>)[name]
      ?.width === "percent";
  return (
    <div
      ref={root}
      data-slot="atlas-directive-leaf"
      data-directive={name}
      data-drawn=""
      data-selected={selected || undefined}
      contentEditable={false}
      onDoubleClick={
        open
          ? (event) => {
              event.preventDefault();
              open();
            }
          : undefined
      }
      className={cn(
        "group/reference relative my-2 rounded-md",
        selected && "ring-2 ring-ring ring-offset-2",
      )}
    >
      {children}
      {sized ? (
        <WidthHandle
          container={root}
          align={framingOf(attributes).align}
          selected={selected}
        />
      ) : null}
      {open ? (
        <div
          ref={button}
          data-shown={selected || undefined}
          className="absolute top-2 right-2 opacity-0 transition-opacity group-hover/reference:opacity-100 focus-within:opacity-100 data-[shown]:opacity-100"
        >
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-slot="atlas-reference-edit"
            onClick={open}
          >
            <Pencil className="size-3.5" aria-hidden />
            {DIRECTIVE_VIEW_LABELS.edit}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function useResolved(name: string, reference: string | null) {
  const references = useContext(EditorReferencesContext);
  if (!references || !reference) return null;
  return (
    references.embeds.find(
      (embed) => embed.name === name && embed.reference === reference,
    ) ?? null
  );
}

export function LeafDirectiveView() {
  const { node, selected } = useNodeViewContext();
  const name = String(node.attrs.name);
  const attrs = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  const reference = referenceOf(attrs);
  const resolved = useResolved(name, reference);
  const resolveSrc = useContext(ImageSrcContext);
  const references = useContext(EditorReferencesContext);
  // One entry per directive and answer, so the figure is not asked for again on every render.
  const written = JSON.stringify(attrs);
  const entry = useMemo(
    () => editorEmbedEntry(name, JSON.parse(written), references),
    [name, written, references],
  );
  // DG-161: a framed picture is drawn as the page draws it.
  if (name === "image")
    return (
      <DrawnReference name={name} attributes={attrs} selected={selected}>
        <FramedPicture
          src={resolveSrc ? resolveSrc(attrs.src ?? "") : (attrs.src ?? "")}
          alt={attrs.alt ?? ""}
          framing={framingOf(attrs)}
          slots={slotsOf(attrs)}
          caption={attrs.caption}
          title={attrs.title}
          description={attrs.description}
        />
      </DrawnReference>
    );
  if (name === "pagebreak")
    return (
      <div
        data-slot="atlas-directive-leaf"
        data-directive={name}
        data-selected={selected || undefined}
        contentEditable={false}
        className={cn("rounded-md", selected && "ring-2 ring-ring")}
      >
        <PageBreakMark className="my-3" />
      </div>
    );
  // DG-168: a decoration is a compact chip with its page thumbnail and placement form.
  if (name === "decoration") return <DecorationView />;
  if (entry)
    return (
      <DrawnReference name={name} attributes={attrs} selected={selected}>
        <DocumentEmbed entry={entry} />
      </DrawnReference>
    );
  const Icon = ICONS[name] ?? Bookmark;
  const title = resolved?.target?.title ?? null;
  return (
    <div
      data-slot="atlas-directive-leaf"
      data-directive={name}
      data-selected={selected || undefined}
      className={cn(
        "atlas-directive my-2 flex items-center gap-3 rounded-md border border-border bg-surface px-3 py-2 text-body-sm",
        selected && "ring-2 ring-ring",
      )}
      contentEditable={false}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{kindLabel(name)}</span>
          {title ? <span className="truncate">{title}</span> : null}
          {resolved ? (
            <Badge
              variant={
                resolved.status === "published" ? "secondary" : "outline"
              }
            >
              {resolved.status}
            </Badge>
          ) : null}
        </div>
        <div className="truncate font-mono text-caption text-muted-foreground">
          {reference ?? ""}
          {attributeSummary(attrs) ? `  ${attributeSummary(attrs)}` : ""}
        </div>
      </div>
    </div>
  );
}

export function ContainerDirectiveView() {
  const { node, contentRef, selected } = useNodeViewContext();
  const name = String(node.attrs.name);
  const attrs = (node.attrs.attributes ?? {}) as DirectiveAttributes;
  // DG-159: a grid lays its columns out as the page does; a column is one editable cell.
  if (name === "columns") return <ColumnsDirectiveView />;
  if (name === "column")
    return (
      <div
        ref={contentRef}
        data-slot="atlas-column"
        data-directive={name}
        className="atlas-column atlas-directive__body min-w-0 rounded-md border border-dashed border-border px-3 py-2"
      />
    );
  // DG-167: a whitepaper block is drawn as the page draws it, under its form bar.
  if (isWhitepaperBlock(name)) return <WhitepaperDirectiveView name={name} />;
  const reference = referenceOf(attrs);
  const Icon = ICONS[name] ?? Bookmark;
  const note =
    name === "internal"
      ? DIRECTIVE_VIEW_LABELS.internal
      : name === "guidance"
        ? DIRECTIVE_VIEW_LABELS.guidance
        : name in DOCUMENT_EMBED_LABELS.names
          ? DIRECTIVE_VIEW_LABELS.override
          : null;
  return (
    <div
      data-slot="atlas-directive-container"
      data-directive={name}
      data-selected={selected || undefined}
      className={cn(
        "atlas-directive my-2 rounded-md border border-dashed border-border-strong",
        selected && "ring-2 ring-ring",
      )}
    >
      <div
        className="flex items-center gap-2 border-b border-dashed border-border-strong bg-surface px-3 py-1.5 text-caption text-muted-foreground"
        contentEditable={false}
      >
        <Icon className="size-3.5 shrink-0" aria-hidden />
        <span className="font-medium text-foreground">{kindLabel(name)}</span>
        {reference ? (
          <span className="truncate font-mono">{reference}</span>
        ) : null}
        {note ? <span className="truncate">{note}</span> : null}
      </div>
      <div ref={contentRef} className="atlas-directive__body px-3 py-2" />
    </div>
  );
}
