/**
 * DG-603: one design system (`#m/design/<system>[/<page>]`): the overview with its Health block,
 * and a local navigation to the pages. DG-604: Colours and Type are pages of their own
 * (`SystemColoursPage`, `SystemTypePage`), and the overview's hero and Type block come from
 * `system-overview-brand.tsx`. DG-605: Artwork and Logos are pages of their own too
 * (`SystemArtworkPage`, `SystemLogosPage`), and the overview's Logos block is
 * `SystemOverviewLogos`, all drawn from the system's read. Until the other pages are built
 * (DG-606, DG-607) each draws the existing screen that holds its content (`pageScreen`), never a
 * "coming soon".
 * Read-only: nothing here changes a design; Edit opens the existing draft start.
 */
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  LoadingState,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import {
  CircleAlert,
  CircleCheck,
  Copy,
  Download,
  History,
  MoreHorizontal,
  Pencil,
  Plus,
  TriangleAlert,
} from "lucide-react";
import { isManagedApiError } from "../managed/client";
import type { DesignSystem } from "../managed/guards";
import { WithTooltip } from "../shell/with-tooltip";
import { managedClient } from "../managed/store";
import {
  UNFILED_DESIGN_SYSTEM,
  navigate,
  type DesignPage,
} from "../routes/use-hash";
import {
  DesignDataProvider,
  useDesignData,
  type DesignData,
} from "./design-data";
import {
  DesignBar,
  DesignViewProvider,
  useDesignView,
  type DesignRoute,
} from "./design-shared";
import { downloadJson } from "./design-system-download";
import {
  inSystem,
  LOCAL_NAVIGATION,
  pageScreen,
  pageSection,
  systemOverview,
  type HealthRow,
  type SystemOverview,
} from "./design-system-model";
import { catalogArtworkGroup, type Ground } from "./system-artwork-logos-model";
import { SystemArtworkPage } from "./system-artwork-page";
import {
  ARTWORK_UPLOAD_LABELS,
  addToThemeDraft,
  artworkUploadTheme,
} from "./system-artwork-upload";
import { SystemColoursPage } from "./system-colours-page";
import { SystemLogosPage } from "./system-logos-page";
import { SystemOverviewLogos } from "./system-overview-logos";
import {
  SystemHero,
  SystemPageIcon,
  SystemTypeBlock,
} from "./system-overview-brand";
import { SystemTypePage } from "./system-type-page";

type Read =
  | { status: "none" }
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error" }
  | { status: "ready"; system: DesignSystem };

/** The screens that are editors (they draw their read-only state). */
const EDITOR_SURFACES = new Set([
  "theme",
  "theme-artwork",
  "story",
  "document",
]);

function useSystem(id: string): { read: Read; retry: () => void } {
  const { loadSystem } = useDesignData();
  const [read, setRead] = useState<Read>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // `unfiled` is no design system: it has no record to read, only lists.
    if (id === UNFILED_DESIGN_SYSTEM) return;
    const controller = new AbortController();
    setRead({ status: "loading" });
    (loadSystem ?? (() => Promise.reject(new Error("no reader"))))(
      id,
      controller.signal,
    ).then(
      (system) => {
        if (!controller.signal.aborted) setRead({ status: "ready", system });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setRead({
          status:
            isManagedApiError(error) && error.status === 404
              ? "missing"
              : "error",
        });
      },
    );
    return () => controller.abort();
  }, [id, loadSystem, attempt]);
  return {
    read: id === UNFILED_DESIGN_SYSTEM ? { status: "none" } : read,
    retry: () => setAttempt((value) => value + 1),
  };
}

function LocalNavigation({
  id,
  page,
  heading,
  only,
}: {
  id: string;
  page: DesignPage | undefined;
  heading: ReactNode;
  /** The pages this navigation offers (`unfiled` lists three kinds of design, no more). */
  only?: readonly DesignPage[];
}) {
  const current = page ?? "overview";
  const items = only
    ? LOCAL_NAVIGATION.filter((item) => only.includes(item.id as DesignPage))
    : LOCAL_NAVIGATION;
  return (
    <nav
      aria-label="Design system"
      data-system-navigation=""
      className="flex shrink-0 flex-col gap-1 border-b border-border p-2 md:w-60 md:border-e md:border-b-0 md:p-3"
    >
      {heading}
      <ul className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
        {items.map((item, index) => {
          const active = item.id === current;
          const ruled = index > 0 && items[index - 1]!.group !== item.group;
          return (
            <li
              key={item.id}
              className={cn(
                "shrink-0",
                ruled && "md:mt-1 md:border-t md:border-border md:pt-1",
              )}
            >
              <a
                href={`#m/design/${id}${item.id === "overview" ? "" : `/${item.id}`}`}
                aria-current={active ? "page" : undefined}
                data-system-page={item.id}
                className={cn(
                  "focus-ring flex items-center gap-2 rounded-md px-3 py-2 text-body whitespace-nowrap hover:bg-accent",
                  active && "bg-accent font-medium",
                )}
              >
                <SystemPageIcon page={item.id as "overview" | DesignPage} />
                {item.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function HealthIcon({ status }: { status: HealthRow["status"] }) {
  if (status === "ok")
    return (
      <CircleCheck
        aria-hidden="true"
        className="size-4 shrink-0 text-success-text"
      />
    );
  if (status === "warning")
    return (
      <TriangleAlert
        aria-hidden="true"
        className="size-4 shrink-0 text-warning-text"
      />
    );
  return (
    <CircleAlert
      aria-hidden="true"
      className="size-4 shrink-0 text-destructive"
    />
  );
}

function Block({
  title,
  link,
  className,
  children,
  id,
}: {
  title: string;
  link?: { label: string; href: string } | null;
  className?: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <Card className={cn("gap-3 p-4", className)} id={id} data-block={title}>
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-subtitle">{title}</h2>
        {link ? (
          <a
            href={link.href}
            className="focus-ring rounded-sm text-caption underline"
          >
            {link.label}
          </a>
        ) : null}
      </div>
      {children}
    </Card>
  );
}

function OverviewBody({
  overview,
  system,
}: {
  overview: SystemOverview;
  system: DesignSystem;
}) {
  const base = `#m/design/${overview.id}`;
  return (
    <div
      className="flex flex-col gap-4 p-4 md:p-6"
      data-surface="system-overview"
    >
      <SystemHero
        label={overview.label}
        description={overview.description}
        owners={overview.owners}
        ownersLabel={overview.ownersLabel}
        published={overview.published}
        usage={overview.usage}
        colours={system.colours}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Block
          title="Colours"
          link={{ label: overview.allColours, href: `${base}/colours` }}
        >
          {overview.hero.length === 0 ? (
            <p className="text-caption text-muted-foreground">
              No colours yet.
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              {overview.hero.map((swatch) => (
                <li key={swatch.role} className="flex min-w-0 flex-col gap-1">
                  <span
                    aria-hidden="true"
                    className="h-14 rounded-md border border-border"
                    style={{ backgroundColor: swatch.hex }}
                  />
                  <span className="truncate text-caption text-foreground">
                    {swatch.label}
                  </span>
                  <code className="text-caption text-muted-foreground">
                    {swatch.hex}
                  </code>
                </li>
              ))}
            </ul>
          )}
        </Block>
        <Block
          title="Health"
          id="health"
          link={{ label: "Details", href: `${base}/usage` }}
        >
          {overview.health.length === 0 ? (
            <p className="text-caption text-muted-foreground">
              Nothing to check yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-2" data-health="">
              {overview.health.map((item) => (
                <li
                  key={item.id}
                  data-health-item={item.id}
                  data-status={item.status}
                  className="flex items-start gap-2 text-body"
                >
                  <HealthIcon status={item.status} />
                  <span
                    className={cn(
                      "min-w-0 flex-1",
                      item.status === "warning" && "text-warning-text",
                      item.status === "error" && "text-destructive",
                    )}
                  >
                    {item.text}
                  </span>
                  {item.action ? (
                    <a
                      href={item.action.href}
                      className="focus-ring shrink-0 rounded-sm text-caption underline"
                    >
                      {item.action.label}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Block>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <SystemTypeBlock type={system.type} href={`${base}/type`} />
        <SystemOverviewLogos
          light={system.logos.light}
          dark={system.logos.dark}
          href={`${base}/logos`}
          linkLabel={overview.links.logos}
        />
        <Block
          title="Documents"
          link={
            overview.hasDocuments
              ? { label: overview.links.documents, href: `${base}/documents` }
              : null
          }
        >
          <p className="text-caption text-muted-foreground">
            {overview.hasDocuments
              ? `${overview.links.documents} for covers, chapters and logo placement.`
              : "No document designs in this system."}
          </p>
        </Block>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Block
          title="Slides"
          link={
            overview.hasSlides
              ? { label: overview.links.slides, href: `${base}/slides` }
              : null
          }
        >
          <p className="text-caption text-muted-foreground">
            {overview.hasSlides
              ? `${overview.links.slides} for story slides.`
              : "No slide layouts in this system."}
          </p>
        </Block>
        <Block
          title="Diagrams"
          link={{ label: overview.links.diagrams, href: `${base}/diagrams` }}
        >
          <p className="text-caption text-muted-foreground">
            Diagrams draw with the colours and type of this system.
          </p>
        </Block>
      </div>
    </div>
  );
}

function SystemActions({ system }: { system: DesignSystem }) {
  const { editSystem } = useDesignData();
  const { canEdit, phone } = useDesignView();
  const address = `${location.origin}${location.pathname}#m/design/${system.id}`;
  const editable = system.id !== "base" && canEdit && !phone && editSystem;
  return (
    <>
      <WithTooltip label="History">
        <Button variant="ghost" size="icon-sm" asChild>
          <a href={`#m/design/${system.id}/versions`}>
            <History aria-hidden="true" />
          </a>
        </Button>
      </WithTooltip>
      <IconButton
        label="Download"
        icon={<Download />}
        variant="ghost"
        size="icon-sm"
        onClick={() => downloadJson(system.name, system)}
      />
      <IconButton
        label="Copy link"
        icon={<Copy />}
        variant="ghost"
        size="icon-sm"
        onClick={() => void navigator.clipboard?.writeText(address)}
      />
      <DropdownMenu>
        <WithTooltip label="More">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm">
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </WithTooltip>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <a href={`#m/design/${system.id}/usage`}>Usage and export</a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {editable ? (
        <Button data-system-edit="" onClick={() => editSystem(system)}>
          <Pencil aria-hidden="true" />
          Edit
        </Button>
      ) : null}
    </>
  );
}

const ENTRY_SURFACE = {
  themes: "theme",
  stories: "story",
  documents: "document",
} as const;

/** The data with the lists cut to the designs that belong on this system's page. */
export function listedFor(
  data: DesignData,
  system: string,
  section: "themes" | "stories" | "documents",
): DesignData {
  if (!data.entryIds) return data;
  const ids = data.entryIds;
  const belongs = inSystem(system, data.packages ?? []);
  const keep = (name: string) => {
    const document = ids.get(`${section}:${name}`);
    return document !== undefined && belongs(document);
  };
  return {
    ...data,
    // A system's list has no package groups: it is already one package's designs.
    packages: [],
    themeSummaries: data.themeSummaries.filter((entry) =>
      section === "themes" ? keep(entry.name) : true,
    ),
    storyDesigns: data.storyDesigns.filter((entry) =>
      section === "stories" ? keep(entry.name) : true,
    ),
    documentDesigns: data.documentDesigns.filter((entry) =>
      section === "documents" ? keep(entry.name) : true,
    ),
  };
}

/**
 * The built-in design has no members of its own to list or edit: its list pages say so and offer
 * the one way forward, a draft of a new design started from it (the action New draft uses).
 */
export function BuiltInDesignPage({
  section,
}: {
  section: "themes" | "stories" | "documents";
}) {
  const { createDraft, draftable } = useDesignData();
  const { canEdit, phone } = useDesignView();
  const start =
    canEdit && !phone && createDraft && (draftable?.(section) ?? true)
      ? () => createDraft(section)
      : null;
  return (
    <EmptyState
      title="The built-in design can't be edited"
      description="Start a design system from it to change colours, type and logos."
      actions={
        start ? (
          <Button data-built-in-start="" onClick={start}>
            Start a design system
          </Button>
        ) : undefined
      }
    />
  );
}

const UNFILED_PAGES: readonly DesignPage[] = ["colours", "slides", "documents"];

/** DG-604 / DG-605: the pages a system draws itself from its read (never for unfiled designs). */
const OWN_PAGES: ReadonlySet<DesignPage> = new Set<DesignPage>([
  "colours",
  "type",
  "logos",
  "artwork",
]);
/** The own pages whose bar offers Edit (the theme holds their colours, logos and artwork). */
const EDIT_PAGES: ReadonlySet<DesignPage> = new Set<DesignPage>([
  "colours",
  "logos",
  "artwork",
]);

/**
 * DG-604: the theme the Colours page's Edit opens (the RS-50 after-colours bar), by name, or null
 * where Edit does not show: for base and unfiled designs, on a phone (like every change action of
 * the area), for someone who may not change themes, and while the system's theme is not known.
 * The page lists no theme cards any more; Edit opens the theme as its card did. DG-605: the
 * Artwork and Logos pages' Edit opens the same theme (its artwork and logos live there).
 */
export function colourEditTheme(
  data: DesignData,
  system: string,
  view: { canEdit: boolean; phone?: boolean; state?: string },
): string | null {
  if (system === "base" || system === UNFILED_DESIGN_SYSTEM || view.phone)
    return null;
  if (view.state === "restricted" || view.state === "readonly") return null;
  if (!(data.changes ? data.changes.themes : view.canEdit)) return null;
  if (!data.entryIds) return null;
  const theme = listedFor(data, system, "themes").themeSummaries[0];
  return theme ? theme.name : null;
}

/**
 * DG-604: the Colours page's "New theme" and "New draft" (the theme list page's create actions),
 * now in the bar's More menu. The same rule as that page: who may change themes, not on a phone,
 * not in a restricted or read-only state, "New draft" only where a draft can start and a handler
 * is given, "New theme" only with its handler. Never for base or unfiled designs.
 */
export function colourCreateActions(
  data: DesignData,
  system: string,
  view: { canEdit: boolean; phone?: boolean; state?: string },
): { newTheme: (() => void) | null; newDraft: (() => void) | null } {
  const none = { newTheme: null, newDraft: null };
  if (system === "base" || system === UNFILED_DESIGN_SYSTEM || view.phone)
    return none;
  if (view.state === "restricted" || view.state === "readonly") return none;
  if (!(data.changes ? data.changes.themes : view.canEdit)) return none;
  const { createTheme, createDraft, draftable } = data;
  return {
    newTheme: createTheme ?? null,
    newDraft:
      createDraft && (draftable?.("themes") ?? true)
        ? () => createDraft("themes")
        : null,
  };
}

export function DesignSystemPage({
  id,
  page,
  member,
  renderScreen,
  renderSkeleton,
}: {
  id: string;
  page: DesignPage | undefined;
  /** The document ID of one design of the page, opened as its own screen. */
  member?: string;
  /** The existing screen of a design route (the area's own `Surface`). */
  renderScreen: (route: DesignRoute) => ReactNode;
  /**
   * The skeleton of an editor, drawn in the system's own frame (its local navigation beside it)
   * while the area is read under an address to one design, so the editor lands where it stood.
   */
  renderSkeleton?: (route: DesignRoute) => ReactNode;
}) {
  const view = useDesignView();
  const { read, retry } = useSystem(id);
  const system = read.status === "ready" ? read.system : null;
  const overview = useMemo(
    () => (system ? systemOverview(system) : null),
    [system],
  );
  const data = useDesignData();
  const section = pageSection(page);
  const unfiled = id === UNFILED_DESIGN_SYSTEM;
  // A design of the page opens as its own screen; the page itself lists the system's designs.
  const named =
    section && member
      ? [...(data.entryIds ?? [])].find(([, document]) => document === member)
      : undefined;
  const screen: DesignRoute | null = !page
    ? null
    : section && member
      ? {
          surface: ENTRY_SURFACE[section],
          name: named?.[0].slice(named[0].indexOf(":") + 1) ?? "",
        }
      : unfiled
        ? pageScreen(page, { members: [] })
        : system
          ? pageScreen(page, system)
          : null;
  const showOverview = !unfiled && (!page || page === "usage");
  // DG-605 (lead decision 2026-12-19): the Logos page's per-ground upload and the Artwork page's
  // "+" add the picture to the person's draft of the system's theme; the same people as the
  // Colours page's create actions see them. A refusal throws, and the page shows its sentence.
  const uploadTheme = artworkUploadTheme(data, system, view);
  const addToDraft = uploadTheme
    ? async (file: File, ground: Ground | null) => {
        const outcome = await addToThemeDraft(
          { themePublicationId: uploadTheme, file, ground },
          { client: managedClient() },
        );
        if (!outcome.ok) throw new Error(outcome.message);
        toast.success(ARTWORK_UPLOAD_LABELS.added, {
          description: ARTWORK_UPLOAD_LABELS.description,
          action: {
            label: ARTWORK_UPLOAD_LABELS.open,
            onClick: () =>
              navigate({
                kind: "managed",
                view: "document",
                id: outcome.openId,
              }),
          },
        });
      }
    : undefined;
  // DG-604 / DG-605: Colours, Type, Logos and Artwork are the system's own pages (base's too),
  // drawn from its read.
  const ownPage =
    !unfiled && !member && page !== undefined && OWN_PAGES.has(page);

  useEffect(() => {
    if (page === "usage" && overview)
      document.getElementById("health")?.scrollIntoView({ block: "start" });
  }, [page, overview]);

  const heading = unfiled ? (
    <div className="px-3 pb-2" data-system-heading="">
      <p className="truncate text-subtitle">Not in a design system</p>
      <p className="text-caption text-muted-foreground">
        Drafts and designs not yet in a package
      </p>
    </div>
  ) : overview ? (
    <div className="px-3 pb-2" data-system-heading="">
      <p className="truncate text-subtitle">{overview.label}</p>
      <p className="text-caption text-muted-foreground">
        Design system{system?.version ? ` · ${system.version}` : ""}
      </p>
    </div>
  ) : null;

  // Ready once the system read has settled (answered, refused or failed), or at once where no
  // read is waited for (`unfiled`, the built-in design's list pages): a page that shows its
  // lists, and a test that counts them, wait on this and not on the area's own read.
  const builtIn = id === "base" && section !== null && !member && !ownPage;
  // A page that lists or opens designs also waits for the area's own read: until it lands the
  // lists have no designs to cut, and a page drawn then would read as empty.
  const areaReading =
    section !== null && !builtIn && !ownPage && view.state === "loading";
  const settled =
    !areaReading && (unfiled || builtIn || read.status !== "loading");

  let body: ReactNode;
  if (builtIn && section) body = <BuiltInDesignPage section={section} />;
  else if (areaReading && member && section && renderSkeleton)
    body = renderSkeleton({ surface: ENTRY_SURFACE[section], name: "" });
  else if (areaReading) body = <LoadingState label="Reading the design area" />;
  else if (read.status === "loading" && !unfiled)
    body = <LoadingState label="Reading the design system" />;
  else if (read.status === "missing" && !unfiled)
    body = (
      <EmptyState
        title="This design system is not available"
        description="It may have been removed, or you may not be able to read it."
        actions={
          <Button variant="secondary" asChild>
            <a href="#m/design">Back to Design</a>
          </Button>
        }
      />
    );
  else if (read.status === "error" && !unfiled)
    body = (
      <ErrorState
        title="The design system did not load"
        description="Atlas could not read it. Try again in a moment."
        actions={
          <Button variant="secondary" onClick={retry}>
            Try again
          </Button>
        }
      />
    );
  else if (showOverview && overview && system)
    body = <OverviewBody overview={overview} system={system} />;
  else if (ownPage && system)
    body =
      page === "colours" ? (
        <SystemColoursPage
          systemId={system.id}
          systemLabel={system.label}
          colours={system.colours}
        />
      ) : page === "artwork" ? (
        <SystemArtworkPage
          part={system.artwork}
          catalog={catalogArtworkGroup(data.artwork, system.artwork.kinds)}
          onAdd={addToDraft ? (file) => addToDraft(file, null) : undefined}
        />
      ) : page === "logos" ? (
        <SystemLogosPage
          part={system.logos}
          onUpload={
            addToDraft ? (ground, file) => addToDraft(file, ground) : undefined
          }
        />
      ) : (
        <SystemTypePage type={system.type} />
      );
  else if (screen) {
    const editor = EDITOR_SURFACES.has(screen.surface);
    const listed = !member && section ? listedFor(data, id, section) : data;
    const sectionEmpty =
      !member &&
      section !== null &&
      (section === "themes"
        ? listed.themeSummaries.length === 0
        : section === "stories"
          ? listed.storyDesigns.length === 0
          : listed.documentDesigns.length === 0);
    // Who may change a list follows that kind's owners, not the area's widest right.
    const canEdit =
      section && data.changes ? data.changes[section] : view.canEdit;
    body = (
      <DesignDataProvider
        value={{
          ...listed,
          systemCrumb:
            section && page
              ? {
                  label: unfiled
                    ? "Not in a design system"
                    : (overview?.label ?? id),
                  id: unfiled ? null : id,
                  page:
                    LOCAL_NAVIGATION.find((item) => item.id === page)?.label ??
                    page,
                }
              : undefined,
        }}
      >
        <DesignViewProvider
          value={{
            ...view,
            canEdit,
            state: editor
              ? "readonly"
              : sectionEmpty && view.state === "filled"
                ? "empty"
                : view.state,
          }}
        >
          {renderScreen(screen)}
        </DesignViewProvider>
      </DesignDataProvider>
    );
  }

  // The Colours, Artwork and Logos pages' one accent is Edit: it opens the system's theme.
  const editTheme =
    ownPage && page !== undefined && EDIT_PAGES.has(page)
      ? colourEditTheme(data, id, view)
      : null;

  const create =
    ownPage && page === "colours"
      ? colourCreateActions(data, id, view)
      : { newTheme: null, newDraft: null };

  // The overview draws its own bar; a page's existing screen draws the bar it has.
  const bar =
    (builtIn || ownPage) && page ? (
      // The built-in design's list pages: the trail alone. Its "can't be edited" state is the
      // page's own, so no chip repeats it here. The Colours page's one accent is Edit.
      <DesignBar
        actions={
          editTheme || create.newTheme || create.newDraft ? (
            <>
              {create.newTheme || create.newDraft ? (
                <DropdownMenu>
                  <WithTooltip label="More">
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        data-colours-more=""
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                  </WithTooltip>
                  <DropdownMenuContent align="end">
                    {create.newTheme ? (
                      <DropdownMenuItem
                        data-create-theme=""
                        onSelect={create.newTheme}
                      >
                        <Plus aria-hidden="true" />
                        New theme
                      </DropdownMenuItem>
                    ) : null}
                    {create.newDraft ? (
                      <DropdownMenuItem
                        data-create-draft="themes"
                        onSelect={create.newDraft}
                      >
                        <Plus aria-hidden="true" />
                        New draft
                      </DropdownMenuItem>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
              {editTheme ? (
                <Button
                  size="sm"
                  {...(page === "colours"
                    ? { "data-colours-edit": editTheme }
                    : { "data-page-edit": editTheme })}
                  onClick={() =>
                    view.navigate({ surface: "theme", name: editTheme })
                  }
                >
                  <Pencil aria-hidden="true" />
                  Edit
                </Button>
              ) : null}
            </>
          ) : undefined
        }
        trail={[
          { label: "Design", route: { surface: "overview" } },
          {
            label:
              overview?.label ?? (id === "base" ? "Base" : "Design system"),
            route: { surface: "system", id },
          },
          {
            label:
              LOCAL_NAVIGATION.find((item) => item.id === page)?.label ?? page,
          },
        ]}
      />
    ) : showOverview && overview && system ? (
      <DesignBar
        trail={[
          { label: "Design", route: { surface: "overview" } },
          { label: overview.label },
        ]}
        status={<Badge variant="secondary">{overview.chip}</Badge>}
        actions={<SystemActions system={system} />}
      />
    ) : showOverview ? (
      <DesignBar
        trail={[{ label: "Design", route: { surface: "overview" } }]}
      />
    ) : null;

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-surface="system"
      data-system={id}
      data-system-view={page ?? "overview"}
      data-system-ready={settled ? "" : undefined}
      aria-busy={settled ? undefined : true}
    >
      {bar}
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <LocalNavigation
          id={id}
          page={page}
          heading={heading}
          only={unfiled ? UNFILED_PAGES : undefined}
        />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
          {body}
        </div>
      </div>
    </div>
  );
}
