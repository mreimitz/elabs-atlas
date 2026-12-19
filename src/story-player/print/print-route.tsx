/**
 * DG-226: the app route of the story's print page,
 * `#story/<uuid>[&route=<id>]&print-pdf[&render][&draft][&scene=<key>]`
 * (`src/routes/use-hash.ts`). Hosted only. It reads the story's session manifest (DG-288; with
 * `&draft`, DG-227, the head revision's, view `revision-live`) and the envelope entries the
 * scenes need (`scene-sources.ts`, as the story route does), then mounts the print view (`story-print.tsx`) with the app's adapter registry in render mode.
 *
 * States: reading (the shared loading panel, `renderState` `loading`), failed (the shared error
 * panel with Retry, `renderState` `failed` with a short code, `renderErrorCode`), drawn (the print view says ready).
 * Leaving the route removes the render state, so no other route inherits it.
 */
import { createElement, useEffect, useMemo, useState } from "react";
import { Button, StatePanel } from "@elabs-ai/components-ui";
import type { Route } from "../../routes/use-hash";
import { managedClient } from "../../managed/store";
import { drawPrintedSlideEmbeds } from "../../managed/hosted-slide-embeds";
import type { StoryManifest } from "../manifest";
import { createAdapterRegistry } from "../page/adapter-registry";
import { fetchStoryManifest } from "../page/manifest-client";
import {
  createHostedSceneSources,
  type SceneSources,
} from "../page/scene-sources";
import {
  figureRenderer,
  figureStory,
  renderFigure,
} from "../../managed/figures/render-figure";
import {
  PAPER_DENSITY,
  themeArtwork,
  type FigureTheme,
} from "../../managed/figures/figure-renderer";
import { frameLogNotes } from "../../managed/figures/frame-note";
import { printFigure } from "./print-figure";
import {
  clearRenderState,
  noteFigureStyles,
  renderErrorCode,
  setRenderState,
} from "./render-signal";
import {
  accessLostDetail,
  STORY_PRINT_LABELS,
  StoryPrint,
  type PrintSources,
} from "./story-print";

export interface StoryPrintRouteProps {
  readonly route: Extract<Route, { kind: "story" }>;
}

type Load =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; manifest: StoryManifest; sources: SceneSources };

/**
 * The print view's sources: the hosted slide reader and the app's adapters, drawn without motion;
 * `scheme` is what the view draws its sheets in (paper: light).
 */
export function printSources(
  sources: SceneSources,
  scheme: FigureTheme = "light",
): PrintSources {
  const adapters = createAdapterRegistry({
    sources,
    // A static fallback never mounts a canvas, so no providers are needed around one.
    providers: (children) => createElement("div", null, children),
    // Nothing on a printed page can continue a demo or move a canvas story.
    signals: { continue: () => {} },
    slideMode: "render",
    // The printed page is outside the player: a draft says so on the paper.
    showRevisionBanner: true,
  });
  return {
    slide: (scene, signal) => sources.slide(scene, signal),
    adapterFor: (scene) => adapters(scene),
    // A diagram's or illustration's picture, drawn as the presenter's story map draws it, and
    // its steps (owner report 2026-11-25: such a scene printed its title and one sentence).
    figure: async (scene, signal) => {
      const printed = await printFigure(
        scene,
        sources.entry(scene).lens === "visual" ? "visual" : "technical",
        {
          // DG-476: a style frame on the page is drawn at paper density (300 dpi).
          render: (request, abort) =>
            renderFigure({ ...request, density: PAPER_DENSITY }, abort),
          story: (part, abort) => figureStory(part, abort),
          hold: (figure) => figureRenderer().hold(figure),
          artwork: async (asked, abort) =>
            themeArtwork((await sources.canvas(asked, abort)).contentTheme),
          theme: scheme,
        },
        signal,
      );
      // DG-476: a frame that failed or came out over the budget is logged by the render service.
      if (printed && scene.documentId)
        noteFigureStyles(frameLogNotes(scene.documentId, printed.frames));
      return printed;
    },
    // DG-558: a chart's sheet holds every step of its walkthrough; DG-539: a whiteboard's
    // holds the whole board and its steps' words.
    drawing: async (scene, signal) =>
      scene.type === "chart"
        ? (await import("./print-chart")).printChart(
            await sources.canvas(scene, signal),
            scheme,
          )
        : scene.type === "whiteboard"
          ? (await import("./print-whiteboard")).printWhiteboard(
              await sources.canvas(scene, signal),
            )
          : null,
  };
}

export function StoryPrintRoute({ route }: StoryPrintRouteProps) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => clearRenderState, []);

  useEffect(() => {
    const abort = new AbortController();
    setLoad({ kind: "loading" });
    setRenderState("loading");
    void (async () => {
      try {
        const manifest = await fetchStoryManifest(route.id, {
          signal: abort.signal,
          ...(route.draft ? { view: "revision-live" as const } : {}),
        });
        // DG-575: what is placed on a slide prints as the player shows it, read in the same view.
        const sources = createHostedSceneSources({
          client: managedClient(),
          drawEmbeds: drawPrintedSlideEmbeds,
          print: true,
          ...(route.draft ? { view: "revision-live" as const } : {}),
        });
        await sources.prepare(manifest, abort.signal);
        if (!abort.signal.aborted)
          setLoad({ kind: "ready", manifest, sources });
      } catch (error) {
        if (abort.signal.aborted) return;
        // The panel shows the reason to the reader; the render signal carries only a short
        // code, never the server's message (`renderErrorCode`).
        setRenderState("failed", renderErrorCode(error));
        setLoad({
          kind: "failed",
          message:
            accessLostDetail(error) ??
            (error instanceof Error && error.message
              ? error.message
              : STORY_PRINT_LABELS.failed),
        });
      }
    })();
    return () => abort.abort();
  }, [route.id, route.draft, attempt]);

  const sources = useMemo(
    () => (load.kind === "ready" ? printSources(load.sources) : null),
    [load],
  );

  if (load.kind === "ready" && sources)
    return (
      <StoryPrint
        key={attempt}
        manifest={load.manifest}
        sources={sources}
        render={route.render === true}
        {...(route.scene === undefined ? {} : { scene: route.scene })}
        {...(route.route === undefined ? {} : { route: route.route })}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  return (
    <div
      data-slot="story-print"
      data-state={load.kind}
      className="grid min-h-dvh w-full place-items-center bg-background p-6 text-foreground"
    >
      {load.kind === "loading" ? (
        <StatePanel
          kind="loading"
          title={STORY_PRINT_LABELS.preparing}
          className="w-full max-w-lg"
        />
      ) : (
        <StatePanel
          kind="error"
          title={STORY_PRINT_LABELS.failed}
          description={load.kind === "failed" ? load.message : undefined}
          className="w-full max-w-lg"
          actions={
            <Button onClick={() => setAttempt((n) => n + 1)}>
              {STORY_PRINT_LABELS.retry}
            </Button>
          }
        />
      )}
    </div>
  );
}
