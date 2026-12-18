/**
 * DG-322: the Design area's overview and section lists (concept §4). The overview shows the four
 * sections as cards with a picture of what they hold, what waits for review, and who the design
 * owners are. Each section lists its entries; document designs open a settings editor (their
 * layouts come later, owner decision H8).
 */
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Heading,
  Skeleton,
  Text,
  cardVariants,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import { FileText, Images, Palette, Plus, Presentation } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { ROLES, type ArtworkPiece } from "./design-fixtures";
import {
  themeLabelIn,
  useDesignData,
  type DesignData,
  type DesignSectionKey,
} from "./design-data";
import {
  artworkMosaic,
  packageGroups,
  packageLabel,
  plural,
  resolveRole,
  shortVersion,
  themeVariables,
} from "./design-model";
import {
  DesignBar,
  type DesignCrumb,
  DesignError,
  PartError,
  PersonLine,
  RestrictedNotice,
  TextSkeleton,
  useDesignView,
  type DesignRoute,
} from "./design-shared";
import {
  DOCUMENT_PAGE_GRID,
  DocumentThumbnail,
  PieceImage,
} from "./document-look";
import { StoryCover } from "./story-design-editor";
import { PageThumbnail } from "./theme-preview";

export const GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-5";

/** The theme labels of the screen's data (DG-325: hosted or fixture). */
function useThemeLabel() {
  const { themes } = useDesignData();
  return (name: string) => themeLabelIn(themes, name);
}

function useVariables(theme: string) {
  const { themes: THEMES } = useDesignData();
  return useMemo(
    () => themeVariables(ROLES, THEMES, theme, "light"),
    [THEMES, theme],
  );
}

/**
 * DG-325: an administrator's "Set as default" on a published entry that is not the default.
 * A sibling of the card's open button (a button never holds another), at the end of the card's
 * title row, the slot where the default card shows its Default badge; never over the picture.
 * Always shown, never hover-only, so a keyboard reaches it; a phone does not offer it, like every
 * other changing control (`useShowsSetDefault`). The server checks the name again; a refusal keeps
 * the card as it was.
 */
function SetDefaultButton({
  section,
  name,
  label,
}: {
  section: DesignSectionKey;
  name: string;
  label: string;
}) {
  const { setDefault } = useDesignData();
  const [pending, setPending] = useState(false);
  if (!setDefault) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      data-set-default={`${section}-${name}`}
      aria-label={`Set ${label} as default`}
      disabled={pending}
      aria-busy={pending || undefined}
      onClick={() => {
        setPending(true);
        setDefault(section, name).then(
          () => {
            setPending(false);
            toast.success(`${label} is now the default`);
          },
          () => {
            setPending(false);
            toast.error(`${label} was not made the default`, {
              description:
                "Atlas could not save the change. Nothing changed; try again.",
            });
          },
        );
      }}
    >
      {pending ? "Setting…" : "Set as default"}
    </Button>
  );
}

/** Whether a card's Set as default shows (an administrator, not on a phone). */
function useShowsSetDefault(): boolean {
  const { setDefault, administrator } = useDesignData();
  const { phone } = useDesignView();
  return Boolean(administrator && setDefault && !phone);
}

/**
 * The end of a card's title row: the Default badge on the default entry (for everyone), and an
 * administrator's Set as default on any other published entry; nothing otherwise.
 */
function useStatusSlot() {
  const setsDefault = useShowsSetDefault();
  return ({
    section,
    name,
    label,
    isDefault,
    draft = false,
  }: {
    section: DesignSectionKey;
    name: string;
    label: string;
    isDefault: boolean;
    draft?: boolean;
  }): { action?: ReactNode; actionInset?: string } =>
    isDefault
      ? {
          action: <Badge variant="secondary">Default</Badge>,
          actionInset: "pe-20",
        }
      : setsDefault && !draft
        ? {
            action: (
              <SetDefaultButton section={section} name={name} label={label} />
            ),
            actionInset: "pe-32",
          }
        : {};
}

/**
 * A card that opens something; the whole card is one button (one tab stop). brand-ui's card
 * surface, border and shadow raise it from the page (§6: never flat white on white), with the
 * card's own token-timed hover. The picture comes first and nothing covers it; the body's title
 * row holds the name, then the status badges. An `action` (Set as default) is the button's
 * sibling in the same row of a shared grid (subgrid), at the row's end; the title keeps the room
 * that action needs (`actionInset`) so a long name truncates just before it.
 */
function OpenCard({
  route,
  picture,
  title,
  meta,
  detail,
  badges,
  testId,
  action,
  actionInset,
}: {
  route: DesignRoute;
  picture: ReactNode;
  title: string;
  meta: ReactNode;
  /** A second meta line (the overview's counts), never run into the description. */
  detail?: ReactNode;
  badges?: ReactNode;
  testId?: string;
  /** A control beside the open button, at the end of the title row (Set as default). */
  action?: ReactNode;
  /** The title row's end padding that keeps a long name clear of `action`. */
  actionInset?: string;
}) {
  const { navigate } = useDesignView();
  return (
    <li className="grid grid-cols-1 grid-rows-[auto_auto_1fr]">
      <button
        type="button"
        data-open={testId}
        onClick={() => navigate(route)}
        className={cn(
          cardVariants({ interactive: true }),
          "group col-start-1 row-span-3 row-start-1 grid grid-rows-subgrid overflow-hidden rounded-sm text-start",
        )}
      >
        <span className="block border-b border-border bg-muted/40">
          {picture}
        </span>
        <span
          className={cn(
            "flex min-w-0 items-center px-3 pt-3",
            action ? actionInset : undefined,
          )}
          data-card-title=""
        >
          {/* A steady row: as tall as the Set as default button, with it or without it. */}
          <span
            className="block h-control-sm w-0 flex-none"
            aria-hidden="true"
          />
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-body font-medium text-foreground">
              {title}
            </span>
            {badges}
          </span>
        </span>
        <span className="flex flex-col gap-1 px-3 pt-1 pb-3">
          <span className="text-caption text-muted-foreground">{meta}</span>
          {detail ? (
            <span
              className="mt-auto text-caption tabular-nums text-muted-foreground"
              data-card-count=""
            >
              {detail}
            </span>
          ) : null}
        </span>
      </button>
      {action ? (
        <span
          className="z-10 col-start-1 row-start-2 flex items-center self-center justify-self-end pe-3 pt-3"
          data-card-action=""
        >
          {action}
        </span>
      ) : null}
    </li>
  );
}

/** Where a piece that does not fill its tile sits, by the catalog's anchor. */
const ART_PIN: Record<string, string> = {
  "top-right": "object-right-top",
  "top-left": "object-left-top",
  "right-middle": "object-right",
  "left-middle": "object-left",
  "bottom-right": "object-right-bottom",
  "bottom-left": "object-left-bottom",
  top: "object-top",
  bottom: "object-bottom",
};

/**
 * Artwork on the ground it is drawn for, in either app scheme; one box size per row. The tile is a
 * small 16:9 slide, so a panel keeps its catalog share of the width, flush to the side it lands on:
 * its picture has no shape of its own and would stretch to any box it is given. A logo is drawn
 * centred, whatever its anchor, so its clear space stays even.
 */
export function ArtworkPicture({
  piece,
  className,
  inset = "p-3",
  ground: groundOverride,
}: {
  piece: ArtworkPiece;
  className?: string;
  /** The ground to show it on, when not the one it is drawn for (a cover on the dark surface). */
  ground?: "light" | "dark";
  /** Room around the piece; small tiles use less so the art stays legible. */
  inset?: string;
}) {
  const { themes: THEMES } = useDesignData();
  const tone = groundOverride ?? piece.ground ?? "light";
  const ground = resolveRole(
    ROLES,
    THEMES,
    "corporate",
    tone === "dark" ? "brand.surface-dark" : "brand.surface",
    "light",
  ).value;
  const isLogo = piece.kind === "Logo";
  const share = isLogo ? undefined : piece.panelShare;
  const side = piece.anchor?.includes("left")
    ? "left-0"
    : piece.anchor?.includes("right")
      ? "right-0"
      : "inset-x-0 mx-auto";
  return (
    <span
      className={cn("relative block aspect-video overflow-hidden", className)}
      style={{ background: ground }}
      data-artwork-ground={tone}
    >
      <PieceImage
        src={piece.src}
        name={piece.label}
        fallbackClassName="absolute inset-3"
        style={share ? { width: `${share * 100}%` } : undefined}
        className={cn(
          "absolute inset-y-0 h-full object-contain",
          share ? side : "inset-x-0 w-full",
          !isLogo && piece.anchor ? ART_PIN[piece.anchor] : undefined,
          piece.mirrored && "-scale-x-100",
          inset,
        )}
      />
    </span>
  );
}

function ThemeStrip({ theme }: { theme: string }) {
  const { themes: THEMES } = useDesignData();
  const swatches = [
    "brand.accent",
    "brand.highlight",
    "brand.surface-dark",
    "brand.surface-alt",
    "brand.ink",
  ];
  return (
    <span
      className="flex aspect-video items-end gap-1.5 p-3"
      aria-hidden="true"
    >
      {swatches.map((role) => (
        <span
          key={role}
          className="flex-1 rounded-sm border border-border"
          style={{
            height: "100%",
            background: resolveRole(ROLES, THEMES, theme, role, "light").value,
          }}
        />
      ))}
    </span>
  );
}

export function ListSkeleton() {
  return (
    <ul className={GRID} aria-busy="true" aria-label="Loading">
      {Array.from({ length: 4 }, (_, index) => (
        <li key={index} className="flex flex-col gap-2">
          <Skeleton className="aspect-video w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/2" />
        </li>
      ))}
    </ul>
  );
}

/**
 * The create action of a section ("New draft"): only for those who may change the section, only
 * when the screen is given a create handler (`createDraft`) and only where a draft can start
 * (`draftable`), so no control shows that does nothing.
 */
function useCreate(
  section: DesignSectionKey,
  editable: boolean,
  artwork = false,
) {
  const { createDraft, draftable } = useDesignData();
  return editable &&
    createDraft &&
    (draftable?.(artwork ? "artwork" : section) ?? true)
    ? () => createDraft(section)
    : null;
}

const NEW_DESIGN = {
  themes: { label: "New theme", mark: { "data-create-theme": "" } },
  stories: {
    label: "New story design",
    mark: { "data-create-story-design": "" },
  },
  documents: {
    label: "New document design",
    mark: { "data-create-document-design": "" },
  },
} as const;

/**
 * DG-327, DG-548: "New theme" on the Themes page and its like on the other two, for those who may
 * change the section. Unlike a draft it needs no published version, so it shows on an empty page
 * too; the server decides again.
 */
function useCreateNew(
  section: DesignSectionKey,
  editable: boolean,
  artwork: boolean,
) {
  const { createTheme, createStoryDesign, createDocumentDesign } =
    useDesignData();
  if (!editable || artwork) return null;
  return (
    {
      themes: createTheme,
      stories: createStoryDesign,
      documents: createDocumentDesign,
    }[section] ?? null
  );
}

/**
 * Four across only where four 13rem cards fit beside the rail; never one card alone on a row.
 * The 1180 px width is written in rem because a px variant sorts ahead of `sm`, which then wins.
 */
const SECTION_CARDS =
  "grid grid-cols-1 gap-5 sm:grid-cols-2 min-[73.75rem]:grid-cols-4";

/** The overview while it loads: its four section cards and its two panels, in their grids. */
function OverviewSkeleton() {
  return (
    <div
      className="flex flex-col gap-8"
      aria-busy="true"
      aria-label="Loading"
      data-overview-skeleton=""
    >
      <ul className={SECTION_CARDS}>
        {Array.from({ length: 4 }, (_, index) => (
          <li
            key={index}
            className={cn(
              cardVariants(),
              "flex flex-col overflow-hidden rounded-sm",
            )}
          >
            <Skeleton className="aspect-video w-full rounded-none" />
            {/* The loaded card's body: the steady title row, a two-line description, its count. */}
            <span className="flex min-w-0 items-center px-3 pt-3">
              <span
                className="block h-control-sm w-0 flex-none"
                aria-hidden="true"
              />
              <Skeleton className="h-4 w-1/2" />
            </span>
            <span className="flex flex-col gap-1 px-3 pt-1 pb-3">
              <span className="flex flex-col text-caption">
                <span className="flex h-lh items-center">
                  <Skeleton className="h-3 w-5/6" />
                </span>
                <span className="flex h-lh items-center">
                  <Skeleton className="h-3 w-2/3" />
                </span>
              </span>
              <span className="flex h-lh items-center text-caption">
                <Skeleton className="h-3 w-1/3" />
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className="grid gap-6 lg:grid-cols-2">
        {[0, 1].map((index) => (
          <div
            key={index}
            className={cn(cardVariants(), "flex flex-col gap-3 rounded-sm p-6")}
          >
            <Skeleton className="h-5 w-2/5" />
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="mt-2 h-8 w-full" />
            <Skeleton className="h-8 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

function SectionPage({
  section,
  title,
  description,
  action,
  children,
  emptyTitle,
  emptyText,
  emptyIcon,
  artwork = false,
}: {
  section: DesignSectionKey;
  title: string;
  description: string;
  action: string;
  children: ReactNode;
  emptyTitle: string;
  emptyText: string;
  emptyIcon: ReactNode;
  /** The Artwork page: it belongs to the themes' owners, and no draft starts from it. */
  artwork?: boolean;
}) {
  const { state, canEdit, phone } = useDesignView();
  const editable =
    canEdit && !phone && state !== "restricted" && state !== "readonly";
  const { artworkDraftTheme } = useDesignData();
  const { navigate } = useDesignView();
  // DG-328: artwork is edited in a theme draft; where a draft may start, "New draft" opens that
  // page. Without a create handler (or its permission) there is no control, as in every section.
  const startDraft = useCreate(section, editable, artwork);
  const create =
    artwork && startDraft && artworkDraftTheme
      ? () => navigate({ surface: "theme-artwork", name: artworkDraftTheme })
      : startDraft;
  const createNew = useCreateNew(section, editable, artwork);
  const newDesign = (size?: "sm") =>
    createNew ? (
      <Button
        size={size}
        variant={create ? "secondary" : "default"}
        onClick={createNew}
        {...NEW_DESIGN[section].mark}
      >
        <Plus aria-hidden="true" />
        {NEW_DESIGN[section].label}
      </Button>
    ) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-surface="section">
      <DesignBar
        trail={[
          { label: "Design", route: { surface: "overview" } },
          { label: title },
        ]}
        actions={
          (create || createNew) && state !== "loading" && state !== "error" ? (
            <>
              {newDesign("sm")}
              {create ? (
                <Button size="sm" onClick={create} data-create-draft={section}>
                  <Plus aria-hidden="true" />
                  {action}
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 md:p-6">
        <Text className="max-w-prose text-pretty text-muted-foreground">
          {description}
        </Text>
        {state === "restricted" ? <RestrictedNotice /> : null}
        {state === "loading" ? (
          <ListSkeleton />
        ) : state === "error" ? (
          <DesignError what={title} />
        ) : state === "empty" ? (
          <div className="grid place-items-center py-10" data-design-empty="">
            <EmptyState
              icon={emptyIcon}
              title={emptyTitle}
              description={
                <span className="block text-pretty">{emptyText}</span>
              }
              actions={
                create || createNew ? (
                  <>
                    {newDesign()}
                    {create ? (
                      <Button onClick={create} data-create-draft={section}>
                        <Plus aria-hidden="true" />
                        {action}
                      </Button>
                    ) : null}
                  </>
                ) : undefined
              }
            />
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

function ThemeCard({ name }: { name: string }) {
  const themeLabel = useThemeLabel();
  const status = useStatusSlot();
  const { themes: THEMES, themeSummaries: THEME_SUMMARIES } = useDesignData();
  const summary = THEME_SUMMARIES.find((entry) => entry.name === name);
  const theme = THEMES.find((entry) => entry.name === name);
  if (!summary || !theme) return null;
  return (
    <OpenCard
      testId={`theme-${summary.name}`}
      route={{ surface: "theme", name: summary.name }}
      picture={<ThemeStrip theme={summary.name} />}
      title={theme.label}
      {...status({
        section: "themes",
        name: summary.name,
        label: theme.label,
        isDefault: summary.isDefault,
        draft: Boolean(summary.draft),
      })}
      badges={summary.draft ? <Badge variant="outline">Draft</Badge> : null}
      meta={[
        shortVersion(theme.version),
        `starts from ${themeLabel(theme.extends ?? "base")}`,
        ...(summary.usage
          ? [
              `${plural(summary.usage.stories, "story", "stories")}, ${plural(summary.usage.documents, "document", "documents")}`,
            ]
          : []),
      ].join(" · ")}
    />
  );
}

/**
 * DG-547: the Themes page groups the designs of a theme package under it: its name, its version
 * and how many designs it holds, then their cards. A packaged story or document design keeps its
 * own section; here its card names its kind and carries no default control. Themes in no package
 * follow in the ordinary grid.
 */
export function ThemesList() {
  const {
    packages,
    themeSummaries: THEME_SUMMARIES,
    storyDesigns,
    documentDesigns,
  } = useDesignData();
  const { groups, loose } = packageGroups(packages, {
    theme: THEME_SUMMARIES.map((entry) => entry.name),
    "story-template": storyDesigns.map((entry) => entry.name),
    "document-design": documentDesigns.map((entry) => entry.name),
  });
  const looseThemes = loose.length ? (
    <ul className={GRID}>
      {loose.map((name) => (
        <ThemeCard key={name} name={name} />
      ))}
    </ul>
  ) : null;
  return (
    <SectionPage
      section="themes"
      title="Themes"
      description="A theme holds the brand colours slides, documents, diagrams and illustrations take. Each theme keeps only what it changes from the theme it starts from."
      action="New draft"
      emptyTitle="No themes yet"
      emptyText="Every story and document uses the Base theme until a design owner adds one."
      emptyIcon={<Palette aria-hidden="true" />}
    >
      {groups.map(({ pack, members }) => (
        <section
          key={pack.documentId}
          aria-labelledby={`design-package-${pack.name}`}
          className="flex flex-col gap-3"
          data-design-package={pack.name}
        >
          <header className="flex flex-wrap items-baseline gap-x-3">
            <h2
              id={`design-package-${pack.name}`}
              className="min-w-0 text-subtitle text-foreground"
            >
              {packageLabel(pack)}
            </h2>
            <span
              className="text-caption text-muted-foreground"
              data-design-package-version={pack.version}
            >
              {`Theme package · ${shortVersion(pack.version)} · ${plural(pack.members.length, "design", "designs")}`}
            </span>
          </header>
          <ul className={GRID}>
            {members.map(({ kind, name }) =>
              kind === "theme" ? (
                <ThemeCard key={`${kind}-${name}`} name={name} />
              ) : kind === "story-template" ? (
                <StoryCard key={`${kind}-${name}`} name={name} inPackage />
              ) : (
                <DocumentCard key={`${kind}-${name}`} name={name} inPackage />
              ),
            )}
          </ul>
        </section>
      ))}
      {groups.length && looseThemes ? (
        <section
          aria-labelledby="design-package-none"
          className="flex flex-col gap-3"
          data-design-package-none=""
        >
          <h2
            id="design-package-none"
            className="text-subtitle text-foreground"
          >
            Other themes
          </h2>
          {looseThemes}
        </section>
      ) : (
        looseThemes
      )}
    </SectionPage>
  );
}

export function ArtworkList() {
  const { artwork: ARTWORK } = useDesignData();
  return (
    <SectionPage
      section="themes"
      artwork
      title="Artwork"
      description="Covers, dividers, logos and line art that story and document designs place on their slides and pages."
      action="New draft"
      emptyTitle="No artwork yet"
      emptyText="Story designs draw without pictures until artwork is added here."
      emptyIcon={<Images aria-hidden="true" />}
    >
      <ul className={GRID}>
        {ARTWORK.map((piece) => (
          <li
            key={piece.id}
            className={cn(
              cardVariants(),
              "flex flex-col overflow-hidden rounded-sm",
            )}
            data-artwork={piece.id}
          >
            {/* Art sits where it lands on a slide, up to the tile's edge; a logo keeps clear space. */}
            <ArtworkPicture
              piece={piece}
              inset={piece.kind === "Logo" ? "p-3" : "p-0"}
              className="border-b border-border"
            />
            <span className="flex flex-col gap-0.5 p-3">
              <span className="text-body font-medium text-foreground">
                {piece.label}
              </span>
              <span className="text-caption text-muted-foreground">
                {piece.usedBy === undefined
                  ? piece.kind
                  : `${piece.kind} · in ${plural(piece.usedBy, "layout", "layouts")}`}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </SectionPage>
  );
}

/** `inPackage`: drawn on the Themes page, where the card names its kind and sets no default. */
function StoryCard({
  name,
  inPackage = false,
}: {
  name: string;
  inPackage?: boolean;
}) {
  const themeLabel = useThemeLabel();
  const status = useStatusSlot();
  const { storyDesigns: STORY_DESIGNS } = useDesignData();
  const design = STORY_DESIGNS.find((entry) => entry.name === name);
  const variables = useVariables(design?.theme ?? "corporate");
  if (!design) return null;
  return (
    <OpenCard
      testId={`story-${design.name}`}
      route={{ surface: "story", name: design.name }}
      picture={
        <StoryCover
          model={design.model}
          variables={variables}
          label={`${design.label} cover`}
        />
      }
      title={design.label}
      {...(inPackage
        ? {}
        : status({
            section: "stories",
            name: design.name,
            label: design.label,
            isDefault: design.isDefault,
          }))}
      meta={
        <span className="line-clamp-2">
          {[
            ...(inPackage ? ["Story design"] : []),
            shortVersion(design.version),
            plural(design.model.layouts.length, "layout", "layouts"),
            `Theme ${themeLabel(design.theme)}`,
            ...(design.usedBy === undefined
              ? []
              : [plural(design.usedBy, "story", "stories")]),
          ].join(" · ")}
        </span>
      }
    />
  );
}

export function StoryDesignsList() {
  const { storyDesigns: STORY_DESIGNS } = useDesignData();
  return (
    <SectionPage
      section="stories"
      title="Story designs"
      description="A story design is the master and layouts a story’s slides use. Admins mark one as the default for new stories."
      action="New draft"
      emptyTitle="No story designs yet"
      emptyText="Stories use the built-in slides until a design owner adds a story design."
      emptyIcon={<Presentation aria-hidden="true" />}
    >
      <ul className={GRID}>
        {STORY_DESIGNS.map((design) => (
          <StoryCard key={design.name} name={design.name} />
        ))}
      </ul>
    </SectionPage>
  );
}

function DocumentCard({
  name,
  inPackage = false,
}: {
  name: string;
  inPackage?: boolean;
}) {
  const themeLabel = useThemeLabel();
  const status = useStatusSlot();
  const { documentDesigns: DOCUMENT_DESIGNS } = useDesignData();
  const design = DOCUMENT_DESIGNS.find((entry) => entry.name === name);
  const variables = useVariables(design?.theme ?? "corporate");
  if (!design) return null;
  return (
    <OpenCard
      testId={`document-${design.name}`}
      route={{ surface: "document", name: design.name }}
      picture={
        design.look ? (
          <DocumentThumbnail look={design.look} variables={variables} />
        ) : (
          <PageThumbnail variables={variables} />
        )
      }
      title={design.label}
      {...(inPackage
        ? {}
        : status({
            section: "documents",
            name: design.name,
            label: design.label,
            isDefault: design.isDefault,
          }))}
      meta={
        <span className="line-clamp-2">
          {[
            ...(inPackage ? ["Document design"] : []),
            shortVersion(design.version),
            `Theme ${themeLabel(design.theme)}`,
            ...(design.usedBy === undefined
              ? []
              : [plural(design.usedBy, "document", "documents")]),
          ].join(" · ")}
        </span>
      }
    />
  );
}

export function DocumentDesignsList() {
  const { documentDesigns: DOCUMENT_DESIGNS } = useDesignData();
  return (
    <SectionPage
      section="documents"
      title="Document designs"
      description="Cover, logo and chapter art for documents. Page layouts follow in a later release."
      action="New draft"
      emptyTitle="No document designs yet"
      emptyText="Documents use plain pages until a design owner adds a document design."
      emptyIcon={<FileText aria-hidden="true" />}
    >
      <ul className={GRID}>
        {DOCUMENT_DESIGNS.map((design) => (
          <DocumentCard key={design.name} name={design.name} />
        ))}
      </ul>
    </SectionPage>
  );
}

const documentThemeNote = (label: string) =>
  `Colours and type come from the ${label} theme. Page layouts follow in a later release.`;

/**
 * The document design editor before it has read anything: a row per setting, then the page. Its
 * `pages` are the grid a stored design lands on; with none, the single frame of a design with
 * no pictured look.
 */
export function DocumentDesignEditorSkeleton({
  trail,
  rows,
  pages = 0,
  sample = false,
  phoneNote = false,
}: {
  trail: DesignCrumb[];
  rows: number;
  pages?: number;
  /** A phone shows the larger-screen note first; the skeleton keeps that order. */
  phoneNote?: boolean;
  /** The document design editor's own page: its heading, page toggle and capped page. */
  sample?: boolean;
}) {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      aria-busy="true"
      data-editor-skeleton=""
    >
      <DesignBar trail={trail} />
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:flex-row md:p-6">
        <div className="flex w-full flex-col gap-4 md:max-w-lg md:shrink-0">
          {sample && phoneNote ? (
            <Skeleton className="h-10 w-full" data-skeleton-phone-note="" />
          ) : null}
          {sample ? (
            <>
              <Skeleton className="h-6 w-16" />
              <Skeleton className="h-16 w-full" />
              {/* The Contents page row (name, "Set in Source", On/Off) and the families' hint. */}
              <Skeleton
                className="h-[4.25rem] w-full"
                data-skeleton-contents=""
              />
              <Skeleton className="h-6 w-20" />
            </>
          ) : null}
          <div
            className="flex flex-col divide-y divide-border rounded-sm border border-border"
            data-skeleton-first=""
          >
            {Array.from({ length: rows }, (_, index) => (
              <div key={index} className="px-3 py-2">
                <Skeleton className="h-8 w-full" />
              </div>
            ))}
          </div>
          <TextSkeleton className="text-pretty text-caption">
            {documentThemeNote("Corporate")}
          </TextSkeleton>
        </div>
        {sample ? (
          <div
            className="m-0 flex w-full min-w-0 flex-1 flex-col gap-3 md:self-start"
            data-skeleton-sample=""
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Skeleton className="h-6 w-16" />
              <Skeleton
                className="hidden h-8 w-[18.125rem] md:block"
                data-skeleton-toggle=""
              />
            </div>
            <div className="flex flex-col gap-2">
              <Skeleton
                className="aspect-[210/297] w-full max-w-xl self-center md:max-w-80"
                data-skeleton-page=""
              />
            </div>
          </div>
        ) : pages ? (
          <div className="m-0 flex w-full min-w-0 flex-none flex-col gap-1.5 md:flex-1 md:self-start">
            <Skeleton className="h-5 w-16" />
            <div className={DOCUMENT_PAGE_GRID}>
              {Array.from({ length: pages }, (_, index) => (
                <div key={index} className="flex flex-col gap-1.5">
                  <Skeleton
                    className="aspect-[210/297] w-full"
                    data-skeleton-page=""
                  />
                  <Skeleton className="h-5 w-16" />
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="m-0 flex min-h-0 w-full min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-5 w-16" />
            {/* The page preview's own frame, so the page does not move when it arrives. */}
            <div className="flex min-h-0 w-full flex-1 items-start justify-center md:min-h-96 md:[container-type:size]">
              <Skeleton
                className="aspect-[210/297] w-full md:w-[min(100cqw,calc(100cqh*210/297))]"
                data-skeleton-page=""
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export { DocumentDesignEditor } from "./document-design-editor";

const SECTIONS = [
  {
    route: { surface: "themes" } as const,
    title: "Themes",
    icon: Palette,
    text: "Brand colours for slides, documents, diagrams and illustrations.",
    count: (d: DesignData) =>
      plural(d.themeSummaries.length, "theme", "themes"),
    empty: "Stories and documents use the Base theme until one is added.",
    action: "New draft",
    section: "themes" as DesignSectionKey,
  },
  {
    route: { surface: "artwork" } as const,
    title: "Artwork",
    icon: Images,
    text: "Covers, dividers, logos and line art.",
    count: (d: DesignData) => plural(d.artwork.length, "piece", "pieces"),
    empty: "Story designs draw without pictures until artwork is added.",
    action: "Add artwork",
    section: "themes" as DesignSectionKey,
  },
  {
    route: { surface: "stories" } as const,
    title: "Story designs",
    icon: Presentation,
    text: "Masters and layouts for story slides.",
    count: (d: DesignData) =>
      plural(d.storyDesigns.length, "design", "designs"),
    empty: "Stories use the built-in slides until a story design is added.",
    action: "New draft",
    section: "stories" as DesignSectionKey,
  },
  {
    route: { surface: "documents" } as const,
    title: "Document designs",
    icon: FileText,
    text: "Cover, logo and chapter art for documents.",
    count: (d: DesignData) =>
      plural(d.documentDesigns.length, "design", "designs"),
    empty: "Documents use plain pages until a document design is added.",
    action: "New draft",
    section: "documents" as DesignSectionKey,
  },
];

/** The default entry of a list, else its first. */
function lead<T extends { isDefault: boolean }>(
  entries: readonly T[],
): T | undefined {
  return entries.find((entry) => entry.isDefault) ?? entries[0];
}

/** A section card's picture of a section that holds nothing (the empty card's picture). */
function NoEntriesPicture({ icon: Icon }: { icon: typeof Palette }) {
  return (
    <span
      className="grid aspect-video place-items-center text-muted-foreground"
      aria-hidden="true"
    >
      <Icon className="size-8" />
    </span>
  );
}

/**
 * The overview's picture of a section, drawn from what it holds: the default theme's colours,
 * the artwork mosaic, the default story design's cover and the default document design's pages.
 */
function SectionPicture({ title }: { title: string }) {
  const {
    artwork: ARTWORK,
    themeSummaries,
    storyDesigns,
    documentDesigns,
  } = useDesignData();
  const story = lead(storyDesigns);
  const document = lead(documentDesigns);
  const theme = lead(themeSummaries)?.name ?? "corporate";
  const storyVariables = useVariables(story?.theme ?? theme);
  const documentVariables = useVariables(document?.theme ?? theme);
  if (title === "Themes")
    return themeSummaries.length ? (
      <ThemeStrip theme={theme} />
    ) : (
      <NoEntriesPicture icon={Palette} />
    );
  // A mosaic with no empty band and whole pieces: a cover as it is used, on the dark surface,
  // beside the logo on dark and the logo on light (round 3, finding 3).
  if (title === "Artwork") {
    const { lead, side } = artworkMosaic(ARTWORK);
    return (
      <span
        className="grid aspect-video grid-cols-[2fr_1fr] grid-rows-2 gap-px bg-border"
        aria-hidden="true"
        data-artwork-mosaic=""
      >
        {lead ? (
          <ArtworkPicture
            piece={lead}
            ground="dark"
            inset="p-0"
            className="row-span-2 aspect-auto h-full"
          />
        ) : null}
        {side.map((piece) => (
          <ArtworkPicture
            key={piece.id}
            piece={piece}
            inset="p-2.5"
            className="aspect-auto h-full"
          />
        ))}
      </span>
    );
  }
  if (title === "Story designs")
    return story ? (
      <StoryCover model={story.model} variables={storyVariables} label="" />
    ) : (
      <NoEntriesPicture icon={Presentation} />
    );
  if (!document) return <NoEntriesPicture icon={FileText} />;
  return document.look ? (
    <DocumentThumbnail look={document.look} variables={documentVariables} />
  ) : (
    <PageThumbnail variables={documentVariables} />
  );
}

/**
 * §6 empty: a section with nothing in it shows an empty picture, one sentence and its one
 * action (design owners only), not a thumbnail of content that does not exist.
 */
function EmptySectionCard({
  section,
  editable,
}: {
  section: (typeof SECTIONS)[number];
  editable: boolean;
}) {
  const { navigate } = useDesignView();
  const create = useCreate(
    section.section,
    editable,
    section.route.surface === "artwork",
  );
  const Icon = section.icon;
  return (
    <li
      className={cn(cardVariants(), "flex flex-col overflow-hidden rounded-sm")}
      data-empty-section={section.route.surface}
    >
      <span
        className="grid aspect-video place-items-center border-b border-border bg-muted/40 text-muted-foreground"
        aria-hidden="true"
      >
        <Icon className="size-8" />
      </span>
      <span className="flex flex-1 flex-col items-start gap-2 p-3">
        <button
          type="button"
          className="focus-ring rounded-sm text-body font-medium text-foreground hover:underline"
          onClick={() => navigate(section.route)}
        >
          {section.title}
        </button>
        <span className="text-caption text-muted-foreground">
          {section.empty}
        </span>
        {create ? (
          <Button
            size="sm"
            variant="outline"
            className="mt-auto"
            onClick={create}
            data-create-draft={section.section}
          >
            <Plus aria-hidden="true" />
            {section.action}
          </Button>
        ) : null}
      </span>
    </li>
  );
}

export function DesignOverview() {
  const data = useDesignData();
  const { owners: DESIGN_OWNERS, proposals: PROPOSALS } = data;
  const { state, navigate, canEdit, phone } = useDesignView();
  const editable = canEdit && !phone && state !== "readonly";
  // Reviewing is a design owner's act; anyone else opening a proposal reads it.
  const reviews = canEdit && state !== "restricted" && state !== "readonly";
  const [partFailed, setPartFailed] = useState(state === "part-error");
  const proposalsFailed = partFailed || data.proposalsFailed === true;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-surface="overview">
      <DesignBar trail={[{ label: "Design" }]} />
      <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto p-4 md:p-6">
        <header className="flex max-w-prose flex-col gap-1">
          <Heading level={1} className="text-title">
            Design
          </Heading>
          <Text className="text-muted-foreground">
            The themes, artwork and designs every story and document in Atlas is
            drawn with. Everyone can look; design owners change them through
            reviewed versions.
          </Text>
        </header>
        {state === "restricted" ? <RestrictedNotice /> : null}
        {state === "loading" ? (
          <OverviewSkeleton />
        ) : state === "error" ? (
          <DesignError what="The Design area" />
        ) : (
          <ul
            className={SECTION_CARDS}
            aria-label="Design sections"
            data-section-cards=""
          >
            {SECTIONS.map((section) =>
              state === "empty" ? (
                <EmptySectionCard
                  key={section.title}
                  section={section}
                  editable={editable}
                />
              ) : (
                <OpenCard
                  key={section.title}
                  testId={`section-${section.route.surface}`}
                  route={section.route}
                  picture={<SectionPicture title={section.title} />}
                  title={section.title}
                  meta={section.text}
                  detail={section.count(data)}
                />
              ),
            )}
          </ul>
        )}
        {state === "loading" || state === "error" ? null : (
          <div
            className="grid grid-cols-1 gap-6 lg:grid-cols-2"
            data-overview-panels=""
          >
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2 className="text-subtitle">Waiting for review</h2>
                </CardTitle>
                <CardDescription>
                  Proposed versions a design owner approves before they publish.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {proposalsFailed ? (
                  <PartError
                    title="The proposals did not load"
                    description="Atlas could not reach the design store. The rest of the Design area is up to date."
                    onRetry={() => {
                      setPartFailed(false);
                      data.retryProposals?.();
                    }}
                  />
                ) : state === "empty" || PROPOSALS.length === 0 ? (
                  <p className="text-caption text-muted-foreground">
                    Nothing waits for review.
                  </p>
                ) : (
                  <ul
                    className="flex flex-col divide-y divide-border"
                    data-list="proposals"
                  >
                    {PROPOSALS.map((proposal) => (
                      <li
                        key={proposal.id}
                        className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5"
                      >
                        <span className="flex min-w-0 grow basis-64 flex-col">
                          <span
                            className="truncate text-body text-foreground"
                            title={proposal.subject}
                          >
                            {proposal.subject}
                            {proposal.version
                              ? ` ${shortVersion(proposal.version)}`
                              : ""}
                          </span>
                          <span className="text-caption text-muted-foreground min-[640px]:truncate">
                            {proposal.summary}
                          </span>
                        </span>
                        <div className="flex min-w-0 max-w-full items-center gap-3">
                          <PersonLine
                            person={proposal.by}
                            detail={proposal.when}
                          />
                          <Button
                            size="sm"
                            variant="outline"
                            data-review-proposal={proposal.id}
                            onClick={() =>
                              data.reviewProposal
                                ? data.reviewProposal(proposal.id)
                                : navigate(
                                    proposal.kind === "theme"
                                      ? { surface: "theme", name: "event" }
                                      : { surface: "story", name: "corporate" },
                                  )
                            }
                          >
                            {reviews ? "Review" : "View"}
                          </Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle>
                  <h2 className="text-subtitle">Design owners</h2>
                </CardTitle>
                <CardDescription>
                  The people who can change and publish designs.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {DESIGN_OWNERS.length === 0 ? (
                  <p
                    className="text-caption text-muted-foreground"
                    data-design-owners-none=""
                  >
                    No one is named yet. Administrators change and publish every
                    design.
                  </p>
                ) : null}
                <ul className="flex flex-col divide-y divide-border empty:hidden">
                  {DESIGN_OWNERS.map(({ person, scope }) => (
                    <li
                      key={person.id}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <PersonLine person={person} />
                      <span
                        className={cn("text-caption text-muted-foreground")}
                      >
                        {scope}
                      </span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
