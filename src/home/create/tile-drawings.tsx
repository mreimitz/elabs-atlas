/**
 * DG-580: the small static pictures of the Create window's tiles, in the style of the diagram
 * and document kinds' (`kind-illustrations.tsx`): ink is `currentColor`, the accent marks the
 * one thing the form is about, a 120 x 80 viewBox, the theme's tokens only. Decorative: the
 * tile's text names it. Nothing here renders an asset; only the sheet does that.
 */
import type { SVGProps } from "react";
import { loadChart } from "../../spec/chart-source.mjs";
import type { DocumentChoiceId } from "../../managed/document-kinds";
import type { StoryStarterId } from "../../managed/story-starters";
import type { DiagramKind } from "../../spec/dialect/types";
import { DocumentKindIllustration } from "../document-kind-illustrations";
import { KindIllustration } from "../kind-illustrations";
import type { Tile } from "./gallery-model";

const line = {
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;
/** What a shape is painted with: lines first, then fills from light to strong. */
const INKS = {
  soft: { className: "fill-none stroke-current/40", ...line },
  ink: { className: "fill-none stroke-current", ...line },
  accent: { className: "fill-none stroke-primary", ...line, strokeWidth: 2 },
  dashed: {
    className: "fill-none stroke-primary",
    ...line,
    strokeWidth: 1.75,
    strokeDasharray: "3 3",
  },
  open: { className: "fill-card stroke-current", ...line },
  paper: { className: "fill-card stroke-none" },
  light: { className: "fill-current/15 stroke-none" },
  mid: { className: "fill-current/35 stroke-none" },
  dark: { className: "fill-current/60 stroke-none" },
  full: { className: "fill-primary stroke-none" },
} as const satisfies Record<string, SVGProps<SVGPathElement>>;

type Shape = readonly [ink: keyof typeof INKS, d: string];
interface Drawing {
  shapes: readonly Shape[];
  /** A key-figure card's number, large at the top. */
  figure?: string;
}

const range = (count: number) => [...Array(count).keys()];
const round = (value: number) => Number(value.toFixed(2));
const box = (x: number, y: number, w: number, h: number) =>
  `M${round(x)} ${round(y)}h${round(w)}v${round(h)}h${round(-w)}z`;
const dot = (x: number, y: number, r: number) =>
  `M${round(x - r)} ${round(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const path = (points: readonly (readonly [number, number])[]) =>
  `M${points.map(([x, y]) => `${round(x)} ${round(y)}`).join("L")}`;
/** The same scattered numbers every time, between 0 and 1. */
const scatter = (seed: number) => {
  const value = Math.sin(seed * 127.1) * 43758.5;
  return value - Math.floor(value);
};
/** A slice of a pie, from and to in turns. */
const slice = (from: number, to: number) => {
  const at = (turn: number) =>
    `${round(60 + 34 * Math.sin(turn * 2 * Math.PI))} ${round(40 - 34 * Math.cos(turn * 2 * Math.PI))}`;
  return `M60 40L${at(from)}A34 34 0 ${to - from > 0.5 ? 1 : 0} 1 ${at(to)}z`;
};

/** A piece of a ring, from and to in turns. */
const ring = (from: number, to: number) => {
  const at = (turn: number, r: number) =>
    `${round(60 + r * Math.sin(turn * 2 * Math.PI))} ${round(40 - r * Math.cos(turn * 2 * Math.PI))}`;
  const large = to - from > 0.5 ? 1 : 0;
  return `M${at(from, 34)}A34 34 0 ${large} 1 ${at(to, 34)}L${at(to, 20)}A20 20 0 ${large} 0 ${at(from, 20)}z`;
};

/** The months every chart over time is drawn from. */
const SERIES = [26, 38, 32, 50, 44, 62];
const AXES: Shape = ["soft", "M8 4V72H114"];
const trend = (share = 1) =>
  SERIES.map((value, i) => [12 + i * 20, 70 - value * share] as const);
const under = (share = 1) => `${path(trend(share))}L112 72L12 72z`;
const columns = (values: readonly number[], at: readonly number[]) =>
  at
    .map((i) =>
      box(13 + i * (100 / values.length), 72 - values[i]!, 11, values[i]!),
    )
    .join("");
const rows = (values: readonly number[], at: readonly number[]) =>
  at
    .map((i) =>
      box(
        10,
        7 + i * (70 / values.length),
        values[i]!,
        Math.round(44 / values.length),
      ),
    )
    .join("");
/** A grid of small squares; `level` answers which ink each one takes. */
const grid = (
  across: number,
  down: number,
  level: (x: number, y: number) => "light" | "mid" | "dark" | "full",
): Shape[] => {
  const paths = { light: "", mid: "", dark: "", full: "" };
  for (const y of range(down))
    for (const x of range(across))
      paths[level(x, y)] += box(
        8 + x * (104 / across),
        6 + y * (68 / down),
        104 / across - 2,
        68 / down - 2,
      );
  return Object.entries(paths)
    .filter(([, d]) => d !== "")
    .map(([ink, d]) => [ink as Shape[0], d]);
};
const LEVELS = ["light", "mid", "dark", "full"] as const;
const card = (figure: string, ...shapes: Shape[]): Drawing => ({
  figure,
  shapes,
});
const draw = (...shapes: Shape[]): Drawing => ({ shapes });

const RANKED = [98, 76, 58, 40, 24];
const PLAIN = [62, 84, 48, 74];
const AGAINST = [40, 56, 34, 60, 46];
const SPREAD = [8, 20, 42, 60, 50, 28, 14, 6];
const BOXES = [
  [20, 40, 56, 74, 100],
  [14, 30, 42, 60, 84],
  [34, 52, 70, 84, 108],
] as const;
const PAIRS = [
  [30, 80],
  [44, 66],
  [24, 96],
  [50, 90],
] as const;
const PARTS = [
  [100, 70, 34],
  [84, 54, 28],
  [70, 48, 18],
  [92, 60, 36],
] as const;
const CLOUD = range(22).map((i) => {
  const x = scatter(i);
  return dot(16 + x * 92, 62 - x * 44 + (scatter(i + 40) - 0.5) * 26, 2.8);
});

const CHARTS: Readonly<Record<string, Drawing>> = {
  line: draw(AXES, ["soft", path(trend(0.6))], ["accent", path(trend())]),
  area: draw(["full", under()], AXES),
  "stacked-area": draw(
    ["light", under()],
    ["mid", under(0.66)],
    ["full", under(0.33)],
    AXES,
  ),
  stream: draw(
    [
      "light",
      "M6 30C30 10 50 26 70 12S100 22 114 14V66C96 58 80 72 60 64S24 70 6 52z",
    ],
    [
      "full",
      "M6 38C30 26 50 40 70 30S100 36 114 32V48C96 44 80 54 60 48S24 52 6 46z",
    ],
  ),
  columns: draw(
    AXES,
    ["mid", columns(SERIES, [0, 1, 2, 3, 4])],
    ["full", columns(SERIES, [5])],
  ),
  "rank-over-time": draw(
    ["soft", "M10 16H40L60 40H110M10 64H110"],
    ["accent", "M10 40H40L60 16H110"],
    [
      "open",
      dot(10, 16, 4) + dot(110, 40, 4) + dot(10, 64, 4) + dot(110, 64, 4),
    ],
    ["full", dot(10, 40, 5) + dot(110, 16, 5)],
  ),
  calendar: draw(
    ...grid(13, 5, (x, y) => LEVELS[Math.floor(scatter(x * 7 + y) * 3.4)]!),
  ),
  candlestick: draw(
    AXES,
    [
      "ink",
      SERIES.map((value, i) => `M${18 + i * 17} ${64 - value}v30`).join(""),
    ],
    [
      "open",
      [1, 3, 5].map((i) => box(14 + i * 17, 70 - SERIES[i]!, 8, 16)).join(""),
    ],
    [
      "full",
      [0, 2, 4].map((i) => box(14 + i * 17, 70 - SERIES[i]!, 8, 16)).join(""),
    ],
  ),
  bars: draw(
    ["mid", rows(PLAIN, [0, 2, 3])],
    ["full", rows(PLAIN, [1])],
    ["soft", "M10 4V76"],
  ),
  "ranked-bars": draw(
    ["mid", rows(RANKED, [1, 2, 3, 4])],
    ["full", rows(RANKED, [0])],
    ["soft", "M10 4V76"],
  ),
  "grouped-bars": draw(
    AXES,
    [
      "mid",
      [32, 42, 52]
        .map((value, i) => box(16 + i * 33, 72 - value, 11, value))
        .join(""),
    ],
    [
      "full",
      [46, 36, 60]
        .map((value, i) => box(28 + i * 33, 72 - value, 11, value))
        .join(""),
    ],
  ),
  "stacked-bars": draw(
    ...(["light", "mid", "full"] as const).map((ink, part): Shape => [
      ink,
      PARTS.map((ends, i) => {
        const from = ends[part + 1] ?? 0;
        return box(10 + from, 8 + i * 18, ends[part]! - from, 11);
      }).join(""),
    ]),
  ),
  radar: draw(
    ["full", "M60 11L76 37L79 68L51 54L37 35z"],
    [
      "soft",
      [34, 22, 11]
        .map(
          (r) =>
            `${path(range(5).map((i) => [60 + r * Math.sin(i * 1.2566), 42 - r * Math.cos(i * 1.2566)]))}z`,
        )
        .join(""),
    ],
    ["accent", "M60 11L76 37L79 68L51 54L37 35z"],
  ),
  "two-point-rows": draw(
    ["soft", PAIRS.map(([a, b], i) => `M${a} ${14 + i * 17}H${b}`).join("")],
    ["open", PAIRS.map(([a], i) => dot(a, 14 + i * 17, 4)).join("")],
    ["full", PAIRS.map(([, b], i) => dot(b, 14 + i * 17, 5)).join("")],
  ),
  scale: draw(
    ["mid", box(8, 34, 56, 16)],
    ["full", box(64, 34, 44, 16)],
    ["ink", "M40 30V20M36 26l4 4 4-4M108 18V54"],
    ["soft", "M8 54v6M64 54v6M108 54v6"],
    ["accent", "M40 14v-5H64v5"],
  ),
  "bars-against-reference": draw(
    AXES,
    ["mid", columns(AGAINST, [0, 2, 4])],
    ["full", columns(AGAINST, [1, 3])],
    ["dashed", "M8 24H114"],
  ),
  "area-against-threshold": draw(
    ["light", under()],
    ["full", "M66 32L72 20L92 26L112 8V32z"],
    ["ink", path(trend())],
    ["dashed", "M8 32H114"],
  ),
  pie: draw(
    ["full", slice(0, 0.42)],
    ["mid", slice(0.42, 0.72)],
    ["light", slice(0.72, 1)],
  ),
  donut: draw(
    ["full", ring(0, 0.42)],
    ["mid", ring(0.42, 0.72)],
    ["light", ring(0.72, 1)],
  ),
  treemap: draw(
    ["full", box(8, 6, 54, 68)],
    ["mid", box(64, 6, 48, 38)],
    ["light", box(64, 46, 28, 28)],
    ["dark", box(94, 46, 18, 28)],
  ),
  "unit-chart": draw(
    ...grid(12, 6, (x, y) => (y * 12 + x > 43 ? "full" : "mid")),
  ),
  waterfall: draw(
    ["dark", box(10, 40, 14, 32) + box(102, 42, 12, 30)],
    ["full", box(29, 24, 14, 16) + box(48, 12, 14, 12)],
    ["light", box(67, 12, 14, 22) + box(86, 34, 14, 8)],
    ["soft", "M8 72H114M24 40h5M43 24h5M62 12h5M81 34h5M100 42h2"],
  ),
  // DG-565: the top item over two drivers, the largest set apart.
  "driver-tree": draw(
    ["soft", "M60 24V33M30 33H90M30 33V44M90 33V44"],
    ["open", box(42, 8, 36, 16) + box(12, 44, 36, 16)],
    ["mid", box(48, 14, 18, 4) + box(18, 50, 16, 4)],
    ["accent", box(72, 44, 36, 16)],
    ["full", box(78, 50, 16, 4)],
  ),
  // DG-565 part D: bands between two stages, the widest set apart.
  flow: draw(
    ["dark", box(8, 8, 6, 40) + box(8, 54, 6, 18)],
    ["dark", box(106, 8, 6, 22) + box(106, 36, 6, 14) + box(106, 56, 6, 16)],
    [
      "light",
      "M14 30C60 30 60 36 106 36V50C60 50 60 48 14 48z" +
        "M14 54C60 54 60 56 106 56V72C60 72 60 72 14 72z",
    ],
    ["mid", "M14 8C60 8 60 8 106 8V30C60 30 60 30 14 30z"],
  ),
  // DG-565 part D: a plain tree, the top item over three items.
  tree: draw(
    ["soft", "M60 24V33M22 33H98M22 33V48M60 33V48M98 33V48"],
    ["open", box(6, 48, 32, 14) + box(44, 48, 32, 14) + box(82, 48, 32, 14)],
    ["accent", box(42, 10, 36, 14)],
    ["mid", box(12, 53, 14, 4) + box(50, 53, 14, 4) + box(88, 53, 14, 4)],
  ),
  // DG-565 part D: names joined by links, the most linked set apart.
  network: draw(
    [
      "soft",
      "M60 40L24 18M60 40L22 62M60 40L98 20M60 40L96 64M98 20L96 64M24 18L22 62",
    ],
    ["mid", dot(24, 18, 6) + dot(22, 62, 6) + dot(98, 20, 6) + dot(96, 64, 6)],
    ["full", dot(60, 40, 9)],
  ),
  // DG-564: a table whose rows each carry a small line.
  "table-with-small-charts": draw(
    ["soft", "M8 28H112M8 50H112M8 72H112"],
    ["mid", box(10, 14, 30, 5) + box(10, 36, 22, 5) + box(10, 58, 34, 5)],
    [
      "ink",
      path([
        [60, 20],
        [72, 16],
        [84, 18],
        [96, 12],
        [108, 14],
      ]),
    ],
    [
      "accent",
      path([
        [60, 40],
        [72, 42],
        [84, 36],
        [96, 38],
        [108, 30],
      ]),
    ],
    [
      "ink",
      path([
        [60, 60],
        [72, 64],
        [84, 62],
        [96, 66],
        [108, 64],
      ]),
    ],
  ),
  histogram: draw(
    [
      "mid",
      SPREAD.map((value, i) =>
        i === 3 ? "" : box(10 + i * 13, 72 - value, 12, value),
      ).join(""),
    ],
    ["full", box(49, 12, 12, 60)],
    ["soft", "M8 72H114"],
  ),
  box: draw(
    [
      "ink",
      BOXES.map(
        ([low, from, , to, high], i) =>
          `M${low} ${16 + i * 24}H${from}M${to} ${16 + i * 24}H${high}`,
      ).join(""),
    ],
    [
      "open",
      [0, 2]
        .map((i) =>
          box(BOXES[i]![1], 8 + i * 24, BOXES[i]![3] - BOXES[i]![1], 16),
        )
        .join(""),
    ],
    ["full", box(30, 32, 30, 16)],
    ["ink", BOXES.map(([, , mid], i) => `M${mid} ${8 + i * 24}v16`).join("")],
  ),
  strip: draw(
    ...[0, 1, 2].map((row): Shape => [
      row === 1 ? "accent" : "soft",
      range(13)
        .map(
          (i) =>
            `M${round(14 + scatter(i + row * 20) * 96)} ${8 + row * 24}v14`,
        )
        .join(""),
    ]),
  ),
  scatter: draw(
    AXES,
    ["dark", CLOUD.filter((_, i) => i % 5 !== 0).join("")],
    ["full", CLOUD.filter((_, i) => i % 5 === 0).join("")],
  ),
  "heat-grid": draw(
    ...grid(
      8,
      5,
      (x, y) =>
        LEVELS[
          Math.min(
            3,
            Math.floor((Math.sin(x * 0.8) + Math.cos(y * 0.9) + 2) * 0.95),
          )
        ]!,
    ),
  ),
  funnel: draw(
    ["light", box(8, 6, 104, 14)],
    ["mid", box(21, 24, 78, 14)],
    ["dark", box(34, 42, 52, 14)],
    ["full", box(45, 60, 30, 14)],
  ),
  "target-bullet": card(
    "82%",
    ["light", box(12, 54, 96, 10)],
    ["full", box(12, 54, 78, 10)],
  ),
  "key-figure": card(
    "2,430",
    ["full", "M12 60L18 48L24 60z"],
    ["mid", box(32, 50, 56, 8)],
  ),
  "multi-baseline": card(
    "128",
    ["full", box(12, 48, 86, 6)],
    ["mid", box(12, 58, 70, 6) + box(12, 68, 58, 6)],
  ),
  pace: card(
    "64%",
    ["light", box(12, 54, 96, 10)],
    ["full", box(12, 54, 62, 10)],
    ["ink", "M58 49v20"],
  ),
  "status-threshold": card(
    "12",
    [
      "full",
      range(4)
        .map((i) => dot(18 + i * 18, 60, 6))
        .join(""),
    ],
    ["light", dot(90, 60, 6)],
  ),
  streak: card(
    "9",
    ["light", box(12, 52, 7, 16)],
    [
      "full",
      range(9)
        .map((i) => box(22 + i * 10, 52, 7, 16))
        .join(""),
    ],
  ),
  forecast: card(
    "128",
    ["light", "M64 62L106 42V70z"],
    ["accent", "M12 68L40 60L64 62"],
    ["dashed", "M64 62L106 56"],
  ),
  "trend-reference": card(
    "128",
    ["soft", "M12 62H106"],
    ["accent", "M12 70L30 64L48 67L66 58L84 60L106 50"],
  ),
  composition: card(
    "128",
    ["full", box(12, 54, 46, 12)],
    ["mid", box(58, 54, 30, 12)],
    ["light", box(88, 54, 20, 12)],
  ),
  movers: draw(
    ["full", box(60, 10, 36, 10) + box(60, 26, 24, 10)],
    ["mid", box(40, 42, 20, 10) + box(28, 58, 32, 10)],
    ["soft", "M60 6V74"],
  ),
  distribution: card("41", ["full", "M12 72C36 72 40 46 60 46S84 72 108 72z"]),
  "ratio-unit": card(
    "3 : 1",
    ["full", box(12, 54, 72, 12)],
    ["light", box(84, 54, 24, 12)],
  ),
  "hero-satellites": card(
    "128",
    ["soft", "M44 46V72M78 46V72"],
    ["full", box(12, 50, 22, 6)],
    ["mid", box(52, 50, 18, 6) + box(86, 50, 20, 6)],
    ["light", box(12, 62, 16, 6) + box(52, 62, 14, 6) + box(86, 62, 14, 6)],
  ),
};

const slide = (x: number, y: number) => box(x, y, 22, 14);
const STORIES: Readonly<Record<StoryStarterId, Drawing>> = {
  "linear-deck": draw(
    ["accent", "M17 40H103"],
    ["full", slide(6, 33)],
    ["open", slide(34, 33) + slide(62, 33) + slide(90, 33)],
  ),
  "walkthrough-with-detours": draw(
    ["accent", "M17 26H103M45 33V57H73V33"],
    ["full", slide(6, 19)],
    ["open", slide(34, 19) + slide(62, 19) + slide(90, 19) + slide(48, 50)],
  ),
  "demo-story": draw(
    ["open", box(8, 8, 104, 64)],
    ["accent", "M42 29H50Q62 29 62 41M74 49H82Q94 49 94 37"],
    ["mid", box(18, 22, 24, 14) + box(82, 22, 24, 14)],
    ["full", box(50, 42, 24, 14)],
  ),
};

const DOTS: Shape = [
  "mid",
  range(11)
    .flatMap((x) => range(7).map((y) => dot(10 + x * 10, 10 + y * 10, 0.8)))
    .join(""),
];
const BLANK_BOARD = draw(DOTS);
const BOARDS: Readonly<Record<string, Drawing>> = {
  "architecture-review": draw(
    DOTS,
    ["open", box(6, 14, 32, 52) + box(44, 14, 32, 52) + box(82, 14, 32, 52)],
    ["full", box(12, 22, 18, 14) + box(88, 22, 18, 14)],
    ["mid", box(50, 22, 18, 14)],
  ),
  "decision-board": draw(
    DOTS,
    ["open", box(6, 10, 50, 60) + box(64, 10, 50, 26) + box(64, 44, 50, 26)],
    ["full", box(12, 20, 16, 12) + box(34, 20, 16, 12) + box(12, 42, 16, 12)],
    ["mid", box(70, 50, 20, 12)],
  ),
};

/** A small table: its first row is the accent. `at`: where its column lines stand, in shares. */
const sheetOf = (
  x: number,
  y: number,
  w: number,
  h: number,
  lines: number,
  at: readonly number[] = [0.45],
): Shape[] => {
  const row = h / (lines + 1);
  return [
    ["paper", box(x, y, w, h)],
    ["full", box(x, y, w, row)],
    [
      "soft",
      range(lines)
        .map((i) => `M${round(x)} ${round(y + row * (i + 1))}h${round(w)}`)
        .join("") +
        at.map((share) => `M${round(x + w * share)} ${y}v${h}`).join(""),
    ],
    ["ink", box(x, y, w, h)],
  ];
};

const BLANK_TABLE_DRAWING = draw(
  ["full", box(14, 26, 28, 13)],
  ["soft", "M14 26h92M14 39h92M14 52h92M42 13v54M74 13v54"],
  ["ink", box(14, 13, 92, 54) + box(14, 26, 28, 13)],
);
const TABLES: Record<string, Drawing> = {
  sheet: draw(
    ["open", "M38 10h30l14 14v46H38z"],
    ["ink", "M68 10v14h14"],
    ["full", box(45, 36, 30, 7)],
    ["soft", "M45 43h30M45 50h30M45 57h30M57 36v26"],
    ["ink", box(45, 36, 30, 26)],
  ),
  tasks: draw(
    ["full", box(20, 13, 9, 9) + box(20, 28, 9, 9)],
    [
      "ink",
      range(4)
        .map(
          (i) =>
            box(20, 13 + i * 15, 9, 9) +
            `M37 ${17.5 + i * 15}h${[44, 56, 38, 50][i]}`,
        )
        .join(""),
    ],
    [
      "soft",
      range(4)
        .map((i) => dot(102, 17.5 + i * 15, 4))
        .join(""),
    ],
  ),
  risks: draw(
    ["light", box(33, 31, 18, 18) + box(33, 49, 36, 18)],
    ["mid", box(33, 13, 18, 18) + box(51, 31, 18, 18) + box(69, 49, 18, 18)],
    ["full", box(51, 13, 36, 18) + box(69, 31, 18, 18)],
    ["soft", "M51 13v54M69 13v54M33 31h54M33 49h54"],
    ["ink", box(33, 13, 54, 54)],
  ),
  decisions: draw(
    ["soft", "M26 23v12M26 45v12M42 22h36M42 44h36M42 66h36"],
    ["full", dot(26, 18, 5) + dot(26, 40, 5)],
    [
      "ink",
      dot(26, 18, 5) +
        dot(26, 40, 5) +
        dot(26, 62, 5) +
        "M42 15h52M42 37h52M42 59h52",
    ],
  ),
  orders: draw(
    ["ink", "M52 34h14M52 46h8v16h6"],
    ...sheetOf(10, 16, 42, 48, 4, [0.4]),
    ...sheetOf(66, 10, 44, 28, 2),
    ...sheetOf(66, 46, 44, 26, 2),
  ),
  plan: draw(
    ["ink", "M50 24h18M50 60h9V30h9"],
    ...sheetOf(10, 10, 40, 28, 2),
    ...sheetOf(10, 46, 40, 26, 2),
    ...sheetOf(68, 18, 42, 44, 4, [0.5]),
  ),
  landscape: draw(
    ["ink", "M42 40h10M78 40h10"],
    ...sheetOf(8, 20, 34, 40, 3),
    ...sheetOf(52, 20, 26, 40, 3, []),
    ...sheetOf(88, 26, 24, 28, 2, []),
  ),
};

/** Templates whose form was read, by their text: a search redraws the tiles on every letter. */
const templateForms = new Map<string, string | null>();
function templateForm(text: string): string | null {
  const known = templateForms.get(text);
  if (known !== undefined) return known;
  const form = loadChart(text).chart?.form ?? null;
  templateForms.set(text, form);
  return form;
}

function drawingOf({ type, id, template }: Tile): Drawing {
  if (type === "story") return STORIES[id as StoryStarterId];
  if (type === "whiteboard") return BOARDS[id] ?? BLANK_BOARD;
  if (type === "table") return TABLES[id] ?? BLANK_TABLE_DRAWING;
  const form = template ? templateForm(template.text) : id;
  // An empty sheet: a template whose form has no drawing yet, or that cannot be read.
  return (form && CHARTS[form]) || draw(AXES);
}

/** The tile's picture, drawn in `currentColor`. */
export function TileDrawing({
  tile,
  className,
}: {
  tile: Tile;
  className?: string;
}) {
  if (tile.type === "diagram")
    return (
      <KindIllustration kind={tile.id as DiagramKind} className={className} />
    );
  if (tile.type === "document")
    return (
      <DocumentKindIllustration
        kind={tile.id as DocumentChoiceId}
        className={className}
      />
    );
  const { shapes, figure } = drawingOf(tile);
  return (
    <svg
      viewBox="0 0 120 80"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {figure ? (
        <text
          x="12"
          y="34"
          fontSize="26"
          className="fill-current font-semibold"
        >
          {figure}
        </text>
      ) : null}
      {shapes.map(([ink, d], i) => (
        <path key={i} {...INKS[ink]} d={d} />
      ))}
    </svg>
  );
}
