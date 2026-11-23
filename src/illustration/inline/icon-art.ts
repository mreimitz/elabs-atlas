/**
 * RS-15 / DG-170: the `icon` slot draws an icon of the illustration set, `<set>/<slug>` (DG-347: the
 * organization pack's set marked `illustration` in its manifest; none, no icon). Those files colour through a
 * `<style>` element with `.cls-N` rules, which the contract forbids, so the rules are folded into
 * attributes first (grey to `var(--ink)`, green to `var(--accent)`) and the result goes through the
 * same sanitiser as any upload.
 */
import { drawingPalette } from "../../themes/drawing-palette.mjs";
import { parseSvgText, sanitiseElement, type SvgElement } from "./sanitise";
import { sets } from "../../icons/pack-icons";

/** DG-347: the pack's illustration icon set, or undefined. */
export const ILLUSTRATION_ICON_SET: string | undefined = sets.find(
  (set) => set.illustration,
)?.name;

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The icon files' own ink and accent are the pack's light palette, which they were drawn in
 * (DG-358: read from the pack, `src/themes/drawing-palette.mjs`, not from the toolkit).
 */
const PACK = drawingPalette();
const COLOURS: Readonly<Record<string, string>> = {
  [PACK.ink.toLowerCase()]: "var(--ink)",
  [PACK.accent.toLowerCase()]: "var(--accent)",
};

/** The icon's URL, or null for a name that is not an icon of the illustration set. */
export function iconArtUrl(name: string | undefined): string | null {
  const set = ILLUSTRATION_ICON_SET;
  if (!name || !set || !name.startsWith(`${set}/`)) return null;
  return SLUG.test(name.slice(set.length + 1)) ? `/icons/${name}.svg` : null;
}

function rulesOf(root: Element): Map<string, Record<string, string>> {
  const rules = new Map<string, Record<string, string>>();
  for (const style of Array.from(root.getElementsByTagName("style"))) {
    const text = style.textContent ?? "";
    const rule = /([^{}]+)\{([^{}]*)\}/g;
    for (let m = rule.exec(text); m; m = rule.exec(text)) {
      const declarations: Record<string, string> = {};
      for (const part of (m[2] ?? "").split(";")) {
        const colon = part.indexOf(":");
        if (colon > 0)
          declarations[part.slice(0, colon).trim()] = part
            .slice(colon + 1)
            .trim();
      }
      for (const selector of (m[1] ?? "").split(",")) {
        const cls = /^\s*\.([A-Za-z0-9_-]+)\s*$/.exec(selector);
        const name = cls?.[1];
        if (name)
          rules.set(name, { ...(rules.get(name) ?? {}), ...declarations });
      }
    }
  }
  return rules;
}

/** The sanitised tree of an icon's SVG text, or null when it cannot be read. */
export function iconTreeFromText(text: string): SvgElement | null {
  const root = parseSvgText(text);
  if (!root) return null;
  const rules = rulesOf(root);
  for (const el of Array.from(root.getElementsByTagName("*"))) {
    const classes = (el.getAttribute("class") ?? "").split(/\s+/);
    for (const cls of classes) {
      const declarations = rules.get(cls);
      if (!declarations) continue;
      for (const [property, value] of Object.entries(declarations)) {
        if (!el.hasAttribute(property))
          el.setAttribute(property, COLOURS[value.toLowerCase()] ?? value);
      }
    }
    el.removeAttribute("class");
    for (const property of ["stroke", "fill"]) {
      const value = el.getAttribute(property);
      const token = value ? COLOURS[value.toLowerCase()] : undefined;
      if (token) el.setAttribute(property, token);
    }
  }
  return sanitiseElement(root);
}
