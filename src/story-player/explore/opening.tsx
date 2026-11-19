/**
 * DG-360: the story page. A header with the story's title, promise, audience, length (the main route's scene count) and its
 * cover picture; then two tabs. Routes: one card per route, opening that route's visual story
 * map. Scenes: every scene, each opening on its own (no route steps, only Back to story). A
 * restricted scene shows neither its title nor a picture.
 *
 * DG-360 (owner decision 2026-11-19, "On the story page"): in Edit the same page is editable.
 * With `edit`, the title and description are changed in place, the Routes tab ends with a New
 * route card and each route card has a menu (Rename, Make main route, Delete; the main route
 * cannot be deleted), and the Scenes tab ends with an Add scene card and each of the story's own
 * scenes has a menu (Rename, Delete); the cover picture has a Change cover menu (the main route's
 * first scene, or any readable scene of the story's own). The host turns each callback into one
 * story operation.
 */
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  StatePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from "@elabs-ai/components-ui";
import {
  ArrowRight,
  Ellipsis,
  FileText,
  Image as ImageIcon,
  Layers,
  Lock,
  MonitorPlay,
  Pencil,
  Plus,
  Presentation,
  Shapes,
  Star,
  Trash2,
  Users,
  Video,
  Workflow,
} from "lucide-react";
import type { SceneKey, SceneType } from "../manifest";
import {
  EXPLORE_LABELS,
  type EntrancePreview,
  type OpeningModel,
  type RouteEntrance,
} from "./explore-model";
import type { OpeningTab } from "./explore-session";

const TYPE_FACES: Record<
  SceneType,
  { icon: typeof Presentation; name: string }
> = {
  slide: { icon: Presentation, name: "Slide" },
  diagram: { icon: Workflow, name: "Diagram" },
  illustration: { icon: Shapes, name: "Illustration" },
  "document-excerpt": { icon: FileText, name: "Document excerpt" },
  image: { icon: ImageIcon, name: "Image" },
  demo: { icon: MonitorPlay, name: "Web demo" },
  video: { icon: Video, name: "Video" },
};

/** DG-360: the words of the editable story page. */
export const STORY_PAGE_EDIT_LABELS = {
  title: "Story title",
  editTitle: "Edit the story title",
  description: "Story description",
  editDescription: "Edit the story description",
  addDescription: "Add a description",
  descriptionHelp: "One short paragraph, shown under the title and in search.",
  newRoute: "New route",
  newRouteHelp: "A new route starts at the main route's first scene.",
  newRouteNeedsScene: "Add a scene first: a route needs at least one scene.",
  addScene: "Add scene",
  addSceneHelp: "A new slide at the end of the main route.",
  routeMenu: (title: string) => `Route actions: ${title}`,
  sceneMenu: (title: string) => `Scene actions: ${title}`,
  rename: "Rename",
  makeMain: "Make main route",
  delete: "Delete",
  mainCannotGo:
    "The main route cannot be deleted. Make another route main first.",
  routeName: (title: string) => `Name of route ${title}`,
  sceneName: (title: string) => `Name of scene ${title}`,
  deleteRouteTitle: (title: string) => `Delete route "${title}"?`,
  deleteRouteWhy:
    "Only the route goes. Its scenes stay in the story and are listed under Scenes.",
  deleteRoute: "Delete route",
  deleteSceneTitle: (title: string) => `Delete scene "${title}"?`,
  deleteSceneWhy:
    "The scene leaves every route and the story, with the links to and from it. Undo in the story map brings it back.",
  deleteScene: "Delete scene",
  cover: "Change cover",
  coverHelp: "The picture at the top of the story page",
  coverDefault: "Main route's first scene",
} as const;

/** DG-360: what the editable story page asks its host to change. */
export interface StoryPageEdit {
  /** The story's own description, as written (the header shows the model's promise). */
  readonly description: string | null;
  onTitle(title: string): void;
  /** A null or empty description removes it. */
  onDescription(description: string | null): void;
  /** False: the story has no scene a new route could start at. */
  readonly canAddRoute: boolean;
  onNewRoute(): void;
  onRenameRoute(routeId: string, title: string): void;
  onMainRoute(routeId: string): void;
  onDeleteRoute(routeId: string): void;
  onAddScene(): void;
  /** The scenes the story itself holds (not a shared section's): these have a menu. */
  readonly ownScenes: ReadonlySet<SceneKey>;
  onRenameScene(key: SceneKey, title: string): void;
  onDeleteScene(key: SceneKey): void;
  /** The authored cover scene, or null for the default (the main route's first scene). */
  readonly cover: SceneKey | null;
  /** A null cover returns to the default. */
  onCover(key: SceneKey | null): void;
  /** A route whose name field opens (a route just made). */
  readonly renameRoute?: string | null;
  onRenameShown?(): void;
}

/**
 * One line (or, `multiline`, one paragraph) changed in place: Enter or leaving the field keeps
 * it, Escape gives it back. Line breaks typed or pasted into a paragraph become spaces.
 */
function InlineField({
  value,
  label,
  multiline = false,
  slot,
  className,
  onDone,
}: {
  value: string;
  label: string;
  multiline?: boolean;
  slot: string;
  className?: string;
  /** The kept text, or null when the edit was given back. */
  onDone(text: string | null): void;
}) {
  const [text, setText] = useState(value);
  const settled = useRef(false);
  const finish = (next: string | null) => {
    if (settled.current) return;
    settled.current = true;
    onDone(next === null ? null : next.replace(/\s*[\r\n]+\s*/g, " ").trim());
  };
  const onKeyDown = (
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    } else if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      finish(text);
    }
  };
  const shared = {
    autoFocus: true,
    "aria-label": label,
    "data-explore-edit": slot,
    value: text,
    onKeyDown,
    onBlur: () => finish(text),
    onFocus: (event: {
      currentTarget: HTMLInputElement | HTMLTextAreaElement;
    }) => event.currentTarget.select(),
  };
  return multiline ? (
    <Textarea
      {...shared}
      rows={3}
      className={className}
      onChange={(event) => setText(event.currentTarget.value)}
    />
  ) : (
    <Input
      {...shared}
      className={className}
      onChange={(event) => setText(event.currentTarget.value)}
    />
  );
}

/**
 * A card's menu. Rename opens its field only once the menu has closed: opened from the item, the
 * field took focus while the closing menu still held it and blurred at once (as `FrameMenu`).
 */
function CardMenu({
  label,
  slot,
  onRename,
  children,
}: {
  label: string;
  slot: string;
  onRename(): void;
  children?: ReactNode;
}) {
  const naming = useRef(false);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="secondary"
          data-explore-edit={slot}
          aria-label={label}
          className="absolute top-2 right-2 z-10 shadow-sm"
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (!naming.current) return;
          naming.current = false;
          event.preventDefault();
          onRename();
        }}
      >
        <DropdownMenuItem
          data-explore-edit="rename"
          onSelect={() => {
            naming.current = true;
          }}
        >
          <Pencil aria-hidden="true" />
          {STORY_PAGE_EDIT_LABELS.rename}
        </DropdownMenuItem>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const COVER_DEFAULT = "__default";

/** DG-360: the cover's menu in Edit: the default or one of the story's own readable scenes. */
function CoverMenu({
  scenes,
  edit,
}: {
  scenes: OpeningModel["scenes"];
  edit: StoryPageEdit;
}) {
  const choices = scenes.filter(
    (scene) => scene.title !== null && edit.ownScenes.has(scene.key),
  );
  const chosen =
    edit.cover && choices.some((scene) => scene.key === edit.cover)
      ? edit.cover
      : COVER_DEFAULT;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          data-explore-edit="cover-menu"
          className="absolute top-2 right-2 z-10 shadow-sm"
        >
          <ImageIcon aria-hidden="true" />
          {STORY_PAGE_EDIT_LABELS.cover}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto">
        <DropdownMenuLabel>
          {STORY_PAGE_EDIT_LABELS.coverHelp}
        </DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={chosen}
          onValueChange={(value) => {
            if (value === chosen) return;
            edit.onCover(value === COVER_DEFAULT ? null : value);
          }}
        >
          <DropdownMenuRadioItem
            value={COVER_DEFAULT}
            data-explore-edit="cover-default"
          >
            {STORY_PAGE_EDIT_LABELS.coverDefault}
          </DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          {choices.map((scene) => (
            <DropdownMenuRadioItem
              key={scene.key}
              value={scene.key}
              data-explore-edit="cover-scene"
              data-scene={scene.key}
            >
              <span className="truncate">{scene.title || scene.key}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A dashed card that adds something: a new route or a new scene. */
function AddCard({
  label,
  help,
  slot,
  disabled = false,
  onAdd,
}: {
  label: string;
  help: string;
  slot: string;
  disabled?: boolean;
  onAdd(): void;
}) {
  return (
    <Card className="h-full min-h-40 min-w-0 gap-0 border-dashed py-0 shadow-none">
      <Button
        type="button"
        variant="ghost"
        data-explore-edit={slot}
        disabled={disabled}
        onClick={onAdd}
        className="h-full w-full min-w-0 flex-col items-center justify-center gap-2 rounded-[inherit] p-6 text-center whitespace-normal"
      >
        <Plus aria-hidden="true" className="size-5" />
        <span className="text-body font-semibold">{label}</span>
        <span className="text-caption font-normal text-muted-foreground">
          {help}
        </span>
      </Button>
    </Card>
  );
}

/** The host supplies permission-aware scene thumbnails, never live media playback. */
export type ScenePicture = (key: SceneKey, width: number) => ReactNode;

export interface ExploreOpeningProps {
  readonly model: OpeningModel;
  readonly studioHref?: string | null;
  /** The open tab (the session's, so Back to story returns to it). */
  readonly tab?: OpeningTab;
  onTab?(tab: OpeningTab): void;
  /** Starts the main route at its first scene. */
  onStart(routeId?: string): void;
  /** Opens a route's visual story map (a route card). */
  onRoute(routeId: string): void;
  /** Opens a scene on its own (the Scenes tab). */
  onScene(key: SceneKey): void;
  readonly picture?: ScenePicture;
  /** DG-360: present in Edit; the page then changes the story in place. */
  readonly edit?: StoryPageEdit;
}

/** The story title: a heading, or in Edit a heading whose text is a button that renames. */
function StoryTitle({ title, edit }: { title: string; edit?: StoryPageEdit }) {
  const [editing, setEditing] = useState(false);
  if (edit && editing)
    return (
      <InlineField
        value={title}
        label={STORY_PAGE_EDIT_LABELS.title}
        slot="title-field"
        className="h-auto py-1 text-title font-semibold"
        onDone={(next) => {
          setEditing(false);
          if (next && next !== title) edit.onTitle(next);
        }}
      />
    );
  return (
    <h1
      tabIndex={-1}
      className="text-title font-semibold break-words focus-ring"
    >
      {edit ? (
        <button
          type="button"
          data-explore-edit="title"
          aria-label={STORY_PAGE_EDIT_LABELS.editTitle}
          onClick={() => setEditing(true)}
          className="group -mx-1 inline-flex max-w-full cursor-text items-baseline gap-2 rounded-md px-1 text-left break-words hover:bg-muted focus-ring"
        >
          <span className="min-w-0">{title}</span>
          <Pencil
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          />
        </button>
      ) : (
        title
      )}
    </h1>
  );
}

/** The story description in Edit: its text (or an invitation) as a button that edits it. */
function StoryDescription({ edit }: { edit: StoryPageEdit }) {
  const [editing, setEditing] = useState(false);
  const value = edit.description ?? "";
  if (editing)
    return (
      <div className="flex max-w-prose flex-col gap-1">
        <InlineField
          value={value}
          label={STORY_PAGE_EDIT_LABELS.description}
          slot="description-field"
          multiline
          onDone={(next) => {
            setEditing(false);
            if (next === null || next === value) return;
            edit.onDescription(next || null);
          }}
        />
        <span className="text-caption text-muted-foreground">
          {STORY_PAGE_EDIT_LABELS.descriptionHelp}
        </span>
      </div>
    );
  return (
    <button
      type="button"
      data-explore-edit="description"
      aria-label={STORY_PAGE_EDIT_LABELS.editDescription}
      onClick={() => setEditing(true)}
      className={
        "group -mx-1 inline-flex max-w-prose cursor-text items-baseline gap-2 self-start rounded-md px-1 text-left text-body hover:bg-muted focus-ring " +
        (value ? "text-muted-foreground" : "text-muted-foreground italic")
      }
    >
      <span data-explore="promise" className="min-w-0">
        {value || STORY_PAGE_EDIT_LABELS.addDescription}
      </span>
      <Pencil
        aria-hidden="true"
        className="size-3.5 shrink-0 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </button>
  );
}

/** An off-screen preview never starts a thumbnail request. A failed picture leaves its label. */
function ScenePreview({
  scene,
  picture,
  width = 400,
  className,
}: {
  scene: EntrancePreview;
  picture?: ScenePicture;
  width?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(
    () => typeof IntersectionObserver === "undefined",
  );
  useEffect(() => {
    if (visible || !ref.current || typeof IntersectionObserver === "undefined")
      return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [visible]);
  const face = scene.type ? TYPE_FACES[scene.type] : null;
  const Icon = scene.title === null ? Lock : (face?.icon ?? Presentation);
  return (
    <span
      ref={ref}
      data-slot="explore-scene-preview"
      aria-hidden="true"
      className={
        className ??
        "relative flex aspect-video w-full min-w-0 items-center justify-center overflow-hidden border-b border-border bg-muted"
      }
    >
      <span className="flex min-w-0 flex-col items-center gap-3 px-5 text-center text-muted-foreground">
        <Icon className="size-6" />
        <span className="line-clamp-3 text-body font-medium break-words">
          {scene.title ?? EXPLORE_LABELS.restricted}
        </span>
      </span>
      {visible && scene.title !== null && picture ? (
        <span className="pointer-events-none absolute inset-0 overflow-hidden">
          {picture(scene.key, width)}
        </span>
      ) : null}
    </span>
  );
}

function SceneCard({
  scene,
  picture,
  onOpen,
  edit,
}: {
  scene: OpeningModel["scenes"][number];
  picture?: ScenePicture;
  onOpen(): void;
  edit?: StoryPageEdit;
}) {
  const title = scene.title ?? EXPLORE_LABELS.restricted;
  const face = scene.type ? TYPE_FACES[scene.type] : null;
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const own = edit?.ownScenes.has(scene.key) ?? false;
  if (renaming && edit)
    return (
      <Card
        data-slot="storyline-scene"
        data-scene={scene.key}
        className="min-w-0 gap-0 overflow-hidden py-0"
      >
        <ScenePreview scene={scene} picture={picture} />
        <span className="flex min-w-0 flex-col gap-1 p-4">
          <InlineField
            value={title}
            label={STORY_PAGE_EDIT_LABELS.sceneName(title)}
            slot="scene-name"
            onDone={(next) => {
              setRenaming(false);
              if (next && next !== title) edit.onRenameScene(scene.key, next);
            }}
          />
        </span>
      </Card>
    );
  return (
    <Card
      // The shared hover lift, as on every other clickable card; the open button
      // below drops its own ghost tint so the card, not the button, answers hover.
      interactive
      data-slot="storyline-scene"
      data-scene={scene.key}
      className="relative min-w-0 gap-0 overflow-hidden py-0"
    >
      <Button
        type="button"
        variant="ghost"
        data-explore="scene"
        data-scene={scene.key}
        aria-label={`Open scene: ${title}`}
        onClick={onOpen}
        className="h-auto w-full min-w-0 flex-col items-stretch gap-0 rounded-none p-0 text-left whitespace-normal hover:bg-transparent hover:text-inherit"
      >
        <ScenePreview scene={scene} picture={picture} />
        <span className="flex min-w-0 gap-3 p-4">
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span
              data-explore-title=""
              className="line-clamp-3 text-body font-semibold break-words"
            >
              {title}
            </span>
            <span className="text-caption text-muted-foreground">
              {face?.name ?? EXPLORE_LABELS.restricted}
            </span>
          </span>
          <ArrowRight aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        </span>
      </Button>
      {edit && own ? (
        <>
          <CardMenu
            label={STORY_PAGE_EDIT_LABELS.sceneMenu(title)}
            slot="scene-menu"
            onRename={() => setRenaming(true)}
          >
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              data-explore-edit="delete"
              onSelect={() => setDeleting(true)}
            >
              <Trash2 aria-hidden="true" />
              {STORY_PAGE_EDIT_LABELS.delete}
            </DropdownMenuItem>
          </CardMenu>
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={STORY_PAGE_EDIT_LABELS.deleteSceneTitle(title)}
            description={STORY_PAGE_EDIT_LABELS.deleteSceneWhy}
            confirmLabel={STORY_PAGE_EDIT_LABELS.deleteScene}
            tone="destructive"
            onConfirm={() => {
              setDeleting(false);
              edit.onDeleteScene(scene.key);
            }}
          />
        </>
      ) : null}
    </Card>
  );
}

function RouteCard({
  route,
  picture,
  onOpen,
  edit,
}: {
  route: RouteEntrance;
  picture?: ScenePicture;
  onOpen(): void;
  edit?: StoryPageEdit;
}) {
  const outline = route.outline.filter((title): title is string => !!title);
  const asked = edit?.renameRoute === route.id;
  const [renaming, setRenaming] = useState(asked);
  const [deleting, setDeleting] = useState(false);
  const onRenameShown = edit?.onRenameShown;
  useEffect(() => {
    if (!asked) return;
    setRenaming(true);
    onRenameShown?.();
  }, [asked, onRenameShown]);
  if (renaming && edit)
    return (
      <Card
        data-slot="story-route-card"
        data-route={route.id}
        className="min-w-0 gap-0 overflow-hidden py-0"
      >
        {route.preview ? (
          <ScenePreview scene={route.preview} picture={picture} />
        ) : null}
        <span className="flex min-w-0 flex-col gap-2 p-4">
          <InlineField
            value={route.title}
            label={STORY_PAGE_EDIT_LABELS.routeName(route.title)}
            slot="route-name"
            onDone={(next) => {
              setRenaming(false);
              if (next && next !== route.title)
                edit.onRenameRoute(route.id, next);
            }}
          />
        </span>
      </Card>
    );
  return (
    <Card
      interactive
      data-slot="story-route-card"
      data-route={route.id}
      className="relative min-w-0 gap-0 overflow-hidden py-0"
    >
      <Button
        type="button"
        variant="ghost"
        data-explore="route"
        data-route={route.id}
        aria-label={`${EXPLORE_LABELS.routeCardHelp}: ${route.title}`}
        onClick={onOpen}
        className="h-auto w-full min-w-0 flex-col items-stretch gap-0 rounded-none p-0 text-left whitespace-normal hover:bg-transparent hover:text-inherit"
      >
        {route.preview ? (
          <ScenePreview scene={route.preview} picture={picture} />
        ) : null}
        <span className="flex min-w-0 flex-col gap-2 p-4">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0 text-body font-semibold break-words">
              {route.title}
            </span>
            {route.isDefault ? (
              <Badge variant="secondary">{EXPLORE_LABELS.mainRoute}</Badge>
            ) : null}
          </span>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
            <span>{EXPLORE_LABELS.sceneCount(route.stops)}</span>
            {route.audience ? (
              <span className="inline-flex min-w-0 items-center gap-1.5 break-words">
                <Users aria-hidden="true" className="size-3.5 shrink-0" />
                {route.audience}
              </span>
            ) : null}
          </span>
          {outline.length ? (
            <span className="line-clamp-2 text-caption text-muted-foreground break-words">
              {outline.join(" · ")}
              {route.stops > outline.length ? " · …" : ""}
            </span>
          ) : null}
        </span>
      </Button>
      {edit ? (
        <>
          <CardMenu
            label={STORY_PAGE_EDIT_LABELS.routeMenu(route.title)}
            slot="route-menu"
            onRename={() => setRenaming(true)}
          >
            {route.isDefault ? null : (
              <DropdownMenuItem
                data-explore-edit="make-main"
                onSelect={() => edit.onMainRoute(route.id)}
              >
                <Star aria-hidden="true" />
                {STORY_PAGE_EDIT_LABELS.makeMain}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-destructive focus:text-destructive"
              data-explore-edit="delete"
              disabled={route.isDefault}
              title={
                route.isDefault
                  ? STORY_PAGE_EDIT_LABELS.mainCannotGo
                  : undefined
              }
              onSelect={() => setDeleting(true)}
            >
              <Trash2 aria-hidden="true" />
              {STORY_PAGE_EDIT_LABELS.delete}
            </DropdownMenuItem>
          </CardMenu>
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={STORY_PAGE_EDIT_LABELS.deleteRouteTitle(route.title)}
            description={STORY_PAGE_EDIT_LABELS.deleteRouteWhy}
            confirmLabel={STORY_PAGE_EDIT_LABELS.deleteRoute}
            tone="destructive"
            onConfirm={() => {
              setDeleting(false);
              edit.onDeleteRoute(route.id);
            }}
          />
        </>
      ) : null}
    </Card>
  );
}

export function ExploreOpening({
  model,
  studioHref,
  tab,
  onTab,
  onStart,
  onRoute,
  onScene,
  picture,
  edit,
}: ExploreOpeningProps) {
  const [localTab, setLocalTab] = useState<OpeningTab>("routes");
  const current = tab ?? localTab;
  const main =
    model.routes.find((route) => route.isDefault) ?? model.routes[0] ?? null;
  const choose = (value: string) => {
    const next: OpeningTab = value === "scenes" ? "scenes" : "routes";
    setLocalTab(next);
    onTab?.(next);
  };

  return (
    <div
      data-slot="explore-opening"
      data-state={model.empty ? "empty" : "ready"}
      className="size-full overflow-y-auto overscroll-contain bg-background"
    >
      <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-8 px-4 py-6 sm:px-6 lg:px-8">
        <header
          data-slot="story-header"
          className="grid min-w-0 grid-cols-1 items-center gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]"
        >
          <div className="flex min-w-0 flex-col gap-3">
            <span className="text-eyebrow font-semibold text-muted-foreground">
              {EXPLORE_LABELS.storyEyebrow}
            </span>
            <StoryTitle title={model.title} edit={edit} />
            {edit ? (
              <StoryDescription edit={edit} />
            ) : model.promise ? (
              <p
                data-explore="promise"
                className="max-w-prose text-body text-muted-foreground"
              >
                {model.promise}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-meta text-muted-foreground">
              {model.audience ? (
                <span className="inline-flex items-center gap-2">
                  <Users aria-hidden="true" className="size-4" />
                  {model.audience}
                </span>
              ) : null}
              {/* Owner 2026-11-19: stories carry no per-scene time, so the header counts the
                main route's scenes instead of "about N min". */}
              {model.stops ? (
                <span
                  data-explore="story-length"
                  className="inline-flex items-center gap-2"
                >
                  <Layers aria-hidden="true" className="size-4" />
                  {EXPLORE_LABELS.sceneCount(model.stops)}
                </span>
              ) : null}
            </div>
            {/* In Edit the bar's Page / Map switch opens the map (owner 2026-11-19): no second
              button here. */}
            {!edit && main ? (
              <div className="pt-2">
                <Button
                  type="button"
                  data-explore="start"
                  onClick={() => onStart(main.id)}
                >
                  {EXPLORE_LABELS.start}
                  <ArrowRight aria-hidden="true" />
                </Button>
              </div>
            ) : null}
          </div>
          {model.cover ? (
            <figure
              data-slot="explore-cover"
              data-scene={model.cover.key}
              className="relative m-0 min-w-0 overflow-hidden rounded-lg border border-border bg-muted"
            >
              {edit ? <CoverMenu scenes={model.scenes} edit={edit} /> : null}
              <ScenePreview
                scene={model.cover}
                picture={picture}
                width={640}
                className="relative flex aspect-video w-full min-w-0 items-center justify-center overflow-hidden bg-muted"
              />
              <figcaption className="sr-only">
                {model.cover.title
                  ? EXPLORE_LABELS.coverOf(model.cover.title)
                  : EXPLORE_LABELS.restricted}
              </figcaption>
            </figure>
          ) : null}
        </header>

        {model.empty && !edit ? (
          <StatePanel
            kind="empty"
            title={EXPLORE_LABELS.empty}
            description="A route gives this story its reading order."
            actions={
              studioHref ? (
                <Button asChild variant="outline">
                  <a href={studioHref} data-explore="open-in-studio">
                    {EXPLORE_LABELS.openInStudio}
                  </a>
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Tabs
            value={current}
            onValueChange={choose}
            className="flex min-w-0 flex-col gap-4"
          >
            <TabsList aria-label={model.title} className="self-start">
              <TabsTrigger
                value="routes"
                data-explore="tab-routes"
                className="gap-2"
              >
                {EXPLORE_LABELS.routes}
                <span className="text-caption text-muted-foreground tabular-nums">
                  {model.routes.length}
                </span>
              </TabsTrigger>
              <TabsTrigger
                value="scenes"
                data-explore="tab-scenes"
                className="gap-2"
              >
                {EXPLORE_LABELS.scenes}
                <span className="text-caption text-muted-foreground tabular-nums">
                  {model.scenes.length}
                </span>
              </TabsTrigger>
            </TabsList>
            <TabsContent value="routes" className="mt-0">
              <ul
                aria-label={EXPLORE_LABELS.routes}
                className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3"
              >
                {model.routes.map((route) => (
                  <li key={route.id} className="min-w-0">
                    <RouteCard
                      route={route}
                      picture={picture}
                      onOpen={() => onRoute(route.id)}
                      edit={edit}
                    />
                  </li>
                ))}
                {edit ? (
                  <li className="min-w-0">
                    <AddCard
                      label={STORY_PAGE_EDIT_LABELS.newRoute}
                      help={
                        edit.canAddRoute
                          ? STORY_PAGE_EDIT_LABELS.newRouteHelp
                          : STORY_PAGE_EDIT_LABELS.newRouteNeedsScene
                      }
                      slot="new-route"
                      disabled={!edit.canAddRoute}
                      onAdd={edit.onNewRoute}
                    />
                  </li>
                ) : null}
              </ul>
            </TabsContent>
            <TabsContent value="scenes" className="mt-0">
              <ul
                aria-label={EXPLORE_LABELS.scenes}
                className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3"
              >
                {model.scenes.map((scene) => (
                  <li key={scene.key} className="min-w-0">
                    <SceneCard
                      scene={scene}
                      picture={picture}
                      onOpen={() => onScene(scene.key)}
                      edit={edit}
                    />
                  </li>
                ))}
                {edit ? (
                  <li className="min-w-0">
                    <AddCard
                      label={STORY_PAGE_EDIT_LABELS.addScene}
                      help={STORY_PAGE_EDIT_LABELS.addSceneHelp}
                      slot="add-scene"
                      onAdd={edit.onAddScene}
                    />
                  </li>
                ) : null}
              </ul>
            </TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  );
}
