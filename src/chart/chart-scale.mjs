/**
 * DG-557: the scale form, one bar cut into named segments from one value to another, with marks,
 * a bracket, a limit and an axis that can be shortened. Pure and React free: the same chart and
 * width always give the same drawing, so where every label stands is tested without a browser
 * (scripts/tests/chart-scale.test.mjs). `chart-scale-bar.tsx` draws the result.
 *
 * Exports
 * - `scaleDrawing(chart, marks, values)` what is drawn, every text written: the segments, the
 *   domain, the marks, the axis labels and the text alternative (`description`).
 * - `scalePosition(drawing, width)` where a value stands, in pixels from the left.
 * - `scaleLayout(drawing, width)` the whole drawing in pixels.
 * - `scaleRows(chart)` the segments of the data, and the rows that are none.
 *
 * Rules
 * - The first value column is where a segment starts, the second where it ends. With one value
 *   column a segment starts where the one before it ends.
 * - No text is cut. A label that would run into another stands higher, one that is too long
 *   wraps, and a segment's name that has no room in the bar is written in a key under the axis.
 */
import { chartWords, sayChart } from "../spec/chart-language.mjs";
import {
  decimalsOf,
  formatChartNumber,
  formatChartX,
  xWriting,
} from "../spec/chart-values.mjs";
import { scaleDesign } from "./chart-design-options.mjs";

/** The height of the bar, in pixels. */
export const SCALE_BAR_HEIGHT = 56;
/** What lies after the shortening takes this much of the width before it. */
const SHORTENED = 0.6;
/** Where the break is drawn in the shortened part. */
const BREAK_AT = 0.82;
/** The sizes of the texts; `char` is the estimated width of one character. */
const SMALL = Object.freeze({ size: 12, line: 15, char: 6.3 });
const STRONG = Object.freeze({ size: 13, line: 16, char: 7.4 });
const NAME_LINES = 3;
/** The least space between two texts. */
const GAP = 8;
/** The widest a label over the bar and one under the axis get before they wrap. */
const LABEL_WIDTH = 230;
const TICK_WIDTH = 130;

/** Black on a light colour, white on a dark one, in every theme. */
function inkOn(fill) {
  return `oklch(from ${fill} calc((0.65 - l) * 1000) 0 0)`;
}

/** The colours the theme has words for; `ink` is readable on `fill`. */
const TONES = Object.freeze({
  positive: ["var(--success)", "var(--success-foreground)"],
  warning: ["var(--warning)", "var(--warning-foreground)"],
  negative: ["var(--destructive)", "var(--destructive-foreground)"],
  neutral: ["var(--chart-mono-4)", inkOn("var(--chart-mono-4)")],
});
const CHART_COLOURS = 12;

/** The colour of a segment from its cell: a tone's word or the number of a chart colour. */
function toneOf(cell) {
  const word = String(cell ?? "")
    .trim()
    .toLowerCase();
  if (Object.hasOwn(TONES, word))
    return { tone: word, fill: TONES[word][0], ink: TONES[word][1] };
  const number = Number(/^(?:var\(--chart-)?(\d{1,2})\)?$/.exec(word)?.[1]);
  if (number >= 1 && number <= CHART_COLOURS) {
    const fill = `var(--chart-${number})`;
    return { tone: `${number}`, fill, ink: inkOn(fill) };
  }
  return { tone: "neutral", fill: TONES.neutral[0], ink: TONES.neutral[1] };
}

/** The segments of the data, from low to high, and how many rows are none. */
export function scaleRows(chart) {
  const at = (key) =>
    chart.data.columns.findIndex((column) => column.key === key);
  const { x, y } = chart.encoding;
  const name = at(x);
  const [first, second] = [at(y[0]), y.length > 1 ? at(y[1]) : -1];
  const { tone, stripes } = scaleDesign(chart);
  const rows = chart.data.rows.map((row, index) => ({
    index,
    name: row[name],
    from: second < 0 ? null : row[first],
    to: second < 0 ? row[first] : row[second],
    tone: tone === null ? null : row[at(tone)],
    hatched:
      stripes !== null &&
      String(row[at(stripes)] ?? "")
        .trim()
        .toLowerCase() === "hatch",
  }));
  if (second < 0) {
    const ends = rows
      .filter((row) => typeof row.to === "number")
      .sort((a, b) => a.to - b.to);
    ends.forEach((row, index) => {
      row.from = index === 0 ? Math.min(0, row.to) : ends[index - 1].to;
    });
  }
  const segments = rows
    .filter(
      ({ from, to }) =>
        typeof from === "number" && typeof to === "number" && to > from,
    )
    .sort((a, b) => a.from - b.from || a.index - b.index);
  return { segments, left: rows.length - segments.length };
}

const same = (text) => text.toLowerCase().replace(/\s+/g, "");

/**
 * What a scale draws. `marks` are the marks of the step (`panel.marks`); the axis is made for all
 * of the chart's marks, so it stands still when a step hides one.
 */
export function scaleDrawing(chart, marks, values) {
  const words = chartWords(chart.language);
  const design = scaleDesign(chart);
  const rows = scaleRows(chart);
  const column = chart.data.columns.find(
    (item) => item.key === chart.encoding.x,
  );
  const number = (value) => {
    const text = formatChartNumber(value, {
      ...values,
      decimals: Math.max(values.decimals, decimalsOf(value)),
    });
    return values.unit ? `${text} ${values.unit}` : text;
  };
  const segments = rows.segments.map((row) => ({
    key: `${row.index}`,
    name: formatChartX(row.name, column.type, xWriting(chart)),
    from: row.from,
    to: row.to,
    range: `${number(row.from)} – ${number(row.to)}`,
    hatched: row.hatched,
    ...toneOf(row.tone),
  }));
  const placeOf = (name, end) =>
    rows.segments.find((row) => row.name === name)?.[end];
  const spanOf = (mark) => {
    const ends =
      mark.axis === "x"
        ? [
            placeOf(mark.from, "from"),
            placeOf(mark.to, "to"),
            placeOf(mark.from, "to"),
            placeOf(mark.to, "from"),
          ]
        : [mark.from, mark.to];
    if (ends.some((end) => typeof end !== "number")) return null;
    return [Math.min(...ends), Math.max(...ends)];
  };
  const onAxis = [
    0,
    ...segments.flatMap(({ from, to }) => [from, to]),
    ...design.labels.map(({ value }) => value),
    ...chart.marks.flatMap((mark) =>
      mark.kind === "reference-line"
        ? [mark.value]
        : mark.kind === "range"
          ? (spanOf(mark) ?? [])
          : [],
    ),
  ];
  const low = Math.min(...onAxis);
  const high = Math.max(...onAxis);
  const domain = [low, high > low ? high : low + 1];
  const shortened =
    design.shorten !== null && design.shorten > low && design.shorten < high
      ? design.shorten
      : null;

  // The limit is the last reference line of the chart, also at a step that hides it.
  const lines = chart.marks.filter((mark) => mark.kind === "reference-line");
  const last = lines.reduce(
    (most, line) => (most === null || line.value >= most.value ? line : most),
    null,
  );
  const limitId = design.limit ? (last?.id ?? null) : null;
  const points = marks.referenceLines.map((line) => {
    const value = number(line.value);
    return {
      id: line.id,
      at: line.value,
      label: line.label,
      // A label that says the number already is not followed by it.
      value: same(line.label).includes(same(value)) ? null : value,
      limit: line.id === limitId,
      said: [
        sayChart(line.id === limitId ? words.limitAt : words.markAt, { value }),
        line.label,
      ]
        .filter(Boolean)
        .join(": "),
    };
  });
  const brackets = marks.ranges.flatMap((range) => {
    const span = spanOf(range);
    return span === null
      ? []
      : [
          {
            id: range.id,
            from: span[0],
            to: span[1],
            label: range.label,
            said: sayChart(words.segment, {
              name: range.label || words.range,
              from: number(span[0]),
              to: number(span[1]),
            }),
          },
        ];
  });
  const bounds = [...new Set(segments.flatMap(({ from, to }) => [from, to]))];
  const ticks =
    design.labels.length > 0
      ? design.labels.map(({ value, label }) => ({
          at: value,
          text: label ?? number(value),
        }))
      : bounds.map((value) => ({ at: value, text: number(value) }));
  ticks.sort((a, b) => a.at - b.at);

  const sentences = [
    ...segments.map(({ name, from, to }) =>
      sayChart(words.segment, { name, from: number(from), to: number(to) }),
    ),
    ...points.map(({ said }) => said),
    ...brackets.map(({ said }) => said),
    ...(shortened === null
      ? []
      : [sayChart(words.axisShortened, { value: number(shortened) })]),
  ];
  return {
    segments,
    domain,
    shortened,
    points,
    brackets,
    ticks,
    empty: segments.length === 0 ? words.noData : null,
    description: sentences.map((sentence) => `${sentence}.`).join(" "),
  };
}

/** Where a value stands, in pixels from the left of a drawing this wide. */
export function scalePosition({ domain: [low, high], shortened }, width) {
  if (shortened === null)
    return (value) => ((value - low) / (high - low)) * width;
  const before = width / (1 + SHORTENED);
  return (value) =>
    value <= shortened
      ? ((value - low) / (shortened - low)) * before
      : before + ((value - shortened) / (high - shortened)) * (width - before);
}

/** The text in lines of at most `width` pixels; a word longer than a line goes on in the next. */
function wrap(text, width, { char }) {
  const room = Math.max(4, Math.floor(width / char));
  const lines = [];
  let line = "";
  let broken = false;
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && `${line} ${word}`.length <= room) {
      line = `${line} ${word}`;
      continue;
    }
    if (line) lines.push(line);
    while (word.length > room) {
      broken = true;
      lines.push(word.slice(0, room));
      word = word.slice(room);
    }
    line = word;
  }
  if (line) lines.push(line);
  return { lines, broken };
}

const widthOf = (rows) =>
  Math.max(0, ...rows.map(({ text, style }) => text.length * style.char));
const heightOf = (rows) => rows.reduce((sum, { style }) => sum + style.line, 0);

/** A box in pixels: from `left` to `right`, and how far from the bar it starts and ends. */
const meets = (a, b, gap) =>
  a.left < b.right + gap &&
  b.left < a.right + gap &&
  a.near < b.far + 2 &&
  b.near < a.far + 2;
const runsInto = (line, box) =>
  line.x > box.left && line.x < box.right && line.to > box.near;

/**
 * The place of a box `wide` by `high` at `x`: as near to the bar as it fits, beside no other box,
 * and where it can be helped neither over another one's line nor with its own line through a box.
 */
function placeBox(
  { x, wide, high, least, anchors, width },
  boxes,
  lines,
  next,
) {
  const lefts = [
    ...new Set(
      anchors.map((anchor) => {
        const left =
          anchor === "end"
            ? x - GAP - wide
            : anchor === "start"
              ? x + GAP
              : x - wide / 2;
        return Math.min(Math.max(left, 0), Math.max(0, width - wide));
      }),
    ),
  ];
  const levels = [least, ...boxes.map((box) => box.far + 4)]
    .filter((level) => level >= least)
    .sort((a, b) => a - b);
  let best = null;
  for (const near of levels)
    for (const [order, left] of lefts.entries()) {
      const box = { left, right: left + wide, near, far: near + high };
      if (boxes.some((other) => meets(box, other, GAP))) continue;
      const crossed =
        lines.filter((line) => runsInto(line, box)).length +
        boxes.filter((other) => runsInto({ x, to: near }, other)).length +
        next.filter((later) => later > box.left && later < box.right).length;
      const cost = crossed * 10_000 + near + order / 10;
      if (best === null || cost < best.cost) best = { box, cost };
    }
  return best.box;
}

/** The rows of a box as texts: the middle of each and its baseline, counted from the box' top. */
function written(rows, box, top) {
  let y = top;
  return rows.map(({ text, style, part }) => {
    y += style.line;
    return {
      text,
      part,
      size: style.size,
      x: (box.left + box.right) / 2,
      y: y - 4,
    };
  });
}

/**
 * The drawing in pixels, `width` wide. `height` is the height of the drawing; `keyed` are the
 * segments whose name is written in the key under it.
 */
export function scaleLayout(drawing, width) {
  const at = scalePosition(drawing, width);
  const [, high] = drawing.domain;
  const breakAt =
    drawing.shortened === null
      ? null
      : at(drawing.shortened) + (at(high) - at(drawing.shortened)) * BREAK_AT;

  // Over the bar: the marks' labels, then the brackets over them.
  const boxes = [];
  const lines = [];
  const rowsOf = ({ label, value, limit }) => [
    ...wrap(
      label,
      Math.min(width, LABEL_WIDTH),
      limit ? STRONG : SMALL,
    ).lines.map((text) => ({
      text,
      style: limit ? STRONG : SMALL,
      part: "label",
    })),
    ...(value === null
      ? []
      : [
          {
            text: value,
            style: limit && label ? SMALL : STRONG,
            part: "value",
          },
        ]),
  ];
  const inOrder = drawing.points
    .map((point) => ({ ...point, x: at(point.at) }))
    .sort((a, b) => a.x - b.x);
  const points = inOrder.map((point, index) => {
    const rows = rowsOf(point);
    const box = placeBox(
      {
        x: point.x,
        wide: widthOf(rows),
        high: heightOf(rows),
        least: 16,
        anchors: point.limit ? ["end", "centre"] : ["centre", "end", "start"],
        width,
      },
      boxes,
      lines,
      inOrder.slice(index + 1).map(({ x }) => x),
    );
    boxes.push(box);
    lines.push({ x: point.x, to: box.near });
    return { ...point, rows, box };
  });
  const brackets = drawing.brackets
    .map((bracket) => ({
      ...bracket,
      left: at(bracket.from),
      right: at(bracket.to),
    }))
    .sort((a, b) => a.right - a.left - (b.right - b.left))
    .map((bracket) => {
      const span = bracket.right - bracket.left;
      const rows = wrap(
        bracket.label,
        Math.min(width, Math.max(LABEL_WIDTH, span)),
        STRONG,
      ).lines.map((text) => ({ text, style: STRONG, part: "label" }));
      const wide = widthOf(rows);
      const middle = (bracket.left + bracket.right) / 2;
      const left = Math.min(
        Math.max(middle - wide / 2, 0),
        Math.max(0, width - wide),
      );
      const outer = {
        left: Math.min(left, bracket.left),
        right: Math.max(left + wide, bracket.right),
      };
      const levels = [10, ...boxes.map((box) => box.far + 6)].sort(
        (a, b) => a - b,
      );
      const high = heightOf(rows) + 10;
      const near = levels.find((level) => {
        const box = { ...outer, near: level, far: level + high };
        return (
          !boxes.some((other) => meets(box, other, 2)) &&
          !lines.some((line) => runsInto(line, box))
        );
      });
      const box = { ...outer, near, far: near + high };
      boxes.push(box);
      return { ...bracket, rows, box, text: { left, right: left + wide } };
    });
  const top = Math.ceil(Math.max(8, ...boxes.map((box) => box.far + 4)));
  const bottom = top + SCALE_BAR_HEIGHT;

  // In the bar: each segment, with its name where it has room.
  const limit = points.find((point) => point.limit);
  const segments = drawing.segments.map((segment) => {
    const left = at(segment.from);
    const right = at(segment.to);
    // A name stands left of the break and beside the limit.
    const end = Math.min(
      right,
      breakAt !== null && breakAt > left && breakAt < right
        ? breakAt - 8
        : right,
      limit && limit.x > left && limit.x <= right ? limit.x - 4 : right,
    );
    const { lines: name, broken } = wrap(segment.name, end - left - 12, STRONG);
    const fits =
      !broken && name.length <= NAME_LINES && end - left >= 5 * STRONG.char;
    const first =
      top + SCALE_BAR_HEIGHT / 2 - ((name.length - 1) * STRONG.line) / 2 + 4.5;
    return {
      ...segment,
      left,
      right,
      lines: fits
        ? name.map((text, index) => ({
            text,
            x: (left + end) / 2,
            y: first + index * STRONG.line,
          }))
        : [],
    };
  });

  // Under the bar: the axis labels; one without room stands a row lower.
  const below = [];
  const ticks = drawing.ticks.map((tick) => {
    const x = at(tick.at);
    const rows = wrap(tick.text, Math.min(width, TICK_WIDTH), SMALL).lines.map(
      (text) => ({ text, style: SMALL, part: "tick" }),
    );
    const box = placeBox(
      {
        x,
        wide: widthOf(rows),
        high: heightOf(rows),
        least: 8,
        anchors: ["centre"],
        width,
      },
      below,
      [],
      [],
    );
    below.push(box);
    return {
      at: tick.at,
      x,
      to: bottom + box.near,
      lines: written(rows, box, bottom + box.near),
    };
  });

  return {
    width,
    height: Math.ceil(
      bottom + Math.max(10, ...below.map((box) => box.far)) + 2,
    ),
    top,
    bottom,
    breakAt,
    segments,
    points: points.map(({ rows, box, ...point }) => ({
      ...point,
      box,
      from: top - box.near + 2,
      lines: written(rows, box, top - box.far),
    })),
    brackets: brackets.map(({ rows, box, text, ...bracket }) => ({
      ...bracket,
      box,
      y: top - box.near - 6,
      lines: written(rows, text, top - box.far),
    })),
    ticks,
    keyed: segments
      .filter(({ name, lines: inside }) => name !== "" && inside.length === 0)
      .map(({ key }) => key),
  };
}
