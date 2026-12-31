/**
 * DG-591: Download of a table or workbook in the bar, where every asset has it (slice 591-D2):
 * the bare icon of the wide bar, "Download…" in the compact bar's and the phone's More menu, and
 * the window both open. Offered only while the server says this person may download.
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { Download } from "lucide-react";
import {
  Button,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@elabs-ai/components-ui";
import { WithTooltip } from "../../shell/with-tooltip";
import { managedDocumentId } from "../../state/managed-path";
import type { ManagedClient } from "../client";
import { managedClient } from "../store";
import type { DownloadKind } from "./download-client";
import { closeDownload, downloadStore, openDownload } from "./download-store";
import { DownloadWindow } from "./download-window";

export interface TableDownloadTarget {
  readonly kind: DownloadKind;
  /** The hosted document's path. */
  readonly path: string;
}

const LABEL = "Download";

const useDownloadStore = () =>
  useSyncExternalStore(downloadStore.subscribe, downloadStore.get);

/** `mayDownload` as the server answers it; false until it has. */
function useMayDownload(client: ManagedClient, id: string | null): boolean {
  const { switched } = useDownloadStore();
  const [answer, setAnswer] = useState<{ id: string; may: boolean } | null>(
    null,
  );
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    client.downloadSetting(id, controller.signal).then(
      ({ value }) => {
        if (!controller.signal.aborted)
          setAnswer({ id, may: value.mayDownload });
      },
      () => {
        if (!controller.signal.aborted) setAnswer({ id, may: false });
      },
    );
    return () => controller.abort();
  }, [client, id, switched]);
  return answer?.id === id && answer.may;
}

/** The wide bar's button; in the compact bar, only the window. */
export function TableDownloadButton({
  target,
  compact,
  client = managedClient(),
}: {
  target: TableDownloadTarget;
  compact: boolean;
  client?: ManagedClient;
}) {
  const id = managedDocumentId(target.path);
  const may = useMayDownload(client, id);
  const { open } = useDownloadStore();
  // A window left from another asset closes with the bar that opened it.
  useEffect(() => () => closeDownload(), [id]);
  if (!id) return null;
  return (
    <>
      {!compact && may ? (
        <WithTooltip label={LABEL}>
          <Button
            variant="ghost"
            size="icon-sm"
            data-slot="table-download"
            aria-label={LABEL}
            aria-haspopup="dialog"
            onClick={(event) =>
              openDownload({
                kind: target.kind,
                id,
                opener: event.currentTarget,
              })
            }
          >
            <Download aria-hidden="true" />
          </Button>
        </WithTooltip>
      ) : null}
      {open?.id === id ? (
        <DownloadWindow
          client={client}
          kind={open.kind}
          id={open.id}
          opener={open.opener}
          onClose={closeDownload}
        />
      ) : null}
    </>
  );
}

/** The control that opened `item`'s menu (Radix labels the menu by its trigger). */
function menuOpener(item: HTMLElement): HTMLElement | null {
  const by = item.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  return by ? item.ownerDocument.getElementById(by) : null;
}

/** The compact bar's and the phone's More menu entry. */
export function TableDownloadMenuItem({
  target,
  client = managedClient(),
}: {
  target: TableDownloadTarget;
  client?: ManagedClient;
}) {
  const id = managedDocumentId(target.path);
  if (!useMayDownload(client, id) || !id) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        data-slot="table-download-item"
        onSelect={(event) =>
          openDownload({
            kind: target.kind,
            id,
            opener: menuOpener(event.target as HTMLElement),
          })
        }
      >
        {LABEL}…
      </DropdownMenuItem>
    </>
  );
}
