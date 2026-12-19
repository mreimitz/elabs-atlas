/**
 * DG-174 — `illustration/figure`: a whole illustration file, drawn as one contract SVG by the
 * same renderer the compile measured it with (`renderIllustration`), once its icons and art are
 * loaded, and shown through `InlineIllustration`, so hover, keyboard stepping, light and dark
 * tokens and a story step's parts (keyed by this node's id) work as on any inline illustration.
 * Until the marks load, it draws with placeholders at the same size.
 * DG-183: a free drawing (`data.svg`) is drawn as written, in `InlineIllustration`'s figure mode:
 * its own and declared motion play, and a documented part shows its title and documentation.
 * DG-474: a figure model's still (also `data.svg`) is then made live on screen (`useLiveFigure`):
 * the live figure runtime draws over it and the still stays wherever the engine cannot start.
 */
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Node, NodeProps } from "../../compat/flow";
import { InlineIllustration } from "../../illustration/inline";
import { renderIllustration } from "../../illustration/kind/render-scene";
import { IllustrationSurfaceContext } from "../../illustration/kind/surface-context";
import { IllustrationStoryContext } from "../../illustration/runtime/story-context";
import type { IllustrationFigureData } from "../../spec/flow-spec/illustration";
import { ILLUSTRATION_FIGURE_TYPE } from "../../spec/flow-spec/illustration";
import { loadFigureMarks, type FigureMarks } from "./figure-loads";
import { useContentArtwork } from "../../catalog/content-artwork";
import { pickPart } from "../../state/part-pick";
import {
  livePlateFits,
  PublishedFigureFramesContext, // DG-476 slice 3
  useLiveFigure,
  type LiveFigureLook,
} from "./use-live-figure";
import { isShaderStyle } from "../../illustration/figure/display.mjs";
import { figureFrameKey } from "../../viewer/figure-frames";
import { FRAME_NOTE_LABELS } from "../../managed/figures/frame-note";

export type IllustrationFigureNode = Node<
  IllustrationFigureData & Record<string, unknown>,
  typeof ILLUSTRATION_FIGURE_TYPE
>;

const NONE: FigureMarks = { icons: new Map(), arts: new Map() };

function useFigureMarks(data: IllustrationFigureData): FigureMarks {
  // DG-569: art resolves through the content's own design artwork first.
  const own = useContentArtwork();
  const key = JSON.stringify([data.icons, data.arts, own ?? null]);
  const [state, setState] = useState<{ key: string; marks: FigureMarks }>({
    key: "",
    marks: NONE,
  });
  useEffect(() => {
    let live = true;
    const [icons, arts] = JSON.parse(key) as [string[], string[]];
    void loadFigureMarks(icons ?? [], arts ?? [], own).then((marks) => {
      if (live) setState({ key, marks });
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- own: its value is part of key
  }, [key]);
  return state.key === key ? state.marks : NONE;
}

export function IllustrationFigure({
  id,
  data,
}: NodeProps<IllustrationFigureNode>) {
  const marks = useFigureMarks(data);
  const surface = useContext(IllustrationSurfaceContext);
  // DG-474: a story step's part highlights on this figure (the still shows them).
  const storyParts = useContext(IllustrationStoryContext);
  // DG-474: a figure model the dialect accepted, drawn live over its still. The host element
  // is sized as the still (below), so it is 5:4 when the still's plate is (`LIVE_PLATE`).
  const figure = data.illustration?.figure;
  const model =
    figure?.ok &&
    data.svg !== undefined &&
    data.svg !== "" &&
    livePlateFits(data.width, data.height)
      ? figure.model
      : undefined;
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [still, setStill] = useState<SVGSVGElement | null>(null);
  const [look, setLook] = useState<LiveFigureLook | null>(null);
  const onTokens = useCallback(
    (tokens: Readonly<Record<string, string>>, dark: boolean) =>
      setLook({ tokens, dark }),
    [],
  );
  const { live, active, takeFocus } = useLiveFigure({
    container,
    still,
    model,
    ...(model && figure?.display ? { display: figure.display } : {}),
    name: data.title,
    parts: data.parts,
    look,
    held: (storyParts?.get(id)?.length ?? 0) > 0,
  });
  // DG-476 slice 3: on an offline page, a figure in a shader style that is not live shows the
  // frame drawn at publish time over its still, or, without one, the still and the caption note.
  const published = useContext(PublishedFigureFramesContext);
  const frameStyle =
    published && model && isShaderStyle(figure?.display?.style)
      ? figure!.display!.style
      : null;
  const frameKey = useMemo(
    () => (frameStyle && model ? figureFrameKey(model, figure?.display) : null),
    [frameStyle, model, figure?.display],
  );
  const frameUrl = frameKey ? published?.get(frameKey) : undefined;
  // DG-474: the live figure ended with focus on it: the still, its focus stop again (its runtime
  // attached in this commit's earlier child effects), takes it back.
  useEffect(() => {
    if (!live && still && takeFocus()) still.focus({ preventScroll: true });
  }, [live, still, takeFocus]);
  const drawn = useMemo(
    () =>
      data.svg !== undefined
        ? {
            svg: data.svg,
            width: data.width,
            height: data.height,
            growth: undefined,
          }
        : renderIllustration(data.illustration, {
            title: data.title,
            icons: (name) => marks.icons.get(name),
            art: (ref) => marks.arts.get(ref),
            ...(surface === "dark" ? { labelInk: "paper" as const } : {}),
          }),
    [
      data.svg,
      data.width,
      data.height,
      data.illustration,
      data.title,
      marks,
      surface,
    ],
  );
  if (!drawn.svg) return null;
  return (
    <div
      // Only a figure model has a live figure; any other body skips the extra render.
      ref={model ? setContainer : undefined}
      data-slot="illustration-figure"
      className={frameStyle ? "relative" : undefined}
      style={{ width: drawn.width, height: drawn.height }}
      // Owner walk-through 2026-10-19: a click on a part picks that element for the inspector
      // (a layer or segment picks its element: the id before `#`). A free drawing (DG-183) has no
      // elements to inspect; its parts show their cards instead.
      onClick={(event) => {
        if (data.svg !== undefined) return;
        const part = (event.target as Element).closest?.("[data-part]");
        const id = part?.getAttribute("data-part") ?? null;
        pickPart(id ? id.split("#")[0]! : null);
      }}
    >
      <InlineIllustration
        svg={drawn.svg}
        growth={drawn.growth}
        title={data.title}
        elementId={id}
        {...(data.svg !== undefined
          ? { figure: true, parts: data.parts ?? {} }
          : {})}
        {...(model
          ? { onSvg: setStill, onTokens, covered: live, coveredPart: active }
          : {})}
      />
      {frameStyle && !live ? (
        frameUrl ? (
          <img
            data-published-frame={frameStyle}
            src={frameUrl}
            alt=""
            aria-hidden="true"
            draggable={false}
            className="pointer-events-none absolute inset-0 block h-full w-full"
          />
        ) : (
          <p
            data-slot="figure-frame-note"
            className="absolute inset-x-0 top-full mt-1 text-caption text-muted-foreground"
          >
            {FRAME_NOTE_LABELS.failed(
              FRAME_NOTE_LABELS.styles[frameStyle] ?? frameStyle,
            )}
          </p>
        )
      ) : null}
    </div>
  );
}
