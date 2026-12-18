/**
 * DG-224 (amendment 2026-10-31, S23): a story part in a document. `::section` draws the scenes
 * the resolver lists (a section's, or without `section` those on the story's default route) as a
 * grid of thumbnails; `::scene` draws its one scene as a figure. The server decides which scenes
 * a part shows and what this reader may see of each (`server/managed/story-parts.mjs`, through
 * the DG-288 story resolver): a scene the reader may not read arrives as the DG-288 placeholder
 * (`{ id, status, fallback }`) and is drawn with the stage's own placeholder card
 * (`scenePlaceholderCard` in `src/story-player/placeholder-adapter.ts`: the neutral heading
 * and the author's fallback), never with a title or kind of its own.
 *
 * A readable scene's thumbnail comes from `sceneThumbnailSource`, the one place that decides it.
 * Today it is a neutral tile (the scene's kind and title): the thumbnail service (DG-226) does
 * not exist yet, and a hosted slide renderer for a document is not built. DG-226 swaps its
 * picture in there; nothing else here changes.
 *
 * DG-296: on paper the print view supplies its own view of a part through
 * `StoryPartPaperContext` (`story-part-paper.ts`): the live words the Markdown export writes.
 */
import { Badge, Text } from "@elabs-ai/components-ui";
import { createElement, useContext, type ReactElement } from "react";
import {
  scenePlaceholderCard,
  type PlaceholderNode,
} from "../../story-player/placeholder-adapter";
import {
  embedDataProps,
  type EmbedEntry,
  type StoryPartScene,
  type StorySceneType,
} from "../document-embeds";
import { embedLabel } from "./embed-placeholder";
import { StoryPartPaperContext } from "./story-part-paper";

export const STORY_PART_LABELS = {
  types: {
    slide: "Slide",
    diagram: "Diagram",
    illustration: "Illustration",
    chart: "Chart",
    whiteboard: "Whiteboard",
    "document-excerpt": "Document excerpt",
    image: "Image",
    demo: "Demo",
    video: "Video",
  } satisfies Record<StorySceneType, string>,
  noScenes: "This part shows no scenes.",
  untitled: "Untitled scene",
  more: (count: number) =>
    count === 1 ? "1 more scene" : `${count.toLocaleString("en")} more scenes`,
  caption: "Caption",
  alt: "Alt text",
} as const;

const L = STORY_PART_LABELS;

type ReadableScene = Extract<StoryPartScene, { status: "ok" }>;
type PlaceholderScene = Exclude<StoryPartScene, { status: "ok" }>;

/**
 * What a readable scene's thumbnail shows. DG-226: the thumbnail service replaces the `tile`
 * with its picture of the scene (for example `{ kind: "image", src }`) here, and only here.
 */
export type SceneThumbnail = { kind: "tile"; label: string; title: string };
export function sceneThumbnailSource(scene: ReadableScene): SceneThumbnail {
  return {
    kind: "tile",
    label: L.types[scene.type],
    title: scene.title.trim() || L.untitled,
  };
}

/**
 * The document's frame around the stage's placeholder card: layout and colour of the tile, per
 * slot of the card. The card itself (classes, role, accessible name, heading, text) is the
 * stage's `scenePlaceholderCard`; nothing of it is written here.
 */
const PLACEHOLDER_FRAME: Record<PlaceholderNode["slot"], string> = {
  card: "flex aspect-video min-w-0 flex-col justify-center gap-1 rounded-md border bg-muted px-3 py-2",
  title: "font-medium",
  text: "text-caption break-words text-muted-foreground",
};

/** Draws a placeholder card node by node; it knows no placeholder of its own. */
function placeholderElement(
  node: PlaceholderNode,
  rootProps: Record<string, string>,
  key?: number,
): ReactElement {
  return createElement(
    node.tag,
    {
      key,
      className: `${node.className} ${PLACEHOLDER_FRAME[node.slot]}`,
      role: node.role,
      "aria-label": node.label,
      tabIndex: node.tabIndex,
      ...(node.slot === "card" ? rootProps : {}),
    },
    node.text ??
      node.children.map((child, index) =>
        placeholderElement(child, rootProps, index),
      ),
  );
}

/**
 * The DG-288 placeholder of an unreadable scene: the stage's own placeholder card
 * (`src/story-player/placeholder-adapter.ts`), the neutral heading and the author's fallback,
 * nothing of the scene.
 */
export function ScenePlaceholder({ scene }: { scene: PlaceholderScene }) {
  return placeholderElement(scenePlaceholderCard(scene.fallback), {
    "data-scene-status": scene.status,
  });
}

function SceneTile({ scene }: { scene: ReadableScene }) {
  const thumbnail = sceneThumbnailSource(scene);
  return (
    <div
      role="group"
      aria-label={`${thumbnail.label}. ${thumbnail.title}`}
      data-scene-status="ok"
      data-scene-type={scene.type}
      className="flex aspect-video min-w-0 flex-col justify-between gap-2 rounded-md border bg-card px-3 py-2"
    >
      <Badge variant="outline" className="self-start">
        {thumbnail.label}
      </Badge>
      <Text className="line-clamp-3 font-medium break-words">
        {thumbnail.title}
      </Text>
    </div>
  );
}

/** One scene of a part: its thumbnail when readable, else the DG-288 placeholder. */
export function SceneThumbnailView({ scene }: { scene: StoryPartScene }) {
  return scene.status === "ok" ? (
    <SceneTile scene={scene} />
  ) : (
    <ScenePlaceholder scene={scene} />
  );
}

export function StoryPart({ entry }: { entry: EmbedEntry }) {
  const Paper = useContext(StoryPartPaperContext);
  if (Paper) return <Paper entry={entry} />;
  const scenes = entry.scenes ?? [];
  const caption = entry.attributes?.caption;
  const shared = {
    role: "group",
    "aria-label": embedLabel(entry),
    "data-slot": "document-embed",
    "data-state": entry.state,
    ...embedDataProps(entry),
  } as const;
  if (entry.directive === "scene") {
    const scene = scenes[0];
    return (
      <figure {...shared} data-card="story-scene" className="m-0 min-w-0">
        {scene ? (
          <SceneThumbnailView scene={scene} />
        ) : (
          <Text className="text-caption text-muted-foreground">
            {L.noScenes}
          </Text>
        )}
        {caption ? (
          <figcaption className="mt-2 text-caption text-muted-foreground">
            {caption}
          </figcaption>
        ) : null}
      </figure>
    );
  }
  return (
    <figure {...shared} data-card="story-section" className="m-0 min-w-0">
      {scenes.length ? (
        <ol className="m-0 grid list-none grid-cols-2 gap-3 p-0 sm:grid-cols-3">
          {scenes.map((scene, index) => (
            <li key={`${index}:${scene.id}`} className="min-w-0">
              <SceneThumbnailView scene={scene} />
            </li>
          ))}
        </ol>
      ) : (
        <Text className="text-caption text-muted-foreground">{L.noScenes}</Text>
      )}
      {entry.moreScenes ? (
        <Text className="mt-2 text-caption text-muted-foreground">
          {L.more(entry.moreScenes)}
        </Text>
      ) : null}
      {caption ? (
        <figcaption className="mt-2 text-caption text-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  );
}
