/** The story's reading entry: complete route sequences, previews and optional scenes. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Badge, Button, Card, StatePanel } from "@elabs-ai/components-ui";
import {
  ArrowRight,
  Clock3,
  FileText,
  GitBranch,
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
  type OpeningModel,
  type StorylineScene,
} from "./explore-model";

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
  readonly selectedRoute?: string | null;
  onSelectRoute?(routeId: string): void;
  onStart(routeId?: string): void;
  onSection(key: SceneKey): void;
  onScene?(key: SceneKey, routeId?: string): void;
  onBranch?(from: SceneKey, edgeId: string, routeId?: string): void;
  readonly picture?: ScenePicture;
}

/** An off-screen preview never starts a thumbnail request. A failed picture leaves its label. */
function ScenePreview({
  scene,
  picture,
}: {
  scene: StorylineScene;
  picture?: ScenePicture;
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
      className="relative flex aspect-video w-full min-w-0 items-center justify-center overflow-hidden border-b border-border bg-muted"
    >
      <span className="flex min-w-0 flex-col items-center gap-3 px-5 text-center text-muted-foreground">
        <Icon className="size-6" />
        <span className="line-clamp-3 text-body font-medium break-words">
          {scene.title ?? EXPLORE_LABELS.restricted}
        </span>
      </span>
      {visible && scene.title !== null && picture ? (
        <span className="pointer-events-none absolute inset-0 overflow-hidden">
          {picture(scene.key, 400)}
        </span>
      ) : null}
    </span>
  );
}

function SceneCard({
  scene,
  number,
  picture,
  onOpen,
  onBranch,
}: {
  scene: StorylineScene;
  number?: number;
  picture?: ScenePicture;
  onOpen(): void;
  onBranch(branch: StorylineScene["branches"][number]): void;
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
        aria-label={`Open scene${number ? ` ${number}` : ""}: ${title}`}
        onClick={onOpen}
        className="h-auto w-full min-w-0 flex-col items-stretch gap-0 rounded-none p-0 text-left whitespace-normal hover:bg-transparent hover:text-inherit"
      >
        <ScenePreview scene={scene} picture={picture} />
        <span className="flex min-w-0 gap-3 p-4">
          {number ? (
            <span className="shrink-0 text-body font-semibold text-muted-foreground tabular-nums">
              {number}
            </span>
          ) : null}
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
            {scene.sectionTitle ? (
              <span className="text-caption font-normal text-muted-foreground break-words">
                {EXPLORE_LABELS.section}: {scene.sectionTitle}
              </span>
            ) : null}
          </span>
          <ArrowRight aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        </span>
      </Button>
      {scene.branches.length ? (
        <div
          data-slot="storyline-branches"
          className="flex flex-col items-start gap-1 border-t border-border px-3 py-2"
        >
          <span className="px-1 text-caption text-muted-foreground">
            Related paths
          </span>
          {scene.branches.map((branch, index) => (
            <Button
              key={`${branch.key}:${index}`}
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onBranch(branch)}
              className="h-auto max-w-full justify-start py-2 text-left whitespace-normal"
            >
              <GitBranch aria-hidden="true" className="size-4 shrink-0" />
              <span className="min-w-0 break-words">
                {branch.meaning === "explore" ? "Explore: " : "Go to: "}
                {branch.label}
              </span>
            </Button>
          ))}
        </div>
      ) : null}
    </Card>
  );
}

export function ExploreOpening({
  model,
  studioHref,
  selectedRoute,
  onSelectRoute,
  onStart,
  onSection,
  onScene,
  onBranch,
  picture,
}: ExploreOpeningProps) {
  const [localRoute, setLocalRoute] = useState<string | null>(null);
  const route =
    model.routes.find(
      (candidate) => candidate.id === (selectedRoute ?? localRoute),
    ) ??
    model.routes.find((candidate) => candidate.isDefault) ??
    model.routes[0];
  const routeKeys = new Set(route?.scenes.map((scene) => scene.key) ?? []);
  const other = model.scenes.filter((scene) => !routeKeys.has(scene.key));
  const open = (key: SceneKey) =>
    onScene ? onScene(key, route?.id) : onSection(key);
  const choose = (id: string) => {
    setLocalRoute(id);
    onSelectRoute?.(id);
  };

  return (
    <div
      data-slot="explore-opening"
      data-state={model.empty ? "empty" : "ready"}
      className="size-full overflow-y-auto overscroll-contain bg-background"
    >
      <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
        <header className="flex min-w-0 flex-col gap-3">
          <span className="text-eyebrow font-semibold text-muted-foreground">
            {EXPLORE_LABELS.overview}
          </span>
          <h1
            tabIndex={-1}
            className="text-title font-semibold break-words focus-ring"
          >
            {model.title}
          </h1>
          {model.promise ? (
            <p className="max-w-prose text-body text-muted-foreground">
              {model.promise}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-meta text-muted-foreground">
            {route?.audience ? (
              <span className="inline-flex items-center gap-2">
                <Users aria-hidden="true" className="size-4" />
                {route.audience}
              </span>
            ) : null}
            {route?.minutes ? (
              <span className="inline-flex items-center gap-2">
                <Clock3 aria-hidden="true" className="size-4" />
                {aboutMinutes(route.minutes)}
              </span>
            ) : null}
          </div>
        </header>

        {model.routes.length > 1 ? (
          <div
            role="group"
            aria-label={EXPLORE_LABELS.routes}
            className="flex min-w-0 flex-wrap gap-2"
          >
            {model.routes.map((candidate) => (
              <Button
                key={candidate.id}
                type="button"
                variant={candidate.id === route?.id ? "secondary" : "outline"}
                data-explore="route"
                data-route={candidate.id}
                aria-pressed={candidate.id === route?.id}
                onClick={() => choose(candidate.id)}
                className="h-auto max-w-full py-2 whitespace-normal"
              >
                <span className="min-w-0 break-words">{candidate.title}</span>
                <span className="shrink-0 text-caption">{candidate.stops}</span>
              </Button>
            ))}
          </div>
        ) : null}

        {route ? (
          <section
            aria-label={route.title}
            className="flex min-w-0 flex-col gap-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-subtitle font-semibold break-words">
                    {route.title}
                  </h2>
                  {route.isDefault ? (
                    <Badge variant="secondary">
                      {EXPLORE_LABELS.mainRoute}
                    </Badge>
                  ) : null}
                </div>
                <p className="text-meta text-muted-foreground">
                  {EXPLORE_LABELS.sceneCount(route.stops)} · Choose a scene to
                  read, or start this route.
                </p>
              </div>
              <Button
                type="button"
                data-explore="start"
                onClick={() => onStart(route.id)}
              >
                {EXPLORE_LABELS.start}
                <ArrowRight aria-hidden="true" />
              </Button>
            </div>
            <ol
              aria-label="Scenes on this route"
              className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3"
            >
              {route.scenes.map((scene, index) => (
                <li key={`${scene.key}:${index}`} className="min-w-0">
                  <SceneCard
                    scene={scene}
                    number={index + 1}
                    picture={picture}
                    onOpen={() => open(scene.key)}
                    onBranch={(branch) =>
                      onBranch
                        ? onBranch(scene.key, branch.id, route?.id)
                        : open(branch.key)
                    }
                  />
                </li>
              ))}
            </ol>
          </section>
        ) : (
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
        )}

        {other.length ? (
          <section
            aria-label={EXPLORE_LABELS.otherScenes}
            className="flex min-w-0 flex-col gap-4 border-t border-border pt-5"
          >
            <div className="flex flex-col gap-1">
              <h2 className="text-subtitle font-semibold">
                {EXPLORE_LABELS.otherScenes}
              </h2>
              <p className="text-meta text-muted-foreground">
                Optional details and scenes outside this route. Open any scene
                to explore it.
              </p>
            </div>
            <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3">
              {other.map((scene) => (
                <li key={scene.key} className="min-w-0">
                  <SceneCard
                    scene={scene}
                    picture={picture}
                    onOpen={() => open(scene.key)}
                    onBranch={(branch) =>
                      onBranch
                        ? onBranch(scene.key, branch.id, route?.id)
                        : open(branch.key)
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
