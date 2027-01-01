/**
 * DG-537: the preview of a placed asset by kind, from the asset's own read routes (loaded with the
 * first tile that needs it). The caller's `ContentTools` hold the request limit, the theme and the
 * object URLs.
 *
 * - diagram, illustration: the figure a document embeds, drawn once as a picture.
 * - chart: the chart sheet as printed, drawn once per shape of tile as a picture.
 * - document: its first text at once, then its first Atlas picture in the place kept for it.
 * - image: its linked picture.
 * - story, single scene: the scene's sketch from the story's text at once, then the render
 *   service's picture; without that service the sketch stays.
 * - every other kind, and a source with nothing to draw: the typed card.
 *
 * An approved placement (`tools.approved`) shows the same from the source's current publication:
 * its sealed text, and for a scene the picture the render service draws of that publication.
 */
import {
  markdownCardImages,
  markdownExcerptLines,
} from "../../explorer/card-preview-text";
import { thumbnailPath } from "../../history/story-thumbnails";
import { storyScene } from "../../home/asset-cover-model";
import type { ManagedClient } from "../../managed/client";
import type { Chart } from "../../spec/chart-source.mjs";
import {
  snapshotCatalog,
  snapshotComponentFiles,
} from "../../managed/component-files";
import { assetUrlFor, type AssetSource } from "../../managed/document-assets";
import { workspaceImageDrawing } from "../../managed/document-asset-images-extension";
import type { FigureSource } from "../../managed/figures/figure-renderer";
import { linkedImage, pictureAddress } from "../../managed/image-asset-page";
import { createLimiter } from "../../managed/use-managed-compiled";
import { publishedSource, type HostedSource } from "./tile-hosted-source";
import {
  GONE,
  type ContentTools,
  type TileContent,
  type TileTheme,
} from "./tile-loader";
import { shapeAspect, type TileBody } from "./tile-model";

/** The part of the client the previews read with. */
export type TileClient = Pick<
  ManagedClient,
  | "getRevision"
  | "getRevisionSnapshot"
  | "revisionImages"
  | "publicationImages"
  | "documentReferences"
  | "publicationReferences"
  | "getPublishedDocument"
  | "readChartRows"
  | "getPublicationSnapshot"
>;

/** The drawing code (`tile-draw.tsx`), loaded on the first diagram or chart. */
export interface TileDrawing {
  /** The diagram as a picture, or null for one with nothing to draw. */
  diagram(
    source: FigureSource,
    theme: TileTheme,
    signal: AbortSignal,
  ): Promise<Blob | null>;
  /**
   * The chart as a picture; null for a text that holds none; a `note` for one whose rows are
   * not loaded (DG-593), said on the tile. A chart that reads a table comes with its rows.
   */
  chart(
    source: string | Chart,
    theme: TileTheme,
    signal: AbortSignal,
    /** The width of its place for one unit of its height. */
    aspect: number,
  ): Promise<Blob | { readonly note: string } | null>;
}

export interface TileContentDeps {
  readonly client: TileClient;
  readonly drawing: () => Promise<TileDrawing>;
}

const CARD: TileContent = { body: { kind: "card" } };
/** How much of a document's text a tile may show. */
const EXCERPT_CHARS = 1_200;
/** The width a scene's picture is asked for. */
const SCENE_WIDTH = 640;
/** The render service draws two pictures at a time; more would fill the board's request limit. */
const sceneLimiter = createLimiter(2);

/** The status an answer failed with, from the client or from a picture's own route. */
const statusOf = (error: unknown) =>
  (error as { status?: unknown } | null)?.status;

/** What was read with each source: a story and its placed scenes ask for it once. */
type Reads<T> = WeakMap<HostedSource, Promise<T>>;
const texts: Reads<string> = new WeakMap();
const approvals: Reads<HostedSource> = new WeakMap();

async function readOnce<T>(
  reads: Reads<T>,
  source: HostedSource,
  signal: AbortSignal,
  ask: () => Promise<T>,
): Promise<T> {
  // Another tile's request may have ended because that tile left: then this one asks itself.
  for (let other = reads.get(source); other;) {
    const answer = await other.catch(() => null);
    signal.throwIfAborted();
    if (answer !== null) return answer;
    const next = reads.get(source);
    other = next === other ? undefined : next;
  }
  const own = ask();
  reads.set(source, own);
  return own;
}

async function sourceText(
  source: HostedSource,
  tools: ContentTools,
  client: TileClient,
): Promise<string> {
  if (source.snapshot) return source.snapshot.root.yaml;
  return readOnce(texts, source, tools.signal, async () => {
    const revision = await tools.request(() =>
      client.getRevision(source.asset, source.revisionId, tools.signal),
    );
    return revision.yaml;
  });
}

/** A source in its approved version, with the title it was approved under. */
const approvedSource = (
  source: HostedSource,
  tools: ContentTools,
  client: TileClient,
): Promise<HostedSource> =>
  readOnce(approvals, source, tools.signal, async () =>
    publishedSource(
      source.asset,
      await tools.request(() =>
        client.getPublishedDocument(source.asset, tools.signal),
      ),
    ),
  );

export async function hostedTileContent(
  source: HostedSource,
  part: string | null,
  tools: ContentTools,
  deps: TileContentDeps,
): Promise<TileContent | typeof GONE> {
  if (!tools.approved && !source.publicationId)
    return contentOf(source, part, tools, deps);
  // What is read from a publication keeps that publication's title, in a live placement too: the
  // source's own title changes before the next content is there, or when that never comes. Who
  // reads only the published version has it as the source already.
  const published = source.publicationId
    ? source
    : await approvedSource(source, tools, deps.client);
  tools.signal.throwIfAborted();
  const { title } = published;
  const show: ContentTools["show"] = (body, scene) =>
    tools.show(body, scene, title);
  const content = await contentOf(published, part, { ...tools, show }, deps);
  return content === GONE ? GONE : { ...content, title };
}

async function contentOf(
  source: HostedSource,
  part: string | null,
  tools: ContentTools,
  { client, drawing }: TileContentDeps,
): Promise<TileContent | typeof GONE> {
  const { signal } = tools;
  const text = () => sourceText(source, tools, client);

  /** A drawn picture, drawn again from what is held when the theme changes. */
  const drawn = async (
    draw: (by: ContentTools) => ReturnType<TileDrawing["chart"]>,
  ): Promise<TileContent> => {
    const body = async (by: ContentTools): Promise<TileBody> => {
      const blob = await draw(by);
      if (!blob) return { kind: "card" };
      if (typeof blob === "object" && "note" in blob)
        return { kind: "excerpt", text: blob.note };
      return { kind: "picture", picture: await by.hold(blob) };
    };
    return { body: await body(tools), redraw: body };
  };

  switch (source.kind) {
    case "diagram": {
      const snapshot =
        source.snapshot ??
        (await tools.request(() =>
          client.getRevisionSnapshot(source.asset, source.revisionId, signal),
        ));
      const figure: FigureSource = {
        yaml: snapshot.root.yaml,
        files: snapshotComponentFiles(snapshot),
        catalog: snapshotCatalog(snapshot),
      };
      const { diagram } = await drawing();
      return drawn((by) => diagram(figure, by.theme, by.signal));
    }
    case "chart": {
      const yaml = await text();
      const draw = async (what: string | Chart) => {
        const { chart } = await drawing();
        return drawn((by) =>
          chart(what, by.theme, by.signal, shapeAspect(by.shape)),
        );
      };
      // DG-593: a chart that reads a table names `data.table`; only such a text loads the reader
      // of rows.
      if (!yaml.includes("table")) return draw(yaml);
      const rows = await import("../../managed/charts/chart-rows");
      if (!rows.readsTable(yaml)) return draw(yaml);
      const shown = await tools.request(() =>
        rows.loadShownChart(
          {
            documentId: source.asset,
            revisionId: source.revisionId,
            publicationId: source.publicationId,
            text: yaml,
          },
          { signal, client },
        ),
      );
      if (shown.status !== "chart")
        return {
          body: { kind: "excerpt", text: rows.chartRowsWords(shown) },
          live: true,
          retryable: rows.canRetry(shown),
        };
      const note = rows.tileNote(shown);
      return {
        ...(await draw(shown.chart)),
        live: true,
        ...(note ? { note } : {}),
      };
    }
    case "image": {
      const images = await tools.request(() =>
        source.publicationId
          ? client.publicationImages(source.publicationId, signal)
          : client.revisionImages(source.asset, source.revisionId, signal),
      );
      const image = linkedImage(images);
      const address =
        image &&
        pictureAddress(
          source.publicationId
            ? { kind: "publication", publicationId: source.publicationId }
            : {
                kind: "revision",
                documentId: source.asset,
                revisionId: source.revisionId,
              },
          image,
        );
      return address
        ? {
            body: {
              kind: "picture",
              picture: await tools.fetchPicture(address),
            },
          }
        : CARD;
    }
    case "doc":
      return documentContent(source, await text(), tools, client);
    case "story":
      return storyContent(source, part, await text(), tools);
    default:
      return CARD;
  }
}

async function documentContent(
  source: HostedSource,
  markdown: string,
  tools: ContentTools,
  client: TileClient,
): Promise<TileContent> {
  const lines = markdownExcerptLines(markdown, {
    title: source.title,
    max: EXCERPT_CHARS,
  });
  const { text } = lines;
  const image = markdownCardImages(markdown)[0];
  if (!image) return text ? { body: { kind: "excerpt", ...lines } } : CARD;
  tools.show({ kind: "excerpt", ...lines, picture: null });
  try {
    const { signal } = tools;
    let address: string | null = null;
    if (image.kind === "asset") {
      const from: AssetSource = source.publicationId
        ? { kind: "publication", publicationId: source.publicationId }
        : { kind: "document", revisionId: source.revisionId };
      address = assetUrlFor(from, image.assetId);
    } else {
      const { images } = await tools.request(() =>
        source.publicationId
          ? client.publicationReferences(
              source.publicationId,
              tools.approved ? "approved" : "live",
              signal,
            )
          : client.documentReferences(
              source.asset,
              source.revisionId,
              "live",
              signal,
            ),
      );
      const drawing = workspaceImageDrawing(
        images?.find((entry) => entry.reference === image.reference),
        image.alt,
      );
      if (drawing && "src" in drawing) address = drawing.src;
    }
    if (address)
      return {
        body: {
          kind: "excerpt",
          ...lines,
          picture: await tools.fetchPicture(address),
        },
      };
  } catch (error) {
    // The text is there: a picture that does not come keeps its grey block.
    if (tools.signal.aborted) throw error;
  }
  return {
    body: { kind: "excerpt", ...lines, picture: null },
    partial: true,
  };
}

async function storyContent(
  source: HostedSource,
  part: string | null,
  text: string,
  tools: ContentTools,
): Promise<TileContent | typeof GONE> {
  const face = storyScene(text, part);
  const known = face === "gone" ? null : face;
  const scene = part && known ? known.title : null;
  const sketch: TileBody = known
    ? { kind: "scene", title: known.title, preview: known.preview }
    : { kind: "card" };
  if (known) tools.show(sketch, scene);
  const sceneId = known?.sceneId ?? part;
  if (!sceneId) return CARD;
  try {
    const picture = await sceneLimiter.run(
      () =>
        tools.fetchPicture(
          thumbnailPath({
            documentId: source.asset,
            // Only an author may name a revision. The published version is the story's current
            // publication, the one this source was read as.
            revisionId: source.publicationId ? undefined : source.revisionId,
            scene: sceneId,
            width: SCENE_WIDTH,
          }),
        ),
      tools.signal,
    );
    return { body: { kind: "picture", picture }, scene };
  } catch (error) {
    if (tools.signal.aborted) throw error;
    // A scene neither the story's own text nor the render service knows is gone; without the
    // service (503) the sketch, or the card of a scene from a linked section, stays.
    if (face === "gone" && statusOf(error) === 404) return GONE;
    return { body: sketch, scene };
  }
}
