/**
 * Tree registration primes title, body and relationship fonts before measurement. Card widths
 * come only from source titles and common per-depth chrome; body text contributes height.
 * Browser theme/density metrics are read once, so hidden descendants need no DOM boxes and
 * collapsing a branch cannot change the dimensions of the remaining cards.
 */
import { mountProbe } from "../measure-probe";
import { TREE_NODE_TYPE, type TreeNodeData } from "../../spec/flow-spec/tree";
import { treeCardMetrics } from "../../nodes/tree/tree-measure";
import type { LayoutFamily, LayoutProbe, LayoutScene, SizeMap } from "./index";
import {
  crossLabelText,
  TREE_TEXT_CLASS,
  treeFamily,
  probeTreeMeasure,
  measureTreeCards,
} from "./tree";

/** The longest the layout waits for the faces its text needs (as for an ERD). */
export const TREE_PRIME_TIMEOUT_MS = 1500;

/** The browser seams, injectable for tests. */
export interface TreePrimeEnv {
  /** Theme and density: part of the memo key. */
  context(): string;
  /** The computed CSS `font` of `className` with `text` laid out; `null`: no DOM. */
  font(className: string, text: string): string | null;
  /** `document.fonts.load`. */
  load(font: string, text: string): Promise<unknown>;
  timeoutMs: number;
}

function browserEnv(): TreePrimeEnv | null {
  if (typeof document === "undefined" || !document.body || !document.fonts)
    return null;
  return {
    context: () =>
      [
        document.documentElement.getAttribute("data-theme"),
        document.documentElement.getAttribute("data-density"),
      ].join("|"),
    font: (className, text) => {
      const host = mountProbe(document, {
        className: `whitespace-pre ${className}`,
        children: [text],
      });
      try {
        const span = host.firstElementChild ?? host;
        const style = getComputedStyle(span);
        return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      } finally {
        host.remove();
      }
    },
    load: (font, text) => document.fonts.load(font, text),
    timeoutMs: TREE_PRIME_TIMEOUT_MS,
  };
}

// Mirrors primeErdFonts (erd-fonts.ts), whose lines are keyed by ERD text role: serving the tree from it would change its signature, not just add an export.
/** Memoised string sets (bounded, least recently used first). */
const primed = new Map<string, Promise<void> | true>();
const PRIMED_LIMIT = 8;

function remember(key: string, value: Promise<void> | true): void {
  primed.delete(key);
  primed.set(key, value);
  while (primed.size > PRIMED_LIMIT) {
    const oldest = primed.keys().next().value;
    if (oldest === undefined) break;
    primed.delete(oldest);
  }
}

/** Forget every primed set (tests). */
export function resetTreeFontPriming(): void {
  primed.clear();
}

/** Every string the tree family measures: card titles and cross-link labels. */
export function treeTexts(scene: LayoutScene): string[] {
  const out = new Set<string>();
  for (const node of scene.nodes)
    if (node.type === TREE_NODE_TYPE) {
      const title = (node.data as Partial<TreeNodeData> | undefined)?.title;
      if (typeof title === "string" && title) out.add(title);
    }
  for (const edge of scene.edges) {
    const label =
      edge.type === "tree/link" && typeof edge.data?.label === "string"
        ? edge.data.label
        : crossLabelText(edge);
    if (label) out.add(label);
  }
  return [...out].sort();
}

/** Loads the faces the scene's text needs; resolves when loaded or after the timeout. */
export async function primeTreeFonts(
  scene: LayoutScene,
  env: TreePrimeEnv | null = browserEnv(),
): Promise<{ late?: Promise<void> }> {
  if (!env) return {};
  const text = treeTexts(scene).join(" ");
  if (!text) return {};
  const body = scene.nodes
    .flatMap((node) => {
      const data = node.data as Partial<TreeNodeData>;
      return node.type === TREE_NODE_TYPE
        ? [
            data.description ?? "",
            ...(data.details ?? []).flatMap((d) => [d.label, d.value]),
          ]
        : [];
    })
    .filter(Boolean)
    .join(" ");
  const className = TREE_TEXT_CLASS.title;
  const key = `${env.context()}\u0001${className}\u0000${text}\u0000${body}`;
  const known = primed.get(key);
  if (known !== undefined) remember(key, known);
  if (known === true) return {};
  let pending = known;
  if (!pending) {
    const font = env.font(className, text);
    if (!font) return {};
    const bodyFont = body ? env.font(TREE_TEXT_CLASS.body, body) : null;
    pending = Promise.all([
      env.load(font, text),
      ...(bodyFont ? [env.load(bodyFont, body)] : []),
    ])
      .catch(() => undefined)
      .then(() => {
        if (primed.has(key)) primed.set(key, true);
      });
    remember(key, pending);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), env.timeoutMs);
  });
  const first = await Promise.race([pending.then(() => "loaded"), timedOut]);
  clearTimeout(timer);
  return first === "timeout" ? { late: pending } : {};
}

/** Measure full-source cards using current browser font, spacing and density metrics. */
export function measureTreeScene(
  scene: LayoutScene,
  probe: LayoutProbe,
): SizeMap {
  const sizes = new Map(treeFamily.measure(scene, probe));
  const metrics = treeCardMetrics(scene.root);
  for (const [id, size] of measureTreeCards(
    scene,
    probeTreeMeasure(probe),
    metrics,
  ))
    sizes.set(id, size);
  return sizes;
}

/** Drop stale React Flow boxes; the full-source measurement is authoritative. */
export function withoutCardBoxes(scene: LayoutScene): LayoutScene {
  return {
    ...scene,
    nodes: scene.nodes.map((node) => {
      if (node.type !== TREE_NODE_TYPE) return node;
      const { measured: _m, width: _w, height: _h, ...rest } = node;
      void _m;
      void _w;
      void _h;
      return rest;
    }),
  };
}

/** The `tree` family as registered: its own placement, primed fonts, full-source depth sizing. */
export const registeredTreeFamily: LayoutFamily = {
  ...treeFamily,
  prepare: (scene) => primeTreeFonts(scene),
  measure: measureTreeScene,
  layout: (scene, sizes, options) =>
    treeFamily.layout(withoutCardBoxes(scene), sizes, options),
  relayout: (scene, sizes, options) =>
    treeFamily.relayout(withoutCardBoxes(scene), sizes, options),
};
