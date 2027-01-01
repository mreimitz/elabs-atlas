/**
 * DG-610: the text a redraw proposal would publish, for the approver to read before approving:
 * what differs first, then the text itself, both in the review's own scrolling column.
 */
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { StatePanel, Text } from "@elabs-ai/components-ui";
import { exactDiffTexts } from "../managed/exact-diff";
import { isMarkdownDiff } from "../managed/markdown-source";
import { YamlDiff } from "../managed/yaml-diff";
import { redrawWaiting } from "./decision-block";
import { REDRAW_LABELS } from "./reviews-model";
import { publishedText, type MergeRead } from "./use-proposal-merge";

const TEXT = "font-mono text-meta break-words whitespace-pre-wrap";

export function RedrawnText({
  read,
  problem,
  retried,
}: {
  read: MergeRead;
  /** The review's error panel, standing where a text that could not be read would. */
  problem: ReactNode;
  /** The person asked for the read again: the heading takes the focus the button had. */
  retried: boolean;
}) {
  // The decision block says what Approve waits for and why a redraw is unavailable.
  const shown = read.status === "ready" ? publishedText(read.merge) : null;
  const diff = shown?.diff ?? null;
  const texts = useMemo(
    () => (diff === null ? null : exactDiffTexts(diff)),
    [diff],
  );
  // One heading through loading, failure and text, so that focus on it stays.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Only focus the button dropped: never taken from another control.
    if (
      retried &&
      read.status === "loading" &&
      document.activeElement === document.body
    )
      heading.current?.focus();
  }, [retried, read.status]);
  // A retry that ends without a text keeps the heading it gave the focus to, with the reason.
  if (read.status === "ready" && !shown && !retried) return null;
  const merged = read.status === "ready" && read.merge.status === "merged";
  const differs = merged
    ? REDRAW_LABELS.differsMergedEditor
    : REDRAW_LABELS.differsEditor;
  return (
    <section
      data-slot={
        shown
          ? "reviews-redrawn"
          : read.status === "failed"
            ? "reviews-redrawn-failed"
            : "reviews-redrawn-pending"
      }
      aria-label={REDRAW_LABELS.heading}
      className="flex min-w-0 flex-col gap-2"
    >
      <h3 ref={heading} tabIndex={-1} className="text-meta font-medium">
        {REDRAW_LABELS.heading}
      </h3>
      {read.status === "loading" ? (
        <StatePanel kind="loading" title={REDRAW_LABELS.reading} />
      ) : read.status === "failed" ? (
        problem
      ) : !shown ? (
        <Text variant="meta" tone="muted">
          {redrawWaiting(read)}
        </Text>
      ) : (
        <>
          {diff === "" ? (
            <Text variant="meta" tone="muted">
              {REDRAW_LABELS.identical}
            </Text>
          ) : texts ? (
            <div className="overflow-hidden rounded-md border border-border">
              <YamlDiff
                before={texts.before}
                after={texts.after}
                label={differs}
                language={isMarkdownDiff(diff ?? "") ? "markdown" : "yaml"}
              />
            </div>
          ) : diff === null ? null : (
            <pre aria-label={differs} className={TEXT}>
              {diff}
            </pre>
          )}
          <h4 className="text-meta font-medium">{REDRAW_LABELS.textHeading}</h4>
          <pre
            data-slot="reviews-redrawn-text"
            className={`rounded-md border border-border bg-muted p-3 ${TEXT}`}
          >
            {shown.yaml}
          </pre>
        </>
      )}
    </section>
  );
}
