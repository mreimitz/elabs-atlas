/**
 * The heading and row of a problem list, shared by the Done button's list
 * (`edit-problems.tsx`) and the story editor's Validation tab (DG-225). A leaf module: it imports
 * no store, so the story editor can use it without the diagram editor's state.
 */
import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Button, cn, StatusBadge, Text } from "@elabs-ai/components-ui";
import { IssueMessage, SEVERITY_STATUS } from "../panes/issues-panel";

/** A problem list's heading: its title and, when there are any, the counts. */
export function ProblemsHeading({
  heading,
  summary,
}: {
  heading: string;
  summary: string;
}) {
  return (
    <Text
      as="div"
      variant="caption"
      tone="muted"
      className="border-b px-3 py-2"
    >
      {heading}
      {summary ? ` · ${summary}` : null}
    </Text>
  );
}

/**
 * One problem of a list: its severity, message and place, as a button that chooses it. Shared by
 * the Done button's list and the story editor's Validation tab (DG-225), which marks the chosen
 * entry (`current`) and puts its fix under the row (`children`).
 */
export function ProblemRow({
  severity,
  message,
  place,
  current,
  onChoose,
  children,
  ...item
}: {
  severity: keyof typeof SEVERITY_STATUS;
  message: string;
  /** Where the problem is, such as "Line 3, column 5"; nothing when null or empty. */
  place?: string | null;
  /** True when the row is the chosen one; undefined for a list that marks no choice. */
  current?: boolean;
  onChoose: () => void;
  /** Shown under the row, inside its list item. */
  children?: ReactNode;
} & Omit<ComponentPropsWithoutRef<"li">, "children">) {
  return (
    <li {...item}>
      <Button
        variant="ghost"
        size="sm"
        aria-current={current ? "true" : undefined}
        className={cn(
          "h-auto w-full min-w-0 flex-wrap items-baseline justify-start gap-x-2 gap-y-0.5 rounded-none px-3 py-1.5 text-start",
          current !== undefined &&
            "border-s-2 border-transparent aria-[current=true]:border-ring aria-[current=true]:bg-muted",
        )}
        onClick={onChoose}
      >
        <StatusBadge status={SEVERITY_STATUS[severity]} size="sm" />
        <span className="line-clamp-3 min-w-0 flex-1 basis-40 break-words whitespace-normal">
          <IssueMessage message={message} />
        </span>
        {place ? (
          <span className="shrink-0 text-meta text-muted-foreground tabular-nums">
            {place}
          </span>
        ) : null}
      </Button>
      {children}
    </li>
  );
}
