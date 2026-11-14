/**
 * DG-173: plays the contract's declared hover effects on an inline illustration. The asset only
 * declares motion as data (`data-hover`); this module sets state attributes and
 * `illustration-runtime.css` draws them. Nothing in the asset runs.
 *
 * State attributes on `[data-part]`: `data-play` (pointer or keyboard), `data-held` (story),
 * `data-key-active` (keyboard cursor). `data-highlight` (set by slots) also counts as held.
 */
import { stackExplorer } from "./stack-explorer";
import { stackGrowthRuntime } from "./stack-growth";
import type { StackGrowth } from "../kind/stack-geometry";

export interface IllustrationRuntimeOptions {
  growth?: StackGrowth;
  /** Pointer hover and keyboard stepping. Default true. */
  interactive?: boolean;
  /** Force the reduced-motion state; otherwise only the media query decides. */
  reducedMotion?: boolean;
  /** Receives the active part's label. Without it a polite live region is added after the svg. */
  announce?: (text: string) => void;
  /** DG-183: the label announced for a part, when it has one; else `partLabel`. */
  label?: (part: Element) => string | undefined;
  /**
   * DG-183: the active part (the keyboard cursor, else the innermost part under the pointer,
   * whatever its hover effect), or null; called when it changes.
   */
  onActive?: (part: Element | null) => void;
}
export interface IllustrationRuntimeHandle {
  /** Hold the effect on exactly these parts and clear the rest. Unknown ids are ignored. */
  highlight(partIds: readonly string[]): void;
  dispose(): void;
}

const PART = "[data-part]";
/** The decorative floor grid (role `decor`) is never a stop for the keyboard cursor. */
const steppable = (part: Element) => part.getAttribute("data-role") !== "decor";
const hasEffect = (part: Element) => {
  const hover = part.getAttribute("data-hover");
  return hover !== null && hover !== "none";
};
const set = (el: Element, name: string, on: boolean) => {
  if (on) el.setAttribute(name, "");
  else el.removeAttribute(name);
};

/** Text of the part's label slot, else its aria-label, else the humanised part id. */
export function partLabel(part: Element): string {
  const slot = part.querySelector('[data-slot="label"]')?.textContent?.trim();
  if (slot) return slot;
  const aria = part.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  const id = (part.getAttribute("data-part") ?? "")
    .replace(/[-_]+/g, " ")
    .trim();
  return id ? id.charAt(0).toUpperCase() + id.slice(1) : "";
}

export function attachIllustrationRuntime(
  svg: SVGSVGElement,
  options: IllustrationRuntimeOptions = {},
): IllustrationRuntimeHandle {
  const interactive = options.interactive !== false;
  const parts = () => Array.from(svg.querySelectorAll(PART));
  let hovered = new Set<Element>();
  let cursor: Element | null = null;
  let held = new Set<Element>();
  let pointed: Element | null = null;
  let active: Element | null = null;
  const cleanups: (() => void)[] = [];
  const explorer = stackExplorer(svg);
  const growth = stackGrowthRuntime(svg, options.growth, options.reducedMotion);

  const render = () => {
    for (const part of parts()) {
      set(part, "data-play", hovered.has(part) || cursor === part);
      set(part, "data-held", held.has(part));
      set(part, "data-key-active", cursor === part);
    }
    explorer.update([...held, ...hovered, ...(cursor ? [cursor] : [])]);
    growth.update();
    const next = cursor ?? pointed;
    if (next !== active) {
      active = next;
      options.onActive?.(next);
    }
  };

  if (options.reducedMotion) {
    svg.setAttribute("data-reduced-motion", "");
    cleanups.push(() => svg.removeAttribute("data-reduced-motion"));
  }

  if (interactive) {
    const listen = (type: string, fn: (event: Event) => void) => {
      svg.addEventListener(type, fn);
      cleanups.push(() => svg.removeEventListener(type, fn));
    };
    // Only the part under the pointer plays; the empty background plays nothing (owner
    // 2026-10-20: hovering near a drawing must never play the whole illustration).
    listen("pointerover", (event) => {
      const hit = (event.target as Element | null)?.closest?.(PART) ?? null;
      const part = explorer.layerOf(hit) ?? hit;
      pointed = part;
      hovered = new Set(part && hasEffect(part) ? [part] : []);
      render();
    });
    listen("pointerleave", () => {
      pointed = null;
      hovered = new Set();
      render();
    });

    const restore: (() => void)[] = [];
    const ensure = (name: string, value: string) => {
      if (svg.hasAttribute(name)) return;
      svg.setAttribute(name, value);
      restore.push(() => svg.removeAttribute(name));
    };
    ensure("tabindex", "0");
    ensure("role", "group");
    ensure("aria-label", "Illustration. Arrow keys step through its parts.");
    cleanups.push(() => restore.forEach((fn) => fn()));

    let region: HTMLElement | null = null;
    const say = (text: string) => {
      if (options.announce) return options.announce(text);
      if (!region && svg.parentNode) {
        region = svg.ownerDocument.createElement("span");
        region.setAttribute("aria-live", "polite");
        region.setAttribute("role", "status");
        region.setAttribute("data-illustration-live", "");
        region.style.cssText =
          "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";
        svg.parentNode.insertBefore(region, svg.nextSibling);
      }
      if (region) region.textContent = text;
    };
    cleanups.push(() => region?.remove());

    const move = (to: Element | null) => {
      hovered = new Set();
      cursor = to;
      render();
      if (to) {
        const text = options.label?.(to) || partLabel(to);
        if (text) say(text);
      }
    };
    listen("click", (event) => {
      const layer = explorer.layerOf(
        (event.target as Element | null)?.closest?.(PART) ?? null,
      );
      if (layer) move(cursor === layer ? null : layer);
    });
    listen("keydown", (event) => {
      const key = (event as KeyboardEvent).key;
      const list = parts().filter(
        (part) => steppable(part) && explorer.isStop(part),
      );
      if (key === "Escape") {
        hovered = new Set();
        cursor = null;
        render();
        return;
      }
      if (!list.length) return;
      const at = cursor ? list.indexOf(cursor) : -1;
      let next: Element | undefined;
      if (key === "ArrowRight" || key === "ArrowDown")
        next = list[at < 0 ? 0 : Math.min(at + 1, list.length - 1)];
      else if (key === "ArrowLeft" || key === "ArrowUp")
        next = list[at < 0 ? list.length - 1 : Math.max(at - 1, 0)];
      else if (key === "Home") next = list[0];
      else if (key === "End") next = list[list.length - 1];
      else return;
      event.preventDefault();
      move(next ?? null);
    });
    listen("focusout", () => {
      if (cursor) {
        cursor = null;
        render();
      }
    });
  }

  render();
  return {
    highlight(partIds) {
      const wanted = new Set(partIds);
      held = new Set(
        parts().filter((p) => wanted.has(p.getAttribute("data-part") ?? "")),
      );
      render();
    },
    dispose() {
      cleanups.splice(0).forEach((fn) => fn());
      growth.dispose();
      explorer.dispose();
      for (const part of parts()) {
        part.removeAttribute("data-play");
        part.removeAttribute("data-held");
        part.removeAttribute("data-key-active");
      }
      hovered = new Set();
      held = new Set();
      cursor = null;
      pointed = null;
      if (active) options.onActive?.(null);
      active = null;
    },
  };
}
