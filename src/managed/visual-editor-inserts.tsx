/**
 * DG-158: what the visual editor needs from the managed page for its inserts. A picture goes
 * through the same upload as the source pane's (`attachImage`: every save held, the server's own
 * refusal shown), placed as an image node where the caret was; a pasted or dropped picture
 * takes the same path. A reference opens a quick pick over the same candidates the source
 * pane's completion offers (`loadCandidates`) and inserts the leaf directive as a node; the
 * full picker dialog with hierarchy and preview is DG-160.
 *
 * DG-177: an inserted reference stands selected and its settings window opens; the window
 * learns its target's name, own title, steps and a drawable answer here (`useReferenceInfo`),
 * since the editor knows no Atlas store.
 *
 * DG-195: the window's Replace draws the picker's list and preview inside the window
 * (`ReferenceList`, never a second dialog), and the window's header learns where the target
 * lives: its folder trail, as the command palette writes it, or the catalog's folder.
 */
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { imageSchema } from "@milkdown/kit/preset/commonmark";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { $prose } from "@milkdown/kit/utils";
import { toast } from "@elabs-ai/components-ui";
import {
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AtlasEditorHandle } from "../document-editor/engine/create-editor";
import type { DirectiveAttributes } from "../document-editor/engine/schema";
import type {
  ReferenceInfo,
  ReferenceListProps,
} from "../document-editor/reference-info";
import { EditorReferencesContext } from "../document-editor/references-context";
import {
  replacePictureSource,
  replaceWhiteboardScope,
} from "../document-editor/node-tools";
import type { DocumentReferences } from "./document-embeds";
import {
  catalogEntryName,
  useCatalogServiceEntry,
} from "./figures/catalog-card";
import { useFragments, useLoadedPart } from "./reference-picker/pick-preview";
import type {
  BlockMenuItemProps,
  VisualEditorHooks,
} from "../document-editor/visual-editor";
import { ASSET_ACCEPT, isAssetContentType } from "./document-assets";
import {
  IMAGE_LABELS,
  attachImage,
  decidePaste,
  imageFailureMessage,
  uploadForDocument,
} from "./authoring/images";
import type { PartPick } from "./reference-picker/model";
import {
  ReferencePickerDialog,
  ReferencePickerPanel,
} from "./reference-picker/reference-picker-dialog";
import { afterMenusClose } from "./reference-picker/after-menus";
import { insertDirective } from "./reference-picker/insert-directive";
import { BlockInsertDialog } from "./block-insert-dialog"; // DG-165
import {
  ChartInsertDialog,
  chartAssetDirective,
} from "./charts/chart-insert-dialog"; // DG-555
import { mayOwnCharts } from "./charts/owned-charts"; // DG-574
import { PlacedChartMenuItem } from "./charts/placed-chart-menu-item";
import {
  PlacedWhiteboardMenuItems,
  type WhiteboardEdit,
} from "./figures/placed-whiteboard-menu-item"; // DG-540
import { writeBoardScope } from "../spec/whiteboard-embed-scope.mjs";
import type { DocumentKind } from "./guards";
import { blockRefOf } from "./document-blocks";
import { useMentionResults } from "./reference-picker/use-mentions";
import { managedEditing } from "./editing/use-managed-editing";
import { folderTrail } from "../shell/palette-model";
import { managedClient, useKnownFolders } from "./store";

const PASTE = new PluginKey("atlas-picture-paste");

export const INSERT_LABELS = {
  catalog: "Catalog",
} as const;

/** `ws/<id>` (with any suffix) → the id; anything else → null. */
const WORKSPACE = /^ws\/([0-9a-f-]{36})(?:$|[@#/])/i;

/**
 * DG-177: what the settings window shows of a reference's target: a catalog entry's label; a
 * workspace part's title, a story's steps or an element's own title; and, for a reference the
 * saved revision does not hold yet, an answer read here that draws it in the preview. DG-195:
 * and where the target lives, and whether a workspace target is a component.
 */
export function useReferenceInfo(
  name: string,
  attributes: DirectiveAttributes,
): ReferenceInfo {
  const saved = useContext(EditorReferencesContext);
  const reference = attributes.ref;
  const entry = useCatalogServiceEntry(
    name === "catalog" ? catalogEntryName(reference) : undefined,
  );
  const resolved =
    saved?.embeds.find(
      (embed) =>
        embed.name === name && embed.reference === reference && embed.target,
    ) ?? null;
  const id =
    name !== "catalog" && reference
      ? WORKSPACE.exec(reference)?.[1]
      : undefined;
  const pick = useMemo<PartPick | null>(
    () =>
      id ? { source: "ws", documentId: id, title: "", kind: "diagram" } : null,
    [id],
  );
  // DG-195: read even when the saved revision resolves it: the header needs its folder.
  const loaded = useLoadedPart(pick);
  const folders = useKnownFolders();
  const fragments = useFragments(
    pick,
    name === "story" ? "step" : name === "element" ? "node" : null,
  );
  const references = useMemo<DocumentReferences | null>(() => {
    if (resolved || !loaded.loaded || !reference || name === "catalog")
      return null;
    const { part, state, kind, title } = loaded.loaded;
    return {
      view: "live",
      documentId: "",
      revisionId: "",
      publicationId: null,
      changedSinceApproval: 0,
      embeds: [
        {
          directive: 0,
          name: name as DocumentReferences["embeds"][number]["name"],
          reference,
          status: state,
          target: {
            documentId: part.documentId,
            kind: kind === "component" ? "component" : "diagram",
            title,
            revisionId: part.revisionId,
            publicationId: part.publicationId,
          },
        },
      ],
      images: [],
    };
  }, [resolved, loaded.loaded, reference, name]);
  if (name === "catalog")
    return entry
      ? {
          label: entry.label,
          title: entry.label,
          location: [
            INSERT_LABELS.catalog,
            ...(entry.folder ?? entry.vendor).split("/").filter(Boolean),
          ],
        }
      : {};
  const label = resolved?.target?.title ?? loaded.loaded?.title;
  const location = loaded.loaded
    ? folderTrail(loaded.loaded.folderId, folders)
    : [];
  const component =
    (resolved?.target?.kind ?? loaded.loaded?.kind) === "component";
  const node =
    name === "element"
      ? fragments.find((item) => item.value === attributes.node)
      : undefined;
  return {
    ...(label ? { label } : {}),
    ...(name === "element"
      ? node?.title
        ? { title: node.title }
        : {}
      : label
        ? { title: label }
        : {}),
    ...(name === "story" ? { steps: fragments } : {}),
    ...(references ? { references } : {}),
    ...(location.length ? { location } : {}),
    ...(component ? { component } : {}),
  };
}

/**
 * Uploads `file` for `documentId` and places it as an image node at the caret; DG-194: with
 * `replace`, points the picture standing there at it instead, its other attributes kept.
 */
function attachPicture(
  handle: AtlasEditorHandle,
  documentId: string,
  file: File,
  replace: number | null = null,
): void {
  const view = handle.view();
  void attachImage<number, File>({
    file,
    host: {
      mark: () => replace ?? view.state.selection.from,
      place: (pos, _text) => {
        // `_text` is the Markdown the source pane would insert; the node carries the same.
        const match = /^!\[(.*)\]\((asset:[^)]+)\)$/.exec(_text);
        if (!match) return false;
        if (replace !== null) {
          const tr = replacePictureSource(view.state, pos, match[2]!);
          if (!tr) return false;
          view.dispatch(tr.scrollIntoView());
          return true;
        }
        try {
          const node = handle.action((ctx) =>
            imageSchema.type(ctx).create({ src: match[2], alt: match[1] }),
          );
          const at = Math.min(pos, view.state.doc.content.size);
          view.dispatch(view.state.tr.insert(at, node).scrollIntoView());
          return true;
        } catch {
          return false;
        }
      },
      release: () => {},
    },
    editing: managedEditing(),
    upload: (chosen) => uploadForDocument(managedClient(), documentId, chosen),
    stillCurrent: () => {
      try {
        return handle.view() === view;
      } catch {
        return false;
      }
    },
    fail: (error) =>
      toast.error(IMAGE_LABELS.failed, {
        description: imageFailureMessage(error),
      }),
  });
}

/**
 * The hooks, the plugin and the dialogs for one document: `hooks` go to the editor, `plugins`
 * too (the paste path), and `dialogs` are drawn once beside it.
 */
export function useVisualInserts(
  documentId: string | null,
  readOnly: boolean,
  /** DG-555: the document's folder, where Insert › Chart saves a new chart. */
  folderId: string | null = null,
  /** DG-574: a document or story owns the charts made in it. */
  kind?: DocumentKind,
): {
  hooks: VisualEditorHooks;
  plugins: MilkdownPlugin[];
  onReady: (handle: AtlasEditorHandle | null) => void;
  dialogs: ReactNode;
} {
  const input = useRef<HTMLInputElement>(null);
  // The editor a chosen file goes to, and (DG-194) the picture it replaces, if any.
  const pending = useRef<{
    handle: AtlasEditorHandle;
    replace: number | null;
  } | null>(null);
  // The mounted editor, for the paste path (`onReady` keeps it current).
  const current = useRef<AtlasEditorHandle | null>(null);
  const [picker, setPicker] = useState<{
    handle: AtlasEditorHandle;
    inserted?: () => void;
  } | null>(null);
  // DG-165: the block insert, opened for one editor.
  const [blockPicker, setBlockPicker] = useState<AtlasEditorHandle | null>(
    null,
  );
  // DG-555: Insert › Chart, opened for one editor.
  const [chartInsert, setChartInsert] = useState<AtlasEditorHandle | null>(
    null,
  );
  // DG-540: Edit reference… on a placed board, opened for that placement.
  const [boardEdit, setBoardEdit] = useState<WhiteboardEdit | null>(null);
  const ownsCharts = mayOwnCharts(kind);
  const live = useRef({ documentId, readOnly });
  live.current = { documentId, readOnly };

  const hooks = useMemo<VisualEditorHooks>(
    () => ({
      insertPicture: (handle) => {
        pending.current = { handle, replace: null };
        input.current?.click();
      },
      replacePicture: (handle, pos) => {
        pending.current = { handle, replace: pos };
        input.current?.click();
      },
      insertReference: (handle, inserted) =>
        afterMenusClose(() => setPicker({ handle, inserted })),
      insertBlock: (handle) => afterMenusClose(() => setBlockPicker(handle)),
      insertChart: (handle) => afterMenusClose(() => setChartInsert(handle)),
      // DG-195: the settings window's Replace step: the picker's list and preview, in place.
      ReferenceList: function ReferenceList({ onChoice }: ReferenceListProps) {
        return (
          <ReferencePickerPanel
            selfId={live.current.documentId}
            onChoice={onChoice}
          />
        );
      },
      useReferenceInfo,
      // DG-574: a placed chart's Make a local copy, or Move to library for a chart of its own.
      // DG-540: a placed board's Open whiteboard and Edit reference….
      BlockMenuItem: function BlockMenuItem(props: BlockMenuItemProps) {
        const parentId = live.current.documentId;
        if (props.name === "whiteboard")
          return (
            <PlacedWhiteboardMenuItems
              {...props}
              onEdit={(edit) => afterMenusClose(() => setBoardEdit(edit))}
            />
          );
        return props.name === "chart-asset" && parentId ? (
          <PlacedChartMenuItem {...props} parentId={parentId} />
        ) : null;
      },
      // DG-191: the `@` menu lists from the picker's reads and inserts through its insert path
      // (the document itself is never offered).
      mentions: {
        useMentions: (query) =>
          useMentionResults(query, live.current.documentId),
        insert: insertDirective,
      },
    }),
    [],
  );

  const plugins = useMemo<MilkdownPlugin[]>(
    () =>
      [
        $prose(
          () =>
            new Plugin({
              key: PASTE,
              props: {
                handlePaste: (view, event) => {
                  const { documentId: id, readOnly: held } = live.current;
                  if (held || !id) return false;
                  const decision = decidePaste<File>(
                    event.clipboardData?.files ?? null,
                    event.clipboardData?.getData("text/plain") ?? "",
                  );
                  if (decision.kind === "several") {
                    toast.error(IMAGE_LABELS.several);
                    return true;
                  }
                  if (decision.kind !== "one") return false;
                  event.preventDefault();
                  const handle = current.current;
                  if (handle && handle.view() === view)
                    attachPicture(handle, id, decision.file);
                  return true;
                },
              },
            }),
        ),
      ].flat() as MilkdownPlugin[],
    [],
  );

  const choose = useCallback((file: File) => {
    const chosen = pending.current;
    pending.current = null;
    const id = live.current.documentId;
    if (!chosen || !id) {
      toast.error(IMAGE_LABELS.failed, {
        description: IMAGE_LABELS.unavailable,
      });
      return;
    }
    if (!isAssetContentType(file.type)) {
      toast.error(IMAGE_LABELS.type);
      return;
    }
    attachPicture(chosen.handle, id, file, chosen.replace);
  }, []);

  const dialogs = (
    <>
      <input
        ref={input}
        type="file"
        accept={ASSET_ACCEPT}
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-slot="visual-picture-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) choose(file);
        }}
      />
      <ReferencePickerDialog
        open={picker !== null}
        selfId={documentId}
        onClose={() => setPicker(null)}
        onInsert={(spec) => {
          if (!picker) return;
          insertDirective(picker.handle, spec);
          picker.inserted?.();
        }}
        {...(folderId && ownsCharts
          ? {
              onNewChart: () => {
                const handle = picker?.handle;
                setPicker(null);
                if (handle) afterMenusClose(() => setChartInsert(handle));
              },
            }
          : {})}
      />
      {boardEdit ? (
        <ReferencePickerDialog
          open
          selfId={documentId}
          onClose={() => setBoardEdit(null)}
          edit={{
            pick: {
              source: "ws",
              documentId: boardEdit.documentId,
              title: "",
              kind: "whiteboard",
            },
            form: boardEdit.scope
              ? { form: "whiteboard", scope: boardEdit.scope }
              : { form: "whiteboard" },
            onSave: (form) => {
              if (form.form !== "whiteboard") return;
              const view = boardEdit.handle.view();
              const tr = replaceWhiteboardScope(
                view.state,
                boardEdit.pos,
                boardEdit.reference,
                writeBoardScope(form.scope),
              );
              if (tr) view.dispatch(tr);
            },
          }}
        />
      ) : null}
      {documentId ? (
        <BlockInsertDialog
          documentId={documentId}
          open={blockPicker !== null}
          onClose={() => setBlockPicker(null)}
          onInsert={(blockId) => {
            if (!blockPicker) return;
            insertDirective(blockPicker, {
              name: "block",
              attributes: { ref: blockRefOf(blockId) },
            });
          }}
        />
      ) : null}
      {folderId ? (
        <ChartInsertDialog
          open={chartInsert !== null}
          folderId={folderId}
          parentId={ownsCharts ? documentId : null}
          onClose={() => setChartInsert(null)}
          onCreated={(id) => {
            if (chartInsert)
              insertDirective(chartInsert, chartAssetDirective(id));
          }}
        />
      ) : null}
    </>
  );
  const onReady = useCallback((handle: AtlasEditorHandle | null) => {
    current.current = handle;
  }, []);
  return { hooks, plugins, onReady, dialogs };
}
