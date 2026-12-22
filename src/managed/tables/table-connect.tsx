/**
 * DG-586: connecting a column to the table its words name, and showing more of that table's
 * columns here. The server says which columns could be connected (`GET …/offers`); a mark in such a
 * column's header opens the card that asks, and nothing connects without a yes. Afterwards, and
 * from the menu of any linked column, "Show from" lists the other table's columns with a switch
 * each. Someone who may not change the table sees neither.
 */
import {
  Button,
  Label,
  Popover,
  PopoverAnchor,
  PopoverContent,
  Switch,
  toast,
} from "@elabs-ai/components-ui";
import { CornerDownRight, Waypoints } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { COLUMN_LABELS, LINK_LABELS } from "./labels";
import { ColumnLabel, TypeIcon } from "./table-cell-editors";
import {
  dismissTableOffer,
  fetchTableOffers,
  type TableColumn,
  type TableOffer,
} from "./table-client";
import {
  addColumn,
  saveOperations,
  type ColumnMenuItem,
} from "./table-column-card";
import {
  definitionErrorMessage,
  undoBy,
  SAVE_DEPS,
  TOAST_NOTIFY,
  type InternalNotify,
  type InternalSaveDeps,
} from "./table-column-internal";
import {
  showChoices,
  shownAfter,
  shownLabel,
  type LinkedTable,
  type LinkedTables,
} from "./table-linked-tables";
import { linkedTableId } from "./table-links";

/** The pause after a saved cell before the offers are asked for again. */
export const OFFERS_PAUSE_MS = 3_000;
/** Names with no row there that the card quotes. */
const LEFT_QUOTED = 3;

const offerId = (offer: TableOffer) => `${offer.key}\n${offer.table.id}`;

export type ReadOffers = (
  tableId: string,
  options: { readonly signal?: AbortSignal },
) => Promise<TableOffer[]>;

/**
 * The offers for the table: asked for when it opens and after `revision` (the definition or the
 * rows were read again), and a while after `savedChanges` grew. `onNew` hears of an offer that
 * came up while the person worked, once per page. A failed question offers nothing.
 */
export function useTableOffers(
  tableId: string,
  enabled: boolean,
  revision: string,
  savedChanges: number,
  onNew: (offer: TableOffer) => void,
  read: ReadOffers = fetchTableOffers,
): readonly [readonly TableOffer[], (offer: TableOffer) => void] {
  const [offers, setOffers] = useState<readonly TableOffer[]>([]);
  const known = useRef<Set<string> | null>(null);
  const latest = useRef({ onNew, read, savedChanges });
  latest.current = { onNew, read, savedChanges };
  /** The count of saved changes at the last question. */
  const asked = useRef(savedChanges);

  const ask = useCallback(
    (signal: AbortSignal) => {
      asked.current = latest.current.savedChanges;
      latest.current.read(tableId, { signal }).then(
        (found) => {
          if (signal.aborted) return;
          setOffers(found);
          const first = known.current === null;
          const seen = (known.current ??= new Set());
          const fresh = found.filter((offer) => !seen.has(offerId(offer)));
          for (const offer of fresh) seen.add(offerId(offer));
          if (!first && fresh[0]) latest.current.onNew(fresh[0]);
        },
        () => undefined,
      );
    },
    [tableId],
  );

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    ask(controller.signal);
    return () => controller.abort();
  }, [enabled, revision, ask]);

  useEffect(() => {
    if (!enabled || savedChanges === asked.current) return;
    const controller = new AbortController();
    const timer = setTimeout(() => ask(controller.signal), OFFERS_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [enabled, savedChanges, ask]);

  const drop = useCallback(
    (offer: TableOffer) =>
      setOffers((now) => now.filter((o) => offerId(o) !== offerId(offer))),
    [],
  );
  return [enabled ? offers : [], drop];
}

/** The offer a column's header shows: one at a time. */
export const offerFor = (
  offers: readonly TableOffer[],
  key: string | undefined,
): TableOffer | null => offers.find((offer) => offer.key === key) ?? null;

/**
 * The header of a column that could be connected: its label, then the mark. The header's content
 * lies inside the library's sort button, so the mark is no button of its own; the column's menu
 * holds the same action for the keyboard.
 */
export function withConnectMark<
  D extends { id?: string; header?: unknown; meta?: object },
>(
  def: D,
  offer: TableOffer | null,
  columns: readonly TableColumn[],
  onOpen: (key: string) => void,
): D {
  const column = columns.find((c) => c.key === def.id);
  if (!offer || !column) return def;
  const inner =
    typeof def.header === "function"
      ? (def.header as (context: unknown) => ReactNode)
      : () => <ColumnLabel column={column} />;
  return {
    ...def,
    meta: { ...(def.meta ?? {}), label: column.label },
    header: (context: unknown) => (
      <span
        data-slot="table-header-connect"
        className="inline-flex min-w-0 items-center gap-1.5"
      >
        {inner(context)}
        <span
          data-slot="table-connect-mark"
          title={LINK_LABELS.connectTitle(column.label, offer.table.title)}
          aria-hidden="true"
          className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-sm bg-accent text-accent-foreground hover:bg-accent/70"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onOpen(column.key);
          }}
        >
          <Waypoints className="size-3.5" />
        </span>
      </span>
    ),
  };
}

const headerOf = (key: string): Element | null =>
  document.querySelector(
    `[data-slot="table-grid"] thead th[data-column="${CSS.escape(key)}"]`,
  );

/** A card that hangs from a column's header. */
function HeaderCard({
  columnKey,
  slot,
  titleId,
  className,
  onClose,
  children,
}: {
  readonly columnKey: string;
  readonly slot: string;
  readonly titleId: string;
  readonly className: string;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const anchor = useRef<Element>(null);
  if (anchor.current === null || !anchor.current.isConnected)
    anchor.current = headerOf(columnKey) ?? document.body;
  return (
    <Popover modal open onOpenChange={(open) => (open ? undefined : onClose())}>
      <PopoverAnchor virtualRef={anchor} />
      <PopoverContent
        data-slot={slot}
        aria-labelledby={titleId}
        align="end"
        sideOffset={4}
        collisionPadding={12}
        className={className}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          headerOf(columnKey)?.querySelector("button")?.focus();
        }}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

/** "Connect Supplier to Suppliers?" with what is found there and what stays text. */
export function ConnectCard({
  column,
  offer,
  busy,
  onConnect,
  onNever,
  onClose,
}: {
  readonly column: TableColumn;
  readonly offer: TableOffer;
  readonly busy: boolean;
  readonly onConnect: () => void;
  readonly onNever: () => void;
  readonly onClose: () => void;
}) {
  const id = useId();
  const names = offer.left.slice(0, LEFT_QUOTED).map((entry) => entry.text);
  return (
    <HeaderCard
      columnKey={column.key}
      slot="table-connect-card"
      titleId={id}
      className="flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-3 p-4"
      onClose={onClose}
    >
      <h2 id={id} className="text-label font-semibold">
        {LINK_LABELS.connectTitle(column.label, offer.table.title)}
      </h2>
      <p className="text-body">
        {LINK_LABELS.connectShows(offer.shows.slice(0, 2))}
      </p>
      <p className="text-caption text-muted-foreground">
        {LINK_LABELS.found(offer.found, offer.of, offer.table.title)}
        {offer.leftCount > 0
          ? ` ${LINK_LABELS.stay(names, offer.leftCount)}`
          : ""}
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={onNever}>
          {LINK_LABELS.never}
        </Button>
        <Button type="button" autoFocus disabled={busy} onClick={onConnect}>
          {LINK_LABELS.connect}
        </Button>
      </div>
    </HeaderCard>
  );
}

/** "Show from Suppliers": each column there, with a switch for whether it is shown here. */
export function ShowFromCard({
  link,
  table,
  columns,
  busy,
  onShow,
  onHide,
  onClose,
}: {
  readonly link: TableColumn;
  readonly table: LinkedTable;
  readonly columns: readonly TableColumn[];
  readonly busy: boolean;
  readonly onShow: (column: TableColumn) => void;
  readonly onHide: (shown: TableColumn) => void;
  readonly onClose: () => void;
}) {
  const id = useId();
  const choices = showChoices(link, table, columns);
  return (
    <HeaderCard
      columnKey={link.key}
      slot="table-show-from"
      titleId={id}
      className="flex max-h-[min(var(--radix-popover-content-available-height),28rem)] w-72 max-w-[calc(100vw-1.5rem)] flex-col overflow-y-auto p-2"
      onClose={onClose}
    >
      <h2 id={id} className="px-2 py-1.5 text-label font-semibold">
        {LINK_LABELS.showTitle(table.title)}
      </h2>
      {choices.length === 0 ? (
        <p className="px-2 py-1.5 text-body text-muted-foreground">
          {LINK_LABELS.showNothing(table.title)}
        </p>
      ) : (
        choices.map(({ column, shown }) => (
          <div
            key={column.key}
            className="flex min-h-9 items-center gap-2.5 rounded-sm px-2 hover:bg-surface-muted"
          >
            <TypeIcon
              type={column.type}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <Label
              htmlFor={`${id}-${column.key}`}
              className="min-w-0 flex-1 truncate font-normal"
            >
              {column.label}
            </Label>
            <Switch
              id={`${id}-${column.key}`}
              checked={shown !== null}
              // Held, not greyed out: one save at a time, and the focus stays on the switch.
              aria-disabled={busy || undefined}
              onCheckedChange={() => {
                if (busy) return;
                if (shown) onHide(shown);
                else onShow(column);
              }}
            />
          </div>
        ))
      )}
    </HeaderCard>
  );
}

export interface ConnectControls {
  readonly offers: readonly TableOffer[];
  /** Opens the card that asks to connect the column. */
  readonly openConnect: (key: string) => void;
  /** Entries for the column's menu: "Connect" or "Show more…". */
  readonly items: (column: TableColumn) => ColumnMenuItem[];
  readonly view: ReactNode;
}

interface Options {
  readonly tables: LinkedTables;
  /** Changes when the table's rows were read again. */
  readonly revision: string;
  readonly savedChanges: number;
  /** The rows to read again: a connected or shown column changes what they hold. */
  readonly onRowsChanged: () => void;
  /** Takes a shown column away, as its own menu does. */
  readonly onRemove: (column: TableColumn) => Promise<void> | void;
  readonly deps?: InternalSaveDeps;
  readonly notify?: InternalNotify;
  readonly read?: ReadOffers;
}

/** Brings a new column's header into view once the grid has drawn it. */
function showHeader(key: string): void {
  let tries = 0;
  const look = () => {
    const header = headerOf(key);
    if (header) header.scrollIntoView({ block: "nearest", inline: "nearest" });
    else if (++tries < 50) window.setTimeout(look, 100);
  };
  look();
}

export function useTableConnect(
  tableId: string,
  canEdit: boolean,
  columns: readonly TableColumn[],
  {
    tables,
    revision,
    savedChanges,
    onRowsChanged,
    onRemove,
    deps = SAVE_DEPS,
    notify = TOAST_NOTIFY,
    read,
  }: Options,
): ConnectControls | undefined {
  const [open, setOpen] = useState<{
    readonly card: "connect" | "show";
    readonly key: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const openConnect = useCallback(
    (key: string) => setOpen({ card: "connect", key }),
    [],
  );
  const definition = useMemo(
    () =>
      JSON.stringify(columns.map((c) => [c.key, c.type, c.table, c.options])),
    [columns],
  );
  const [offers, drop] = useTableOffers(
    tableId,
    canEdit,
    `${revision}\n${definition}`,
    savedChanges,
    (offer) =>
      void toast(LINK_LABELS.found(offer.found, offer.of, offer.table.title), {
        action: {
          label: LINK_LABELS.connect,
          onClick: () => openConnect(offer.key),
        },
      }),
    read,
  );
  const failed = (error: unknown) =>
    notify.failed(definitionErrorMessage(error));

  const connect = (column: TableColumn, offer: TableOffer) => {
    setBusy(true);
    const summary = LINK_LABELS.connectSummary(column.label, offer.table.title);
    void saveOperations(
      tableId,
      [
        {
          op: "setColumn",
          key: column.key,
          set: {
            type: "link",
            table: `ws/${offer.table.id}`,
            ...(column.type === "choice" ? { options: null } : {}),
          },
        },
      ],
      summary,
      deps,
    )
      .then((saved) => {
        drop(offer);
        // The card of the connected column waits until the other table has been read.
        setOpen({ card: "show", key: column.key });
        onRowsChanged();
        if (saved)
          undoBy(
            tableId,
            saved,
            LINK_LABELS.connected(offer.leftCount, offer.table.title),
            COLUMN_LABELS.summaryBack(column.label),
            deps,
            notify,
            onRowsChanged,
          );
      }, failed)
      .finally(() => setBusy(false));
  };

  const never = (offer: TableOffer) => {
    setOpen(null);
    dismissTableOffer(tableId, { key: offer.key, table: offer.table.id }).then(
      () => drop(offer),
      failed,
    );
  };

  const show = (link: TableColumn, column: TableColumn) => {
    setBusy(true);
    void addColumn(
      tableId,
      {
        label: shownLabel(link, column, columns),
        type: "lookup",
        via: link.key,
        column: column.key,
      },
      shownAfter(link, columns),
      columns.map((c) => c.key),
      deps,
    )
      .then(({ key }) => {
        onRowsChanged();
        showHeader(key);
      }, failed)
      .finally(() => setBusy(false));
  };

  const hide = (shown: TableColumn) => {
    setBusy(true);
    void Promise.resolve(onRemove(shown)).finally(() => setBusy(false));
  };

  const items = useCallback(
    (column: TableColumn): ColumnMenuItem[] => {
      if (offerFor(offers, column.key))
        return [
          {
            id: "connect-column",
            label: LINK_LABELS.connect,
            icon: <Waypoints aria-hidden />,
            onSelect: () => openConnect(column.key),
          },
        ];
      if (column.type !== "link" || !tables.has(linkedTableId(column.table)))
        return [];
      return [
        {
          id: "show-more",
          label: LINK_LABELS.showMore,
          icon: <CornerDownRight aria-hidden />,
          onSelect: () => setOpen({ card: "show", key: column.key }),
        },
      ];
    },
    [offers, tables, openConnect],
  );

  if (!canEdit) return undefined;
  const column = columns.find((c) => c.key === open?.key);
  const offer = offerFor(offers, open?.key);
  const table =
    column?.type === "link" ? tables.get(linkedTableId(column.table)) : null;
  const close = () => setOpen(null);
  const view =
    open?.card === "connect" && column && offer ? (
      <ConnectCard
        key={column.key}
        column={column}
        offer={offer}
        busy={busy}
        onConnect={() => connect(column, offer)}
        onNever={() => never(offer)}
        onClose={close}
      />
    ) : open?.card === "show" && column && table ? (
      <ShowFromCard
        key={column.key}
        link={column}
        table={table}
        columns={columns}
        busy={busy}
        onShow={(there) => show(column, there)}
        onHide={hide}
        onClose={close}
      />
    ) : null;
  return { offers, openConnect, items, view };
}
