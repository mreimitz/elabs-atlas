/**
 * DG-541: "Used in" of one frame or layout in Properties, and the question before a removal that
 * other documents would notice. Both only where the board's page can say (`useBoardPage`).
 */
import {
  Button,
  Dialog,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import { ChevronLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { kindIcon } from "../../managed/asset-kinds";
import { USED_IN_LABELS, usedInRow } from "../../managed/used-in";
import { DialogShell } from "../../shell/dialog-shell";
import { useBoardPage } from "../board-page";
import {
  PART_USES_LABELS as labels,
  placesOf,
  type PartUses,
  type RemovalUses,
} from "../part-uses";

function PlacesList({ uses }: { uses: PartUses }) {
  return (
    <ul
      aria-label={labels.list}
      data-slot="whiteboard-part-uses"
      className="flex max-h-60 flex-col gap-1 overflow-y-auto text-sm"
    >
      {uses.readable.map((entry) => {
        const row = usedInRow(entry);
        const Icon = kindIcon(
          entry.kind === "product" ? "project" : entry.kind,
        );
        return (
          <li key={row.id}>
            <a
              href={row.href}
              target="_blank"
              rel="noreferrer"
              className="flex items-start gap-2 rounded-sm px-1 py-1 text-foreground hover:bg-accent focus-ring"
            >
              <Icon
                role="img"
                aria-label={row.kind}
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {row.title}
              </span>
            </a>
          </li>
        );
      })}
      {uses.unreadable > 0 ? (
        <li className="px-1 py-1 text-muted-foreground">
          {USED_IN_LABELS.hidden(uses.unreadable, uses.readable.length)}
        </li>
      ) : null}
    </ul>
  );
}

/** The line of one part; nothing while it is shown nowhere else. */
export function PartUsedIn({ part }: { part: string }) {
  const reader = useBoardPage()?.uses;
  const [answer, setAnswer] = useState<{ part: string; uses: PartUses }>();
  useEffect(() => {
    if (!reader) return;
    let stopped = false;
    reader.read(part).then(
      (uses) => stopped || setAnswer({ part, uses }),
      // Without an answer there is no line: a removal asks again and says so.
      () => undefined,
    );
    return () => {
      stopped = true;
    };
  }, [reader, part]);
  const uses = answer?.part === part ? answer.uses : reader?.known(part);
  if (!uses || placesOf(uses) === 0) return null;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          data-slot="whiteboard-used-in"
          className="mt-3 gap-1"
        >
          {labels.usedIn(placesOf(uses))}
          <ChevronLeft aria-hidden className="size-4" />
        </Button>
      </PopoverTrigger>
      {/* Beside the panel, over the canvas: never over the fields above the line. */}
      <PopoverContent
        side="left"
        align="end"
        sideOffset={8}
        collisionPadding={8}
        className="w-72 p-2"
      >
        <PlacesList uses={uses} />
      </PopoverContent>
    </Popover>
  );
}

/** What a removal asks about: the places, and what it does once confirmed. */
export interface RemovalQuestion {
  uses: RemovalUses;
  remove: () => void;
}

export function RemoveUsedDialog({
  question,
  onClose,
  focusCanvas,
}: {
  question: RemovalQuestion | null;
  onClose: () => void;
  focusCanvas: () => void;
}) {
  // The words stay while the dialog fades out.
  const [last, setLast] = useState(question);
  if (question && question !== last) setLast(question);
  const uses = (question ?? last)?.uses;
  return (
    <Dialog
      open={question !== null}
      onOpenChange={(next) => !next && onClose()}
    >
      {uses ? (
        <DialogShell
          size="sm"
          variant="destructive"
          data-slot="whiteboard-remove-used"
          title={labels.title(uses.shown)}
          primary={{
            label: labels.confirm,
            slot: "whiteboard-remove-used-confirm",
            onClick: () => {
              onClose();
              question?.remove();
            },
          }}
          bodyClassName="flex flex-col gap-3 text-sm"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            focusCanvas();
          }}
        >
          <p className="text-muted-foreground">{labels.warning(uses)}</p>
          {placesOf(uses) > 0 ? <PlacesList uses={uses} /> : null}
        </DialogShell>
      ) : null}
    </Dialog>
  );
}
