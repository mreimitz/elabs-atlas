/** Embedded authoring leaf; the safe Viewer never mounts an editing engine. */
import {
  BRAND_SLASH_COMMANDS,
  MarkdownWorkspace,
  type MarkdownWorkspaceHandle,
} from "@elabs-ai/components-editor/markdown";
import { CodeEditor, type MonacoCodeEditor } from "@elabs-ai/components-editor";
import { Button, StatePanel, Text } from "@elabs-ai/components-ui";
import {
  Component,
  forwardRef,
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { DocumentationMarkdown } from "./documentation-markdown";
const basic = BRAND_SLASH_COMMANDS.filter(
  (command) => command.group === "Basic",
);
// The slash menu accepts source snippets; keep its published code-block command.
const sourceCommands = basic
  .filter((command) => command.id === "basic-code")
  .map((command) => ({ ...command, snippet: "```\n\n```\n" }));
export interface DocumentationEditorHandle {
  getText(): string;
}
class EditorBoundary extends Component<
  {
    children: ReactNode;
    onUseSource: () => void;
  },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex flex-col gap-4 p-4">
        <StatePanel
          kind="error"
          title="The text editor could not load"
          description="Your document is kept. Reload the app to retry the editor, or continue in Markdown source."
        />
        <div className="flex gap-2">
          <Button variant="outline" onClick={this.props.onUseSource}>
            Use source editor
          </Button>
          <Button onClick={() => window.location.reload()}>Reload app</Button>
        </div>
      </div>
    );
  }
}
const DocumentationEditor = forwardRef<
  DocumentationEditorHandle,
  {
    value: string;
    onChange: (value: string) => void;
    onInput?: () => void;
    readOnly?: boolean;
    mode: "editor" | "viewer";
    toolbarActions: ReactNode;
  }
>(function DocumentationEditor(
  { value, onChange, onInput, readOnly = false, mode, toolbarActions },
  ref,
) {
  const [source, setSource] = useState(false);
  const workspace = useRef<MarkdownWorkspaceHandle | null>(null);
  const configuredEditor = useRef<MonacoCodeEditor | null>(null);
  const mountWorkspace = useCallback(
    (handle: MarkdownWorkspaceHandle | null) => {
      workspace.current = handle;
      // Keep the existing textarea input path used throughout Atlas's Monaco editors.
      // The workspace refreshes its handle on each edit; configure each engine once.
      const editor = handle?.getEditor();
      if (editor && editor !== configuredEditor.current) {
        configuredEditor.current = editor;
        editor.updateOptions({
          editContext: false,
          ariaLabel: "Documentation text",
          // Markdown has no document-highlight provider; match the YAML editor's
          // disposal-safe setting when switching between editor and viewer.
          occurrencesHighlight: "off",
        });
      }
    },
    [],
  );
  const sourceEditor = useRef<MonacoCodeEditor | null>(null);
  const latest = useRef(value);
  const edited = useRef(false);
  latest.current = value;
  const getText = useCallback(() => {
    // Opening and viewing documentation must not normalize the authored Markdown.
    if (!edited.current) return latest.current;
    try {
      return source
        ? (sourceEditor.current?.getValue() ?? latest.current)
        : (workspace.current?.getText() ?? latest.current);
    } catch {
      return latest.current;
    }
  }, [source]);
  useImperativeHandle(ref, () => ({ getText }), [getText]);
  return (
    <div
      data-slot="documentation-workspace"
      className="flex h-full min-h-0 flex-col"
    >
      {mode === "viewer" || readOnly ? (
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain p-4">
          {value.trim() ? (
            <DocumentationMarkdown text={value} />
          ) : (
            <StatePanel
              kind="empty"
              title="No documentation yet"
              description="Use the editor to describe the purpose, decisions and setup."
            />
          )}
        </div>
      ) : (
        <div
          className="min-h-0 flex-1"
          onInputCapture={() => {
            edited.current = true;
            onInput?.();
          }}
          onPasteCapture={() => {
            edited.current = true;
          }}
          onCutCapture={() => {
            edited.current = true;
          }}
          onKeyDownCapture={(event) => {
            if (
              (!event.metaKey &&
                !event.ctrlKey &&
                (event.key.length === 1 ||
                  ["Enter", "Backspace", "Delete"].includes(event.key))) ||
              ((event.metaKey || event.ctrlKey) &&
                ["b", "i", "k", "z", "y"].includes(event.key.toLowerCase()))
            )
              edited.current = true;
          }}
        >
          {source ? (
            <div className="flex h-full min-h-0 flex-col">
              <div className="flex h-header shrink-0 items-center justify-start border-b border-border bg-surface px-3">
                {toolbarActions}
              </div>
              <CodeEditor
                language="markdown"
                value={value}
                onChange={(markdown) => {
                  if (markdown !== value) edited.current = true;
                  onChange(markdown);
                }}
                ariaLabel="Documentation Markdown source"
                options={{ wordWrap: "on", editContext: false }}
                onMount={(editor) => {
                  sourceEditor.current = editor;
                }}
              />
            </div>
          ) : (
            <EditorBoundary onUseSource={() => setSource(true)}>
              {/* Maintainer 2026-10-03: the YAML / Documentation switch leads the toolbar row, as
                  it does over the YAML editor. P4: library gap — MarkdownWorkspace renders
                  `toolbarActions` only in its trailing slot and its Insert menu cannot be turned
                  off. The switch is a sibling placed in the row's first cell (DOM order, so
                  focus order, matches what shows), the workspace root is `display: contents`
                  so its toolbar fills the second cell, and the Insert button and the separator
                  before it are hidden. Every row is the top bar's height (`h-header`). */}
              <div
                role="group"
                aria-label="Documentation Markdown editor"
                className="relative grid h-full min-h-0 grid-cols-[auto_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]"
              >
                <div className="flex h-header items-center border-b border-border bg-surface pl-3 pr-1">
                  {toolbarActions}
                </div>
                <MarkdownWorkspace
                  ref={mountWorkspace}
                  mode="source"
                  modeSwitch={false}
                  focusWriting={false}
                  value={value}
                  onChange={(markdown) => {
                    if (markdown !== value) edited.current = true;
                    onChange(markdown);
                  }}
                  slashMenu={{ commands: sourceCommands }}
                  className="contents [&>:not([role=toolbar])]:col-span-2 [&_[role=toolbar]]:h-header [&_[role=toolbar]]:overflow-x-auto [&_[role=toolbar]>*]:shrink-0 [&_[role=toolbar]>[data-slot=separator]:has(+button[aria-label^=Insert])]:hidden [&_[role=toolbar]>button[aria-label^=Insert]]:hidden"
                />
                {!value.trim() ? (
                  <Text
                    aria-hidden="true"
                    tone="muted"
                    className="pointer-events-none absolute left-16 top-14 text-code"
                  >
                    Start writing documentation…
                  </Text>
                ) : null}
              </div>
            </EditorBoundary>
          )}
        </div>
      )}
    </div>
  );
});
export default DocumentationEditor;
