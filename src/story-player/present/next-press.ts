/**
 * DG-412 (RS-32 v2 target-24 to target-26, "Presenting" point 4): what the presenter's "Next
 * press" shows. The frame is the place the next press of Next (or `→`) will show, at its build:
 * the next build of this scene, the scene the detour hangs from when the detour ends (at the
 * build it was left on), or the next scene from its first build. The caption is the pad's Next
 * tooltip ("Build 2 of 3", the next scene's title, "Back to “…”"), so the two never disagree.
 * After the last press there is no frame, only "End of <route>". Pure: reading it moves nothing.
 */
import type { SceneKey } from "../manifest";
import type { NavState, Navigator } from "../navigation";
import { padModel } from "../chrome/pad-model";

export type NextPress =
  | {
      readonly kind: "frame";
      readonly scene: SceneKey;
      /** The build the frame shows (0-based). */
      readonly beat: number;
      readonly caption: string;
    }
  | { readonly kind: "end"; readonly caption: string };

export const NEXT_PRESS_TEXT = {
  label: "Next press",
  end: (route: string) => (route ? `End of ${route}` : "End of the story"),
} as const;

export function nextPress(nav: Navigator, state: NavState): NextPress {
  const route = nav.manifest.routes.find((r) => r.id === state.route);
  const end = (): NextPress => ({
    kind: "end",
    caption: NEXT_PRESS_TEXT.end(route?.title.trim() ?? ""),
  });
  const pad = padModel(nav, state);
  if (pad.next.finish) return end();
  const step = nav.directions(state).next;
  const caption = pad.next.tooltip;
  if (step.kind === "beat")
    return { kind: "frame", scene: state.node, beat: state.beat + 1, caption };
  if (step.kind === "return" && step.to !== undefined) {
    const frame = state.stack.at(-1);
    return {
      kind: "frame",
      scene: step.to,
      beat: frame && frame.origin === step.to ? frame.beat : 0,
      caption,
    };
  }
  if (step.to !== undefined)
    return { kind: "frame", scene: step.to, beat: 0, caption };
  return end();
}
