/**
 * DG-193: the block handle beside the block under the pointer (DG-159's grip, which drags the
 * block) with the block's name as the grip's tooltip and a `…` menu of what can be done to the
 * block: Edit, Turn into (another variant of the same family, `engine/turn-into.ts`), Duplicate
 * (Cmd+D), Move up, Move down, Copy anchor link and Delete (Cmd+Backspace). Each menu choice
 * first selects the block, then changes the document in one transaction, so one undo puts it
 * back. Edit opens the Block panel for a block it edits (`block-host.ts`), a chart's own editor,
 * or a picture's or reference's settings; a block with none of these has no Edit.
 *
 * The block plugin (`BlockProvider`) positions the bar and shows or hides it; while the menu is
 * open the bar stays put. A hidden bar is invisible, never `display: none`: the plugin measures
 * the bar before it shows it, and a bar out of the layout measures as nothing and lands beside
 * the wrong place. The two buttons stand one above the other, so the bar is no wider than the
 * grip was and fits the editor's margin. The menu button keeps its presses from the plugin (which would select
 * the block and focus the editor, closing the menu) and from the bar's drag.
 *
 * From the keyboard: Tab in the text, where the editor does not take it (a list item indents,
 * an open suggestion list chooses), puts the bar beside the caret's block (the block ⌥↑ and ⌥↓
 * move) and focuses its menu button; Enter, Space or ↓ opens the menu, Escape closes it and
 * focus goes back to the button, Shift+Tab goes back to the text and Tab on past the bar.
 *
 * DG-194: on a touch screen a long press on a block shows its handle (`LONG_PRESS_MS`); a tap on
 * the menu button opens the menu. A mouse is unchanged.
 */
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@elabs-ai/components-ui";
import type { BlockProvider } from "@milkdown/kit/plugin/block";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import {
  ArrowDown,
  ArrowUp,
  CopyPlus,
  Ellipsis,
  GripVertical,
  Link,
  Pencil,
  Repeat2,
  Trash2,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type RefObject,
} from "react";
import { requestBlockEdit } from "./block-edit";
import {
  copyAnchorOf,
  hasBlockPanel,
  isPanelBlock,
  setPanelBlock,
} from "./block-host";
import { blockName, directiveNameOf } from "./block-names";
import { BRAND_BLOCK } from "./blocks/editor-node";
import {
  blockAnchorId,
  blockAt,
  blockAtPos,
  canMoveBlock,
  deleteBlock,
  duplicateBlock,
  moveBlock,
  selectBlockAt,
} from "./engine/block-moves";
import type { AtlasEditorHandle } from "./engine/create-editor";
import { mediaTargetAt } from "./engine/media";
import { LEAF, type DirectiveAttributes } from "./engine/schema";
import { placeOfDom } from "./engine/pointer-move";
import { turnInto, turnIntoChoices } from "./engine/turn-into";
import type { WhitepaperInsertId } from "./engine/whitepaper";
import { shortcutLabel } from "./toolbar/tools";
import type { BlockMenuItemProps } from "./visual-editor";

export const BLOCK_HANDLE_LABELS = {
  menu: (name: string) => `${name}: actions`,
  edit: "Edit",
  turnInto: "Turn into",
  duplicate: "Duplicate",
  moveUp: "Move up",
  moveDown: "Move down",
  copyAnchor: "Copy anchor link",
  delete: "Delete",
} as const;

const L = BLOCK_HANDLE_LABELS;

/** What Edit does for a block: open the panel, its own editor, or its settings. */
export type BlockEdit = "panel" | "own" | "settings" | null;

/** What the handle's Edit does for the block at `pos`. */
export function blockEditOf(state: EditorState, pos: number): BlockEdit {
  const place = blockAtPos(state, pos);
  if (!place) return null;
  const name = directiveNameOf(place.node);
  if (name !== null && place.node.type.name === BRAND_BLOCK && name === "chart")
    return "own";
  if (name !== null && isPanelBlock(name) && hasBlockPanel(state))
    return "panel";
  const selected = selectBlockAt(state, pos);
  if (selected && mediaTargetAt(state.apply(selected)) !== null)
    return "settings";
  return null;
}

/** DG-194: how long a touch rests on a block before its handle shows, and how far it may drift. */
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP = 10;

/** Native events the menu button keeps from the block plugin and from the bar's drag. */
const MENU_BUTTON_EVENTS = ["mousedown", "mouseup", "dragstart"] as const;

export interface BlockHandleProps {
  handle: AtlasEditorHandle;
  state: EditorState | null;
  provider: RefObject<BlockProvider | null>;
  /** The bar the block plugin moves beside each block. */
  barRef: RefObject<HTMLDivElement | null>;
  /** DG-159's grip: its ref and its pointer handlers (the drag). */
  grip: ComponentProps<"button"> & { ref: RefObject<HTMLButtonElement | null> };
  /** Opens a picture's or reference's settings (the surface's media editor). */
  editSettings: (pos: number) => void;
  /** DG-574: the page's own entry for a placed reference (`VisualEditorHooks.BlockMenuItem`). */
  PageItem?: ComponentType<BlockMenuItemProps>;
}

export function BlockHandle({
  handle,
  state,
  provider,
  barRef,
  grip: { ref: gripRef, ...gripProps },
  editSettings,
  PageItem,
}: BlockHandleProps) {
  const [name, setName] = useState<string | null>(null);
  // The block the menu acts on, taken when it opens: the bar may move on afterwards.
  const [target, setTarget] = useState<number | null>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  // The block Tab brought the bar to, while the menu button has the keyboard's focus.
  const keyboardPos = useRef<number | null>(null);
  const menuOpen = useRef(false);

  useEffect(() => {
    const button = menuButton.current;
    if (!button) return;
    const keep = (event: Event) => {
      event.stopPropagation();
      if (event.type === "dragstart") event.preventDefault();
    };
    for (const type of MENU_BUTTON_EVENTS) button.addEventListener(type, keep);
    return () => {
      for (const type of MENU_BUTTON_EVENTS)
        button.removeEventListener(type, keep);
    };
  }, []);

  // Tab from the text reaches the caret's block's handle. Registered after the editor's own
  // keys, so a Tab the editor took (its default prevented) stays the editor's.
  useEffect(() => {
    let dom: HTMLElement;
    try {
      dom = handle.view().dom;
    } catch {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Tab" ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.isComposing ||
        event.defaultPrevented
      )
        return;
      const view = handle.view();
      const place = blockAt(view.state);
      const el = place ? view.nodeDOM(place.pos) : null;
      const button = menuButton.current;
      const bar = barRef.current;
      if (!place || !el || el.nodeType !== 1 || !button || !bar) return;
      event.preventDefault();
      keyboardPos.current = place.pos;
      setName(blockName(place.node));
      provider.current?.show({
        $pos: view.state.doc.resolve(place.pos),
        node: place.node,
        el: el as HTMLElement,
      });
      // Shown now, so the button can take the focus; the plugin places the bar.
      bar.dataset.show = "true";
      button.focus();
    };
    dom.addEventListener("keydown", onKey);
    return () => dom.removeEventListener("keydown", onKey);
  }, [handle, barRef, provider]);

  // DG-194 (owner decision 2026-10-26): on a touch screen, where nothing hovers, a long press on
  // a block shows its handle; a tap on the handle's menu button then opens the menu. The press
  // is handed to the block plugin as the pointer move a hovering mouse makes there, so the plugin
  // picks the block and places the bar exactly as it does for a mouse. A mouse or pen pointer is
  // never timed, so mouse behaviour is unchanged.
  useEffect(() => {
    let dom: HTMLElement;
    try {
      dom = handle.view().dom;
    } catch {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start: { x: number; y: number } | null = null;
    const cancel = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      start = null;
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      cancel();
      const at = { x: event.clientX, y: event.clientY };
      start = at;
      timer = setTimeout(() => {
        cancel();
        keyboardPos.current = null;
        dom.dispatchEvent(
          new PointerEvent("pointermove", {
            bubbles: true,
            clientX: at.x,
            clientY: at.y,
            pointerType: "touch",
          }),
        );
      }, LONG_PRESS_MS);
    };
    const move = (event: PointerEvent) => {
      if (!start || event.pointerType !== "touch") return;
      const moved = Math.hypot(
        event.clientX - start.x,
        event.clientY - start.y,
      );
      if (moved > LONG_PRESS_SLOP) cancel();
    };
    dom.addEventListener("pointerdown", down);
    dom.addEventListener("pointermove", move);
    dom.addEventListener("pointerup", cancel);
    dom.addEventListener("pointercancel", cancel);
    return () => {
      cancel();
      dom.removeEventListener("pointerdown", down);
      dom.removeEventListener("pointermove", move);
      dom.removeEventListener("pointerup", cancel);
      dom.removeEventListener("pointercancel", cancel);
    };
  }, [handle]);

  /** The block the bar stands beside now. */
  const activePos = (): number | null => {
    if (keyboardPos.current !== null) return keyboardPos.current;
    const active = provider.current?.active;
    if (!active) return null;
    return placeOfDom(handle.view(), active.el)?.pos ?? null;
  };
  const readName = () => {
    const pos = activePos();
    const node = pos === null ? null : handle.view().state.doc.nodeAt(pos);
    setName(node ? blockName(node) : null);
  };

  const open = target !== null;
  const view = handle.view();
  const live = state ?? view.state;
  const place = target === null ? null : blockAtPos(live, target);
  const depth = place ? live.doc.resolve(place.pos).depth + 1 : 0;
  const edit = place ? blockEditOf(live, place.pos) : null;
  const choices = place ? turnIntoChoices(place.node, depth) : [];
  const current = choices.find((choice) => choice.current)?.id ?? "";
  const copyAnchor = copyAnchorOf(live);
  const anchorId = place ? blockAnchorId(place.node) : null;

  /** Selects the menu's block, then applies `change` to the state that has it selected. */
  const run = (change: (state: EditorState) => Transaction | null) => {
    if (target === null) return;
    const selected = selectBlockAt(view.state, target);
    if (!selected) return;
    view.dispatch(selected);
    const tr = change(view.state);
    if (tr) view.dispatch(tr);
  };
  // Where focus goes once the menu has closed: the editor, unless a choice took it elsewhere.
  const focusAfter = useRef<"editor" | "button" | "none">("editor");

  const onEdit = () => {
    if (target === null) return;
    if (edit === "panel") {
      focusAfter.current = "none";
      run((s) => setPanelBlock(s, target));
    } else if (edit === "own") {
      focusAfter.current = "none";
      run(() => null);
      requestBlockEdit(view, target);
    } else if (edit === "settings") {
      focusAfter.current = "none";
      editSettings(target);
    }
  };

  return (
    <TooltipProvider>
      <div
        ref={barRef}
        data-slot="atlas-block-handle-bar"
        data-menu-open={open || undefined}
        onPointerEnter={() => {
          if (menuOpen.current) return;
          keyboardPos.current = null;
          readName();
        }}
        className="atlas-block-handle-bar invisible absolute z-20 flex flex-col items-center gap-0.5 focus-within:visible data-[menu-open=true]:visible data-[show=true]:visible"
      >
        <DropdownMenu
          open={open}
          onOpenChange={(next) => {
            menuOpen.current = next;
            if (next) {
              focusAfter.current = "editor";
              readName();
              setTarget(activePos());
            } else setTarget(null);
          }}
        >
          <DropdownMenuTrigger asChild>
            <button
              ref={menuButton}
              type="button"
              tabIndex={-1}
              draggable={false}
              aria-label={L.menu(name ?? "")}
              data-slot="atlas-block-menu-button"
              onBlur={() => {
                // Tabbed on past the bar, or back to the text: the bar goes with the focus.
                if (menuOpen.current || keyboardPos.current === null) return;
                keyboardPos.current = null;
                provider.current?.hide();
              }}
              className="flex cursor-pointer items-center justify-center rounded-sm border border-border bg-surface p-0.5 text-muted-foreground shadow-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Ellipsis className="size-4" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="bottom"
            data-slot="atlas-block-menu"
            onEscapeKeyDown={() => {
              // Reached from the keyboard: Escape gives the focus back to the button.
              if (keyboardPos.current !== null) focusAfter.current = "button";
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (focusAfter.current === "button") menuButton.current?.focus();
              else {
                if (keyboardPos.current !== null) {
                  keyboardPos.current = null;
                  provider.current?.hide();
                }
                if (focusAfter.current === "editor") view.focus();
              }
            }}
          >
            {edit ? (
              <DropdownMenuItem onSelect={onEdit}>
                <Pencil aria-hidden />
                {L.edit}
              </DropdownMenuItem>
            ) : null}
            {choices.length > 0 ? (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Repeat2 aria-hidden />
                  {L.turnInto}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuRadioGroup
                    value={current}
                    onValueChange={(id) =>
                      run((s) =>
                        target === null
                          ? null
                          : turnInto(s, target, id as WhitepaperInsertId),
                      )
                    }
                  >
                    {choices.map((choice) => (
                      <DropdownMenuRadioItem key={choice.id} value={choice.id}>
                        {choice.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            ) : null}
            <DropdownMenuItem onSelect={() => run(duplicateBlock)}>
              <CopyPlus aria-hidden />
              {L.duplicate}
              <DropdownMenuShortcut>
                {shortcutLabel("Mod-d")}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!place || !canMoveAt(live, place.pos, -1)}
              onSelect={() => run((s) => moveBlock(s, -1))}
            >
              <ArrowUp aria-hidden />
              {L.moveUp}
              <DropdownMenuShortcut>
                {shortcutLabel("Alt-ArrowUp")}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!place || !canMoveAt(live, place.pos, 1)}
              onSelect={() => run((s) => moveBlock(s, 1))}
            >
              <ArrowDown aria-hidden />
              {L.moveDown}
              <DropdownMenuShortcut>
                {shortcutLabel("Alt-ArrowDown")}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            {copyAnchor ? (
              <DropdownMenuItem
                disabled={anchorId === null}
                onSelect={() => {
                  if (anchorId !== null) copyAnchor(anchorId);
                }}
              >
                <Link aria-hidden />
                {L.copyAnchor}
              </DropdownMenuItem>
            ) : null}
            {PageItem && place?.node.type.name === LEAF ? (
              <PageItem
                handle={handle}
                pos={place.pos}
                name={String(place.node.attrs.name)}
                attributes={
                  (place.node.attrs.attributes ?? {}) as DirectiveAttributes
                }
              />
            ) : null}
            <DropdownMenuSeparator />
            {/* P4: library gap — DropdownMenuItem has no destructive variant; like the
                sidebar's Trash, Delete relies on its icon and its word (and one undo). */}
            <DropdownMenuItem onSelect={() => run(deleteBlock)}>
              <Trash2 aria-hidden />
              {L.delete}
              <DropdownMenuShortcut>
                {shortcutLabel("Mod-Backspace")}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              ref={gripRef}
              type="button"
              tabIndex={-1}
              data-slot="atlas-block-handle"
              draggable={false}
              {...gripProps}
              className="atlas-block-handle flex cursor-grab touch-none items-center justify-center rounded-sm border border-border bg-surface p-0.5 text-muted-foreground shadow-sm hover:text-foreground data-[dragging=true]:cursor-grabbing"
            >
              <GripVertical className="size-4" aria-hidden />
            </button>
          </TooltipTrigger>
          {/* Below the grip: above it stands the menu button, which the tooltip would cover. */}
          {name ? (
            <TooltipContent side="bottom" data-slot="atlas-block-name">
              {name}
            </TooltipContent>
          ) : null}
        </Tooltip>
      </div>
    </TooltipProvider>
  );
}

/** Whether the block at `pos` can move by `direction` (the handle's block, not the caret's). */
function canMoveAt(state: EditorState, pos: number, direction: -1 | 1) {
  const selected = selectBlockAt(state, pos);
  return selected ? canMoveBlock(state.apply(selected), direction) : false;
}
