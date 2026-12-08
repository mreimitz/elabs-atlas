/**
 * DG-580: a new story in its design: the first scene large, the main route as a strip of
 * sketches below it, a detour under the stop it leaves from.
 */
import { useMemo } from "react";
import {
  SlideCardPicture,
  useLiveSlides,
} from "../../../managed/studio-scene-render";
import { useStoryTemplate } from "../../../story-editor/template-load";
import { CardSchematic } from "../../../story-studio/card-schematic";
import type { CardPreview } from "../../../story-studio/card-preview";
import { PreviewPicture, useSize, type PreviewProps } from "./picture";
import { storyStrip } from "./story-strip";

/** The box a scene's sketch is drawn for (`card-schematic.tsx`). */
const SKETCH = { width: 292, height: 164 };
/** A stop is as wide as the strip allows, up to this. */
const THUMB_MAX_PX = 84;
const THUMB_GAP_PX = 6;

/** A sketch at its own size, scaled to `width`. */
function Sketch({ preview, width }: { preview: CardPreview; width: number }) {
  return (
    <div
      className="overflow-hidden bg-card"
      style={{ width, height: (width * SKETCH.height) / SKETCH.width }}
    >
      <div
        className="origin-top-left"
        style={{
          width: SKETCH.width,
          height: SKETCH.height,
          transform: `scale(${width / SKETCH.width})`,
        }}
      >
        <CardSchematic preview={preview} />
      </div>
    </div>
  );
}

export default function StoryPreview({ text, onSettled }: PreviewProps) {
  const stops = useMemo(() => storyStrip(text), [text]);
  const [strip, room] = useSize<HTMLOListElement>();
  const count = stops?.length ?? 0;
  const thumb = Math.max(
    0,
    Math.min(
      THUMB_MAX_PX,
      Math.floor((room.width - THUMB_GAP_PX * (count - 1)) / count),
    ),
  );
  const template = useStoryTemplate(text);
  const live = useLiveSlides(text, template);
  const first = stops?.[0] ?? null;
  const slide = first?.slide
    ? (live?.deck.find((entry) => entry.id === first.id) ?? null)
    : null;
  // Without its design a slide is still its sketch.
  const sketched = !first?.slide || (template.status !== "loading" && !slide);
  return (
    <PreviewPicture
      type="story"
      text={text}
      failed={!stops}
      settled={
        sketched ||
        ((root) =>
          root.querySelector('[data-slot="studio-card-slide"]') !== null)
      }
      onSettled={onSettled}
      className="flex flex-col bg-card"
    >
      <div
        data-slot="create-preview-first"
        className="relative aspect-video w-full shrink-0 overflow-hidden"
      >
        {slide && live ? (
          <SlideCardPicture
            slide={slide}
            template={live.template}
            contentTheme={live.contentTheme}
            options={live.options}
          />
        ) : sketched && first ? (
          <CardSchematic preview={first.preview} />
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 items-center bg-muted px-3">
        <ol
          ref={strip}
          className="flex w-full items-start justify-center"
          style={{ gap: THUMB_GAP_PX }}
        >
          {stops?.map((stop) => (
            <li
              key={stop.id}
              data-slot="create-preview-stop"
              className="flex flex-col items-center"
            >
              <Sketch preview={stop.preview} width={thumb} />
              {stop.detours.map((detour) => (
                <div
                  key={detour.id}
                  data-slot="create-preview-detour"
                  className="flex flex-col items-center"
                >
                  <span className="h-3 w-px bg-border-strong" />
                  <Sketch preview={detour.preview} width={thumb} />
                </div>
              ))}
            </li>
          ))}
        </ol>
      </div>
    </PreviewPicture>
  );
}
