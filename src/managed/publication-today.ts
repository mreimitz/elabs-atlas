/**
 * DG-596 (M5): what `TODAY()` means in a published document. The head and the editor use the
 * real day; a publication uses the day it was published, so its numbers read the same whenever
 * it is opened. The page that has the publication puts the day on the references it loads
 * (`DocumentReferences.today`); every body renderer (preview, reading page, paged view, PDF print,
 * a story's excerpt) takes it from there, so no view has to be told and nothing is kept outside
 * the answer.
 */
import { todaySerial } from "../spec/formula/index.mjs";

/** The date serial of the day a publication was published, from its ISO time; undefined if unreadable. */
export function publicationDay(
  publishedAt: string | null | undefined,
): number | undefined {
  if (!publishedAt) return undefined;
  const when = new Date(publishedAt);
  return Number.isNaN(when.getTime()) ? undefined : todaySerial(when);
}
