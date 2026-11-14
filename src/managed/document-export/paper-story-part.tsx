/**
 * DG-296 (criterion 8): a `::scene` or `::section` part on paper shows what the Markdown export
 * writes (`storyPartBlock` of `server/managed/document-flatten.mjs`), so the PDF and the Markdown
 * agree: each readable scene's kind and title and, for a scene of the story read here (keyed by
 * its bare id; a shared section's `<instance>/<id>` lives in another story), its words (a slide's
 * text, an asset scene's explanation, caption, alt text and fallback; never presenter notes,
 * which `digestStory` never reads). The words come from the part's own text, read as this reader
 * reads it (`usePartContent` of the resolver's `part`), and only for scenes the resolver listed
 * `ok`; a scene the reader may not read stays the stage's placeholder card
 * (`ScenePlaceholder`): the author's fallback, no title, no words.
 *
 * The print view provides this through `StoryPartPaperContext`; it lives here, outside the
 * figures' import cycle (DG-219), because it reads parts.
 */
import { useMemo, useRef } from "react";
import { Badge, Text } from "@elabs-ai/components-ui";
import {
  digestStory,
  type StoryDigest,
} from "../../../server/managed/document-flatten.mjs";
import {
  embedDataProps,
  type EmbedEntry,
  type StoryPartScene,
} from "../document-embeds";
import { embedLabel } from "../figures/embed-placeholder";
import { usePartContent } from "../figures/part-content";
import {
  ScenePlaceholder,
  STORY_PART_LABELS as L,
} from "../figures/story-part";

type ReadableScene = Extract<StoryPartScene, { status: "ok" }>;
type SceneWords = StoryDigest["scenes"][number];

/** A paragraph of scene words on paper: as written, line breaks kept. */
function Words({ text, slot }: { text?: string; slot: string }) {
  return text?.trim() ? (
    <Text
      data-slot={slot}
      className="whitespace-pre-line break-words text-foreground"
    >
      {text}
    </Text>
  ) : null;
}

/** One readable scene on paper: its kind, title and, when it is the story's own, its words. */
function PaperScene({
  scene,
  words,
}: {
  scene: ReadableScene;
  words: SceneWords | undefined;
}) {
  const label = L.types[scene.type];
  const title = scene.title.trim() || L.untitled;
  return (
    <div
      role="group"
      aria-label={`${label}. ${title}`}
      data-scene-status="ok"
      data-scene-type={scene.type}
      className="flex min-w-0 flex-col gap-2 rounded-md border bg-card px-3 py-2"
    >
      <Badge variant="outline" className="self-start">
        {label}
      </Badge>
      <Text className="font-medium break-words">{title}</Text>
      <Words slot="story-scene-text" text={words?.text} />
      <Words slot="story-scene-explanation" text={words?.explanation} />
      {words?.caption?.trim() ? (
        <Text className="text-caption break-words text-muted-foreground">
          {`${L.caption}: ${words.caption}`}
        </Text>
      ) : null}
      {words?.alt?.trim() ? (
        <Text className="text-caption break-words text-muted-foreground">
          {`${L.alt}: ${words.alt}`}
        </Text>
      ) : null}
      <Words slot="story-scene-fallback" text={words?.fallback} />
    </div>
  );
}

/**
 * A story part on paper: every scene one below the other, a readable one with its words, an
 * unreadable one the placeholder card. Words are looked up by bare scene id only, and only for a
 * scene the resolver listed `ok` for this reader.
 */
export function PaperStoryPart({ entry }: { entry: EmbedEntry }) {
  const scenes = entry.scenes ?? [];
  const caption = entry.attributes?.caption;
  const target = useRef<HTMLElement>(null);
  const content = usePartContent(entry.part ?? null, target);
  const text = content.status === "ready" ? content.content.text : null;
  const digest = useMemo(
    () => (typeof text === "string" ? digestStory(text) : null),
    [text],
  );
  const wordsOf = (scene: ReadableScene) =>
    digest?.ok === true && !scene.id.includes("/")
      ? digest.scenes.find((candidate) => candidate.id === scene.id)
      : undefined;
  return (
    <figure
      ref={target}
      role="group"
      aria-label={embedLabel(entry)}
      data-slot="document-embed"
      data-state={entry.state}
      data-paper="true"
      {...embedDataProps(entry)}
      data-card={entry.directive === "scene" ? "story-scene" : "story-section"}
      className="m-0 min-w-0"
    >
      {scenes.length ? (
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {scenes.map((scene, index) => (
            <li key={`${index}:${scene.id}`} className="min-w-0">
              {scene.status === "ok" ? (
                <PaperScene scene={scene} words={wordsOf(scene)} />
              ) : (
                <ScenePlaceholder scene={scene} />
              )}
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
