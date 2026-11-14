/**
 * DG-228 D4: a brand template proposal's Stories tab in Reviews (UI concept scene 6). The stories
 * the author chose (else the newest that follow the template) are each checked under the current
 * and the proposed version (`GET /api/v1/proposals/{id}/template-review`), with their problems
 * per slide, and Compare slides draws every slide under both versions in the client: the current
 * from its publication, the proposed from the submitted template text and its contract
 * (`GET /api/v1/proposals/{id}/story-contract`).
 *
 * A story the reviewer cannot read is not in the answer and is left out here, never replaced:
 * the list shows exactly the stories the server returned.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Button, Dialog, StatePanel, Text } from "@elabs-ai/components-ui";
import { parseTemplate } from "../../server/managed/story-template.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import {
  hostedTemplateCompareLoader,
  TemplateCompare,
  type TemplateCompareLoader,
  type TemplateVersionSide,
} from "../history/compare/template-compare";
import { slideNames } from "../story-player/compare/template-slide-diff";
import { DialogShell } from "../shell/dialog-shell";
import { useNestedDialogEscape } from "../shell/layer-stack";
import { isAbort, managedErrorMessage, type ManagedClient } from "./client";
import type {
  TemplateProposalReview as ReviewAnswer,
  TemplateReviewStory,
  TemplateStep,
  TemplateVersionCheck,
} from "./guards";
import { MigrationSlideGroups, migrationSlideGroups } from "./inbox-button";
import { managedClient } from "./store";

export const TEMPLATE_REVIEW_LABELS = {
  tab: "Stories",
  loading: "Checking the stories under both versions…",
  failed: "The stories could not be checked",
  under: (
    current: string | null,
    proposed: string,
    step: TemplateStep | null,
  ) =>
    current
      ? `Each story checked under ${current} and under the proposed ${proposed}${step ? `, a ${step} update` : ""}.`
      : `Each story checked under the proposed ${proposed}, the first version.`,
  chosen: "The author chose these stories.",
  newest: "The newest stories that follow this template.",
  none: "No story you can read follows this template yet.",
  pinned: "Pinned",
  version: (version: string) => `Under ${version}`,
  proposedVersion: (version: string) => `Under the proposed ${version}`,
  noProblems: "No problems.",
  problems: (total: number, slides: number) =>
    `${total === 1 ? "1 problem" : `${total} problems`} on ${slides === 1 ? "1 slide" : `${slides} slides`}.`,
  storyProblems: (total: number) =>
    total === 1 ? "1 problem." : `${total} problems.`,
  compare: "Compare slides",
  compareOf: (title: string) => `Compare the slides of ${title}`,
  // The title stays short (it runs beside the close button); the story is named below it.
  compareTitle: "Compare slides",
  compareDescription: (title: string, current: string, proposed: string) =>
    `${title}: every slide drawn under ${current} and under the proposed ${proposed}.`,
  close: "Close",
  story: "This story's slides",
} as const;

/** The key the proposed side carries in a compare; never shown. */
const PROPOSED = "proposed";

type ReviewClient = Pick<
  ManagedClient,
  "getTemplateProposalReview" | "getProposalStoryContract" | "getRevision"
>;

/** A compare loader: the current side from its publication, the proposed from the proposal. */
export function proposalCompareLoader(
  proposalId: string,
  submittedYaml: string,
  client: () => ReviewClient,
  current: TemplateCompareLoader = hostedTemplateCompareLoader,
): TemplateCompareLoader {
  return {
    async template(side, signal) {
      if (side.publicationId !== PROPOSED)
        return current.template(side, signal);
      const contract = await client().getProposalStoryContract(
        proposalId,
        signal,
      );
      const parsed = parseTemplate(submittedYaml);
      if (!parsed.manifest) throw new Error(TEMPLATE_REVIEW_LABELS.failed);
      return { manifest: parsed.manifest, contract: contract.contract };
    },
  };
}

/** One version's check of one story: no problems, or how many on how many slides, listed. */
function VersionCheck({
  label,
  check,
  names,
}: {
  label: string;
  check: TemplateVersionCheck;
  names: ReadonlyMap<string, { number: number; title: string | null }>;
}) {
  const slides = check.slides.filter((group) => group.slide !== null).length;
  const summary =
    check.diagnosticTotal === 0
      ? TEMPLATE_REVIEW_LABELS.noProblems
      : slides > 0
        ? TEMPLATE_REVIEW_LABELS.problems(check.diagnosticTotal, slides)
        : TEMPLATE_REVIEW_LABELS.storyProblems(check.diagnosticTotal);
  return (
    <div
      data-slot="template-review-check"
      data-valid={check.valid}
      className="flex min-w-0 flex-col gap-1"
    >
      <span className="text-meta font-medium">{label}</span>
      <Text variant="meta" tone="muted">
        {summary}
      </Text>
      {check.slides.length > 0 ? (
        <div
          data-slot="template-review-slides"
          className="max-h-48 overflow-y-auto rounded-md border border-border"
        >
          <MigrationSlideGroups slides={migrationSlideGroups(check, names)} />
        </div>
      ) : null}
    </div>
  );
}

/** One story's row: its title, both checks and Compare slides. */
export function TemplateReviewStoryRow({
  story,
  answer,
  text,
  onCompare,
}: {
  story: TemplateReviewStory;
  answer: Pick<ReviewAnswer, "currentVersion" | "proposedVersion">;
  /** The examined revision's text (null while it loads or if it could not be read). */
  text: string | null;
  onCompare: (() => void) | null;
}) {
  const names = useMemo(
    () =>
      text === null
        ? new Map<string, { number: number; title: string | null }>()
        : slideNames(parsePresentation(text).slides),
    [text],
  );
  return (
    <li
      data-slot="template-review-story"
      className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3"
    >
      <div className="flex min-w-0 items-baseline gap-2">
        <span
          className="min-w-0 flex-1 truncate font-medium"
          title={story.title}
        >
          {story.title}
        </span>
        {story.pinned ? (
          <Text as="span" variant="meta" tone="muted" className="shrink-0">
            {TEMPLATE_REVIEW_LABELS.pinned}
          </Text>
        ) : null}
      </div>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {story.current && answer.currentVersion ? (
          <VersionCheck
            label={TEMPLATE_REVIEW_LABELS.version(answer.currentVersion)}
            check={story.current}
            names={names}
          />
        ) : null}
        <VersionCheck
          label={TEMPLATE_REVIEW_LABELS.proposedVersion(answer.proposedVersion)}
          check={story.proposed}
          names={names}
        />
      </div>
      {onCompare ? (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          data-slot="template-review-compare"
          aria-label={TEMPLATE_REVIEW_LABELS.compareOf(story.title)}
          onClick={onCompare}
        >
          {TEMPLATE_REVIEW_LABELS.compare}
        </Button>
      ) : null}
    </li>
  );
}

type State =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; answer: ReviewAnswer };

/** The Stories tab of the template proposal `proposalId`. */
export function TemplateProposalReview({
  proposalId,
  currentPublicationId,
  submittedYaml,
  client = managedClient,
  currentLoader,
}: {
  proposalId: string;
  /** The template's publication the proposal would follow (its current version), or null. */
  currentPublicationId: string | null;
  /** The submitted template text. */
  submittedYaml: string;
  client?: () => ReviewClient;
  currentLoader?: TemplateCompareLoader;
}) {
  const headingId = useId();
  const [state, setState] = useState<State>({ status: "loading" });
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [comparing, setComparing] = useState<TemplateReviewStory | null>(null);
  const compareContent = useRef<HTMLDivElement>(null);
  // Over the review window: an Escape inside the compare closes the compare only.
  useNestedDialogEscape(comparing !== null, compareContent, () =>
    setComparing(null),
  );
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setState({ status: "loading" });
    client()
      .getTemplateProposalReview(proposalId, signal)
      .then(
        (answer) => {
          setState({ status: "ready", answer });
          for (const story of answer.stories)
            client()
              .getRevision(story.documentId, story.revisionId, signal)
              .then(
                (revision) =>
                  setTexts((was) => ({
                    ...was,
                    [story.revisionId]: revision.yaml,
                  })),
                () => undefined,
              );
        },
        (error: unknown) => {
          if (signal.aborted || isAbort(error)) return;
          setState({ status: "failed", message: managedErrorMessage(error) });
        },
      );
    return () => controller.abort();
  }, [proposalId, client]);
  const loader = useMemo(
    () =>
      proposalCompareLoader(
        proposalId,
        submittedYaml,
        client,
        currentLoader ?? hostedTemplateCompareLoader,
      ),
    [proposalId, submittedYaml, client, currentLoader],
  );
  if (state.status === "loading")
    return (
      <StatePanel
        kind="loading"
        size="sm"
        title={TEMPLATE_REVIEW_LABELS.loading}
      />
    );
  if (state.status === "failed")
    return (
      <StatePanel
        kind="error"
        size="sm"
        title={TEMPLATE_REVIEW_LABELS.failed}
        description={state.message}
      />
    );
  const { answer } = state;
  const current: TemplateVersionSide | null =
    answer.currentVersion && currentPublicationId
      ? { version: answer.currentVersion, publicationId: currentPublicationId }
      : null;
  const compareText = comparing ? texts[comparing.revisionId] : undefined;
  return (
    <section
      aria-labelledby={headingId}
      data-slot="template-review"
      className="flex min-w-0 flex-col gap-3"
    >
      <div className="flex flex-col gap-1">
        <h3 id={headingId} className="font-medium">
          {TEMPLATE_REVIEW_LABELS.under(
            answer.currentVersion,
            answer.proposedVersion,
            answer.step,
          )}
        </h3>
        <Text variant="meta" tone="muted">
          {answer.stories.length === 0
            ? TEMPLATE_REVIEW_LABELS.none
            : answer.chosen
              ? TEMPLATE_REVIEW_LABELS.chosen
              : TEMPLATE_REVIEW_LABELS.newest}
        </Text>
      </div>
      <ul className="flex flex-col gap-2">
        {answer.stories.map((story) => {
          const text = texts[story.revisionId] ?? null;
          return (
            <TemplateReviewStoryRow
              key={story.documentId}
              story={story}
              answer={answer}
              text={text}
              onCompare={
                current && text !== null ? () => setComparing(story) : null
              }
            />
          );
        })}
      </ul>
      <Dialog
        open={comparing !== null}
        onOpenChange={(open) => (open ? undefined : setComparing(null))}
      >
        {comparing && current && compareText !== undefined ? (
          <DialogShell
            ref={compareContent}
            size="xl"
            variant="read-only"
            data-slot="template-review-compare-dialog"
            title={TEMPLATE_REVIEW_LABELS.compareTitle}
            description={TEMPLATE_REVIEW_LABELS.compareDescription(
              comparing.title,
              current.version,
              answer.proposedVersion,
            )}
            closeLabel={TEMPLATE_REVIEW_LABELS.close}
            bodyClassName="flex flex-col gap-3"
          >
            <TemplateCompare
              loader={loader}
              parts={[
                {
                  key: comparing.documentId,
                  label: TEMPLATE_REVIEW_LABELS.story,
                  text: compareText,
                  before: current,
                  after: {
                    version: answer.proposedVersion,
                    publicationId: PROPOSED,
                  },
                },
              ]}
            />
          </DialogShell>
        ) : null}
      </Dialog>
    </section>
  );
}
