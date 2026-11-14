/**
 * DG-206 — Atlas's right-click menu in a document's visual editor: the canvas menu's look and
 * registry (`context-menu-entries.tsx`, `context-actions.ts`), with the document's targets
 * (`document-targets.ts`): a text selection, a block, a chart part or an embedded figure.
 *
 * - Actions: Cut, Copy and Paste (the clipboard's plain text) on a selection in edit mode (the
 *   edit group; Paste shows an error and changes nothing when the browser does not let the
 *   page read the clipboard), Mark this section… (selects the enclosing block, or a heading's section) and
 *   Copy link to here (a block with a heading id, by DG-193's Copy anchor link). The comment
 *   items add theirs to the same registry.
 * - Opening: a right-click on a chart or a figure, inside a text selection made before the
 *   press, or else on a word, which is selected as the menu opens (DG-272, owner decision
 *   2026-10-27); the Menu key or Shift+F10 in the document opens the menu of the selection or
 *   the caret's block, below it. Escape closes the menu alone (a Radix layer,
 *   `shell/layer-stack.ts`), and the focus goes back to the editor.
 * - Anywhere else (off the words, a field inside a block, outside the document) the browser's
 *   own menu stays.
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import type { EditorView } from "@milkdown/kit/prose/view";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  toast,
} from "@elabs-ai/components-ui";
import {
  contextActionsFor,
  registerContextAction,
  type ContextActionGroup,
} from "./context-actions";
import { shortcutLabel } from "../document-editor/toolbar/tools";
import { ContextMenuEntries } from "./context-menu-entries";
import type { ContextTarget, DocumentRange } from "./context-targets";
import {
  keyboardDocumentTarget,
  pressedSelection,
  resolveDocumentTarget,
  selectRange,
} from "./document-targets";

export const DOCUMENT_CONTEXT_LABELS = {
  cut: "Cut",
  copy: "Copy",
  paste: "Paste",
  pasteFailed: "Could not paste",
  pasteFailedDetail: "Your browser did not allow access to the clipboard.",
  copyLink: "Copy link to here",
  markSection: "Mark this section…",
} as const;

/** Cut, Copy and Paste: the browser's menu offered them on a selection; this one keeps them. */
const clips = (target: ContextTarget) =>
  target.kind === "selection" &&
  target.range !== undefined &&
  target.surface?.editable === true;
registerContextAction({
  id: "cut-selection",
  group: "edit",
  label: DOCUMENT_CONTEXT_LABELS.cut,
  shortcut: shortcutLabel("Mod-X"),
  when: clips,
  run: (target) => {
    if (target.range) target.surface?.clip("cut", target.range);
  },
});
registerContextAction({
  id: "copy-selection",
  group: "edit",
  label: DOCUMENT_CONTEXT_LABELS.copy,
  shortcut: shortcutLabel("Mod-C"),
  when: clips,
  run: (target) => {
    if (target.range) target.surface?.clip("copy", target.range);
  },
});
registerContextAction({
  id: "paste-selection",
  group: "edit",
  label: DOCUMENT_CONTEXT_LABELS.paste,
  shortcut: shortcutLabel("Mod-V"),
  when: clips,
  run: (target) => {
    const { range, surface } = target;
    if (!range || !surface) return;
    void surface.paste(range).then((pasted) => {
      if (!pasted)
        toast.error(DOCUMENT_CONTEXT_LABELS.pasteFailed, {
          description: DOCUMENT_CONTEXT_LABELS.pasteFailedDetail,
        });
    });
  },
});

registerContextAction({
  id: "mark-section",
  group: "comment",
  label: DOCUMENT_CONTEXT_LABELS.markSection,
  when: (target) =>
    target.surface !== undefined && target.section !== undefined,
  run: (target) => {
    if (target.section) target.surface?.select(target.section);
  },
});
registerContextAction({
  id: "copy-block-link",
  group: "link",
  label: DOCUMENT_CONTEXT_LABELS.copyLink,
  when: (target) =>
    target.anchor !== undefined &&
    (target.surface?.copyAnchor ?? null) !== null,
  run: (target) => {
    if (target.anchor !== undefined)
      target.surface?.copyAnchor?.(target.anchor);
  },
});

/** Where the browser's own menu stays: a field a block draws inside the document. */
const OWN_MENU = "input, textarea, select";

/** The target and its actions, or null when the browser's own menu stays. */
function menuFor(
  target: ContextTarget | null,
): { target: ContextTarget; groups: ContextActionGroup[] } | null {
  if (!target) return null;
  const groups = contextActionsFor(target);
  return groups.length > 0 ? { target, groups } : null;
}

/** The positions a view cannot measure (outside its text, or no layout) count as none. */
function posAt(view: EditorView, x: number, y: number): number | null {
  try {
    return view.posAtCoords({ left: x, top: y })?.pos ?? null;
  } catch {
    return null;
  }
}

/** Whether the point is on the drawn letters of `word`; a view that cannot measure says yes. */
function pointOnWord(
  view: EditorView,
  word: DocumentRange,
  x: number,
  y: number,
): boolean {
  try {
    const start = view.coordsAtPos(word.from, 1);
    const end = view.coordsAtPos(word.to, -1);
    return (
      x >= start.left &&
      x <= end.right &&
      y >= Math.min(start.top, end.top) &&
      y <= Math.max(start.bottom, end.bottom)
    );
  } catch {
    return true;
  }
}

/** The menu of a right-click on `element`; a target that cannot be read leaves the browser's. */
function pointerMenu(
  view: EditorView,
  element: Element,
  event: MouseEvent,
  selection: DocumentRange | null,
): ReturnType<typeof menuFor> {
  try {
    return menuFor(
      resolveDocumentTarget(view, {
        element,
        elements:
          typeof document.elementsFromPoint === "function"
            ? document.elementsFromPoint(event.clientX, event.clientY)
            : [element],
        pos: posAt(view, event.clientX, event.clientY),
        selection,
        onWord: (word) => pointOnWord(view, word, event.clientX, event.clientY),
      }),
    );
  } catch {
    return null;
  }
}

/**
 * Wraps a document's visual editor. `view` is the editor's view (`AtlasEditorHandle.view()`),
 * null before it mounts; without it the browser's menu stays.
 */
export function DocumentContextMenu({
  view,
  children,
}: {
  view: EditorView | null;
  children: ReactNode;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<{
    target: ContextTarget;
    groups: ContextActionGroup[];
  } | null>(null);
  /** The menu a `contextmenu` resolved in the capture phase, for the trigger's handler. */
  const resolved = useRef<typeof open>(null);
  /** The menu the Menu key opens, sent as this component's own `contextmenu`. */
  const keyed = useRef<typeof open>(null);
  /** The text selection when the right button went down, before the press can select a word. */
  const pressed = useRef<DocumentRange | null>(null);
  /** This press's pointerdown read the selection; its mousedown leaves it. */
  const readPress = useRef(false);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    const root = frame.current;
    if (!root) return;
    // The capture phase on an ancestor of the editor: before the editor or the browser (macOS
    // selects the word under a right press) moves the selection. The first of the two counts.
    const down = (event: MouseEvent) => {
      const current = viewRef.current;
      if (event.button !== 2 || !current) return;
      if (!(event.type === "mousedown" && readPress.current)) {
        readPress.current = event.type === "pointerdown";
        pressed.current = pressedSelection(current.state);
      }
      // A press this menu answers (a chart, a figure, inside the selection) goes no further:
      // the editor does not select the block under it (which would open its node toolbar), the
      // browser neither moves the focus nor selects a word, and the selection stays.
      const element = event.target instanceof Element ? event.target : null;
      if (
        element &&
        !element.closest(OWN_MENU) &&
        pointerMenu(current, element, event, pressed.current)
      ) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    // Resolved before Radix hears the event: where nothing resolves, the event goes no further
    // (Radix would open an empty menu), and the browser shows its own.
    const resolve = (event: MouseEvent) => {
      const current = viewRef.current;
      const element = event.target instanceof Element ? event.target : null;
      const selection = pressed.current;
      readPress.current = false;
      pressed.current = null;
      if (keyed.current) {
        resolved.current = keyed.current;
        return;
      }
      const next =
        current && element && !element.closest(OWN_MENU)
          ? pointerMenu(current, element, event, selection)
          : null;
      if (!next) {
        event.stopPropagation();
        return;
      }
      // A word the menu names is selected, so it shows and Cut and Copy act on it.
      if (current && next.target.kind === "selection" && next.target.range)
        selectRange(current, next.target.range);
      resolved.current = next;
    };
    root.addEventListener("pointerdown", down, true);
    root.addEventListener("mousedown", down, true);
    root.addEventListener("contextmenu", resolve, true);
    return () => {
      root.removeEventListener("pointerdown", down, true);
      root.removeEventListener("mousedown", down, true);
      root.removeEventListener("contextmenu", resolve, true);
    };
  }, []);

  const onContextMenu = () => {
    const next = resolved.current;
    resolved.current = null;
    if (next) setOpen(next);
  };

  /** Menu key and Shift+F10: the menu of the selection, or of the caret's block. */
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey
    )
      return;
    if (!(
      event.key === "ContextMenu" ||
      (event.key === "F10" && event.shiftKey)
    ))
      return;
    const current = viewRef.current;
    if (!current || !(event.target instanceof Node)) return;
    if (!current.dom.contains(event.target)) return;
    const found = keyboardDocumentTarget(current);
    const next = menuFor(found?.target ?? null);
    if (!found || !next) return;
    event.preventDefault();
    let box: { left: number; bottom: number };
    try {
      box = current.coordsAtPos(found.at);
    } catch {
      const rect = current.dom.getBoundingClientRect();
      box = { left: rect.left, bottom: rect.top };
    }
    keyed.current = next;
    current.dom.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: box.left,
        clientY: box.bottom,
      }),
    );
    keyed.current = null;
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={frame}
          data-slot="document-context-trigger"
          className="contents"
          onContextMenu={onContextMenu}
          onKeyDown={onKeyDown}
        >
          {children}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent
        data-slot="document-context-menu"
        data-target-kind={open?.target.kind}
        onCloseAutoFocus={(event) => {
          // An action that moved the focus on (Add comment focuses its field) keeps it.
          const active = document.activeElement;
          if (
            active instanceof HTMLElement &&
            active !== document.body &&
            !(event.target instanceof Node && event.target.contains(active))
          ) {
            event.preventDefault();
            return;
          }
          const current = viewRef.current;
          if (current?.dom.isConnected) {
            event.preventDefault();
            current.focus();
          }
        }}
      >
        {open ? (
          <ContextMenuEntries
            target={open.target}
            groups={open.groups}
            headerSlot="document-context-header"
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
