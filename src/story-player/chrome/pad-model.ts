/**
 * The pad (DG-412, RS-32 v2 "Navigation: two directions"): which directions exist at the current
 * place, what each one says, and what it runs. Pure, no React: the reader and the presenter draw
 * the same model (`story-pad.tsx`), and the keys (`use-story-keys.ts`) run the same actions.
 *
 * - Back and Next run along the route, builds first. Next's tooltip names what the next press
 *   shows ("Build 2 of 4", the next scene's title, "Back to …" at a detour's end); after the last
 *   press it is Finish, back to the story.
 * - Down enters the scene's detour; inside one it goes to the scene's next detour. Up goes to the
 *   previous detour or back to the scene. A direction that does not exist is dimmed and its
 *   tooltip says so; Down is `waiting` (the gray plate) when a detour waits, and names it.
 * - Link is offered only when the scene has one (its first authored go-to); it does not return.
 */
import type {
  Detour,
  NavState,
  Navigator,
  StoryDirection,
} from "../navigation";
import type { NavStep } from "../stage/transition-resolve";
import { keyName } from "./story-keys";

/** What a pad control runs: a move of the session, or Finish (the host returns to the story). */
export type PadAction =
  | { readonly kind: "move"; readonly direction: StoryDirection }
  | { readonly kind: "finish" };

export interface PadControl {
  readonly id: StoryDirection;
  /** False: the direction does not exist here; the control is dimmed and runs nothing. */
  readonly enabled: boolean;
  /** The control's accessible name. */
  readonly label: string;
  /** The tooltip's line: what the press does here, or why nothing. */
  readonly tooltip: string;
  /** The key, as the tooltip shows it after the line (never a key chip). */
  readonly shortcut: string;
  /** Down only: a detour waits here (the control sits on the gray plate). */
  readonly waiting: boolean;
  /** Next only: the last press; the icon becomes a check. */
  readonly finish: boolean;
  readonly action: PadAction | null;
}

export interface PadModel {
  readonly back: PadControl;
  readonly up: PadControl;
  readonly down: PadControl;
  readonly next: PadControl;
  /** Present only when the scene has a link. */
  readonly link: PadControl | null;
}

export interface PadOptions {
  /** A scene opened on its own (DG-360): no route moves, Next is Finish. */
  readonly alone?: boolean;
}

/** The pad's texts, in one place. */
export const PAD_TEXT = {
  back: "Back",
  backNone: "Nothing before this",
  up: "Up",
  upNone: "No way up here",
  down: "Down",
  downNone: "No detour here",
  next: "Next",
  finish: "Finish",
  finishTip: "Finish: back to the story",
  jump: "Jump",
  build: (n: number, of: number) => `Build ${n} of ${of}`,
  detour: (name: string) => `Detour: ${name}`,
  backTo: (title: string) => `Back to “${title}”`,
  upTo: (title: string) => `Back up to “${title}”`,
  sceneN: (n: number) => `scene ${n}`,
} as const;

const KEYS: Readonly<Record<StoryDirection, string>> = {
  back: keyName("ArrowLeft"),
  up: keyName("ArrowUp"),
  down: keyName("ArrowDown"),
  next: keyName("ArrowRight"),
  link: keyName("j"),
};

/** A detour's name: its authored label, else its scene's title. */
export const detourName = (detour: Detour): string =>
  detour.label.trim() || detour.title;

function control(
  id: StoryDirection,
  label: string,
  tooltip: string | null,
  none: string,
  extra: Partial<Pick<PadControl, "waiting" | "finish" | "action">> = {},
): PadControl {
  const enabled = tooltip !== null;
  return {
    id,
    enabled,
    // The name says the direction and where it leads, each once ("Back: Opening").
    label: !enabled
      ? label
      : tooltip.startsWith(label)
        ? tooltip
        : `${label}, ${tooltip}`,
    tooltip: tooltip ?? none,
    shortcut: KEYS[id],
    waiting: false,
    finish: false,
    action: enabled ? { kind: "move", direction: id } : null,
    ...extra,
  };
}

/** The pad at the current place. */
export function padModel(
  nav: Navigator,
  state: NavState,
  options: PadOptions = {},
): PadModel {
  const T = PAD_TEXT;
  const finishControl = (): PadControl => ({
    id: "next",
    enabled: true,
    label: T.finish,
    tooltip: T.finishTip,
    shortcut: KEYS.next,
    waiting: false,
    finish: true,
    action: { kind: "finish" },
  });
  if (options.alone)
    return {
      back: control("back", T.back, null, T.backNone),
      up: control("up", T.up, null, T.upNone),
      down: control("down", T.down, null, T.downNone),
      next: finishControl(),
      link: null,
    };

  const d = nav.directions(state);
  const step = d.next;
  const nextTip =
    step.kind === "beat"
      ? T.build(state.beat + 2, nav.beatsOf(state.node))
      : step.kind === "return" && step.to !== undefined
        ? T.backTo(nav.title(step.to))
        : step.to !== undefined
          ? nav.title(step.to)
          : null;
  const next =
    step.kind === "end" || nextTip === null
      ? finishControl()
      : control("next", T.next, nextTip, nextTip);

  const backTip = d.back
    ? `${T.back}: ${
        d.back.kind === "beat"
          ? T.build(d.back.beat + 1, nav.beatsOf(state.node))
          : nav.title(d.back.to)
      }`
    : null;

  const upTip = d.up
    ? d.up.kind === "detour"
      ? T.detour(detourName(d.up.detour))
      : T.upTo(nav.title(d.up.to))
    : null;

  const downTip = d.down ? T.detour(detourName(d.down)) : null;

  const link = d.link
    ? (() => {
        const name = d.link.label.trim() || d.link.title;
        const where =
          d.link.routeIndex !== null
            ? `, ${T.sceneN(d.link.routeIndex + 1)}`
            : "";
        return control("link", T.jump, `${T.jump}: ${name}${where}`, "");
      })()
    : null;

  return {
    back: control("back", T.back, backTip, T.backNone),
    up: control("up", T.up, upTip, T.upNone),
    down: control("down", T.down, downTip, T.downNone, {
      waiting: downTip !== null,
    }),
    next,
    link,
  };
}

/** The action a direction runs on this pad (a key press), or null when it is dimmed or absent. */
export function padAction(
  model: PadModel,
  direction: StoryDirection,
): PadAction | null {
  return model[direction]?.action ?? null;
}

/**
 * DG-412: the scene-change meaning (transition) and connection of a pad move, or no meaning when
 * the direction does not exist at `s`. Both sessions step with it.
 */
export function moveStep(
  nav: Navigator,
  s: NavState,
  direction: StoryDirection,
): readonly [NavStep | null, string | null] {
  const d = nav.directions(s);
  switch (direction) {
    case "next":
      return d.next.kind === "end" ? [null, null] : ["continue", null];
    case "back":
      return d.back ? ["back", null] : [null, null];
    case "down":
      return d.down ? ["explore", d.down.edgeId] : [null, null];
    case "up":
      return !d.up
        ? [null, null]
        : d.up.kind === "detour"
          ? ["explore", d.up.detour.edgeId]
          : ["return", null];
    case "link":
      return d.link ? ["goto", d.link.edgeId] : [null, null];
  }
}
