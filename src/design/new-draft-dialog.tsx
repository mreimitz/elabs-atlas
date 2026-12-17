/**
 * DG-326: "New draft" in the Design area. A draft starts from a version that exists, the latest
 * or an earlier one, and lands in the person's Personal area for them to edit and send for review;
 * a brand-new design belongs to the visual editors. The server decides again whether this person
 * may draft here, and refuses with nothing written.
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
  SelectItem,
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
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!documentId) return;
    const controller = new AbortController();
    setVersions({ status: "loading" });
    setPublicationId("");
    setError(null);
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
  }, [documentId, attempt]);
  const chosen = useMemo(
    () =>
      versions.status === "ready"
        ? versions.items.find((item) => item.publicationId === publicationId)
        : undefined,
    [versions, publicationId],
  );
  const pack = packages?.find((entry) =>
    entry.members.some((member) => member.documentId === documentId),
  );
  const start = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!chosen || busy) return;
    setBusy(true);
    setError(null);
    managedClient()
      .createDesignDraft({ sourcePublicationId: chosen.publicationId })
      .then(
        (draft) => {
          toast.success(draftNotice(draft, chosen));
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
            isManagedApiError(caught) &&
              (caught.status === 403 || caught.status === 404)
              ? NEW_DRAFT_LABELS.refused
              : refusalDetail(managedErrorMessage(caught)),
          );
        },
      );
  };
  const noun = SECTION_NOUN[section];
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
        disabled: !chosen || busy,
        slot: "new-draft-start",
      }}
    >
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${id}-design`}>{noun}</Label>
        <Select value={documentId} onValueChange={setDocumentId}>
          <SelectTrigger
            id={`${id}-design`}
            className="w-full min-w-0"
            data-slot="new-draft-design"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {entries.map((entry) => (
              <SelectItem key={entry.document.id} value={entry.document.id}>
                {entry.document.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        {versions.status === "failed" ? (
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
              <Skeleton
                className="h-8 w-full"
                role="status"
                aria-label={NEW_DRAFT_LABELS.loading}
                data-slot="new-draft-versions-loading"
              />
            ) : (
              <Select value={publicationId} onValueChange={setPublicationId}>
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
        {chosen && !chosen.latest ? (
          <Text variant="meta" tone="muted" data-slot="new-draft-earlier">
            {pack ? NEW_DRAFT_LABELS.earlierPackaged : NEW_DRAFT_LABELS.earlier}
          </Text>
        ) : null}
      </div>
      {pack ? (
        <Text variant="meta" tone="muted" data-slot="new-draft-package">
          {NEW_DRAFT_LABELS.packaged(packageLabel(pack))}
        </Text>
      ) : null}
      {error ? (
        <Alert variant="destructive" data-slot="new-draft-refused">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </DialogShell>
  );
}
