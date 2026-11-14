/**
 * A multi-line snippet with its own named copy button. It wraps instead of scrolling, so a long
 * command or JSON block always fits the Settings pane; when the clipboard is unavailable it
 * selects its own text, so a manual copy takes one keystroke (the same fallback the local
 * "Connect an LLM" snippets use).
 */
import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { Button, Text, useCopyToClipboard } from "@elabs-ai/components-ui";

export const COPY_LABELS = {
  copied: "Copied",
  selectFallback: "Selected. Press Ctrl+C or ⌘C to copy.",
} as const;

const SELECT_FALLBACK_TIMEOUT_MS = 4000;

export function CopySnippet({
  text,
  copyLabel,
}: {
  text: string;
  copyLabel: string;
}) {
  const { copied, copy } = useCopyToClipboard();
  const textRef = useRef<HTMLParagraphElement>(null);
  const [selectedManually, setSelectedManually] = useState(false);
  useEffect(() => {
    if (!selectedManually) return;
    const timer = window.setTimeout(
      () => setSelectedManually(false),
      SELECT_FALLBACK_TIMEOUT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [selectedManually]);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2 rounded-md border border-input bg-card p-3 shadow-xs">
        <Text
          ref={textRef}
          variant="code"
          as="div"
          translate="no"
          className="min-w-0 flex-1 whitespace-pre-wrap break-words"
        >
          {text}
        </Text>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={copyLabel}
          onClick={() =>
            void copy(text).then((ok) => {
              setSelectedManually(!ok);
              if (!ok && textRef.current)
                window.getSelection()?.selectAllChildren(textRef.current);
            })
          }
        >
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        </Button>
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {copied
          ? COPY_LABELS.copied
          : selectedManually
            ? COPY_LABELS.selectFallback
            : ""}
      </span>
    </div>
  );
}
