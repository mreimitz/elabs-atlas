/**
 * DG-611-d: the names of the design systems, for the chips of folder rows ("<name> · from
 * parent"). A folder list item carries only the system's id, so the name comes from the
 * design-systems list. One read serves every row: it is shared and kept for a short while.
 */
import { useEffect, useState } from "react";
import { documentRowChip, folderRowChip } from "../managed/folder-design-model";
import { managedClient } from "../managed/store";
import type { ExplorerItem } from "./explorer-items";

const KEEP_MS = 30_000;
let cached: { at: number; names: Promise<ReadonlyMap<string, string>> } | null =
  null;

function readNames(): Promise<ReadonlyMap<string, string>> {
  if (cached && Date.now() - cached.at < KEEP_MS) return cached.names;
  const names = managedClient()
    .getDesignSystems()
    .then(
      (list) =>
        new Map(list.systems.map((system) => [system.id, system.label])),
      () => {
        // A failed read is not kept: the next mount tries again.
        cached = null;
        return new Map<string, string>();
      },
    );
  cached = { at: Date.now(), names };
  return names;
}

/** Design system id to label; empty until the list is read (or when it cannot be). */
export function useDesignSystemNames(
  wanted: boolean,
): ReadonlyMap<string, string> {
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void readNames().then((next) => {
      if (live) setNames(next);
    });
    return () => {
      live = false;
    };
  }, [wanted]);
  return names;
}

/**
 * The design chip of a folder or document row from its list item's `design`, or null: a
 * subfolder that inherits shows "<name> · from parent", an asset with its own choice shows
 * "<name> · chosen", an asset that follows shows none.
 */
export function useDesignChip(item: ExplorerItem): string | null {
  const folderDesign = item.kind === "folder" ? item.folder.design : null;
  const names = useDesignSystemNames(
    !!folderDesign?.packageId && folderDesign.inherited,
  );
  if (item.kind === "folder")
    return folderRowChip(folderDesign, (id) => names.get(id) ?? null);
  if (item.kind === "document")
    return documentRowChip(
      "design" in item.listing ? item.listing.design : null,
    );
  return null;
}
