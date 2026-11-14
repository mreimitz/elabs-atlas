/**
 * DG-251 (RS-20 contract §8): the ids and sequences of the figures the Web presentation draws.
 * Every figure registers where it stands in the text (`order`: the start offsets of the
 * includes it sits in, then its own) and how many figures it draws (`count`: a story chapter one
 * per step, every other figure one). In document order each figure takes the next `f-<decimal
 * index>`, a chapter one per step (fixture `06-gallery-sequences`: a 4-step chapter at f-3 is
 * f-3..f-6 and the next figure f-7), unless it carries its own `id`. A figure's sequence is the
 * gallery it stands in (`sequence`, DG-252), else its own steps when it has more than one, else
 * none: it opens alone.
 */

export interface FigureRegistration {
  /** Start offsets: of each include the figure sits in, then its own. */
  readonly order: readonly number[];
  /** How many figures it draws. */
  readonly count: number;
  /** The directive's own id (its first figure; later ones add `-2`, `-3`, …). */
  readonly id?: string;
  /** The gallery it stands in, which makes one sequence of all its figures. */
  readonly sequence?: string;
}

/** One figure: its id and the sequence it opens in (`null`: alone). */
export interface FigurePlace {
  readonly id: string;
  readonly sequence: string | null;
}

/** Which of two figures stands first in the text, by their start offsets. */
export function compareOrder(
  a: readonly number[],
  b: readonly number[],
): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1)
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  return a.length - b.length;
}

/** Each registration's figures, in the order the registrations are given. */
export function figurePlaces(
  registrations: readonly FigureRegistration[],
): FigurePlace[][] {
  const sorted = registrations
    .map((registration, at) => ({ registration, at }))
    .sort((a, b) => compareOrder(a.registration.order, b.registration.order));
  const out: FigurePlace[][] = registrations.map(() => []);
  let index = 0;
  for (const { registration, at } of sorted) {
    const own = `${registration.order.join(".")}`;
    const sequence =
      registration.sequence ?? (registration.count > 1 ? `steps@${own}` : null);
    for (let k = 0; k < registration.count; k += 1) {
      const id = registration.id
        ? k === 0
          ? registration.id
          : `${registration.id}-${k + 1}`
        : `f-${index}`;
      out[at]!.push({ id, sequence });
      index += 1;
    }
  }
  return out;
}

/**
 * DG-252: the sequence of every figure in the gallery that starts at `order` (the start offsets
 * of the includes it sits in, then its own): one key per gallery, so figures of different
 * galleries, or of different included documents, never share a sequence.
 */
export function gallerySequence(order: readonly number[]): string {
  return `gallery@${order.join(".")}`;
}

/** What a figure id may be in the page address. */
export const FIGURE_ID = /^[A-Za-z0-9_-]{1,64}$/;
