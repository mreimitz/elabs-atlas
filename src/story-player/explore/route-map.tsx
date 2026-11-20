/**
 * DG-360: the reader's visual story map of one route, opened from a route card on the story
 * page. It draws the presenter's story map (read-only, no presenter notes) with this route as
 * the main lane; a scene opens on this route. Its own link (`#story/<id>&route=<id>`) makes
 * refresh and the browser's Back work.
 */
import { Badge, Button } from "@elabs-ai/components-ui";
import { ArrowLeft, ArrowRight, FileDown, Users } from "lucide-react";
import { STORY_PDF_LABELS } from "../export/story-pdf";
import type { StoryManifest } from "../manifest";
import type { PresenterStructure } from "../page/scene-sources";
import {
  StoryMapView,
  type LiveScenePicture,
} from "../present/presenter-story-map";
import { EXPLORE_LABELS, type RouteEntrance } from "./explore-model";
import type { ScenePicture } from "./opening";

export interface ExploreRouteMapProps {
  readonly manifest: StoryManifest;
  readonly route: RouteEntrance;
  readonly picture?: ScenePicture;
  readonly livePicture?: LiveScenePicture;
  readStructure?: (signal?: AbortSignal) => Promise<PresenterStructure | null>;
  onBack(): void;
  onStart(routeId: string): void;
  /** DG-226 (owner decision 2026-11-20): exports this route as a PDF, no question asked. */
  onDownloadPdf?(routeId: string): void;
  onScene(key: string, routeId: string): void;
}

export function ExploreRouteMap({
  manifest,
  route,
  picture,
  livePicture,
  readStructure,
  onBack,
  onStart,
  onDownloadPdf,
  onScene,
}: ExploreRouteMapProps) {
  return (
    <div
      data-slot="explore-route-map"
      data-route={route.id}
      className="flex size-full min-h-0 flex-col bg-background text-foreground"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 py-2 sm:px-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-explore="back-to-story"
          onClick={onBack}
        >
          <ArrowLeft aria-hidden="true" />
          {EXPLORE_LABELS.backToStory}
        </Button>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <h1
            tabIndex={-1}
            className="min-w-0 text-subtitle font-semibold break-words focus-ring"
          >
            {route.title}
          </h1>
          {route.isDefault ? (
            <Badge variant="secondary">{EXPLORE_LABELS.mainRoute}</Badge>
          ) : null}
          <span className="text-meta text-muted-foreground">
            {EXPLORE_LABELS.sceneCount(route.stops)}
          </span>
          {route.audience ? (
            <span className="inline-flex items-center gap-1.5 text-meta text-muted-foreground">
              <Users aria-hidden="true" className="size-4" />
              {route.audience}
            </span>
          ) : null}
        </div>
        {onDownloadPdf ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-explore="download-pdf"
            data-route={route.id}
            aria-label={STORY_PDF_LABELS.downloadRoute(route.title)}
            onClick={() => onDownloadPdf(route.id)}
          >
            <FileDown aria-hidden="true" />
            {STORY_PDF_LABELS.download}
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          data-explore="start"
          onClick={() => onStart(route.id)}
        >
          {EXPLORE_LABELS.startRoute}
          <ArrowRight aria-hidden="true" />
        </Button>
      </header>
      <div className="min-h-0 flex-1">
        <StoryMapView
          slot="explore-route-map-canvas"
          manifest={manifest}
          routeId={route.id}
          scenePicture={picture}
          livePicture={livePicture}
          readStructure={readStructure}
          onOpen={(key) => onScene(key, route.id)}
        />
      </div>
    </div>
  );
}
