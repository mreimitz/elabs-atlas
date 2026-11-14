/**
 * DG-262: the one person picker of a project's People tab, for *Add person* (a contributor, so
 * a co-owner, RS-23 §4 `PUT …/contributors`) and *Transfer…* (`PUT …/owner`). It stages a choice
 * and the primary button writes it, as the Access dialog's Change owner does, reusing that
 * dialog's colleague search. Given `candidates` (the owner handing over to a co-owner), the
 * dialog lists those instead of searching. A colleague found by name is chosen by their directory
 * identity (an `OwnerSelection`, as every owner change sends it), so one who never signed in to
 * Atlas can be chosen too: the server makes them an Atlas person (DG-257, contract "Safe read
 * scopes"). A listed candidate is chosen by subject id. The write runs in `onSubmit`; a refusal
 * stays in the dialog as an alert.
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Dialog,
  Input,
  Label,
  Text,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import { managedErrorMessage, type OwnerSelection } from "../client";
import {
  ColleagueResults,
  SEARCH_MAX_CHARACTERS,
  SHARE_LABELS,
  SignInAgainButton,
  colleagueStatus,
  useColleagueSearch,
} from "../share-dialog";
import { PersonAvatar } from "../person-avatar";
import type { PersonView } from "./project-view";

export const PERSON_DIALOG_LABELS = {
  search: "Find a colleague by name",
  candidates: "Co-owners",
  noCandidates:
    "No co-owner to hand over to yet. Add a person first, or ask an administrator.",
  choose: "Choose",
  chooseOf: (name: string) => `Choose ${name}`,
  chosen: "Chosen",
  staged: (name: string) => `${name} is chosen.`,
  cancel: "Cancel",
  working: "Saving…",
} as const;

export interface PersonChoice {
  /** A listed candidate's subject id, or the directory identity of a colleague found by name. */
  person: string | OwnerSelection;
  /** Their subject id when Atlas already knows it (a candidate; the caller found by name). */
  subjectId: string | null;
  displayName: string;
}

/** A refusal `onSubmit` words itself: the dialog shows its message as it stands. */
export class PersonDialogRefusal extends Error {}

/** The one key of a choice: a candidate by subject id, a search result by directory identity. */
const choiceKey = (person: string | OwnerSelection) =>
  typeof person === "string" ? `subject:${person}` : `user:${person.objectId}`;

export function ProjectPersonDialog({
  open,
  onOpenChange,
  title,
  description,
  submit,
  folderId,
  candidates,
  exclude,
  onSubmit,
  slot,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** The primary button's label. */
  submit: string;
  /** The project folder: the colleague search runs against it. */
  folderId: string;
  /** When given, only these people are offered (no search). */
  candidates?: readonly PersonView[];
  /** Subjects never offered (the owner and the contributors already on the list). */
  exclude: readonly string[];
  /** Resolve when written; throw to keep the dialog open with the error shown. */
  onSubmit: (person: PersonChoice) => Promise<void>;
  /** `data-slot` of the dialog, for tests. */
  slot: string;
}) {
  const ids = useId();
  const [text, setText] = useState("");
  const [staged, setStaged] = useState<PersonChoice | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const searching = open && candidates === undefined;
  const { search, available } = useColleagueSearch(
    folderId,
    searching ? text : "",
  );
  useEffect(() => {
    if (open) {
      setText("");
      setStaged(null);
      setError(null);
      setPending(false);
      inFlight.current = false;
    }
  }, [open]);

  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!staged || pending || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      await onSubmit(staged);
      onOpenChange(false);
    } catch (caught) {
      setError(
        caught instanceof PersonDialogRefusal
          ? caught.message
          : managedErrorMessage(caught),
      );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };

  const chooseButton = (choice: PersonChoice) => {
    const key = choiceKey(choice.person);
    return staged !== null && choiceKey(staged.person) === key ? (
      <Badge variant="secondary">{PERSON_DIALOG_LABELS.chosen}</Badge>
    ) : (
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-choose-person={key}
        aria-label={PERSON_DIALOG_LABELS.chooseOf(choice.displayName)}
        onClick={() => setStaged(choice)}
      >
        {PERSON_DIALOG_LABELS.choose}
      </Button>
    );
  };

  const offered = (candidates ?? []).filter(
    (person) => !exclude.includes(person.id),
  );
  const found =
    search.kind === "results"
      ? search.items.filter(
          (item) =>
            item.subjectId === null || !exclude.includes(item.subjectId),
        )
      : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogShell
        size="md"
        data-slot={slot}
        title={title}
        description={description}
        onSubmit={(event) => void send(event)}
        secondary={{ label: PERSON_DIALOG_LABELS.cancel }}
        primary={{
          label: pending ? PERSON_DIALOG_LABELS.working : submit,
          busy: pending,
          disabled: staged === null,
        }}
        footerStart={
          staged ? (
            <Text variant="meta" role="status">
              {PERSON_DIALOG_LABELS.staged(staged.displayName)}
            </Text>
          ) : null
        }
      >
        <div className="flex flex-col gap-3">
          {candidates !== undefined ? (
            offered.length === 0 ? (
              <Text tone="muted">{PERSON_DIALOG_LABELS.noCandidates}</Text>
            ) : (
              <ul
                aria-label={PERSON_DIALOG_LABELS.candidates}
                className="m-0 flex list-none flex-col gap-1 p-0"
              >
                {offered.map((person) => {
                  const name = person.displayName ?? person.id;
                  return (
                    <li
                      key={person.id}
                      data-candidate={person.id}
                      className="flex items-center gap-2 rounded-md border border-border px-2 py-1"
                    >
                      <PersonAvatar subjectId={person.id} name={name} />
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      {chooseButton({
                        person: person.id,
                        subjectId: person.id,
                        displayName: name,
                      })}
                    </li>
                  );
                })}
              </ul>
            )
          ) : available ? (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${ids}-search`}>
                {PERSON_DIALOG_LABELS.search}
              </Label>
              <Input
                id={`${ids}-search`}
                type="search"
                data-slot="project-person-search"
                value={text}
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="search"
                maxLength={SEARCH_MAX_CHARACTERS}
                aria-describedby={`${ids}-status`}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  // Enter searches as the user types; it never submits half a choice.
                  if (event.key === "Enter" && staged === null)
                    event.preventDefault();
                }}
              />
              <p
                id={`${ids}-status`}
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
          {candidates === undefined && found.length > 0 ? (
            <ColleagueResults
              items={found}
              action={(item) =>
                chooseButton({
                  person: {
                    type: "user",
                    tenantId: item.tenantId,
                    objectId: item.objectId,
                  },
                  subjectId: item.subjectId,
                  displayName: item.displayName,
                })
              }
            />
          ) : null}
          {error ? (
            <p role="alert" className="text-meta text-destructive">
              {error}
            </p>
          ) : null}
        </div>
      </DialogShell>
    </Dialog>
  );
}
