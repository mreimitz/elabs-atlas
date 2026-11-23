/** Types of document-heading-ids.mjs: the heading-id rules of a document save (DG-137, DG-144). */

export const GENERATED_HEADING_ID: RegExp;
export const MOVE_HEADING_MAX: number;
export function codeSpans(text: string): [start: number, end: number][];
export function headingIdsOf(text: string): string[];
export function lostHeadingIds(
  typed: string,
  head: string,
): (heading: { level: number; text: string }) => string | undefined;
export function moveHeadingIdsToEnd(typed: string, head?: string): string;
export function prepareMarkdownForSave(typed: string, head?: string): string;
/** DG-317: a server write's text: ids added to id-less headings, every other character kept. */
export function addMissingHeadingIds(
  sent: string,
  head?: string,
  options?: {
    randomId?: (length: number) => string;
    reuseId?: (
      heading: { level: number; text: string },
      index: number,
    ) => string | undefined;
  },
): { text: string; insertions: [offset: number, length: number][] };
export function diagnosticsInSent<T>(
  diagnostics: T[],
  insertions: [offset: number, length: number][],
): T[];
export function diagnosticsInStored<T>(
  diagnostics: T[],
  insertions: [offset: number, length: number][],
): T[];
