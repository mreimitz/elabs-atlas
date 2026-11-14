/**
 * DG-261: the Project page's stage stepper (RS-23 board chapter 03), the four stages as a
 * column in the page's margin (DG-311, "a document with a margin"): the ones behind are ticked,
 * the current one marked, a line joins them. For the owner, co-owners and administrators each
 * stage is a button: choosing one is the board's drop (`useStageMove`, the same rules and client
 * method), and *Archive…* under the column asks for the reason. Everyone else (and the editing
 * Form, whose stage picker edits the text) sees the column without buttons. The page follows the
 * document's head, so the new revision arrives on its own; until then the chosen stage shows at
 * once.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Badge, Button, cn } from "@elabs-ai/components-ui";
import { Archive, Check } from "lucide-react";
import { PROJECT_STAGES, type ProjectStage } from "../guards";
import { PROFILE_PHONE_TARGET } from "../profile/profile-page";
import { PROJECT_STAGE_LABELS } from "./project-descriptor";
import { useStageMove, type StageTarget } from "./use-stage-move";

export const STAGE_STEPPER_LABELS = {
  stage: "Stage",
  archive: "Archive…",
  done: "done",
  moved: (stage: string) => `Moved to ${stage}.`,
} as const;

const STEPS = PROJECT_STAGES.filter((stage) => stage !== "archived");

/** One project's stage as the page shows it, and the moves the page may ask for. */
export interface ProjectStageState {
  shown: ProjectStage;
  busy: boolean;
  /** Ask to move to `stage` (Archived opens the reason dialog). */
  request: (stage: ProjectStage) => void;
  /** What the last move said, for the live region. */
  said: string;
  /** The archive reason dialog, to render once. */
  dialog: ReactNode;
}

/** `null` while the page has no project or no stage yet. */
export function useProjectStage(
  project: {
    documentId: string;
    name: string;
    stage: ProjectStage;
    /** The head's ETag; `null` reads it first. */
    etag: string | null;
  } | null,
): ProjectStageState | null {
  // The stage chosen here until the followed head shows it.
  const [moved, setMoved] = useState<ProjectStage | null>(null);
  const [said, setSaid] = useState("");
  const documentId = project?.documentId ?? null;
  const stage = project?.stage ?? null;
  useEffect(() => {
    setMoved(null);
    setSaid("");
  }, [documentId]);
  useEffect(() => {
    if (moved === stage) setMoved(null);
  }, [moved, stage]);
  const { request, busy, dialog } = useStageMove<StageTarget>((_, next) => {
    setMoved(next.project.stage);
    setSaid(
      STAGE_STEPPER_LABELS.moved(PROJECT_STAGE_LABELS[next.project.stage]),
    );
  });
  if (project === null) return null;
  const shown = moved ?? project.stage;
  return {
    shown,
    busy: busy !== null,
    request: (next) =>
      request(
        {
          documentId: project.documentId,
          name: project.name,
          stage: shown,
          etag: project.etag,
          permissions: { setStage: true },
        },
        next,
      ),
    said,
    dialog,
  };
}

export function ProjectStageStepper({
  state,
  movable,
  archive = false,
}: {
  state: ProjectStageState;
  /** Owner, co-owner or administrator, and not editing. */
  movable: boolean;
  /** Offer *Archive…* under the column (when `movable` and not archived yet). */
  archive?: boolean;
}) {
  const { shown, busy, request, said } = state;
  // Archived is past the last step: every step is behind it.
  const at = shown === "archived" ? STEPS.length : STEPS.indexOf(shown);
  return (
    <div
      data-slot="project-stage-stepper"
      className="flex min-w-0 flex-col items-start gap-3"
    >
      <ol
        aria-label={STAGE_STEPPER_LABELS.stage}
        data-project-stage={shown}
        aria-busy={busy || undefined}
        className="m-0 flex w-full min-w-0 list-none flex-col p-0"
      >
        {STEPS.map((step, index) => {
          const done = index < at;
          const current = index === at;
          const last = index === STEPS.length - 1;
          const marker = (
            <span
              aria-hidden="true"
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full border",
                done && "border-primary bg-primary text-primary-foreground",
                current && "border-primary bg-primary/10",
                !done && !current && "border-border-strong bg-background",
              )}
            >
              {done ? <Check className="size-3" /> : null}
              {current ? (
                <span className="size-2 rounded-full bg-primary" />
              ) : null}
            </span>
          );
          const label = (
            <span
              className={cn(
                "min-w-0 truncate text-body",
                current
                  ? "font-medium text-foreground"
                  : "text-muted-foreground",
              )}
            >
              {PROJECT_STAGE_LABELS[step]}
              {done ? (
                <span className="sr-only"> ({STAGE_STEPPER_LABELS.done})</span>
              ) : null}
            </span>
          );
          return (
            <li
              key={step}
              data-stage-step={step}
              aria-current={current ? "step" : undefined}
              className={cn(
                "relative flex min-w-0 items-start",
                !last && "pb-3",
              )}
            >
              {/* The line to the next step, behind the marker's centre (10 px in). */}
              {!last ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute top-6 bottom-0 start-2.5 w-px",
                    index < at ? "bg-primary" : "bg-border-strong",
                  )}
                />
              ) : null}
              {movable ? (
                <button
                  type="button"
                  disabled={busy || current}
                  onClick={() => request(step)}
                  className={cn(
                    PROFILE_PHONE_TARGET,
                    "-mx-1 flex min-w-0 items-center gap-2.5 rounded-md px-1 py-0.5 enabled:hover:bg-muted focus-visible:focus-ring disabled:cursor-default",
                  )}
                >
                  {marker}
                  {label}
                </button>
              ) : (
                <span className="flex min-w-0 items-center gap-2.5 py-0.5">
                  {marker}
                  {label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {shown === "archived" ? (
        <Badge variant="outline">{PROJECT_STAGE_LABELS.archived}</Badge>
      ) : null}
      {archive && movable && shown !== "archived" ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={cn("-ms-2", PROFILE_PHONE_TARGET)}
          data-slot="project-archive"
          disabled={busy}
          onClick={() => request("archived")}
        >
          <Archive aria-hidden="true" />
          {STAGE_STEPPER_LABELS.archive}
        </Button>
      ) : null}
      <span role="status" aria-live="polite" className="sr-only">
        {said}
      </span>
    </div>
  );
}
