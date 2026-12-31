/**
 * A story's slides over the text the page holds, drawn with the template it names. Loaded lazily
 * by `markdown-document-workspace.tsx`: the slide renderer pulls the brand token stylesheet, which
 * only a story's page needs.
 */
import { Button, StatePanel } from "@elabs-ai/components-ui";
import { ArrowLeft } from "lucide-react";
import { useCallback, useMemo } from "react";
import { managedClient } from "./store";
import { slideAssetFinder } from "./story-slide-assets";
import type { DocumentReferences } from "./document-embeds";
import { useConvertedCharts } from "./converted-charts";
import type { DrawSlideEmbeds } from "../story-player/page/scene-sources";
import { drawResolvedSlideEmbeds } from "./hosted-slide-embeds";
import { usePageTheme } from "./figures/render-figure";
import { StoryPageEditor } from "./story-page-edit";
import { HostedStudio } from "./story-studio-extensions";
import { studioSceneThumbnail } from "./studio-scene-thumbnail";
import { storyEditorActions } from "../story-editor/store";
import { SlidesPane } from "../story-editor/slides-pane";
import { StoryStudio } from "../story-studio/story-studio";
import { studioActions, useStudioState } from "../story-studio/studio-store";
import { useStoryTemplate } from "../story-editor/template-load";
import { managedDocumentId } from "../state/managed-path";
import type { ValidationSources } from "../story-editor/validation-model";

export interface StorySlidesLabels {
  readonly loading: string;
  readonly withoutTemplate: string;
}

export const STORY_SLIDES_LABELS = {
  backToMap: "Back to the story map",
} as const;

export default function StorySlides({
  path,
  text,
  onSourceEdit,
  editable,
  phone,
  saved,
  onRevealLine,
  labels,
  studio = false,
  page = false,
  thumbnails = null,
  references = null,
}: {
  path: string;
  references?: DocumentReferences | null;
  text: string;
  onSourceEdit: (text: string) => void;
  editable: boolean;
  phone: boolean;
  /** The head revision's diagnostics and saved text, for the Validation tab (DG-225 D4). */
  saved: ValidationSources["saved"];
  /** Reveals a source line when the source shows beside the slides. */
  onRevealLine?: (line: number) => void;
  labels: StorySlidesLabels;
  /** DG-293: the result layout shows the story studio (the "Story map" view) instead. */
  studio?: boolean;
  /** DG-360: the result layout shows the editable story page (the "Story page" view) instead. */
  page?: boolean;
  /** The document and head revision whose scene pictures the map's cards show (none: sketches). */
  thumbnails?: { documentId: string; revisionId: string } | null;
}) {
  const thumbnailDocument = thumbnails?.documentId ?? null;
  const thumbnailRevision = thumbnails?.revisionId ?? null;
  const extensions = useMemo(
    () =>
      thumbnailDocument && thumbnailRevision
        ? studioSceneThumbnail(thumbnailDocument, thumbnailRevision)
        : undefined,
    [thumbnailDocument, thumbnailRevision],
  );
  const theme = usePageTheme();
  // DG-557: the converted charts of the text a reader of a publication is shown.
  const converted = useConvertedCharts();
  const drawEmbeds = useCallback<DrawSlideEmbeds>(
    (slides, signal, contentTheme) =>
      drawResolvedSlideEmbeds(
        slides,
        references,
        signal,
        contentTheme,
        undefined,
        theme,
        false,
        converted,
      ),
    [references, theme, converted],
  );
  // DG-365: the Insert menu offers the person's pictures and diagrams by name.
  const findAssets = useMemo(() => slideAssetFinder(managedClient()), []);
  const template = useStoryTemplate(text);
  const { returnTo } = useStudioState(path);
  const storyId = managedDocumentId(path);
  if (page && storyId && editable)
    return (
      <StoryPageEditor
        path={path}
        storyId={storyId}
        text={text}
        onSourceEdit={onSourceEdit}
        template={template}
        thumbnails={thumbnails}
        phone={phone}
      />
    );
  // The studio needs no template to draw: it draws the story's structure, not its slides. The
  // template only adds what it knows (a new slide's layouts, a slide's empty required areas).
  if (studio && storyId)
    return (
      <HostedStudio
        path={path}
        storyId={storyId}
        text={text}
        onSourceEdit={onSourceEdit}
        editable={editable}
        phone={phone}
        template={template}
        thumbnails={thumbnails}
      />
    );
  if (studio)
    return (
      <StoryStudio
        path={path}
        text={text}
        onSourceEdit={onSourceEdit}
        editable={editable}
        phone={phone}
        extensions={extensions}
      />
    );
  const slides =
    template.status !== "ready" ? (
      <StatePanel
        kind={template.status === "loading" ? "loading" : "error"}
        title={
          template.status === "loading"
            ? labels.loading
            : template.status === "none"
              ? labels.withoutTemplate
              : template.message
        }
      />
    ) : (
      <SlidesPane
        path={path}
        source={text}
        onSourceEdit={onSourceEdit}
        template={template.template}
        editable={editable}
        saved={saved}
        onRevealLine={onRevealLine}
        phone={phone}
        drawEmbeds={drawEmbeds}
        findAssets={findAssets}
      />
    );
  // Opened from the studio: a way back to the same card, selection and camera (gate 2), also
  // while the template loads or when it cannot.
  if (!returnTo) return slides;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div
        data-slot="studio-return"
        className="flex items-center border-b px-2 py-1"
      >
        <Button
          size="sm"
          variant="ghost"
          data-slot="studio-return-button"
          onClick={() => {
            studioActions.returned(path);
            storyEditorActions.setSurface("map");
          }}
        >
          <ArrowLeft aria-hidden="true" />
          {STORY_SLIDES_LABELS.backToMap}
        </Button>
      </div>
      <div className="min-h-0 flex-1">{slides}</div>
    </div>
  );
}
