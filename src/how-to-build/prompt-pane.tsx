import {
  PromptInput,
  PromptInputBody,
  PromptInputButton,
  PromptInputFooter,
  PromptInputTextarea,
  PromptInputTools,
} from "@elabs-ai/components-ai";
import { Check, Copy, Sparkles } from "lucide-react";
import { useId, useRef, useState } from "react";

const LABELS = {
  heading: "Prompt for your agent",
  copy: "Copy prompt",
  copied: "Copied. Paste into your Atlas agent.",
  paste: "Copy and paste into your Atlas agent.",
  manual: "Clipboard unavailable. Copy the selected text.",
} as const;

export function GuidePrompt({ text }: { text: string }) {
  const headingId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const [result, setResult] = useState<"copied" | "manual" | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setResult("copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      setResult("manual");
    }
  }
  return (
    <aside
      aria-labelledby={headingId}
      className="min-w-0 rounded-xl border bg-card p-1.5 shadow-sm"
    >
      {/* Keep the default Composer frame and well around the read-only recipe. */}
      <div className="flex items-center gap-1.5 px-3 py-1.5 text-meta text-muted-foreground">
        <Sparkles className="size-3.5" aria-hidden="true" />
        <h3 id={headingId}>{LABELS.heading}</h3>
      </div>
      <PromptInput
        surfaceClassName="rounded-t-none rounded-b-lg"
        onSubmit={() => {}}
      >
        <PromptInputBody>
          <PromptInputTextarea
            ref={field}
            aria-labelledby={headingId}
            readOnly
            value={text}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.preventDefault();
            }}
          />
        </PromptInputBody>
        <PromptInputFooter>
          <PromptInputTools className="flex-wrap gap-y-1">
            <span className="text-meta text-muted-foreground" role="status">
              {result === "manual"
                ? LABELS.manual
                : result === "copied"
                  ? LABELS.copied
                  : LABELS.paste}
            </span>
          </PromptInputTools>
          <div className="flex shrink-0 items-center gap-1">
            <PromptInputButton
              variant="default"
              size="icon-sm"
              className="rounded-full"
              tooltip={LABELS.copy}
              onClick={() => void copy()}
            >
              {result === "copied" ? (
                <Check className="size-4" aria-hidden="true" />
              ) : (
                <Copy className="size-4" aria-hidden="true" />
              )}
            </PromptInputButton>
          </div>
        </PromptInputFooter>
      </PromptInput>
    </aside>
  );
}
