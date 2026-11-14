/**
 * DG-96 T1 — the box a tree card must be laid out at so it draws exactly as it was measured.
 *
 * A card's natural width is usually fractional (padding plus the title's glyph widths), and so is
 * its 128 px … 240 px clamp at any density but the default (`max-w-60` is 213.12 px at compact,
 * 268.8 px at spacious). The laid-out card must give the title the same width it had when
 * measured, or the title reflows:
 *
 * - narrower (a measurement that rounds DOWN, as `offsetWidth` does about half the time): the
 *   title wraps onto a line the box has no room for;
 * - wider, at the ceiling: a title that wrapped at `max-width` can unwrap and leave an empty band.
 *
 * So the width is the natural border box rounded UP to whole pixels and clamped to the card's
 * computed `max-width`: `Math.min(up(width), max)`. Below the ceiling the title is on one line,
 * and up to one extra pixel cannot change that; at (or within a pixel under) a fractional ceiling
 * the width is the ceiling itself, never the used width, which computed-style rounding can put
 * 1/64 px under it. The height is rounded up (at most one empty pixel under the title).
 *
 * `getComputedStyle` reports the used width and height in CSS pixels, unaffected by the canvas
 * zoom (a transform), as the border box (Tailwind's preflight sets `box-sizing: border-box`). A
 * card that is not laid out (inside `display: none`, or `display: contents`) reports `auto`: then
 * `offsetWidth` / `offsetHeight` are used, and when those are 0 too the card has no box and the
 * result is `undefined` (the family estimates it). Never a non-finite size.
 *
 * The switch-on's canvas measurement must size cards the same way (not with `offsetWidth`).
 */
export function measureTreeCard(
  card: Element,
): { width: number; height: number } | undefined {
  const style = getComputedStyle(card);
  const px = (value: string | undefined) => {
    const n = parseFloat(value ?? "");
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const offset = card as Partial<HTMLElement>;
  const width = px(style.width) ?? px(String(offset.offsetWidth ?? ""));
  const height = px(style.height) ?? px(String(offset.offsetHeight ?? ""));
  if (width === undefined || height === undefined) return undefined;
  const up = (value: number) => Math.ceil(value - 1e-3);
  const max = px(style.maxWidth);
  return {
    // Rounding up past max-width would widen a title wrapped at the ceiling: clamp to the
    // ceiling itself (never the used width, which computed-style rounding can put 1/64 px under
    // it and so narrow the card). The layout takes fractional boxes; the browser snaps both alike.
    width: max !== undefined ? Math.min(up(width), max) : up(width),
    height: up(height),
  };
}

/**
 * DG-96 T3 — `nodes` with every drawn tree card's `measured` box replaced by `measureTreeCard`
 * of its natural size, read in `root` (the React Flow element of the canvas that lays it out).
 *
 * A laid-out card is pinned to its last rect (`TreeCard`'s `size`), so the card itself is not
 * measured: a copy of it, without the pinned size, is laid out beside it (absolutely positioned,
 * hidden, inert; the same ancestors, so the same theme and density), measured and removed in the
 * same task, before anything paints. A card the DOM does not show (no root, Node, not rendered)
 * keeps the box the scene gives it, which the family otherwise estimates.
 */
export function withTreeCardSizes<
  T extends { id: string; type?: string; measured?: unknown },
>(root: ParentNode | null | undefined, nodes: readonly T[]): T[] {
  if (!root || typeof root.querySelector !== "function") return [...nodes];
  // One reflow for the whole scene: every copy is appended first, then all are read, then all
  // are removed (a read between two appends would lay the page out once per card).
  const copies = new Map<string, HTMLElement>();
  for (const node of nodes) {
    if (node.type !== "tree/node") continue;
    const wrapper = root.querySelector<HTMLElement>(
      `.react-flow__node[data-id="${CSS.escape(node.id)}"]`,
    );
    const card = wrapper?.querySelector<HTMLElement>('[data-slot="tree-node"]');
    if (!wrapper || !card) continue;
    const copy = card.cloneNode(true) as HTMLElement;
    for (const key of ["width", "height", "min-width", "max-width"])
      copy.style.removeProperty(key);
    copy.style.position = "absolute";
    copy.style.left = "0";
    copy.style.top = "0";
    copy.style.visibility = "hidden";
    copy.setAttribute("aria-hidden", "true");
    copy.setAttribute("inert", "");
    wrapper.append(copy);
    copies.set(node.id, copy);
  }
  try {
    const sizes = new Map(
      [...copies].map(([id, copy]) => [id, measureTreeCard(copy)] as const),
    );
    return nodes.map((node) => {
      const size = sizes.get(node.id);
      return size ? { ...node, measured: size } : node;
    });
  } finally {
    for (const copy of copies.values()) copy.remove();
  }
}

/** Read the theme/density chrome once; source text, including hidden nodes, supplies the sizes. */
export function treeCardMetrics(root: ParentNode | null | undefined) {
  if (typeof document === "undefined" || !document.body) return undefined;
  const card = root?.querySelector<HTMLElement>('[data-slot="tree-node"]');
  const probe = card
    ? (card.cloneNode(false) as HTMLElement)
    : document.createElement("div");
  if (!card) probe.className = "border p-3 gap-2 min-w-32 max-w-60";
  probe.removeAttribute("style");
  Object.assign(probe.style, {
    position: "absolute",
    visibility: "hidden",
    pointerEvents: "none",
  });
  probe.setAttribute("aria-hidden", "true");
  probe.setAttribute("inert", "");
  const title = document.createElement("div");
  title.className = "text-caption font-medium";
  const body = document.createElement("div");
  body.className = "text-meta font-normal gap-1";
  probe.append(title, body);
  (card?.parentElement ?? document.body).append(probe);
  try {
    const style = getComputedStyle(probe);
    const number = (value: string, fallback: number) =>
      Number.isFinite(parseFloat(value)) ? parseFloat(value) : fallback;
    return {
      paddingX:
        number(style.paddingLeft, 12) + number(style.borderLeftWidth, 1),
      paddingY: number(style.paddingTop, 12) + number(style.borderTopWidth, 1),
      gap: number(style.rowGap, 8),
      detailGap: number(getComputedStyle(body).rowGap, 4),
      titleLine: number(getComputedStyle(title).lineHeight, 18),
      bodyLine: number(getComputedStyle(body).lineHeight, 16),
      minWidth: number(style.minWidth, 128),
      maxWidth: number(style.maxWidth, 240),
    };
  } finally {
    probe.remove();
  }
}
