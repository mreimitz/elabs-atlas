/** Shared catalog folders: disclosure and browsing use the same persistent hierarchy. */
import { useState, type MouseEvent } from "react";
import {
  ChevronRight,
  Ellipsis,
  Folder,
  FolderPlus,
  Sparkles,
} from "lucide-react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
  Label,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  cn,
} from "@elabs-ai/components-ui";
import { DialogShell } from "../shell/dialog-shell";
import { naturalCompare } from "../spec/natural-order";
import { catalogService, useCatalog } from "./catalog-service";
import { DESIGN_SHELF_LABELS, DESIGN_VENDOR } from "./design-shelf";
import { designPieces } from "./design-catalog";
import { useDesignOverrides } from "./design-overrides";
import { useCatalogFoldersEditable } from "./use-catalog-editable";
import type { CatalogRoot } from "../../server/catalog-hierarchy.mjs";
import type { BrowserState } from "../home/browser-state";

interface Props {
  /** Top-level folders: vendor roots, and a group root holding other vendors. */
  roots: readonly CatalogRoot[];
  browser: BrowserState;
  browsing: boolean;
  href: (folder: string, vendor: string) => string;
  onBrowse: (
    event: MouseEvent<HTMLAnchorElement>,
    folder: string,
    vendor: string,
  ) => void;
}
/** Hands focus back to a folder's actions button (the control that opened a dialog). */
export function focusFolderActions(path: string): void {
  document
    .querySelector<HTMLElement>(
      `[aria-label="${CSS.escape(`Folder actions for ${path}`)}"]`,
    )
    ?.focus();
}
/**
 * "New catalog folder": a name for a new shared folder in `parent` (open while `parent` is set).
 * Opened from a folder's actions menu, which is gone by the time it closes, so focus goes back
 * to the actions button of `openedFrom`, the folder that opened it. `onCreate` saves the folder;
 * when it throws, its message shows under the field and the dialog stays open. The explorer's
 * New menu opens it too, and hands focus back itself (`returnFocus`).
 */
export function NewCatalogFolderDialog({
  parent,
  openedFrom,
  onOpenChange,
  onCreate,
  returnFocus,
}: {
  parent: string | null;
  openedFrom: string;
  onOpenChange: (open: boolean) => void;
  onCreate: (parent: string, name: string) => Promise<void>;
  returnFocus?: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Each opening starts with an empty name and no error.
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  if (parent !== openedFor) {
    setOpenedFor(parent);
    if (parent !== null) {
      setName("");
      setError("");
    }
  }
  const create = async () => {
    if (!parent || saving) return;
    setSaving(true);
    setError("");
    try {
      await onCreate(parent, name);
      onOpenChange(false);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not save the folder. Try again.",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open={parent !== null}
      onOpenChange={(open) => {
        if (!open && !saving) onOpenChange(false);
      }}
    >
      <DialogShell
        size="md"
        title="New catalog folder"
        description={`Create a shared folder in ${parent ?? openedFrom}.`}
        // Opened from a folder's actions menu, which is gone by now: focus goes back to
        // that folder's actions button.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (returnFocus) returnFocus();
          else focusFolderActions(openedFrom);
        }}
        secondary={{ label: "Cancel", disabled: saving }}
        primary={{
          label: saving ? "Saving…" : "Create folder",
          disabled: !name.trim(),
          busy: saving,
        }}
        onSubmit={() => void create()}
      >
        <div className="grid gap-2">
          <Label htmlFor="catalog-folder-name">Folder name</Label>
          <Input
            id="catalog-folder-name"
            autoFocus
            value={name}
            maxLength={80}
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
            aria-describedby={error ? "catalog-folder-error" : undefined}
          />
          {error && (
            <p
              id="catalog-folder-error"
              role="alert"
              className="text-sm text-destructive"
            >
              {error}
            </p>
          )}
        </div>
      </DialogShell>
    </Dialog>
  );
}

export function CatalogFolderTree({
  roots,
  browser,
  browsing,
  href,
  onBrowse,
}: Props) {
  const { folders, labels, live } = useCatalog();
  const editable = useCatalogFoldersEditable();
  // DG-178: the artwork row shows while the tenant has any current piece.
  useDesignOverrides();
  const [parent, setParent] = useState<string | null>(null);
  // The folder whose actions menu opened the dialog; the menu is gone when the dialog closes.
  const [openedFrom, setOpenedFrom] = useState("");
  const [expanded, setExpanded] = useState<Map<string, boolean>>(new Map());
  const create = async (into: string, name: string) => {
    await catalogService.createFolder(into, name);
    setExpanded((previous) => new Map(previous).set(into, true));
  };
  const row = (path: string) => {
    const vendor = path.split("/")[0]!;
    const folder = path === vendor ? "" : path;
    const label = folders[path] ?? labels[vendor] ?? vendor;
    const children = Object.keys(folders)
      .filter((p) => p.slice(0, p.lastIndexOf("/")) === path)
      .sort((a, b) => naturalCompare(folders[a]!, folders[b]!));
    const active =
      browsing &&
      browser.collection === "catalog" &&
      browser.vendor === vendor &&
      browser.folder === folder;
    const selectedPath = browser.folder || browser.vendor;
    const open =
      expanded.get(path) ??
      (browsing &&
        browser.collection === "catalog" &&
        (selectedPath === path || selectedPath.startsWith(`${path}/`)));
    return (
      <Collapsible
        asChild
        key={path}
        open={open}
        onOpenChange={(value) =>
          setExpanded((previous) => {
            const next = new Map(previous);
            next.set(path, value);
            return next;
          })
        }
      >
        <SidebarMenuSubItem>
          <div className="group/catalog-folder relative">
            <SidebarMenuSubButton
              asChild
              isActive={active}
              className="ps-6 pe-7"
            >
              <a
                href={href(folder, vendor)}
                title={path}
                data-catalog-folder={path}
                aria-current={active ? "page" : undefined}
                onClick={(event) => onBrowse(event, folder, vendor)}
              >
                <Folder aria-hidden="true" />
                <span>{label}</span>
              </a>
            </SidebarMenuSubButton>
            {children.length > 0 && (
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  aria-label={`${open ? "Collapse" : "Expand"} ${path}`}
                  className="focus-ring-inset absolute start-0 top-0.5 flex size-6 items-center justify-center rounded-sm text-sidebar-foreground hover:bg-sidebar-accent"
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      "size-3 transition-transform duration-fast ease-standard",
                      open && "rotate-90",
                    )}
                  />
                </button>
              </CollapsibleTrigger>
            )}
            {live && editable && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Folder actions for ${path}`}
                    className="focus-ring-inset absolute end-0 top-0.5 flex size-6 items-center justify-center rounded-sm text-sidebar-foreground opacity-0 hover:bg-sidebar-accent focus:opacity-100 group-hover/catalog-folder:opacity-100 data-[state=open]:opacity-100"
                  >
                    <Ellipsis className="size-4" aria-hidden="true" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuItem
                    onSelect={() => {
                      setOpenedFrom(path);
                      setParent(path);
                    }}
                  >
                    <FolderPlus aria-hidden="true" />
                    New folder
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          {children.length > 0 && (
            <CollapsibleContent>
              <SidebarMenuSub className="me-0 pe-0">
                {children.map(row)}
              </SidebarMenuSub>
            </CollapsibleContent>
          )}
        </SidebarMenuSubItem>
      </Collapsible>
    );
  };
  const designRow = () => {
    const active =
      browsing &&
      browser.collection === "catalog" &&
      browser.vendor === DESIGN_VENDOR;
    return (
      <SidebarMenuSubItem key={DESIGN_VENDOR}>
        <SidebarMenuSubButton asChild isActive={active} className="ps-6 pe-7">
          <a
            href={href("", DESIGN_VENDOR)}
            title={DESIGN_SHELF_LABELS.title}
            aria-current={active ? "page" : undefined}
            data-slot="catalog-design-folder"
            onClick={(event) => onBrowse(event, "", DESIGN_VENDOR)}
          >
            <Sparkles aria-hidden="true" />
            <span>{DESIGN_SHELF_LABELS.title}</span>
          </a>
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    );
  };
  // A group root names no vendor: browsing it lists every vendor it holds.
  const groupRow = (root: CatalogRoot) => {
    const active =
      browsing &&
      browser.collection === "catalog" &&
      browser.vendor === root.id &&
      !browser.folder;
    const open =
      expanded.get(root.id) ??
      (browsing &&
        browser.collection === "catalog" &&
        (browser.vendor === root.id || root.vendors.includes(browser.vendor)));
    return (
      <Collapsible
        asChild
        key={root.id}
        open={open}
        onOpenChange={(value) =>
          setExpanded((previous) => new Map(previous).set(root.id, value))
        }
      >
        <SidebarMenuSubItem>
          <div className="relative">
            <SidebarMenuSubButton
              asChild
              isActive={active}
              className="ps-6 pe-7"
            >
              <a
                href={href("", root.id)}
                title={root.label}
                aria-current={active ? "page" : undefined}
                onClick={(event) => onBrowse(event, "", root.id)}
              >
                <Folder aria-hidden="true" />
                <span>{root.label}</span>
              </a>
            </SidebarMenuSubButton>
            {root.vendors.length > 0 && (
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  aria-label={`${open ? "Collapse" : "Expand"} ${root.label}`}
                  className="focus-ring-inset absolute start-0 top-0.5 flex size-6 items-center justify-center rounded-sm text-sidebar-foreground hover:bg-sidebar-accent"
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={cn(
                      "size-3 transition-transform duration-fast ease-standard",
                      open && "rotate-90",
                    )}
                  />
                </button>
              </CollapsibleTrigger>
            )}
          </div>
          {root.vendors.length > 0 && (
            <CollapsibleContent>
              <SidebarMenuSub className="me-0 pe-0">
                {root.vendors.map(row)}
              </SidebarMenuSub>
            </CollapsibleContent>
          )}
        </SidebarMenuSubItem>
      </Collapsible>
    );
  };
  return (
    <>
      <SidebarMenuSub className="me-0 pe-0">
        {roots.map((root) => (root.group ? groupRow(root) : row(root.id)))}
        {/* DG-178: the design pieces (document artwork, never a vendor of nodes). */}
        {designPieces().length > 0 && designRow()}
      </SidebarMenuSub>
      <NewCatalogFolderDialog
        parent={parent}
        openedFrom={openedFrom}
        onOpenChange={(open) => {
          if (!open) setParent(null);
        }}
        onCreate={create}
      />
    </>
  );
}
