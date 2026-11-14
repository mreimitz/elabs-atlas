/**
 * DG-322: the Design area's overview and section lists (concept §4). The overview shows the four
 * sections as cards with a picture of what they hold, what waits for review, and who the design
 * owners are. Each section lists its entries; document designs open a settings editor (their
 * layouts come later, owner decision H8).
 */
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Heading,
  Label,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Text,
  cardVariants,
  cn,
  toast,
} from "@elabs-ai/components-ui";
import {
  CircleCheck,
  FileText,
  GitCompare,
  Images,
  Palette,
  Plus,
  Presentation,
  TriangleAlert,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import {
  DOCUMENT_CONFLICT_THEIRS,
  ROLES,
  type ArtworkPiece,
} from "./design-fixtures";
import {
  themeLabelIn,
  useDesignData,
  type DesignData,
  type DesignSectionKey,
} from "./design-data";
import {
  artworkMosaic,
  changeSummary,
  draftVersions,
  plural,
  resolveRole,
  shortVersion,
  themeVariables,
} from "./design-model";
import {
  BlockedAction,
  DesignBar,
  type DesignCrumb,
  DesignError,
  PartError,
  PersonLine,
  PersonName,
  PhoneReadOnlyNote,
  ProposeDialog,
  RestrictedNotice,
  SuggestDialog,
  TextSkeleton,
  UndoRedoButtons,
  useDesignView,
  useReturnFocus,
  useUndoHistory,
  type DesignRoute,
} from "./design-shared";
import {
  DOCUMENT_PAGE_GRID,
  DocumentLookPreview,
  DocumentThumbnail,
} from "./document-look";
import { StoryCover } from "./story-design-editor";
import { PagePreview, PageThumbnail } from "./theme-preview";

const GRID =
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
function ArtworkPicture({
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
      <img
        src={piece.src}
        alt=""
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

function ListSkeleton() {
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

/**
 * DG-327: "New theme" on the Themes page, for those who may change Themes. Unlike a draft it
 * needs no published version, so it shows on an empty page too; the server decides again.
 */
function useCreateTheme(
  section: DesignSectionKey,
  editable: boolean,
  artwork: boolean,
) {
  const { createTheme } = useDesignData();
  return editable && !artwork && section === "themes" && createTheme
    ? createTheme
    : null;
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
  const create = useCreate(section, editable, artwork);
  const createTheme = useCreateTheme(section, editable, artwork);
  const newTheme = (size?: "sm") =>
    createTheme ? (
      <Button
        size={size}
        variant={create ? "outline" : "default"}
        onClick={createTheme}
        data-create-theme=""
      >
        <Plus aria-hidden="true" />
        New theme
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
          (create || createTheme) &&
          state !== "loading" &&
          state !== "error" ? (
            <>
              {newTheme("sm")}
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
                create || createTheme ? (
                  <>
                    {newTheme()}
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

export function ThemesList() {
  const themeLabel = useThemeLabel();
  const status = useStatusSlot();
  const { themes: THEMES, themeSummaries: THEME_SUMMARIES } = useDesignData();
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
      <ul className={GRID}>
        {THEME_SUMMARIES.map((summary) => {
          const theme = THEMES.find((entry) => entry.name === summary.name);
          if (!theme) return null;
          return (
            <OpenCard
              key={summary.name}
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
              badges={
                summary.draft ? <Badge variant="outline">Draft</Badge> : null
              }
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
        })}
      </ul>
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
      description="Covers, dividers, logos and line art the story designs place on their slides."
      action="Add artwork"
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

function StoryCard({ name }: { name: string }) {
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
      {...status({
        section: "stories",
        name: design.name,
        label: design.label,
        isDefault: design.isDefault,
      })}
      meta={
        <span className="line-clamp-2">
          {[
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

function DocumentCard({ name }: { name: string }) {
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
      {...status({
        section: "documents",
        name: design.name,
        label: design.label,
        isDefault: design.isDefault,
      })}
      meta={
        <span className="line-clamp-2">
          {[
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

const SETTING_OPTIONS: Record<string, string[]> = {
  Page: [
    "A4, portrait",
    "A4, landscape",
    "Letter, portrait",
    "Letter, landscape",
  ],
  Margins: ["18 mm", "22 mm", "25 mm", "30 mm"],
  Header: ["None", "Logo, left", "Logo, right", "Title, left"],
  Footer: ["None", "Page number", "Title and page number"],
};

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
}: {
  trail: DesignCrumb[];
  rows: number;
  pages?: number;
}) {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      aria-busy="true"
      data-editor-skeleton=""
    >
      <DesignBar trail={trail} />
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:flex-row md:p-6">
        <div className="flex w-full flex-col gap-4 md:max-w-md">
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
        {pages ? (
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

export function DocumentDesignEditor({ name }: { name: string }) {
  const themeLabel = useThemeLabel();
  const { documentDesigns: DOCUMENT_DESIGNS, conflictBy } = useDesignData();
  const { state, canEdit, phone } = useDesignView();
  const design = DOCUMENT_DESIGNS.find((entry) => entry.name === name);
  const variables = useVariables(design?.theme ?? "corporate");
  const [values, setValues] = useState<Record<string, string>>(() => {
    const saved = Object.fromEntries(
      (design?.settings ?? []).map((entry) => [entry.label, entry.value]),
    );
    // The part-failure and conflict states start from a draft already under way.
    if ((state === "part-error" || state === "conflict") && saved.Margins)
      saved.Margins = saved.Margins === "30 mm" ? "25 mm" : "30 mm";
    return saved;
  });
  const [proposeOpen, setProposeOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [rebased, setRebased] = useState(false);
  const [sent, setSent] = useState(false);
  const [sendFailed, setSendFailed] = useState(state === "part-error");
  const focus = useReturnFocus();
  const readOnly = state === "readonly";
  // §6: a phone reads and reviews; it never shows editing controls.
  const editable = canEdit && !phone && state !== "restricted" && !readOnly;
  // Undo (§6): each setting change and Discard draft is one step.
  const history = useUndoHistory<Record<string, string>>({
    snapshot: () => values,
    restore: (next) => {
      setValues(next);
      setSent(false);
    },
    enabled: editable,
  });
  const change = (next: Record<string, string>) => {
    history.record();
    setValues(next);
    setSent(false);
  };
  if (!design) return <DesignError what="This document design" />;
  const changed = design.settings.filter(
    (entry) => values[entry.label] !== entry.value,
  );
  // Once a colleague has published the next number (the conflict state), the draft proposes the
  // one after.
  const versions = draftVersions(design.version, state === "conflict");
  const proposed = shortVersion(versions.proposed);
  const theirs = versions.theirs ? shortVersion(versions.theirs) : proposed;
  const blocked = state === "conflict" && !rebased;
  const trail = [
    { label: "Design", route: { surface: "overview" as const } },
    { label: "Document designs", route: { surface: "documents" as const } },
    { label: design.label },
  ];
  const openDialog = (open: (value: boolean) => void) => {
    focus.remember();
    open(true);
  };
  const propose = (
    <Button
      size="sm"
      disabled={blocked}
      onClick={() => openDialog(setProposeOpen)}
    >
      Propose version {proposed}
    </Button>
  );

  // The story and theme editors' rule: while nothing has loaded, only the trail is known.
  if (state === "loading")
    return (
      <DocumentDesignEditorSkeleton
        trail={trail}
        rows={design.settings.length}
      />
    );
  if (state === "error")
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <DesignBar trail={trail} />
        <DesignError what={design.label} />
      </div>
    );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-surface="document-design-editor"
    >
      <DesignBar
        trail={trail}
        status={
          readOnly ? (
            <Badge variant="outline">
              Published {shortVersion(design.version)}
            </Badge>
          ) : sent ? (
            <Badge variant="info">In review · {proposed}</Badge>
          ) : editable ? (
            <Badge variant="outline" data-draft-badge="">
              Draft {proposed} · {changeSummary(changed.length)}
            </Badge>
          ) : (
            <Badge variant="outline">
              Version {shortVersion(design.version)}
            </Badge>
          )
        }
        actions={
          editable ? (
            <>
              <UndoRedoButtons controls={history} />
              {changed.length && !sent ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      change(
                        Object.fromEntries(
                          design.settings.map((entry) => [
                            entry.label,
                            entry.value,
                          ]),
                        ),
                      )
                    }
                  >
                    Discard draft
                  </Button>
                  {blocked ? (
                    <BlockedAction
                      reason={`Compare your draft with version ${theirs} first`}
                    >
                      {propose}
                    </BlockedAction>
                  ) : (
                    propose
                  )}
                </>
              ) : null}
            </>
          ) : null
        }
      />
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:flex-row md:p-6">
        <div className="flex w-full flex-col gap-4 md:max-w-md">
          {state === "restricted" ? (
            <RestrictedNotice onPropose={() => openDialog(setSuggestOpen)} />
          ) : null}
          {blocked ? (
            <Alert variant="warning" data-design-notice="conflict">
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>
                {conflictBy?.documents ? (
                  <>
                    <PersonName person={conflictBy.documents} /> published
                    version {theirs} while you were editing
                  </>
                ) : (
                  <>Version {theirs} was published while you were editing</>
                )}
              </AlertTitle>
              <AlertDescription>
                <p>
                  Your changes will be proposed as {proposed}. Your draft is
                  kept; compare both versions and choose, setting by setting,
                  what to keep before you propose.
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => openDialog(setCompareOpen)}
                >
                  <GitCompare aria-hidden="true" />
                  Compare versions
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {state === "conflict" && rebased ? (
            <Alert variant="success">
              <CircleCheck aria-hidden="true" />
              <AlertTitle>Your draft now builds on version {theirs}</AlertTitle>
              <AlertDescription>
                Nothing was overwritten. Propose when you are ready.
              </AlertDescription>
            </Alert>
          ) : null}
          {sendFailed && !sent ? (
            <PartError
              title={`Version ${proposed} was not sent for review`}
              description="Atlas could not reach the design store. Your settings are kept here; nothing was lost."
              onRetry={() => {
                setSendFailed(false);
                setSent(true);
              }}
            />
          ) : null}
          {sent ? (
            <Alert variant="success">
              <CircleCheck aria-hidden="true" />
              <AlertTitle>Version {proposed} is waiting for review</AlertTitle>
              <AlertDescription>
                Nothing changes for documents until it is published.
              </AlertDescription>
            </Alert>
          ) : null}
          {phone && canEdit && !readOnly ? (
            <PhoneReadOnlyNote>
              Change settings on a larger screen. Here you can look through
              them.
            </PhoneReadOnlyNote>
          ) : null}
          <dl className="flex flex-col divide-y divide-border rounded-sm border border-border">
            {design.settings.map((entry) => {
              const id = `setting-${entry.label.toLowerCase().replace(/\s+/g, "-")}`;
              const options = SETTING_OPTIONS[entry.label];
              const value = values[entry.label] ?? entry.value;
              return (
                <div
                  key={entry.label}
                  className="flex min-h-12 items-center justify-between gap-4 px-3 py-2"
                >
                  <dt className="shrink-0 whitespace-nowrap">
                    <Label htmlFor={id} className="text-body font-normal">
                      {entry.label}
                    </Label>
                  </dt>
                  <dd className="m-0 min-w-0 text-end text-pretty">
                    {!editable ? (
                      <span id={id} className="text-body text-muted-foreground">
                        {value}
                      </span>
                    ) : options ? (
                      <Select
                        value={value}
                        onValueChange={(next) => {
                          if (next !== value)
                            change({ ...values, [entry.label]: next });
                        }}
                      >
                        <SelectTrigger id={id} size="sm" className="w-48">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {options.map((option) => (
                            <SelectItem key={option} value={option}>
                              {option}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Switch
                        id={id}
                        checked={value === "On"}
                        onCheckedChange={(checked) =>
                          change({
                            ...values,
                            [entry.label]: checked ? "On" : "Off",
                          })
                        }
                      />
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
          <p className="text-pretty text-caption text-muted-foreground">
            {documentThemeNote(themeLabel(design.theme))}
          </p>
        </div>
        <figure
          className={
            design.look
              ? "m-0 flex w-full min-w-0 flex-none flex-col gap-1.5 md:flex-1 md:self-start"
              : "m-0 flex min-h-0 w-full min-w-0 flex-1 flex-col gap-1.5"
          }
          data-document-preview=""
        >
          <figcaption className="text-caption text-muted-foreground">
            Preview
          </figcaption>
          {design.look ? (
            <DocumentLookPreview look={design.look} variables={variables} />
          ) : (
            <PagePreview
              variables={variables}
              landscape={(values.Page ?? "").includes("landscape")}
            />
          )}
        </figure>
      </div>
      <ProposeDialog
        open={proposeOpen}
        onOpenChange={setProposeOpen}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        version={proposed}
        placeholder="Wider margins so the event pages breathe."
        changes={changed.map((entry) => (
          <li
            key={entry.label}
            className="flex flex-wrap items-center justify-between gap-3 px-3 py-2"
          >
            <span className="text-body">{entry.label}</span>
            <span className="text-caption text-muted-foreground">
              {entry.value} to {values[entry.label]}
            </span>
          </li>
        ))}
        onSend={() => {
          setSent(true);
          setSendFailed(false);
          setProposeOpen(false);
        }}
      />
      <SuggestDialog
        open={suggestOpen}
        onOpenChange={setSuggestOpen}
        subject={design.label}
        noun="document design"
        placeholder="The margins feel tight on the printed handbook."
        onCloseAutoFocus={focus.onCloseAutoFocus}
      />
      <DocumentCompareDialog
        open={compareOpen}
        onOpenChange={setCompareOpen}
        settings={design.settings}
        values={values}
        theirsVersion={theirs}
        onCloseAutoFocus={focus.onCloseAutoFocus}
        onApply={(next) => {
          change(next);
          setRebased(true);
          setCompareOpen(false);
        }}
      />
    </div>
  );
}

/** The conflict's compare, setting by setting: the theme editor's dialog for a document. */
function DocumentCompareDialog({
  open,
  onOpenChange,
  settings,
  values,
  theirsVersion,
  onCloseAutoFocus,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: readonly { label: string; value: string }[];
  values: Record<string, string>;
  theirsVersion: string;
  onCloseAutoFocus: (event: Event) => void;
  onApply: (next: Record<string, string>) => void;
}) {
  const { conflictBy } = useDesignData();
  const [choice, setChoice] = useState<Record<string, "mine" | "theirs">>({});
  const theirsOf = (entry: { label: string; value: string }) =>
    DOCUMENT_CONFLICT_THEIRS[entry.label] ?? entry.value;
  const differing = settings.filter(
    (entry) => theirsOf(entry) !== (values[entry.label] ?? entry.value),
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-2xl"
        onCloseAutoFocus={onCloseAutoFocus}
        data-dialog="document-compare"
      >
        <DialogHeader>
          <DialogTitle>
            Compare your draft with version {theirsVersion}
          </DialogTitle>
          <DialogDescription>
            {conflictBy?.documents ? (
              <>
                <PersonName person={conflictBy.documents} /> published{" "}
                {theirsVersion} while you edited.
              </>
            ) : (
              <>Version {theirsVersion} was published while you edited.</>
            )}{" "}
            Choose what to keep for each setting; nothing is overwritten until
            you apply.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ul className="flex flex-col divide-y divide-border rounded-sm border border-border">
            {differing.map((entry) => {
              const picked = choice[entry.label] ?? "mine";
              const id = entry.label.toLowerCase().replace(/\s+/g, "-");
              return (
                <li
                  key={entry.label}
                  className="flex flex-wrap items-center gap-4 px-3 py-3"
                  data-compare-setting={entry.label}
                >
                  <span className="min-w-28 flex-1 text-body font-medium">
                    {entry.label}
                  </span>
                  <RadioGroup
                    value={picked}
                    onValueChange={(value) =>
                      setChoice((current) => ({
                        ...current,
                        [entry.label]: value as "mine" | "theirs",
                      }))
                    }
                    className="flex flex-wrap gap-4"
                    aria-label={`${entry.label}: which value to keep`}
                  >
                    {(
                      [
                        ["mine", "Yours", values[entry.label] ?? entry.value],
                        ["theirs", `Version ${theirsVersion}`, theirsOf(entry)],
                      ] as const
                    ).map(([value, label, setting]) => (
                      <div key={value} className="flex items-center gap-2">
                        <RadioGroupItem value={value} id={`${id}-${value}`} />
                        <Label
                          htmlFor={`${id}-${value}`}
                          className="flex items-center gap-2 font-normal"
                        >
                          <span>{label}</span>
                          <span className="text-caption tabular-nums text-muted-foreground">
                            {setting}
                          </span>
                        </Label>
                      </div>
                    ))}
                  </RadioGroup>
                </li>
              );
            })}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Decide later
          </Button>
          <Button
            onClick={() =>
              onApply({
                ...values,
                ...Object.fromEntries(
                  differing
                    .filter((entry) => choice[entry.label] === "theirs")
                    .map((entry) => [entry.label, theirsOf(entry)]),
                ),
              })
            }
          >
            Apply choices
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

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
