/**
 * DG-193: the Block panel docks at the document workspace's right edge, as the diagram
 * Inspector docks beside its canvas (`shell/document-workspace.tsx`): right of the preview in
 * the split layout (the preview gives up the room, the editor keeps its width), right of the
 * editor when it is alone. The workspace draws the dock; the visual editor's pane draws its
 * panel into it (a portal), as it draws its fixed toolbar into the header row
 * (`toolbar/toolbar-slot.ts`). Without a dock (a phone, a test) the pane keeps the panel
 * itself, over the editor on a phone.
 */
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface Dock {
  /** Where the Block panel is drawn; null until the dock has mounted. */
  element: HTMLElement | null;
  place: (element: HTMLElement | null) => void;
}

const BlockPanelDockContext = createContext<Dock | null>(null);

/** The workspace's Block panel dock, or null when the pane keeps the panel itself. */
export function useBlockPanelDock(): HTMLElement | null {
  return useContext(BlockPanelDockContext)?.element ?? null;
}

/** Holds the dock for everything under it: the editor's pane and the row that draws it. */
export function BlockPanelDockProvider({ children }: { children: ReactNode }) {
  const [element, place] = useState<HTMLElement | null>(null);
  const dock = useMemo(() => ({ element, place }), [element]);
  return (
    <BlockPanelDockContext.Provider value={dock}>
      {children}
    </BlockPanelDockContext.Provider>
  );
}

/**
 * A row whose `children` take the room the dock leaves at its right edge. Empty (no visual
 * editor, or its panel collapsed) the dock takes no width.
 */
export function BlockPanelDocked({ children }: { children: ReactNode }) {
  const place = useContext(BlockPanelDockContext)?.place;
  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1">
      <div className="h-full min-h-0 min-w-0 flex-1">{children}</div>
      {place ? (
        <div
          ref={place}
          data-slot="block-panel-dock"
          className="flex h-full min-h-0 shrink-0"
        />
      ) : null}
    </div>
  );
}
