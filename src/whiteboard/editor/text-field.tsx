/**
 * DG-534: typing an object's text in place. One field, mounted only while an object's text is
 * open (Enter, F2, a double-click, a new sticky, text or frame), laid out in board units and
 * scaled by the camera like the drawing: type set at the zoomed size would have other letter
 * widths (system fonts space small type wider), and so other line breaks. Its words lie where the
 * board draws them (`fieldLayout` in `board-text.ts`: size, weight, colour, line breaks, a shape's
 * middle), so nothing moves when it opens or closes. The object hides its own text underneath
 * (`EditorObject` reads `isEditing`).
 *
 * Escape, Mod+Enter and leaving the field end the typing session, and so does Enter in a frame's
 * title or a connector's label, which are one line; the controller writes the new text as one
 * history step and keeps the object selected. Keys typed here never reach the canvas
 * (it acts only on keys aimed at itself) nor the shell (it ignores text fields), so a letter is a
 * letter: no tool letter and no E, P, L or `/` fires while the field has focus. An Enter still held
 * from opening the field types nothing; one pressed here repeats as usual.
 */
import { cn } from "@elabs-ai/components-ui";
import {
  memo,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import {
  fieldBreaks,
  fieldLayout,
  LINE_HEIGHT,
  oneLine,
  TAB_SIZE,
  TEXT_RENDERING,
  useFontsVersion,
} from "../board-text";
import type { FieldLayout } from "../board-text";
import type { ViewTransform } from "../view-transform";
import type { EditorController } from "./editor-controller";
import { EDITOR_LABELS } from "./editor-labels";
import type { EditingSnapshot } from "./editor-store";
import { editorRenderProbe } from "./render-probe";

function styleOf(layout: FieldLayout, t: ViewTransform): CSSProperties {
  const { box } = layout;
  return {
    transform: `translate(${box.x * t.k + t.x}px, ${box.y * t.k + t.y}px) scale(${t.k})`,
    width: box.w,
    height: box.h,
    color: layout.color,
    fontSize: layout.size,
    fontWeight: layout.weight,
    lineHeight: LINE_HEIGHT,
    padding: `${layout.padTop}px ${layout.padX}px 0`,
    // Two screen pixels at every zoom.
    outlineWidth: 2 / t.k,
    tabSize: TAB_SIZE,
    textAlign: layout.centred ? "center" : "start",
    textRendering: TEXT_RENDERING,
    whiteSpace: layout.single ? "pre" : "pre-wrap",
  };
}

export const TextField = memo(function TextField({
  controller,
  focusCanvas,
}: {
  controller: EditorController;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const editing = useSyncExternalStore(
    store.subscribeEditing,
    store.getEditing,
  );
  editorRenderProbe.on?.("text-field");
  if (!editing) return null;
  return (
    <OpenField
      key={`${editing.id}:${editing.field}`}
      editing={editing}
      controller={controller}
      focusCanvas={focusCanvas}
    />
  );
});

/** The open field: one per typing session, so what was typed before never shapes the next one. */
function OpenField({
  editing,
  controller,
  focusCanvas,
}: {
  editing: EditingSnapshot;
  controller: EditorController;
  focusCanvas: () => void;
}) {
  const { store } = controller;
  const camera = useSyncExternalStore(store.subscribeCamera, store.getCamera);
  const field = useRef<HTMLTextAreaElement | null>(null);
  /** The text as typed so far, for the layout only: the field keeps its own value. */
  const [typed, setTyped] = useState(editing.initial);
  /** Whether the Enter that is down was pressed in this field, not held from opening it. */
  const enterHere = useRef(false);
  useFontsVersion();
  editorRenderProbe.on?.("text-field");

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.focus({ preventScroll: true });
    const end = element.value.length;
    element.setSelectionRange(end, end);
  }, []);

  const item = store.item(editing.id);
  const layout = item ? fieldLayout(item, typed) : null;
  // A title or a label is one line, also when its source or a paste has line breaks.
  const shown = layout?.single ? oneLine : fieldBreaks;
  // The text the field opened with: what is written meanwhile (`keepTyped`) never goes back in.
  const [opened] = useState(() => shown(editing.initial));
  /** The text as typed; null while it is as last written, whatever line breaks its source has. */
  const read = () => {
    const value = field.current ? shown(field.current.value) : null;
    return value === shown(store.getEditing()?.initial ?? "") ? null : value;
  };
  const latest = useRef(read);
  latest.current = read;
  useLayoutEffect(
    () => controller.readTyped(() => latest.current()),
    [controller],
  );
  if (!layout) return null;

  const onChange = ({ target: element }: ChangeEvent<HTMLTextAreaElement>) => {
    const text = shown(element.value);
    if (text !== element.value) {
      const before = shown(element.value.slice(0, element.selectionEnd));
      element.value = text;
      element.setSelectionRange(before.length, before.length);
    }
    setTyped(text);
  };
  /**
   * Lines pasted into a title or a label go in as one, typed by the browser: a value set from here
   * (`onChange`, which still catches a drop) would end the field's own undo.
   */
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = event.clipboardData.getData("text/plain");
    if (!layout.single || !/[\r\n]/.test(text)) return;
    const line = oneLine(text.trim());
    // Deprecated and without a successor: the one way to insert text that undo takes back.
    if (document.execCommand?.("insertText", false, line))
      event.preventDefault();
  };
  const finish = (refocus: boolean) => {
    controller.finishText(read());
    if (refocus) focusCanvas();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // An Enter that only accepts an input method's suggestion is not ours.
    // Safari ends the composition before that key arrives: there only its code, 229, tells.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const mod = event.metaKey || event.ctrlKey;
    if (
      event.key === "Escape" ||
      (event.key === "Enter" && (mod || (layout.single && !event.repeat)))
    ) {
      event.preventDefault();
      event.stopPropagation();
      finish(true);
      return;
    }
    if (event.key !== "Enter") return;
    if (!event.repeat) enterHere.current = true;
    else if (!enterHere.current) event.preventDefault();
  };
  return (
    <textarea
      ref={field}
      data-slot="whiteboard-text-field"
      data-object={editing.id}
      aria-label={EDITOR_LABELS.textField}
      defaultValue={opened}
      spellCheck
      onChange={onChange}
      onPaste={onPaste}
      onKeyDown={onKeyDown}
      onBlur={() => finish(false)}
      className={cn(
        "pointer-events-auto absolute top-0 left-0 origin-top-left resize-none overflow-hidden rounded-sm caret-foreground outline-solid outline-offset-0 outline-(--wb-selection) select-text",
        layout.ground ? "bg-(--canvas)" : "bg-transparent",
      )}
      style={styleOf(layout, camera)}
    />
  );
}
