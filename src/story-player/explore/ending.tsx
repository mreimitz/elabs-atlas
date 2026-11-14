/**
 * DG-292 Explore: the route ending, drawn in the reading panel when Continue has nowhere left to
 * go on the route. The route's authored takeaway and next action, the optional topics of the
 * route the reader has not opened (each one a way in), and the way back to the opening. A
 * detail branch never ends here: its Continue is the controller's "Return to <origin>".
 */
import { Button, Heading } from "@elabs-ai/components-ui";
import { ArrowRight, CornerDownRight, Flag } from "lucide-react";
import type { SceneKey } from "../manifest";
import { EXPLORE_LABELS, type EndingModel } from "./explore-model";
import type { ReactNode } from "react";

export interface ExploreEndingProps {
  readonly model: EndingModel;
  onTopic(key: SceneKey): void;
  onOpening(): void;
  /** DG-296: "Review follow-up" for the reader's own path, beside Back to the opening. */
  readonly followUp?: ReactNode;
}

export function ExploreEnding({
  model,
  onTopic,
  onOpening,
  followUp,
}: ExploreEndingProps) {
  return (
    <section
      data-slot="explore-ending"
      aria-labelledby="explore-ending-title"
      className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4 text-card-foreground"
    >
      <div className="flex items-center gap-2">
        <Flag aria-hidden="true" className="size-4 shrink-0" />
        <Heading level={3} size="subtitle" id="explore-ending-title">
          {EXPLORE_LABELS.endOfRoute}
          {model.routeTitle ? `: ${model.routeTitle}` : ""}
        </Heading>
      </div>
      {model.takeaway ? (
        <div className="flex flex-col gap-1">
          <p className="text-meta font-medium text-muted-foreground">
            {EXPLORE_LABELS.takeaway}
          </p>
          <p className="break-words text-body" data-explore="takeaway">
            {model.takeaway}
          </p>
        </div>
      ) : null}
      {model.nextAction ? (
        <div className="flex flex-col gap-1">
          <p className="text-meta font-medium text-muted-foreground">
            {EXPLORE_LABELS.nextAction}
          </p>
          {model.nextAction.href ? (
            <Button asChild size="sm" className="self-start">
              <a
                href={model.nextAction.href}
                data-explore="next-action"
                rel="noopener noreferrer"
              >
                <span className="min-w-0 truncate">
                  {model.nextAction.label}
                </span>
                <ArrowRight aria-hidden="true" />
              </a>
            </Button>
          ) : (
            <p className="break-words text-body" data-explore="next-action">
              {model.nextAction.label}
            </p>
          )}
        </div>
      ) : null}
      {model.topics.length ? (
        <div className="flex flex-col gap-1">
          <p className="text-meta font-medium text-muted-foreground">
            {EXPLORE_LABELS.notVisitedTopics}
          </p>
          <ul className="flex flex-col gap-1" data-explore="unvisited-topics">
            {model.topics.map((topic) => (
              <li key={topic.key} className="min-w-0">
                <button
                  type="button"
                  data-explore-topic={topic.key}
                  onClick={() => onTopic(topic.key)}
                  className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-body outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CornerDownRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <span
                    className={
                      topic.unavailable
                        ? "min-w-0 flex-1 break-words text-muted-foreground"
                        : "min-w-0 flex-1 break-words"
                    }
                  >
                    {topic.label}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-explore="back-to-opening"
          onClick={onOpening}
        >
          {EXPLORE_LABELS.backToOpening}
        </Button>
        {followUp}
      </div>
    </section>
  );
}
