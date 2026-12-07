/**
 * DG-158: the visual editor's pane of the document workspace, loaded on demand
 * (`markdown-document-workspace.tsx`). See `VisualPane`.
 *
 * DG-193: the pane holds the Block panel (the block handle's Edit opens it,
 * `document-editor/block-host.ts`) and draws it into the workspace's dock at its right edge
 * (`document-editor/block-panel-dock.tsx`); a phone has no dock and the panel covers the
 * editor. It gives the handle's Copy anchor link this document's address.
 */
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { useIsMobile } from "@elabs-ai/components-ui";
import {
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { directiveSpecOf } from "../../server/managed/document-references.mjs";
import {
  addCommentOn,
  documentCommentsPlugin,
  DocumentCommentOverlay,
} from "../comments/document-comments";
import { blockHostPlugin } from "../document-editor/block-host";
import { BlockPanel } from "../document-editor/block-panel";
import { useBlockPanelDock } from "../document-editor/block-panel-dock";
import { joinBody, splitBody } from "../document-editor/engine/body";
import { useEditorPreferences } from "../document-editor/editor-mode-store";
import { EditorReferencesContext } from "../document-editor/references-context";
import { VisualEditor } from "../document-editor/visual-editor";
import { copyDocumentLink } from "./copy-document-link";
import { markdownTextActions } from "./editing/use-managed-editing";
import { documentAssetUrl } from "./document-assets";
import { DocumentHeaderFields } from "./document-header";
import { DocumentPropertiesDialog } from "./document-properties-dialog";
import { useShownManagedDocument } from "./document-store";
import {
  PreviewReferencesContext,
  sourceFieldsProps,
  useMarkdownLoadCount,
  useMarkdownText,
} from "./markdown-document-workspace";
import { useVisualInserts } from "./visual-editor-inserts";

/** An image's written source as the browser fetches it: an `asset:` id through the content route. */
function resolveAssetSrc(src: string): string {
  if (!src.startsWith("asset:")) return src;
  try {
    return documentAssetUrl(src.slice("asset:".length));
  } catch {
    return src;
  }
}

/** The Block panel in the workspace's dock, or in place when there is none. */
const docked = (panel: ReactNode, dock: HTMLElement | null) =>
  dock ? createPortal(panel, dock) : panel;

/** The grammar's keys of a whitepaper block (the Block panel's fields). */
const blockKeys = (name: string): readonly string[] =>
  directiveSpecOf(name)?.keys ?? [];

/**
 * DG-158: the visual editor over the document's body. The front matter stays as the source
 * pane left it (`splitBody`) and comes back around every edit (`joinBody`); the fields panel
 * is the source pane's, so a person sees the same things in both. The problems are listed by the
 * top bar's Done button in both. GitHub #21: the header the reader draws from the front matter
 * (eyebrow, title, subtitle) stands above the body, typed in place (`DocumentHeaderFields`).
 */
export function VisualPane({
  path,
  readOnly,
}: {
  path: string;
  readOnly: boolean;
}) {
  const text = useMarkdownText();
  const loadCount = useMarkdownLoadCount();
  const { presentation } = useEditorPreferences();
  const shown = useShownManagedDocument(path);
  const { references } = useContext(PreviewReferencesContext);
  const { head, body } = useMemo(() => splitBody(text), [text]);
  const headRef = useRef(head);
  headRef.current = head;
  const inserts = useVisualInserts(
    shown?.document.id ?? null,
    readOnly,
    shown?.document.folderId ?? null,
    shown?.document.kind,
  );
  const onChange = useCallback((next: string) => {
    markdownTextActions.setText(joinBody(headRef.current, next));
  }, []);
  const phone = useIsMobile();
  const dock = useBlockPanelDock();
  // DG-193: the editor's view, and its state at each change, for the Block panel.
  const [editor, setEditor] = useState<{
    view: EditorView;
    state: EditorView["state"];
  } | null>(null);
  const documentRef = useRef(shown?.document ?? null);
  documentRef.current = shown?.document ?? null;
  // DG-208: a Markdown document takes comments in its visual editor (marks, chips, entry points).
  const commentable = shown?.document.kind === "doc";
  const hooks = useMemo(
    () =>
      commentable
        ? { ...inserts.hooks, addComment: addCommentOn }
        : inserts.hooks,
    [commentable, inserts.hooks],
  );
  const plugins = useMemo<MilkdownPlugin[]>(
    () => [
      ...inserts.plugins,
      // Always present (the engine reads its plugins once, maybe before the document is
      // known); it starts nothing while the page has no comments host.
      documentCommentsPlugin(),
      $prose(() =>
        blockHostPlugin({
          copyAnchor: (id) => {
            const document = documentRef.current;
            if (document) void copyDocumentLink(document, id);
          },
          onState: (view) =>
            setEditor(view ? { view, state: view.state } : null),
        }),
      ),
    ],
    [inserts.plugins],
  );
  return (
    <EditorReferencesContext.Provider value={references}>
      <div
        data-slot="markdown-visual"
        className="flex h-full min-h-0 flex-col bg-background"
      >
        <div className="relative flex min-h-0 flex-1">
          <VisualEditor
            editorKey={loadCount}
            value={body}
            onChange={onChange}
            readOnly={readOnly}
            presentation={presentation}
            hooks={hooks}
            plugins={plugins}
            onReady={inserts.onReady}
            resolveImageSrc={resolveAssetSrc}
            className="min-h-0 min-w-0 flex-1"
            overlay={commentable ? <DocumentCommentOverlay /> : undefined}
            header={
              <DocumentHeaderFields
                text={text}
                name={shown?.document.title ?? ""}
                readOnly={readOnly}
                onChange={markdownTextActions.setText}
              />
            }
          />
          {editor && !readOnly
            ? docked(
                <BlockPanel
                  view={editor.view}
                  state={editor.state}
                  keys={blockKeys}
                  overlay={phone}
                />,
                phone ? null : dock,
              )
            : null}
        </div>
        {inserts.dialogs}
        <DocumentPropertiesDialog {...sourceFieldsProps(text, readOnly)} />
      </div>
    </EditorReferencesContext.Provider>
  );
}
