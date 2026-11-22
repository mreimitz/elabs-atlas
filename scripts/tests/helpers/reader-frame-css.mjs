/**
 * DG-372: read `web-grid.css` the way a browser does for one container width, without a browser.
 * JSDOM parses `@container` rules but never applies them and has no layout. `styledAt` keeps the
 * container rules whose condition holds for a container `pane` px wide (unwrapped, in their
 * place in the cascade) and drops the rest, so `getComputedStyle` gives that width's values.
 * `resolveTracks` sizes a `grid-template-columns` value for the width with the CSS Grid track
 * sizing steps that apply to fixed, `minmax()` and `fr` tracks (initialize, maximize, expand
 * flexible tracks; no track here has an intrinsic size, so content never changes the result), and
 * returns every named line's position. Lengths are px, rem (16 px), `cqi` and `cqw` of the
 * container, with `calc()`, `min()`, `max()` and `round(down, ...)`. A value the evaluator
 * cannot read fails the test instead of guessing.
 */
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const REM = 16;

/** Whether a container query condition (`(width >= 960px) and (width < 1040px)`) holds. */
export function conditionHolds(condition, pane) {
  let text = condition.replace(
    /\(\s*width\s*(>=|<=|<|>)\s*([\d.]+)(px|rem)\s*\)/g,
    (_, op, value, unit) => {
      const limit = Number(value) * (unit === "rem" ? REM : 1);
      const holds =
        op === ">="
          ? pane >= limit
          : op === "<="
            ? pane <= limit
            : op === "<"
              ? pane < limit
              : pane > limit;
      return holds ? "T" : "F";
    },
  );
  assert.match(
    text,
    /^[TF()\sandor]+$/,
    `a condition the test can read: ${condition}`,
  );
  for (;;) {
    const next = text
      .replace(/\(\s*([TF])\s*\)/g, "$1")
      .replace(/([TF])\s+and\s+([TF])/, (_, a, b) =>
        a === "T" && b === "T" ? "T" : "F",
      )
      .replace(/^([TF])\s+or\s+([TF])/, (_, a, b) =>
        a === "T" || b === "T" ? "T" : "F",
      );
    if (next === text) break;
    text = next;
  }
  assert.match(
    text.trim(),
    /^[TF]$/,
    `a condition the test can read: ${condition}`,
  );
  return text.trim() === "T";
}

/**
 * The stylesheet as it applies in a container `pane` px wide: every `@container` rule naming
 * `container` (or no name) is kept or dropped by its condition; other containers' rules
 * (`atlas-columns`, sized by the block, not the pane) are dropped unless `inner` gives their
 * width too.
 */
export function flatten(css, pane, inner = {}) {
  const dom = new JSDOM(`<!doctype html><style>${css}</style>`);
  const sheet = dom.window.document.styleSheets[0];
  const out = [];
  for (const rule of sheet.cssRules) {
    if (rule.constructor.name !== "CSSContainerRule") {
      out.push(rule.cssText);
      continue;
    }
    const match = /^([a-z][\w-]*)?\s*(.*)$/s.exec(rule.conditionText.trim());
    const name = match[1] ?? "atlas-web";
    const width = name === "atlas-web" ? pane : inner[name];
    if (width === undefined || !conditionHolds(match[2], width)) continue;
    for (const child of rule.cssRules) out.push(child.cssText);
  }
  return out.join("\n");
}

/** A document styled by `css` as it applies in a container `pane` px wide. */
export function styledAt(css, pane, markup, inner = {}) {
  const dom = new JSDOM(
    `<!doctype html><html><head><style>${flatten(css, pane, inner)}</style></head><body>${markup}</body></html>`,
  );
  return {
    document: dom.window.document,
    style: (element) => dom.window.getComputedStyle(element),
  };
}

/** `var(--name)` replaced by the element's computed custom properties, recursively. */
export function substitute(value, style) {
  let text = value;
  for (let depth = 0; depth < 10 && text.includes("var("); depth += 1)
    text = text.replace(/var\(\s*(--[\w-]+)\s*\)/g, (_, name) => {
      const found = style.getPropertyValue(name).trim();
      assert.ok(found, `${name} is set`);
      return `(${found})`;
    });
  assert.ok(!text.includes("var("), `every variable resolves: ${value}`);
  return text;
}

/** A length expression (`calc(round(down, max(0px, (1039px - 1016px) / 2), 1px) + 48px)`) in px. */
export function length(expression, pane) {
  const tokens = expression.match(
    /[\d.]+(?:px|rem|cqi|cqw)?|[a-z-]+\(|[()+\-*/,]|[a-z]+/g,
  );
  assert.ok(tokens, `a length: ${expression}`);
  let at = 0;
  const peek = () => tokens[at];
  const take = (expected) => {
    const token = tokens[at];
    if (expected !== undefined)
      assert.equal(token, expected, `"${expected}" in ${expression}`);
    at += 1;
    return token;
  };
  const args = () => {
    const values = [sum()];
    while (peek() === ",") {
      take(",");
      values.push(sum());
    }
    take(")");
    return values;
  };
  const atom = () => {
    const token = take();
    if (token === "(") {
      const value = sum();
      take(")");
      return value;
    }
    if (token === "-") return -atom();
    if (token === "calc(") return args()[0];
    if (token === "max(") return Math.max(...args());
    if (token === "min(") return Math.min(...args());
    if (token === "round(") {
      assert.equal(take(), "down", `round(down, ...) in ${expression}`);
      take(",");
      const [value, step] = args();
      return Math.floor(value / step) * step;
    }
    const number = /^([\d.]+)(px|rem|cqi|cqw)?$/.exec(token);
    assert.ok(number, `a value the test can read: "${token}" in ${expression}`);
    const value = Number(number[1]);
    return number[2] === "rem"
      ? value * REM
      : number[2] === "cqi" || number[2] === "cqw"
        ? (value * pane) / 100
        : value;
  };
  const product = () => {
    let value = atom();
    while (peek() === "*" || peek() === "/")
      value = take() === "*" ? value * atom() : value / atom();
    return value;
  };
  function sum() {
    let value = product();
    while (peek() === "+" || peek() === "-")
      value = take() === "+" ? value + product() : value - product();
    return value;
  }
  const value = sum();
  assert.equal(at, tokens.length, `the whole of ${expression} is read`);
  return value;
}

/** Splits a template at its top level: `[names]` groups and track sizes. */
function parts(template) {
  const out = [];
  let depth = 0;
  let current = "";
  for (const char of template.trim()) {
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth -= 1;
    if (/\s/.test(char) && depth === 0) {
      if (current) out.push(current);
      current = "";
    } else current += char;
  }
  if (current) out.push(current);
  return out;
}

/**
 * The positions of a template's named lines in a container `pane` px wide (the grid fills the
 * container's content box), and the sum of its tracks.
 */
export function resolveTracks(template, pane) {
  const tracks = [];
  const names = [[]];
  for (const part of parts(template)) {
    if (part.startsWith("[")) {
      names[tracks.length].push(...part.slice(1, -1).trim().split(/\s+/));
      continue;
    }
    const minmax = /^minmax\((.+)\)$/s.exec(part);
    let [min, max] = minmax ? splitTop(minmax[1]) : [part, part];
    const fr = /^([\d.]+)fr$/.exec(max.trim());
    assert.ok(
      !/fr$/.test(min.trim()),
      `a flexible minimum is not used: ${part}`,
    );
    const base = length(min, pane);
    tracks.push(
      fr
        ? { base, limit: base, flex: Number(fr[1]) }
        : { base, limit: Math.max(base, length(max, pane)), flex: 0 },
    );
    names.push([]);
  }
  // Maximize: the free space goes to the tracks equally, each frozen at its growth limit.
  let free = pane - tracks.reduce((total, track) => total + track.base, 0);
  for (;;) {
    const growing = tracks.filter((track) => track.base < track.limit);
    if (free <= 1e-9 || growing.length === 0) break;
    const share = free / growing.length;
    for (const track of growing) {
      const grow = Math.min(share, track.limit - track.base);
      track.base += grow;
      free -= grow;
    }
  }
  // Expand flexible tracks: the leftover space, by flex factor, never under a base size.
  let flexible = tracks.filter((track) => track.flex > 0);
  for (;;) {
    const fixed = tracks
      .filter((track) => !flexible.includes(track))
      .reduce((total, track) => total + track.base, 0);
    const factors = flexible.reduce((total, track) => total + track.flex, 0);
    if (!flexible.length) break;
    const fr = Math.max(0, pane - fixed) / Math.max(1, factors);
    const under = flexible.filter((track) => track.base > fr * track.flex);
    if (under.length === 0) {
      for (const track of flexible) track.base = fr * track.flex;
      break;
    }
    flexible = flexible.filter((track) => !under.includes(track));
  }
  const lines = {};
  let position = 0;
  names.forEach((group, index) => {
    for (const name of group) lines[name] = position;
    if (index < tracks.length) position += tracks[index].base;
  });
  return { lines, total: position, tracks: tracks.map((track) => track.base) };
}

function splitTop(text) {
  const out = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += char;
  }
  out.push(current.trim());
  assert.equal(out.length, 2, `minmax() of two values: ${text}`);
  return out;
}

/** DG-374 (RS-33 contract 2 section 4): the aside stands in the lane group of the paragraph before. */
export const READER_MARKUP =
  '<div data-slot="markdown-preview" data-presentation="web"><div data-slot="documentation-prose" data-variant="document"><div data-web-lane-group="paragraph#0" data-role="paragraph" style="--atlas-lane-rows:1"><div data-web-block="paragraph#0" data-role="paragraph" data-track="body"></div><div data-web-lane-stack=""><div data-web-block="aside#0" data-role="aside" data-track="body" data-lane-track="margin"></div></div></div><div data-web-block="table#0" data-role="table" data-track="wide"></div></div></div>';

/**
 * The reader's tracks in a container `pane` px wide, as `web-grid.css` draws them, in the shape
 * of `resolveFrame` and `tracks.cases.json`, plus the full track's pads and the tracks' sum.
 */
export function cssFrame(css, pane) {
  const { document, style } = styledAt(css, pane, READER_MARKUP);
  const prose = style(
    document.querySelector('[data-slot="documentation-prose"]'),
  );
  const template = substitute(
    prose.getPropertyValue("grid-template-columns"),
    prose,
  );
  const { lines, total } = resolveTracks(template, pane);
  const lane = "lane-start" in lines;
  const pad = (name) =>
    length(substitute(prose.getPropertyValue(name), prose), pane);
  return {
    pane,
    rail: "rail-start" in lines,
    lane,
    textStart: lines["body-start"],
    textEnd: lines["body-end"],
    laneStart: lane ? lines["lane-start"] : null,
    laneEnd: lane ? lines["lane-end"] : null,
    wideStart: lines["wide-start"],
    wideEnd: lines["wide-end"],
    text: lines["body-end"] - lines["body-start"],
    laneWidth: lane ? lines["lane-end"] - lines["lane-start"] : 0,
    wide: lines["wide-end"] - lines["wide-start"],
    total,
    fullStart: lines["full-start"],
    fullEnd: lines["full-end"],
    padStart: pad("--atlas-reader-pad-start"),
    padEnd: pad("--atlas-reader-pad-end"),
    // The column a margin block's box stands in: its stack's where the stack draws one.
    marginColumn: ((block) => {
      const stack = block.closest("[data-web-lane-stack]");
      const box = stack && style(stack).display !== "contents" ? stack : block;
      return style(box).getPropertyValue("grid-column");
    })(document.querySelector('[data-lane-track="margin"]')),
  };
}
