/**
 * DG-214: the Visual tab: both versions drawn side by side with the changed nodes and flows
 * outlined (added green, changed amber, removed red dashed). A document shows its two rendered
 * pages. The list of marked changes is the text form of the outlines and what J and K step
 * through. DG-226: a story shows its scenes side by side per scene key instead (each revision's
 * own pictures from the thumbnail service), its added, changed and removed scenes marked the
 * same way and stepped through with J and K (`history/story-scene-tiles.tsx`). DG-387: a click or
 * Enter on a changed scene opens its two versions at full size (`history/story-scene-lightbox.tsx`).
 * DG-541: a whiteboard draws both boards under one camera, and where `onRestoreObjects` is given
 * its removed objects can be picked and brought back (`whiteboard/compare/board-compare.tsx`).
 */
import { lazy, Suspense } from "react";
import { Badge, StatePanel, Text } from "@elabs-ai/components-ui";
import type { ProposalChartSource } from "../../managed/approval-charts-view";
import { RevisionPreview } from "../../managed/revision-preview";
import type { DocumentKind, ManagedRevision } from "../../managed/guards";
import { formatWhen } from "../../managed/session";
import type { ChangeKind, CompareMark } from "./compare-data";
import { COMPARE_BADGE } from "./compare-marks";
import { marksForSide } from "./compare-model";
import { StoryCompareScenes } from "../story-scene-tiles";

const BoardCompare = lazy(
  () => import("../../whiteboard/compare/board-compare"),
);

/** Brings objects of the left version back onto the board as it is now (DG-541). */
export interface ObjectRestore {
  busy: boolean;
  run: (ids: string[]) => void;
}

export const VISUAL_LABELS = {
  loading: "Loading the whiteboards…",
  left: "Left",
  right: "Right",
  legend: "Marked changes",
  none: "No nodes or flows changed in the picture. The other tabs list every change.",
  document:
    "A document has no outlines; its changes are listed on the other tabs.",
  mark: (change: ChangeKind, id: string) => `${change}: ${id}`,
} as const;

export function VisualTab({
  documentId,
  kind,
  before,
  after,
  marks,
  current,
  onCurrent,
  restoreObjects,
  approvalCharts,
}: {
  documentId: string;
  kind: DocumentKind;
  before: ManagedRevision;
  after: ManagedRevision;
  marks: readonly CompareMark[];
  /** The marked element J and K stopped on (an index into the legend). */
  current: number;
  /** A story's full-size view stepped to another changed scene (DG-387). */
  onCurrent?: (index: number) => void;
  /** A whiteboard's "Restore selected"; absent: nothing can be picked. */
  restoreObjects?: ObjectRestore;
  /** DG-557: a proposal under review: the submitted side's charts as its approval publishes them. */
  approvalCharts?: ProposalChartSource;
}) {
  if (kind === "whiteboard")
    return (
      <div data-slot="compare-visual">
        <Suspense
          fallback={<StatePanel kind="loading" title={VISUAL_LABELS.loading} />}
        >
          <BoardCompare
            boardId={documentId}
            left={{
              text: before.yaml,
              name: VISUAL_LABELS.left,
              when: formatWhen(before.createdAt),
            }}
            right={{
              text: after.yaml,
              name: VISUAL_LABELS.right,
              when: formatWhen(after.createdAt),
            }}
            current={current}
            busy={restoreObjects?.busy}
            onRestore={restoreObjects?.run}
          />
        </Suspense>
      </div>
    );
  if (kind === "story")
    return (
      <div data-slot="compare-visual" className="flex flex-col gap-4">
        <StoryCompareScenes
          documentId={documentId}
          before={before}
          after={after}
          names={{ left: VISUAL_LABELS.left, right: VISUAL_LABELS.right }}
          current={current}
          onCurrent={onCurrent}
        />
      </div>
    );
  const legend = marksForSide(marks, "after").concat(
    marksForSide(marks, "before").filter((m) => m.change === "removed"),
  );
  const currentId = legend[current]?.elementId ?? null;
  const left = marksForSide(marks, "before");
  const right = marksForSide(marks, "after");
  const chartsOf = (revision: ManagedRevision) =>
    kind === "doc" && revision.id === approvalCharts?.submittedRevisionId
      ? approvalCharts
      : undefined;
  return (
    <div data-slot="compare-visual" className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <RevisionPreview
          documentId={documentId}
          kind={kind}
          revision={before}
          name={VISUAL_LABELS.left}
          marks={left}
          currentMark={currentId}
          approvalCharts={chartsOf(before)}
          tall
        />
        <RevisionPreview
          documentId={documentId}
          kind={kind}
          revision={after}
          name={VISUAL_LABELS.right}
          marks={right}
          currentMark={currentId}
          approvalCharts={chartsOf(after)}
          tall
        />
      </div>
      {kind === "doc" ? (
        <Text tone="muted">{VISUAL_LABELS.document}</Text>
      ) : legend.length === 0 ? (
        <Text tone="muted">{VISUAL_LABELS.none}</Text>
      ) : (
        <section
          aria-label={VISUAL_LABELS.legend}
          className="flex flex-col gap-1"
        >
          <h3 className="font-medium">{VISUAL_LABELS.legend}</h3>
          <ul className="flex flex-wrap gap-2">
            {legend.map((mark, index) => (
              <li
                key={`${mark.change}:${mark.elementId}`}
                data-change-item=""
                data-change={mark.change}
                data-element-id={mark.elementId}
                data-current={current === index}
                tabIndex={-1}
                className="focus-ring rounded-md data-[current=true]:ring-2 data-[current=true]:ring-foreground data-[current=true]:ring-offset-2"
              >
                <Badge variant={COMPARE_BADGE[mark.change]}>
                  {VISUAL_LABELS.mark(mark.change, mark.elementId)}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
