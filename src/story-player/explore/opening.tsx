/**
 * DG-360: the story page. A header with the story's title, promise, audience, length and its
 * cover picture; then two tabs. Routes: one card per route, opening that route's visual story
 * map. Scenes: every scene, each opening on its own (no route steps, only Back to story). A
 * restricted scene shows neither its title nor a picture.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  StatePanel,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@elabs-ai/components-ui";
import {
  ArrowRight,
  Clock3,
  FileText,
  Image as ImageIcon,
  Lock,
  MonitorPlay,
  Presentation,
  Shapes,
  Users,
  Video,
  Workflow,
} from "lucide-react";
import type { SceneKey, SceneType } from "../manifest";
import {
  EXPLORE_LABELS,
  aboutMinutes,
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
}: {
  scene: OpeningModel["scenes"][number];
  picture?: ScenePicture;
  onOpen(): void;
}) {
  const title = scene.title ?? EXPLORE_LABELS.restricted;
  const face = scene.type ? TYPE_FACES[scene.type] : null;
  return (
    <Card
      // The shared hover lift, as on every other clickable card; the open button
      // below drops its own ghost tint so the card, not the button, answers hover.
      interactive
      data-slot="storyline-scene"
      data-scene={scene.key}
      className="min-w-0 gap-0 overflow-hidden py-0"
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
    </Card>
  );
}

function RouteCard({
  route,
  picture,
  onOpen,
}: {
  route: RouteEntrance;
  picture?: ScenePicture;
  onOpen(): void;
}) {
  const outline = route.outline.filter((title): title is string => !!title);
  return (
    <Card
      interactive
      data-slot="story-route-card"
      data-route={route.id}
      className="min-w-0 gap-0 overflow-hidden py-0"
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
            {route.minutes ? (
              <span className="inline-flex items-center gap-1.5">
                <Clock3 aria-hidden="true" className="size-3.5" />
                {aboutMinutes(route.minutes)}
              </span>
            ) : null}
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
            <h1
              tabIndex={-1}
              className="text-title font-semibold break-words focus-ring"
            >
              {model.title}
            </h1>
            {model.promise ? (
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
              {model.minutes ? (
                <span className="inline-flex items-center gap-2">
                  <Clock3 aria-hidden="true" className="size-4" />
                  {aboutMinutes(model.minutes)}
                </span>
              ) : null}
            </div>
            {main ? (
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
              className="m-0 min-w-0 overflow-hidden rounded-lg border border-border bg-muted"
            >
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

        {model.empty ? (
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
              <TabsTrigger value="routes" data-explore="tab-routes">
                {EXPLORE_LABELS.routes}
                <span className="text-caption text-muted-foreground tabular-nums">
                  {model.routes.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="scenes" data-explore="tab-scenes">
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
                    />
                  </li>
                ))}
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
                    />
                  </li>
                ))}
              </ul>
            </TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  );
}
