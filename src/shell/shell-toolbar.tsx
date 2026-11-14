/** Slots in the one global toolbar for pages whose controls live with their surface. */
import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface ToolbarSlots {
  location: HTMLDivElement | null;
  actions: HTMLDivElement | null;
  setLocation: (element: HTMLDivElement | null) => void;
  setActions: (element: HTMLDivElement | null) => void;
}
const ToolbarContext = createContext<ToolbarSlots | null>(null);

export function ShellToolbarProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState<HTMLDivElement | null>(null);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const value = useMemo(
    () => ({ location, actions, setLocation, setActions }),
    [location, actions],
  );
  return (
    <ToolbarContext.Provider value={value}>{children}</ToolbarContext.Provider>
  );
}

export const useShellToolbar = () => useContext(ToolbarContext);

export function ShellToolbarLocation() {
  const toolbar = useShellToolbar();
  return (
    <div
      ref={toolbar?.setLocation}
      data-slot="page-toolbar-location"
      className="flex min-w-0 flex-1 items-center gap-3"
    />
  );
}

export function ShellToolbarActions() {
  const toolbar = useShellToolbar();
  return (
    <div
      ref={toolbar?.setActions}
      data-slot="page-toolbar-actions"
      className="flex shrink-0 items-center gap-2"
    />
  );
}
