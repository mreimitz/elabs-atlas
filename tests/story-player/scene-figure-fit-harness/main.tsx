/**
 * DG-411 fix round 1 harness: the story board's scene frames (`.sb-frame` around the real
 * `ScenePreview`) holding diagram scenes drawn by the real `presenterScenePicture` figure path,
 * over a stand-in figure renderer whose pictures are tall, wide and sheet-shaped SVGs. Used by
 * scripts/tests/scene-figure-fit-browser.mjs to prove a figure fits whole inside its frame.
 *
 * Query: `theme=dark`. Hook: `document.documentElement.dataset.harness === "ready"` once every
 * picture is drawn.
 */
import { createRoot } from "react-dom/client";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import "../../../src/story-player/explore/story-board.css";
import { harnessTheme } from "../../harness-theme";
import { createFigureRenderer } from "../../../src/managed/figures/figure-renderer";
import { replaceFigureRenderer } from "../../../src/managed/figures/render-figure";
import { presenterScenePicture } from "../../../src/managed/studio-scene-render";
import { ScenePreview } from "../../../src/story-player/explore/scene-preview";
import type { ReadableScene } from "../../../src/story-player/manifest";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

/** Each picture's size: a portrait sheet, a wide strip, and a 4:3 sheet with its header. */
const SHAPES: Record<string, [number, number]> = {
  tall: [600, 1000],
  wide: [1600, 500],
  sheet: [1200, 900],
};

function svgOf(width: number, height: number): string {
  // A header band at the very top and a node at the very bottom: cropping cuts one of them.
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<rect width="${width}" height="${height * 0.12}" fill="#1f2937"/>`,
    `<rect x="${width * 0.3}" y="${height * 0.8}" width="${width * 0.4}" height="${height * 0.2}" fill="#2563eb"/>`,
    "</svg>",
  ].join("");
}

replaceFigureRenderer(
  createFigureRenderer({
    load: async () => ({ yaml: "", files: {}, catalog: {} }) as never,
    draw: async (_source, request) => {
      const [width, height] = SHAPES[request.part.documentId] ?? [800, 450];
      return { svg: svgOf(width, height), width, height };
    },
    theme: () => "light",
    createUrl: (svg) =>
      URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })),
    revokeUrl: (url) => URL.revokeObjectURL(url),
  }),
);

const figure = presenterScenePicture(undefined);
const scene = (shape: string): ReadableScene =>
  ({
    id: shape,
    status: "readable",
    type: "diagram",
    title: `The ${shape} diagram`,
    documentId: shape,
    revisionId: `rev-${shape}`,
    publicationId: null,
  }) as unknown as ReadableScene;

/** The board's frame widths: a wide pane's column and a phone's. */
const WIDTHS = [320, 200];

function Frames() {
  return (
    <div style={{ display: "grid", gap: 24, padding: 24 }}>
      {WIDTHS.flatMap((width) =>
        Object.keys(SHAPES).map((shape) => (
          <div key={`${shape}-${width}`} style={{ width }}>
            <button
              type="button"
              className="sb-frame"
              data-fit-frame={`${shape}-${width}`}
            >
              <ScenePreview
                scene={{
                  key: shape,
                  title: `The ${shape} diagram`,
                  type: "diagram",
                }}
                picture={() => figure(scene(shape), "technical")}
                width={width}
              />
            </button>
          </div>
        )),
      )}
    </div>
  );
}

createRoot(document.getElementById("frames")!).render(<Frames />);

const expected = WIDTHS.length * Object.keys(SHAPES).length;
const poll = () => {
  const drawn = [
    ...document.querySelectorAll<HTMLImageElement>(
      'img[data-slot="studio-card-picture"]',
    ),
  ].filter((img) => img.complete && img.naturalWidth > 0);
  if (drawn.length === expected)
    document.documentElement.dataset.harness = "ready";
  else requestAnimationFrame(poll);
};
requestAnimationFrame(poll);
