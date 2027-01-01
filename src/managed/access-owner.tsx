/**
 * Changing a shared diagram's owner inside its Access dialog (DG-56; DG-197, owner decision
 * 2026-10-24: one Cancel and one Done). A folder manager, or (DG-276, owner request
 * 2026-10-29) the diagram's own owner, picks Make owner in a listed person's role menu (DG-506)
 * or, where the list cannot be edited, finds the colleague with the Share dialog's search; the
 * choice is only staged ("New · not shared until Done") and Done writes
 * it (`PUT /documents/{id}/owner`) after any change to the people list. The panel has no Cancel
 * of its own: "Keep the current owner" backs out, and the dialog's Cancel discards everything.
 * The handover takes effect at once (no accept step) and the new owner gets an inbox entry.
 */
import { useId, useState } from "react";
import { CircleAlert } from "lucide-react";
import { Alert, AlertDescription, Button, Text } from "@elabs-ai/components-ui";
import { CHOICE_LABELS } from "./access-choice";
import {
  isManagedApiError,
  managedErrorMessage,
  type ManagedClient,
} from "./client";
import type { ManagedDocument, PrincipalDisplay } from "./guards";
import { PersonButton } from "./person-card";
import { PeoplePicker } from "./people-picker";
import {
  colleagueOptions,
  SEARCH_MAX_CHARACTERS,
  SHARE_LABELS,
  SignInAgainButton,
  colleagueStatus,
  useColleagueSearch,
} from "./share-dialog";

export const OWNER_LABELS = {
  title: "Change owner",
  searchLabel: "Find the new owner by name",
  choose: (name: string) => `Make ${name} owner`,
  chooseButton: "Make owner",
  confirm: (name: string) =>
    `${name} will become this diagram’s owner when you press Done. The current owner stops being its owner. Only people who can already open this folder can be made owner.`,
  staged: (name: string) => `New owner: ${name}`,
  stagedCard: "New owner",
  keep: "Keep the current owner",
  chosen: "Chosen",
  saving: "Saving…",
  changed: (name: string) => `${name} is now this diagram’s owner.`,
  refused: "That person can’t be made owner.",
  stale:
    "This diagram changed while you were choosing. It has been reloaded; choose the new owner again.",
} as const;

/** What a refused owner change says, and whether the diagram must be reloaded first. */
export function ownerChangeRefusal(error: unknown): {
  message: string;
  reload: boolean;
} {
  if (isManagedApiError(error)) {
    // Never says why: an unsuitable person, a lost right and a missing diagram read the same.
    if (error.status === 404)
      return { message: OWNER_LABELS.refused, reload: false };
    if (error.status === 412 || error.status === 428 || error.status === 409)
      return { message: OWNER_LABELS.stale, reload: true };
  }
  // 503 `session-read-only` and the rest use the platform's own sentences.
  return { message: managedErrorMessage(error), reload: false };
}

/**
 * Who is offered the action: a folder manager or (DG-276) the diagram's own owner (`may`), on a
 * shared diagram, when the session allows it. Never on a private draft.
 */
export function canChangeOwner(
  may: boolean,
  offeredBySession: boolean,
  visibility: ManagedDocument["visibility"],
): boolean {
  return may && offeredBySession && visibility !== "private";
}

/** The diagram as the owner action needs it: who owns it now and the ETag to send. */
export interface OwnerState {
  ownerId: string;
  etag: string;
}

/** Change the owner and say what came of it. */
export async function changeDocumentOwner(
  client: Pick<ManagedClient, "setDocumentOwner">,
  documentId: string,
  person: Pick<PrincipalDisplay, "tenantId" | "objectId" | "displayName">,
  etag: string,
): Promise<
  | { kind: "changed"; ownerId: string; etag: string; message: string }
  | { kind: "refused"; message: string; reload: boolean }
> {
  try {
    const { value, etag: next } = await client.setDocumentOwner(
      documentId,
      { type: "user", tenantId: person.tenantId, objectId: person.objectId },
      etag,
    );
    return {
      kind: "changed",
      ownerId: value.ownerId,
      etag: next,
      message: OWNER_LABELS.changed(person.displayName),
    };
  } catch (error) {
    return { kind: "refused", ...ownerChangeRefusal(error) };
  }
}

/**
 * The owner change inside the Access dialog. DG-506 (owner decision 2026-12-01: the Change owner
 * button goes): where the people list can be edited, a new owner is chosen from a listed
 * person's role menu (Make owner), a person just added too; this shows the staged choice and
 * "Keep the current owner". Where it cannot be edited (DG-276: a diagram's own owner who only
 * reads its folder), there is nobody to add, so the colleague search shows here as a field.
 * Choosing stages the person; nothing is written here.
 */
export function ChangeOwner({
  folderId,
  documentId,
  search = false,
  staged,
  onStage,
  error,
}: {
  folderId: string;
  /** DG-276: the diagram, so its own owner (not a folder manager) may search too. */
  documentId?: string;
  /** Show the colleague search (the people list cannot be edited, so no role menu offers it). */
  search?: boolean;
  staged: PrincipalDisplay | null;
  onStage: (person: PrincipalDisplay | null) => void;
  /** Why Done could not write the owner (a refusal), shown in the panel. */
  error?: string | null;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const { search: found, available } = useColleagueSearch(
    folderId,
    search ? text : "",
    undefined,
    documentId,
  );
  const results = found.kind === "results" ? found.items : [];
  const keep = () => {
    onStage(null);
    setText("");
  };

  const confirm = staged ? (
    <Alert variant="warning" role="status" data-slot="owner-confirm">
      <AlertDescription className="flex flex-col items-start gap-1">
        <span className="flex flex-wrap items-center gap-2 font-medium">
          <PersonButton
            person={{
              subjectId: staged.subjectId,
              name: staged.displayName,
            }}
            // Not the owner until Done.
            place="other"
            line={OWNER_LABELS.stagedCard}
          />
          {OWNER_LABELS.staged(staged.displayName)}
        </span>
        {/* DG-506: one wording for everything staged, as on the rows. */}
        <Text variant="meta" tone="muted">
          {CHOICE_LABELS.pending}
        </Text>
        <span>{OWNER_LABELS.confirm(staged.displayName)}</span>
      </AlertDescription>
    </Alert>
  ) : null;
  // DG-506: a refusal is one quiet line, not a red box.
  const refusal = error ? (
    <p
      role="alert"
      className="flex items-start gap-2 text-meta text-destructive"
    >
      <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      {error}
    </p>
  ) : null;
  const choice =
    confirm || refusal ? (
      <div
        className="flex flex-col items-start gap-2"
        // The staged choice comes into view, as the rows' confirmations do.
        ref={(element) =>
          staged ? element?.scrollIntoView?.({ block: "nearest" }) : undefined
        }
      >
        {confirm}
        {refusal}
        {staged ? (
          // A labelled control that is not the accent: the gray plate.
          <Button variant="secondary" onClick={keep}>
            {OWNER_LABELS.keep}
          </Button>
        ) : null}
      </div>
    ) : null;

  if (!search)
    return choice ? (
      <div className="flex flex-col items-start gap-2" data-slot="owner-change">
        {choice}
      </div>
    ) : null;
  return (
    <section
      aria-labelledby={`${id}-title`}
      data-slot="owner-change"
      data-picking=""
      className="flex flex-col gap-3"
    >
      <h3 id={`${id}-title`} className="font-medium">
        {OWNER_LABELS.title}
      </h3>
      {available ? (
        <PeoplePicker
          label={OWNER_LABELS.searchLabel}
          listLabel={SHARE_LABELS.results}
          slot="owner-search"
          listSlot="share-search-results"
          optionSlot="share-search-result"
          maxLength={SEARCH_MAX_CHARACTERS}
          value={text}
          onValueChange={setText}
          options={colleagueOptions(
            results,
            (item) =>
              staged?.objectId === item.objectId ? OWNER_LABELS.chosen : null,
            OWNER_LABELS.choose,
          )}
          onPick={(key) => {
            const item = results.find((result) => result.objectId === key);
            if (item) onStage(item);
          }}
          status={colleagueStatus(found, null)}
          footer={
            found.kind === "error" && found.signIn ? (
              <SignInAgainButton />
            ) : null
          }
        />
      ) : (
        <Text variant="meta" tone="muted" role="status">
          {SHARE_LABELS.searchUnavailable}
        </Text>
      )}
      {choice}
    </section>
  );
}
