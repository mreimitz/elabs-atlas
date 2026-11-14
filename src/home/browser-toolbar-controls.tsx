/** Home browser actions share the shell's breadcrumb row. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Input,
} from "@elabs-ai/components-ui";
import {
  BadgeCheck,
  Boxes,
  FilePlus,
  Grid2X2,
  LayoutTemplate,
  List,
  Plus,
  Search,
  X,
} from "lucide-react";
import { CREATE_LABELS, CreateDialog } from "./create-dialog";
import { initialForBrowse, type CreateRole } from "./starters";
import { hostedCreateInitial } from "../managed/library-collections";
import { isAdministratorSession } from "../settings/settings-tabs";
import { offered, useManagedSession } from "../managed/session";
import { useKnownFolders, useManagedNav } from "../managed/store";
import { useGateSession } from "../shell/sign-in-screen";
import { useNewItems } from "../explorer/explorer-new-items";
import type { ManagedFolder } from "../managed/guards";
import { MenuEntryItems } from "../managed/menu-entries";
import { WithTooltip } from "../shell/with-tooltip";
import { catalogService, useCatalog } from "../catalog/catalog-service";
import {
  browserActions,
  browserParams,
  browserStateStore,
  useBrowserState,
  type BrowserState,
} from "./browser-state";

/** Local mode's Create dialog saving to the managed server, loaded when first opened. */
const ManagedCreateDialog = lazy(
  () => import("../managed/managed-create-dialog"),
);

const LABELS = {
  search: "Search library",
  placeholder: "Search library…",
  clear: "Clear search",
  new: "New",
  fromTemplate: "From template",
  layout: "View layout",
  grid: "Grid view",
  table: "Table view",
  curated: "Curated",
  curatedOnly: "Show only curated catalog entries",
  scope: "Catalog to show",
  scopePublic: "Public",
  scopePublicHint: "The published Public catalog",
  scopeMine: "Mine",
  scopeMineHint:
    "The Public catalog with your own catalog files and the ones shared with you",
} as const;

/**
 * DG-129: the hosted catalog page's scope. "Public" (the default) is the published catalog;
 * "Mine" adds the person's own catalog files on top and the ones shared with them.
 */
function CatalogScopeToggle() {
  const { scope } = useCatalog();
  return (
    <div
      role="group"
      aria-label={LABELS.scope}
      data-slot="catalog-scope"
      className="flex shrink-0 rounded-md bg-surface-muted p-0.5"
    >
      {(
        [
          {
            id: "public",
            label: LABELS.scopePublic,
            hint: LABELS.scopePublicHint,
          },
          { id: "mine", label: LABELS.scopeMine, hint: LABELS.scopeMineHint },
        ] as const
      ).map(({ id, label, hint }) => (
        // The visible word names the button; the hint is its description, not its name.
        <Button
          key={id}
          variant={scope === id ? "outline" : "ghost"}
          size="sm"
          className="h-7"
          title={hint}
          aria-pressed={scope === id}
          onClick={() => void catalogService.setScope(id)}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}

function navigate(patch: Partial<BrowserState>, replace = false) {
  browserActions.patch(patch);
  const nextHash = `#home${browserParams(browserStateStore.get())}`;
  if (replace) {
    const oldURL = window.location.href;
    window.history.replaceState(null, "", nextHash);
    window.dispatchEvent(
      new HashChangeEvent("hashchange", {
        oldURL,
        newURL: window.location.href,
      }),
    );
  } else window.location.hash = nextHash;
}

/**
 * DG-56: a managed (version 2) session's landing is hosted Home (`ManagedHome`), which carries
 * its own actions, so the top bar has none there. Its collection pages (DG-111 step 2) are local
 * mode's and carry the same controls; New saves to the managed server.
 */
export function BrowserToolbarControls() {
  const managed = useGateSession()?.version === 2;
  const state = useBrowserState();
  if (managed && state.collection === "recent") return null;
  return <LocalBrowserToolbarControls hosted={managed} />;
}

/** The New menu's Create dialog in hosted mode, saving to the managed server (2026-10-06). */
function HostedCreateDialog({
  role,
  onClose,
  returnFocus,
}: {
  role: CreateRole;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const state = useBrowserState();
  const known = useKnownFolders();
  const session = useManagedSession();
  const rootId = useManagedNav((s) =>
    s.personal.area?.status === "ready" ? s.personal.area.root.id : null,
  );
  const initial = hostedCreateInitial(
    role === "component" ? "component" : "diagram",
    state.collection,
    known,
    rootId,
    isAdministratorSession(session),
  );
  return (
    <Suspense fallback={null}>
      <ManagedCreateDialog
        open
        onOpenChange={(open) => !open && onClose()}
        initial={initial}
        returnFocus={returnFocus}
      />
    </Suspense>
  );
}

/**
 * DG-187 ([93]): the folder the hosted Catalog page's "+" acts on. The catalog's vendors and
 * their folders are no managed folders yet (DG-129), so whatever vendor path is browsed it is
 * the Catalog root folder itself; null until that folder is loaded.
 */
export function catalogPlusFolder(
  known: readonly ManagedFolder[],
): ManagedFolder | null {
  return known.find((folder) => folder.slot === "catalog-root") ?? null;
}

/**
 * DG-187: the hosted Catalog page's "+" is that Catalog folder's New menu, built by the
 * folder-actions builder ("new-menu", as the explorer's New button): never Create… or New
 * diagram, and hidden where the person may create nothing there (anyone but an administrator).
 */
function CatalogNewMenu() {
  const known = useKnownFolders();
  const button = useRef<HTMLButtonElement>(null);
  const opened = useRef(false);
  const items = useNewItems(catalogPlusFolder(known), known);
  if (items.length === 0) return null;
  return (
    <DropdownMenu>
      <WithTooltip label={LABELS.new}>
        <DropdownMenuTrigger asChild>
          <Button
            ref={button}
            size="icon-sm"
            className="shrink-0"
            data-menu-items={items.map((item) => item.id).join(" ")}
          >
            <Plus aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </WithTooltip>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!opened.current) return;
          opened.current = false;
          event.preventDefault();
        }}
      >
        <MenuEntryItems
          as="dropdown"
          entries={items}
          trigger={() => button.current}
          onDialog={() => {
            opened.current = true;
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LocalBrowserToolbarControls({ hosted }: { hosted: boolean }) {
  const state = useBrowserState();
  const session = useManagedSession();
  const personalReady = useManagedNav(
    (s) => s.personal.area?.status === "ready",
  );
  // Hosted New: as hosted Home's "New diagram" (a Personal area and `document.create`); a
  // component is the role "New component" asks for (Personal has no fixed folders, DG-297).
  const canCreate =
    !hosted || (personalReady && offered(session, "document.create"));
  const canCreateComponent =
    !hosted || (personalReady && offered(session, "document.create"));
  const [query, setQuery] = useState(state.query);
  const [createRole, setCreateRole] = useState<CreateRole | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const priorBrowse = useRef<BrowserState | null>(null);

  useEffect(() => {
    setQuery(state.query);
  }, [state.query]);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    priorBrowse.current = null;
  }, [state.collection, state.folder, state.vendor]);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const search = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);
    if (!state.query && value && !priorBrowse.current)
      priorBrowse.current = { ...state };
    timer.current = setTimeout(() => {
      if (!value && priorBrowse.current) {
        const previous = priorBrowse.current;
        priorBrowse.current = null;
        navigate({ ...previous, query: "" }, true);
      } else navigate({ query: value }, true);
    }, 120);
  };

  return (
    <div
      data-slot="browser-toolbar-controls"
      className="ms-auto flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2"
    >
      {/* Owner rule (2026-10-05): a compact search, not one that fills the row. */}
      <div className="relative w-full min-w-0 flex-1 basis-36 sm:max-w-64">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label={LABELS.search}
          placeholder={LABELS.placeholder}
          value={query}
          onChange={(event) => search(event.target.value)}
          className="h-8 pe-9 ps-9"
        />
        {query ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={LABELS.clear}
            onClick={() => search("")}
            className="absolute end-0 top-0"
          >
            <X aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {state.collection === "catalog" ? (
        <Button
          variant="outline"
          size="sm"
          aria-pressed={state.curated}
          aria-label={LABELS.curatedOnly}
          title={LABELS.curatedOnly}
          data-slot="curated-filter"
          className="shrink-0 aria-pressed:border-success-text aria-pressed:bg-accent aria-pressed:text-success-text"
          onClick={() => navigate({ curated: !state.curated })}
        >
          <BadgeCheck aria-hidden="true" />
          <span className="hidden sm:inline">{LABELS.curated}</span>
        </Button>
      ) : null}
      {hosted && state.collection === "catalog" ? <CatalogScopeToggle /> : null}
      <div
        role="group"
        aria-label={LABELS.layout}
        className="flex shrink-0 rounded-md bg-surface-muted p-0.5"
      >
        {(
          [
            { id: "grid", label: LABELS.grid, icon: Grid2X2 },
            { id: "table", label: LABELS.table, icon: List },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <WithTooltip key={id} label={label}>
            <Button
              variant={state.layout === id ? "outline" : "ghost"}
              size="icon-sm"
              aria-pressed={state.layout === id}
              onClick={() => browserActions.patch({ layout: id })}
            >
              <Icon aria-hidden="true" />
            </Button>
          </WithTooltip>
        ))}
      </div>
      {/* Icon only, named by its tooltip like every icon button (owner rule 2026-10-05). */}
      {hosted && state.collection === "catalog" ? (
        <CatalogNewMenu />
      ) : !canCreate ? null : (
        <DropdownMenu>
          <WithTooltip label={LABELS.new}>
            <DropdownMenuTrigger asChild>
              <Button
                ref={newButton}
                size="icon-sm"
                className="shrink-0"
                data-menu-items={[
                  "create",
                  ...(canCreateComponent ? ["new-component"] : []),
                  "from-template",
                ].join(" ")}
              >
                <Plus aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
          </WithTooltip>
          <DropdownMenuContent align="end">
            {/* One Create entry (DG-91 D4). "New component" stays a one-step path: the same dialog
              with Save as = Component preselected, so the Components view keeps its shortcut. */}
            <DropdownMenuItem onSelect={() => setCreateRole("diagram")}>
              <FilePlus aria-hidden="true" />
              {CREATE_LABELS.menuCreate}
            </DropdownMenuItem>
            {canCreateComponent ? (
              <DropdownMenuItem onSelect={() => setCreateRole("component")}>
                <Boxes aria-hidden="true" />
                {CREATE_LABELS.menuNewComponent}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem
              onSelect={() =>
                navigate({
                  collection: "templates",
                  folder: "",
                  vendor: "",
                  query: "",
                  sort: "name",
                })
              }
            >
              <LayoutTemplate aria-hidden="true" />
              {LABELS.fromTemplate}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {hosted ? (
        createRole !== null ? (
          <HostedCreateDialog
            role={createRole}
            onClose={() => setCreateRole(null)}
            returnFocus={() => newButton.current}
          />
        ) : null
      ) : (
        <CreateDialog
          open={createRole !== null}
          onOpenChange={(open) => !open && setCreateRole(null)}
          initial={initialForBrowse(
            createRole ?? "diagram",
            state.collection,
            state.folder,
          )}
          returnFocus={() => newButton.current}
        />
      )}
    </div>
  );
}
