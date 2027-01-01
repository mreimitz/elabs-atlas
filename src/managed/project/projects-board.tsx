/**
 * DG-261: the Projects board, `#m/projects` (RS-23 contract §7, board chapters 01 and 06). The
 * section root (Public › Projects in the sidebar) opens it.
 *
 * - One `listProjects` series feeds the Board and the List under one filter state; the filters
 *   persist per person (`project-board-model.ts`).
 * - Board: Planning, Building, Testing, Released (Archived only with "Show archived"), cards by
 *   last activity. A card lifts only when it may move (`stage-drop.ts`); a drop goes through
 *   `useStageMove`, the Project page stepper's hook too.
 * - List: the Explorer list's table and column rules over the same cards.
 * - Phone (≤ 480px): the filters in one sheet, a stage tab row and one column, no drag; the
 *   Project page's stepper moves the stage there.
 * - DG-318: `readOnly` is the same board in a link's Preview: every card is a read-only card (no
 *   drag, no Follow, as the `::project` embed's), and a filter changed there is not remembered.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { FolderKanban, Plus, Search, SlidersHorizontal } from "lucide-react";
import {
  Button,
  Combobox,
  FilterChip,
  Input,
  Separator,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  StatePanel,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  ViewToolbarFilters,
  cn,
} from "@elabs-ai/components-ui";
import { PROJECT_TYPES, type ProjectStage, type ProjectType } from "../guards";
import { PageEmptyState, PageGrid } from "../page-grid";
import { createPager, usePager, type Pager } from "../pager";
import { formatWhen, useManagedSession } from "../session";
import {
  MANAGED_DRAG_TYPE,
  canLift,
  columnAccepts,
  droppedCard,
  encodeProjectDrag,
  liftedCard,
  setLiftedCard,
} from "../stage-drop";
import { managedClient, managedNavActions, useManagedNav } from "../store";
import { CreateProjectDialog } from "./create-project-dialog";
import {
  DEFAULT_PROJECT_FILTERS,
  NO_CHOICES,
  activeFilterCount,
  boardColumns,
  collectChoices,
  filtersQuery,
  movedCard,
  phoneStage,
  readFilters,
  stillShown,
  writeFilters,
  type BoardColumn,
  type FilterChoices,
  type ProjectFilters,
  type ProjectScope,
  type ProjectView,
} from "./project-board-model";
import { ProjectCardView, projectCardHref } from "./project-card";
import {
  PROJECT_STAGE_LABELS,
  PROJECT_TYPE_LABELS,
} from "./project-descriptor";
import type { ProjectCard, ProjectFollow } from "./project-guards";
import { PersonFace } from "../person-face";
import { CardFollow } from "./project-follow";
import { useStageMove } from "./use-stage-move";

export const PROJECTS_BOARD_LABELS = {
  title: "Projects",
  description:
    "What the team builds, by stage. Owners and co-owners drag a card to move it.",
  search: "Search projects",
  searchPlaceholder: "Search projects…",
  type: "Type",
  tag: "Tag",
  product: "Product",
  owner: "Owner",
  findTag: "Find a tag…",
  findProduct: "Find a product…",
  findOwner: "Find a person…",
  noChoice: "Nothing to choose yet.",
  scope: "Whose projects",
  mine: "Mine",
  contributing: "Contributing",
  following: "Following",
  archived: "Show archived",
  view: "View",
  board: "Board",
  list: "List",
  filters: (n: number) => (n > 0 ? `Filters (${n})` : "Filters"),
  filtersTitle: "Filters",
  chip: (name: string, value: string) => `${name}: ${value}`,
  chosen: "chosen",
  stages: "Stages",
  emptyColumn: "No projects here.",
  dropHere: (stage: string) => `Drop to move to ${stage}`,
  count: (n: number) => (n === 1 ? "1 project" : `${n} projects`),
  loading: "Loading projects…",
  failed: "Projects could not be loaded",
  retry: "Retry",
  more: "Load more",
  empty: "No projects yet",
  emptyDescription:
    "Start a project draft in your Personal area with New project.",
  noMatch: "No projects match these filters",
  clear: "Clear filters",
  moved: (name: string, stage: string) => `${name} moved to ${stage}.`,
  name: "Name",
  stage: "Stage",
  release: "Last release",
  activity: "Last activity",
  tags: "Tags",
  draft: "Draft",
} as const;

/** The phone layout's width (contract §7). */
export const PHONE_QUERY = "(max-width: 480px)";
/** One page of cards (the server's maximum). */
const PAGE_LIMIT = 100;

type BoardCard = ProjectCard & { id: string };

const STAGE_DOT: Readonly<Record<ProjectStage, string>> = Object.freeze({
  planning: "bg-muted-foreground",
  building: "bg-primary",
  testing: "bg-warning",
  released: "bg-success",
  archived: "bg-muted-foreground/50",
});

function subscribePhone(listener: () => void): () => void {
  if (typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

function usePhone(): boolean {
  return useSyncExternalStore(
    subscribePhone,
    () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia(PHONE_QUERY).matches,
    () => false,
  );
}

/**
 * The filters, kept per person (unless `remember` is false); the search text is sent after a
 * short pause.
 */
function useBoardFilters(account: string | null, remember: boolean) {
  const [filters, setFilters] = useState<ProjectFilters>(() =>
    readFilters(account),
  );
  const [text, setText] = useState(filters.q);
  useEffect(() => {
    const next = readFilters(account);
    setFilters(next);
    setText(next.q);
  }, [account]);
  const change = (patch: Partial<ProjectFilters>) =>
    setFilters((current) => {
      const next = { ...current, ...patch };
      if (remember) writeFilters(account, next);
      return next;
    });
  useEffect(() => {
    if (text === filters.q) return;
    const timer = setTimeout(() => change({ q: text }), 250);
    return () => clearTimeout(timer);
    // `change` is recreated each render; the pause restarts only on new text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, filters.q]);
  const reset = () => {
    setText("");
    change({ ...DEFAULT_PROJECT_FILTERS, view: filters.view });
  };
  return { filters, change, text, setText, reset };
}

/** A card as a read-only board shows it: no stage move, no Follow (`ProjectCard.following`). */
function readOnlyCard(card: BoardCard): BoardCard {
  return { ...card, following: null, permissions: { setStage: false } };
}

export function ManagedProjectsPage({
  readOnly = false,
}: {
  /** DG-318: a link's Preview: nothing on the board changes anything. */
  readOnly?: boolean;
} = {}) {
  const session = useManagedSession();
  const [creating, setCreating] = useState(false);
  const personal = useManagedNav((state) => state.personal);
  const personalRoot =
    personal.area?.status === "ready" ? personal.area.root : null;
  useEffect(() => {
    if (!readOnly && personal.status === "idle")
      void managedNavActions.loadPersonal();
  }, [readOnly, personal.status]);
  const account = session
    ? `${session.subject.tenantId}:${session.subject.id}`
    : null;
  const { filters, change, text, setText, reset } = useBoardFilters(
    account,
    !readOnly,
  );
  const phone = usePhone();
  const queryKey = JSON.stringify(filtersQuery(filters));
  const pager = useMemo(
    () =>
      createPager<BoardCard>((cursor, signal) =>
        managedClient()
          .listProjects({
            ...(JSON.parse(queryKey) as ReturnType<typeof filtersQuery>),
            cursor,
            limit: PAGE_LIMIT,
            signal,
          })
          .then((page) => ({
            ...page,
            items: page.items.map((card) => {
              const listed = { ...card, id: card.documentId };
              return readOnly ? readOnlyCard(listed) : listed;
            }),
          })),
      ),
    [queryKey, readOnly],
  );
  useEffect(() => {
    void pager.load();
    return () => pager.abort();
  }, [pager]);
  const { items, cursor, status, error } = usePager<BoardCard>(pager);
  const [choices, setChoices] = useState<FilterChoices>(NO_CHOICES);
  useEffect(() => {
    setChoices((before) => collectChoices(items, before));
  }, [items]);
  const [said, setSaid] = useState("");
  const move = useStageMove<BoardCard>((card, moved) => {
    const next = movedCard(card, {
      stage: moved.project.stage,
      etag: moved.etag,
    });
    if (stillShown(next, filters)) pager.replace(next);
    else pager.remove(card.id);
    setSaid(
      PROJECTS_BOARD_LABELS.moved(
        card.name,
        PROJECT_STAGE_LABELS[moved.project.stage],
      ),
    );
  });
  // DG-262: a card's Follow answers the new state and count; the card shows them.
  const follow = (card: BoardCard, next: ProjectFollow) =>
    pager.replace({ ...card, ...next });
  const columns = boardColumns(items, filters.archived);
  const active = activeFilterCount(filters);
  const [sheet, setSheet] = useState(false);

  const controls = (
    <FilterControls
      filters={filters}
      change={change}
      text={text}
      setText={setText}
      choices={choices}
      stacked={phone}
    />
  );

  let body;
  if (status === "error" && items.length === 0)
    body = (
      <StatePanel
        kind="error"
        title={PROJECTS_BOARD_LABELS.failed}
        description={error}
        actions={
          <Button onClick={() => void pager.retry()}>
            {PROJECTS_BOARD_LABELS.retry}
          </Button>
        }
      />
    );
  else if (items.length === 0 && status !== "ready")
    body = <StatePanel kind="loading" title={PROJECTS_BOARD_LABELS.loading} />;
  else if (items.length === 0)
    body =
      active > 0 ? (
        <PageEmptyState
          title={PROJECTS_BOARD_LABELS.noMatch}
          icon={<FolderKanban aria-hidden="true" />}
          action={
            <Button variant="outline" onClick={reset}>
              {PROJECTS_BOARD_LABELS.clear}
            </Button>
          }
        />
      ) : (
        <PageEmptyState
          title={PROJECTS_BOARD_LABELS.empty}
          description={PROJECTS_BOARD_LABELS.emptyDescription}
          icon={<FolderKanban aria-hidden="true" />}
        />
      );
  else if (filters.view === "list") body = <ProjectList cards={items} />;
  else if (phone) body = <PhoneBoard columns={columns} onFollow={follow} />;
  else
    body = (
      <Board
        columns={columns}
        busy={move.busy}
        onDrop={(card, stage) => move.request(card, stage)}
        onFollow={follow}
        cards={items}
      />
    );

  return (
    <PageGrid
      data-slot="managed-projects"
      columnClassName="gap-4"
      data-projects-view={filters.view}
    >
      <header className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h1 className="text-title">{PROJECTS_BOARD_LABELS.title}</h1>
          {phone ? null : (
            <p className="text-body text-muted-foreground">
              {PROJECTS_BOARD_LABELS.description}
            </p>
          )}
        </div>
        {!readOnly ? (
          <Button
            size="sm"
            disabled={!personalRoot}
            title={
              personalRoot
                ? undefined
                : "Your Personal area must load before creating a project."
            }
            onClick={() => setCreating(true)}
          >
            <Plus aria-hidden="true" />
            New project
          </Button>
        ) : null}
        {phone ? (
          <Button
            variant="outline"
            size="sm"
            data-slot="projects-filters-button"
            onClick={() => setSheet(true)}
          >
            <SlidersHorizontal aria-hidden="true" />
            {PROJECTS_BOARD_LABELS.filters(active)}
          </Button>
        ) : null}
      </header>
      {!readOnly ? (
        <CreateProjectDialog
          folder={creating ? personalRoot : null}
          inPublic={false}
          onOpenChange={setCreating}
          onCreated={() => void pager.load()}
        />
      ) : null}
      {phone ? (
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent
            side="bottom"
            data-slot="projects-filters-sheet"
            className="max-h-[85dvh] overflow-y-auto"
          >
            <SheetHeader>
              <SheetTitle>{PROJECTS_BOARD_LABELS.filtersTitle}</SheetTitle>
            </SheetHeader>
            <div className="px-4 pb-4">{controls}</div>
          </SheetContent>
        </Sheet>
      ) : (
        controls
      )}
      {active > 0 ? (
        <ActiveFilters
          filters={filters}
          choices={choices}
          change={change}
          setText={setText}
          reset={reset}
        />
      ) : null}
      <p role="status" aria-live="polite" className="sr-only">
        {said}
      </p>
      {body}
      <More pager={pager} status={status} error={error} cursor={cursor} />
      {move.dialog}
    </PageGrid>
  );
}

function More({
  pager,
  status,
  error,
  cursor,
}: {
  pager: Pager<BoardCard>;
  status: string;
  error: string | null;
  cursor: string | null | undefined;
}) {
  if (status === "error" && pager.store.get().items.length > 0)
    return (
      <div role="alert" className="flex flex-col items-start gap-2">
        <p className="text-meta text-muted-foreground">{error}</p>
        <Button variant="outline" onClick={() => void pager.retry()}>
          {PROJECTS_BOARD_LABELS.retry}
        </Button>
      </div>
    );
  if (!cursor) return null;
  return (
    <Button
      variant="outline"
      className="self-start"
      disabled={status === "loading"}
      onClick={() => void pager.load(true)}
    >
      {status === "loading"
        ? PROJECTS_BOARD_LABELS.loading
        : PROJECTS_BOARD_LABELS.more}
    </Button>
  );
}

function FilterControls({
  filters,
  change,
  text,
  setText,
  choices,
  stacked,
}: {
  filters: ProjectFilters;
  change: (patch: Partial<ProjectFilters>) => void;
  text: string;
  setText: (text: string) => void;
  choices: FilterChoices;
  stacked: boolean;
}) {
  const L = PROJECTS_BOARD_LABELS;
  const picker = "w-full sm:w-36";
  return (
    <div
      role="group"
      aria-label={L.filtersTitle}
      data-slot="projects-filters"
      className={cn(
        "flex gap-2",
        stacked ? "flex-col items-stretch" : "flex-wrap items-center",
      )}
    >
      <div className={cn("relative", stacked ? "w-full" : "w-56")}>
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label={L.search}
          placeholder={L.searchPlaceholder}
          value={text}
          maxLength={200}
          className="ps-8"
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <Combobox
        aria-label={L.type}
        className={picker}
        placeholder={L.type}
        searchPlaceholder={L.type}
        emptyText={L.noChoice}
        options={PROJECT_TYPES.map((type) => ({
          value: type,
          label: PROJECT_TYPE_LABELS[type],
        }))}
        value={filters.type ?? undefined}
        onValueChange={(value) =>
          change({ type: (value || null) as ProjectType | null })
        }
      />
      <Combobox
        aria-label={L.tag}
        className={picker}
        placeholder={L.tag}
        searchPlaceholder={L.findTag}
        emptyText={L.noChoice}
        options={choices.tags.map((tag) => ({ value: tag, label: tag }))}
        value={filters.tag ?? undefined}
        onValueChange={(value) => change({ tag: value || null })}
      />
      <Combobox
        aria-label={L.product}
        className={picker}
        placeholder={L.product}
        searchPlaceholder={L.findProduct}
        emptyText={L.noChoice}
        options={choices.products}
        value={filters.product ?? undefined}
        onValueChange={(value) => change({ product: value || null })}
      />
      <Combobox
        aria-label={L.owner}
        className={picker}
        placeholder={L.owner}
        searchPlaceholder={L.findOwner}
        emptyText={L.noChoice}
        options={choices.owners}
        value={filters.owner ?? undefined}
        onValueChange={(value) => change({ owner: value || null })}
      />
      {stacked ? null : (
        <Separator orientation="vertical" className="mx-1 h-5" />
      )}
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        aria-label={L.scope}
        className="flex-wrap"
        value={filters.scope === "all" ? "" : filters.scope}
        onValueChange={(value) =>
          change({ scope: (value || "all") as ProjectScope })
        }
      >
        <ToggleGroupItem value="mine">{L.mine}</ToggleGroupItem>
        <ToggleGroupItem value="contributing">{L.contributing}</ToggleGroupItem>
        <ToggleGroupItem value="following">{L.following}</ToggleGroupItem>
      </ToggleGroup>
      <Toggle
        variant="outline"
        size="sm"
        pressed={filters.archived}
        onPressedChange={(archived) => change({ archived })}
        className={stacked ? "self-start" : undefined}
      >
        {L.archived}
      </Toggle>
      <ToggleGroup
        type="single"
        variant="segmented"
        size="sm"
        aria-label={L.view}
        className={stacked ? "self-start" : "ms-auto"}
        value={filters.view}
        onValueChange={(value) => {
          if (value) change({ view: value as ProjectView });
        }}
      >
        <ToggleGroupItem value="board">{L.board}</ToggleGroupItem>
        <ToggleGroupItem value="list">{L.list}</ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

function ActiveFilters({
  filters,
  choices,
  change,
  setText,
  reset,
}: {
  filters: ProjectFilters;
  choices: FilterChoices;
  change: (patch: Partial<ProjectFilters>) => void;
  setText: (text: string) => void;
  reset: () => void;
}) {
  const L = PROJECTS_BOARD_LABELS;
  const label = (list: FilterChoices["products"], value: string) =>
    list.find((option) => option.value === value)?.label ?? L.chosen;
  return (
    <ViewToolbarFilters onClearAll={reset} data-slot="projects-active-filters">
      {filters.q.trim() ? (
        <FilterChip
          label={L.chip(L.search, filters.q.trim())}
          onRemove={() => {
            setText("");
            change({ q: "" });
          }}
        />
      ) : null}
      {filters.type ? (
        <FilterChip
          label={L.chip(L.type, PROJECT_TYPE_LABELS[filters.type])}
          onRemove={() => change({ type: null })}
        />
      ) : null}
      {filters.tag ? (
        <FilterChip
          label={L.chip(L.tag, filters.tag)}
          onRemove={() => change({ tag: null })}
        />
      ) : null}
      {filters.product ? (
        <FilterChip
          label={L.chip(L.product, label(choices.products, filters.product))}
          onRemove={() => change({ product: null })}
        />
      ) : null}
      {filters.owner ? (
        <FilterChip
          label={L.chip(L.owner, label(choices.owners, filters.owner))}
          onRemove={() => change({ owner: null })}
        />
      ) : null}
      {filters.scope !== "all" ? (
        <FilterChip
          label={L[filters.scope]}
          onRemove={() => change({ scope: "all" })}
        />
      ) : null}
      {filters.archived ? (
        <FilterChip
          label={L.archived}
          onRemove={() => change({ archived: false })}
        />
      ) : null}
    </ViewToolbarFilters>
  );
}

function ColumnHead({ column }: { column: BoardColumn }) {
  return (
    <h2 className="flex items-center gap-2 px-1.5 pt-1 pb-1.5 text-eyebrow font-semibold tracking-wider text-muted-foreground uppercase">
      <span
        aria-hidden="true"
        className={cn("size-2 rounded-full", STAGE_DOT[column.stage])}
      />
      {PROJECT_STAGE_LABELS[column.stage]}
      <span className="ms-auto rounded-full border border-border bg-card px-2 text-meta font-normal tracking-normal normal-case">
        <span aria-hidden="true">{column.cards.length}</span>
        <span className="sr-only">
          , {PROJECTS_BOARD_LABELS.count(column.cards.length)}
        </span>
      </span>
    </h2>
  );
}

function EmptyColumn() {
  return (
    <p className="rounded-lg border border-dashed border-border px-2 py-6 text-center text-meta text-muted-foreground">
      {PROJECTS_BOARD_LABELS.emptyColumn}
    </p>
  );
}

function Board({
  columns,
  cards,
  busy,
  onDrop,
  onFollow,
}: {
  columns: BoardColumn<BoardCard>[];
  cards: readonly BoardCard[];
  busy: string | null;
  onDrop: (card: BoardCard, stage: ProjectStage) => void;
  onFollow: (card: BoardCard, next: ProjectFollow) => void;
}) {
  const [lifted, setLifted] = useState<string | null>(null);
  const [over, setOver] = useState<ProjectStage | null>(null);
  const end = () => {
    setLiftedCard(null);
    setLifted(null);
    setOver(null);
  };
  useEffect(() => () => setLiftedCard(null), []);
  return (
    <div className="overflow-x-auto pb-1" data-slot="projects-board">
      <div
        className={cn(
          "grid items-start gap-3",
          columns.length > 4
            ? "grid-cols-[repeat(5,minmax(13rem,1fr))]"
            : "grid-cols-[repeat(4,minmax(13rem,1fr))]",
        )}
      >
        {columns.map((column) => {
          const accepting = over === column.stage;
          return (
            <section
              key={column.stage}
              aria-labelledby={`projects-column-${column.stage}`}
              data-project-column={column.stage}
              data-drop-target={accepting || undefined}
              className={cn(
                "flex min-h-60 flex-col gap-2.5 rounded-xl border border-border bg-surface-muted p-2.5",
                column.stage === "archived" && "opacity-80",
                accepting && "border-primary bg-primary/5",
              )}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes(MANAGED_DRAG_TYPE))
                  return;
                if (!columnAccepts(liftedCard(), column.stage)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (over !== column.stage) setOver(column.stage);
              }}
              onDragLeave={(event) => {
                if (
                  !event.currentTarget.contains(
                    event.relatedTarget as Node | null,
                  )
                )
                  setOver((current) =>
                    current === column.stage ? null : current,
                  );
              }}
              onDrop={(event) => {
                event.preventDefault();
                const card = droppedCard(
                  liftedCard(),
                  event.dataTransfer.getData(MANAGED_DRAG_TYPE),
                );
                end();
                const listed = card
                  ? cards.find((c) => c.documentId === card.documentId)
                  : undefined;
                if (listed) onDrop(listed, column.stage);
              }}
            >
              <div id={`projects-column-${column.stage}`}>
                <ColumnHead column={column} />
              </div>
              {column.cards.length === 0 ? <EmptyColumn /> : null}
              {column.cards.map((card) => (
                <ProjectCardView
                  key={card.documentId}
                  card={card}
                  level={3}
                  follow={
                    <CardFollow
                      card={card}
                      onChange={(next) => onFollow(card, next)}
                    />
                  }
                  lifted={lifted === card.documentId}
                  busy={busy === card.documentId}
                  drag={
                    canLift(card) && busy !== card.documentId
                      ? {
                          onDragStart: (event) => {
                            event.dataTransfer.setData(
                              MANAGED_DRAG_TYPE,
                              encodeProjectDrag(card),
                            );
                            event.dataTransfer.effectAllowed = "move";
                            setLiftedCard(card);
                            setLifted(card.documentId);
                          },
                          onDragEnd: end,
                        }
                      : undefined
                  }
                />
              ))}
              {accepting ? (
                <p
                  aria-hidden="true"
                  className="rounded-lg border border-dashed border-primary px-2 py-3 text-center text-meta text-primary-text"
                >
                  {PROJECTS_BOARD_LABELS.dropHere(
                    PROJECT_STAGE_LABELS[column.stage],
                  )}
                </p>
              ) : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function PhoneBoard({
  columns,
  onFollow,
}: {
  columns: BoardColumn<BoardCard>[];
  onFollow: (card: BoardCard, next: ProjectFollow) => void;
}) {
  const [chosen, setChosen] = useState<ProjectStage | null>(null);
  const stage = phoneStage(columns, chosen);
  return (
    <Tabs
      value={stage}
      onValueChange={(value) => setChosen(value as ProjectStage)}
      className="flex flex-col gap-3"
      data-slot="projects-phone-board"
    >
      <TabsList
        aria-label={PROJECTS_BOARD_LABELS.stages}
        className="max-w-full justify-start overflow-x-auto"
      >
        {columns.map((column) => (
          <TabsTrigger
            key={column.stage}
            value={column.stage}
            data-project-tab={column.stage}
          >
            {PROJECT_STAGE_LABELS[column.stage]}
            <span className="ms-1 text-muted-foreground">
              {column.cards.length}
            </span>
          </TabsTrigger>
        ))}
      </TabsList>
      {columns.map((column) => (
        <TabsContent
          key={column.stage}
          value={column.stage}
          data-project-column={column.stage}
          className="flex flex-col gap-2.5"
        >
          {column.cards.length === 0 ? <EmptyColumn /> : null}
          {column.cards.map((card) => (
            <ProjectCardView
              key={card.documentId}
              card={card}
              level={2}
              follow={
                <CardFollow
                  card={card}
                  onChange={(next) => onFollow(card, next)}
                />
              }
            />
          ))}
        </TabsContent>
      ))}
    </Tabs>
  );
}

/** The Explorer list's narrow rule (`explorer-browser.tsx`): these columns give way below 48rem. */
const NARROW_HIDDEN = "@max-3xl:hidden";
const NAME_CELL = "w-full max-w-0";

export function ProjectList({ cards }: { cards: readonly BoardCard[] }) {
  const L = PROJECTS_BOARD_LABELS;
  return (
    <div className="@container" data-slot="projects-list">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={NAME_CELL}>{L.name}</TableHead>
            <TableHead className={NARROW_HIDDEN}>{L.type}</TableHead>
            <TableHead>{L.stage}</TableHead>
            <TableHead className={NARROW_HIDDEN}>{L.owner}</TableHead>
            <TableHead className={NARROW_HIDDEN}>{L.release}</TableHead>
            <TableHead className="@max-xl:hidden">{L.activity}</TableHead>
            <TableHead className={NARROW_HIDDEN}>{L.tags}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {cards.map((card) => (
            <TableRow
              key={card.documentId}
              data-project-row={card.documentId}
              className="relative"
            >
              <TableCell className={NAME_CELL}>
                <a
                  href={projectCardHref(card)}
                  title={card.name}
                  className="block truncate font-medium hover:underline focus-ring"
                >
                  {card.name}
                  {card.draft ? (
                    <span className="ms-2 rounded-sm bg-warning px-1 text-eyebrow font-bold tracking-wider text-warning-foreground uppercase">
                      {L.draft}
                    </span>
                  ) : null}
                </a>
              </TableCell>
              <TableCell className={cn("whitespace-nowrap", NARROW_HIDDEN)}>
                {PROJECT_TYPE_LABELS[card.type]}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {PROJECT_STAGE_LABELS[card.stage]}
              </TableCell>
              <TableCell className={cn("whitespace-nowrap", NARROW_HIDDEN)}>
                {card.owner ? (
                  <span className="flex min-w-0 items-center gap-2">
                    <PersonFace
                      subjectId={card.owner.id}
                      name={card.owner.displayName}
                    />
                    {card.owner.displayName}
                  </span>
                ) : (
                  "—"
                )}
              </TableCell>
              <TableCell className={cn("whitespace-nowrap", NARROW_HIDDEN)}>
                {card.lastRelease
                  ? `${card.lastRelease.version} · ${card.lastRelease.date}`
                  : "—"}
              </TableCell>
              <TableCell className="whitespace-nowrap @max-xl:hidden">
                {formatWhen(card.lastActivityAt)}
              </TableCell>
              <TableCell
                className={cn("whitespace-nowrap", NARROW_HIDDEN)}
                title={card.tags.join(", ")}
              >
                {card.tags.slice(0, 3).join(", ")}
                {card.tags.length > 3 ? ` +${card.tags.length - 3}` : ""}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
