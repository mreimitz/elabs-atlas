/**
 * DG-137 D7a: the status placeholder of one document embed, and the wording every embed
 * component shares. It shows only the model entry's status and title (`document-embeds.ts`), so a
 * restricted part's placeholder has nothing to show but its status. DG-138 moved it here
 * unchanged from `document-embeds-extension.tsx` (which re-exports it), so the embed components
 * in this folder can use it without an import cycle. DG-258 moved the noted placeholder and the
 * figures' shared wording here for the same reason (`story-figure.tsx` and `diagram-figure.tsx`
 * sit in the largest cycle; a card that imported them joined it).
 */
import type { Ref } from "react";
import { Badge, Text } from "@elabs-ai/components-ui";
import { SurfaceLink } from "../../interaction/surface-link";
import { toHash } from "../../routes/use-hash";
import { managedPath } from "../../state/managed-path";
import { embedDataProps, type EmbedEntry } from "../document-embeds";
import { UpdatedMarker } from "../reader-marks-view";

/** The figures' shared wording (`diagram-figure.tsx` re-exports it). */
export const FIGURE_LABELS = {
  openInAtlas: "Open in Atlas",
  couldNotDraw: "This diagram could not be drawn here.",
  noVisualLens: "This kind of diagram has no visual lens.",
  stepIsTechnical: "A story step is drawn in the technical lens only.",
} as const;

export const DOCUMENT_EMBED_LABELS = {
  published: "Published",
  draft: "Draft — readers will not see this",
  withdrawn: "Withdrawn. Last approved title shown.",
  restricted: "This part is restricted.",
  cycle: "This part includes the document itself, so it is not shown.",
  tooDeep: "Includes nest at most 3 levels, so this part is not shown.",
  overBudget:
    "A document shows at most 60 parts and 2,000,000 bytes, so this part is not shown.",
  catalog: "Catalog reference",
  catalogFollows: "follows the current catalog",
  unresolved: "The status of this part shows after saving, or while loading.",
  changedSinceApproval: "Changed since approval",
  part: "Document part",
  kinds: {
    diagram: "Diagram",
    component: "Component",
    "catalog-entry": "Catalog entry",
    doc: "Document",
    project: "Project",
    product: "Product",
    story: "Story",
    chart: "Chart",
    whiteboard: "Whiteboard",
  },
  names: {
    diagram: "Diagram",
    story: "Story",
    element: "Element",
    catalog: "Catalog",
    include: "Included document",
    project: "Project",
    product: "Product",
    scene: "Story scene",
    section: "Story scenes",
    slide: "Story slide",
    "chart-asset": "Chart",
    whiteboard: "Whiteboard",
  },
  currentParts: "Current parts",
  asApproved: "As approved",
  viewSwitch: "Parts shown",
} as const;

const L = DOCUMENT_EMBED_LABELS;

export function statusLine(entry: EmbedEntry): string {
  switch (entry.state) {
    case "published":
      return L.published;
    case "draft":
      return L.draft;
    case "withdrawn":
      return L.withdrawn;
    case "restricted":
      return L.restricted;
    case "cycle":
      return L.cycle;
    case "too-deep":
      return L.tooDeep;
    case "over-budget":
      return L.overBudget;
    case "catalog":
      return `${L.catalog} ${entry.reference ?? ""}, ${L.catalogFollows}`;
    default:
      return L.unresolved;
  }
}

/** The wording for a part placed on a slide that this reader may not see. */
export function refusalText(status: string): string {
  switch (status) {
    case "cycle":
      return L.cycle;
    case "too-deep":
      return L.tooDeep;
    case "over-budget":
      return L.overBudget;
    default:
      return L.restricted;
  }
}

/** An embed's accessible name: its kind, title, status and changed flag, as far as known. */
export function embedLabel(entry: EmbedEntry): string {
  return [
    L.names[entry.directive],
    entry.target?.title,
    statusLine(entry),
    entry.target?.changedSinceApproval ? L.changedSinceApproval : null,
  ]
    .filter(Boolean)
    .join(". ");
}

export function EmbedPlaceholder({
  entry,
  ref,
}: {
  entry: EmbedEntry;
  /** DG-138 step 7: the placeholder's element, for a card that reads its part when it nears. */
  ref?: Ref<HTMLDivElement>;
}) {
  const kind = entry.target ? L.kinds[entry.target.kind] : null;
  const name = L.names[entry.directive];
  const status = statusLine(entry);
  const label = embedLabel(entry);
  return (
    <div
      ref={ref}
      role="group"
      aria-label={label}
      data-slot="document-embed"
      data-state={entry.state}
      {...embedDataProps(entry)}
      className="flex min-w-0 flex-col gap-1 rounded-md border bg-muted px-3 py-2"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge variant="secondary">{name}</Badge>
        {kind && kind !== name ? <Badge variant="outline">{kind}</Badge> : null}
        {entry.target?.changedSinceApproval ? (
          <Badge variant="outline">{L.changedSinceApproval}</Badge>
        ) : null}
        <UpdatedMarker documentId={entry.part?.documentId} />
      </div>
      {entry.target ? (
        <Text className="font-medium break-words">{entry.target.title}</Text>
      ) : null}
      <Text
        data-slot="embed-status"
        className="text-caption text-muted-foreground"
      >
        {status}
      </Text>
    </div>
  );
}

/** The placeholder with a note under it (and the way to the diagram when there is one). */
export function NotedPlaceholder({
  entry,
  note,
}: {
  entry: EmbedEntry;
  note: string;
}) {
  return (
    <>
      <EmbedPlaceholder entry={entry} />
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Text as="span" role="note" className="text-caption">
          {note}
        </Text>
        {entry.part ? (
          <SurfaceLink
            href={toHash({
              kind: "doc",
              path: managedPath(entry.part.documentId),
            })}
          >
            {FIGURE_LABELS.openInAtlas}
          </SurfaceLink>
        ) : null}
      </div>
    </>
  );
}
