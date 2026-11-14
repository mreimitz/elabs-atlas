/**
 * DG-145 step 5: the "Promote to Image asset" dialog. It reuses the Move dialog's folder list
 * (`DestinationList`) with Personal and Shared folders, leaves out the Catalog folders (an Image
 * asset is not a catalog entry), prefills the title and alt text from the
 * image's alt text, and sends one promote under one idempotency key per submission. A refusal
 * shows Atlas's own sentence (`promoteFailureMessage`).
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Dialog, FieldRow, Input, Text } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import type { ManagedDocument, ManagedFolder } from "../guards";
import {
  descendantIds,
  sharedFolderLabel,
  sharedFolderText,
  topFolders,
} from "../areas";
import {
  DestinationList,
  MOVE_LABELS,
  destinationOptions,
} from "../move-dialog";
import {
  managedClient,
  managedNavActions,
  managedNavStore,
  useKnownFolders,
  useManagedNav,
} from "../store";
import { promoteDefaults, PROMOTE_LIMITS } from "./image-inspector";
import {
  PROMOTE_LABELS,
  createPromoteKeys,
  promote,
  promoteFailureMessage,
  promoteInput,
} from "./image-promote";

// DG-298: only the Catalog area refuses an image; the former Public Components is an ordinary
// folder under Assets, which takes any kind.
const NOT_FOR_IMAGES = new Set(["catalog-root"]);

/** The folders an Image asset cannot be kept in, with everything under them. */
export function refusedFolderIds(
  folders: readonly ManagedFolder[],
): Set<string> {
  const out = new Set<string>();
  for (const folder of folders) {
    if (!folder.slot || !NOT_FOR_IMAGES.has(folder.slot)) continue;
    out.add(folder.id);
    for (const id of descendantIds(folders, folder.id)) out.add(id);
  }
  return out;
}

export function PromoteImageDialog({
  open,
  documentId,
  assetId,
  alt,
  onOpenChange,
  onPromoted,
  returnFocus,
}: {
  open: boolean;
  documentId: string;
  assetId: string;
  /** The image's alt text, for the title and alt text to start from. */
  alt: string;
  onOpenChange: (open: boolean) => void;
  /** The new Image asset; the caller rewrites the reference. */
  onPromoted: (created: ManagedDocument) => void;
  /** Called when the dialog has closed, to hand focus back to what opened it. */
  returnFocus?: () => void;
}) {
  const id = useId();
  const folders = useKnownFolders();
  const personal = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area : null,
  );
  const sharedList = useManagedNav((s) => s.shared.folders);
  const keys = useRef(createPromoteKeys(() => crypto.randomUUID()));
  const [folderId, setFolderId] = useState("");
  const [title, setTitle] = useState("");
  const [altText, setAltText] = useState("");
  const [caption, setCaption] = useState("");
  const [credit, setCredit] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const defaults = promoteDefaults(alt);
    setFolderId("");
    setTitle(defaults.title);
    setAltText(defaults.alt);
    setCaption("");
    setCredit("");
    setError(null);
    keys.current = createPromoteKeys(() => crypto.randomUUID());
    const { personal, shared } = managedNavStore.get();
    if (personal.status === "idle") void managedNavActions.loadPersonal();
    if (shared.status === "idle") void managedNavActions.loadShared();
    void managedNavActions.loadIndex();
    // Opened for one image: later alt edits do not reset the form under the person's hands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, assetId]);

  const groups = useMemo(() => {
    const refused = refusedFolderIds(folders);
    const personalIds = new Set(
      personal
        ? [personal.root.id, ...descendantIds(folders, personal.root.id)]
        : [],
    );
    return [
      {
        title: MOVE_LABELS.personal,
        options: destinationOptions(
          folders,
          personal ? [personal.root] : [],
          refused,
          (f) => (f.id === personal?.root.id ? MOVE_LABELS.personal : f.name),
        ),
      },
      {
        title: MOVE_LABELS.shared,
        options: destinationOptions(
          folders,
          topFolders(sharedList.filter((f) => !personalIds.has(f.id))),
          new Set([...refused, ...personalIds]),
          (f) => sharedFolderText(sharedFolderLabel(f)),
        ),
      },
    ];
  }, [folders, personal, sharedList]);

  const empty = groups.every((group) => group.options.length === 0);
  const ready = folderId !== "" && title.trim() !== "" && !pending;

  const submit = async () => {
    if (!ready) return;
    setPending(true);
    setError(null);
    try {
      const created = await promote(
        { promoteImage: (...args) => managedClient().promoteImage(...args) },
        keys.current,
        documentId,
        promoteInput(assetId, {
          folderId,
          title,
          alt: altText,
          caption,
          credit,
        }),
      );
      setPending(false);
      onPromoted(created);
      onOpenChange(false);
    } catch (caught) {
      setPending(false);
      setError(promoteFailureMessage(caught));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogShell
        size="md"
        data-slot="image-promote"
        title={PROMOTE_LABELS.dialogTitle}
        description={PROMOTE_LABELS.dialogDescription}
        bodyClassName="flex flex-col gap-4"
        onCloseAutoFocus={
          returnFocus
            ? (event) => {
                event.preventDefault();
                returnFocus();
              }
            : undefined
        }
        secondary={{ label: PROMOTE_LABELS.cancel, disabled: pending }}
        primary={{
          label: pending ? PROMOTE_LABELS.working : PROMOTE_LABELS.submit,
          disabled: !ready,
          busy: pending,
          onClick: () => void submit(),
        }}
      >
        {empty ? (
          <Text tone="muted">{PROMOTE_LABELS.noFolders}</Text>
        ) : (
          <DestinationList
            groups={groups}
            value={folderId}
            onValueChange={(value) => {
              setFolderId(value);
              setError(null);
            }}
            label={PROMOTE_LABELS.folder}
            disabled={pending}
            currentFolderId={null}
          />
        )}
        <Field
          id={`${id}-title`}
          label={PROMOTE_LABELS.title}
          value={title}
          max={PROMOTE_LIMITS.title}
          disabled={pending}
          onChange={setTitle}
        />
        <Field
          id={`${id}-alt`}
          label={PROMOTE_LABELS.altText}
          value={altText}
          max={PROMOTE_LIMITS.alt}
          disabled={pending}
          onChange={setAltText}
        />
        <Field
          id={`${id}-caption`}
          label={PROMOTE_LABELS.caption}
          value={caption}
          max={PROMOTE_LIMITS.caption}
          disabled={pending}
          onChange={setCaption}
        />
        <Field
          id={`${id}-credit`}
          label={PROMOTE_LABELS.credit}
          value={credit}
          max={PROMOTE_LIMITS.credit}
          disabled={pending}
          onChange={setCredit}
        />
        {error ? (
          <p role="alert" className="text-meta text-destructive">
            {error}
          </p>
        ) : null}
      </DialogShell>
    </Dialog>
  );
}

function Field({
  id,
  label,
  value,
  max,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  max: number;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <FieldRow label={label}>
      <Input
        id={id}
        value={value}
        maxLength={max}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </FieldRow>
  );
}
