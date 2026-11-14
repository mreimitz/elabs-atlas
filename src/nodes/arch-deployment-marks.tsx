import { cn } from "@elabs-ai/components-ui";
import { replicaLabel } from "./arch-deployment";

/**
 * DG-236 — the drawing of `artifacts` and `replicas` (sizes and positions: arch-deployment.ts).
 * Token colours only, so both themes and the viewer/export (which draw these same nodes)
 * agree. Chips stack 8 px apart (`gap-2`, `h-6`); the badge hangs 8 px off the top-right
 * corner of the node box (`-end-2 -top-2`), clear of the mark and the title.
 */

export function ArtifactChips({
  artifacts,
  className,
}: {
  artifacts?: { name: string; version: string }[];
  className?: string;
}) {
  if (!artifacts?.length) return null;
  return (
    <ul
      aria-label="Artifacts"
      className={cn("m-0 flex w-full list-none flex-col gap-2 p-0", className)}
      data-slot="arch-node-artifacts"
    >
      {artifacts.map((artifact, i) => (
        <li
          key={`${artifact.name}@${artifact.version}#${i}`}
          className="flex h-6 w-full min-w-0 items-center gap-2 rounded-md border border-border bg-surface-muted px-2 text-meta"
          data-slot="arch-node-artifact"
        >
          <span className="min-w-0 flex-1 truncate text-start text-foreground">
            {artifact.name}
          </span>
          <span className="shrink-0 font-mono text-muted-foreground">
            {artifact.version}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ReplicaBadge({ replicas }: { replicas?: number }) {
  if (replicas === undefined) return null;
  return (
    <span
      className="absolute -end-2 -top-2 inline-flex h-5 items-center rounded-full border border-border-strong bg-card px-1.5 font-mono text-meta font-medium text-foreground shadow-xs"
      data-slot="arch-node-replicas"
    >
      <span aria-hidden="true">{replicaLabel(replicas)}</span>
      <span className="sr-only">
        {replicas === 1 ? "1 replica" : `${replicas} replicas`}
      </span>
    </span>
  );
}
