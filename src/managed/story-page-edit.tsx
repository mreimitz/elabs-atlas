/**
 * DG-360 (owner decision 2026-11-19, "On the story page"): the story page in Edit. The same
 * `ExploreOpening` the reader sees, drawn from the text this page holds rather than a saved
 * revision, with its `edit` callbacks turned into story operations. Every change goes through the
 * studio's `apply`, so it lands on the same undo stack as the story map's and a refusal says why.
 *
 * What the page changes: the title (front matter, and the story's name in the library) and
 * description (front matter), routes (new, rename, make
 * main, delete; the main route cannot be deleted) and the story's own scenes (add a slide,
 * rename, delete). Stops, links, sections and other scene kinds stay on the story map.
 */
import { useCallback, useMemo, useState } from "react";
import { parsePresentation } from "../../server/managed/story-source.mjs";
import type { Story } from "../../server/managed/story-envelope.mjs";
import type { AnyStoryOperation } from "../spec/story-ops/dispatch";
import { storyEditorActions } from "../story-editor/store";
import type { StoryTemplateState } from "../story-editor/template-load";
import { openingModel } from "../story-player/explore/explore-model";
import { routeMapModel } from "../story-player/explore/route-map-model";
import {
  ExploreOpening,
  type ScenePicture,
  type StoryPageEdit,
} from "../story-player/explore/opening";
import type {
  ManifestConnection,
  ManifestScene,
  ManifestSection,
  StoryManifest,
} from "../story-player/manifest";
import { hostedScenePicture } from "../story-player/page/scene-picture";
import { followMainLine } from "../story-studio/map-drop";
import { freshId, readStudio } from "../story-studio/studio-model";
import { studioActions } from "../story-studio/studio-store";
import { studioRefusedToast } from "../story-studio/studio-toast";
import { managedPath } from "../state/managed-path";
import {
  managedEditing,
  useManagedEditing,
} from "./editing/use-managed-editing";
import { applyManagedDocumentRename } from "./rename-effects";
import { managedClient, managedNavActions } from "./store";
import { renameStoryInLibrary } from "./story-library-title";
import {
  chooserLayouts,
  readsSources,
  useHeadManifest,
} from "./story-studio-extensions";
import { liveScenePicture, useLiveSlides } from "./studio-scene-render";

export const STORY_PAGE_LABELS = {
  newRouteTitle: "New route",
  newSlideTitle: "New slide",
  rename: "Rename the story",
  libraryRenameFailed:
    "The story's name in the library could not be changed; rename it there.",
  describe: "Change the description",
  undescribe: "Remove the description",
  cover: "Change the cover",
  addRoute: "Add a route",
  renameRoute: "Rename a route",
  mainRoute: "Make a route main",
  deleteRoute: "Delete a route",
  addScene: "Add a scene",
  renameScene: "Rename a scene",
  deleteScene: "Delete a scene",
} as const;

/** A string front-matter value, or null. */
function frontString(data: unknown, key: string): string | null {
  if (!data || typeof data !== "object") return null;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === "string" && value.trim() ? value : null;
}

/**
 * The page's manifest, from the compiled text: the story's own scenes and sections are readable;
 * a shared section shows as the head revision's session read it (what this person may see), or
 * as a placeholder while that read is missing.
 */
export function editManifest(
  storyId: string,
  title: string,
  story: Story | null,
  slideNames: ReadonlyMap<string, string>,
  parent: Readonly<Record<string, string>>,
  head: StoryManifest | null,
): StoryManifest {
  const scenes: ManifestScene[] = [];
  const sections: ManifestSection[] = [];
  const connections: ManifestConnection[] = [];
  const linked = new Set<string>();
  for (const scene of story?.scenes ?? []) {
    if (!scene.id) continue;
    scenes.push({
      id: scene.id,
      status: "ok",
      type: scene.type,
      title: scene.title ?? slideNames.get(scene.id) ?? scene.id,
      capabilities: [],
      documentId: storyId,
      revisionId: "",
    });
  }
  for (const section of story?.sections ?? []) {
    if (!section.id) continue;
    if (section.kind === "linked") {
      linked.add(section.id);
      const read = head?.sections.find((entry) => entry.id === section.id);
      sections.push(
        read ?? {
          id: section.id,
          status: "restricted",
          fallback: section.title ?? "",
        },
      );
      continue;
    }
    sections.push({
      id: section.id,
      status: "ok",
      title: section.title ?? section.id,
      parent: parent[section.id] ?? null,
      scenes: section.scenes,
      details: section.details,
      complete: null,
      documentId: storyId,
      revisionId: "",
    });
  }
  // What sits inside a shared section comes from the head's read: instance keys are prefixed.
  const inside = (key: string) =>
    [...linked].some((id) => key.startsWith(`${id}/`));
  if (head) {
    scenes.push(...head.scenes.filter((scene) => inside(scene.id)));
    sections.push(...head.sections.filter((section) => inside(section.id)));
    connections.push(
      ...head.connections.filter((connection) => inside(connection.from)),
    );
  }
  for (const connection of story?.connections ?? [])
    if (connection.id && connection.from && connection.to)
      connections.push({
        id: connection.id,
        from: connection.from,
        to: connection.to,
        meaning: connection.meaning ?? "continue",
        label: connection.label ?? "",
      });
  return {
    story: storyId,
    title,
    resolvedAt: "",
    scenes,
    sections,
    routes: (story?.routes ?? []).flatMap((route) =>
      route.id
        ? [
            {
              id: route.id,
              title: route.title ?? "",
              default: route.id === story?.defaultRoute,
              stops: route.stops,
            },
          ]
        : [],
    ),
    connections,
    diagnostics: [],
  };
}

/** The scenes the story holds itself (not a shared section's): the page may rename or delete them. */
function ownKeys(story: Story | null): Set<string> {
  return new Set(
    (story?.scenes ?? []).flatMap((scene) => (scene.id ? [scene.id] : [])),
  );
}

export function StoryPageEditor({
  path,
  storyId,
  text,
  onSourceEdit,
  template,
  thumbnails,
}: {
  path: string;
  storyId: string;
  text: string;
  onSourceEdit: (text: string) => void;
  template: StoryTemplateState;
  thumbnails: { documentId: string; revisionId: string } | null;
}) {
  const studio = useMemo(() => readStudio(text), [text]);
  const front = useMemo(
    () => parsePresentation(text).frontMatter?.data ?? null,
    [text],
  );
  const documentTitle = useManagedEditing((s) =>
    s.documentId !== null && managedPath(s.documentId) === path
      ? (s.loaded?.document.title ?? null)
      : null,
  );
  const documentId = useManagedEditing((s) =>
    s.documentId !== null && managedPath(s.documentId) === path
      ? s.documentId
      : null,
  );
  const head = useManagedEditing((s) =>
    s.documentId !== null && managedPath(s.documentId) === path
      ? (s.loaded?.head.id ?? null)
      : null,
  );
  // The map's rule (owner report 2026-11-19: a diagram card stayed blank here): read the head's
  // manifest for a linked section and for any scene that is not a slide, whose figure part
  // (document and revision) only the manifest names.
  const wanted = useMemo(() => readsSources(text), [text]);
  const { manifest: headManifest } = useHeadManifest(storyId, head, wanted);
  const title = frontString(front, "title") ?? documentTitle ?? "";
  const description = frontString(front, "description");
  const cover = frontString(front, "cover");
  const manifest = useMemo(
    () =>
      editManifest(
        storyId,
        title,
        studio.story,
        studio.slideNames,
        studio.parent,
        headManifest,
      ),
    [storyId, title, studio, headManifest],
  );
  const info = useMemo(
    () => ({
        ...(description ? { promise: description } : {}),
        ...(cover ? { cover } : {}),
        routes: Object.fromEntries(
          (studio.story?.routes ?? []).flatMap((route) =>
            route.id && route.audience
              ? [[route.id, { audience: route.audience }]]
              : [],
          ),
        ),
      }),
    [description, cover, studio],
  );
  const model = useMemo(() => openingModel(manifest, info), [manifest, info]);
  // DG-361: every route as a line over shared columns, as the reader sees it.
  const lines = useMemo(() => routeMapModel(manifest, info), [manifest, info]);

  // Pictures: slides and figures drawn live from this text, else the head's thumbnail.
  const liveSlides = useLiveSlides(text, template);
  const picture = useMemo<ScenePicture>(() => {
    const fallback = thumbnails
      ? hostedScenePicture(thumbnails.documentId, thumbnails.revisionId)
      : undefined;
    const byId = new Map(
      (studio.story?.scenes ?? []).flatMap((scene) =>
        scene.id ? [[scene.id, scene] as const] : [],
      ),
    );
    return (key, width) => {
      const scene = byId.get(key);
      return (
        (scene ? liveScenePicture(scene, liveSlides, headManifest) : null) ??
        fallback?.(key, width) ??
        null
      );
    };
  }, [thumbnails, studio, liveSlides, headManifest]);

  const refuse = useCallback(
    (message: string) =>
      studioRefusedToast(
        { path, announce: (said) => studioActions.announce(path, said) },
        message,
      ),
    [path],
  );
  const apply = useCallback(
    (operations: AnyStoryOperation[], label: string): boolean => {
      const result = studioActions.apply(
        path,
        text,
        operations,
        label,
        onSourceEdit,
      );
      if (!result.ok) refuse(result.message);
      return result.ok;
    },
    [path, text, onSourceEdit, refuse],
  );

  const [renameRoute, setRenameRoute] = useState<string | null>(null);
  const contract =
    template.status === "ready" ? template.template.contract : null;
  const main = studio.route;
  const openMap = useCallback(() => storyEditorActions.setSurface("map"), []);

  const edit = useMemo<StoryPageEdit>(
    () => ({
      description,
      onTitle: (next) => {
        if (
          !apply(
            [{ op: "setFrontmatter", set: { title: next } }],
            STORY_PAGE_LABELS.rename,
          )
        )
          return;
        // Owner decision 2026-11-19: the library shows the same name as the page.
        if (documentId && next.trim() && next.trim() !== documentTitle)
          void renameStoryInLibrary(
            {
              client: managedClient(),
              settle: () => managedEditing().settle(),
              applied: applyManagedDocumentRename,
              refresh: () => managedNavActions.refreshAll(),
            },
            documentId,
            next,
          ).then((renamed) => {
            if (!renamed) refuse(STORY_PAGE_LABELS.libraryRenameFailed);
          });
      },
      onDescription: (next) =>
        apply(
          [
            next
              ? { op: "setFrontmatter", set: { description: next } }
              : { op: "setFrontmatter", unset: ["description"] },
          ],
          next ? STORY_PAGE_LABELS.describe : STORY_PAGE_LABELS.undescribe,
        ),
      cover,
      onCover: (next) =>
        apply(
          [
            next
              ? { op: "setFrontmatter", set: { cover: next } }
              : { op: "setFrontmatter", unset: ["cover"] },
          ],
          STORY_PAGE_LABELS.cover,
        ),
      canAddRoute: Boolean(main?.stops.length),
      onNewRoute: () => {
        const first = main?.stops[0];
        if (!first) return;
        const id = freshId(text, "rt-");
        if (
          apply(
            [
              {
                op: "createRoute",
                id,
                title: STORY_PAGE_LABELS.newRouteTitle,
                stops: [first],
              },
            ],
            STORY_PAGE_LABELS.addRoute,
          )
        )
          setRenameRoute(id);
      },
      onRenameRoute: (route, next) =>
        apply(
          [{ op: "renameRoute", route, title: next }],
          STORY_PAGE_LABELS.renameRoute,
        ),
      onMainRoute: (route) =>
        apply([{ op: "setDefaultRoute", route }], STORY_PAGE_LABELS.mainRoute),
      onDeleteRoute: (route) =>
        apply([{ op: "deleteRoute", route }], STORY_PAGE_LABELS.deleteRoute),
      onAddScene: () => {
        // A slide in the layout a new slide of this story kind takes, as the chooser starts on.
        const layout = chooserLayouts(contract, text)[0];
        const id = freshId(text, "s-");
        const after = main?.stops[main.stops.length - 1] ?? null;
        apply(
          followMainLine(text, [
            {
              op: "insertScene",
              after,
              scene: {
                kind: "slide",
                id,
                layout: layout?.name ?? "title-content",
                ...(layout?.titleRegion === null
                  ? {}
                  : { title: STORY_PAGE_LABELS.newSlideTitle }),
                ...(layout?.titleRegion
                  ? { titleSlot: layout.titleRegion }
                  : {}),
              },
            },
          ]),
          STORY_PAGE_LABELS.addScene,
        );
      },
      ownScenes: ownKeys(studio.story),
      onRenameScene: (id, next) =>
        apply(
          [{ op: "renameScene", id, title: next }],
          STORY_PAGE_LABELS.renameScene,
        ),
      onDeleteScene: (id) =>
        apply(
          followMainLine(text, [{ op: "removeScene", id }]),
          STORY_PAGE_LABELS.deleteScene,
        ),
      renameRoute,
      onRenameShown: () => setRenameRoute(null),
    }),
    [
      description,
      cover,
      apply,
      refuse,
      documentId,
      documentTitle,
      main,
      text,
      contract,
      studio,
      renameRoute,
    ],
  );

  return (
    <ExploreOpening
      model={model}
      map={lines}
      picture={picture}
      edit={edit}
      onStart={openMap}
      onRoute={openMap}
      onScene={(key) => {
        // The scene's card on the map, selected and brought into view.
        studioActions.select(path, key, "focus");
        openMap();
      }}
    />
  );
}
