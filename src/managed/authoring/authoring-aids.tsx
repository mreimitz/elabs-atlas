/**
 * DG-139 steps 1 and 2: the authoring aids of the Markdown source editor, on the public
 * extension points of `@elabs-ai/components-editor`: `MonacoSlashMenu` with Atlas's commands,
 * and `attachCompletionsMonaco` with the reference provider. Nothing is drawn here but the
 * library's own menu, the reference picker and the visual editor's `@` menu (DG-160,
 * `source-mention-menu.tsx`); the completion is Monaco's suggest widget. Loaded lazily with the editor
 * (`lazy-authoring-aids.tsx`). A read-only editor gets neither.
 */
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { MonacoCodeEditor } from "@elabs-ai/components-editor";
import type { SourceInserts } from "../../document-editor/source-tools";
import {
  MonacoSlashMenu,
  attachCompletionsMonaco,
  type SlashCommand,
} from "@elabs-ai/components-editor/markdown";
import { toast } from "@elabs-ai/components-ui";
import { catalogService } from "../../catalog/catalog-service";
import type { DirectiveSpec } from "../reference-picker/model";
import { ReferencePickerDialog } from "../reference-picker/reference-picker-dialog";
import { afterMenusClose } from "../reference-picker/after-menus";
import { mayOwnCharts } from "../charts/owned-charts";
import { ASSET_ACCEPT, isAssetContentType } from "../document-assets";
import { useShownManagedDocument } from "../document-store";
import type { DocumentReferences } from "../document-embeds";
import { managedEditing } from "../editing/use-managed-editing";
import { PreviewReferencesContext } from "../markdown-document-workspace";
import { mediaActions } from "../media-store";
import { managedClient } from "../store";
import {
  aidsEnabled,
  isAcceptance,
  shouldRetrigger,
  triggerRemovals,
  type ChangeInfo,
} from "./acceptance";
import {
  AUTHORING_COMMANDS,
  AUTHORING_GROUP,
  planInsert,
  type AuthoringCommand,
} from "./commands";
import {
  nextEmptyFragment,
  referenceCompletionContext,
  slashTrigger,
  type CaretPosition,
  type SlashRange,
} from "./context";
import { createFragmentSource } from "./fragments";
import {
  IMAGE_LABELS,
  attachPastedPicture,
  insertMarkdownFor,
  listenForImagePaste,
  uploadPastedPicture,
  type InsertHost,
} from "./images";
import { MediaUploadDialog } from "./media-upload-dialog";
import { defaultMediaName } from "./media-upload-queue";
import { openCompletion as openOrRetrigger } from "./open-completion";
import type { ReferenceReads } from "./items";
import { createPickerSession, type PickerSession } from "./picker-session";
import { createReferenceProvider } from "./provider";
import { insertPickedSource } from "./source-mention";
import { BlockInsertDialog } from "../block-insert-dialog"; // DG-165
import {
  ChartInsertDialog,
  chartAssetDirective,
} from "../charts/chart-insert-dialog"; // DG-555
import { blockRefOf } from "../document-blocks";
import { SourceMentionMenu } from "./source-mention-menu";
import { createInsertionRecord } from "./title-decorations";
import { attachTitleDecorations } from "./title-decorations-editor";
import "./title-decorations.css";

const SOURCE = "atlas-authoring";
/** How long typing rests before the titles are recomputed. */
const DECORATION_DELAY_MS = 150;

function caretOf(editor: MonacoCodeEditor): CaretPosition | null {
  const model = editor.getModel();
  const position = editor.getPosition();
  if (!model || !position) return null;
  return {
    source: model.getValue(),
    line: position.lineNumber,
    column: position.column,
    lineText: model.getLineContent(position.lineNumber),
  };
}

/** Whether the picker was opened by us, and on which line (it ends when the caret leaves). */
interface Session {
  armed: boolean;
  line: number;
}

function arm(session: Session, editor: MonacoCodeEditor): void {
  session.armed = true;
  session.line = editor.getPosition()?.lineNumber ?? 0;
}

function openCompletion(editor: MonacoCodeEditor): void {
  openOrRetrigger(editor, SOURCE);
}

/** Insert a command's snippet where the typed `/` was and put the caret in its first value. */
function runCommand(
  editor: MonacoCodeEditor,
  command: AuthoringCommand,
  later: (run: () => void) => void,
  session: Session,
): void {
  const position = editor.getPosition();
  if (!position) return;
  const plan = planInsert(command, position.column);
  editor.pushUndoStop();
  editor.executeEdits(SOURCE, [
    {
      range: {
        startLineNumber: position.lineNumber,
        startColumn: position.column,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      },
      text: plan.text,
      forceMoveMarkers: true,
    },
  ]);
  editor.setPosition({
    lineNumber: position.lineNumber + plan.caretLine,
    column: plan.caretColumn,
  });
  editor.pushUndoStop();
  // The menu hands focus back to the editor after this returns.
  if (plan.opensCompletion) {
    later(() => {
      arm(session, editor);
      editor.focus();
      openCompletion(editor);
    });
  }
}

function changeInfoOf(
  event: {
    isUndoing: boolean;
    isRedoing: boolean;
    isFlush: boolean;
  },
  change: {
    text: string;
    range: {
      startLineNumber: number;
      endLineNumber: number;
      startColumn: number;
    };
  },
): ChangeInfo {
  return {
    text: change.text,
    startLine: change.range.startLineNumber,
    endLine: change.range.endLineNumber,
    startColumn: change.range.startColumn,
    replay: event.isUndoing || event.isRedoing || event.isFlush,
  };
}

interface Host {
  later: (run: () => void) => void;
  session: PickerSession;
  /** The Image command: choose a file where the command was run. */
  chooseImage: (editor: MonacoCodeEditor) => void;
  /** DG-160: the Reference command: open the picker for the caret's line. */
  openPicker: (editor: MonacoCodeEditor) => void;
}

type Mark = ReturnType<MonacoCodeEditor["createDecorationsCollection"]>;

/**
 * Marks the spot of an image with a tracked, collapsed decoration, so the insert lands there
 * even when the person types elsewhere meanwhile, and places the Markdown once as one undo step.
 */
function monacoHost(
  editor: MonacoCodeEditor,
  model: NonNullable<ReturnType<MonacoCodeEditor["getModel"]>>,
  at: CaretSpot | null,
): InsertHost<Mark> {
  return {
    mark: () => {
      const position = at
        ? model.validatePosition({ lineNumber: at.line, column: at.column })
        : editor.getPosition();
      if (!position) return null;
      return editor.createDecorationsCollection([
        {
          range: {
            startLineNumber: position.lineNumber,
            startColumn: position.column,
            endLineNumber: position.lineNumber,
            endColumn: position.column,
          },
          // NeverGrowsWhenTypingAtEdges
          options: { stickiness: 1 },
        },
      ]);
    },
    place: (mark, text) => {
      const range = mark.getRange(0);
      mark.clear();
      if (!range || editor.getModel() !== model) return false;
      editor.pushUndoStop();
      editor.executeEdits(SOURCE, [
        {
          range: {
            startLineNumber: range.startLineNumber,
            startColumn: range.startColumn,
            endLineNumber: range.startLineNumber,
            endColumn: range.startColumn,
          },
          text,
          forceMoveMarkers: true,
        },
      ]);
      editor.pushUndoStop();
      return true;
    },
    release: (mark) => mark.clear(),
  };
}

interface CaretSpot {
  line: number;
  column: number;
}

const slashCommands = (host: Host): SlashCommand[] =>
  AUTHORING_COMMANDS.map((command) => ({
    id: command.id,
    label: command.label,
    group: AUTHORING_GROUP,
    description: command.description,
    keywords: command.keywords,
    // Atlas's source editor has no WYSIWYG surface; the source handler does the work.
    run: () => {},
    runInSource: ({ editor }) =>
      command.upload
        ? host.chooseImage(editor)
        : command.picker
          ? host.openPicker(editor)
          : runCommand(editor, command, host.later, host.session),
  }));

export default function AuthoringAids({
  editor,
  readOnly,
  path,
  onInserts,
}: {
  editor: MonacoCodeEditor;
  readOnly: boolean;
  path: string;
  /** The toolbar's inserts, once the aids can serve them; null when they go. */
  onInserts?: (inserts: SourceInserts | null) => void;
}) {
  const shown = useShownManagedDocument(path);
  const selfId = shown?.document.id;
  const live = useRef({ readOnly, selfId, shown });
  useEffect(() => {
    live.current = { readOnly, selfId, shown };
  }, [readOnly, selfId, shown]);
  const provider = useMemo(() => {
    const client = managedClient();
    const reads: ReferenceReads = {
      client,
      catalog: async () => {
        await catalogService.ready();
        return catalogService.all();
      },
    };
    return createReferenceProvider({
      reads,
      fragments: createFragmentSource(client),
      readOnly: () => live.current.readOnly,
      selfId: () => live.current.selfId,
    });
  }, []);

  const { references } = useContext(PreviewReferencesContext);
  // Every autosave makes the references null until the refetch lands; keep the last answer
  // for the same document so the titles do not blink off.
  const [kept, setKept] = useState<{
    id: string | undefined;
    references: DocumentReferences;
  } | null>(null);
  if (references && kept?.references !== references)
    setKept({ id: selfId, references });
  const effective =
    references ?? (kept && kept.id === selfId ? kept.references : null);
  const record = useMemo(() => createInsertionRecord(), []);
  const referencesRef = useRef(effective);
  useEffect(() => {
    referencesRef.current = effective;
  }, [effective]);

  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  // DG-139: autosave holds while the picker is open (`picker-session.ts`).
  const [session] = useState(() =>
    createPickerSession(() => managedEditing().holdAutosave()),
  );
  const choose = useRef<Host["chooseImage"]>(() => {});
  // DG-160: the picker, opened for the editor's caret line; Insert writes the directive there.
  const [picker, setPicker] = useState<{
    editor: MonacoCodeEditor;
    line: number;
  } | null>(null);
  const host = useMemo<Host>(() => {
    const later: Host["later"] = (run) => {
      const handle = setTimeout(() => {
        timers.current.delete(handle);
        run();
      }, 0);
      timers.current.add(handle);
    };
    return {
      chooseImage: (target) => choose.current(target),
      openPicker: (target) => {
        const line = target.getPosition()?.lineNumber ?? 1;
        // The toolbar's menu and the slash menu close (and hand focus back) first; the dialog
        // opens after them, so its search box keeps the focus.
        later(() => afterMenusClose(() => setPicker({ editor: target, line })));
      },
      later,
      session,
    };
  }, [session]);
  const commands = useMemo(() => slashCommands(host), [host]);
  // DG-165: Block… for a Markdown document (kind "doc"), opened for the caret's line.
  const [blockPicker, setBlockPicker] = useState<{
    editor: MonacoCodeEditor;
    line: number;
  } | null>(null);
  const blocksOf = shown?.document.kind === "doc" ? selfId : undefined;
  // DG-555: Insert › Chart saves a new chart in the document's folder, opened for the caret's line.
  const chartFolder = shown?.document.folderId;
  // DG-574: in a document or story the new chart belongs to it.
  const chartParent = mayOwnCharts(shown?.document.kind) ? selfId : undefined;
  const [chartInsert, setChartInsert] = useState<{
    editor: MonacoCodeEditor;
    line: number;
  } | null>(null);
  const onInsertsRef = useRef(onInserts);
  onInsertsRef.current = onInserts;
  useEffect(() => {
    onInsertsRef.current?.({
      insertPicture: () => host.chooseImage(editor),
      insertReference: () => host.openPicker(editor),
      ...(blocksOf
        ? {
            insertBlock: () => {
              const line = editor.getPosition()?.lineNumber ?? 1;
              host.later(() =>
                afterMenusClose(() => setBlockPicker({ editor, line })),
              );
            },
          }
        : {}),
      ...(chartFolder
        ? {
            insertChart: () => {
              const line = editor.getPosition()?.lineNumber ?? 1;
              host.later(() =>
                afterMenusClose(() => setChartInsert({ editor, line })),
              );
            },
          }
        : {}),
    });
    return () => onInsertsRef.current?.(null);
  }, [host, editor, blocksOf, chartFolder]);
  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const handle of pending) clearTimeout(handle);
      pending.clear();
    };
  }, []);

  // Attaching an image (DG-139 step 6): the Image command and a pasted image file.
  const input = useRef<HTMLInputElement>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const attach = useCallback(
    (file: File, at: CaretSpot | null, name?: string) => {
      const shown = live.current.shown;
      const model = editor.getModel();
      if (!shown || !model) {
        toast.error(IMAGE_LABELS.failed, {
          description: IMAGE_LABELS.unavailable,
        });
        return;
      }
      const documentId = shown.document.id;
      // DG-157: the picture is filed in the document's Media (top level), then linked.
      void attachPastedPicture({
        file,
        host: monacoHost(editor, model, at),
        // Every save, an explicit one too, holds until the link is placed (`attachImage`).
        editing: managedEditing(),
        upload: (chosen) =>
          uploadPastedPicture(
            managedClient(),
            documentId,
            chosen as File,
            (run) => mediaActions.write(documentId, run),
            name,
          ),
        stillCurrent: () =>
          open.current &&
          live.current.shown?.document.id === documentId &&
          editor.getModel() === model,
        notices: toast,
        noticeId: `paste-${crypto.randomUUID()}`,
      });
    },
    [editor],
  );
  // The Image command: remember the caret now, then let the person choose in the dialog.
  const [dialog, setDialog] = useState<string | null>(null);
  const pending = useRef<{ host: InsertHost<Mark>; mark: Mark } | null>(null);
  const releasePending = useCallback(() => {
    const held = pending.current;
    pending.current = null;
    if (held) held.host.release(held.mark);
  }, []);
  useEffect(() => {
    choose.current = (target) => {
      const shown = live.current.shown;
      const model = target.getModel();
      if (!shown || !model) {
        toast.error(IMAGE_LABELS.failed, {
          description: IMAGE_LABELS.unavailable,
        });
        return;
      }
      releasePending();
      const host = monacoHost(target, model, null);
      const mark = host.mark();
      if (mark === null) return;
      pending.current = { host, mark };
      // The slash menu hands focus back to the editor first; the dialog opens after it.
      setTimeout(() => setDialog(shown.document.id), 0);
    };
    return releasePending;
  }, [releasePending]);
  useEffect(() => {
    if (!aidsEnabled(readOnly)) return;
    const container = editor.getContainerDomNode();
    return listenForImagePaste({
      target: window,
      inside: (node) => node instanceof Node && container.contains(node),
      writable: () => !live.current.readOnly,
      attach: (file) => attach(file, null),
      refuse: () => toast.error(IMAGE_LABELS.several),
    });
  }, [editor, readOnly, attach]);

  const [menu, setMenu] = useState<{
    open: boolean;
    trigger: SlashRange | null;
  }>({
    open: false,
    trigger: null,
  });

  // The reference completion, and the typed triggers that open and refresh it.
  useEffect(() => {
    if (!aidsEnabled(readOnly)) return;
    const detach = attachCompletionsMonaco(editor, () => [provider]);
    let tidying = false;
    const typing = editor.onDidChangeModelContent((event) => {
      if (tidying) return;
      if (event.isUndoing || event.isRedoing || event.isFlush) {
        // A replay never tidies, reopens the picker, or counts as an acceptance.
        provider.clear();
        host.session.armed = false;
        return;
      }
      const [first] = event.changes;
      const model = editor.getModel();
      if (event.changes.length !== 1 || !first || !model) return;
      const change = changeInfoOf(event, first);
      const last = provider.last();
      const accepted = isAcceptance(last, change);
      if (accepted) {
        // The text of an accepted item: tidy the trigger away and move to the next value.
        const offer = provider.offers.get(change.text);
        if (offer?.reference && offer.title !== undefined)
          record.note(offer.reference, offer.title);
        const line = change.startLine;
        provider.clear();
        host.session.armed = false;
        const removals = triggerRemovals(
          model.getLineContent(line),
          change.startColumn,
          change.text.length,
        );
        queueMicrotask(() => {
          if (editor.getModel() !== model) return;
          if (removals.length) {
            tidying = true;
            try {
              editor.executeEdits(
                SOURCE,
                removals.map((removal) => ({
                  range: {
                    startLineNumber: line,
                    startColumn: removal.startColumn,
                    endLineNumber: line,
                    endColumn: removal.endColumn,
                  },
                  text: "",
                })),
              );
            } finally {
              tidying = false;
            }
          }
          const column = offer?.chain
            ? nextEmptyFragment(model.getLineContent(line))
            : null;
          if (column !== null) {
            editor.setPosition({ lineNumber: line, column });
            arm(host.session, editor);
            host.later(() => openCompletion(editor));
          }
        });
        return;
      }
      // Typing in a reference: search the new query, not just filter the old list.
      const caret = caretOf(editor);
      const context = caret ? referenceCompletionContext(caret) : null;
      // A fragment value (`step`, `node`, `section`) is a picker query too: the session, and so
      // the autosave hold, lasts until it is picked or the context ends (review finding).
      if (!context) host.session.armed = false;
      if (
        shouldRetrigger({
          change,
          accepted,
          armed: host.session.armed,
          context,
        })
      ) {
        arm(host.session, editor);
        openCompletion(editor);
      }
    });
    // Leaving the line ends the offer. The session also ends there, on Escape and on blur, and
    // when this effect is cleaned up (`picker-session.ts`), which releases its autosave hold.
    const moving = editor.onDidChangeCursorPosition((event) => {
      const last = provider.last();
      if (last && event.position.lineNumber !== last.line) provider.clear();
    });
    const ending = host.session.attach(editor);
    return () => {
      typing.dispose();
      moving.dispose();
      ending();
      detach();
    };
  }, [editor, provider, readOnly, host, record]);

  // Titles beside reference ids: injected text after the value, never part of the model.
  useEffect(() => {
    if (!aidsEnabled(readOnly)) return;
    record.sync(effective);
    const drawing = attachTitleDecorations(editor, {
      references: () => referencesRef.current,
      titles: () => record.titles(),
      delay: DECORATION_DELAY_MS,
    });
    return () => drawing.dispose();
  }, [editor, readOnly, record, effective]);

  // The slash menu opens when `/` is typed alone on an empty line.
  useEffect(() => {
    if (!aidsEnabled(readOnly)) return;
    const typing = editor.onDidChangeModelContent((event) => {
      if (event.isUndoing || event.isRedoing || event.isFlush) return;
      const [change] = event.changes;
      if (event.changes.length !== 1 || change?.text !== "/") return;
      const caret = caretOf(editor);
      const trigger = caret ? slashTrigger(caret) : null;
      if (trigger) setMenu({ open: true, trigger });
    });
    return () => {
      typing.dispose();
      setMenu({ open: false, trigger: null });
    };
  }, [editor, readOnly]);

  // The editor turned read-only with the dialog open: end the dialog and release its caret.
  useEffect(() => {
    if (aidsEnabled(readOnly)) return;
    releasePending();
    setDialog(null);
  }, [readOnly, releasePending]);

  if (!aidsEnabled(readOnly)) return null;
  const insertPicked = (spec: DirectiveSpec) => {
    if (!picker) return;
    const { editor: target, line } = picker;
    insertPickedSource(target, line, spec, SOURCE);
  };
  return (
    <>
      <ReferencePickerDialog
        open={picker !== null}
        selfId={selfId ?? null}
        // DG-224: a story's source places parts on slides: a diagram by how it appears.
        slide={shown?.document.kind === "story"}
        onClose={() => setPicker(null)}
        onInsert={insertPicked}
        {...(chartFolder && chartParent
          ? {
              onNewChart: () => {
                const at = picker;
                setPicker(null);
                if (at) afterMenusClose(() => setChartInsert(at));
              },
            }
          : {})}
      />
      {chartFolder ? (
        <ChartInsertDialog
          open={chartInsert !== null}
          folderId={chartFolder}
          parentId={chartParent ?? null}
          onClose={() => setChartInsert(null)}
          onCreated={(id) => {
            if (!chartInsert) return;
            insertPickedSource(
              chartInsert.editor,
              chartInsert.line,
              chartAssetDirective(id),
              SOURCE,
            );
          }}
        />
      ) : null}
      {blocksOf ? (
        <BlockInsertDialog
          documentId={blocksOf}
          open={blockPicker !== null}
          onClose={() => setBlockPicker(null)}
          onInsert={(blockId) => {
            if (!blockPicker) return;
            insertPickedSource(
              blockPicker.editor,
              blockPicker.line,
              { name: "block", attributes: { ref: blockRefOf(blockId) } },
              SOURCE,
            );
          }}
        />
      ) : null}
      <MonacoSlashMenu
        editor={editor}
        commands={commands}
        open={menu.open}
        onOpenChange={(open) =>
          setMenu(open ? menu : { open: false, trigger: null })
        }
        triggerRange={menu.trigger}
      />
      <SourceMentionMenu
        editor={editor}
        selfId={selfId ?? null}
        source={SOURCE}
      />
      <input
        ref={input}
        type="file"
        accept={ASSET_ACCEPT}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-slot="document-image-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          if (!isAssetContentType(file.type)) toast.error(IMAGE_LABELS.type);
          else attach(file, null, defaultMediaName(file.name));
        }}
      />
      {dialog ? (
        <MediaUploadDialog
          documentId={dialog}
          open
          mode="insert"
          onOpenChange={(next) => {
            if (next) return;
            releasePending();
            setDialog(null);
          }}
          onInsert={(items) => {
            const held = pending.current;
            pending.current = null;
            if (held) held.host.place(held.mark, insertMarkdownFor(items));
          }}
          returnFocus={() => editor.focus()}
        />
      ) : null}
    </>
  );
}
