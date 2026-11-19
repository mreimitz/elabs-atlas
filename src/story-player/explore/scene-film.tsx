/**
 * DG-361: the story page's scene cards under the map. "This route" lists the chosen route's
 * scenes in reading order; "All scenes" lists every scene of the story. Each card shows its
 * place and type, which routes it is on (route marks with a text alternative), its optional
 * detours and whether it was read in this tab. Pointing at or focusing a card shows it in the
 * preview stage.
 */
import type { ReactNode } from "react";
import {
  Button,
  Card,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@elabs-ai/components-ui";
import { Check, CornerDownRight, Map as MapIcon } from "lucide-react";
import type { SceneKey } from "../manifest";
import {
  EXPLORE_LABELS,
  type OpeningModel,
  type RouteEntrance,
  type StorylineScene,
} from "./explore-model";
import type { OpeningTab } from "./explore-session";
import {
  ROUTE_PAGE_LABELS,
  routeMark,
  routeSummary,
  type RouteMapModel,
} from "./route-map-model";
import { ScenePreview, TYPE_FACES, type ScenePicture } from "./scene-preview";

const pad = (n: number) => String(n).padStart(2, "0");

export interface SceneFilmProps {
  readonly model: OpeningModel;
  readonly map: RouteMapModel;
  readonly route: RouteEntrance;
  readonly tab: OpeningTab;
  onTab(tab: OpeningTab): void;
  readonly visited: ReadonlySet<SceneKey>;
  /** Scenes an Explore detour reaches. */
  readonly detourTargets: ReadonlySet<SceneKey>;
  readonly picture?: ScenePicture;
  /** `routeId` null: the scene opens on its own. */
  onOpen(key: SceneKey, routeId: string | null): void;
  onPreview(key: SceneKey | null): void;
  /** DG-360's visual story map of the chosen route. */
  onRouteMap(routeId: string): void;
  /** Replaces the All scenes grid (Edit keeps its menus there until the edit flow moves). */
  readonly allScenes?: ReactNode;
}

function FilmCard({
  scene,
  number,
  marks,
  onRoutes,
  seen,
  detourOnly,
  picture,
  onOpen,
  onPreview,
}: {
  scene: StorylineScene;
  number: number;
  marks: readonly { mark: string; on: boolean; title: string }[];
  onRoutes: readonly string[];
  seen: boolean;
  detourOnly: boolean;
  picture?: ScenePicture;
  onOpen(): void;
  onPreview(key: SceneKey | null): void;
}) {
  const title = scene.title ?? EXPLORE_LABELS.restricted;
  const face = scene.type ? TYPE_FACES[scene.type] : null;
  const detours =
    scene.title === null
      ? []
      : scene.branches.filter((b) => b.meaning === "explore");
  const where = onRoutes.length
    ? ROUTE_PAGE_LABELS.onRoutes(onRoutes.join(", "))
    : detourOnly
      ? ROUTE_PAGE_LABELS.detourOnly
      : null;
  return (
    <Card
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
        data-visited={seen ? "" : undefined}
        aria-label={[
          `Open scene ${number}: ${title}.`,
          where ? `${where}.` : null,
          seen ? `${ROUTE_PAGE_LABELS.seenBadge}.` : null,
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={onOpen}
        onMouseEnter={() => onPreview(scene.key)}
        onMouseLeave={() => onPreview(null)}
        onFocus={() => onPreview(scene.key)}
        onBlur={() => onPreview(null)}
        className="h-auto w-full min-w-0 flex-col items-stretch gap-0 rounded-none p-0 text-left font-normal whitespace-normal hover:bg-transparent hover:text-inherit"
      >
        <ScenePreview scene={scene} picture={picture} />
        <span className="flex min-w-0 flex-col gap-1.5 p-3">
          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className="truncate font-mono text-caption text-muted-foreground tabular-nums">
              {pad(number)} · {face?.name ?? EXPLORE_LABELS.restricted}
            </span>
            <span aria-hidden="true" className="flex shrink-0 gap-0.5">
              {marks.map((m) => (
                <span
                  key={m.mark}
                  title={m.title}
                  className={
                    "grid size-4 place-items-center rounded-sm font-mono text-[0.625rem] leading-none font-semibold " +
                    (m.on
                      ? "bg-foreground text-background"
                      : "border border-border text-muted-foreground")
                  }
                >
                  {m.mark}
                </span>
              ))}
            </span>
          </span>
          <span
            data-explore-title=""
            className="line-clamp-2 text-body font-semibold break-words"
          >
            {title}
          </span>
          {detours.slice(0, 2).map((d) => (
            <span
              key={d.id}
              className="inline-flex min-w-0 items-center gap-1 text-caption text-muted-foreground"
            >
              <CornerDownRight aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">
                {ROUTE_PAGE_LABELS.detour(d.label)}
              </span>
            </span>
          ))}
          {seen ? (
            <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
              <Check aria-hidden="true" className="size-3" />
              {ROUTE_PAGE_LABELS.seenBadge}
            </span>
          ) : null}
        </span>
      </Button>
    </Card>
  );
}

export function SceneFilm({
  model,
  map,
  route,
  tab,
  onTab,
  visited,
  detourTargets,
  picture,
  onOpen,
  onPreview,
  onRouteMap,
  allScenes,
}: SceneFilmProps) {
  const membership = map.routes.map((line) => ({
    line,
    keys: new Set(
      model.routes.find((r) => r.id === line.id)?.scenes.map((s) => s.key),
    ),
  }));
  const onRoute = new Set(route.scenes.map((s) => s.key));
  const line = map.routes.find((l) => l.id === route.id);
  const card = (
    scene: StorylineScene,
    number: number,
    routeId: string | null,
  ) => (
    <li key={scene.key} className="min-w-0">
      <FilmCard
        scene={scene}
        number={number}
        marks={membership.map(({ line, keys }, i) => ({
          mark: routeMark(i),
          on: keys.has(scene.key),
          title: line.title,
        }))}
        onRoutes={membership
          .filter(({ keys }) => keys.has(scene.key))
          .map(({ line }) => line.title)}
        seen={visited.has(scene.key)}
        detourOnly={detourTargets.has(scene.key)}
        picture={picture}
        onOpen={() => onOpen(scene.key, routeId)}
        onPreview={onPreview}
      />
    </li>
  );
  const grid =
    "m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(12.25rem,1fr))] gap-4 p-0";
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => onTab(value === "scenes" ? "scenes" : "routes")}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-subtitle font-semibold break-words">
            {tab === "scenes"
              ? ROUTE_PAGE_LABELS.allScenes
              : ROUTE_PAGE_LABELS.inOrder(route.title)}
          </h2>
          <p className="text-caption text-muted-foreground">
            {tab === "scenes"
              ? ROUTE_PAGE_LABELS.allScenesHelp
              : [
                  EXPLORE_LABELS.sceneCount(route.stops),
                  line ? routeSummary(line, map) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === "routes" ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-explore="route"
              data-route={route.id}
              onClick={() => onRouteMap(route.id)}
            >
              <MapIcon aria-hidden="true" />
              {ROUTE_PAGE_LABELS.routeStoryMap}
            </Button>
          ) : null}
          <TabsList aria-label={model.title}>
            <TabsTrigger value="routes" data-explore="tab-routes">
              {ROUTE_PAGE_LABELS.thisRoute}
            </TabsTrigger>
            <TabsTrigger
              value="scenes"
              data-explore="tab-scenes"
              className="gap-2"
            >
              {ROUTE_PAGE_LABELS.allScenes}
              <span className="text-caption text-muted-foreground tabular-nums">
                {model.scenes.length}
              </span>
            </TabsTrigger>
          </TabsList>
        </div>
      </div>
      <TabsContent value="routes" className="mt-0">
        <ul
          aria-label={ROUTE_PAGE_LABELS.inOrder(route.title)}
          className={grid}
        >
          {route.scenes.map((scene, i) => card(scene, i + 1, route.id))}
        </ul>
      </TabsContent>
      <TabsContent value="scenes" className="mt-0">
        {allScenes ?? (
          <ul aria-label={ROUTE_PAGE_LABELS.allScenes} className={grid}>
            {model.scenes.map((scene, i) =>
              card(scene, i + 1, onRoute.has(scene.key) ? route.id : null),
            )}
          </ul>
        )}
      </TabsContent>
    </Tabs>
  );
}
