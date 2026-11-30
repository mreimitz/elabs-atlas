/**
 * Owner 2026-10-28 — the explorer's "Upload icon…" in Public › Catalog: a name and an SVG or PNG.
 * In a vendor's folder the picture becomes a new item of that vendor filed in the folder
 * (`catalogService.createEntry`, e.g. "Data Cloud" in Salesforce › Analytics); at the catalog's top
 * level and in Uploaded images it joins the uploaded images (`catalogService.uploadImage`), as the
 * entry editor's image picker adds one.
 */
import { useId, useRef, useState } from "react";
import { Upload } from "lucide-react";
import {
  Button,
  Dialog,
  Input,
  Label,
  Text,
  toast,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { catalogService } from "../catalog/catalog-service";
import { imageSlug, readImageFile } from "../catalog/image-picker";

export const ICON_UPLOAD_LABELS = {
  title: "Upload icon",
  intoFolder: (place: string) =>
    `Add a new item to ${place}, drawn by your own SVG or PNG. Every diagram can use it.`,
  intoImages:
    "Add your own SVG or PNG to Uploaded images. Every diagram can use it.",
  name: "Name",
  file: "Choose SVG or PNG…",
  replace: "Choose another file…",
  noFile: "No file chosen.",
  preview: "Chosen picture",
  submit: "Upload",
  saving: "Uploading…",
  added: (name: string) => `"${name}" added to the catalog`,
  needsLetters: "Use letters or numbers in the name.",
  failed: "The icon could not be added. Try again.",
} as const;

/** Where the upload goes: a vendor's folder (`vendor` and `folder` set), or Uploaded images. */
export type IconUploadTarget =
  | { kind: "item"; vendor: string; folder: string; place: string }
  | { kind: "image" };

/** A file name's words, for the Name field: `data-cloud_v2.svg` → `data cloud v2`. */
const fileWords = (fileName: string): string =>
  fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[-_]+/g, " ")
    .trim()
    .slice(0, 80);

export function CatalogIconUploadDialog({
  target,
  onOpenChange,
  returnFocus,
}: {
  /** Open while set. */
  target: IconUploadTarget | null;
  onOpenChange: (open: boolean) => void;
  /** Opened from a menu that is gone by the time it closes. */
  returnFocus: () => void;
}) {
  const [name, setName] = useState("");
  const [data, setData] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const ids = { name: useId(), error: useId(), file: useId() };
  // Each opening starts empty. Closing keeps what the dialog shows, its folder included, so a
  // dialog on its way out never shows another folder or wipes a refusal.
  const [openedFor, setOpenedFor] = useState<IconUploadTarget | null>(null);
  const [place, setPlace] = useState<IconUploadTarget | null>(target);
  if (target !== openedFor) {
    setOpenedFor(target);
    if (target !== null) {
      setPlace(target);
      setName("");
      setData(null);
      setError("");
    }
  }
  const shown = target ?? place;

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    const read = await readImageFile(file);
    if ("problem" in read) {
      setError(read.problem);
      return;
    }
    setError("");
    setData(read.data);
    if (!name.trim()) setName(fileWords(file.name));
  };

  const upload = async () => {
    if (!target || !data || saving) return;
    const label = name.trim();
    if (target.kind === "image" && !imageSlug(label)) {
      setError(ICON_UPLOAD_LABELS.needsLetters);
      return;
    }
    setSaving(true);
    setError("");
    try {
      if (target.kind === "item")
        await catalogService.createEntry({
          vendor: target.vendor,
          folder: target.folder,
          name: label,
          data,
        });
      else await catalogService.uploadImage(imageSlug(label), data);
      toast.success(ICON_UPLOAD_LABELS.added(label));
      onOpenChange(false);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : ICON_UPLOAD_LABELS.failed,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !saving) onOpenChange(false);
      }}
    >
      <DialogShell
        size="md"
        title={ICON_UPLOAD_LABELS.title}
        description={
          shown?.kind === "item"
            ? ICON_UPLOAD_LABELS.intoFolder(shown.place)
            : ICON_UPLOAD_LABELS.intoImages
        }
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        secondary={{ label: "Cancel", disabled: saving }}
        primary={{
          label: saving ? ICON_UPLOAD_LABELS.saving : ICON_UPLOAD_LABELS.submit,
          disabled: !name.trim() || !data,
          busy: saving,
        }}
        onSubmit={() => void upload()}
      >
        <div className="grid gap-4" data-slot="catalog-icon-upload">
          <div className="grid gap-2">
            <Label htmlFor={ids.name}>{ICON_UPLOAD_LABELS.name}</Label>
            <Input
              id={ids.name}
              autoFocus
              value={name}
              maxLength={80}
              disabled={saving}
              onChange={(event) => {
                setName(event.target.value);
                // A new name makes the last refusal obsolete.
                setError("");
              }}
              aria-describedby={error ? ids.error : undefined}
            />
          </div>
          <div className="flex items-center gap-3">
            {data ? (
              <img
                src={data}
                alt={ICON_UPLOAD_LABELS.preview}
                className="size-12 shrink-0 rounded-md border border-border object-contain p-1"
              />
            ) : null}
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              aria-describedby={ids.file}
              onClick={() => fileInput.current?.click()}
            >
              <Upload aria-hidden="true" />
              {data ? ICON_UPLOAD_LABELS.replace : ICON_UPLOAD_LABELS.file}
            </Button>
            {data ? null : (
              <Text id={ids.file} variant="meta" tone="muted">
                {ICON_UPLOAD_LABELS.noFile}
              </Text>
            )}
            <input
              ref={fileInput}
              type="file"
              accept=".svg,.png,image/svg+xml,image/png"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              data-slot="catalog-icon-file"
              onChange={(event) => {
                void chooseFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </div>
          {error ? (
            <Text
              id={ids.error}
              role="alert"
              variant="body"
              className="text-destructive"
            >
              {error}
            </Text>
          ) : null}
        </div>
      </DialogShell>
    </Dialog>
  );
}
