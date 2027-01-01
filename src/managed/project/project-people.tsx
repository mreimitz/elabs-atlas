/**
 * A project page's People section, in the page's margin (DG-260, DG-262, DG-311; RS-23 board
 * 04 "People and the apply flow"):
 *
 * - Open applications (the owner and co-owners see them), each with Approve and *Decline…*
 *   (an optional comment, `DeclineApplicationDialog`). Approval adds the person's co-owner grant
 *   and their contributor entry on the server, in one transaction.
 * - The people, one row each with the shared avatar: the owner, with *Transfer…* for the owner
 *   (to a co-owner) or an administrator (to anyone), then the contributors with the date they
 *   joined, *Add person* and × remove for co-owners (`PUT …/contributors`: the grants follow).
 * - The follower count (contributors follow automatically) with the page's Follow button.
 * - For a signed-in person who is not one of the project's people: *Apply to contribute* with a
 *   note, or, while their application is open, "Application pending" and Withdraw.
 *
 * "Make co-owner" (DG-260) stays beside a contributor who has no co-owner grant yet, for a
 * person who manages the project folder; it goes through the Access grant service as the Access
 * dialog does. Every write is the server's to allow: the section only offers what the resolved
 * project's people and the caller's folder access suggest, and shows a refusal as an alert.
 */
import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import {
  Alert,
  AlertDescription,
  Button,
  Label,
  Text,
  Textarea,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { ArrowRightLeft, Plus, X } from "lucide-react";
import { isAbort, managedErrorMessage, type OwnerSelection } from "../client";
import { readAccess } from "../access-dialog";
import { saveSharing, shareErrorMessage } from "../share-dialog";
import { formatWhen, useManagedSession } from "../session";
import { isAdministratorSession } from "../../settings/settings-tabs";
import { managedClient } from "../store";
import type { Grant } from "../guards";
import {
  APPLICATION_NOTE_MAX,
  type Application,
  type ProjectResolved,
} from "./project-guards";
import { PersonButton } from "../person-card";
import { formatReleaseDay } from "../../settings/release-timeline";
import { WithTooltip } from "../../shell/with-tooltip";
import { PROFILE_PHONE_TARGET, ProfileSection } from "../profile/profile-page";
import { DeclineApplicationDialog } from "./decline-application-dialog";
import {
  ProjectPersonDialog,
  type PersonCandidate,
} from "./project-person-dialog";
import {
  coOwnerRows,
  coOwnerSubjects,
  type ContributorView,
  type PersonView,
} from "./project-view";

export const PEOPLE_LABELS = {
  people: "People",
  owner: "Owner",
  contributor: "Contributor",
  contributors: "Contributors",
  noContributors: "No contributors yet.",
  unknownPerson: "Someone not resolved yet",
  since: (date: string) => `since ${date}`,
  coOwner: "co-owner",
  /** DG-665: the line on the card of a co-owner who does not contribute. */
  coOwnerRole: "Co-owner",
  makeCoOwner: "Make co-owner",
  makeCoOwnerOf: (name: string) => `Make ${name} a co-owner`,
  making: "Saving…",
  noGrant:
    "This person has no access entry on the project folder yet. Add them in Access first.",
  applications: "Open applications",
  applied: (when: string) => `applied ${when}`,
  /** The card's line, which stands on its own under the name. */
  appliedCard: (when: string) => `Applied ${when}`,
  approve: "Approve",
  approveOf: (name: string) => `Approve ${name}'s application`,
  decline: "Decline…",
  declineOf: (name: string) => `Decline ${name}'s application`,
  approved: (name: string) => `${name} is now a contributor`,
  decideFailed: (name: string) => `Could not decide ${name}'s application`,
  transfer: "Transfer…",
  transferTitle: "Transfer ownership",
  transferOwner:
    "Choose the new owner among the co-owners. You stay a co-owner of the folder.",
  transferAdministrator:
    "Choose anyone as the new owner; they become a co-owner of the folder if they are not one yet.",
  transferSubmit: "Make owner",
  addPerson: "Add person",
  addTitle: "Add a contributor",
  addDescription:
    "The person becomes a contributor and a co-owner of the project folder.",
  addSubmit: "Add",
  remove: (name: string) => `Remove ${name}`,
  removing: (name: string) => `Removing ${name}…`,
  followersNote: "Contributors follow automatically.",
  removeHint: (name: string) =>
    `Remove ${name}: they stop being a contributor and a co-owner`,
  apply: "Apply to contribute",
  applyOpen: "Apply to contribute…",
  applyNote: "What you would work on",
  applyPlaceholder: "Tell the owner what you would work on…",
  applyCancel: "Cancel",
  applySend: "Send application",
  applySending: "Sending…",
  applyHint:
    "One open application per person and project; the applicant is notified when it is decided.",
  applySent: "Application sent",
  tooLong: `Use at most ${APPLICATION_NOTE_MAX} characters.`,
  pending: "Application pending",
  pendingSince: (when: string) => `sent ${when}`,
  withdraw: "Withdraw",
  withdrawing: "Withdrawing…",
} as const;

type Access =
  | { kind: "none" }
  | {
      kind: "manages";
      grants: Grant[];
      inPublic: boolean;
      sharing: Parameters<typeof saveSharing>[2];
    };

function useFolderAccess(folderId: string, open: boolean) {
  const session = useManagedSession();
  const [access, setAccess] = useState<Access>({ kind: "none" });
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    readAccess(managedClient(), session, folderId, [], null, controller.signal)
      .then((read) => {
        setAccess(
          read.editable && read.grants && read.sharing
            ? {
                kind: "manages",
                grants: read.grants,
                inPublic: read.inPublic,
                sharing: read.sharing,
              }
            : { kind: "none" },
        );
      })
      .catch((error: unknown) => {
        if (!isAbort(error)) setAccess({ kind: "none" });
      });
    return () => controller.abort();
  }, [folderId, open, session, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { access, reload };
}

/**
 * The caller's own open application, for a signed-in person who is not one of the project's
 * people (`GET …/applications?status=open` answers the applicant their own). `undefined` while
 * it loads; `null` when there is none or the read is refused.
 */
function useOwnApplication(
  documentId: string,
  subjectId: string | null,
  ask: boolean,
) {
  const [mine, setMine] = useState<Application | null | undefined>(undefined);
  useEffect(() => {
    if (!ask || subjectId === null) return;
    const controller = new AbortController();
    managedClient()
      .listApplications(documentId, {
        status: "open",
        signal: controller.signal,
      })
      .then(
        (page) =>
          setMine(
            page.items.find(
              (item) =>
                item.applicant.id === subjectId && item.status === "open",
            ) ?? null,
          ),
        (error: unknown) => {
          if (!isAbort(error)) setMine(null);
        },
      );
    return () => controller.abort();
  }, [documentId, subjectId, ask]);
  return [mine, setMine] as const;
}

function PersonLine({
  person,
  detail,
  action,
}: {
  person: PersonView;
  detail: string | null;
  action?: ReactNode;
}) {
  return (
    <li
      data-person={person.id}
      className="flex min-h-10 min-w-0 items-center gap-2.5 py-1"
    >
      <PersonButton
        person={{
          subjectId: person.id,
          name: person.displayName ?? PEOPLE_LABELS.unknownPerson,
        }}
        size="md"
        place="other"
        line={detail ?? ""}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <Text className="min-w-0 truncate font-medium">
          {person.displayName ?? PEOPLE_LABELS.unknownPerson}
        </Text>
        {detail ? (
          <Text variant="meta" tone="muted">
            {detail}
          </Text>
        ) : null}
      </div>
      {action}
    </li>
  );
}

/** A caption over a group in the section (the applications, the followers, the apply flow). */
function SectionHeader({
  id,
  title,
  action,
}: {
  id: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3">
      <Text id={id} variant="caption" tone="muted" className="font-medium">
        {title}
      </Text>
      {action}
    </div>
  );
}

export function ProjectApplyForm({
  documentId,
  onSent,
  onCancel,
}: {
  documentId: string;
  onSent: (application: Application) => void;
  onCancel: () => void;
}) {
  const ids = useId();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (sending) return;
    if ([...note.trim()].length > APPLICATION_NOTE_MAX)
      return setError(PEOPLE_LABELS.tooLong);
    setSending(true);
    setError(null);
    try {
      onSent(await managedClient().applyToProject(documentId, note));
    } catch (caught) {
      setError(managedErrorMessage(caught));
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      data-slot="project-apply-form"
      className="flex flex-col gap-2"
      onSubmit={(event) => void send(event)}
    >
      <Label htmlFor={`${ids}-note`} className="sr-only">
        {PEOPLE_LABELS.applyNote}
      </Label>
      <Textarea
        id={`${ids}-note`}
        rows={3}
        autoFocus
        value={note}
        maxLength={APPLICATION_NOTE_MAX}
        placeholder={PEOPLE_LABELS.applyPlaceholder}
        aria-invalid={error !== null || undefined}
        aria-describedby={`${ids}-hint${error ? ` ${ids}-error` : ""}`}
        onChange={(event) => setNote(event.target.value)}
      />
      {error ? (
        <p
          id={`${ids}-error`}
          role="alert"
          className="text-meta text-destructive"
        >
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {PEOPLE_LABELS.applyCancel}
        </Button>
        <Button type="submit" size="sm" aria-busy={sending || undefined}>
          {sending ? PEOPLE_LABELS.applySending : PEOPLE_LABELS.applySend}
        </Button>
      </div>
      <Text id={`${ids}-hint`} variant="meta" tone="muted">
        {PEOPLE_LABELS.applyHint}
      </Text>
    </form>
  );
}

export function ProjectPeople({
  documentId,
  folderId,
  owner,
  contributors,
  applications,
  followerCount,
  etag,
  open,
  onResolved,
  onChanged,
  follow,
}: {
  documentId: string;
  folderId: string;
  owner: PersonView | null;
  contributors: readonly ContributorView[];
  /** The open applications the server showed (empty for anyone but the owner and co-owners). */
  applications: readonly Application[];
  /** Null until the server's resolved project has answered. */
  followerCount: number | null;
  /** The project file's ETag, for the contributor and owner writes. */
  etag: string | null;
  /** The section is shown: read who may manage the folder and the caller's own application. */
  open: boolean;
  /** A write answered the project, resolved: show it at once. */
  onResolved: (resolved: ProjectResolved) => void;
  /** A write that does not answer the project (a decision): read it again. */
  onChanged: () => void;
  /** The page's Follow button, on the followers row. */
  follow?: ReactNode;
}) {
  const ids = useId();
  const session = useManagedSession();
  const me = session?.subject.id ?? null;
  const administrator = isAdministratorSession(session);
  const { access, reload } = useFolderAccess(folderId, open);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [decided, setDecided] = useState<ReadonlySet<string>>(new Set());
  const [declining, setDeclining] = useState<Application | null>(null);
  const [dialog, setDialog] = useState<"add" | "transfer" | null>(null);
  const [applying, setApplying] = useState(false);
  const grantCoOwners =
    access.kind === "manages"
      ? coOwnerSubjects(access.grants)
      : new Set<string>();
  const isOwner = me !== null && owner?.id === me;
  const member =
    isOwner || (me !== null && contributors.some((p) => p.id === me));
  // Approved contributors are co-owners (RS-23 owner decision); so is anyone the folder's
  // grants make one. The server checks either way.
  const coOwner = member || (me !== null && grantCoOwners.has(me));
  const [mine, setMine] = useOwnApplication(
    documentId,
    me,
    open && me !== null && !member,
  );
  const nameOf = (person: { displayName: string | null }) =>
    person.displayName ?? PEOPLE_LABELS.unknownPerson;

  const makeCoOwner = async (subject: string) => {
    if (access.kind !== "manages") return;
    const rows = coOwnerRows(access.grants, subject, access.inPublic);
    if (rows === null) {
      setProblem(PEOPLE_LABELS.noGrant);
      return;
    }
    setBusy(subject);
    setProblem(null);
    try {
      await saveSharing(managedClient(), folderId, access.sharing, rows);
      reload();
    } catch (error) {
      setProblem(shareErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const writeContributors = async (subjects: (string | OwnerSelection)[]) => {
    const resolved = await managedClient().setProjectContributors(
      documentId,
      etag,
      subjects,
    );
    onResolved(resolved);
    reload();
  };

  const remove = async (person: ContributorView) => {
    setBusy(person.id);
    setProblem(null);
    try {
      await writeContributors(
        contributors.filter((p) => p.id !== person.id).map((p) => p.id),
      );
    } catch (error) {
      setProblem(managedErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const approve = async (application: Application) => {
    setBusy(application.id);
    try {
      await managedClient().decideApplication(documentId, application.id, {
        decision: "approve",
      });
      setDecided((set) => new Set(set).add(application.id));
      toast.success(PEOPLE_LABELS.approved(application.applicant.displayName));
      onChanged();
      reload();
    } catch (error) {
      toast.error(
        PEOPLE_LABELS.decideFailed(application.applicant.displayName),
        { description: managedErrorMessage(error) },
      );
    } finally {
      setBusy(null);
    }
  };

  const withdraw = async (application: Application) => {
    setBusy(application.id);
    setProblem(null);
    try {
      await managedClient().decideApplication(documentId, application.id, {
        decision: "withdraw",
      });
      setMine(null);
    } catch (error) {
      setProblem(managedErrorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const shownApplications = applications.filter(
    (application) => !decided.has(application.id),
  );
  // The owner hands over to a co-owner: the contributors, and anyone else the folder's grants
  // make one (with a name to show).
  const transferCandidates: PersonCandidate[] = [
    ...contributors.map((p) => ({
      ...p,
      role: grantCoOwners.has(p.id)
        ? `${PEOPLE_LABELS.contributor} · ${PEOPLE_LABELS.coOwnerRole}`
        : PEOPLE_LABELS.contributor,
    })),
    ...(access.kind === "manages"
      ? access.grants
          .filter(
            (grant) =>
              grant.principal.type === "user" &&
              grant.role === "folder-owner" &&
              grant.principal.subjectId !== null &&
              !contributors.some((p) => p.id === grant.principal.subjectId),
          )
          .map((grant) => ({
            id: grant.principal.subjectId ?? "",
            displayName: grant.principal.displayName,
            role: PEOPLE_LABELS.coOwnerRole,
          }))
      : []),
  ];

  return (
    <ProfileSection slot="project-people" title={PEOPLE_LABELS.people}>
      {problem ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      {shownApplications.length > 0 ? (
        <div
          role="group"
          aria-labelledby={`${ids}-applications`}
          data-slot="project-applications"
          className="flex flex-col gap-2"
        >
          <SectionHeader
            id={`${ids}-applications`}
            title={PEOPLE_LABELS.applications}
          />
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {shownApplications.map((application) => {
              const name = application.applicant.displayName;
              return (
                <li
                  key={application.id}
                  data-application={application.id}
                  className="flex flex-col gap-2 border-t border-rule pt-2 first:border-t-0 first:pt-0"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <PersonButton
                      person={{
                        subjectId: application.applicant.id,
                        name,
                      }}
                      size="md"
                      place="other"
                      line={PEOPLE_LABELS.appliedCard(
                        formatWhen(application.createdAt),
                      )}
                    />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <Text className="truncate font-medium">{name}</Text>
                      <Text variant="meta" tone="muted">
                        {PEOPLE_LABELS.applied(
                          formatWhen(application.createdAt),
                        )}
                      </Text>
                    </div>
                  </div>
                  {application.note ? (
                    <Text
                      variant="meta"
                      className="text-pretty whitespace-pre-line"
                    >
                      {`“${application.note}”`}
                    </Text>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      data-slot="project-application-approve"
                      aria-label={PEOPLE_LABELS.approveOf(name)}
                      disabled={busy !== null}
                      onClick={() => void approve(application)}
                    >
                      {PEOPLE_LABELS.approve}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      data-slot="project-application-decline"
                      aria-label={PEOPLE_LABELS.declineOf(name)}
                      disabled={busy !== null}
                      onClick={() => setDeclining(application)}
                    >
                      {PEOPLE_LABELS.decline}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      <ul data-part="people" className="m-0 flex list-none flex-col p-0">
        {owner ? (
          <PersonLine
            person={owner}
            detail={[
              PEOPLE_LABELS.owner,
              grantCoOwners.has(owner.id) ? PEOPLE_LABELS.coOwner : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            action={
              isOwner || administrator ? (
                <WithTooltip label={PEOPLE_LABELS.transfer}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-slot="project-transfer"
                    aria-label={PEOPLE_LABELS.transfer}
                    onClick={() => setDialog("transfer")}
                  >
                    <ArrowRightLeft aria-hidden="true" />
                    <span className="sr-only">{PEOPLE_LABELS.transfer}</span>
                  </Button>
                </WithTooltip>
              ) : null
            }
          />
        ) : null}
        {contributors.map((person) => {
          const isCoOwner = grantCoOwners.has(person.id);
          const name = nameOf(person);
          return (
            <PersonLine
              key={person.id}
              person={person}
              detail={[
                PEOPLE_LABELS.contributor,
                person.since
                  ? // A calendar day ("2026-09-12"), as the releases write theirs.
                    PEOPLE_LABELS.since(formatReleaseDay(person.since))
                  : null,
                isCoOwner ? PEOPLE_LABELS.coOwner : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              action={
                <>
                  {access.kind === "manages" && !isCoOwner ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      data-make-co-owner={person.id}
                      aria-label={PEOPLE_LABELS.makeCoOwnerOf(name)}
                      disabled={busy !== null}
                      onClick={() => void makeCoOwner(person.id)}
                    >
                      {busy === person.id
                        ? PEOPLE_LABELS.making
                        : PEOPLE_LABELS.makeCoOwner}
                    </Button>
                  ) : null}
                  {coOwner ? (
                    <WithTooltip label={PEOPLE_LABELS.removeHint(name)}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        data-remove-contributor={person.id}
                        aria-label={
                          busy === person.id
                            ? PEOPLE_LABELS.removing(name)
                            : PEOPLE_LABELS.remove(name)
                        }
                        aria-busy={busy === person.id || undefined}
                        disabled={busy !== null}
                        onClick={() => void remove(person)}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </WithTooltip>
                  ) : null}
                </>
              }
            />
          );
        })}
      </ul>
      {contributors.length === 0 ? (
        <Text variant="meta" tone="muted">
          {PEOPLE_LABELS.noContributors}
        </Text>
      ) : null}
      {coOwner ? (
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn("-ms-2", PROFILE_PHONE_TARGET)}
            data-slot="project-add-person"
            onClick={() => setDialog("add")}
          >
            <Plus aria-hidden="true" />
            {PEOPLE_LABELS.addPerson}
          </Button>
        </div>
      ) : null}
      {followerCount !== null ? (
        <div
          data-slot="project-followers"
          className="flex min-h-10 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3"
        >
          <Text variant="meta" tone="muted" className="min-w-0 flex-1">
            {PEOPLE_LABELS.followersNote}
          </Text>
          {follow}
        </div>
      ) : null}
      {me !== null && !member && mine !== undefined ? (
        <div
          role="group"
          aria-labelledby={`${ids}-apply`}
          data-slot="project-apply"
          className="flex flex-col gap-2 border-t border-border pt-3"
        >
          <SectionHeader id={`${ids}-apply`} title={PEOPLE_LABELS.apply} />
          {mine ? (
            <div
              data-slot="project-application-pending"
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <Text className="font-medium">{PEOPLE_LABELS.pending}</Text>
                <Text variant="meta" tone="muted">
                  {PEOPLE_LABELS.pendingSince(formatWhen(mine.createdAt))}
                </Text>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-slot="project-application-withdraw"
                aria-busy={busy === mine.id || undefined}
                disabled={busy !== null}
                onClick={() => void withdraw(mine)}
              >
                {busy === mine.id
                  ? PEOPLE_LABELS.withdrawing
                  : PEOPLE_LABELS.withdraw}
              </Button>
            </div>
          ) : applying ? (
            <ProjectApplyForm
              documentId={documentId}
              onCancel={() => setApplying(false)}
              onSent={(application) => {
                setApplying(false);
                setMine(application);
                toast.success(PEOPLE_LABELS.applySent);
              }}
            />
          ) : (
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-slot="project-apply-open"
                onClick={() => setApplying(true)}
              >
                {PEOPLE_LABELS.applyOpen}
              </Button>
            </div>
          )}
        </div>
      ) : null}
      {declining ? (
        <DeclineApplicationDialog
          applicant={declining.applicant.displayName}
          open
          onOpenChange={(next) => {
            if (!next) setDeclining(null);
          }}
          onSubmit={async (comment) => {
            await managedClient().decideApplication(documentId, declining.id, {
              decision: "decline",
              comment,
            });
            setDecided((set) => new Set(set).add(declining.id));
            onChanged();
          }}
        />
      ) : null}
      <ProjectPersonDialog
        open={dialog === "add"}
        onOpenChange={(next) => setDialog(next ? "add" : null)}
        slot="project-add-person-dialog"
        title={PEOPLE_LABELS.addTitle}
        description={PEOPLE_LABELS.addDescription}
        submit={PEOPLE_LABELS.addSubmit}
        folderId={folderId}
        exclude={[
          ...(owner ? [owner.id] : []),
          ...contributors.map((p) => p.id),
        ]}
        onSubmit={(person) =>
          writeContributors([...contributors.map((p) => p.id), person.person])
        }
      />
      <ProjectPersonDialog
        open={dialog === "transfer"}
        onOpenChange={(next) => setDialog(next ? "transfer" : null)}
        slot="project-transfer-dialog"
        title={PEOPLE_LABELS.transferTitle}
        description={
          administrator && !isOwner
            ? PEOPLE_LABELS.transferAdministrator
            : PEOPLE_LABELS.transferOwner
        }
        submit={PEOPLE_LABELS.transferSubmit}
        folderId={folderId}
        candidates={administrator ? undefined : transferCandidates}
        exclude={owner ? [owner.id] : []}
        onSubmit={async (person) => {
          onResolved(
            await managedClient().setProjectOwner(
              documentId,
              etag,
              person.person,
            ),
          );
          reload();
        }}
      />
    </ProfileSection>
  );
}
