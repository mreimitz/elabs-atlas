/**
 * DG-326: "New draft" in the Design area. A draft starts from a version that exists, the latest
 * or an earlier one, and lands in the person's Personal area for them to edit and send for review.
 * The server decides again whether this person may draft here, and refuses with nothing written.
 *
 * DG-548: the draft is the next version of what it starts from, or a separate design under a name
 * of its own that leaves the original as it is. On the Themes page a whole theme package is
 * offered beside the single themes.
 */
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  Label,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import {
  isAbort,
  isManagedApiError,
  managedErrorMessage,
  refusalDetail,
} from "../managed/client";
import type { DesignDraft } from "../managed/guards";
import { managedClient } from "../managed/store";
import { navigate } from "../routes/use-hash";
import { DialogShell } from "../shell/dialog-shell";
import type { DesignSectionKey } from "./design-data";
import {
  DesignNameField,
  designNameRefusal,
  StartChoice,
  typedDesignName,
  type DesignNameRefusal,
} from "./design-start-fields";
import {
  packageLabel,
  shortVersion,
  versionWhen,
  type DesignPackage,
} from "./design-model";
import {
  loadDesignVersions,
  type DesignEntry,
  type DesignVersionChoice,
} from "./design-source";

const SECTION_NOUN: Record<DesignSectionKey, string> = {
  themes: "Theme",
  stories: "Story design",
  documents: "Document design",
};

export const NEW_DRAFT_LABELS = {
  title: (section: DesignSectionKey) =>
    `New ${SECTION_NOUN[section].toLowerCase()} draft`,
  description:
    "A draft is your private copy of a published version. Nobody else sees it until you send it for review.",
  version: "Starts from",
  latest: "latest",
  versionOption: (version: DesignVersionChoice) =>
    `${shortVersion(version.version)}${version.latest ? ", latest" : ""}, ${versionWhen(version.publishedAt)}`,
  loading: "Reading the versions",
  loadFailed: "The versions did not load.",
  retry: "Try again",
  earlier:
    "This starts from an earlier version. To be approved, its version number must still go past the latest.",
  earlierPackaged: "This starts from an earlier version.",
  /** DG-547: a design in a theme package is changed and sent for review with it. */
  packaged: (label: string) =>
    `Part of the ${label} theme package. The draft opens there, and the package goes for review as one.`,
  start: "Start draft",
  starting: "Starting draft…",
  cancel: "Cancel",
  close: "Close",
  refused:
    "You can no longer start a draft of this design. Nothing was created.",
  started: (version: string | null) =>
    version
      ? `Draft started. Raise its version above ${shortVersion(version)} before you send it for review.`
      : "Draft started.",
  /** DG-548: what the draft becomes once it is approved. */
  purpose: "What the draft becomes",
  next: "The next version",
  nextHint: "Once approved, it replaces the version people use now.",
  separate: (noun: string) => `A separate ${noun}`,
  separateHint:
    "A copy under its own name, starting at version 1.0.0. The original stays as it is.",
  name: "Name",
  namePlaceholder: "For example, Spring campaign",
  id: (noun: string) => `${noun.slice(0, 1).toUpperCase()}${noun.slice(1)} id`,
  idHelp: "Other work names it by this id. It cannot change later.",
  packageIdHelp:
    "The designs in the package are renamed with it. It cannot change later.",
  themes: "Themes",
  packages: "Theme packages",
  packageVersion: (version: string) => `${shortVersion(version)}, latest`,
  startedSeparate: "Draft started. Send it for review to publish it.",
  startedPackage: "The theme package's draft is open.",
  /** DG-547: the package's draft already held this design; Atlas keeps that work. */
  reopened: (version: string) =>
    `You already have a draft of this design, started from ${shortVersion(version)}. It opens as you left it.`,
} as const;

/** What the notice says once the draft is open: only a design on its own sets its own version. */
export function draftNotice(
  draft: Pick<
    DesignDraft,
    "packageDraftId" | "sourceVersion" | "currentVersion"
  >,
  chosen: Pick<DesignVersionChoice, "version">,
): string {
  if (draft.packageDraftId === null)
    return NEW_DRAFT_LABELS.started(draft.currentVersion);
  return draft.sourceVersion && draft.sourceVersion !== chosen.version
    ? NEW_DRAFT_LABELS.reopened(draft.sourceVersion)
    : NEW_DRAFT_LABELS.started(null);
}

type Purpose = "next" | "separate";

type Versions =
  | { status: "loading" }
  | { status: "failed"; message: string }
  | { status: "ready"; items: DesignVersionChoice[] };

export function NewDraftDialog({
  section,
  entries,
  packages,
  onClose,
  onCloseAutoFocus,
}: {
  /** The section a draft starts in; null keeps the dialog closed. */
  section: DesignSectionKey | null;
  /** The designs of that section. */
  entries: readonly DesignEntry[];
  /** DG-547: the theme packages; a draft of a design in one opens the package's draft. */
  packages?: readonly DesignPackage[];
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  return (
    <Dialog
      open={section !== null}
      onOpenChange={(open) => (open ? undefined : onClose())}
    >
      {section ? (
        <NewDraftBody
          key={section}
          section={section}
          entries={entries}
          packages={packages}
          onClose={onClose}
          onCloseAutoFocus={onCloseAutoFocus}
        />
      ) : null}
    </Dialog>
  );
}

function NewDraftBody({
  section,
  entries,
  packages,
  onClose,
  onCloseAutoFocus,
}: {
  section: DesignSectionKey;
  entries: readonly DesignEntry[];
  packages?: readonly DesignPackage[];
  onClose: () => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const id = useId();
  const [documentId, setDocumentId] = useState(entries[0]?.document.id ?? "");
  const [versions, setVersions] = useState<Versions>({ status: "loading" });
  const [publicationId, setPublicationId] = useState("");
  const [purpose, setPurpose] = useState<Purpose>("next");
  const [typed, setTyped] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DesignNameRefusal | null>(null);
  // A whole package, chosen on the Themes page: it starts from its current version only.
  const offered = section === "themes" ? (packages ?? []) : [];
  const whole = offered.find((entry) => entry.documentId === documentId);
  const readsVersions = documentId !== "" && !whole;
  useEffect(() => {
    if (!readsVersions) return;
    const controller = new AbortController();
    setVersions({ status: "loading" });
    setPublicationId("");
    loadDesignVersions(managedClient(), documentId, controller.signal).then(
      (items) => {
        if (controller.signal.aborted) return;
        setVersions({ status: "ready", items });
        setPublicationId(items[0]?.publicationId ?? "");
      },
      (caught: unknown) => {
        if (controller.signal.aborted || isAbort(caught)) return;
        setVersions({
          status: "failed",
          message: managedErrorMessage(caught),
        });
      },
    );
    return () => controller.abort();
  }, [documentId, readsVersions, attempt]);
  const chosen = useMemo(
    () =>
      versions.status === "ready"
        ? versions.items.find((item) => item.publicationId === publicationId)
        : undefined,
    [versions, publicationId],
  );
  const separate = purpose === "separate";
  const pack = packages?.find((entry) =>
    entry.members.some((member) => member.documentId === documentId),
  );
  const asNew = separate ? typedDesignName(typed) : null;
  const ready = Boolean(whole || chosen) && (!separate || asNew !== null);
  const noun = whole ? "theme package" : SECTION_NOUN[section].toLowerCase();
  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || busy) return;
    const own = asNew ? { asNew } : {};
    setBusy(true);
    setError(null);
    managedClient()
      .createDesignDraft(
        whole
          ? { packageId: whole.documentId, ...own }
          : { sourcePublicationId: chosen!.publicationId, ...own },
      )
      .then(
        (draft) => {
          toast.success(
            asNew
              ? NEW_DRAFT_LABELS.startedSeparate
              : whole
                ? NEW_DRAFT_LABELS.startedPackage
                : draftNotice(draft, chosen!),
          );
          onClose();
          navigate({
            kind: "managed",
            view: "document",
            id: draft.packageDraftId ?? draft.id,
          });
        },
        (caught: unknown) => {
          setBusy(false);
          setError(
            asNew
              ? designNameRefusal(caught, asNew.name, {
                  noun,
                  refused: NEW_DRAFT_LABELS.refused,
                })
              : {
                  text:
                    isManagedApiError(caught) &&
                    (caught.status === 403 || caught.status === 404)
                      ? NEW_DRAFT_LABELS.refused
                      : refusalDetail(managedErrorMessage(caught)),
                  takenId: null,
                },
          );
        },
      );
  };
  const themeItems = entries.map((entry) => (
    <SelectItem key={entry.document.id} value={entry.document.id}>
      {entry.document.title}
    </SelectItem>
  ));
  return (
    <DialogShell
      data-dialog="new-draft"
      size="md"
      title={NEW_DRAFT_LABELS.title(section)}
      description={NEW_DRAFT_LABELS.description}
      closeLabel={NEW_DRAFT_LABELS.close}
      bodyClassName="flex flex-col gap-4"
      onSubmit={start}
      onCloseAutoFocus={onCloseAutoFocus}
      secondary={{ label: NEW_DRAFT_LABELS.cancel }}
      primary={{
        label: busy ? NEW_DRAFT_LABELS.starting : NEW_DRAFT_LABELS.start,
        busy,
        disabled: !ready || busy,
        slot: "new-draft-start",
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${id}-design`}>{SECTION_NOUN[section]}</Label>
        <Select
          value={documentId}
          onValueChange={(next) => {
            setDocumentId(next);
            setError(null);
          }}
        >
          <SelectTrigger
            id={`${id}-design`}
            className="w-full min-w-0"
            data-slot="new-draft-design"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {offered.length ? (
              <>
                <SelectGroup>
                  <SelectLabel>{NEW_DRAFT_LABELS.themes}</SelectLabel>
                  {themeItems}
                </SelectGroup>
                <SelectGroup>
                  <SelectLabel>{NEW_DRAFT_LABELS.packages}</SelectLabel>
                  {offered.map((entry) => (
                    <SelectItem key={entry.documentId} value={entry.documentId}>
                      {packageLabel(entry)}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </>
            ) : (
              themeItems
            )}
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        {whole ? (
          <Text variant="meta" tone="muted" data-slot="new-draft-whole">
            {NEW_DRAFT_LABELS.version}{" "}
            {NEW_DRAFT_LABELS.packageVersion(whole.version)}
          </Text>
        ) : versions.status === "failed" ? (
          <Alert variant="destructive" data-slot="new-draft-versions-failed">
            <AlertDescription className="flex flex-col items-start gap-2">
              <span>
                {NEW_DRAFT_LABELS.loadFailed} {versions.message}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAttempt((n) => n + 1)}
              >
                {NEW_DRAFT_LABELS.retry}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <>
            <Label htmlFor={`${id}-version`}>{NEW_DRAFT_LABELS.version}</Label>
            {versions.status === "loading" ? (
              // The picker's own height (`SelectTrigger`, h-9): the dialog does not jump.
              <Skeleton
                className="h-9 w-full"
                role="status"
                aria-label={NEW_DRAFT_LABELS.loading}
                data-slot="new-draft-versions-loading"
              />
            ) : (
              <Select
                value={publicationId}
                onValueChange={(next) => {
                  setPublicationId(next);
                  setError(null);
                }}
              >
                <SelectTrigger
                  id={`${id}-version`}
                  className="w-full min-w-0"
                  data-slot="new-draft-version"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {versions.items.map((item) => (
                    <SelectItem
                      key={item.publicationId}
                      value={item.publicationId}
                    >
                      {NEW_DRAFT_LABELS.versionOption(item)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </>
        )}
        {!whole && !separate && chosen && !chosen.latest ? (
          <Text variant="meta" tone="muted" data-slot="new-draft-earlier">
            {pack ? NEW_DRAFT_LABELS.earlierPackaged : NEW_DRAFT_LABELS.earlier}
          </Text>
        ) : null}
      </div>
      <StartChoice<Purpose>
        slot="new-draft-purpose"
        label={NEW_DRAFT_LABELS.purpose}
        value={purpose}
        onValue={(next) => {
          setPurpose(next);
          setError(null);
        }}
        options={[
          {
            value: "next",
            label: NEW_DRAFT_LABELS.next,
            hint: pack
              ? NEW_DRAFT_LABELS.packaged(packageLabel(pack))
              : NEW_DRAFT_LABELS.nextHint,
          },
          {
            value: "separate",
            label: NEW_DRAFT_LABELS.separate(noun),
            hint: NEW_DRAFT_LABELS.separateHint,
          },
        ]}
      />
      {separate ? (
        <DesignNameField
          slot="new-draft"
          label={NEW_DRAFT_LABELS.name}
          idLabel={NEW_DRAFT_LABELS.id(noun)}
          help={
            whole ? NEW_DRAFT_LABELS.packageIdHelp : NEW_DRAFT_LABELS.idHelp
          }
          placeholder={NEW_DRAFT_LABELS.namePlaceholder}
          value={typed}
          onValue={(value) => {
            setTyped(value);
            setError(null);
          }}
          refusal={error}
        />
      ) : error ? (
        <Alert variant="destructive" data-slot="new-draft-refused">
          <AlertDescription>{error.text}</AlertDescription>
        </Alert>
      ) : null}
    </DialogShell>
  );
}
