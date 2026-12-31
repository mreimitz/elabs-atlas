/**
 * DG-591: the owner's switch "People let in may download a copy" in the access window (slice
 * 591-D2). Shown only where the server answers `mayChange`; staged until Done; written under the
 * tag that was read, so a change made meanwhile is read again and never overwritten.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { Label, Switch, Text } from "@elabs-ai/components-ui";
import {
  isManagedApiError,
  type DownloadSettingRead,
  type ManagedClient,
} from "../client";
import { managedClient } from "../store";
import { noteSwitchChanged } from "./download-store";

export const DOWNLOAD_SWITCH_LABELS = {
  label: "People let in may download a copy",
  help: "This stops downloads, copies with rows, and templates with example rows. It does not keep people from reusing what they can read, also through links or an assistant.",
  on: "Downloads allowed.",
  off: "Downloads not allowed.",
  // The setting and the people list share one version, so either may be what changed.
  clash:
    "Someone changed the sharing meanwhile, so nothing was saved. The download setting is shown as it is now; change it again if you still want to.",
  failed:
    "The download setting could not be saved, so nothing in this window was saved. Try again.",
} as const;

/**
 * The kinds that offer the switch. On a document, story, whiteboard or chart it would govern only
 * the rows of tables inside, not their own exports, so its words would mislead there.
 */
const KINDS: ReadonlySet<string> = new Set(["table", "workbook"]);

/** A written switch: the tags before and after, or why nothing was written. */
export type DownloadSwitchSave =
  { refused: string } | { allowed: boolean; from: string; etag: string | null };

export interface DownloadSwitch {
  /** Null where no switch is offered. */
  readonly checked: boolean | null;
  readonly dirty: boolean;
  readonly set: (allowed: boolean) => void;
  /** Writes a changed switch; null where there is nothing to write. */
  readonly save: () => Promise<DownloadSwitchSave | null>;
}

export function useDownloadSwitch(
  target: { id: string; kind?: string } | null,
  client: ManagedClient = managedClient(),
  /** Counts the window's own re-reads: each reads the switch again and drops a staged choice. */
  attempt = 0,
): DownloadSwitch {
  const id = target?.kind && KINDS.has(target.kind) ? target.id : null;
  const [read, setRead] = useState<
    (DownloadSettingRead & { id: string }) | null
  >(null);
  const [staged, setStaged] = useState<boolean | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    client.downloadSetting(id, controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) setRead({ id, ...answer });
      },
      () => {
        if (!controller.signal.aborted) setRead(null);
      },
    );
    return () => controller.abort();
  }, [client, id, again, attempt]);
  useEffect(() => setStaged(null), [id, attempt]);

  const offered = read && read.id === id && read.value.mayChange && read.etag;
  const saved = offered ? read.value.downloadAllowed : null;
  const checked = offered ? (staged ?? saved) : null;
  const dirty = offered ? staged !== null && staged !== saved : false;

  const save = useCallback(async () => {
    if (!dirty || !read?.etag || staged === null) return null;
    try {
      const answer = await client.setDownloadSetting(
        read.id,
        staged,
        read.etag,
      );
      setRead({ id: read.id, ...answer });
      setStaged(null);
      noteSwitchChanged();
      return { allowed: staged, from: read.etag, etag: answer.etag };
    } catch (error) {
      const clash =
        isManagedApiError(error) &&
        (error.status === 412 || error.status === 409);
      if (!clash) return { refused: DOWNLOAD_SWITCH_LABELS.failed };
      setStaged(null);
      setAgain((n) => n + 1);
      return { refused: DOWNLOAD_SWITCH_LABELS.clash };
    }
  }, [client, dirty, read, staged]);

  return { checked, dirty, set: setStaged, save };
}

export function DownloadSwitchSection({
  state,
  disabled,
}: {
  state: DownloadSwitch;
  disabled?: boolean;
}) {
  const id = useId();
  if (state.checked === null) return null;
  return (
    <div data-slot="download-setting" className="flex flex-col gap-2">
      <span className="flex items-center gap-2">
        <Switch
          id={id}
          checked={state.checked}
          disabled={disabled}
          onCheckedChange={state.set}
          aria-describedby={`${id}-help`}
        />
        <Label htmlFor={id} className="font-medium">
          {DOWNLOAD_SWITCH_LABELS.label}
        </Label>
      </span>
      <Text id={`${id}-help`} variant="meta" tone="muted">
        {DOWNLOAD_SWITCH_LABELS.help}
      </Text>
    </div>
  );
}
