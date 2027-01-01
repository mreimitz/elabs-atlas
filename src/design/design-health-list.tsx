/**
 * DG-607: the design system's health list, drawn by the overview's Health block and by the Usage
 * and export page alike (one icon and one colour per status, one quiet link per action).
 */
import { cn } from "@elabs-ai/components-ui";
import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";
import type { HealthRow } from "./design-system-model";
import { countsText, useSystemCounts } from "./system-counts";

export function HealthIcon({ status }: { status: HealthRow["status"] }) {
  if (status === "ok")
    return (
      <CircleCheck
        aria-hidden="true"
        className="size-4 shrink-0 text-success-text"
      />
    );
  if (status === "warning")
    return (
      <TriangleAlert
        aria-hidden="true"
        className="size-4 shrink-0 text-warning-text"
      />
    );
  return (
    <CircleAlert
      aria-hidden="true"
      className="size-4 shrink-0 text-destructive"
    />
  );
}

/** What an empty health list says. */
export const HEALTH_EMPTY = "Nothing to check yet.";

export function HealthList({
  rows,
  empty = HEALTH_EMPTY,
}: {
  rows: readonly HealthRow[];
  empty?: string;
}) {
  // DG-625: the checks built on usage (which versions are in use) are not in the list yet.
  const waiting = countsText(useSystemCounts());
  if (rows.length === 0 && !waiting)
    return <p className="text-caption text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col gap-2" data-health="">
      {rows.map((item) => (
        <li
          key={item.id}
          data-health-item={item.id}
          data-status={item.status}
          className="flex items-start gap-2 text-body"
        >
          <HealthIcon status={item.status} />
          <span
            className={cn(
              "min-w-0 flex-1",
              item.status === "warning" && "text-warning-text",
              item.status === "error" && "text-destructive-text",
            )}
          >
            {item.text}
          </span>
          {item.action ? (
            <a
              href={item.action.href}
              className="focus-ring shrink-0 rounded-sm text-caption underline"
            >
              {item.action.label}
            </a>
          ) : null}
        </li>
      ))}
      {waiting ? (
        <li
          data-health-counts=""
          className="text-caption text-muted-foreground"
        >
          {waiting}
        </li>
      ) : null}
    </ul>
  );
}
