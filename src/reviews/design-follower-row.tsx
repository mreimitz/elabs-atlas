/**
 * DG-326: one item a design reaches, as a row: its name, what it says about it, and Open. The
 * notice after publishing and the report before it both list these, and read a name alike.
 */
import type { ReactNode } from "react";
import { Button, cn } from "@elabs-ai/components-ui";
import { toHash } from "../routes/use-hash";
import {
  DESIGN_IMPACT_LABELS as LABELS,
  followerRoute,
} from "./design-impact-model";

export function DesignFollowerRow({
  slot,
  className,
  kind,
  documentId,
  title,
  children,
}: {
  slot: string;
  /** The list's own spacing around the row. */
  className?: string;
  kind: Parameters<typeof followerRoute>[0];
  documentId: string;
  title: string;
  /** The row's badges, shown beside Open. */
  children: ReactNode;
}) {
  const name = title || LABELS.untitled;
  return (
    <li
      data-slot={slot}
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5",
        className,
      )}
    >
      {/* The row's width decides: a name that would be cut takes its own line, badges and Open under it together. */}
      <span className="min-w-0 grow-[999] truncate" title={name}>
        {name}
      </span>
      <span className="flex min-w-0 max-w-full grow items-center justify-end gap-2">
        {children}
        <Button asChild variant="ghost" size="sm" className="shrink-0">
          <a
            href={toHash(followerRoute(kind, documentId))}
            aria-label={LABELS.openItem(name)}
          >
            {LABELS.open}
          </a>
        </Button>
      </span>
    </li>
  );
}
