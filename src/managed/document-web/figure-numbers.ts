/**
 * DG-374 (RS-33 contract 2 section 5): "Figure N" in the Web presentation, in document order.
 * Each drawn figure registers with the text it stands in (`numberingRoot`): its element and what
 * numbering reads of it (`NumberedItem`). The registry orders the figures by their place in the
 * page (not by when they were drawn), merges a gallery's consecutive items into one gallery, and
 * numbers them with `numberFigures`: a decorative image gets no number, a gallery one with
 * lettered items, a story of several steps one number per step. Only the Web presentation's
 * figures register (`useWebBlock`), so the Pages view and the PDF carry no number.
 *
 * DG-375's figures tab reads what this numbers: each numbered figure (a gallery as one) marks
 * its element with `figureMarks` (`data-figure-number`, `data-figure-caption`), which the rail's
 * `figuresIn` lists.
 */
import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { numberFigures, type NumberedItem } from "./figure-rules";
import { FIGURE_CAPTION, FIGURE_NUMBER } from "./web-outline";

const LABEL_LEAD = /^\s*Figure\s+/;

/**
 * The marks the figures tab reads on a numbered figure's element: its number as the caption line
 * says it, without "Figure " (`3`, `10a`), and its caption when it is text (else the rail reads
 * the figure's caption line). None without a number.
 */
export function figureMarks(
  label: string | null | undefined,
  caption?: unknown,
): Record<string, string> {
  const number = label?.replace(LABEL_LEAD, "").trim();
  if (!number) return {};
  const text =
    typeof caption === "string" ? caption.replace(/\s+/g, " ").trim() : "";
  return {
    [FIGURE_NUMBER]: number,
    ...(text ? { [FIGURE_CAPTION]: text } : {}),
  };
}

/** One registered figure. `gallery`: the gallery block it is an item of. */
export interface FigureEntry {
  element: Element;
  item: NumberedItem;
  gallery?: string;
}

/** A figure's number: its label, and a story's label per step. */
export interface FigureNumber {
  label: string | null;
  each?: string[];
}

/**
 * The numbers of `entries` given in document order: consecutive items of one gallery count as
 * one gallery, each item taking its letter.
 */
export function numberEntries(
  entries: readonly Omit<FigureEntry, "element">[],
): FigureNumber[] {
  const items: NumberedItem[] = [];
  const at: { index: number; letter?: number }[] = [];
  entries.forEach((entry, k) => {
    const previous = entries[k - 1];
    if (entry.gallery && previous?.gallery === entry.gallery) {
      const gallery = items.at(-1)!;
      gallery.count = (gallery.count ?? 0) + 1;
      at.push({ index: items.length - 1, letter: gallery.count - 1 });
      return;
    }
    items.push(
      entry.gallery ? { directive: "gallery", count: 1 } : { ...entry.item },
    );
    at.push({
      index: items.length - 1,
      ...(entry.gallery ? { letter: 0 } : {}),
    });
  });
  const labels = numberFigures(items);
  return at.map(({ index, letter }) => {
    const label = labels[index]!;
    if (letter !== undefined) return { label: label.each?.[letter] ?? null };
    return label.each ? { label: label.label, each: label.each } : label;
  });
}

const inOrder = (a: FigureEntry, b: FigureEntry) =>
  a.element === b.element
    ? 0
    : a.element.compareDocumentPosition(b.element) & 4
      ? -1
      : 1;

const NONE: FigureNumber = { label: null };

class Registry {
  private entries = new Set<FigureEntry>();
  private numbers = new Map<FigureEntry, FigureNumber>();
  private listeners = new Set<() => void>();
  private queued = false;

  add(entry: FigureEntry) {
    this.entries.add(entry);
    this.queue();
    return () => {
      this.entries.delete(entry);
      this.numbers.delete(entry);
      this.queue();
    };
  }

  numberOf(entry: FigureEntry | null): FigureNumber {
    return (entry && this.numbers.get(entry)) ?? NONE;
  }

  /** The one number of the gallery `gallery`: its first item's, without the letter. */
  galleryNumber(gallery: string | null): string | null {
    if (!gallery) return null;
    for (const [entry, number] of this.numbers)
      if (entry.gallery === gallery && number.label)
        return number.label.replace(/[a-z]+$/, "");
    return null;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Numbers every registered figure again, once for all the figures drawn in one pass. */
  private queue() {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.renumber();
    });
  }

  renumber() {
    const ordered = [...this.entries].sort(inOrder);
    const numbers = numberEntries(ordered);
    const next = new Map<FigureEntry, FigureNumber>();
    ordered.forEach((entry, k) => {
      const old = this.numbers.get(entry);
      const now = numbers[k]!;
      next.set(
        entry,
        old && JSON.stringify(old) === JSON.stringify(now) ? old : now,
      );
    });
    this.numbers = next;
    for (const listener of this.listeners) listener();
  }
}

const registries = new WeakMap<Element, Registry>();

/** The element a figure is numbered within: the Web presentation's text. */
export function numberingRoot(element: Element | null): Element | null {
  return (
    element?.closest(
      '[data-slot="markdown-preview"][data-presentation="web"]',
    ) ?? null
  );
}

/** The registry of `root`, made on first use. */
export function figureRegistry(root: Element): Registry {
  let registry = registries.get(root);
  if (!registry) {
    registry = new Registry();
    registries.set(root, registry);
  }
  return registry;
}

const idle = {
  subscribe: () => () => {},
  numberOf: () => NONE,
  galleryNumber: () => null,
};

/**
 * The number of the figure drawn at `ref` (null while unknown, or with `item` null: a figure
 * that takes no number). `gallery`: the gallery block the figure is an item of.
 */
export function useFigureNumber(
  ref: { current: Element | null },
  item: NumberedItem | null,
  gallery?: string,
): FigureNumber {
  const [state, setState] = useState<{
    registry: Registry;
    entry: FigureEntry;
  } | null>(null);
  const key = item ? JSON.stringify([item, gallery ?? null]) : null;
  useLayoutEffect(() => {
    const root = numberingRoot(ref.current);
    if (!root || !item || !ref.current) return;
    const registry = figureRegistry(root);
    const entry: FigureEntry = {
      element: ref.current,
      item,
      ...(gallery ? { gallery } : {}),
    };
    setState({ registry, entry });
    const remove = registry.add(entry);
    return () => {
      remove();
      setState(null);
    };
    // `key` stands for `item` and `gallery`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ref]);
  const source = state?.registry ?? idle;
  return useSyncExternalStore(
    source.subscribe,
    () => source.numberOf(state?.entry ?? null),
    () => NONE,
  );
}

/**
 * The one number of the gallery drawn at `ref` (`Figure 10`, its items `10a`, `10b`), null while
 * none of its items is numbered or outside the Web presentation. `gallery`: its block's id.
 */
export function useGalleryNumber(
  ref: { current: Element | null },
  gallery: string | null,
): string | null {
  const [registry, setRegistry] = useState<Registry | null>(null);
  useLayoutEffect(() => {
    const root = gallery ? numberingRoot(ref.current) : null;
    setRegistry(root ? figureRegistry(root) : null);
  }, [ref, gallery]);
  const source = registry ?? idle;
  return useSyncExternalStore(
    source.subscribe,
    () => source.galleryNumber(gallery),
    () => null,
  );
}
