/**
 * The Create dialog's Folder field: a button showing where the new file goes
 * (`Components / Vendor / SaaS`) that opens the folder hierarchy as a tree, the chosen folder's
 * parents already open. Composes the published `Popover` and `Tree`; `TreeSelect` would only open
 * the top level and name a deep folder by its last segment alone.
 *
 * DG-197: with `search`, the open picker starts with a search box: typing part of a folder's
 * name keeps the matching folders and the folders above them, all opened (`filterFolderNodes`);
 * Down moves from the box into the tree. Without it the picker is the plain tree, as before.
 */
import { useId, useMemo, useRef, useState } from "react";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tree,
  type TreeNode,
} from "@elabs-ai/components-ui";
import {
  Boxes,
  ChevronsUpDown,
  FileBox,
  Folder,
  LayoutTemplate,
  Search,
} from "lucide-react";
import { WithTooltip } from "../shell/with-tooltip";
import { filterFolderNodes, folderPaths } from "./folder-filter";
import {
  COMPONENTS_FOLDER,
  folderAncestors,
  folderTrail,
  type FolderNode,
} from "./starters";
import { TEMPLATES_FOLDER } from "./templates";

/** Tree ids cannot be empty: every folder is `/` + its path, so the workspace root is `/`. */
const idOf = (path: string) => `/${path}`;
const pathOf = (id: string) => id.slice(1);

const ROOT_ICONS: Record<string, typeof Folder> = {
  "": FileBox,
  [COMPONENTS_FOLDER]: Boxes,
  [TEMPLATES_FOLDER]: LayoutTemplate,
};

function toTreeNodes(nodes: readonly FolderNode[], depth = 0): TreeNode[] {
  return nodes.map((node) => {
    const Icon = (depth === 0 && ROOT_ICONS[node.path]) || Folder;
    return {
      id: idOf(node.path),
      label: node.name,
      icon: <Icon aria-hidden="true" className="size-4" />,
      ...(node.children.length > 0
        ? { children: toTreeNodes(node.children, depth + 1) }
        : {}),
    };
  });
}

export function FolderPicker({
  id,
  label,
  folders,
  value,
  onChange,
  describedBy,
  trail: trailOf = folderTrail,
  ancestors = folderAncestors,
  search,
  disabled,
  plate,
}: {
  id?: string;
  /** The tree's accessible name. */
  label: string;
  folders: readonly FolderNode[];
  value: string;
  onChange: (folder: string) => void;
  describedBy?: string;
  /** How the button reads a folder (hosted folders are IDs, named by their target). */
  trail?: (folder: string) => string[];
  /** The folders above one, outermost first. */
  ancestors?: (folder: string) => string[];
  /** A search box above the tree: its accessible name and what it says when nothing matches. */
  search?: { label: string; empty: (text: string) => string };
  /** The choice cannot change now (the dialog is sending). */
  disabled?: boolean;
  /**
   * DG-580: a gray plate with the folder's own name, as the Create window shows it. The function
   * writes the whole trail, for its tooltip and accessible name. Needs a `TooltipProvider`.
   */
  plate?: (trail: readonly string[]) => string;
}) {
  const ownId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const treeBox = useRef<HTMLDivElement>(null);
  const shown = useMemo(
    () => (search ? filterFolderNodes(folders, query) : folders),
    [search, folders, query],
  );
  const nodes = useMemo(() => toTreeNodes(shown), [shown]);
  const filtering = Boolean(search && query.trim());
  const trail = trailOf(value);
  const treeId = `${id ?? ownId}-tree`;
  const button = {
    id,
    type: "button",
    role: "combobox",
    "aria-haspopup": "tree",
    "aria-expanded": open,
    "aria-controls": open ? treeId : undefined,
    "aria-describedby": describedBy,
    disabled,
    "data-slot": "folder-picker",
  } as const;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      {plate ? (
        <WithTooltip label={plate(trail)} side="top" menuOpen={open}>
          <PopoverTrigger asChild>
            <Button
              {...button}
              variant="secondary"
              className="h-8 min-w-0 shrink gap-2 px-2.5 font-normal max-[860px]:h-11 max-[860px]:flex-1 max-[860px]:justify-start"
            >
              <Folder aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">{trail.at(-1)}</span>
            </Button>
          </PopoverTrigger>
        </WithTooltip>
      ) : (
        <PopoverTrigger asChild>
          <Button
            {...button}
            variant="outline"
            className="w-full justify-between font-normal"
          >
            <span className="flex min-w-0 items-center gap-1 truncate text-start">
              {trail.map((part, index) => (
                <span key={index} className="contents">
                  {index > 0 ? (
                    <span aria-hidden="true" className="text-muted-foreground">
                      /
                    </span>
                  ) : null}
                  <span
                    className={
                      index === trail.length - 1
                        ? "truncate"
                        : "shrink-0 text-muted-foreground"
                    }
                  >
                    {part}
                  </span>
                </span>
              ))}
            </span>
            <ChevronsUpDown
              aria-hidden="true"
              className="ms-2 size-4 shrink-0 opacity-50"
            />
          </Button>
        </PopoverTrigger>
      )}
      <PopoverContent
        align="start"
        // The plate stands at the window's bottom edge: downward, the list would hang out of it.
        side={plate ? "top" : "bottom"}
        className="w-[var(--radix-popover-trigger-width)] min-w-64 p-1"
      >
        {search ? (
          <div className="relative p-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              aria-label={search.label}
              aria-controls={treeId}
              placeholder={search.label}
              value={query}
              autoComplete="off"
              data-slot="folder-picker-search"
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                // Down from the search moves into the tree, onto the chosen folder if shown.
                if (event.key !== "ArrowDown") return;
                const row =
                  treeBox.current?.querySelector<HTMLElement>(
                    '[role="treeitem"][aria-selected="true"]',
                  ) ??
                  treeBox.current?.querySelector<HTMLElement>(
                    '[role="treeitem"]',
                  );
                if (!row) return;
                event.preventDefault();
                row.focus();
              }}
              className="ps-9"
            />
          </div>
        ) : null}
        {search && nodes.length === 0 ? (
          <p
            role="status"
            className="px-2 py-3 text-meta text-muted-foreground"
          >
            {search.empty(query.trim())}
          </p>
        ) : (
          <div ref={treeBox}>
            <Tree
              // A new search opens every folder it keeps; clearing it restores the chosen path.
              key={filtering ? `q:${query.trim()}` : "all"}
              id={treeId}
              aria-label={label}
              nodes={nodes}
              selectionMode="single"
              expandOn="chevron"
              selectedIds={[idOf(value)]}
              defaultExpandedIds={
                filtering
                  ? folderPaths(shown).map(idOf)
                  : [
                      ...folders.map((root) => idOf(root.path)),
                      ...ancestors(value).map(idOf),
                    ]
              }
              scrollToId={idOf(value)}
              onSelectionChange={(ids) => {
                const next = ids[0];
                if (next !== undefined) onChange(pathOf(next));
                setOpen(false);
                setQuery("");
              }}
              className="max-h-80 overflow-auto"
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
