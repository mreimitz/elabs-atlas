/**
 * DG-158: the visual editing surface of a Markdown document. It mounts the engine
 * (`createAtlasEditor`) on the document's body, draws Atlas directives through React views,
 * and shows the toolbar in the chosen presentation (DG-194): the top bar plus the bubble over a
 * selection, or the top bar only (`documentToolbarGroups`). Every edit comes back through `onChange` as the whole body,
 * merged so that untouched blocks keep their stored spelling (`mergeWriteBack`).
 *
 * The body is controlled: a `value` the editor did not itself produce (another pane's edit,
 * the server's newer head) replaces the editor's content. The page supplies what an insert
 * needs (`hooks`); the surface knows no Atlas store.
 */
"use client";
import "./visual-editor.css";
import {
  ProsemirrorAdapterProvider,
  useNodeViewFactory,
} from "@prosemirror-adapter/react";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { EditorState } from "@milkdown/kit/prose/state";
import { NodeSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { BlockProvider } from "@milkdown/kit/plugin/block";
import { $prose, $view } from "@milkdown/kit/utils";
import { imageSchema } from "@milkdown/kit/preset/commonmark";
import {
  Button,
  Input,
  Label,
  Popover,
  PopoverAnchor,
  PopoverContent,
  StatePanel,
  cn,
} from "@elabs-ai/components-ui";
import type { VirtualElement } from "@floating-ui/react-dom";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { blocksOf } from "./engine/blocks";
import { FormulaCard, type FormulaCardTarget } from "./formula-card";
import { formulaAtoms, insertFormulaAtom } from "./formula-card-model";
import {
  createAtlasEditor,
  type AtlasEditorHandle,
} from "./engine/create-editor";
import {
  atlasContainerSchema,
  atlasLeafSchema,
  type DirectiveAttributes,
} from "./engine/schema";
import { mergeWriteBack } from "./engine/write-back";
import { headingIdRewrite, setHeadingIds } from "./engine/heading-ids";
import { registerAuthoringFlush } from "../state/authoring-flush";
import { mediaTargetAt, type MediaTarget } from "./engine/media";
import {
  dropBoundaries,
  moveBlockTo,
  movesBlock,
  nearestBoundary,
  placeOfDom,
  type DropBoundary,
} from "./engine/pointer-move";
import type { BlockPlace } from "./engine/block-moves";
import { BlockHandle } from "./block-handle";
import { DocumentContextMenu } from "../interaction/document-context-menu"; // DG-206
import { MediaEditorHost } from "./media-editor-host";
import type { ReferenceInfo, ReferenceListProps } from "./reference-info";
import { ReferenceEditContext } from "./references-context";
import {
  bubbleGroups,
  documentToolGroups,
  documentToolbarGroups,
  tableAt,
  type BubbleKind,
  type DocumentToolContext,
} from "./document-tools";
import { linkAddressProblem, linkAt, removeLink, setLink } from "./engine/link";
import { classifyLink } from "../links/classify-link";
import {
  followAtlasLink,
  outsideLinkAttributes,
} from "../links/link-navigation";
import { gridAt } from "./engine/structure";
import { Copy, ExternalLink, Unlink } from "lucide-react";
import { useContentArtwork } from "../catalog/content-artwork";
import { useDesignOverrides } from "../catalog/design-overrides";
import { createPortal } from "react-dom";
import { FixedToolbar } from "./toolbar/fixed-toolbar";
import { SearchPanel } from "./search-panel";
import { useToolbarSlot } from "./toolbar/toolbar-slot";
import { FloatingToolbar } from "./toolbar/floating-toolbar";
import { SlashMenu, slashDismissPlugin } from "./slash-menu";
import {
  MentionMenu,
  mentionDismissPlugin,
  type MentionSource,
} from "./mention-menu";
import {
  ContainerDirectiveView,
  LeafDirectiveView,
} from "./views/directive-views";
import { ImageSrcContext, ImageView } from "./views/image-view";
import { COLUMN_RESIZE_SELECTOR } from "./views/columns-view";
import { atlasBlockSchema } from "./blocks/editor-node";
import {
  BrandBlockEditorView,
  brandBlockStopEvent,
} from "./views/brand-block-editor-view";

/**
 * DG-194 (owner decision 2026-10-24): the top bar plus the bubble over a selection (`both`, the
 * default) or the top bar only (`fixed`), chosen in Settings › Personal.
 */
export type ToolbarPresentation = "fixed" | "both";

export const VISUAL_EDITOR_LABELS = {
  surface: "Document text",
  loading: "Opening the visual editor…",
  linkTitle: "Add link",
  linkEditTitle: "Edit link",
  linkUrl: "Destination",
  linkProblemScheme:
    "Readers can't follow this kind of address. Start it with https://, mailto: or #.",
  linkProblemNoScheme: "Add https:// at the start to link to a website.",
  linkApply: "Apply link",
  linkCancel: "Cancel",
  linkOpen: "Open link",
  linkCopy: "Copy link",
  linkCopied: "Link copied",
  linkRemove: "Remove link",
  floatingToolbar: "Selection formatting",
  blockHandle: "Drag to move this block; click to select it",
} as const;

/** DG-574: the placed reference a page's own block menu item acts on. */
export interface BlockMenuItemProps {
  handle: AtlasEditorHandle;
  pos: number;
  name: string;
  attributes: DirectiveAttributes;
}

/** What the page gives the surface for inserts it cannot do alone. */
export interface VisualEditorHooks {
  insertPicture?: (handle: AtlasEditorHandle) => void;
  /**
   * Inserts a reference the person picks; DG-177: `inserted` runs once it stands selected, and
   * the surface opens its settings.
   */
  insertReference?: (handle: AtlasEditorHandle, inserted?: () => void) => void;
  /** DG-165: inserts one of the document's blocks (or a new one); without it no Block… shows. */
  insertBlock?: (handle: AtlasEditorHandle) => void;
  /**
   * DG-555: Insert › Chart: makes a new saved chart and places it at the caret. Without it the
   * chart block with its starter content is inserted, as before.
   */
  insertChart?: (handle: AtlasEditorHandle) => void;
  /**
   * DG-195: the reference list and preview the settings window's Replace step draws inside its
   * own dialog (DG-177's "Change…" opened the picker as a second dialog). A component: give one
   * for the editor's life.
   */
  ReferenceList?: ComponentType<ReferenceListProps>;
  /** DG-177: a React hook the settings window calls for its target's own text and steps. */
  useReferenceInfo?: (
    name: string,
    attributes: DirectiveAttributes,
  ) => ReferenceInfo;
  /**
   * DG-191: the `@` reference menu's list and insert; without it no `@` menu opens. Give one
   * object for the editor's life (its `useMentions` is a hook).
   */
  mentions?: MentionSource;
  /**
   * DG-194: the node toolbar's Replace on a picture: choose a new file through the page's upload
   * and point the picture at `pos` at it, keeping its other attributes.
   */
  replacePicture?: (handle: AtlasEditorHandle, pos: number) => void;
  /**
   * DG-574: the page's own entry in a placed reference's block menu (one menu item, or nothing
   * for that reference). A component: give one for the editor's life.
   */
  BlockMenuItem?: ComponentType<BlockMenuItemProps>;
  /** DG-208: the bubble toolbar's Add comment on the selected text; without it no button shows. */
  addComment?: (handle: AtlasEditorHandle) => void;
}

export interface VisualEditorProps {
  /** The document's body (without front matter). */
  value: string;
  onChange: (body: string) => void;
  readOnly?: boolean;
  presentation?: ToolbarPresentation;
  /** Drawn at the end of the fixed row. */
  trailing?: ReactNode;
  hooks?: VisualEditorHooks;
  /** Plugins the page adds to the engine (a paste path, a completion). */
  plugins?: MilkdownPlugin[];
  /** The mounted engine, or null when it goes. */
  onReady?: (handle: AtlasEditorHandle | null) => void;
  /** Turns an image's written source (`asset:<id>`) into the address the browser fetches. */
  resolveImageSrc?: (src: string) => string;
  className?: string;
  /** A new key remounts the surface (a newly loaded document starts a new undo history). */
  editorKey?: string | number;
  /**
   * DG-208: drawn over the editor's scrolled page (its positioned scroller), after the editor:
   * the comment marks and chips. It scrolls with the text.
   */
  overlay?: ReactNode;
  /**
   * GitHub #21: drawn above the body in the editor's scrolled page, in the body's column (the
   * document's header: its eyebrow, title and subtitle, which the front matter holds).
   */
  header?: ReactNode;
}

const STATE_WATCH = new PluginKey("atlas-state-watch");

/**
 * What the bubble floats by: a selected block, a run of selected text, or (DG-194) the caret in
 * a column grid or a table, whose controls float over that block.
 */
export interface SelectionAnchor extends VirtualElement {
  kind: BubbleKind;
}

/** The anchor of a block's element (measured on every read). */
function elementAnchor(
  kind: BubbleKind,
  contextElement: Element,
  dom: Node | null,
): SelectionAnchor | null {
  if (!(dom instanceof HTMLElement)) return null;
  return {
    kind,
    contextElement,
    getBoundingClientRect: () => dom.getBoundingClientRect(),
  };
}

/**
 * The selection's anchor, measured live on every read (owner report 2026-10-19: a rectangle
 * measured once left the toolbar standing still while the text scrolled under it). The
 * editor's DOM is the anchor's `contextElement`, so floating-ui follows the pane's scroll.
 */
function selectionAnchor(handle: AtlasEditorHandle): SelectionAnchor | null {
  let view;
  try {
    view = handle.view();
  } catch {
    return null;
  }
  const { selection } = view.state;
  if (selection instanceof NodeSelection)
    return elementAnchor("block", view.dom, view.nodeDOM(selection.from));
  if (selection.empty) {
    // DG-194: the caret in a table, or else in a column grid, floats that block's controls.
    const block = tableAt(view.state) ?? gridAt(view.state);
    return block
      ? elementAnchor("caret", view.dom, view.nodeDOM(block.pos))
      : null;
  }
  const { from: start, to: end } = selection;
  return {
    kind: "text",
    contextElement: view.dom,
    getBoundingClientRect: () => {
      let from, to;
      try {
        from = view.coordsAtPos(start);
        to = view.coordsAtPos(end);
      } catch {
        return new DOMRect(0, 0, 0, 0);
      }
      const left = Math.min(from.left, to.left);
      const top = Math.min(from.top, to.top);
      return new DOMRect(
        left,
        top,
        Math.max(from.right, to.right) - left,
        Math.max(from.bottom, to.bottom) - top,
      );
    },
  };
}

/**
 * DG-191: the step that gives the editor's headings the ids `next` adds to `previous`, when the
 * two texts parse to the same document apart from heading ids; null for any other change.
 */
function idsOnly(
  handle: AtlasEditorHandle,
  previous: string,
  next: string,
  state: EditorState,
) {
  let ids;
  try {
    ids = headingIdRewrite(handle.parse(previous), handle.parse(next));
  } catch {
    return null;
  }
  return ids ? setHeadingIds(state, ids) : null;
}

function Surface({
  value,
  onChange,
  readOnly = false,
  presentation = "both",
  trailing,
  hooks,
  plugins: pagePlugins,
  onReady,
  resolveImageSrc,
  className,
  overlay,
  header,
  editRef,
}: VisualEditorProps & {
  /** Owner report 2026-10-18: set to open a reference's settings at a position. */
  editRef: { current: ((pos: number) => void) | null };
}) {
  const root = useRef<HTMLDivElement>(null);
  const resolveRef = useRef(resolveImageSrc);
  resolveRef.current = resolveImageSrc;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const pagePluginsRef = useRef(pagePlugins);
  pagePluginsRef.current = pagePlugins;
  const [handle, setHandle] = useState<AtlasEditorHandle | null>(null);
  const [state, setState] = useState<EditorState | null>(null);
  // DG-194: the link popover: the run it links (the whole link the selection is in, else the
  // selection), the address typed, and whether the run is a link already.
  const [link, setLinkForm] = useState<{
    anchor: VirtualElement;
    from: number;
    to: number;
    href: string;
    existing: boolean;
  } | null>(null);
  // DG-596 (M5): the card of a value or calculation (a click on its result, or just inserted).
  const [formulaCard, setFormulaCard] = useState<FormulaCardTarget | null>(
    null,
  );
  const closeFormulaCard = useCallback(() => setFormulaCard(null), []);
  const [copied, setCopied] = useState(false);
  const linkFormId = useId();
  // DG-194: the Search and replace panel, opened from the top bar.
  const [searching, setSearching] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const nodeViewFactory = useNodeViewFactory();
  // The body this surface last produced (or was given), so an echo never replaces the editor.
  const known = useRef(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;
  // The document the editor last reported (or was given): the engine reports a change 200 ms
  // after it, so a flush reports a newer one at once.
  const reported = useRef<EditorState["doc"] | null>(null);

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    let live = true;
    let created: AtlasEditorHandle | null = null;
    const plugins: MilkdownPlugin[] = [
      $view(atlasLeafSchema.node, () =>
        nodeViewFactory({
          component: LeafDirectiveView,
          // DG-558: a placed chart's walkthrough keeps its own clicks and keys.
          stopEvent: (event: Event) =>
            event.target instanceof Element &&
            event.target.closest(
              '[data-part="chart-walkthrough-bar"], [data-walkthrough]',
            ) !== null,
        }),
      ),
      $view(atlasContainerSchema.node, () =>
        nodeViewFactory({
          component: ContainerDirectiveView,
          contentAs: "div",
          // DG-167: a block's form handles its own keys, clicks and typing; a column grid's
          // resize handle its own pointer and arrow keys (owner request 2026-10-19).
          stopEvent: (event: Event) =>
            event.target instanceof Element &&
            event.target.closest(
              `[data-atlas-directive-form], ${COLUMN_RESIZE_SELECTOR}`,
            ) !== null,
        }),
      ),
      $view(imageSchema.node, () =>
        nodeViewFactory({ component: ImageView, as: "span" }),
      ),
      // DG-162: a brand block's form keeps its own keys and clicks.
      $view(atlasBlockSchema.node, () =>
        nodeViewFactory({
          component: BrandBlockEditorView,
          stopEvent: brandBlockStopEvent,
        }),
      ),
      ...(pagePluginsRef.current ?? []),
      // DG-191: the slash whose menu Escape closed, followed through every edit.
      $prose(() => slashDismissPlugin()),
      // DG-191: the same for the `@word` whose reference menu Escape closed.
      $prose(() => mentionDismissPlugin()),
      $prose(
        () =>
          new Plugin({
            key: STATE_WATCH,
            view: () => ({
              update: (view) => {
                if (live) setState(view.state);
              },
            }),
          }),
      ),
    ].flat() as MilkdownPlugin[];
    createAtlasEditor({
      root: element,
      defaultValue: known.current,
      readOnly,
      ariaLabel: VISUAL_EDITOR_LABELS.surface,
      plugins,
      onMarkdown: (serialized) => {
        if (!created) return;
        // A document already reported (a save's flush) or set from the body (an outside
        // change, a save's heading ids) is not reported again. DG-191: the engine's listener
        // reports the document of the last change it watched, and it does not watch a step
        // kept out of the undo history, so it would report the text without the new ids.
        const doc = created.view().state.doc;
        if (reported.current !== null && doc.eq(reported.current)) return;
        reported.current = doc;
        const merged = mergeWriteBack(valueRef.current, serialized, {
          blocksOf,
          normalize: created.normalize,
        });
        known.current = merged;
        if (merged !== valueRef.current) onChangeRef.current(merged);
      },
    }).then((made) => {
      if (!live) {
        void made.destroy();
        return;
      }
      created = made;
      reported.current = made.view().state.doc;
      setHandle(made);
      setState(made.view().state);
      onReadyRef.current?.(made);
    });
    return () => {
      live = false;
      setHandle(null);
      setState(null);
      onReadyRef.current?.(null);
      if (created) void created.destroy();
      created = null;
    };
    // The engine is created once per surface and read-only state; everything else flows
    // through refs.
  }, [readOnly, nodeViewFactory]);

  // DG-159: the block handle: a grip beside the block under the pointer. The block plugin
  // selects the block on mouse down (so the floating toolbar shows the block tools) and
  // drives the drag and drop from the grip.
  // DG-193: the plugin moves the handle's bar (the grip and its menu, `block-handle.tsx`).
  const grip = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const provider = useRef<BlockProvider | null>(null);
  useEffect(() => {
    const content = bar.current;
    if (!handle || readOnly || !content) return;
    const made = new BlockProvider({
      ctx: handle.editor.ctx,
      content,
      getOffset: () => ({ mainAxis: 6, crossAxis: 0 }),
    });
    provider.current = made;
    made.update();
    return () => {
      provider.current = null;
      made.destroy();
    };
  }, [handle, readOnly]);
  useEffect(() => {
    provider.current?.update();
  }, [state]);

  // DG-159 (owner report 2026-10-18): the handle moves its block with the pointer. The grip
  // captures the pointer; each move picks the nearest boundary among the block's siblings, the
  // grid's columns and the top level, and draws a line there; the release moves the block (one transaction). Escape lets go.
  const scroller = useRef<HTMLDivElement>(null);
  const [dropLine, setDropLine] = useState<DropBoundary | null>(null);
  const drag = useRef<{
    place: BlockPlace;
    boundaries: DropBoundary[];
    target: DropBoundary | null;
  } | null>(null);
  const endDrag = useCallback(
    (apply: boolean) => {
      const session = drag.current;
      drag.current = null;
      setDropLine(null);
      grip.current?.removeAttribute("data-dragging");
      if (!session || !handle) return;
      const view = handle.view();
      if (
        apply &&
        session.target &&
        movesBlock(session.place, session.target)
      ) {
        const tr = moveBlockTo(view.state, session.place, session.target);
        if (tr) view.dispatch(tr);
      }
      view.focus();
    },
    [handle],
  );
  const onGripPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !handle) return;
    const active = provider.current?.active;
    if (!active) return;
    const view = handle.view();
    const place = placeOfDom(view, active.el);
    if (!place) return;
    // The pointer, not the browser's drag and drop, moves the block: no native drag starts.
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A synthetic pointer (a test) has no capture; the moves still reach the grip.
    }
    event.currentTarget.setAttribute("data-dragging", "true");
    view.dispatch(
      view.state.tr.setSelection(
        NodeSelection.create(view.state.doc, place.pos),
      ),
    );
    drag.current = {
      place,
      boundaries: dropBoundaries(view, place),
      target: null,
    };
  };
  const onGripPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const session = drag.current;
    if (!session) return;
    const target = nearestBoundary(
      session.boundaries,
      event.clientY,
      event.clientX,
    );
    session.target = target;
    setDropLine(target && movesBlock(session.place, target) ? target : null);
    // Dragging near the edge scrolls the surface.
    const box = scroller.current;
    if (box) {
      const rect = box.getBoundingClientRect();
      if (event.clientY < rect.top + 32) box.scrollTop -= 12;
      else if (event.clientY > rect.bottom - 32) box.scrollTop += 12;
    }
  };
  // The line is drawn in the scroller's coordinates (the boundaries are the viewport's).
  const dropLineStyle = useMemo(() => {
    const box = scroller.current;
    if (!dropLine || !box) return null;
    const rect = box.getBoundingClientRect();
    return {
      top: dropLine.top - rect.top + box.scrollTop - 1.5,
      left: dropLine.left - rect.left + box.scrollLeft,
      width: dropLine.width,
    };
  }, [dropLine]);
  // An outside change of the body replaces the editor's content. A save's write-back that only
  // gives headings their ids (DG-137) sets them in place instead: a replacement would move the
  // caret to the end while the person types.
  useEffect(() => {
    if (!handle || value === known.current) return;
    const previous = known.current;
    known.current = value;
    const view = handle.view();
    const tr = idsOnly(handle, previous, value, view.state);
    if (tr) view.dispatch(tr);
    else handle.replace(value);
    reported.current = handle.view().state.doc;
  }, [value, handle]);
  // A save (and every other document operation) first takes a change the engine has not
  // reported yet, so the text it writes back (new heading ids) never replaces that change: a
  // block inserted just before an autosave stays.
  // DG-596: a formula card's edit is reported the same way as soon as it is made.
  const reportNow = useCallback(() => {
    if (!handle || readOnly) return;
    const doc = handle.view().state.doc;
    if (reported.current !== null && doc.eq(reported.current)) return;
    reported.current = doc;
    const merged = mergeWriteBack(valueRef.current, handle.markdown(), {
      blocksOf,
      normalize: handle.normalize,
    });
    known.current = merged;
    if (merged !== valueRef.current) onChangeRef.current(merged);
  }, [handle, readOnly]);
  useLayoutEffect(() => {
    if (!handle || readOnly) return;
    return registerAuthoringFlush(() => {
      reportNow();
      return true;
    });
  }, [handle, readOnly, reportNow]);

  // DG-178: the Insert menu lists the current design pieces, so it is built again when an
  // administrator adds or retires one.
  // DG-569: and with the pieces of the document's own design.
  const designVersion = useDesignOverrides().version;
  const ownArtwork = useContentArtwork();
  const groups = useMemo(
    () => documentToolGroups(ownArtwork),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- designVersion: designPieces() changed
    [designVersion, ownArtwork],
  );
  // DG-161: the media editor, opened by its tool for the selected picture or figure.
  // DG-194: the node toolbar's Replace opens it on its Replace step, its Caption on the empty
  // caption field.
  const [media, setMedia] = useState<{
    target: MediaTarget;
    step: "replace" | "caption" | null;
  } | null>(null);
  const openMediaOn = useCallback(
    (step: "replace" | "caption" | null) => {
      if (!handle) return;
      const target = mediaTargetAt(handle.view().state);
      setMedia(target ? { target, step } : null);
    },
    [handle],
  );
  const openMedia = useCallback(() => openMediaOn(null), [openMediaOn]);
  // Owner report 2026-10-18: a reference's Edit button or double-click selects it and opens its
  // settings, as the floating toolbar's tool does for the selected one.
  useEffect(() => {
    if (!handle || readOnly) return;
    editRef.current = (pos: number) => {
      const view = handle.view();
      const node = view.state.doc.nodeAt(pos);
      if (!node) return;
      const tr = view.state.tr.setSelection(
        NodeSelection.create(view.state.doc, pos),
      );
      view.dispatch(tr);
      const target = mediaTargetAt(view.state);
      setMedia(target ? { target, step: null } : null);
    };
    return () => {
      editRef.current = null;
    };
  }, [handle, readOnly, editRef]);
  const openLink = useCallback(() => {
    if (!handle) return;
    const view = handle.view();
    const { state } = view;
    const existing = linkAt(state);
    const range =
      existing ??
      (state.selection.empty
        ? null
        : { from: state.selection.from, to: state.selection.to, href: "" });
    if (!range) return;
    const { from, to } = range;
    const anchor: VirtualElement = {
      contextElement: view.dom,
      getBoundingClientRect: () => {
        try {
          const start = view.coordsAtPos(from);
          const end = view.coordsAtPos(to);
          const left = Math.min(start.left, end.left);
          const top = Math.min(start.top, end.top);
          return new DOMRect(
            left,
            top,
            Math.max(start.right, end.right) - left,
            Math.max(start.bottom, end.bottom) - top,
          );
        } catch {
          return new DOMRect(0, 0, 0, 0);
        }
      },
    };
    setCopied(false);
    setLinkForm({ anchor, from, to, href: range.href, existing: !!existing });
  }, [handle]);
  // DG-194: the node toolbar's Replace: a reference's settings window on its Replace step (one
  // list, DG-195's); a picture's new file through the page's upload, its attributes kept.
  const replaceReference = useCallback(
    () => openMediaOn("replace"),
    [openMediaOn],
  );
  const replacePicture = useCallback(() => {
    if (!handle) return;
    hooks?.replacePicture?.(handle, handle.view().state.selection.from);
  }, [handle, hooks]);
  const openCaption = useCallback(() => openMediaOn("caption"), [openMediaOn]);
  const openSearch = useCallback(() => setSearching(true), []);
  const insertFormula = useCallback(
    (kind: "calc" | "value") => {
      if (!handle) return;
      const view = handle.view();
      const made = insertFormulaAtom(view.state, kind);
      if (!made) return;
      view.dispatch(made.tr);
      setFormulaCard({ pos: made.pos, fresh: true });
    },
    [handle],
  );
  // A click on a drawn value or result opens its card (not in a read-only document).
  useEffect(() => {
    if (!handle || readOnly) return;
    const view = handle.view();
    const onClick = (event: MouseEvent) => {
      const hit = (event.target as Element | null)?.closest?.(
        "[data-atlas-formula]",
      );
      if (!hit || !view.dom.contains(hit)) return;
      const order = Array.from(
        view.dom.querySelectorAll("[data-atlas-formula]"),
      ).indexOf(hit);
      const at = formulaAtoms(view.state.doc)[order];
      if (at) setFormulaCard({ pos: at.pos, fresh: false });
    };
    view.dom.addEventListener("click", onClick);
    return () => view.dom.removeEventListener("click", onClick);
  }, [handle, readOnly]);
  const slot = useToolbarSlot();
  /** The bar's Search button; the bar itself when the button is folded into More. */
  const searchAnchor = useCallback(() => {
    const bar = (slot?.element ?? host.current)?.querySelector<HTMLElement>(
      '[data-slot="atlas-toolbar"]',
    );
    // DG-285: the panel opens under the whole bar and takes its width (the editor's own).
    return bar ?? host.current;
  }, [slot]);
  const context: DocumentToolContext | null = useMemo(
    () =>
      handle && state
        ? {
            handle,
            state,
            readOnly,
            openLink,
            insertPicture: () => hooks?.insertPicture?.(handle),
            insertReference: () => hooks?.insertReference?.(handle, openMedia),
            ...(hooks?.insertBlock
              ? { insertBlock: () => hooks.insertBlock?.(handle) }
              : {}),
            ...(hooks?.insertChart
              ? { insertChart: () => hooks.insertChart?.(handle) }
              : {}),
            openMedia,
            ...(hooks?.ReferenceList ? { replaceReference } : {}),
            ...(hooks?.replacePicture ? { replacePicture } : {}),
            ...(hooks?.addComment
              ? { addComment: () => hooks.addComment?.(handle) }
              : {}),
            openSearch,
            openCaption,
            ...(readOnly ? {} : { insertFormula }),
          }
        : null,
    [
      handle,
      state,
      readOnly,
      openLink,
      openMedia,
      hooks,
      replaceReference,
      replacePicture,
      openSearch,
      openCaption,
      insertFormula,
    ],
  );
  const anchor = useMemo(
    () => (handle && state ? selectionAnchor(handle) : null),
    [handle, state],
  );
  const placed = useMemo(
    () => documentToolbarGroups(groups, presentation),
    [groups, presentation],
  );
  const contextGroups = presentation === "fixed" ? placed.slot : undefined;
  const floating = useMemo(
    () => (anchor ? bubbleGroups(placed.bubble, anchor.kind) : []),
    [placed, anchor],
  );
  const showFloating =
    presentation === "both" && !readOnly && link === null && media === null;
  const closeLink = (
    write?: (state: EditorState) => ReturnType<typeof setLink>,
  ) => {
    if (!handle) return;
    const view = handle.view();
    const tr = write ? write(view.state) : null;
    if (tr) view.dispatch(tr);
    setLinkForm(null);
    view.focus();
  };
  const applyLink = (event: FormEvent) => {
    event.preventDefault();
    if (!link || linkAddressProblem(link.href)) return;
    closeLink((s) => setLink(s, link.from, link.to, link.href));
  };
  const linkHref = link?.href.trim() ?? "";
  const linkProblem = link ? linkAddressProblem(link.href) : null;
  /**
   * DG-194: the keyboard's way to the toolbars (the editors' common key, Alt+F10): the bubble
   * when it shows, else the top bar; Escape in either gives the text the focus back.
   */
  const onToolbarKeys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // In the text Mod+B is bold only: the published sidebar's window-wide Mod+B would fold
    // the sidebar too, moving the page under the caret.
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "b" &&
      (event.target as HTMLElement).closest?.(".ProseMirror")
    ) {
      event.stopPropagation();
      return;
    }
    if (!handle) return;
    // Cmd/Ctrl+K in the text is the Link tool (its tooltip names the key): the link popover.
    // The shell's ⌘K palette never takes a key typed into the text.
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "k" &&
      (event.target as HTMLElement).closest?.(".ProseMirror")
    ) {
      if (readOnly || !handle.view().state.selection.$from.parent.isTextblock)
        return;
      event.preventDefault();
      openLink();
      return;
    }
    const host = event.currentTarget;
    const bubble = host.querySelector<HTMLElement>(
      '[data-slot="atlas-floating-toolbar"]',
    );
    const bar = (slot?.element ?? host).querySelector<HTMLElement>(
      '[data-slot="atlas-toolbar"]',
    );
    if (event.key === "F10" && event.altKey) {
      const first = (bubble ?? bar)?.querySelector<HTMLElement>(
        "button:not([disabled])",
      );
      if (!first) return;
      event.preventDefault();
      first.focus();
      return;
    }
    const target = event.target as Node;
    if (
      event.key === "Escape" &&
      (bubble?.contains(target) || bar?.contains(target))
    ) {
      event.preventDefault();
      event.stopPropagation();
      handle.view().focus();
    }
  };
  return (
    <div
      ref={host}
      data-slot="atlas-visual-editor"
      data-presentation={presentation}
      className={cn("flex h-full min-h-0 flex-col bg-background", className)}
      onKeyDown={onToolbarKeys}
    >
      {slot ? (
        // The page's header row holds the toolbar (a portal into its slot); the switches at
        // the row's end are the page's, so `trailing` is not drawn here.
        context && slot.element ? (
          createPortal(
            <FixedToolbar
              groups={placed.bar}
              contextGroups={contextGroups}
              context={context}
              label={VISUAL_EDITOR_LABELS.surface}
              className="h-full w-full border-b-0 bg-transparent px-0"
            />,
            slot.element,
          )
        ) : null
      ) : context ? (
        <FixedToolbar
          groups={placed.bar}
          contextGroups={contextGroups}
          context={context}
          label={VISUAL_EDITOR_LABELS.surface}
          trailing={trailing}
        />
      ) : trailing ? (
        <div className="flex h-10 shrink-0 items-center justify-end border-b border-border bg-surface px-2">
          {trailing}
        </div>
      ) : null}
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain"
      >
        {!handle ? (
          <StatePanel kind="loading" title={VISUAL_EDITOR_LABELS.loading} />
        ) : null}
        {header ? (
          <div
            data-slot="atlas-visual-editor-header"
            // The body's column and its text's inset (the surface's 0.5rem, visual-editor.css).
            className="mx-auto w-full max-w-3xl px-8 pt-6"
          >
            {header}
          </div>
        ) : null}
        <div
          ref={root}
          data-slot="atlas-visual-editor-root"
          className="atlas-visual-editor-host mx-auto w-full max-w-3xl px-6 py-6"
        />
        {!readOnly && handle ? (
          <BlockHandle
            handle={handle}
            state={state}
            provider={provider}
            barRef={bar}
            editSettings={(pos) => editRef.current?.(pos)}
            PageItem={hooks?.BlockMenuItem}
            grip={{
              ref: grip,
              "aria-label": VISUAL_EDITOR_LABELS.blockHandle,
              onPointerDown: onGripPointerDown,
              onPointerMove: onGripPointerMove,
              onPointerUp: () => endDrag(true),
              onPointerCancel: () => endDrag(false),
              onLostPointerCapture: () => endDrag(false),
              onKeyDown: (event) => {
                if (event.key === "Escape") endDrag(false);
              },
            }}
          />
        ) : null}
        {dropLineStyle ? (
          <div
            aria-hidden
            data-slot="atlas-drop-line"
            className="pointer-events-none absolute z-30 h-[3px] rounded-full bg-primary"
            style={dropLineStyle}
          />
        ) : null}
        {overlay}
      </div>
      {context && showFloating ? (
        <FloatingToolbar
          groups={floating}
          context={context}
          label={VISUAL_EDITOR_LABELS.floatingToolbar}
          anchor={anchor}
          open={anchor !== null}
        />
      ) : null}
      {context && handle && !readOnly && media === null ? (
        <SlashMenu
          handle={handle}
          state={state}
          groups={groups}
          context={context}
        />
      ) : null}
      {hooks?.mentions && handle && !readOnly && media === null ? (
        <MentionMenu handle={handle} state={state} source={hooks.mentions} />
      ) : null}
      {media && handle ? (
        <MediaEditorHost
          target={media.target}
          handle={handle}
          resolveImageSrc={resolveImageSrc}
          hooks={hooks}
          startStep={media.step}
          onClose={() => setMedia(null)}
        />
      ) : null}
      {formulaCard && handle && state ? (
        <FormulaCard
          handle={handle}
          state={state}
          target={formulaCard}
          close={closeFormulaCard}
          report={reportNow}
        />
      ) : null}
      {searching && handle && state ? (
        <SearchPanel
          view={handle.view()}
          state={state}
          readOnly={readOnly}
          anchor={searchAnchor}
          onClose={() => setSearching(false)}
        />
      ) : null}
      {link ? (
        <Popover open onOpenChange={(open) => !open && closeLink()}>
          <PopoverAnchor
            virtualRef={{ current: link.anchor as unknown as Element }}
          />
          <PopoverContent
            align="start"
            sideOffset={8}
            collisionPadding={16}
            // DG-285 (A11): closing hands the text its focus and selection back (`closeLink`),
            // never the Link button that opened it (gone with the bubble) or the page body.
            onCloseAutoFocus={(event) => event.preventDefault()}
            className="w-[min(22.5rem,calc(100vw-2rem))] p-4"
            data-slot="atlas-link-popover"
          >
            <form
              className="flex flex-col gap-3"
              onSubmit={applyLink}
              aria-labelledby={`${linkFormId}-title`}
              noValidate
            >
              <div className="flex min-h-8 items-center gap-1">
                <h2
                  id={`${linkFormId}-title`}
                  className="me-auto text-sm font-semibold"
                >
                  {link.existing
                    ? VISUAL_EDITOR_LABELS.linkEditTitle
                    : VISUAL_EDITOR_LABELS.linkTitle}
                </h2>
                {link.existing ? (
                  <>
                    <Button
                      asChild
                      size="icon-sm"
                      variant="ghost"
                      aria-label={VISUAL_EDITOR_LABELS.linkOpen}
                      title={VISUAL_EDITOR_LABELS.linkOpen}
                      data-link-action="open"
                    >
                      {/* DG-283: the popover is the editor's link card (clicking link text
                          places the cursor). Open follows the link rule: an Atlas address
                          opens its Atlas tab in this window, anything else a browser tab. */}
                      <a
                        href={linkHref}
                        {...(classifyLink(linkHref, window.location).kind ===
                        "atlas"
                          ? {}
                          : outsideLinkAttributes)}
                        onClick={(event) => {
                          if (
                            followAtlasLink(
                              event,
                              classifyLink(linkHref, window.location),
                            )
                          )
                            setLinkForm(null);
                        }}
                      >
                        <ExternalLink className="size-4" aria-hidden />
                      </a>
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      aria-label={
                        copied
                          ? VISUAL_EDITOR_LABELS.linkCopied
                          : VISUAL_EDITOR_LABELS.linkCopy
                      }
                      title={VISUAL_EDITOR_LABELS.linkCopy}
                      data-link-action="copy"
                      data-copied={copied || undefined}
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(linkHref)
                          .then(() => setCopied(true))
                          .catch(() => setCopied(false));
                      }}
                    >
                      <Copy className="size-4" aria-hidden />
                    </Button>
                  </>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${linkFormId}-href`}>
                  {VISUAL_EDITOR_LABELS.linkUrl}
                </Label>
                <Input
                  id={`${linkFormId}-href`}
                  autoFocus
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://"
                  value={link.href}
                  aria-invalid={linkProblem ? true : undefined}
                  aria-describedby={
                    linkProblem ? `${linkFormId}-problem` : undefined
                  }
                  data-link-field="destination"
                  onChange={(event) =>
                    setLinkForm({ ...link, href: event.target.value })
                  }
                />
                {linkProblem ? (
                  <p
                    id={`${linkFormId}-problem`}
                    className="text-xs text-destructive-text"
                    data-link-problem={linkProblem}
                  >
                    {linkProblem === "scheme"
                      ? VISUAL_EDITOR_LABELS.linkProblemScheme
                      : VISUAL_EDITOR_LABELS.linkProblemNoScheme}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {link.existing ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="me-auto text-destructive-text"
                    data-link-action="remove"
                    onClick={() =>
                      closeLink((s) => removeLink(s, link.from, link.to))
                    }
                  >
                    <Unlink className="size-4" aria-hidden />
                    {VISUAL_EDITOR_LABELS.linkRemove}
                  </Button>
                ) : (
                  <span className="me-auto" aria-hidden />
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-link-action="cancel"
                  onClick={() => closeLink()}
                >
                  {VISUAL_EDITOR_LABELS.linkCancel}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  data-link-action="apply"
                  disabled={!linkHref || linkProblem !== null}
                >
                  {VISUAL_EDITOR_LABELS.linkApply}
                </Button>
              </div>
            </form>
            {copied ? (
              <p role="status" className="sr-only">
                {VISUAL_EDITOR_LABELS.linkCopied}
              </p>
            ) : null}
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}

/**
 * The visual editor with its React view provider. The node views render in the provider's
 * portals, so a context they read (the image resolver) is given outside it.
 */
export function VisualEditor(props: VisualEditorProps) {
  const editRef = useRef<((pos: number) => void) | null>(null);
  const edit = useCallback((pos: number) => editRef.current?.(pos), []);
  const [view, setView] = useState<EditorView | null>(null);
  const { onReady } = props;
  const ready = useCallback(
    (handle: AtlasEditorHandle | null) => {
      setView(handle ? handle.view() : null);
      onReady?.(handle);
    },
    [onReady],
  );
  return (
    <ImageSrcContext.Provider value={props.resolveImageSrc ?? null}>
      <ReferenceEditContext.Provider value={props.readOnly ? null : edit}>
        {/* DG-206: the right-click menu (a selection, a chart, a figure; Shift+F10 a block).
            Outside the provider: a chart or a figure is drawn in one of its portals, whose
            events reach React's handlers along the provider's tree, not the page's. */}
        <DocumentContextMenu view={view}>
          <ProsemirrorAdapterProvider>
            <Surface
              key={props.editorKey}
              {...props}
              onReady={ready}
              editRef={editRef}
            />
          </ProsemirrorAdapterProvider>
        </DocumentContextMenu>
      </ReferenceEditContext.Provider>
    </ImageSrcContext.Provider>
  );
}
