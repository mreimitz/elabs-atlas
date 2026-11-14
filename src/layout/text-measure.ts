/**
 * Shared text measurement for the in-house layout families (DG-92 `sequence`, DG-94
 * `swimlane-layered`): a deterministic per-character width estimate, a greedy word wrap, the
 * adapter over the shared offscreen probe (`measure-probe.ts`), and the `SizeMap` key scheme by
 * which a family's `measure` records widths for its `layout` (which gets no probe). Pure; the
 * probe adapter touches the DOM only through the probe it is given.
 */
import type { measureProbe, ProbeSpec } from "./measure-probe";

const NARROW = new Set("iljtfI.,:;'|!()[] ");
const WIDE = new Set("mwMW@%");

/**
 * Deterministic per-character width estimate, rounded up to whole px: `base` per average glyph,
 * narrow glyphs 0.55×, wide 1.45×, capitals 1.15×; every glyph `base` when `monospace`.
 */
export function estimateTextWidth(
  text: string,
  base: number,
  monospace = false,
): number {
  let width = 0;
  for (const ch of text) {
    if (monospace) width += base;
    else if (NARROW.has(ch)) width += base * 0.55;
    else if (WIDE.has(ch)) width += base * 1.45;
    else if (ch >= "A" && ch <= "Z") width += base * 1.15;
    else width += base;
  }
  return Math.ceil(width);
}

/**
 * Greedy word wrap at `max` px, per paragraph (`\n`); a word longer than `max` keeps a line of
 * its own. An empty paragraph yields an empty line of width 0.
 */
export function greedyWrap(
  text: string,
  max: number,
  measureLine: (line: string) => number,
): { lines: string[]; widths: number[] } {
  const lines: string[] = [];
  const widths: number[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    let lineW = 0;
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      const w = measureLine(candidate);
      if (line && w > max) {
        lines.push(line);
        widths.push(lineW);
        line = word;
        lineW = measureLine(word);
      } else {
        line = candidate;
        lineW = w;
      }
    }
    lines.push(line);
    widths.push(line ? lineW : 0);
  }
  return { lines, widths };
}

/**
 * A role-based measure over the shared probe: the browser's own width (rounded up) of `text` set
 * in `classOf(role)`, cached by the probe under `${prefix}:${role}:${text}`; `fallback` where the
 * probe has no DOM.
 */
export function probeTextMeasure<R extends string>(
  probe: typeof measureProbe,
  prefix: string,
  classOf: (role: R) => string,
  fallback: (role: R, text: string) => number,
): (role: R, text: string) => number {
  return (role, text) => {
    const spec: ProbeSpec = { className: classOf(role), children: [text] };
    const size = probe(`${prefix}:${role}:${text}`, spec);
    return size ? Math.ceil(size.width) : fallback(role, text);
  };
}

/** The `SizeMap` key a family's `measure` records a text width under. */
export const textWidthKey = (prefix: string, role: string, text: string) =>
  `${prefix}\u0000${role}\u0000${text}`;
