/** Types of story-save-problems.mjs: the helpers the studio shares with the server. */

export function isUnfinishedFinding(
  diagnostic: { code?: string; severity?: string } | null | undefined,
): boolean;

export function unfinishedSentence(
  text: string,
  issue: {
    message?: string;
    slide?: string | null;
    range?: unknown;
  },
): string;

export function unfinishedSlides(
  revision: { diagnostics?: readonly unknown[] } | null | undefined,
): string[];
