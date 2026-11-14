/**
 * Owner round 3 — a catalog entry is editable where it is read: "Edit" opens a small form for
 * the fields the vendor file holds (name, capability, description, docs, tags, aliases,
 * checked), "Delete" removes the entry from `catalog/<vendor>.yaml` (or `parts/`). Both go
 * through the localhost catalog API (`PUT` / `DELETE /api/catalog/entry`), which writes with
 * the YAML Document API so comments and order survive; the catalog reloads afterwards.
 *
 * DG-97: the form also sets the entry's image — any image in the library or an uploaded SVG or
 * PNG (`image-picker.tsx`). A product's own logo can be replaced and restored; the replacement
 * draws wherever the product does.
 */
import { useRef, useState, type ReactNode } from "react";
import {
  Button,
  Checkbox,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  Text,
  Textarea,
  toast,
} from "@elabs-ai/components-ui";
import { ImageIcon, MoreHorizontal, Pencil, Trash2, Undo2 } from "lucide-react";
import { ArchMark } from "../nodes/arch-mark";
import { catalogService, type CatalogEntry } from "./catalog-service";
import { catalogHosted } from "./catalog-source";
import { catalogEditorTexts } from "./catalog-access";
import { useCatalogAdministrator } from "./use-catalog-editable";
import { resolveIcon } from "../icons/icon-library";
import { DialogShell } from "../shell/dialog-shell";
import { DELETE_COPY } from "../shell/copy";
import { ImagePicker, OriginalMark } from "./image-picker";

export const EDITOR_LABELS = {
  edit: "Edit entry",
  delete: "Delete entry",
  title: (label: string) => `Edit ${label}`,
  name: "Name",
  capability: "Capability (one line)",
  summary: "Description (one line, at most 140 characters)",
  docs: "Documentation URL (https)",
  tags: "Tags (comma separated)",
  aliases: "Also known as (comma separated)",
  curated: "Checked by a maintainer",
  image: "Image",
  changeImage: "Change image…",
  useOriginal: "Use original logo",
  useGlyph: "Use the kind's glyph",
  imageOwn: "The product's own logo.",
  imageReplaced: (name: string) =>
    `Replaced by ${name}; the replacement draws wherever this product does.`,
  imageChosen: (name: string) => `${name}.`,
  save: "Save",
  saving: "Saving…",
  cancel: "Cancel",
  saved: "Entry saved",
  saveFailed: "The entry could not be saved",
  deleteTitle: (label: string) => `Delete “${label}”?`,
  // Not restorable from Trash: the entry leaves its catalog file (copy table, DG-199).
  deleteConfirm: DELETE_COPY.confirm,
  deleted: "Entry deleted",
  deleteFailed: "The entry could not be deleted",
} as const;

function fileOf(entry: CatalogEntry): string {
  return entry.part
    ? `catalog/parts/${entry.vendor}.yaml`
    : `catalog/${entry.vendor}.yaml`;
}

/** How the entry's image may change: a shipped logo, a product without one, or a part. */
function imageRole(entry: CatalogEntry): "own" | "generic" | "part" {
  return entry.part ? "part" : entry.generic ? "generic" : "own";
}

/** A shipped entry's own image: its icon name (a foldered entry's `name` is a catalog path). */
const ownIcon = (entry: CatalogEntry) => `${entry.vendor}/${entry.slug}`;

function list(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function EntryActions({
  entry,
  onDeleted,
  menu,
}: {
  entry: CatalogEntry;
  /** After a delete: the caller leaves the entry's page or closes its drawer. */
  onDeleted?: () => void;
  /**
   * DG-190: the entry panel's "…" menu. The menu is drawn here, so Edit and Delete entry (when
   * `edit`) and their dialogs live together; `items` come first. Without it: two buttons.
   */
  menu?: {
    label: string;
    items: ReactNode;
    edit: boolean;
    /** The menu's entry ids, for the button's `data-menu-items`. */
    ids: readonly string[];
  };
}) {
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  // DG-299: a Catalog folder's owner edits its entries, but an image upload stays with
  // administrators (the server refuses it with 403).
  const uploads = useCatalogAdministrator();
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  // The buttons that open the dialogs: none is a `DialogTrigger`, so each dialog hands focus
  // back to its own on close.
  const editButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const imageButton = useRef<HTMLButtonElement>(null);
  const [form, setForm] = useState(() => draft(entry));
  const texts = catalogEditorTexts(fileOf(entry), catalogHosted());
  const role = imageRole(entry);

  const menuButton = useRef<HTMLButtonElement>(null);
  const focusOpener = (button: HTMLButtonElement | null) =>
    (button ?? menuButton.current)?.focus();
  const openEditor = () => {
    setForm(draft(entry));
    setEditing(true);
  };
  const save = async () => {
    setBusy(true);
    try {
      await catalogService.editEntry({
        vendor: entry.vendor,
        slug: entry.slug,
        part: Boolean(entry.part),
        fields: {
          name: form.name.trim(),
          capability: form.capability.trim(),
          description: form.description.trim(),
          docs: form.docs.trim(),
          tags: list(form.tags),
          aliases: [...entry.aliases.filter((alias) => alias.includes("/")), ...list(form.aliases)],
          curated: form.curated,
          // Only a changed image is written: `null` restores a product's own logo or glyph.
          ...(form.icon !== entry.icon ? { icon: form.icon } : {}),
        },
      });
      toast.success(EDITOR_LABELS.saved);
      setEditing(false);
    } catch (error) {
      toast.error(EDITOR_LABELS.saveFailed, {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await catalogService.removeEntry({
        vendor: entry.vendor,
        slug: entry.slug,
        part: Boolean(entry.part),
      });
      toast.success(EDITOR_LABELS.deleted);
      setDeleting(false);
      onDeleted?.();
    } catch (error) {
      toast.error(EDITOR_LABELS.deleteFailed, {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setBusy(false);
    }
  };
  const field = (
    key: keyof ReturnType<typeof draft>,
    label: string,
    multiline = false,
  ) => {
    const id = `entry-${entry.slug}-${key}`;
    const value = form[key];
    if (typeof value !== "string") return null;
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        {multiline ? (
          <Textarea
            id={id}
            value={value}
            rows={2}
            disabled={busy}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        ) : (
          <Input
            id={id}
            value={value}
            disabled={busy}
            onChange={(e) => setForm({ ...form, [key]: e.target.value })}
          />
        )}
      </div>
    );
  };
  return (
    <>
      {menu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={menuButton}
              variant="outline"
              size="icon-sm"
              aria-label={menu.label}
              data-slot="item-actions"
              data-menu-items={menu.ids.join(" ")}
              className="shrink-0"
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              // A dialog the menu opened takes focus back to this button itself.
              if (editing || deleting) event.preventDefault();
            }}
          >
            {menu.items}
            {menu.edit ? (
              <>
                <DropdownMenuItem onSelect={openEditor}>
                  <Pencil aria-hidden="true" />
                  {EDITOR_LABELS.edit}
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onSelect={() => setDeleting(true)}
                >
                  <Trash2 aria-hidden="true" />
                  {EDITOR_LABELS.delete}
                </DropdownMenuItem>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <>
          <Button
            ref={editButton}
            variant="outline"
            size="sm"
            onClick={openEditor}
          >
            <Pencil aria-hidden="true" />
            {EDITOR_LABELS.edit}
          </Button>
          <Button
            ref={deleteButton}
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => setDeleting(true)}
          >
            <Trash2 aria-hidden="true" />
            {EDITOR_LABELS.delete}
          </Button>
        </>
      )}
      <Dialog
        open={editing}
        onOpenChange={(open) => {
          if (!busy) setEditing(open);
        }}
      >
        <DialogShell
          size="lg"
          title={EDITOR_LABELS.title(entry.label)}
          description={texts.description}
          bodyClassName="flex flex-col gap-4"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusOpener(editButton.current);
          }}
          secondary={{ label: EDITOR_LABELS.cancel, disabled: busy }}
          primary={{
            label: busy ? EDITOR_LABELS.saving : EDITOR_LABELS.save,
            disabled: !form.name.trim(),
            busy,
            onClick: () => void save(),
          }}
        >
            <Text variant="code" tone="muted">
              {entry.name}
            </Text>
            <div className="flex flex-col gap-1.5" data-slot="entry-image">
              <Label>{EDITOR_LABELS.image}</Label>
              <div className="flex flex-wrap items-center gap-3">
                <span className="flex size-14 shrink-0 items-center justify-center rounded-md border border-border bg-background">
                  {role === "own" && form.icon === ownIcon(entry) ? (
                    <OriginalMark name={ownIcon(entry)} size={40} />
                  ) : (
                    <ArchMark icon={shownIcon(entry, form.icon)} size={40} />
                  )}
                </span>
                <Text variant="caption" tone="muted" className="min-w-40 flex-1">
                  {imageNote(entry, form.icon)}
                </Text>
                <div className="flex flex-wrap gap-2">
                  <Button
                    ref={imageButton}
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => setPicking(true)}
                  >
                    <ImageIcon aria-hidden="true" />
                    {EDITOR_LABELS.changeImage}
                  </Button>
                  {role !== "part" && form.icon !== null && form.icon !== ownIcon(entry) ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        setForm({ ...form, icon: role === "own" ? ownIcon(entry) : null })
                      }
                    >
                      <Undo2 aria-hidden="true" />
                      {role === "own" ? EDITOR_LABELS.useOriginal : EDITOR_LABELS.useGlyph}
                    </Button>
                  ) : null}
                </div>
              </div>
            </div>
            {field("name", EDITOR_LABELS.name)}
            {field("capability", EDITOR_LABELS.capability)}
            {field("description", EDITOR_LABELS.summary, true)}
            {field("docs", EDITOR_LABELS.docs)}
            {field("tags", EDITOR_LABELS.tags)}
            {field("aliases", EDITOR_LABELS.aliases)}
            <label className="flex items-center gap-2 text-body">
              <Checkbox
                checked={form.curated}
                disabled={busy}
                onCheckedChange={(checked) =>
                  setForm({ ...form, curated: checked === true })
                }
              />
              {EDITOR_LABELS.curated}
            </label>
        </DialogShell>
      </Dialog>
      <ImagePicker
        open={picking}
        onOpenChange={setPicking}
        returnFocus={() => imageButton.current?.focus()}
        value={shownIcon(entry, form.icon)}
        allowGlyphs={role !== "own"}
        allowUpload={uploads}
        own={role === "own" ? ownIcon(entry) : undefined}
        onPick={(icon) => {
          // Keep the image the tile showed: a replaced logo resolves to its replacement, so the
          // editor never writes a chain (or a loop) of replacements. The product's own tile is
          // its original.
          const own = ownIcon(entry);
          const drawn = role === "own" && icon === own ? own : resolveIcon(icon);
          setForm({ ...form, icon: drawn });
          setPicking(false);
        }}
      />
      <Dialog
        open={deleting}
        onOpenChange={(open) => {
          if (!busy) setDeleting(open);
        }}
      >
        <DialogShell
          variant="destructive"
          size="sm"
          title={EDITOR_LABELS.deleteTitle(entry.label)}
          description={texts.deleteDescription}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusOpener(deleteButton.current);
          }}
          secondary={{ label: EDITOR_LABELS.cancel }}
          primary={{
            label: EDITOR_LABELS.deleteConfirm,
            busy,
            onClick: () => void remove(),
          }}
        />
      </Dialog>
    </>
  );
}

/** What the form's image draws now: a reset generic entry shows its current glyph until saved. */
function shownIcon(entry: CatalogEntry, icon: string | null): string {
  return icon ?? entry.icon;
}

function imageNote(entry: CatalogEntry, icon: string | null): string {
  if (imageRole(entry) === "own")
    return icon === ownIcon(entry)
      ? EDITOR_LABELS.imageOwn
      : EDITOR_LABELS.imageReplaced(icon ?? ownIcon(entry));
  return icon === null ? EDITOR_LABELS.useGlyph : EDITOR_LABELS.imageChosen(icon);
}

function draft(entry: CatalogEntry) {
  return {
    /** The image name the entry draws; `null` asks for the kind glyph (a generic entry). */
    icon: entry.icon as string | null,
    name: entry.label,
    capability: entry.capability ?? "",
    description: entry.description ?? "",
    docs: entry.docs ?? "",
    tags: entry.tags.join(", "),
    aliases: entry.aliases.filter((alias) => !alias.includes("/")).join(", "),
    curated: entry.curated,
  };
}
