/** Types of chart-links.mjs: the rows of a flow and a network read as links (DG-565 part D). */
export declare const LINK_FORMS: readonly ["flow", "network"];
export declare function isLinkForm(form: string | null | undefined): boolean;
export declare const LINK_LIMITS: { readonly names: number };

/** Why a row draws no link. */
export type LinkLeftOut =
  "empty" | "self" | "no-amount" | "not-positive" | "over-limit" | "loop";

export interface ReadLink {
  source: string;
  target: string;
  /** The amounts of its rows added up; null when none has one (a network only). */
  value: number | null;
  /** The data rows it was read from, counted from 0. */
  rows: number[];
}

export interface ReadLinks {
  /** The names in the order they first appear. */
  names: string[];
  links: ReadLink[];
  skipped: { row: number; from: string; to: string; reason: LinkLeftOut }[];
}

export declare function readLinks(
  rows: readonly (readonly unknown[])[],
  at: { from: number; to: number; amount: number },
  options?: { flow?: boolean },
): ReadLinks;
export declare function linksOfChart(chart: unknown): ReadLinks | null;
export declare function checkLinks(report: unknown, context: unknown): void;
