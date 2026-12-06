/**
 * DG-533 invariant 2: an approval the server refused because the change brings back an ID the
 * whiteboard deleted earlier, in words that say what to do next.
 *
 * The server answers that refusal as any refused content (`validation-failed`, HTTP 422), each
 * problem in the dialect's own words with the dialect's code (whiteboard-source.mjs, `reused-id`).
 * The code decides; the sentence only supplies the ID. A body without problems (an older server's
 * message alone) falls back to the dialect's fixed wording. Any other refusal returns null and
 * keeps its ordinary message.
 */
import { isManagedApiError } from "../managed/client";

const REUSED =
  /The ID "((?:[^"\\]|\\.)*)" belonged to something deleted earlier/;

/** The sentence shown for a refused approval that reuses `id`. */
export function reusedIdRefusalText(id: string): string {
  return `This change brings back ${id}, which was deleted from the whiteboard. Copy the whiteboard again and suggest the change from the new copy.`;
}

/** The ID a refusal's text names as deleted earlier, or null. */
export function reusedIdOf(text: string): string | null {
  const match = REUSED.exec(text);
  if (!match) return null;
  try {
    return JSON.parse(`"${match[1]}"`) as string;
  } catch {
    return null;
  }
}

/**
 * The words for `error` when it is the server refusing a whiteboard change that brings back a
 * deleted ID; null for every other error.
 */
export function whiteboardReusedIdRefusal(error: unknown): string | null {
  if (!isManagedApiError(error)) return null;
  if (error.code !== "validation-failed") return null;
  const problems = Array.isArray(error.problems) ? error.problems : [];
  const coded = problems.find((p) => p?.code === "reused-id");
  if (coded) {
    const id =
      typeof coded.message === "string" ? reusedIdOf(coded.message) : null;
    return id ? reusedIdRefusalText(id) : REUSED_UNNAMED;
  }
  // Fallback: no coded problem; the message alone in the dialect's wording.
  const id = reusedIdOf(error.message);
  return id ? reusedIdRefusalText(id) : null;
}

/** The sentence for a coded refusal whose ID the sentence does not show. */
const REUSED_UNNAMED =
  "This change brings back something that was deleted from the whiteboard. Copy the whiteboard again and suggest the change from the new copy.";
