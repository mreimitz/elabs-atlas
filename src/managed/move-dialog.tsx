/**
 * "Move to…" for a managed folder or document (DG-73 step 4): pick a destination in Personal
 * or Shared with me, let the server preview the move, then commit exactly that preview.
 * DG-299: an item in the Catalog moves only within the Catalog, to a folder the person manages
 * (`moveDestinationGroups`).
 *
 * - The preview (`POST …/move-preview`) reports whether the move widens who can see the item
 *   (`broadensAccess`) and whether it is blocked because it may show someone else's
 *   unpublished versions to new people (`blockedRestrictedHistory`). A widening move needs an explicit confirmation checkbox;
 *   the commit then sends `acknowledgeExposure: true`, otherwise always `false`. When people
 *   come to read the mover's own unpublished drafts (`opensDrafts`, always with
 *   `broadensAccess`), the same checkbox names the drafts (`ExposureWarning`).
 * - DG-132: when the preview's `locksOutDiagramUsers` is true, the dialog shows the lockout
 *   warning with an "I understand" checkbox; Move stays disabled until it is ticked and the
 *   commit then sends `acknowledgeLockout: true`.
 * - The commit (`POST …/move`) sends the preview's source ETag as `If-Match` and its
 *   destination ETag in the body, so it applies only to the state the person saw. A stale or
 *   expired preview is refused (409/412); the dialog asks to check again.
 */
import {
  announceDesignChange,
  MOVE_TOAST_ID,
  moveDocumentBack,
} from "./move-design-toast";
import { useEffect, useId, useMemo, useState } from "react";
import { Folder, FolderLock, ShieldAlert } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Checkbox,
  Dialog,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { LockoutWarning } from "./lockout-warning";
import { isManagedApiError, managedErrorMessage } from "./client";
import { AREA_LABELS } from "./areas";
import type { ManagedDocument, ManagedFolder, MovePreview } from "./guards";
import {
  moveDestinationGroups,
  type DestinationGroup,
  type MoveTarget,
} from "./move-destinations";
import { formatWhen, managesFolder, useManagedSession } from "./session";

export {
  CATALOG_ENTERING_KINDS,
  destinationOptions,
  moveDestinationGroups,
  type DestinationGroup,
  type DestinationOption,
  type MoveTarget,
} from "./move-destinations";
import {
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "./store";

export const MOVE_LABELS = {
  title: (name: string) => `Move “${name}”`,
  description:
    "Choose where it goes. Atlas checks the move first and tells you if anyone may get more access.",
  // The destination groups are named like the sidebar's areas.
  personal: AREA_LABELS.personal,
  shared: AREA_LABELS.shared,
  catalog: AREA_LABELS.catalog,
  destinations: "Destination folder",
  none: "There is no other folder you can move this to yet.",
  current: "current location",
  check: "Check move",
  checking: "Checking…",
  move: "Move",
  moving: "Moving…",
  cancel: "Cancel",
  moved: "Moved",
  stays:
    "Atlas found nobody who gets more access from this move. People who have access only through the current place may lose it.",
  broadensTitle: "This move may give more access",
  broadens:
    "After this move, at least one person or group may be able to see or do more than today. The new folder can be the reason, or sharing set on an item itself. This can include published diagrams, and new reviewers may also see earlier proposals for diagrams.",
  confirm: "I understand that this move may give more access.",
  draftsTitle: "More people may be able to read your drafts",
  drafts:
    "After this move, more people may be able to read your unpublished drafts, not only what you published.",
  confirmDrafts: "I understand that more people may be able to read my drafts.",
  blockedTitle: "This move is not possible",
  blocked:
    "This move may show unpublished versions by someone else to people who cannot see them now. Choose another folder.",
  expires: (when: string) => `This check is valid until ${when}.`,
  expired: "This check has expired. Check the move again.",
  stale:
    "Something changed since the check. Check the move again before moving.",
  refused:
    "Atlas did not move it: something changed since the check, or the move may show unpublished versions by someone else to people who cannot see them now. Check the move again, or choose another folder.",
  busy: "You have too many move checks open. Wait a few minutes, then try again.",
} as const;

/**
 * The sentence for a refused preview or commit. A commit `conflict` is a stale or consumed
 * preview, a widening move without acknowledgement, or one that would expose other people's
 * drafts; 412 is a stale source ETag; 429 is too many live previews for this person.
 */
export function moveErrorMessage(error: unknown): string {
  if (isManagedApiError(error)) {
    if (error.code === "conflict") return MOVE_LABELS.refused;
    if (
      error.code === "precondition-failed" ||
      error.code === "precondition-required"
    )
      return MOVE_LABELS.stale;
    if (error.code === "capacity-exceeded") return MOVE_LABELS.busy;
  }
  return managedErrorMessage(error);
}

type Step =
  | { kind: "choose" }
  | { kind: "checking" }
  | { kind: "previewed"; preview: MovePreview }
  | { kind: "moving"; preview: MovePreview };

/**
 * What the person confirms before a move that widens access: once for one item or for several.
 * The server says only that access widens and whether drafts open, never whether somebody gains a
 * role as well, so with drafts the title and the checkbox speak of the drafts alone.
 */
export function ExposureWarning({
  drafts,
  acknowledged,
  onAcknowledgedChange,
  disabled = false,
}: {
  drafts: boolean;
  acknowledged: boolean;
  onAcknowledgedChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <Alert variant="warning">
      <ShieldAlert aria-hidden="true" />
      <AlertTitle>
        {drafts ? MOVE_LABELS.draftsTitle : MOVE_LABELS.broadensTitle}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <span>{MOVE_LABELS.broadens}</span>
        {drafts ? <span>{MOVE_LABELS.drafts}</span> : null}
        <span className="flex items-start gap-2">
          <Checkbox
            id={`${id}-ack`}
            checked={acknowledged}
            disabled={disabled}
            onCheckedChange={(value) => onAcknowledgedChange(value === true)}
          />
          <Label htmlFor={`${id}-ack`} className="font-normal">
            {drafts ? MOVE_LABELS.confirmDrafts : MOVE_LABELS.confirm}
          </Label>
        </span>
      </AlertDescription>
    </Alert>
  );
}

export function MoveDialog({
  target,
  onOpenChange,
  onMoved,
}: {
  target: MoveTarget | null;
  onOpenChange: (open: boolean) => void;
  onMoved?: (moved: ManagedFolder | ManagedDocument) => void;
}) {
  const folders = useKnownFolders();
  const session = useManagedSession();
  const personal = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area : null,
  );
  const sharedList = useManagedNav((s) => s.shared.folders);
  const [destination, setDestination] = useState<string>("");
  const [step, setStep] = useState<Step>({ kind: "choose" });
  const [acknowledged, setAcknowledged] = useState(false);
  const [lockoutAcknowledged, setLockoutAcknowledged] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setDestination(target.preview?.destinationFolderId ?? "");
    setStep(
      target.preview
        ? { kind: "previewed", preview: target.preview }
        : { kind: "choose" },
    );
    setAcknowledged(false);
    setLockoutAcknowledged(false);
    setError(null);
    // The destinations are the sidebar's areas, which may never have loaded (a phone's closed
    // navigation sheet, a direct link); subfolders deeper than the area lists come from the
    // folder index.
    const { personal, shared } = managedNavStore.get();
    if (personal.status === "idle") void managedNavActions.loadPersonal();
    if (shared.status === "idle") void managedNavActions.loadShared();
    void managedNavActions.loadIndex();
  }, [target]);

  const groups = useMemo(
    () =>
      moveDestinationGroups({
        target,
        folders,
        manages: (folder) => managesFolder(session, folder, folders),
        personalRoot: personal?.root ?? null,
        sharedList,
      }),
    [folders, personal, session, sharedList, target],
  );

  const preview =
    step.kind === "previewed" || step.kind === "moving" ? step.preview : null;
  const blocked = preview?.blockedRestrictedHistory === true;
  const needsAck = preview?.broadensAccess === true;
  const locksOut = preview?.locksOutDiagramUsers === true;
  const unacknowledged =
    (needsAck && !acknowledged) || (locksOut && !lockoutAcknowledged);
  const choose = (value: string) => {
    setDestination(value);
    setStep({ kind: "choose" });
    setAcknowledged(false);
    setLockoutAcknowledged(false);
    setError(null);
  };

  const check = async () => {
    if (!target || !destination) return;
    setStep({ kind: "checking" });
    setError(null);
    setAcknowledged(false);
    setLockoutAcknowledged(false);
    try {
      const result = await managedClient().previewMove(
        target.kind,
        target.id,
        destination,
      );
      setStep({ kind: "previewed", preview: result });
    } catch (caught) {
      setStep({ kind: "choose" });
      setError(moveErrorMessage(caught));
    }
  };

  const commit = async () => {
    if (!target || !preview || blocked || unacknowledged) return;
    if (Date.parse(preview.expiresAt) <= Date.now()) {
      setStep({ kind: "choose" });
      return setError(MOVE_LABELS.expired);
    }
    setStep({ kind: "moving", preview });
    setError(null);
    try {
      const { value } = await managedClient().commitMove(
        target.kind,
        target.id,
        {
          previewId: preview.id,
          destinationFolderId: preview.destinationFolderId,
          expectedDestinationEtag: preview.destinationEtag,
          acknowledgeExposure: needsAck && acknowledged,
          acknowledgeLockout: locksOut && lockoutAcknowledged,
        },
        preview.sourceEtag,
      );
      toast.success(MOVE_LABELS.moved, { id: MOVE_TOAST_ID });
      const from = target.currentFolderId;
      if (target.kind === "document" && from)
        void announceDesignChange({
          client: managedClient,
          documentId: target.id,
          fromFolderId: from,
          toFolderId: preview.destinationFolderId,
          errorMessage: moveErrorMessage,
          show: toast,
          showError: toast.error,
          undo: async () => {
            const done = await moveDocumentBack(managedClient, target.id, from);
            if (done) await managedNavActions.refreshAll();
            return done;
          },
        });
      onMoved?.(value);
      onOpenChange(false);
    } catch (caught) {
      setStep({ kind: "choose" });
      setAcknowledged(false);
      setLockoutAcknowledged(false);
      setError(moveErrorMessage(caught));
    }
  };

  const busy = step.kind === "checking" || step.kind === "moving";
  const empty = groups.every((group) => group.options.length === 0);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!busy) onOpenChange(open);
      }}
    >
      <DialogShell
        size="md"
        data-slot="managed-move"
        className="flex max-h-[90dvh] flex-col"
        title={target ? MOVE_LABELS.title(target.name) : ""}
        description={MOVE_LABELS.description}
        bodyClassName="flex min-h-0 flex-1 flex-col gap-4"
        secondary={{ label: MOVE_LABELS.cancel, disabled: busy }}
        primary={
          preview
            ? {
                label:
                  step.kind === "moving"
                    ? MOVE_LABELS.moving
                    : MOVE_LABELS.move,
                disabled: busy || blocked || unacknowledged,
                busy: step.kind === "moving",
                onClick: () => void commit(),
              }
            : {
                label:
                  step.kind === "checking"
                    ? MOVE_LABELS.checking
                    : MOVE_LABELS.check,
                disabled: !destination || busy,
                busy: step.kind === "checking",
                onClick: () => void check(),
              }
        }
      >
        {empty ? (
          <Text tone="muted">{MOVE_LABELS.none}</Text>
        ) : (
          <DestinationList
            groups={groups}
            value={destination}
            onValueChange={choose}
            label={MOVE_LABELS.destinations}
            disabled={busy}
            currentFolderId={target?.currentFolderId ?? null}
          />
        )}
        {preview ? (
          <section
            aria-live="polite"
            data-slot="managed-move-preview"
            className="flex flex-col gap-3"
          >
            {blocked ? (
              <Alert variant="destructive">
                <ShieldAlert aria-hidden="true" />
                <AlertTitle>{MOVE_LABELS.blockedTitle}</AlertTitle>
                <AlertDescription>{MOVE_LABELS.blocked}</AlertDescription>
              </Alert>
            ) : needsAck ? (
              <ExposureWarning
                drafts={preview.opensDrafts === true}
                acknowledged={acknowledged}
                onAcknowledgedChange={setAcknowledged}
                disabled={busy}
              />
            ) : locksOut ? null : (
              <Text>{MOVE_LABELS.stays}</Text>
            )}
            {locksOut && !blocked ? (
              <LockoutWarning
                acknowledged={lockoutAcknowledged}
                onAcknowledgedChange={setLockoutAcknowledged}
                disabled={busy}
              />
            ) : null}
            <Text variant="meta" tone="muted">
              {MOVE_LABELS.expires(formatWhen(preview.expiresAt))}
            </Text>
          </section>
        ) : null}
        {error ? (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

/**
 * The destination folders to choose from, one group per area, indented by depth (Move to…,
 * Publish to Public…). The folder an item is in now is shown but cannot be chosen.
 */
export function DestinationList({
  groups,
  value,
  onValueChange,
  label,
  disabled,
  currentFolderId,
}: {
  groups: readonly DestinationGroup[];
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  disabled: boolean;
  currentFolderId: string | null;
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const query = search.trim().toLocaleLowerCase();
  const shown = groups.map((group) => ({
    ...group,
    options: group.options.filter(
      (option) =>
        !query ||
        `${option.label} ${option.path ?? ""}`
          .toLocaleLowerCase()
          .includes(query),
    ),
  }));
  return (
    <div className="flex flex-col gap-3">
      <Input
        aria-label="Search destination folders"
        placeholder="Search folder name or path…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        disabled={disabled}
      />
      {!shown.some((group) => group.options.length) ? (
        <Text tone="muted">No destination folders match.</Text>
      ) : null}
      <RadioGroup
        value={value}
        onValueChange={onValueChange}
        aria-label={label}
        disabled={disabled}
        className="flex flex-col gap-3"
      >
        {shown.map((group) =>
          group.options.length > 0 ? (
            <fieldset key={group.title} className="flex flex-col gap-1">
              <legend className="mb-1 text-meta font-medium text-muted-foreground">
                {group.title}
              </legend>
              {group.options.map((option) => {
                const optionId = `${id}-${option.folder.id}`;
                const current = option.folder.id === currentFolderId;
                return (
                  <div
                    key={option.folder.id}
                    className="flex items-center gap-2 rounded-sm py-0.5"
                    style={{
                      paddingInlineStart: `${option.depth * 1.25}rem`,
                    }}
                  >
                    <RadioGroupItem
                      id={optionId}
                      value={option.folder.id}
                      disabled={current}
                    />
                    <Label
                      htmlFor={optionId}
                      className="flex min-w-0 items-center gap-2 font-normal"
                    >
                      {option.folder.accessMode === "restricted" ? (
                        <FolderLock
                          aria-hidden="true"
                          className="size-4 shrink-0"
                        />
                      ) : (
                        <Folder
                          aria-hidden="true"
                          className="size-4 shrink-0"
                        />
                      )}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{option.label}</span>
                        {option.path ? (
                          <span className="text-meta text-muted-foreground break-words">
                            {option.path}
                          </span>
                        ) : null}
                      </span>
                      {current ? (
                        <span className="text-meta text-muted-foreground">
                          ({MOVE_LABELS.current})
                        </span>
                      ) : null}
                    </Label>
                  </div>
                );
              })}
            </fieldset>
          ) : null,
        )}
      </RadioGroup>
    </div>
  );
}
