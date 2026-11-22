/**
 * DG-225 D2: the one live text editor of the story editor's slides, on the focused slot (the
 * title, the subtitle or a region's text). It is the document editor's engine
 * (`createAtlasEditor`), so typing, marks, undo and paste behave as in a document; a region of
 * blocks gets the document editor's slash menu (DG-191) for the lists a slide takes.
 *
 * The editor never owns the text. Every change is handed to the caller (`onCommit`), which
 * writes it into the source as one span-scoped splice (`setSlotText`) and answers with the slot
 * text the source now holds, or with why it could not. Untouched blocks keep their source
 * spelling (`mergeWriteBack`). A title, subtitle or one-line region stays one line: Enter
 * leaves the slot, a pasted line break becomes a space. Escape leaves through the app's layer
 * stack (`useLayer`), so an open menu takes Escape first.
 *
 * DG-370: given the story's scenes (`scenes`), the editor shows a Link button over the slot
 * (`WordsLinkButton`): selected words link to a scene (`[words](#scene)`) or a web address, as a
 * mark of this editor, so the write is the slot's own (`onCommit`, `setSlot`).
 */
import { $prose } from "@milkdown/kit/utils";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import {
  Plugin,
  PluginKey,
  Selection,
  type EditorState,
} from "@milkdown/kit/prose/state";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { popTopLayer, useLayer } from "../shell/layer-stack";
import {
  documentToolGroups,
  type DocumentToolContext,
} from "../document-editor/document-tools";
import { blocksOf } from "../document-editor/engine/blocks";
import {
  createAtlasEditor,
  type AtlasEditorHandle,
} from "../document-editor/engine/create-editor";
import { mergeWriteBack } from "../document-editor/engine/write-back";
import { SlashMenu, slashDismissPlugin } from "../document-editor/slash-menu";
import type { ToolGroup } from "../document-editor/toolbar/tools";
import { OVERLAY_Z } from "./overlay-order";
import { BUDGET_LABELS, type SlotBudget } from "./slot-budget";
import { WordsLinkButton, type LinkScene } from "./link-control";

/** What a commit did: the slot text the source now holds, or why nothing was written. */
export type SlotCommit =
  { ok: true; value: string } | { ok: false; message: string };

export interface SlotEditorProps {
  /** The slot's text as the source holds it (`readSlotText`). */
  value: string;
  /** One line (a title, a subtitle, a one-line region): Enter leaves, line breaks join. */
  singleLine: boolean;
  /** The editor's accessible name ("Title", "Region date"). */
  label: string;
  /** Where it sits on the layer and how its text looks (the slide's own type, scaled). */
  style: CSSProperties;
  /** Writes `next` as the slot's text: one splice, or a refusal. */
  onCommit: (next: string) => SlotCommit;
  /** Leaves the slot (Escape, Enter on one line, a click elsewhere). */
  onLeave: () => void;
  /** The layout's text budget for the slot's current text (rescore fix 5); none when unset. */
  budget?: SlotBudget | null;
  /** DG-370: the story's scenes a link may name; when given, the Link button shows. */
  scenes?: readonly LinkScene[];
}

const STATE_WATCH = new PluginKey("story-slot-state");
const ENTITY_SPACE = /^(?:&#x20;|&#x9;|\s)+|(?:&#x20;|&#x9;|\s)+$/g;

/** A one-line slot's text from the editor's serialization: lines joined, ends trimmed. */
export function oneLine(serialized: string): string {
  return serialized
    .split(/\n+/)
    .map((line) => line.replace(ENTITY_SPACE, ""))
    .filter(Boolean)
    .join(" ");
}

/** The slash choices a slide region takes: the document editor's lists (a slide has no blocks). */
function slotSlashGroups(): ToolGroup<DocumentToolContext>[] {
  const lists =
    documentToolGroups()
      .find((group) => group.id === "lists")
      ?.tools.filter(
        (tool) => tool.id === "bullet-list" || tool.id === "ordered-list",
      ) ?? [];
  return [
    {
      id: "insert",
      label: "Insert",
      tools: [
        {
          id: "insert",
          label: "Insert",
          icon: lists[0]!.icon,
          kind: "menu",
          choices: lists.map((tool) => ({
            id: tool.id,
            label: tool.label,
            icon: tool.icon,
            isEnabled: tool.isEnabled,
            run: (c: DocumentToolContext) => tool.run?.(c),
          })),
        },
      ],
    },
  ];
}

export function SlotEditor({
  value,
  singleLine,
  label,
  style,
  onCommit,
  onLeave,
  budget,
  scenes,
}: SlotEditorProps) {
  const root = useRef<HTMLDivElement>(null);
  const [handle, setHandle] = useState<AtlasEditorHandle | null>(null);
  const [state, setState] = useState<EditorState | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  /** The slot text the source holds after this editor's last write (or as it opened). */
  const known = useRef(value);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const created = useRef<AtlasEditorHandle | null>(null);
  /**
   * The editor's serialization at its last write (or as it opened). Leaving writes only when
   * the text differs from it: opening and leaving a slot without typing writes nothing, even
   * where the editor would write the slot's markup another way.
   */
  const seen = useRef<string | null>(null);

  const write = useCallback(
    (serialized: string) => {
      const editor = created.current;
      if (!editor) return;
      seen.current = serialized;
      const next = singleLine
        ? oneLine(serialized)
        : mergeWriteBack(known.current, serialized, {
            blocksOf,
            normalize: editor.normalize,
          });
      if (next === known.current) return;
      const result = commitRef.current(next);
      if (result.ok) {
        known.current = result.value;
        setRefusal(null);
      } else setRefusal(result.message);
    },
    [singleLine],
  );

  // The engine is made once per slot (the layer keys this component by the slot).
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    let live = true;
    const plugins = [
      $prose(() => slashDismissPlugin()),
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
    void createAtlasEditor({
      root: element,
      defaultValue: known.current,
      ariaLabel: label,
      plugins,
      onMarkdown: (serialized) => write(serialized),
    }).then((made) => {
      if (!live) {
        void made.destroy();
        return;
      }
      created.current = made;
      seen.current = made.markdown();
      setHandle(made);
      setState(made.view().state);
      const view = made.view();
      view.focus();
      // The caret at the end of the slot's text.
      view.dispatch(
        view.state.tr.setSelection(Selection.atEnd(view.state.doc)),
      );
    });
    return () => {
      live = false;
      const made = created.current;
      created.current = null;
      setHandle(null);
      if (made) void made.destroy();
    };
    // Created once per mount; the label and value are read at creation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A change made elsewhere (the source pane) while the slot is open replaces its text.
  useEffect(() => {
    if (!handle || value === known.current) return;
    known.current = value;
    handle.replace(value);
    seen.current = handle.markdown();
  }, [handle, value]);

  /** Writes what is typed, then leaves. */
  const leave = useCallback(() => {
    const editor = created.current;
    if (editor) {
      const serialized = editor.markdown();
      if (serialized !== seen.current) write(serialized);
    }
    onLeave();
  }, [write, onLeave]);

  useLayer(true, "story-slot-editor", leave);

  // Escape reaches the layer stack before the engine, which takes the key for itself; an open
  // menu (an overlay) still takes it first. One line: Enter leaves (before the engine splits
  // the paragraph).
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape") {
        popTopLayer(event);
        return;
      }
      if (event.key !== "Enter" || !singleLine) return;
      event.preventDefault();
      event.stopPropagation();
      leave();
    };
    element.addEventListener("keydown", onKey, true);
    return () => element.removeEventListener("keydown", onKey, true);
  }, [singleLine, leave]);

  // A press outside the editor and its menus leaves the slot.
  useEffect(() => {
    const onDown = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(
          '[data-slot="story-slot-editor"], [data-slot="atlas-slash-menu"], [data-radix-popper-content-wrapper]',
        )
      )
        return;
      leave();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [leave]);

  const groups = useMemo(
    () => (singleLine ? [] : slotSlashGroups()),
    [singleLine],
  );
  const context = useMemo<DocumentToolContext | null>(
    () =>
      handle && state
        ? {
            handle,
            state,
            readOnly: false,
            openLink: () => undefined,
            insertPicture: () => undefined,
            insertReference: () => undefined,
            openMedia: () => undefined,
          }
        : null,
    [handle, state],
  );

  return (
    <div
      data-slot="story-slot-editor"
      data-single-line={singleLine ? "true" : undefined}
      data-budget={budget?.level === "over" ? "over" : undefined}
      className={`pointer-events-auto absolute ${OVERLAY_Z.editor}`}
      style={style}
    >
      {/* Text past the slot stays inside it (scrolled, never over the slide or off its edge);
          the ring is the closed slot's: destructive while the text is over its budget. */}
      <div
        ref={root}
        data-slot="story-slot-editor-text"
        className={`h-full w-full overflow-x-hidden overflow-y-auto overscroll-contain rounded-sm bg-transparent outline-none ring-2 ring-offset-2 ring-offset-transparent ${
          budget?.level === "over" ? "ring-destructive" : "ring-primary"
        } [&_.ProseMirror]:min-h-full [&_.ProseMirror]:whitespace-pre-wrap [&_.ProseMirror]:outline-none [&_li]:m-0 [&_ol]:m-0 [&_ol]:list-decimal [&_ol]:pl-[1.2em] [&_p]:m-0 [&_ul]:m-0 [&_ul]:list-disc [&_ul]:pl-[1.2em]`}
      />
      {budget ? (
        <span
          data-slot="slot-budget"
          data-level={budget.level}
          role="status"
          aria-label={BUDGET_LABELS.describe(budget)}
          className={`absolute right-0 bottom-full mb-2 rounded-sm border px-1.5 py-0.5 whitespace-nowrap text-caption font-semibold tabular-nums shadow-sm ${
            budget.level === "over"
              ? "border-destructive bg-destructive text-destructive-foreground"
              : budget.level === "near"
                ? "border-warning bg-popover text-warning"
                : "border-border bg-popover text-muted-foreground"
          }`}
        >
          {BUDGET_LABELS.count(budget)}
        </span>
      ) : null}
      {refusal ? (
        <p
          role="alert"
          data-slot="slot-refusal"
          className="absolute left-0 top-full mt-2 w-max max-w-[min(28rem,90vw)] rounded-md border border-destructive bg-popover px-2 py-1 text-caption text-destructive shadow-popover"
        >
          {refusal}
        </p>
      ) : null}
      {scenes && handle && state ? (
        <WordsLinkButton view={handle.view()} state={state} scenes={scenes} />
      ) : null}
      {!singleLine && handle && context ? (
        <SlashMenu
          handle={handle}
          state={state}
          groups={groups}
          context={context}
        />
      ) : null}
    </div>
  );
}
