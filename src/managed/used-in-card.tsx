/**
 * DG-143: the "Used in" lines of a component's hover card. Fetched when the card opens (first
 * five uses); the card never waits for it, and a failed request draws nothing.
 */
import { useEffect, useState } from "react";
import { Button, Text } from "@elabs-ai/components-ui";
import type { UsedInEntry } from "./guards";
import { managedClient } from "./store";
import { useDocumentFolder } from "../links/atlas-target";
import {
  USED_IN_CARD_LIMIT,
  USED_IN_LABELS,
  usedInCardCut,
  type UsedInCardCut,
  type UsedInRow,
} from "./used-in";

/**
 * DG-285: a use in a referenced diagram's popup, told apart from a namesake by its kind, its
 * folder (read as the link layer reads it, said only when it can be read) and its versions.
 */
function PlacedUse({ row }: { row: UsedInRow }) {
  const folder = useDocumentFolder(row.id);
  const meta = [row.kind, folder, row.versions].filter(Boolean).join(" · ");
  return (
    <li className="flex min-w-0 flex-col" data-slot="details-card-use">
      <Button
        asChild
        variant="link"
        size="sm"
        className="h-auto self-start whitespace-normal break-words px-0 text-left"
      >
        <a href={row.href}>{row.title}</a>
      </Button>
      <Text variant="caption" tone="muted" className="break-words">
        {meta}
      </Text>
    </li>
  );
}

/**
 * The lines; `empty` (DG-153, the explorer's detail card) is said when there are none, where
 * the hover card draws nothing.
 */
export function UsedInCardLines({
  cut,
  empty,
  places = false,
}: {
  cut: UsedInCardCut;
  empty?: string;
  /** DG-285: each use with its kind, folder and versions (a referenced diagram's popup). */
  places?: boolean;
}) {
  const none = cut.rows.length === 0 && !cut.more;
  if (none && !empty) return null;
  return (
    <div className="flex flex-col items-start" data-slot="details-card-used-in">
      <Text variant="meta" tone="muted">
        {USED_IN_LABELS.cardHeading}
      </Text>
      {none ? <Text variant="meta">{empty}</Text> : null}
      {!places ? (
        cut.rows.map((row) => (
          <Button
            key={row.id}
            asChild
            variant="link"
            size="sm"
            className="h-auto whitespace-normal break-words px-0 text-left"
          >
            <a href={row.href}>{row.title}</a>
          </Button>
        ))
      ) : cut.rows.length ? (
        <ul className="flex w-full min-w-0 flex-col gap-1">
          {cut.rows.map((row) => (
            <PlacedUse key={row.id} row={row} />
          ))}
        </ul>
      ) : null}
      {cut.more ? (
        <Button asChild variant="link" size="sm" className="px-0">
          <a href={cut.allUsesHref}>{USED_IN_LABELS.allUses}</a>
        </Button>
      ) : null}
    </div>
  );
}

export function UsedInCardSection({
  componentId,
  empty,
  places,
}: {
  componentId: string;
  /** Said when nothing uses it (the hover card says nothing). */
  empty?: string;
  /** Each use with its kind, folder and versions (`UsedInCardLines`). */
  places?: boolean;
}) {
  const [state, setState] = useState<{
    entries: UsedInEntry[];
    nextCursor: string | null;
  } | null>(null);
  useEffect(() => {
    const request = new AbortController();
    setState(null);
    managedClient()
      .usedIn(componentId, {
        limit: USED_IN_CARD_LIMIT,
        signal: request.signal,
      })
      .then((page) => {
        if (!request.signal.aborted)
          setState({ entries: page.items, nextCursor: page.nextCursor });
      })
      .catch(() => {
        /* A hover card shows no error. */
      });
    return () => request.abort();
  }, [componentId]);
  return state ? (
    <UsedInCardLines
      cut={usedInCardCut(componentId, state.entries, state.nextCursor)}
      empty={empty}
      places={places}
    />
  ) : null;
}
