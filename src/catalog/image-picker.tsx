/**
 * DG-97 — choose a catalog entry's image: any image in the library (the shipped packs, the
 * uploaded `custom/*` images and, where allowed, the Lucide glyphs), or a new SVG or PNG uploaded
 * into the library (`POST /api/catalog/image`). The picker only chooses; the entry editor saves.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  Button,
  Dialog,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Text,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { ServiceLogo } from "@elabs-ai/components-icons";
import { Upload } from "lucide-react";
import { originalLogo } from "../icons/library-sync";
import { ICON_INDEX, PICKER_PACKS } from "../icons/register-packs";
import { ArchMark } from "../nodes/arch-mark";
import { DialogShell } from "../shell/dialog-shell";
import { catalogService, LUCIDE_VENDOR, useCatalog } from "./catalog-service";

export const PICKER_LABELS = {
  title: "Choose an image",
  description:
    "Pick any image in the library, or upload your own SVG or PNG. An upload joins the library, so every diagram can use it.",
  search: "Search images",
  searchPlaceholder: "Product, vendor or name",
  pack: "Library section",
  all: "All images",
  uploaded: "Uploaded",
  glyphs: "Glyphs",
  results: "Images",
  more: (shown: number, total: number) =>
    `Showing ${shown} of ${total}. Search to narrow the list.`,
  none: "No image matches.",
  upload: "Upload SVG or PNG…",
  uploadName: "Name in the library",
  uploadHint: (name: string) => `Saved as custom/${name || "…"}.`,
  uploadAdd: "Add to library",
  uploading: "Uploading…",
  uploadCancel: "Discard",
  added: "Image added to the library",
  uploadFailed: "The image could not be added",
  tooLarge: "An image may be at most 512 KB.",
  wrongType: "Choose an SVG or PNG file.",
  use: "Use image",
  cancel: "Cancel",
} as const;

/** The server's limit (`MAX_IMAGE_BYTES`), checked here first for a quick answer. */
const MAX_IMAGE_BYTES = 512 * 1024;
const LIMIT = 120;
const UPLOADED = "custom";

interface Choice {
  name: string;
  label: string;
  pack: string;
}

/** `My Logo (v2).svg` → `my-logo-v2`. */
export function imageSlug(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

/** While typing: lowercase letters, digits and hyphens, but trailing hyphens kept. */
const typedSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .slice(0, 64);

/**
 * An image's own mark even when its logo is replaced: the "original" a product returns to. Falls
 * back to the resolved mark for a name with no own image.
 */
export function OriginalMark({ name, size }: { name: string; size: number }) {
  const own = originalLogo(name);
  return own ? (
    <ServiceLogo decorative name={name} size={size} logos={{ [name]: own }} />
  ) : (
    <ArchMark icon={name} size={size} />
  );
}

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
}

/**
 * A chosen SVG or PNG file as the data URL the catalog takes, or the reason it cannot be one
 * (`PICKER_LABELS.wrongType`, `tooLarge`). Some systems report an SVG without a type; the server
 * reads the type from the data URL, so it is set here.
 */
export async function readImageFile(
  file: File,
): Promise<{ data: string } | { problem: string }> {
  const type = file.type || (/\.svg$/i.test(file.name) ? "image/svg+xml" : "");
  if (type !== "image/svg+xml" && type !== "image/png")
    return { problem: PICKER_LABELS.wrongType };
  if (file.size > MAX_IMAGE_BYTES) return { problem: PICKER_LABELS.tooLarge };
  const data = await readDataUrl(file);
  return { data: data.replace(/^data:[^;,]*;/, `data:${type};`) };
}

export function ImagePicker({
  open,
  onOpenChange,
  value,
  allowGlyphs,
  allowUpload = true,
  own,
  onPick,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The icon name chosen now. */
  value: string;
  /** Lucide glyphs are offered only where they may stand in (not for a product's own logo). */
  allowGlyphs: boolean;
  /** Whether "Upload SVG or PNG…" is offered (DG-299: administrators only on a hosted server). */
  allowUpload?: boolean;
  /** The edited product's own icon name: its tile shows the original logo, not a replacement. */
  own?: string;
  onPick: (name: string) => void;
  /**
   * Focus goes here when the picker closes: the picker opens from a button, not a
   * `DialogTrigger`, so Radix has nothing to hand focus back to.
   */
  returnFocus?: () => void;
}) {
  const { entries, labels: catalogLabels } = useCatalog();
  const labels = useMemo<Record<string, string>>(() => ({ ...catalogLabels, ...Object.fromEntries(PICKER_PACKS) }), [catalogLabels]);
  const [query, setQuery] = useState("");
  const [pack, setPack] = useState("all");
  const [chosen, setChosen] = useState(value);
  const [upload, setUpload] = useState<{ data: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const ids = { search: useId(), pack: useId(), results: useId(), name: useId() };

  useEffect(() => {
    if (!open) return;
    setChosen(value);
    setQuery("");
    setPack("all");
    setUpload(null);
  }, [open, value]);

  const choices = useMemo<Choice[]>(() => {
    const out: Choice[] = [];
    for (const e of entries.values()) {
      if (e.part || e.generic) continue;
      if (e.vendor === LUCIDE_VENDOR && !allowGlyphs) continue;
      // The icon name, not the catalog path a foldered entry is listed under.
      out.push({ name: `${e.vendor}/${e.slug}`, label: e.label, pack: e.vendor });
    }
    // These glyphs back Generic parts without introducing a duplicate catalog shelf.
    for (const [name, icon] of Object.entries(ICON_INDEX)) {
      if (PICKER_PACKS.has(icon.pack)) out.push({ name, label: icon.label, pack: icon.pack });
    }
    // Uploaded images first, glyphs last, the rest by name.
    const rank = (c: Choice) => (c.pack === UPLOADED ? 0 : c.pack === LUCIDE_VENDOR ? 2 : 1);
    return out.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
  }, [entries, allowGlyphs]);

  const packs = useMemo(
    () =>
      [...new Set(choices.map((c) => c.pack))]
        .filter((p) => p !== UPLOADED && p !== LUCIDE_VENDOR)
        .sort((a, b) => (labels[a] ?? a).localeCompare(labels[b] ?? b)),
    [choices, labels],
  );
  const hasUploads = choices.some((c) => c.pack === UPLOADED);

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return choices.filter(
      (c) =>
        (pack === "all" || c.pack === pack) &&
        (!needle ||
          `${c.name} ${c.label} ${labels[c.pack] ?? ""}`.toLowerCase().includes(needle)),
    );
  }, [choices, pack, query, labels]);
  const shown = matches.slice(0, LIMIT);
  const focusable = shown.some((c) => c.name === chosen) ? chosen : shown[0]?.name;

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let index = shown.findIndex((c) => c.name === focusable);
    if (event.key in keys) index = (index + keys[event.key]! + shown.length) % shown.length;
    else if (event.key === "Home") index = 0;
    else if (event.key === "End") index = shown.length - 1;
    else return;
    event.preventDefault();
    const next = shown[index];
    if (!next) return;
    setChosen(next.name);
    tiles.current.get(next.name)?.focus();
  };

  const chooseFile = async (file: File | undefined) => {
    if (!file) return;
    const read = await readImageFile(file);
    if ("problem" in read) {
      toast.error(read.problem);
      return;
    }
    setUpload({ data: read.data, name: imageSlug(file.name) });
  };

  const addUpload = async () => {
    if (!upload) return;
    setBusy(true);
    try {
      const name = await catalogService.uploadImage(imageSlug(upload.name), upload.data);
      toast.success(PICKER_LABELS.added, { description: name });
      setUpload(null);
      setPack("all");
      setQuery("");
      setChosen(name);
    } catch (error) {
      toast.error(PICKER_LABELS.uploadFailed, {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next);
      }}
    >
      <DialogShell
        // Narrower than the Edit entry dialog it opens over, so that dialog stays visible,
        // dimmed, at both sides while this one is open (it stacks; it does not replace it).
        size="md"
        data-slot="image-picker"
        title={PICKER_LABELS.title}
        description={PICKER_LABELS.description}
        bodyClassName="flex min-h-0 flex-col gap-4"
        onCloseAutoFocus={
          returnFocus
            ? (event) => {
                event.preventDefault();
                returnFocus();
              }
            : undefined
        }
        secondary={{ label: PICKER_LABELS.cancel, disabled: busy }}
        primary={{
          label: PICKER_LABELS.use,
          disabled: busy || chosen === value,
          onClick: () => onPick(chosen),
        }}
      >
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-48 flex-1 flex-col gap-1.5">
              <Label htmlFor={ids.search}>{PICKER_LABELS.search}</Label>
              <Input
                id={ids.search}
                type="search"
                value={query}
                placeholder={PICKER_LABELS.searchPlaceholder}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.pack}>{PICKER_LABELS.pack}</Label>
              <Select value={pack} onValueChange={setPack}>
                <SelectTrigger id={ids.pack} className="w-48">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{PICKER_LABELS.all}</SelectItem>
                  {hasUploads ? <SelectItem value={UPLOADED}>{PICKER_LABELS.uploaded}</SelectItem> : null}
                  {packs.map((p) => (
                    <SelectItem key={p} value={p}>
                      {labels[p] ?? p}
                    </SelectItem>
                  ))}
                  {allowGlyphs ? <SelectItem value={LUCIDE_VENDOR}>{PICKER_LABELS.glyphs}</SelectItem> : null}
                </SelectContent>
              </Select>
            </div>
            {allowUpload ? (
              <Button variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>
                <Upload aria-hidden="true" />
                {PICKER_LABELS.upload}
              </Button>
            ) : null}
            <input
              ref={fileInput}
              type="file"
              accept=".svg,.png,image/svg+xml,image/png"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => {
                void chooseFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>

          {upload ? (
            <div
              className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-muted/40 p-3"
              data-slot="image-upload"
            >
              <img
                src={upload.data}
                alt=""
                className="size-12 shrink-0 rounded-sm border border-border bg-background object-contain p-1"
              />
              <div className="flex min-w-48 flex-1 flex-col gap-1.5">
                <Label htmlFor={ids.name}>{PICKER_LABELS.uploadName}</Label>
                <Input
                  id={ids.name}
                  value={upload.name}
                  disabled={busy}
                  onChange={(e) => setUpload({ ...upload, name: typedSlug(e.target.value) })}
                />
                <Text variant="caption" tone="muted">
                  {PICKER_LABELS.uploadHint(imageSlug(upload.name))}
                </Text>
              </div>
              <Button variant="ghost" disabled={busy} onClick={() => setUpload(null)}>
                {PICKER_LABELS.uploadCancel}
              </Button>
              <Button
                disabled={busy || !imageSlug(upload.name)}
                onClick={() => void addUpload()}
              >
                {busy ? PICKER_LABELS.uploading : PICKER_LABELS.uploadAdd}
              </Button>
            </div>
          ) : null}

          <Text variant="eyebrow" tone="muted" id={ids.results}>
            {PICKER_LABELS.results}
          </Text>
          {shown.length === 0 ? (
            <Text tone="muted">{PICKER_LABELS.none}</Text>
          ) : (
            <div
              role="radiogroup"
              aria-labelledby={ids.results}
              onKeyDown={move}
              className="grid max-h-[46vh] grid-cols-2 gap-2 overflow-y-auto p-0.5 min-[480px]:grid-cols-3 min-[720px]:grid-cols-4"
            >
              {shown.map((c) => {
                const checked = c.name === chosen;
                return (
                  <button
                    key={c.name}
                    ref={(node) => {
                      if (node) tiles.current.set(c.name, node);
                      else tiles.current.delete(c.name);
                    }}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    tabIndex={c.name === focusable ? 0 : -1}
                    data-icon={c.name}
                    onClick={() => setChosen(c.name)}
                    onDoubleClick={() => onPick(c.name)}
                    className={cn(
                      "flex min-w-0 flex-col items-center gap-1.5 rounded-md border bg-card p-2 text-center focus-ring",
                      "transition-colors duration-fast ease-standard motion-reduce:transition-none",
                      checked
                        ? "border-primary bg-primary/10 ring-1 ring-inset ring-primary"
                        : "border-border hover:border-input",
                    )}
                  >
                    {c.name === own ? (
                      <OriginalMark name={c.name} size={32} />
                    ) : (
                      <ArchMark icon={c.name} size={32} />
                    )}
                    <span className="w-full truncate text-caption font-medium text-foreground">
                      {c.label}
                    </span>
                    <span className="w-full truncate font-mono text-eyebrow text-muted-foreground">
                      {c.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          {matches.length > shown.length ? (
            <Text variant="caption" tone="muted">
              {PICKER_LABELS.more(shown.length, matches.length)}
            </Text>
          ) : null}
      </DialogShell>
    </Dialog>
  );
}
