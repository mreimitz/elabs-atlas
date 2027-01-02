/**
 * DG-592: where the Excel import window stands when the Create window sends a file to it. The
 * Create window is gone by then, so the request is kept here and the shell draws the window
 * (`action-host.tsx`). The window itself is loaded on first use.
 */
import { lazy, Suspense, useEffect, useRef, useSyncExternalStore } from "react";
import type { ImportApi } from "./table-import/import-session";

const ImportWindow = lazy(() =>
  import("./table-import/import-window").then((module) => ({
    default: module.ImportWindow,
  })),
);

export interface WorkbookImport {
  client: ImportApi;
  folderId: string;
  file: File;
  /** The workbook is there; `open` shows it. */
  made(documentId: string): { open: () => void };
  /** The person closed the window; a workbook may be there or not. */
  closed(): void;
  /** Where focus goes when no workbook was opened. */
  returnFocus?: () => HTMLElement | null;
}

type Request = WorkbookImport & { key: number; open: boolean };

let current: Request | null = null;
let asked = 0;
const listeners = new Set<() => void>();

function set(next: Request | null) {
  current = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => current;

/** Opens the import window with `file` already chosen. */
export function openWorkbookImport(request: WorkbookImport): void {
  asked += 1;
  set({ ...request, key: asked, open: true });
}

export function WorkbookImportHost() {
  const request = useSyncExternalStore(subscribe, snapshot, snapshot);
  /** The request whose workbook was opened: its tab has the focus. */
  const opened = useRef(0);
  // A shell that goes away takes the request along, or the file would be sent again later.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) set(null);
      });
    };
  }, []);
  if (!request) return null;
  const shut = () => set({ ...request, open: false });
  return (
    <Suspense fallback={null}>
      <ImportWindow
        key={request.key}
        client={request.client}
        folderId={request.folderId}
        initialFile={request.file}
        open={request.open}
        onOpenChange={(open) => {
          if (open) return;
          shut();
          request.closed();
        }}
        onMade={(documentId) => {
          opened.current = request.key;
          shut();
          request.made(documentId).open();
        }}
        onCloseAutoFocus={(event) => {
          if (opened.current === request.key) {
            event.preventDefault();
            return;
          }
          const back = request.returnFocus?.();
          if (!back?.isConnected) return;
          event.preventDefault();
          back.focus();
        }}
      />
    </Suspense>
  );
}
