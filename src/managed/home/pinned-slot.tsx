/**
 * DG-493: Pinned, the row of the folders and documents a person keeps on Home, under Continue.
 * One tile each: the kind's icon or the folder's, the name on one line and the place under it,
 * with crop marks at the corners (`hairline-corners`) and no border or ground. One row, wrapping
 * only where the column is narrow. Absent with no pins: no heading, no empty state. "Edit pins"
 * opens the dialog to reorder or remove them. A pin is added from an item's or folder's menu
 * ("Pin to Home"), never from here.
 */
import { useEffect, useState } from "react";
import { Folder } from "lucide-react";
import { Skeleton } from "@elabs-ai/components-ui";
import { toHash } from "../../routes/use-hash";
import { explorerActions } from "../../explorer/explorer-store";
import { assetKind, kindListIcon } from "../asset-kinds";
import type { DocumentKind, PinRow } from "../guards";
import { placeText } from "./model";
import { EditPinsDialog } from "./edit-pins-dialog";
import { PIN_LABELS } from "./pins-model";
import { pinsActions, usePins } from "./pins-store";
import { SlotFailure, SlotHeading, SlotLink } from "./slot-parts";
import type { HomeSlotProps } from "./home-context";

/** The tiles' row: they share the width, and wrap only when each would be narrower than this. */
const PIN_ROW = "flex flex-wrap gap-4";

export function PinnedSlot(_props: HomeSlotProps) {
  const pins = usePins();
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    void pinsActions.ensureLoaded();
  }, []);
  if (pins.status === "ready" && pins.items.length === 0 && !editing)
    return null;
  return (
    <section
      aria-label={PIN_LABELS.title}
      data-slot="home-pinned"
      className="flex min-w-0 flex-col gap-4"
    >
      <SlotHeading
        title={PIN_LABELS.title}
        link={
          pins.status === "ready" ? (
            <SlotLink
              label={PIN_LABELS.edit}
              onClick={() => setEditing(true)}
              arrow={false}
              slot="home-edit-pins"
            />
          ) : undefined
        }
      />
      {pins.status === "error" ? (
        <SlotFailure
          message={PIN_LABELS.loadFailed}
          onRetry={() => void pinsActions.reload()}
        />
      ) : pins.status === "ready" ? (
        <ul className={PIN_ROW}>
          {pins.items.map((row) => (
            <li
              key={`${row.type}:${row.id}`}
              className="flex min-w-0 grow basis-32"
            >
              <PinTile row={row} />
            </li>
          ))}
        </ul>
      ) : (
        <div role="status" aria-busy="true" className={PIN_ROW}>
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-16 min-w-0 grow basis-32" />
          ))}
        </div>
      )}
      {editing ? (
        <EditPinsDialog items={pins.items} onClose={() => setEditing(false)} />
      ) : null}
    </section>
  );
}

const TILE =
  "hairline-corners focus-ring flex w-full min-w-0 flex-col gap-1 p-3 text-start";

function PinTile({ row }: { row: PinRow }) {
  const folder = row.type === "folder";
  const Icon = folder ? Folder : kindListIcon(row.kind as DocumentKind);
  const place =
    placeText(row.place, row.owner) ||
    (folder ? "Folder" : assetKind(row.kind as DocumentKind).label);
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-2">
        <Icon
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="min-w-0 truncate text-body font-medium text-foreground">
          {row.title}
        </span>
      </span>
      <span className="min-w-0 truncate text-meta text-muted-foreground">
        {place}
      </span>
    </>
  );
  // A folder opens in the Explorer, as "Show in Explorer" does; a document on its own page.
  return folder ? (
    <button
      type="button"
      data-slot="home-pin-tile"
      data-resource-id={row.id}
      onClick={() => explorerActions.open(row.id)}
      className={TILE}
    >
      {body}
    </button>
  ) : (
    <a
      href={toHash({ kind: "managed", view: "document", id: row.id })}
      data-slot="home-pin-tile"
      data-resource-id={row.id}
      className={TILE}
    >
      {body}
    </a>
  );
}
