/**
 * DG-587: how the tables of a workbook or document connect, on one page: what the workbook is for,
 * the map, every connection in words with the ones Atlas could make, and the choices tables share.
 */
import {
  Button,
  cn,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@elabs-ai/components-ui";
import { Pencil, Spline, Tags } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isMap, parseDocument } from "yaml";
import { toast } from "@elabs-ai/components-ui";
import { listsOf, withPurpose } from "../../spec/table-workbook.mjs";
import {
  COLUMN_LABELS,
  joinNames,
  LINK_LABELS,
  WORKBOOK_LABELS as L,
} from "./labels";
import { ChoicePill } from "./table-cell-editors";
import {
  fetchTableFit,
  fetchTableOffers,
  type TableColumn,
  type TableOffer,
} from "./table-client";
import { ChoiceInputs } from "./table-choice-inputs";
import { saveOperations } from "./table-column-card";
import { cleanOptions } from "./table-column-define";
import {
  definitionErrorMessage,
  saveTableText,
  SAVE_DEPS,
  TOAST_NOTIFY,
  undoBy,
} from "./table-column-internal";
import { mapTables, sharedLists, type TableFamily } from "./table-family";
import { TableMap } from "./table-map";
import { saveSharedChoices } from "./table-shared-choices";
import { placeTables } from "./table-map-place";

/** Under this the words of a card are too small to read: the map scrolls instead. */
const SMALLEST = 0.7;

const purposeOf = (yaml: string): string => {
  const doc = parseDocument(yaml);
  const about = isMap(doc.contents) ? doc.contents.get("about") : null;
  return typeof about === "string" ? about : "";
};

export interface TableMapPageProps {
  readonly family: TableFamily;
  /** The workbook's own text; null for the tables of a document. */
  readonly yaml: string | null;
  readonly canEdit: boolean;
  /** Left out for a saved template, whose tables have no pages. */
  readonly onOpen?: (tableId: string) => void;
  /** What stands at the right of the first line. */
  readonly action?: ReactNode;
  /** Asks for the tables again after a change. */
  readonly onChanged: () => void;
}

export function TableMapPage({
  family,
  yaml,
  canEdit,
  onOpen,
  action,
  onChanged,
}: TableMapPageProps) {
  const { tables } = family;
  const map = useMemo(() => mapTables(tables), [tables]);
  const [offers, dropOffer] = useOffers(family, canEdit);
  const [busy, setBusy] = useState(false);

  const connect = async (
    tableId: string,
    key: string,
    target: { id: string; title: string },
    leftCount?: number,
  ) => {
    const column = tables
      .find(({ id }) => id === tableId)
      ?.columns.find((c) => c.key === key);
    if (!column) return;
    setBusy(true);
    try {
      const left =
        leftCount ??
        (await fetchTableFit(tableId, key, target.id))?.leftCount ??
        0;
      const saved = await saveOperations(
        tableId,
        [
          {
            op: "setColumn",
            key,
            set: {
              type: "link",
              table: `ws/${target.id}`,
              ...(column.type === "choice" ? { options: null } : {}),
            },
          },
        ],
        LINK_LABELS.connectSummary(column.label, target.title),
        SAVE_DEPS,
      );
      dropOffer(tableId, key);
      onChanged();
      if (saved)
        undoBy(
          tableId,
          saved,
          LINK_LABELS.connected(left, target.title),
          COLUMN_LABELS.summaryBack(column.label),
          SAVE_DEPS,
          TOAST_NOTIFY,
          onChanged,
        );
    } catch (error) {
      TOAST_NOTIFY.failed(definitionErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const outside =
    family.parent.kind === "workbook" ? L.outside : L.outsideDocument;
  const here = new Set(tables.map(({ id }) => id));
  const connections = tables.flatMap((table) =>
    table.links.map((link) => ({
      table,
      link,
      label:
        table.columns.find(({ key }) => key === link.key)?.label ?? link.key,
    })),
  );
  const lists = yaml === null ? {} : listsOf(yaml);
  const shared = yaml === null ? [] : sharedLists(tables);

  return (
    <div
      data-slot="table-map-page"
      className="min-h-0 min-w-0 flex-1 overflow-auto bg-card"
    >
      <div className="mx-auto max-w-[1080px] px-4 pt-5 pb-12 md:px-7">
        {action ? <div className="mb-3 flex justify-end">{action}</div> : null}
        {yaml === null ? null : (
          <Purpose
            workbookId={family.parent.id}
            text={purposeOf(yaml)}
            canEdit={canEdit}
          />
        )}
        {tables.length === 0 ? (
          <p className="text-muted-foreground">{canEdit ? L.empty : null}</p>
        ) : (
          <Fitted tables={map}>
            <TableMap
              tables={map}
              {...(onOpen ? { onOpen } : {})}
              {...(canEdit
                ? {
                    onConnect: (id: string, key: string, targetId: string) => {
                      const target = tables.find((t) => t.id === targetId);
                      if (target && !busy) void connect(id, key, target);
                    },
                  }
                : {})}
            />
          </Fitted>
        )}
        <div className="mt-7 grid grid-cols-[repeat(auto-fit,minmax(min(360px,100%),1fr))] gap-x-12 gap-y-7">
          <Facts title={L.connections}>
            {connections.length === 0 && offers.length === 0 ? (
              <p className="text-muted-foreground">
                {canEdit ? L.noConnections : L.noConnectionsRead}
              </p>
            ) : null}
            {connections.map(({ table, link, label }) => (
              <Fact key={`${table.id}/${link.key}`} icon={<Spline />}>
                <span className="min-w-0">
                  <b className="font-semibold">{label}</b> in {table.title}{" "}
                  comes from{" "}
                  {"closed" in link.table ? L.closedTable : link.table.title}
                  {"id" in link.table && !here.has(link.table.id) ? (
                    <span className="text-muted-foreground">, {outside}</span>
                  ) : null}
                </span>
                {link.unmatched > 0 ? (
                  <button
                    type="button"
                    className="rounded-sm text-muted-foreground underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => onOpen?.(table.id)}
                  >
                    {L.notFound(link.unmatched)}
                  </button>
                ) : null}
              </Fact>
            ))}
            {offers.map(({ table, offer }) => (
              <Fact
                key={`${table.id}/${offer.key}/offer`}
                slot="table-map-offer"
                icon={<Spline className="opacity-50" />}
              >
                <span className="min-w-0">
                  <b className="font-semibold">
                    {table.columns.find(({ key }) => key === offer.key)
                      ?.label ?? offer.key}
                  </b>{" "}
                  in {table.title} could come from {offer.table.title}
                  {here.has(offer.table.id) ? "" : ` (${outside})`},{" "}
                  <span className="text-muted-foreground">
                    {L.fits(offer.found, offer.of)}
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void connect(
                      table.id,
                      offer.key,
                      offer.table,
                      offer.leftCount,
                    )
                  }
                >
                  {LINK_LABELS.connect}
                </Button>
              </Fact>
            ))}
          </Facts>
          {shared.length === 0 ? null : (
            <Facts title={L.sharedChoices}>
              {shared.map(({ list, label, tables: users }) => {
                const options = [...(lists[list]?.options ?? [])];
                const column = {
                  key: list,
                  label,
                  type: "choice",
                  options,
                } as TableColumn;
                return (
                  <Fact key={list} slot="table-map-list" icon={<Tags />}>
                    <span>
                      <b className="font-semibold">{label}</b> in{" "}
                      {joinNames(users)}
                    </span>
                    <span className="flex flex-wrap gap-1">
                      {options.map((option) => (
                        <ChoicePill
                          key={option}
                          column={column}
                          value={option}
                        />
                      ))}
                    </span>
                    {canEdit ? (
                      <SharedChoicesCard
                        workbookId={family.parent.id}
                        list={list}
                        label={label}
                        options={options}
                        onChanged={onChanged}
                      />
                    ) : null}
                  </Fact>
                );
              })}
            </Facts>
          )}
        </div>
      </div>
    </div>
  );
}

/** The pencil beside shared choices, and the card it opens. */
function SharedChoicesCard({
  workbookId,
  list,
  label,
  options,
  onChanged,
}: {
  readonly workbookId: string;
  readonly list: string;
  readonly label: string;
  readonly options: readonly string[];
  readonly onChanged: () => void;
}) {
  const [draft, setDraft] = useState<readonly string[] | null>(null);
  const title = L.editChoices(label);
  const save = () => {
    const after = cleanOptions([...(draft ?? [])]);
    setDraft(null);
    if (JSON.stringify(after) === JSON.stringify(options)) return;
    saveSharedChoices(
      { workbookId, list },
      { before: options, after, label },
      SAVE_DEPS,
      TOAST_NOTIFY,
      onChanged,
    ).catch((error: unknown) =>
      TOAST_NOTIFY.failed(definitionErrorMessage(error)),
    );
  };
  return (
    <Popover
      modal
      open={draft !== null}
      onOpenChange={(open) => setDraft(open ? options : null)}
    >
      <PopoverTrigger asChild>
        <IconButton
          type="button"
          variant="ghost"
          size="icon-sm"
          label={title}
          icon={<Pencil />}
        />
      </PopoverTrigger>
      <PopoverContent
        data-slot="table-shared-choices-card"
        aria-label={title}
        align="start"
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto p-4"
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <ChoiceInputs
            options={draft ?? []}
            onOptions={setDraft}
            hint={COLUMN_LABELS.sharedHint}
          />
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setDraft(null)}
            >
              {COLUMN_LABELS.cancel}
            </Button>
            <Button type="submit">{COLUMN_LABELS.done}</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function Facts({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="text-sm">
      <h2 className="mb-2 font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Fact({
  icon,
  slot = "table-map-fact",
  children,
}: {
  readonly icon: ReactNode;
  readonly slot?: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      data-slot={slot}
      className="flex min-h-8 flex-wrap items-center gap-x-2.5 gap-y-1 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground"
    >
      {icon}
      {children}
    </div>
  );
}

/** The map as large as the page allows, never cut. */
function Fitted({
  tables,
  children,
}: {
  readonly tables: Parameters<typeof placeTables>[0];
  readonly children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const { width, height } = useMemo(() => placeTables(tables), [tables]);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setRoom(element.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale =
    room > 0 ? Math.max(SMALLEST, Math.min(1, (room - 4) / width)) : 1;
  return (
    <div ref={box} className="overflow-x-auto px-0.5 pt-1 pb-3">
      <div
        className="mx-auto"
        style={{ width: width * scale, height: height * scale }}
      >
        <div
          style={{
            transform: `scale(${scale})`,
            transformOrigin: "0 0",
            width,
          }}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

/** One sentence that says what the workbook is for; saved when the person leaves it. */
function Purpose({
  workbookId,
  text,
  canEdit,
}: {
  readonly workbookId: string;
  readonly text: string;
  readonly canEdit: boolean;
}) {
  const [value, setValue] = useState(text);
  const latest = useRef({ value, saved: text });
  latest.current.value = value;
  useEffect(() => {
    if (latest.current.value === latest.current.saved) setValue(text);
    latest.current.saved = text;
  }, [text]);
  const save = () => {
    const now = latest.current.value.trim();
    if (now === latest.current.saved.trim()) return;
    latest.current.saved = now;
    saveTableText(
      workbookId,
      (yaml) => withPurpose(yaml, now === "" ? null : now),
      L.purposeSummary,
      SAVE_DEPS,
    ).catch((error: unknown) => {
      latest.current.saved = text;
      toast.error(L.purposeFailed, {
        description: definitionErrorMessage(error),
      });
    });
  };
  const leaving = useRef(save);
  leaving.current = save;
  useEffect(() => () => leaving.current(), []);
  if (!canEdit)
    return text === "" ? null : <p className="mb-5 py-1 text-base">{text}</p>;
  return (
    <textarea
      rows={1}
      aria-label={L.purpose}
      placeholder={L.purposeHint}
      maxLength={2000}
      data-slot="workbook-purpose"
      className={cn(
        "mb-5 block field-sizing-content w-full resize-none border-b border-transparent bg-transparent py-1 text-base outline-none",
        "placeholder:text-muted-foreground focus:border-ring",
      )}
      value={value}
      onChange={(event) =>
        setValue(event.target.value.replace(/\s*\n\s*/g, " "))
      }
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.stopPropagation();
          setValue(latest.current.saved);
        }
      }}
    />
  );
}

interface PlacedOffer {
  readonly table: TableFamily["tables"][number];
  readonly offer: TableOffer;
}

/** What Atlas could connect, table by table as the answers come. */
function useOffers(
  { tables }: TableFamily,
  canEdit: boolean,
): readonly [readonly PlacedOffer[], (tableId: string, key: string) => void] {
  const [found, setFound] = useState<ReadonlyMap<string, TableOffer[]>>(
    new Map(),
  );
  const asked = tables
    .filter(({ columns }) => columns.some(({ type }) => type === "text"))
    .map(({ id, links }) => `${id}:${links.length}`)
    .join(" ");
  useEffect(() => {
    if (!canEdit || asked === "") return;
    const controller = new AbortController();
    void (async () => {
      // One after the other: each answer reads the table's names.
      for (const id of asked.split(" ").map((s) => s.split(":")[0]!)) {
        const offers = await fetchTableOffers(id, {
          signal: controller.signal,
        }).catch(() => []);
        if (controller.signal.aborted) return;
        setFound((now) => new Map(now).set(id, offers));
      }
    })();
    return () => controller.abort();
  }, [asked, canEdit]);
  const drop = (tableId: string, key: string) =>
    setFound((now) =>
      new Map(now).set(
        tableId,
        (now.get(tableId) ?? []).filter((offer) => offer.key !== key),
      ),
    );
  const offers = canEdit
    ? tables.flatMap((table) =>
        (found.get(table.id) ?? [])
          // The first column names the rows, so it stays text.
          .filter(
            ({ key }) =>
              key !== table.columns[0]?.key &&
              !table.links.some((link) => link.key === key),
          )
          .map((offer) => ({ table, offer })),
      )
    : [];
  return [offers, drop];
}
