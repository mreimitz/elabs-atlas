/**
 * DG-343: one diagram alone on the page, the page the render service photographs when an
 * assistant asks for a diagram's picture (MCP `diagram_render` with `picture: true`). It reads
 * exactly the revision its address names, which is all the job's render grant opens, and draws
 * it as the app's own figures do (`renderFigure`, the technical lens), at the address's width
 * and colour scheme. The service waits for the render signal (`render-signal.ts`) and takes the
 * one `[data-render-page]`.
 */
import { useEffect, useState } from "react";
import type { DiagramPictureAddress } from "../../routes/use-hash";
import {
  clearRenderState,
  renderErrorCode,
  setRenderState,
} from "../../story-player/print/render-signal";
import type { Figure } from "./figure-renderer";
import { figureRenderer, renderFigure } from "./render-figure";

/** The picture's width in pixels, as a chart picture's (story-exports.mjs CHART_PICTURE_WIDTHS). */
export const DIAGRAM_PICTURE_WIDTHS = Object.freeze({
  full: 960,
  column: 620,
  phone: 390,
});

export const DIAGRAM_PICTURE_LABELS = {
  picture: "Diagram",
  failed: "The diagram could not be drawn.",
};

type Load =
  | { kind: "loading" }
  | { kind: "figure"; figure: Figure }
  | { kind: "failed"; message: string };

export function DiagramPictureRoute({
  address,
}: {
  readonly address: DiagramPictureAddress;
}) {
  const [load, setLoad] = useState<Load>({ kind: "loading" });

  useEffect(() => {
    const abort = new AbortController();
    let cleanup = () => {};
    setRenderState("loading");
    void (async () => {
      try {
        const figure = await renderFigure(
          {
            part: {
              documentId: address.id,
              revisionId: address.revision,
              publicationId: null,
            },
            lens: "technical",
            theme: address.theme,
          },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        cleanup = figureRenderer().hold(figure);
        setLoad({ kind: "figure", figure });
      } catch (error) {
        if (abort.signal.aborted) return;
        setRenderState("failed", renderErrorCode(error));
        setLoad({
          kind: "failed",
          message:
            error instanceof Error && error.message
              ? error.message
              : DIAGRAM_PICTURE_LABELS.failed,
        });
      }
    })();
    return () => {
      abort.abort();
      clearRenderState();
      cleanup();
    };
    // The route is keyed by its address.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (load.kind === "figure")
    return (
      <main data-slot="diagram-picture" data-state="figure">
        <section
          data-render-page="0"
          data-scene="diagram"
          data-render-kind="slide"
          style={{ width: DIAGRAM_PICTURE_WIDTHS[address.width] }}
        >
          <img
            src={load.figure.url}
            alt={DIAGRAM_PICTURE_LABELS.picture}
            width={load.figure.width}
            height={load.figure.height}
            className="block h-auto w-full"
            onLoad={() => setRenderState("ready")}
            onError={() => setRenderState("failed", "failed")}
          />
        </section>
      </main>
    );
  return (
    <main data-slot="diagram-picture" data-state={load.kind}>
      {load.kind === "failed" ? (
        <p role="alert" className="p-8 text-sm text-foreground">
          {load.message}
        </p>
      ) : null}
    </main>
  );
}
