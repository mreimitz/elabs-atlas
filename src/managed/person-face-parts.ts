/**
 * DG-664 — what a face is made of, without React: its sizes, kinds and states, the words assistive
 * technology reads, a name's initials, and the strokes of the ring. `person-face.tsx` draws them.
 *
 * The ring is drawn in a square of 100 units that stands 30% wider than the face (`RING_SCALE`),
 * so the face's own edge lies 38.5 units from the centre and every stroke stays outside it.
 */
import type { Hand } from "../comments/marks/ink";
import { catmull } from "../comments/marks/rough";

/** The six sizes and their pixels (at the root's 16 px; `src/index.css` sets them in rem). */
export const FACE_SIZES = {
  "2xs": 16,
  xs: 20,
  sm: 24,
  md: 32,
  lg: 48,
  xl: 64,
} as const;
export type FaceSize = keyof typeof FACE_SIZES;

/** One size down: the readers of a stack. */
export const SMALLER: Record<FaceSize, FaceSize> = {
  "2xs": "2xs",
  xs: "2xs",
  sm: "xs",
  md: "sm",
  lg: "md",
  xl: "lg",
};

/** From this many pixels a face has a badge and a second ring. */
export const BADGE_FROM = 20;
/** From this many pixels the four hands are drawn; a smaller ring is the plain round one. */
export const HAND_FROM = 20;

export type FaceKind = "person" | "assistant" | "team" | "invited" | "gone";

/** What a person is doing here. */
export type PersonState =
  | "here"
  | "editing"
  | "typing"
  | "idle"
  | "away"
  | "follows-you"
  | "you-follow"
  | "reconnecting"
  | "out";

/** What an assistant is doing here. */
export type AssistantState =
  "reading" | "writing" | "suggesting" | "waiting" | "paused";

export type FaceState = PersonState | AssistantState;

/** The words of a face: read out where it stands alone, and drawn on its marks. */
export const FACE_LABELS = {
  state: {
    here: "here",
    editing: "editing",
    typing: "typing",
    idle: "idle",
    away: "away",
    "follows-you": "follows you",
    "you-follow": "you follow them",
    reconnecting: "reconnecting",
    out: "out",
    reading: "reading",
    writing: "writing",
    suggesting: "suggesting",
    waiting: "waiting for an answer",
    paused: "paused",
  } satisfies Record<FaceState, string>,
  assistant: "assistant",
  pencil: "may only suggest",
  worksFor: (name: string) => `works for ${name}`,
  team: "team",
  invited: "invited, not joined yet",
  gone: "no longer here",
  guest: "guest",
  guestMark: "G",
  resolved: "resolved",
  loading: "loading",
  unnamed: "Unnamed person",
  question: "?",
  more: (count: number) => `+${count}`,
  moreWord: "more",
} as const;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const LETTER = /[\p{L}\p{N}]/u;

/** A word's first letter or digit as a person sees it (a grapheme), in upper case. */
function firstLetter(word: string): string {
  for (const { segment } of graphemes.segment(word)) {
    if (!LETTER.test(segment)) continue;
    const upper = segment.toUpperCase();
    // An upper case of two letters ("ß" to "SS") would make a face of one word two letters.
    return [...graphemes.segment(upper)].length === 1 ? upper : segment;
  }
  return "";
}

/** The first letters of a name's first and last word, or the one letter of a single word. */
export function faceInitials(name: string): string {
  const words = name.split(/\s+/u).filter((word) => LETTER.test(word));
  const ends = words.length > 1 ? [words[0]!, words.at(-1)!] : words;
  return ends.map(firstLetter).join("");
}

type Point = [number, number];

/** How much wider than the face the ring's square is. */
export const RING_SCALE = 1.3;

const smoothstep = (t: number, from: number, to: number) => {
  const x = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
};

/** A pen going round the centre: where it starts, how many turns, and its distance on the way. */
function turn(
  startDegrees: number,
  turns: number,
  radius: (turned: number) => number,
): string {
  const steps = Math.round(turns * 20);
  const points: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const turned = (i / steps) * turns;
    const angle = (startDegrees * Math.PI) / 180 + turned * 2 * Math.PI;
    const r = radius(turned);
    points.push([50 + Math.cos(angle) * r, 50 + Math.sin(angle) * r]);
  }
  return catmull(points);
}

const wave = (turned: number, times: number) =>
  Math.sin(turned * 2 * Math.PI * times);

export interface Stroke {
  readonly d: string;
  /** In units of the ring's square. */
  readonly width: number;
}

/** The four hands: a full turn whose ends overlap, one that stops short, a broad nib, two turns. */
export const HAND_STROKES: Record<Hand, Stroke> = {
  round: {
    d: turn(285, 1.05, (t) => 44 - 0.9 * t + 0.4 * wave(t, 2)),
    width: 5,
  },
  open: { d: turn(15, 0.76, (t) => 43.5 + 0.8 * wave(t, 1)), width: 5 },
  heavy: { d: turn(40, 1.02, (t) => 44.8 + 0.7 * wave(t, 1)), width: 9 },
  double: {
    d: turn(215, 1.85, (t) => 41.4 + 7.4 * smoothstep(t, 0.8, 1.05)),
    width: 3.2,
  },
};

/** A square with round corners about the centre. */
const square = (half: number, corner: number) => {
  const a = 50 - half;
  const side = 2 * (half - corner);
  const arc = (x: number, y: number) => `a${corner} ${corner} 0 0 1 ${x} ${y}`;
  return `M${a + corner} ${a}h${side}${arc(corner, corner)}v${side}${arc(-corner, corner)}h${-side}${arc(-corner, -corner)}v${-side}${arc(corner, -corner)}z`;
};
const circle = (r: number) =>
  `M50 ${50 - r}a${r} ${r} 0 1 1 0 ${2 * r}a${r} ${r} 0 1 1 0 ${-2 * r}z`;

/** An assistant's ring follows its square; it has no hand of its own. */
export const ASSISTANT_STROKE: Stroke = { d: square(43.8, 27), width: 4.4 };
/** The second ring, outside the first. */
export const SECOND_RING = {
  person: circle(54),
  assistant: square(53, 35),
} as const;
/** The pen stroke across a person who is gone. */
export const GONE_STROKE = catmull([
  [14, 80],
  [34, 63],
  [52, 47],
  [70, 34],
  [87, 18],
]);
/** The face that is still loading: an open pencil turn, so it is no grey disc. */
export const LOADING_STROKE = turn(300, 0.72, (t) => 40 + 0.8 * wave(t, 1));

export interface RingLook {
  /** What the ring is drawn in: the person's ink, or pencil grey. */
  readonly ink: "own" | "grey";
  /** Broken where set, in units of the ring's square. */
  readonly dash?: string;
  /** A narrower pen. */
  readonly thin?: boolean;
  /** Drawn once when it appears, or its dashes travel for as long as the state lasts. */
  readonly motion?: "draw" | "travel";
  readonly second?: {
    readonly look: "write" | "ticks" | "bold";
    readonly loops?: boolean;
  };
}

/** The broken outline of an assistant that may only suggest. */
export const PENCIL_DASH = "9 7";

/** Each state's ring. `null`: the state is told by its badge alone. */
export const STATE_RINGS: Record<FaceState, RingLook | null> = {
  here: { ink: "own", motion: "draw" },
  editing: {
    ink: "own",
    motion: "draw",
    second: { look: "write", loops: true },
  },
  typing: { ink: "own", motion: "draw" },
  idle: { ink: "own", dash: "38 12", thin: true },
  away: { ink: "grey", dash: "5 6", thin: true },
  "follows-you": { ink: "own", motion: "draw", second: { look: "ticks" } },
  "you-follow": { ink: "own", motion: "draw", second: { look: "bold" } },
  reconnecting: { ink: "own", dash: "0.1 9", motion: "travel" },
  out: null,
  reading: { ink: "own", motion: "draw" },
  writing: {
    ink: "own",
    motion: "draw",
    second: { look: "write", loops: true },
  },
  suggesting: { ink: "own", dash: PENCIL_DASH, motion: "travel" },
  waiting: { ink: "own", motion: "draw" },
  paused: { ink: "grey", dash: "5 6", thin: true },
};

/** States in which a face steps back: its wash goes and a picture loses its colour. */
export const FAINT_STATES: ReadonlySet<FaceState> = new Set<FaceState>([
  "away",
  "out",
  "paused",
]);
