/**
 * The published editor loads Monaco in an effect without reporting an import failure. Check
 * that engine before mounting it so a missing deployment chunk cannot leave a blank pane.
 * Text remains in the owning document store through loading, retries and plain-text fallback.
 */
import { useEffect, useState } from "react";
import { CodeEditor, type CodeEditorProps } from "@elabs-ai/components-editor";
import { Button, StatePanel, Textarea } from "@elabs-ai/components-ui";

const loadEngine = () => import("monaco-editor");

export interface RecoverableCodeEditorProps extends CodeEditorProps {
  /** The browser engine loader; replaced by an explicit rejection in recovery tests. */
  loadEngine?: () => Promise<unknown>;
}

export function RecoverableCodeEditor({
  loadEngine: load = loadEngine,
  ...props
}: RecoverableCodeEditorProps) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const [plain, setPlain] = useState(false);
  useEffect(() => {
    let current = true;
    setState("loading");
    Promise.resolve()
      .then(load)
      .then(
        () => current && setState("ready"),
        () => current && setState("failed"),
      );
    return () => {
      current = false;
    };
  }, [load, attempt]);

  if (plain)
    return (
      <div className="flex h-full min-h-0 flex-col gap-2 p-2">
        <p className="text-meta text-muted-foreground">
          Plain-text editing. Syntax help is unavailable.
        </p>
        <Textarea
          data-slot="source-editor-plain-text"
          className="min-h-0 flex-1 resize-none font-mono"
          value={props.value ?? props.defaultValue ?? ""}
          onChange={(event) => props.onChange?.(event.target.value)}
          readOnly={props.readOnly}
          aria-label={props.ariaLabel ?? "Source"}
          aria-invalid={props.ariaInvalid}
          aria-describedby={props.ariaDescribedBy}
          spellCheck={false}
        />
      </div>
    );
  if (state === "ready") return <CodeEditor {...props} />;
  return (
    <div
      data-slot="source-editor-unavailable"
      className="flex h-full min-h-0 items-center justify-center p-4"
    >
      <StatePanel
        kind={state === "loading" ? "loading" : "error"}
        title={
          state === "loading"
            ? "Loading source editor…"
            : "Source editor could not load"
        }
        description={
          state === "failed"
            ? "Your document text is still available. Retry or use the plain-text editor."
            : undefined
        }
        actions={
          state === "failed" ? (
            <>
              <Button onClick={() => setAttempt((n) => n + 1)}>
                Retry source editor
              </Button>
              <Button variant="outline" onClick={() => setPlain(true)}>
                Use plain text
              </Button>
            </>
          ) : undefined
        }
      />
    </div>
  );
}

export default RecoverableCodeEditor;
