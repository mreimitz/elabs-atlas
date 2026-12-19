/**
 * DG-567: "Combine with the published board". The author of a stale whiteboard proposal reads
 * the three boards from the server, chooses a side for every change made on both, and combines:
 * the copy is saved, the combination proposed, and the stale proposal withdrawn, in one step
 * (item log, product calls of 2026-12-19). It replaces "Bring up to date…" for whiteboards.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Button,
  Dialog,
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
  cn,
  textVariants,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { toHash } from "../../routes/use-hash";
import { isAbort, isManagedApiError, managedErrorMessage } from "../client";
import type { ReviewProposal } from "../guards";
import { managedClient } from "../store";
import type {
  CombineConflict,
  CombineSide,
  WhiteboardCombination,
  WhiteboardCombinePreview,
} from "./combine-guards";
import {
  COMBINE_KIND_LABELS,
  COMBINE_LABELS as L,
  renameNote,
} from "./combine-labels";
import {
  NO_CHOICES,
  canCombine,
  choose,
  conflictTitle,
  keepAll,
  noteText,
  openCount,
  readBoard,
  resolutionsFor,
  sideText,
  type CombineChoices,
} from "./combine-model";

type Reading =
  | { kind: "loading" }
  | { kind: "ready"; preview: WhiteboardCombinePreview }
  | { kind: "failed"; message: string };

/** The gray-plate entry in a stale whiteboard proposal's notice, with its dialog. */
export function CombineProposalButton({
  proposal,
  etag,
  onCombined,
}: {
  proposal: ReviewProposal;
  etag: string;
  /** The combination was proposed and the dialog closed: the entry reads itself again. */
  onCombined?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={trigger}
        variant="secondary"
        aria-haspopup="dialog"
        data-slot="whiteboard-combine-entry"
        onClick={() => setOpen(true)}
      >
        {L.entry}
      </Button>
      {open ? (
        <CombineDialog
          proposal={proposal}
          etag={etag}
          onClose={(combined) => {
            setOpen(false);
            if (combined) onCombined?.();
          }}
          onCloseAutoFocus={(event) => {
            if (!trigger.current?.isConnected) return;
            event.preventDefault();
            trigger.current.focus();
          }}
        />
      ) : null}
    </>
  );
}

export function CombineDialog({
  proposal,
  etag,
  onClose,
  onCloseAutoFocus,
}: {
  proposal: Pick<ReviewProposal, "id" | "status">;
  etag: string;
  onClose: (combined: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState<Reading>({ kind: "loading" });
  const [state, setState] = useState<CombineChoices>(NO_CHOICES);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [result, setResult] = useState<WhiteboardCombination | null>(null);
  // One key per request body: a retry of the same body answers the same proposal, another body
  // is a new combine.
  const sent = useRef<{ body: string; key: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setReading({ kind: "loading" });
    managedClient()
      .getWhiteboardCombine(proposal.id, controller.signal)
      .then(
        (preview) => {
          if (!controller.signal.aborted)
            setReading({ kind: "ready", preview });
        },
        (caught: unknown) => {
          if (controller.signal.aborted || isAbort(caught)) return;
          setReading({ kind: "failed", message: managedErrorMessage(caught) });
        },
      );
    return () => controller.abort();
  }, [proposal.id, attempt]);

  const preview = reading.kind === "ready" ? reading.preview : null;
  const boards = useMemo(
    () =>
      preview
        ? {
            yours: readBoard(preview.yours),
            published: readBoard(preview.published),
          }
        : null,
    [preview],
  );

  const readAgain = (message: string) => {
    setNotice(message);
    setAttempt((n) => n + 1);
  };

  const confirm = async () => {
    if (pending || !preview || !canCombine(preview, state)) return;
    const input = {
      expectedRevisionId: preview.headRevisionId,
      resolutions: resolutionsFor(preview.conflicts, state),
    };
    const body = JSON.stringify(input);
    const key =
      sent.current?.body === body ? sent.current.key : crypto.randomUUID();
    sent.current = { body, key };
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const answer = await managedClient().combineWhiteboardProposal(
        proposal.id,
        input,
        etag,
        key,
      );
      if (answer.outcome === "combined") setResult(answer);
      else if (answer.outcome === "conflicts") readAgain(L.moved);
      else
        setError(answer.detail ? `${L.invalid} ${answer.detail}` : L.invalid);
    } catch (caught) {
      if (isManagedApiError(caught) && caught.status === 409)
        readAgain(L.moved);
      else setError(managedErrorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  const focusOpenChoice = () => {
    const open = document.querySelector<HTMLElement>(
      '[data-slot="whiteboard-combine-conflict"][data-choice=""] [role="radio"]',
    );
    open?.focus();
  };

  const common = {
    size: "lg" as const,
    "data-slot": "whiteboard-combine",
    "data-state": result ? "combined" : reading.kind,
    title: L.title,
    description: L.description,
    bodyClassName: "flex flex-col gap-4",
    onCloseAutoFocus,
  };

  let shell;
  if (result?.proposal) {
    const href = toHash({
      kind: "managed",
      view: "review",
      id: result.proposal.id,
    });
    shell = (
      <DialogShell
        {...common}
        description={L.doneDescription}
        variant="read-only"
        closeLabel={L.close}
      >
        <p role="status" data-slot="whiteboard-combine-done">
          {L.done}{" "}
          <a
            href={href}
            onClick={() => onClose(true)}
            className="rounded-sm underline underline-offset-2 focus-ring"
          >
            {L.openNew}
          </a>
        </p>
      </DialogShell>
    );
  } else if (reading.kind === "failed") {
    shell = (
      <DialogShell
        {...common}
        description={L.readFailed}
        primary={{ label: L.retry, onClick: () => setAttempt((n) => n + 1) }}
        secondary={{ label: L.cancel }}
      >
        <Text role="alert" variant="meta" tone="muted">
          {reading.message}
        </Text>
      </DialogShell>
    );
  } else {
    const open = preview ? openCount(preview.conflicts, state) : 0;
    const ready = preview !== null && canCombine(preview, state);
    shell = (
      <DialogShell
        {...common}
        secondary={{ label: L.cancel, disabled: pending }}
        footerStart={
          preview && preview.outcome !== "invalid" && open > 0 ? (
            <Text
              as="span"
              variant="meta"
              tone="muted"
              data-slot="whiteboard-combine-remaining"
            >
              {L.remaining(open)}
            </Text>
          ) : null
        }
        primary={{
          label: pending ? L.working : L.confirm,
          busy: pending || reading.kind === "loading",
          // While a change waits for its choice the button stays focusable and drawn as the gray
          // plate (a washed-out accent is unreadable in Light); a press takes the focus to the
          // first change without a choice, which says why.
          disabled:
            pending || preview === null || preview.outcome === "invalid",
          ariaDisabled: !ready,
          variant: ready ? undefined : "secondary",
          slot: "whiteboard-combine-confirm",
          onClick: () => (ready ? void confirm() : focusOpenChoice()),
        }}
      >
        {notice ? (
          <Text role="status" data-slot="whiteboard-combine-notice">
            {notice}
          </Text>
        ) : null}
        {error ? (
          <Text role="alert" className="text-destructive-text">
            {error}
          </Text>
        ) : null}
        {reading.kind === "loading" ? (
          <Text tone="muted">{L.loading}</Text>
        ) : null}
        {preview && boards ? (
          <>
            {preview.outcome === "invalid" ? (
              <Text role="alert" className="text-destructive-text">
                {preview.detail ? `${L.invalid} ${preview.detail}` : L.invalid}
              </Text>
            ) : null}
            <Notes preview={preview} />
            <Conflicts
              conflicts={preview.conflicts}
              boards={boards}
              state={state}
              disabled={pending}
              onChange={setState}
            />
            <div
              className="flex flex-col gap-1"
              data-slot="whiteboard-combine-rules"
            >
              <Text variant="meta" tone="muted">
                {L.automatic}
              </Text>
              <Text variant="meta" tone="muted">
                {proposal.status === "changes-requested"
                  ? L.keptAsIs
                  : L.replaces}
              </Text>
            </div>
          </>
        ) : null}
      </DialogShell>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !pending) onClose(result !== null);
      }}
    >
      {shell}
    </Dialog>
  );
}

function SectionTitle({ id, children }: { id: string; children: string }) {
  return (
    <h3
      id={id}
      className={cn(
        textVariants({ variant: "meta", tone: "muted" }),
        "font-medium",
      )}
    >
      {children}
    </h3>
  );
}

/** What the combine did on its own: the copy rules' notes and the renamed additions. */
function Notes({ preview }: { preview: WhiteboardCombinePreview }) {
  const id = useId();
  const lines = [
    ...preview.notes.map(noteText),
    ...preview.renamed.map((r) => renameNote(r.from, r.to)),
  ];
  if (lines.length === 0) return null;
  return (
    <section
      aria-labelledby={id}
      data-slot="whiteboard-combine-notes"
      className="flex flex-col gap-1"
    >
      <SectionTitle id={id}>{L.notesTitle}</SectionTitle>
      <ul className="flex list-disc flex-col gap-1 pl-5">
        {lines.map((line, index) => (
          <li key={index}>
            <Text as="span">{line}</Text>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Boards = {
  yours: ReturnType<typeof readBoard>;
  published: ReturnType<typeof readBoard>;
};

/** Every change made on both sides, each with its two choices. */
function Conflicts({
  conflicts,
  boards,
  state,
  disabled,
  onChange,
}: {
  conflicts: readonly CombineConflict[];
  boards: Boards;
  state: CombineChoices;
  disabled: boolean;
  onChange: (next: CombineChoices) => void;
}) {
  const id = useId();
  if (conflicts.length === 0)
    return (
      <Text tone="muted" data-slot="whiteboard-combine-conflicts">
        {L.noConflicts}
      </Text>
    );
  return (
    <section
      aria-labelledby={id}
      data-slot="whiteboard-combine-conflicts"
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle id={id}>
          {L.conflictsTitle(conflicts.length)}
        </SectionTitle>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            size="sm"
            title={L.keepAllHint}
            disabled={disabled}
            data-slot="whiteboard-combine-all-yours"
            onClick={() => onChange(keepAll(state, conflicts, "yours"))}
          >
            {L.keepAllYours}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            title={L.keepAllHint}
            disabled={disabled}
            data-slot="whiteboard-combine-all-published"
            onClick={() => onChange(keepAll(state, conflicts, "published"))}
          >
            {L.keepAllPublished}
          </Button>
        </div>
      </div>
      <ul className="flex flex-col divide-y divide-border">
        {conflicts.map((conflict) => (
          <ConflictRow
            key={conflict.id}
            conflict={conflict}
            boards={boards}
            choice={state.choices[conflict.id]}
            disabled={disabled}
            onChoose={(side) => onChange(choose(state, conflict.id, side))}
          />
        ))}
      </ul>
    </section>
  );
}

const SIDES: readonly CombineSide[] = ["yours", "published"];

function ConflictRow({
  conflict,
  boards,
  choice,
  disabled,
  onChoose,
}: {
  conflict: CombineConflict;
  boards: Boards;
  choice: CombineSide | undefined;
  disabled: boolean;
  onChoose: (side: CombineSide) => void;
}) {
  const id = useId();
  const title = conflictTitle(conflict);
  return (
    <li
      data-slot="whiteboard-combine-conflict"
      data-conflict={conflict.id}
      data-choice={choice ?? ""}
      className="flex flex-col gap-1 py-2"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Text as="span" id={`${id}-title`} className="font-medium">
          {title}
        </Text>
        <Text as="span" id={`${id}-kind`} variant="meta" tone="muted">
          {COMBINE_KIND_LABELS[conflict.kind]}
        </Text>
      </div>
      <RadioGroup
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-kind`}
        value={choice ?? ""}
        disabled={disabled}
        onValueChange={(value) => onChoose(value as CombineSide)}
        className="grid gap-1 sm:grid-cols-2"
      >
        {SIDES.map((side) => {
          const detail = sideText(conflict, side, boards[side]);
          return (
            <div
              key={side}
              data-side={side}
              className="flex items-start gap-2 rounded-md px-2 py-1.5 hover:bg-muted"
            >
              <RadioGroupItem
                value={side}
                id={`${id}-${side}`}
                className="mt-0.5"
              />
              <Label
                htmlFor={`${id}-${side}`}
                className="flex min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 font-normal"
              >
                <span>{side === "yours" ? L.yours : L.published}</span>
                {detail ? (
                  <Text
                    as="span"
                    variant="meta"
                    tone="muted"
                    className="break-words"
                  >
                    {detail}
                  </Text>
                ) : null}
              </Label>
            </div>
          );
        })}
      </RadioGroup>
    </li>
  );
}
