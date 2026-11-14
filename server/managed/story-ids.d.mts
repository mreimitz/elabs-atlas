/** Types of story-ids.mjs: the story envelope's save-time id pass (DG-287 scope 3). */
import type { StoryElementKind } from "./story-envelope.mjs";

export interface StoryIdAdded {
  kind: StoryElementKind;
  id: string;
  /** The element's first line in the input. */
  line: number;
}

export function addStoryIds(
  text: string,
  options?: {
    /** `length` characters [a-z0-9]; defaults to the platform CSPRNG. */
    randomId?: (length: number) => string;
    /** Ids a new id must not take, such as those of the version the save replaces. */
    reserved?: Iterable<string>;
  },
): { text: string; added: StoryIdAdded[] };

export function storyIdsOf(text: string): string[];
export function envelopeIdsOf(text: string): string[];
