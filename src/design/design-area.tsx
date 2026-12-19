/**
 * DG-322: the Design area prototype shell (concept §4). A section rail beside the surface, as in
 * Explorer; on a phone the rail opens as a sheet. Fixture data only, behind the dev-only route
 * `#dev/design-prototype` and the browser harness. A strip at the top switches the state every
 * surface is shown in and who is looking, so each §6 state can be reviewed on every surface.
 *
 * Query: `view=<surface>`, `name=<entry>`, `state=<state>`, `role=owner|reader`, `controls=0`.
 */
import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  TooltipProvider,
  Tree,
  useIsMobile,
  type TreeNode,
} from "@elabs-ai/components-ui";
import {
  FileText,
  Images,
  LayoutGrid,
  MousePointerClick,
  Palette,
  Presentation,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { themeLabelIn, useDesignData, type DesignData } from "./design-data";
import {
  ArtworkList,
  DocumentDesignEditor,
  DocumentDesignEditorSkeleton,
  DocumentDesignsList,
  StoryDesignsList,
  ThemesList,
} from "./design-overview";
import { DesignHome } from "./design-home";
import { DesignPicker } from "./design-picker";
import { DesignSystemPage } from "./design-system-page";
import {
  DESIGN_STATES,
  DesignViewProvider,
  STATE_LABELS,
  type DesignRoute,
  type DesignState,
  type DesignView,
  type DesignCrumb,
} from "./design-shared";
import {
  StoryDesignEditor,
  StoryDesignEditorSkeleton,
} from "./story-design-editor";
import { ArtworkDraftEditor } from "./artwork-editor";
import { ThemeEditor, ThemeEditorSkeleton } from "./theme-editor";

const SURFACES = [
  "overview",
  "themes",
  "theme",
  "artwork",
  "theme-artwork",
  "stories",
  "story",
  "documents",
  "document",
  "picker",
] as const;

function readRoute(params: URLSearchParams): DesignRoute {
  const view = params.get("view") ?? "overview";
  const name = params.get("name") ?? "";
  if (view === "theme") return { surface: "theme", name: name || "event" };
  if (view === "theme-artwork")
    return { surface: "theme-artwork", name: name || "event" };
  if (view === "story") return { surface: "story", name: name || "corporate" };
  if (view === "document")
    return { surface: "document", name: name || "plain" };
  if ((SURFACES as readonly string[]).includes(view))
    return { surface: view } as DesignRoute;
  return { surface: "overview" };
}

function routeId(route: DesignRoute): string {
  if (route.surface === "system") return `system:${route.id}`;
  return "name" in route ? `${route.surface}:${route.name}` : route.surface;
}

function idRoute(id: string): DesignRoute | null {
  const [surface, name] = id.split(":");
  if (
    surface === "theme" ||
    surface === "theme-artwork" ||
    surface === "story" ||
    surface === "document"
  )
    return name ? { surface, name } : null;
  if ((SURFACES as readonly string[]).includes(surface ?? ""))
    return { surface } as DesignRoute;
  return null;
}

const iconClass = "size-4";
export const EDITORS: readonly DesignRoute["surface"][] = [
  "theme",
  "theme-artwork",
  "story",
  "document",
];
/** Below this width an editor needs the room; the section rail starts collapsed there. */
export const WIDE_EDITOR = "(min-width: 1440px)";
/** The prototype's stand-in for reloading the screen's data after "Try again". */
const SIMULATED_LOAD_MS = 600;

export function useWide(): boolean {
  const [wide, setWide] = useState(() => matchMedia(WIDE_EDITOR).matches);
  useEffect(() => {
    const query = matchMedia(WIDE_EDITOR);
    const update = () => setWide(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}

/** §6 empty: with nothing authored, the rail lists the sections only, no entries. */
function sectionNodes(
  data: DesignData,
  empty: boolean,
  picker: boolean,
  reading: boolean,
) {
  const nodes = designNodes(data, picker);
  // Before the read a section that holds entries is known, its entries are not. `hasChildren`
  // gives it its chevron and an empty group, with no node for the arrow keys to land on.
  if (reading)
    return nodes.map(({ children, ...node }) =>
      children ? { ...node, hasChildren: true } : node,
    );
  return empty ? nodes.map(({ children: _children, ...node }) => node) : nodes;
}

/**
 * A section's empty group while the area is read: one entry's row, drawn with no element, so
 * Artwork and the sections below it are already where they land. Only a second entry grows the
 * list, downward. Its block is brand-ui's `Skeleton`, at the entry's label.
 */
const READING_ENTRY =
  "[&_[role=group]:empty]:flex [&_[role=group]:empty]:h-8 [&_[role=group]:empty]:items-center [&_[role=group]:empty]:ps-9.5 " +
  "[&_[role=group]:empty]:before:h-4 [&_[role=group]:empty]:before:w-24 [&_[role=group]:empty]:before:animate-pulse [&_[role=group]:empty]:before:rounded-md [&_[role=group]:empty]:before:bg-muted";

/** DG-325: the rail's sections and entries from the screen's data (hosted or fixture). */
function designNodes(data: DesignData, picker: boolean): TreeNode[] {
  return [
    {
      id: "overview",
      label: "Overview",
      icon: <LayoutGrid aria-hidden="true" className={iconClass} />,
    },
    {
      id: "themes",
      label: "Themes",
      icon: <Palette aria-hidden="true" className={iconClass} />,
      children: data.themeSummaries.map((summary) => ({
        id: `theme:${summary.name}`,
        label: themeLabelIn(data.themes, summary.name),
      })),
    },
    {
      id: "artwork",
      label: "Artwork",
      icon: <Images aria-hidden="true" className={iconClass} />,
    },
    {
      id: "stories",
      label: "Story designs",
      icon: <Presentation aria-hidden="true" className={iconClass} />,
      children: data.storyDesigns.map((design) => ({
        id: `story:${design.name}`,
        label: design.label,
      })),
    },
    {
      id: "documents",
      label: "Document designs",
      icon: <FileText aria-hidden="true" className={iconClass} />,
      children: data.documentDesigns.map((design) => ({
        id: `document:${design.name}`,
        label: design.label,
      })),
    },
    ...(picker
      ? [
          {
            id: "picker",
            label: "Design picker",
            icon: (
              <MousePointerClick aria-hidden="true" className={iconClass} />
            ),
          },
        ]
      : []),
  ];
}

export function SectionTree({
  route,
  onRoute,
  empty,
  picker = true,
  reading = false,
}: {
  route: DesignRoute;
  onRoute: (route: DesignRoute) => void;
  empty: boolean;
  /** The prototype's Design picker surface (DG-329's); hosted Atlas leaves it out. */
  picker?: boolean;
  /** The area's entries are not read yet (hosted Atlas). */
  reading?: boolean;
}) {
  const data = useDesignData();
  const [expanded, setExpanded] = useState<string[]>([
    "themes",
    "stories",
    "documents",
  ]);
  return (
    <Tree
      aria-label="Design sections"
      aria-busy={reading || undefined}
      className={reading ? READING_ENTRY : undefined}
      nodes={sectionNodes(data, empty, picker, reading)}
      surface="sidebar"
      expandOn="chevron"
      expandedIds={expanded}
      onExpandedChange={setExpanded}
      selectedIds={[routeId(route)]}
      onSelectionChange={(ids) => {
        const next = ids[0] ? idRoute(ids[0]) : null;
        if (next) onRoute(next);
      }}
    />
  );
}

function Surface({ route }: { route: DesignRoute }) {
  switch (route.surface) {
    case "themes":
      return <ThemesList />;
    case "theme":
      return <ThemeEditor key={route.name} name={route.name} />;
    case "artwork":
      return <ArtworkList />;
    case "theme-artwork":
      return <ArtworkDraftEditor key={route.name} name={route.name} />;
    case "stories":
      return <StoryDesignsList />;
    case "story":
      return <StoryDesignEditor key={route.name} name={route.name} />;
    case "documents":
      return <DocumentDesignsList />;
    case "document":
      return <DocumentDesignEditor key={route.name} name={route.name} />;
    case "picker":
      return <DesignPicker />;
    case "system":
      return (
        <DesignSystemPage
          key={route.id}
          id={route.id}
          page={route.page}
          member={route.member}
          renderScreen={(screen) => <Surface route={screen} />}
          renderSkeleton={(screen) => <EntrySkeleton route={screen} />}
        />
      );
    default:
      return <DesignHome />;
  }
}

/** Layout, contents page and one zone, what most designs hold: the real count is not read yet. */
const ENTRY_SKELETON_SETTINGS = 3;
/** Cover and chapter, what every stored design has; a contents page is only one more. */
const ENTRY_SKELETON_PAGES = 2;

/**
 * An address to one entry before the area is read: the entry's own screen is known, its name is
 * not. Its editor cannot stand in, since an unknown name is its "could not open" state. Every
 * hosted reader lands on a stored design, in the read-only state: themes and stories with the
 * notice, a document with its page grid. The notice's block goes when owners stop seeing the
 * notice (DG-327, DG-328).
 */
function EntrySkeleton({ route }: { route: DesignRoute }) {
  const trail = (label: string, section: DesignRoute): DesignCrumb[] => [
    { label: "Design", route: { surface: "overview" } },
    { label, route: section },
    { label: "Loading", pending: true },
  ];
  switch (route.surface) {
    case "theme":
      return (
        <ThemeEditorSkeleton
          trail={trail("Themes", { surface: "themes" })}
          notice
        />
      );
    case "story":
      return (
        <StoryDesignEditorSkeleton
          trail={trail("Story designs", { surface: "stories" })}
          notice
        />
      );
    case "document":
      return (
        <DocumentDesignEditorSkeleton
          trail={trail("Document designs", { surface: "documents" })}
          rows={ENTRY_SKELETON_SETTINGS}
          pages={ENTRY_SKELETON_PAGES}
        />
      );
    default:
      return null;
  }
}

function PrototypeControls({
  state,
  onState,
  role,
  onRole,
}: {
  state: DesignState;
  onState: (state: DesignState) => void;
  role: string;
  onRole: (role: string) => void;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-dashed border-border bg-muted/40 px-3 py-1.5"
      data-prototype-controls=""
    >
      <span className="text-caption font-medium text-muted-foreground">
        Prototype
      </span>
      <div className="flex items-center gap-2">
        <Label htmlFor="prototype-state" className="text-caption">
          State
        </Label>
        <Select
          value={state}
          onValueChange={(value) => onState(value as DesignState)}
        >
          <SelectTrigger id="prototype-state" size="sm" className="w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DESIGN_STATES.map((entry) => (
              <SelectItem key={entry} value={entry}>
                {STATE_LABELS[entry]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <Label htmlFor="prototype-role" className="text-caption">
          Looking as
        </Label>
        <Select value={role} onValueChange={onRole}>
          <SelectTrigger id="prototype-role" size="sm" className="w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="owner">Design owner</SelectItem>
            <SelectItem value="reader">Reader</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}

export function DesignPrototypePage({
  forcePhone,
}: { forcePhone?: boolean } = {}) {
  const params = useMemo(() => new URLSearchParams(location.search), []);
  const mobile = useIsMobile();
  const phone = forcePhone ?? mobile;
  const [route, setRoute] = useState<DesignRoute>(() => readRoute(params));
  const [state, setState] = useState<DesignState>(() => {
    const value = params.get("state");
    return (DESIGN_STATES as readonly string[]).includes(value ?? "")
      ? (value as DesignState)
      : "filled";
  });
  const [role, setRole] = useState(() =>
    params.get("role") === "reader" ? "reader" : "owner",
  );
  const [sheet, setSheet] = useState(false);
  const wide = useWide();
  // null follows the default for the surface; a click on the toggle overrides it until the
  // next navigation.
  const [railChoice, setRailChoice] = useState<boolean | null>(null);
  const railOpen = railChoice ?? (wide || !EDITORS.includes(route.surface));
  const [generation, setGeneration] = useState(0);
  const showControls = params.get("controls") !== "0";

  const navigate = useCallback((next: DesignRoute) => {
    setRoute(next);
    setSheet(false);
    setRailChoice(null);
    const search = new URLSearchParams(location.search);
    search.set("view", next.surface);
    if ("name" in next) search.set("name", next.name);
    else search.delete("name");
    history.replaceState(
      history.state,
      "",
      `${location.pathname}?${search}${location.hash}`,
    );
  }, []);

  const retry = useCallback(() => {
    setState("loading");
    window.setTimeout(() => {
      setState("filled");
      setGeneration((value) => value + 1);
    }, SIMULATED_LOAD_MS);
  }, []);

  useEffect(() => {
    document.title = "Design · Atlas";
  }, []);

  const view: DesignView = {
    state,
    navigate,
    phone,
    canEdit: role === "owner" && state !== "restricted",
    retry,
    openSections: phone ? () => setSheet(true) : () => setRailChoice(!railOpen),
    sectionsOpen: phone ? sheet : railOpen,
  };

  return (
    <DesignShell
      view={view}
      route={route}
      generation={`${state}-${role}-${generation}`}
      sheet={sheet}
      onSheet={setSheet}
      rail={!phone && railOpen}
      empty={state === "empty"}
      top={
        showControls ? (
          <PrototypeControls
            state={state}
            onState={setState}
            role={role}
            onRole={(value) => setRole(value)}
          />
        ) : null
      }
    />
  );
}

/**
 * DG-325: the Design area's frame, shared by the prototype and hosted Atlas (one component per
 * screen): the section rail (a sheet on a phone) beside the surface the route names.
 */
export function DesignShell({
  view,
  route,
  generation,
  sheet,
  onSheet,
  rail,
  empty,
  top,
  picker = true,
  entryPending = false,
  reading = false,
}: {
  view: DesignView;
  route: DesignRoute;
  /** Remounts the surface when what it shows changes (state, who is looking, a reload). */
  generation: string;
  sheet: boolean;
  onSheet: (open: boolean) => void;
  rail: boolean;
  empty: boolean;
  top?: ReactNode;
  picker?: boolean;
  /** The route is an entry whose name is not read yet (hosted Atlas, an address with an ID). */
  entryPending?: boolean;
  /** The area's entries are not read yet (hosted Atlas); the rail keeps their place. */
  reading?: boolean;
}) {
  return (
    <TooltipProvider>
      <DesignViewProvider value={view}>
        <div
          className="flex h-full min-h-0 flex-1 flex-col bg-background text-foreground"
          data-design-area=""
        >
          {top}
          <div className="flex min-h-0 flex-1">
            {rail ? (
              <aside
                aria-label="Design"
                className="flex w-60 shrink-0 flex-col gap-2 overflow-y-auto border-r border-border bg-sidebar p-2"
              >
                <SectionTree
                  route={route}
                  onRoute={view.navigate}
                  empty={empty}
                  picker={picker}
                  reading={reading}
                />
              </aside>
            ) : null}
            <div
              tabIndex={-1}
              className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
              key={`${routeId(route)}-${generation}`}
            >
              {entryPending ? (
                <EntrySkeleton route={route} />
              ) : (
                <Surface route={route} />
              )}
            </div>
          </div>
          {view.phone && !view.shellNavigation ? (
            <Sheet open={sheet} onOpenChange={onSheet}>
              <SheetContent
                side="left"
                className="w-72 p-2"
                // The sheet opens from the bar's sections button, not a sheet trigger: give the
                // focus back to that button on close (Escape, a section chosen), never the page.
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  document
                    .querySelector<HTMLElement>(
                      "[data-design-area] [data-sections-toggle]",
                    )
                    ?.focus();
                }}
              >
                <SheetHeader className="px-2 pt-2 pb-2">
                  <SheetTitle>Design</SheetTitle>
                </SheetHeader>
                <SectionTree
                  route={route}
                  onRoute={view.navigate}
                  empty={empty}
                  picker={picker}
                  reading={reading}
                />
              </SheetContent>
            </Sheet>
          ) : null}
        </div>
      </DesignViewProvider>
    </TooltipProvider>
  );
}
