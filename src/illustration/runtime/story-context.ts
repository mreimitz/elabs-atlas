import { createContext } from "react";
import type { StoryPartMap } from "./story-parts";
/**
 * The active story step's part targets (elementId to part ids), or null. An inline illustration
 * inside element `id` reads `context?.get(id)` and calls `handle.highlight(parts ?? [])`.
 */
export const IllustrationStoryContext = createContext<StoryPartMap | null>(
  null,
);
