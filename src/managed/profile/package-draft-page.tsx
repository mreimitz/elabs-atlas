/**
 * DG-547 (RS-41 build plan 2026-12-06 §6): a theme package draft's page. It lists the package's
 * designs, marks the ones the draft changes and opens each one's own editor; the package's
 * version is the one number a person sets (the server steps each changed design's own version
 * when the package is submitted), and Submit package sends everything for review as one.
 *
 * The page to read carries Submit package; the Form (Edit) the version field, where the version
 * the change needs is offered and never set for the person; Source shows the YAML beside it.
 * What submitting would publish is the server's answer for the saved draft
 * (`getDesignDraftPackage`), read again after every save.
 */
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Heading,
  IconButton,
  Input,
  Label,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { Pencil } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import {
  MEMBER_SECTION,
  MEMBER_WORDS,
  memberVersions,
  packageLabel,
} from "../../design/design-model";
import { NEW_DRAFT_LABELS } from "../../design/new-draft-dialog";
import { NewPackageMemberDialog } from "../../design/new-package-member-dialog";
import { shortVersion } from "../../design/short-version.mjs";
import { navigate } from "../../routes/use-hash";
import { openAction } from "../action-host";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
  refusalDetail,
} from "../client";
import { BlockedAction } from "../../design/design-shared";
import { openPackageDraft } from "../design-draft-package";
import { useShownManagedDocument } from "../document-store";
import { markdownTextActions } from "../editing/use-managed-editing";
import type { DesignPackageBump } from "../guards";
import { useMarkdownText } from "../markdown-document-workspace";
import { managedClient } from "../store";
import {
  isPackageVersion,
  packageDraftRows,
  readPackageDraft,
  withPackageVersion,
  type PackageDraftRow,
} from "./package-draft-model";
import type { ProfilePageProps } from "./profile-area";
import { PROFILE_PHONE_TARGET, ProfilePageFrame } from "./profile-page";
import { PackageChecks } from "./package-draft-checks";
import { CHECK_WORDS, readPackageChecks } from "./package-checks-model";
import { useHostedDesign } from "./use-hosted-design";

export const PACKAGE_DRAFT_LABELS = {
  kind: "Theme package",
  published: (version: string) => `published version ${shortVersion(version)}`,
  version: "Package version",
  versionLine: (version: string) => `Package version ${version}`,
  versionInvalid: "Write the version as three numbers, such as 1.2.0.",
  versionSource:
    "This version line cannot be changed here. Change it in Source.",
  takeVersion: (version: string) => `Use ${version}`,
  designs: "Designs",
  addDesign: "Add design",
  submit: "Submit package",
  checking: "Checking what this package would publish…",
  checkFailed: "Atlas could not check this package.",
  retry: "Try again",
  problems: "Before you can submit",
  outdated:
    "This theme package has a newer version than this draft started from. Open a new package draft and make the change there.",
  newDraft: "New draft",
  unreadable: "This file cannot be read as a theme package. Fix it in Source.",
  edit: (title: string) => `Edit ${title}`,
} as const;

type Check =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; bump: DesignPackageBump | null };

/** The server's answer for the saved draft, read again when its head changes. */
function usePackageCheck(documentId: string | null, headId: string | null) {
  const [check, setCheck] = useState<Check>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (documentId === null || headId === null) return;
    const controller = new AbortController();
    managedClient()
      .getDesignDraftPackage(documentId, controller.signal)
      .then(
        ({ bump }) => {
          if (!controller.signal.aborted) setCheck({ status: "ready", bump });
        },
        (error: unknown) => {
          if (controller.signal.aborted || isAbort(error)) return;
          setCheck({ status: "failed", message: managedErrorMessage(error) });
        },
      );
    return () => controller.abort();
  }, [documentId, headId, attempt]);
  return { check, retry: () => setAttempt((n) => n + 1) };
}

export function PackageDraftPage({ path, form, readOnly }: ProfilePageProps) {
  const text = useMarkdownText();
  const shown = useShownManagedDocument(path);
  const { hosted } = useHostedDesign();
  const mayEdit = !readOnly && Boolean(shown?.permissions.edit);
  const head = shown?.head ?? null;
  const { check, retry } = usePackageCheck(
    mayEdit && shown ? shown.document.id : null,
    head?.id ?? null,
  );
  const bump = check.status === "ready" ? check.bump : null;
  const [adding, setAdding] = useState(false);
  const maySubmit = shown?.document.lineage
    ? shown.permissions.submit
    : shown?.permissions.publish;
  const packageId = shown?.document.lineage?.sourceDocumentId ?? null;
  const pack = hosted?.data.packages?.find(
    (entry) => entry.documentId === packageId,
  );
  const draft = useMemo(() => readPackageDraft(text), [text]);
  // DG-609: the imported values still marked Check this; none until a file was imported.
  const marks = useMemo(() => readPackageChecks(text), [text]);
  const rows = useMemo(
    () => packageDraftRows(draft, pack, bump),
    [draft, pack, bump],
  );
  // The answer speaks for the draft on screen: saved, and checked since.
  const current =
    bump !== null &&
    Boolean(shown?.settled) &&
    bump.packageDraftRevisionId === head?.id;
  // Packages never merge: a newer published version needs a new package draft.
  const outdated =
    bump !== null &&
    head !== null &&
    head.reviewBasePublicationId !== null &&
    head.reviewBasePublicationId !== bump.expectedPublicationId;
  const title = packageLabel({
    name: draft?.name ?? shown?.document.title ?? "",
    label: draft?.label ?? null,
  });
  return (
    <ProfilePageFrame
      kind="design-package"
      label={title}
      form={form}
      slot="package-draft"
      busy={mayEdit && check.status === "loading"}
    >
      <header className="flex min-w-0 flex-wrap items-start gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <Heading level={1} size="title" className="min-w-0 break-words">
            {title}
          </Heading>
          <Text variant="meta" tone="muted">
            {[
              PACKAGE_DRAFT_LABELS.kind,
              ...((bump?.currentVersion ?? pack?.version)
                ? [
                    PACKAGE_DRAFT_LABELS.published(
                      (bump?.currentVersion ?? pack?.version)!,
                    ),
                  ]
                : []),
            ].join(" · ")}
          </Text>
          {draft?.description ? <Text>{draft.description}</Text> : null}
        </div>
        {/* While editing, the bar's Done is the screen's one accent. */}
        {!form && mayEdit && shown && maySubmit
          ? (() => {
              const submit = (
                <Button
                  className={PROFILE_PHONE_TARGET}
                  aria-haspopup="dialog"
                  disabled={
                    !current || !bump?.ok || outdated || marks.length > 0
                  }
                  data-slot="package-submit"
                  onClick={() =>
                    openAction({
                      // DG-548: a new package has no published one to change: it is proposed into Design.
                      kind: shown.document.lineage ? "submit" : "publish",
                      document: shown.document,
                      head: shown.head,
                    })
                  }
                >
                  {PACKAGE_DRAFT_LABELS.submit}
                </Button>
              );
              return marks.length > 0 ? (
                <BlockedAction reason={CHECK_WORDS.submitReason(marks.length)}>
                  {submit}
                </BlockedAction>
              ) : (
                submit
              );
            })()
          : null}
      </header>
      {draft === null ? (
        <Alert variant="destructive" data-slot="package-unreadable">
          <AlertDescription>{PACKAGE_DRAFT_LABELS.unreadable}</AlertDescription>
        </Alert>
      ) : form && mayEdit ? (
        <VersionField
          text={text}
          version={draft.version ?? ""}
          suggested={bump?.suggestedVersion ?? null}
        />
      ) : draft.version ? (
        <Text data-slot="package-version" data-version={draft.version}>
          {PACKAGE_DRAFT_LABELS.versionLine(draft.version)}
        </Text>
      ) : null}
      {mayEdit && draft !== null ? (
        check.status === "failed" ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3"
            data-slot="package-check-failed"
          >
            <Text>
              {PACKAGE_DRAFT_LABELS.checkFailed} {check.message}
            </Text>
            <Button variant="secondary" size="sm" onClick={retry}>
              {PACKAGE_DRAFT_LABELS.retry}
            </Button>
          </div>
        ) : outdated && packageId ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-3"
            data-slot="package-outdated"
          >
            <Text>{PACKAGE_DRAFT_LABELS.outdated}</Text>
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                void openPackageDraft({ packageId, packageDraftId: null })
              }
            >
              {PACKAGE_DRAFT_LABELS.newDraft}
            </Button>
          </div>
        ) : (
          <Problems
            checking={check.status === "loading"}
            problems={bump?.problems ?? []}
          />
        )
      ) : null}
      {shown && marks.length > 0 ? (
        <PackageChecks
          marks={marks}
          documentId={shown.document.id}
          headId={head?.id ?? null}
          mayConfirm={mayEdit && Boolean(shown.settled)}
        />
      ) : null}
      <section
        aria-label={PACKAGE_DRAFT_LABELS.designs}
        className="flex min-w-0 flex-col gap-2"
      >
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <Heading level={2} size="subtitle">
            {PACKAGE_DRAFT_LABELS.designs}
          </Heading>
          {/* DG-551: beside the list it lengthens. It writes the saved package, so text not yet
              saved waits, and an outdated draft takes no more work. */}
          {mayEdit && shown && draft !== null && !outdated ? (
            <Button
              variant="secondary"
              size="sm"
              className={PROFILE_PHONE_TARGET}
              aria-haspopup="dialog"
              disabled={!shown.settled}
              data-slot="package-add-design"
              onClick={() => setAdding(true)}
            >
              {PACKAGE_DRAFT_LABELS.addDesign}
            </Button>
          ) : null}
        </div>
        <ul className="m-0 flex list-none flex-col p-0">
          {rows.map((row) => (
            <MemberRow
              key={`${row.kind}:${row.name}`}
              row={row}
              title={
                hosted?.entries.get(`${MEMBER_SECTION[row.kind]}:${row.name}`)
                  ?.document.title ??
                packageLabel({ name: row.name, label: null })
              }
              // An outdated package's designs would open in a newer package draft.
              mayEdit={
                mayEdit &&
                (!outdated || (row.edit !== null && "draftId" in row.edit))
              }
            />
          ))}
        </ul>
      </section>
      {shown ? (
        <NewPackageMemberDialog
          open={adding}
          packageDraftId={shown.document.id}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </ProfilePageFrame>
  );
}

function Problems({
  checking,
  problems,
}: {
  checking: boolean;
  problems: readonly string[];
}) {
  if (checking)
    return (
      <Text role="status" tone="muted" data-slot="package-checking">
        {PACKAGE_DRAFT_LABELS.checking}
      </Text>
    );
  if (!problems.length) return null;
  return (
    <div
      role="status"
      className="flex min-w-0 flex-col gap-1"
      data-slot="package-problems"
    >
      <Text className="font-medium">{PACKAGE_DRAFT_LABELS.problems}</Text>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {problems.map((problem) => (
          <li key={problem} className="text-body break-words">
            {problem}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The package's version: written when the person leaves the field, as one change of one value. */
function VersionField({
  text,
  version,
  suggested,
}: {
  text: string;
  version: string;
  suggested: string | null;
}) {
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const shown = typed ?? version;
  const invalid = !isPackageVersion(shown);
  const write = (value: string) => {
    if (!isPackageVersion(value)) return;
    setTyped(null);
    if (value.trim() === version) return;
    const next = withPackageVersion(text, value);
    if (next === null) toast.error(PACKAGE_DRAFT_LABELS.versionSource);
    else markdownTextActions.setText(next);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{PACKAGE_DRAFT_LABELS.version}</Label>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Input
          id={id}
          value={shown}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${id}-error` : undefined}
          className="w-32 tabular-nums"
          data-slot="package-version-input"
          onChange={(event) => setTyped(event.target.value)}
          onBlur={() => write(shown)}
          onKeyDown={(event) => {
            if (event.key === "Enter") write(shown);
            if (event.key === "Escape") setTyped(null);
          }}
        />
        {suggested && suggested !== shown.trim() ? (
          <Button
            variant="secondary"
            className={PROFILE_PHONE_TARGET}
            data-slot="package-version-suggested"
            onClick={() => write(suggested)}
          >
            {PACKAGE_DRAFT_LABELS.takeVersion(suggested)}
          </Button>
        ) : null}
      </div>
      {invalid ? (
        <p
          id={`${id}-error`}
          className="m-0 text-caption text-destructive-text"
        >
          {PACKAGE_DRAFT_LABELS.versionInvalid}
        </p>
      ) : null}
    </div>
  );
}

function MemberRow({
  row,
  title,
  mayEdit,
}: {
  row: PackageDraftRow;
  title: string;
  mayEdit: boolean;
}) {
  const [opening, setOpening] = useState(false);
  const { edit } = row;
  const open = () => {
    if (!edit || opening) return;
    if ("draftId" in edit) {
      navigate({ kind: "managed", view: "document", id: edit.draftId });
      return;
    }
    setOpening(true);
    managedClient()
      .createDesignDraft({ sourcePublicationId: edit.publicationId })
      .then(
        (draft) =>
          navigate({ kind: "managed", view: "document", id: draft.id }),
        (error: unknown) => {
          setOpening(false);
          toast.error(
            isManagedApiError(error) &&
              (error.status === 403 || error.status === 404)
              ? NEW_DRAFT_LABELS.refused
              : refusalDetail(managedErrorMessage(error)),
          );
        },
      );
  };
  const versions = memberVersions(row.currentVersion, row.nextVersion);
  return (
    <li
      className="flex min-h-11 min-w-0 items-center gap-3 border-t border-rule py-2"
      data-package-member={`${row.kind}:${row.name}`}
      data-package-change={row.change ?? undefined}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 break-words text-body text-foreground">
            {title}
          </span>
          {row.change ? (
            <Badge variant="secondary">{MEMBER_WORDS.change[row.change]}</Badge>
          ) : null}
        </div>
        <Text variant="meta" tone="muted">
          {[MEMBER_WORDS.kind[row.kind], ...(versions ? [versions] : [])].join(
            " · ",
          )}
        </Text>
      </div>
      {mayEdit && edit ? (
        <IconButton
          variant="ghost"
          size="icon-sm"
          className="max-sm:size-11"
          label={PACKAGE_DRAFT_LABELS.edit(title)}
          icon={<Pencil aria-hidden="true" />}
          disabled={opening}
          onClick={open}
          data-slot="package-member-edit"
        />
      ) : null}
    </li>
  );
}
