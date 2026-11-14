/**
 * Changing a shared diagram's owner inside its Access dialog (DG-56; DG-197, owner decision
 * 2026-10-24: one Cancel and one Done). A folder manager, or (DG-276, owner request
 * 2026-10-29) the diagram's own owner, finds the colleague with the Share dialog's search and
 * chooses them; the choice is only staged ("Not saved yet") and Done writes
 * it (`PUT /documents/{id}/owner`) after any change to the people list. The panel has no Cancel
 * of its own: "Keep the current owner" backs out, and the dialog's Cancel discards everything.
 * The handover takes effect at once (no accept step) and the new owner gets an inbox entry.
 */
import { useId, useState } from "react";
import { UserCog } from "lucide-react";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Input,
  Label,
  Text,
} from "@elabs-ai/components-ui";
import {
  isManagedApiError,
  managedErrorMessage,
  type ManagedClient,
} from "./client";
import type { ManagedDocument, PrincipalDisplay } from "./guards";
import { PersonAvatar } from "./person-avatar";
import {
  ColleagueResults,
  SEARCH_MAX_CHARACTERS,
  SHARE_LABELS,
  SignInAgainButton,
  colleagueStatus,
  useColleagueSearch,
} from "./share-dialog";

export const OWNER_LABELS = {
  change: "Change owner…",
  title: "Change owner",
  searchLabel: "Find the new owner by name",
  choose: (name: string) => `Make ${name} owner`,
  chooseButton: "Make owner",
  confirm: (name: string) =>
    `${name} will become this diagram’s owner when you press Done. The current owner stops being its owner. Only people who can already open this folder can be made owner.`,
  staged: (name: string) => `New owner: ${name}`,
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
 * "Change owner…" and, once pressed, the colleague search (`picking`, held by the dialog so it
 * can keep a single way out while it is open). Choosing a colleague stages them; nothing is
 * written here.
 */
export function ChangeOwner({
  folderId,
  documentId,
  picking,
  onPicking,
  staged,
  onStage,
  error,
}: {
  folderId: string;
  /** DG-276: the diagram, so its own owner (not a folder manager) may search too. */
  documentId?: string;
  picking: boolean;
  onPicking: (picking: boolean) => void;
  staged: PrincipalDisplay | null;
  onStage: (person: PrincipalDisplay | null) => void;
  /** Why Done could not write the owner (a refusal), shown in the panel. */
  error?: string | null;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const { search, available } = useColleagueSearch(
    folderId,
    picking ? text : "",
    undefined,
    documentId,
  );
  const keep = () => {
    onStage(null);
    onPicking(false);
    setText("");
  };

  const confirm = staged ? (
    <Alert variant="warning" role="status" data-slot="owner-confirm">
      <AlertDescription className="flex flex-col items-start gap-1">
        <span className="flex flex-wrap items-center gap-2 font-medium">
          <PersonAvatar
            subjectId={staged.subjectId}
            name={staged.displayName}
          />
          {OWNER_LABELS.staged(staged.displayName)}
          <Badge variant="info">{SHARE_LABELS.pending}</Badge>
        </span>
        <span>{OWNER_LABELS.confirm(staged.displayName)}</span>
      </AlertDescription>
    </Alert>
  ) : null;
  const refusal = error ? (
    <Alert variant="destructive" role="alert">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  ) : null;

  if (!picking)
    return (
      <div className="flex flex-col items-start gap-2" data-slot="owner-change">
        {confirm}
        {refusal}
        <span className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => onPicking(true)}>
            <UserCog aria-hidden="true" />
            {OWNER_LABELS.change}
          </Button>
          {staged ? (
            <Button variant="ghost" onClick={keep}>
              {OWNER_LABELS.keep}
            </Button>
          ) : null}
        </span>
      </div>
    );
  return (
    <section
      aria-labelledby={`${id}-title`}
      data-slot="owner-change"
      data-picking=""
      className="flex flex-col gap-3 rounded-md border border-border p-3"
    >
      <h3 id={`${id}-title`} className="font-medium">
        {OWNER_LABELS.title}
      </h3>
      {available ? (
        <div className="flex flex-col gap-1">
          <Label htmlFor={`${id}-search`}>{OWNER_LABELS.searchLabel}</Label>
          <Input
            id={`${id}-search`}
            type="search"
            data-slot="owner-search"
            // "Change owner…" is gone once pressed: the search takes keyboard focus from it.
            autoFocus
            value={text}
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="search"
            maxLength={SEARCH_MAX_CHARACTERS}
            aria-describedby={`${id}-status`}
            onChange={(event) => setText(event.target.value)}
          />
          <p
            id={`${id}-status`}
            role="status"
            aria-live="polite"
            className="text-meta text-muted-foreground"
          >
            {colleagueStatus(search, null)}
          </p>
          {search.kind === "error" && search.signIn ? (
            <SignInAgainButton />
          ) : null}
        </div>
      ) : (
        <Text variant="meta" tone="muted" role="status">
          {SHARE_LABELS.searchUnavailable}
        </Text>
      )}
      {search.kind === "results" && search.items.length > 0 ? (
        <ColleagueResults
          items={search.items}
          action={(item) =>
            staged?.objectId === item.objectId ? (
              <Badge variant="secondary">{OWNER_LABELS.chosen}</Badge>
            ) : (
              <Button
                size="sm"
                variant="outline"
                aria-label={OWNER_LABELS.choose(item.displayName)}
                onClick={() => onStage(item)}
              >
                {OWNER_LABELS.chooseButton}
              </Button>
            )
          }
        />
      ) : null}
      <div
        className="flex flex-col items-start gap-2"
        // The staged choice comes into view, as the rows' confirmations do.
        ref={(element) =>
          staged ? element?.scrollIntoView?.({ block: "nearest" }) : undefined
        }
      >
        {confirm}
        {refusal}
        <Button variant="ghost" onClick={keep}>
          {OWNER_LABELS.keep}
        </Button>
      </div>
    </section>
  );
}
