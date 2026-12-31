/**
 * DG-552: one sample alone on the page, drawn in a design draft as it would be once published:
 * the page the render service photographs or prints when a design's owner asks the server for
 * the draft's pictures (`#design-picture/<draft>&design=<id>&sample=<id>&theme=light|dark`,
 * `src/routes/use-hash.ts`). It reads the draft's preview, the one thing about the draft the job's
 * render grant opens, and then only what the sample needs, through the same paths the browser's
 * preview and the exports use:
 *
 * - a story: its print page (`story-print.tsx`), every slide of it drawn in the draft's design,
 *   in the theme the address names;
 * - a document: its print layout (`print-document.tsx`) in the draft's document design, on light
 *   paper whatever the address names, as a document print always is;
 * - a diagram or illustration: the figure renderer's picture under the draft's theme.
 *
 * The service waits for the render signal (`render-signal.ts`) and takes every
 * `[data-render-page]`. A sample that has changed since the preview named it fails, so a picture
 * never shows a version other than the one the server asked for.
 */
import { useEffect, useMemo, useState } from "react";
import type { DesignPictureAddress } from "../routes/use-hash";
import { convertedChartMap } from "../managed/converted-charts";
import type {
  ConvertedChart,
  DesignDraftPreview,
  DesignPreviewDesign,
  DesignPreviewSample,
} from "../managed/guards";
import type { EffectiveTheme } from "../spec/theme-resolution.mjs";
import type { TemplateManifest } from "../../server/managed/story-template.mjs";
import type { ManagedClient } from "../managed/client";
import { managedClient } from "../managed/store";
import {
  drawDarkSlideEmbeds,
  drawPrintedSlideEmbeds,
} from "../managed/hosted-slide-embeds";
import { figureRenderer, renderFigure } from "../managed/figures/render-figure";
import { themeArtwork, type Figure } from "../managed/figures/figure-renderer";
import { coverLogoSetting } from "../managed/document-export/designs/zones";
import { printDesignOf } from "../managed/document-export/load-print-design";
import type { StoryManifest } from "../story-player/manifest";
import { fetchStoryManifest } from "../story-player/page/manifest-client";
import {
  createHostedSceneSources,
  type SceneSources,
} from "../story-player/page/scene-sources";
import { printSources } from "../story-player/print/print-route";
import {
  clearRenderState,
  renderErrorCode,
  setRenderState,
} from "../story-player/print/render-signal";
import { StoryPrint } from "../story-player/print/story-print";

export const DESIGN_PICTURE_LABELS = {
  missing: "The design draft no longer shows this sample.",
  changed: "The sample changed while it was being drawn. Try again.",
  noPage: "The document has no page.",
  failed: "The sample could not be drawn.",
} as const;

/** The most pages a picture holds (the render service's own limit). */
export const DESIGN_PICTURE_PAGES = 30;

type PreviewClient = Pick<ManagedClient, "getDesignDraftPreview">;

/** The design, sample and theme the address names in the draft's preview; null: any missing. */
export function pictureOf(
  preview: DesignDraftPreview,
  address: Pick<DesignPictureAddress, "design" | "sample">,
): {
  design: DesignPreviewDesign;
  sample: DesignPreviewSample;
  theme: EffectiveTheme;
} | null {
  const design = preview.designs.find(
    (entry) => entry.documentId === address.design,
  );
  const sample = design?.samples.find(
    (entry) => entry.documentId === address.sample,
  );
  const theme = preview.themes.find((entry) => entry.id === design?.theme);
  return design && sample && theme
    ? { design, sample, theme: theme.theme }
    : null;
}

type Load =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "story"; manifest: StoryManifest; sources: SceneSources }
  | { kind: "figure"; figure: Figure; title: string }
  /** Drawn outside React, on the print layout's own surface. */
  | { kind: "document" };

const messageOf = (error: unknown) =>
  error instanceof Error && error.message
    ? error.message
    : DESIGN_PICTURE_LABELS.failed;

/** The text of the version the preview named, with the converted charts it places (DG-557). */
async function sampleText(
  client: Pick<ManagedClient, "getPublicationSnapshot" | "getRevision">,
  { documentId, publicationId, revisionId }: DesignPreviewSample,
  signal: AbortSignal,
): Promise<{ text: string; charts?: ConvertedChart[] | undefined }> {
  const read = publicationId
    ? (await client.getPublicationSnapshot(publicationId, signal)).snapshot.root
    : await client.getRevision(documentId, revisionId, signal);
  return { text: read.yaml, charts: read.convertedCharts };
}

export function DesignPictureRoute({
  address,
  client = managedClient(),
}: {
  readonly address: DesignPictureAddress;
  readonly client?: PreviewClient &
    Pick<
      ManagedClient,
      | "getPublicationSnapshot"
      | "getRevision"
      | "documentReferences"
      | "publicationReferences"
    >;
}) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  useEffect(() => {
    const abort = new AbortController();
    const { signal } = abort;
    let cleanup = () => {};
    setRenderState("loading");
    void (async () => {
      try {
        const picked = pictureOf(
          await client.getDesignDraftPreview(address.draft, signal),
          address,
        );
        signal.throwIfAborted();
        if (!picked) throw new Error(DESIGN_PICTURE_LABELS.missing);
        const { design, sample, theme } = picked;
        if (sample.kind === "story") {
          if (!design.contract) throw new Error(DESIGN_PICTURE_LABELS.missing);
          const view = sample.publicationId
            ? {}
            : { view: "revision-live" as const };
          const manifest = await fetchStoryManifest(sample.documentId, {
            signal,
            ...view,
          });
          if (
            sample.publicationId
              ? manifest.publicationId !== sample.publicationId
              : manifest.revisionId !== sample.revisionId
          )
            throw new Error(DESIGN_PICTURE_LABELS.changed);
          const sources = createHostedSceneSources({
            client: managedClient(),
            drawEmbeds:
              address.theme === "dark"
                ? drawDarkSlideEmbeds
                : drawPrintedSlideEmbeds,
            print: true,
            ...view,
            design: {
              name: design.name,
              manifest: design.manifest as unknown as TemplateManifest,
              contract: design.contract,
              theme,
            },
          });
          await sources.prepare(manifest, signal);
          if (!signal.aborted) setLoad({ kind: "story", manifest, sources });
          return;
        }
        if (sample.kind === "doc") {
          const [
            { text, charts },
            references,
            { layoutPrintDocument },
            images,
          ] = await Promise.all([
            sampleText(client, sample, signal),
            sample.publicationId
              ? client.publicationReferences(
                  sample.publicationId,
                  "live",
                  signal,
                )
              : client.documentReferences(
                  sample.documentId,
                  sample.revisionId,
                  "live",
                  signal,
                ),
            import("../managed/document-export/print-document"),
            import("../managed/document-asset-images-extension"),
          ]);
          const layout = await layoutPrintDocument({
            text,
            name: sample.title,
            references,
            convertedCharts: convertedChartMap(charts),
            images: images.assetSourceOf(references),
            design: printDesignOf(
              design.name,
              {
                manifest: design.manifest,
                logo: coverLogoSetting(design.manifest),
              },
              theme,
            ),
            signal,
          });
          cleanup = layout.cleanup;
          if (signal.aborted) return;
          if (!layout.pages.length)
            throw new Error(DESIGN_PICTURE_LABELS.noPage);
          layout.stand();
          layout.pages.slice(0, DESIGN_PICTURE_PAGES).forEach((page, index) =>
            Object.assign(page.dataset, {
              renderPage: String(index),
              scene: "document",
              renderKind: "slide",
            }),
          );
          setLoad({ kind: "document" });
          setRenderState("ready");
          return;
        }
        const figure = await renderFigure(
          {
            part: {
              documentId: sample.documentId,
              revisionId: sample.revisionId,
              publicationId: sample.publicationId,
            },
            lens: "technical",
            theme: address.theme,
            contentTheme: theme,
            artwork: themeArtwork(theme),
          },
          signal,
        );
        if (signal.aborted) return;
        cleanup = figureRenderer().hold(figure);
        setLoad({ kind: "figure", figure, title: sample.title });
      } catch (error) {
        if (signal.aborted) return;
        // The page shows the reason; the render signal carries only a short code.
        setRenderState("failed", renderErrorCode(error));
        setLoad({ kind: "failed", message: messageOf(error) });
      }
    })();
    return () => {
      abort.abort();
      clearRenderState();
      cleanup();
    };
    // The route is keyed by its address, and the client is one for the page's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sources = useMemo(
    () =>
      load.kind === "story" ? printSources(load.sources, address.theme) : null,
    [load, address.theme],
  );

  if (load.kind === "story" && sources)
    return (
      <StoryPrint
        manifest={load.manifest}
        sources={sources}
        render
        scheme={address.theme}
      />
    );
  if (load.kind === "figure") return <FigurePage {...load} />;
  return (
    <main data-slot="design-picture" data-state={load.kind}>
      {load.kind === "failed" ? (
        <p role="alert" className="p-8 text-sm text-foreground">
          {load.message}
        </p>
      ) : null}
    </main>
  );
}

/** A diagram's picture as the one page, its page size its own for the PDF. */
function FigurePage({ figure, title }: { figure: Figure; title: string }) {
  return (
    <main data-slot="design-picture" data-state="figure">
      <style>{`@page { size: ${figure.width}px ${figure.height}px; margin: 0; }
html, body { margin: 0; }`}</style>
      <section
        data-render-page="0"
        data-scene="figure"
        data-render-kind="slide"
      >
        <img
          src={figure.url}
          alt={title}
          width={figure.width}
          height={figure.height}
          className="block h-auto w-full"
          onLoad={() => setRenderState("ready")}
          onError={() => {
            setRenderState("failed", "failed");
          }}
        />
      </section>
    </main>
  );
}
