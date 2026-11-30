import { useEffect, useRef, useState } from "react";
import { Info } from "lucide-react";
import {
  Button,
  Dialog,
  IconButton,
  StatePanel,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { DocumentationMarkdown } from "./documentation-markdown";
/** A catalog entry's documentation (DG-113 slice 7b removed the local workspace file's). */
export interface DocumentationTarget {
  kind: "catalog";
  id: string;
}
export interface DocumentationActionProps {
  title: string;
  documentation?: string;
  /** Indexed presence permits a lazy read without loading Markdown for every card. */
  hasDocumentation?: boolean;
  target?: DocumentationTarget;
}
/** Read-only reader shared by cards and the canvas; its lookup leaf is replaced offline. */
export function DocumentationReaderAction({
  title,
  documentation,
  hasDocumentation = Boolean(documentation?.trim()),
  target,
}: DocumentationActionProps) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [content, setContent] = useState(documentation ?? "");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const kind = target?.kind,
    id = target?.id;
  useEffect(() => {
    if (!open) return;
    if (!kind || !id) {
      setContent(documentation ?? "");
      setLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void import("./documentation-source")
      .then(({ readDocumentation }) => readDocumentation({ kind, id }))
      .then((text) => {
        if (!cancelled) setContent(text);
      })
      .catch((reason: unknown) => {
        if (!cancelled)
          setError(
            reason instanceof Error
              ? reason.message
              : "The documentation could not be loaded.",
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, kind, id, documentation, attempt]);
  // An index refresh can temporarily make availability unknown. Keep an open
  // reader alive while hiding its trigger until the refreshed index is ready.
  if (!hasDocumentation && !open) return null;
  return (
    <>
      <IconButton
        ref={trigger}
        variant="ghost"
        size="icon-sm"
        className={`relative z-10 shrink-0 rounded-full${hasDocumentation ? "" : " hidden"}`}
        icon={<Info aria-hidden="true" />}
        label={`Read documentation for ${title}`}
        aria-haspopup="dialog"
        data-slot="documentation-read-action"
        data-diagram-export="exclude"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setLoading(Boolean(target));
          setError(null);
          setContent(documentation ?? "");
          setOpen(true);
        }}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogShell
          variant="read-only"
          size="lg"
          data-slot="documentation-reader-dialog"
          title={title}
          description="Documentation"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <div aria-busy={loading}>
            {loading ? (
              <StatePanel kind="loading" title="Loading documentation…" />
            ) : error ? (
              <StatePanel
                kind="error"
                title="Documentation unavailable"
                description={error}
                actions={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setAttempt((value) => value + 1)}
                  >
                    Retry
                  </Button>
                }
              />
            ) : content.trim() ? (
              <DocumentationMarkdown text={content} />
            ) : (
              <StatePanel
                kind="empty"
                title="No documentation yet"
                description="This item does not have additional documentation."
              />
            )}
          </div>
        </DialogShell>
      </Dialog>
    </>
  );
}
