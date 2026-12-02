/**
 * DG-494: the announcement row, first in Home's main column (state images 01 and 03). One row, one
 * height: an icon, "Announcement ·", the sentence (the subject the server cut to one plain
 * sentence, ellipsis when it does not fit), "Read the note" and Dismiss as a bare icon button with
 * a tooltip. "Read the note" opens the full note in a dialog from the same read (paragraphs and
 * lists as ordinary elements, never injected HTML); there is no link field (ruling 4). Absent with
 * no announcement for the person, while loading and when the read fails: an announcement is never
 * worth a failure state. Dismissing hides it at once and tells the server; if the server refuses,
 * it stays.
 */
import { useEffect, useMemo, useState } from "react";
import { Bell, X } from "lucide-react";
import { Dialog, IconButton, Text } from "@elabs-ai/components-ui";
import { DialogShell } from "../../shell/dialog-shell";
import type { HomeAnnouncement, HomeAnnouncementBlock } from "../guards";
import { managedClient } from "../store";
import { createTimedLoader, useTimedLoader } from "../timed-loader";
import { HOME_PAGE_LABELS } from "./page-model";
import { slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";

const readAnnouncement = async (signal: AbortSignal) =>
  (await managedClient().getHomeAnnouncement(signal)).announcement;

/** The full note: a paragraph per block, a list per list block. Plain text only. */
export function AnnouncementBlocks({
  blocks,
}: {
  blocks: readonly HomeAnnouncementBlock[];
}) {
  return (
    <div className="flex flex-col gap-3" data-slot="home-announcement-body">
      {blocks.map((block, index) =>
        block.kind === "p" ? (
          <Text key={index} as="p" className="break-words whitespace-pre-line">
            {block.text}
          </Text>
        ) : block.kind === "ul" ? (
          <ul key={index} className="list-disc ps-5 break-words">
            {block.items.map((item, at) => (
              <li key={at}>
                <Text as="span" className="whitespace-pre-line">
                  {item}
                </Text>
              </li>
            ))}
          </ul>
        ) : (
          <ol
            key={index}
            start={block.start}
            className="list-decimal ps-5 break-words"
          >
            {block.items.map((item, at) => (
              <li key={at}>
                <Text as="span" className="whitespace-pre-line">
                  {item}
                </Text>
              </li>
            ))}
          </ol>
        ),
      )}
    </div>
  );
}

export function AnnouncementSlot(_props: HomeSlotProps) {
  const loader = useMemo(() => createTimedLoader(readAnnouncement), []);
  useEffect(() => {
    void loader.load();
    return () => loader.abort();
  }, [loader]);
  const view = slotView(useTimedLoader(loader));
  const [hidden, setHidden] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const announcement: HomeAnnouncement | null =
    view.phase === "ready" ? view.value : null;
  if (!announcement || hidden === announcement.id) return null;
  const dismiss = () => {
    setHidden(announcement.id);
    managedClient()
      .dismissHomeAnnouncement(announcement.id)
      .catch(() => setHidden(null));
  };
  return (
    <section
      aria-label={HOME_PAGE_LABELS.announcementLabel}
      data-slot="home-announcement"
      className="flex min-w-0 items-center gap-3"
    >
      <Bell
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <Text as="p" className="min-w-0 flex-1 truncate">
        <span className="text-muted-foreground">
          {`${HOME_PAGE_LABELS.announcementLabel} · `}
        </span>
        <span data-slot="home-announcement-text">{announcement.text}</span>
      </Text>
      <button
        type="button"
        data-slot="home-announcement-read"
        aria-haspopup="dialog"
        onClick={() => setReading(true)}
        className="focus-ring shrink-0 rounded-sm text-meta font-medium text-primary-text hover:underline"
      >
        {HOME_PAGE_LABELS.readTheNote}
      </button>
      <IconButton
        icon={<X aria-hidden="true" />}
        label={HOME_PAGE_LABELS.dismiss}
        variant="ghost"
        size="icon-sm"
        data-slot="home-announcement-dismiss"
        className="shrink-0"
        onClick={dismiss}
      />
      <Dialog open={reading} onOpenChange={setReading}>
        <DialogShell
          size="md"
          variant="read-only"
          data-slot="home-announcement-dialog"
          title={announcement.subject}
        >
          <AnnouncementBlocks blocks={announcement.blocks} />
        </DialogShell>
      </Dialog>
    </section>
  );
}
