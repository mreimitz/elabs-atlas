import { useCallback, useSyncExternalStore } from "react";

/**
 * DG-534 (D2c-2): the asset bar's portal targets, for a page whose controls live below the bar.
 * The whiteboard editor's tool row and the board's Outline toggle belong in the board's bar
 * (`.claude/rules/ui-controls.md`: every asset view draws its bar through `AssetBar`), but the
 * bar (`top-bar.tsx`) knows nothing of the editor's controller. The bar renders an empty target
 * in a slot; the page renders its control into it with `createPortal`. The target is
 * `display: contents`, so what lands there is an item of the slot's own row, measured like any
 * other (`useCompact` reads the slots by their `data-slot` names, unchanged).
 *
 * Only a bar that renders a target has one: diagram, document and story bars render none.
 */
export type AssetBarSlotName = "views" | "actions";

const targets = new Map<AssetBarSlotName, HTMLElement>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(name: AssetBarSlotName, element: HTMLElement | null): void {
  if (element) targets.set(name, element);
  else targets.delete(name);
  for (const listener of listeners) listener();
}

/** The bar's empty target for `name`; a page's control portals into it. */
export function AssetBarSlot({ name }: { name: AssetBarSlotName }) {
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      set(name, element);
      return () => {
        // A newer target of the same name (a remounted bar) keeps its place.
        if (targets.get(name) === element) set(name, null);
      };
    },
    [name],
  );
  return (
    <div ref={ref} data-slot={`asset-bar-slot-${name}`} className="contents" />
  );
}

/** The bar's target for `name`, or null while no bar renders one. */
export function useAssetBarSlot(name: AssetBarSlotName): HTMLElement | null {
  return useSyncExternalStore(
    subscribe,
    () => targets.get(name) ?? null,
    () => null,
  );
}
