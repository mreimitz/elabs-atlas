import type { Node } from "../compat/flow";
import type { IllustrationFigureData } from "../spec/flow-spec/illustration";
import { renderIllustration } from "../illustration/kind/render-scene";
import type { IllustrationSpec } from "../spec/dialect/illustration-types";
import type { ResolvedStoryStep } from "./types";
import { unionRects, type FrameRect } from "./frame-math";
import { CALLOUT_PIN_HALF_WIDTH, CALLOUT_PIN_HEIGHT } from "./sequence-story";
import { pinLeft } from "./story-nav";
import { visibleStoryTarget } from "./visible-targets";
const cache = new WeakMap<
  IllustrationSpec,
  ReturnType<typeof renderIllustration>
>();

/** Focus the named artwork, independent of the containing figure's full stack height. */
export function illustrationCameraFrame(
  step: Pick<ResolvedStoryStep, "parts">,
  nodes: readonly Node[],
  box: (id: string) => FrameRect | undefined,
): FrameRect | null {
  const frames: FrameRect[] = [];
  for (const [id, parts] of Object.entries(step.parts ?? {})) {
    const node = nodes.find(
      (n) => n.id === id && n.type === "illustration/figure" && !n.hidden,
    );
    const b = box(id);
    if (!node || !b) continue;
    const data = node.data as unknown as IllustrationFigureData;
    let drawn = cache.get(data.illustration);
    if (!drawn) {
      drawn = renderIllustration(data.illustration, { title: data.title });
      cache.set(data.illustration, drawn);
    }
    for (const part of parts) {
      const p = drawn.partFrames?.[part];
      if (p)
        frames.push({
          x: b.x + p.x,
          y: b.y + p.y,
          width: p.width,
          height: p.height,
        });
    }
  }
  return unionRects(frames);
}

/**
 * DG-290: what a lit illustration step draws beyond its parts' artwork, in flow coordinates,
 * so the step camera frames it too: the callout pins (`StoryCalloutPins` stands each above its
 * target, here the whole figure node) and the step markers the lit parts carry
 * (`IllustrationStoryMarkers`, placed beside a part from its measured shapes, so read back from
 * the drawn canvas). Story pictures (`step-frame.ts`) leave both out, as their export does.
 */
export function illustrationStoryChrome(
  step: Pick<ResolvedStoryStep, "parts" | "callouts">,
  nodes: readonly Node[],
  box: (id: string) => FrameRect | undefined,
  canvas: ParentNode,
  toFlow: (point: { x: number; y: number }) => { x: number; y: number },
): FrameRect[] {
  const rects: FrameRect[] = [];
  if (!Object.keys(step.parts ?? {}).length) return rects;
  for (const [index, callout] of step.callouts.entries()) {
    const visible = visibleStoryTarget(callout.at, nodes);
    const b = visible && !visible.hidden ? box(visible.id) : undefined;
    if (!b) continue;
    rects.push({
      x: pinLeft(b.x, b.width, index, CALLOUT_PIN_HALF_WIDTH),
      y: b.y - CALLOUT_PIN_HEIGHT,
      width: 2 * CALLOUT_PIN_HALF_WIDTH,
      height: CALLOUT_PIN_HEIGHT,
    });
  }
  for (const [id, parts] of Object.entries(step.parts ?? {})) {
    for (const part of parts) {
      const rows = canvas.querySelectorAll<Element>(
        `.react-flow__node[data-id="${CSS.escape(id)}"] [data-part="${CSS.escape(part)}"] [data-slot="illustration-story-markers"]`,
      );
      for (const row of Array.from(rows)) {
        const r = row.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const a = toFlow({ x: r.left, y: r.top });
        const z = toFlow({ x: r.right, y: r.bottom });
        rects.push({ x: a.x, y: a.y, width: z.x - a.x, height: z.y - a.y });
      }
    }
  }
  return rects;
}

/**
 * DG-290: the other step markers a lit step's frame would cut. A lit part's neighbour carries
 * its own step's marker; when the step camera's frame (`view`, in flow coordinates) takes part
 * of that marker row but not all of it (`inner`, the frame less its edge room), the stage's edge
 * would slice the marker in two. These rows are returned so the camera frames them whole. Rows
 * wholly outside the frame stay out; the lit parts' own rows are framed already.
 */
export function illustrationCutMarkers(
  step: Pick<ResolvedStoryStep, "parts">,
  canvas: ParentNode,
  toFlow: (point: { x: number; y: number }) => { x: number; y: number },
  view: FrameRect,
  inner: FrameRect,
): FrameRect[] {
  const rects: FrameRect[] = [];
  for (const [id, parts] of Object.entries(step.parts ?? {})) {
    const rows = canvas.querySelectorAll<Element>(
      `.react-flow__node[data-id="${CSS.escape(id)}"] [data-slot="illustration-story-markers"]`,
    );
    for (const row of Array.from(rows)) {
      const part = row.closest("[data-part]")?.getAttribute("data-part");
      if (part && parts.includes(part)) continue;
      const r = row.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const a = toFlow({ x: r.left, y: r.top });
      const z = toFlow({ x: r.right, y: r.bottom });
      const rect = { x: a.x, y: a.y, width: z.x - a.x, height: z.y - a.y };
      const meets =
        rect.x < view.x + view.width &&
        rect.x + rect.width > view.x &&
        rect.y < view.y + view.height &&
        rect.y + rect.height > view.y;
      const whole =
        rect.x >= inner.x &&
        rect.y >= inner.y &&
        rect.x + rect.width <= inner.x + inner.width &&
        rect.y + rect.height <= inner.y + inner.height;
      if (meets && !whole) rects.push(rect);
    }
  }
  return rects;
}
