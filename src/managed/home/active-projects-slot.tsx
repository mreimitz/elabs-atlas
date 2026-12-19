/**
 * DG-491 step 5: Active projects, in the new user's side column. The newest-active projects from
 * the project listing (`listProjects`, not archived), each as a row of title and "stage · owner"
 * with Follow (the project card's own follow, a gray plate). Absent when there is none. "Board" opens the Projects board.
 */
import { useEffect, useMemo } from "react";
import { Text } from "@elabs-ai/components-ui";
import { toHash } from "../../routes/use-hash";
import { managedClient } from "../store";
import { PROJECT_STAGE_LABELS } from "../project/project-descriptor";
import { ProjectFollowButton } from "../project/project-follow";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import { slotFailureText, slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import {
  BlockHeading,
  RowsSkeleton,
  SlotFailure,
  SlotLink,
} from "./slot-parts";
import { PROJECTS_LABELS, absentWhenEmpty } from "./setup-model";

/** Rows the slot shows. */
const PROJECT_ROWS = 3;

export function ActiveProjectsSlot(_props: HomeSlotProps) {
  const loader = useMemo(
    () =>
      createTimedLoader(
        async (signal) =>
          (await managedClient().listProjects({ limit: PROJECT_ROWS, signal }))
            .items,
      ),
    [],
  );
  useEffect(() => {
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  const view = slotView(useTimedLoader(loader));
  if (
    absentWhenEmpty(
      view.phase === "ready",
      view.phase === "ready" ? view.value.length : 0,
    )
  )
    return null;
  return (
    <section
      aria-label={PROJECTS_LABELS.title}
      data-slot="home-active-projects"
      className="flex min-w-0 flex-col"
    >
      <BlockHeading
        title={PROJECTS_LABELS.title}
        link={
          <SlotLink
            label={PROJECTS_LABELS.board}
            arrow={false}
            slot="home-projects-board"
            onClick={() => {
              window.location.hash = toHash({
                kind: "managed",
                view: "projects",
              });
            }}
          />
        }
      />
      {view.phase === "skeleton" ? (
        <RowsSkeleton count={2} />
      ) : view.phase === "failed" ? (
        <SlotFailure
          className="py-3"
          message={slotFailureText("projects")}
          onRetry={() => void loader.retry()}
        />
      ) : (
        <ul>
          {view.value.slice(0, PROJECT_ROWS).map((card) => (
            <li
              key={card.documentId}
              data-slot="home-project-row"
              className="flex min-w-0 items-center gap-3 border-t border-rule py-3 first:border-t-0"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <a
                  href={toHash({
                    kind: "managed",
                    view: "document",
                    id: card.documentId,
                  })}
                  className="focus-ring truncate rounded-sm text-body font-medium hover:underline"
                >
                  {card.name}
                </a>
                <Text variant="meta" tone="muted" className="truncate">
                  {`${PROJECT_STAGE_LABELS[card.stage]} · ${card.owner?.displayName ?? PROJECTS_LABELS.unknownOwner}`}
                </Text>
              </div>
              {card.following === null ? null : (
                <ProjectFollowButton
                  documentId={card.documentId}
                  name={card.name}
                  following={card.following}
                  followerCount={card.followerCount}
                  member={false}
                  showCount
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
