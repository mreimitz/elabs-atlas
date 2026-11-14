import type { ReactNode } from "react";
import { StoryHighlightContext } from "../../story/highlight-context";
import type { StoryPartMap } from "./story-parts";
import { IllustrationStoryContext } from "./story-context";

/**
 * DG-173: the canvas's story contexts in one element: the lit edges (DG-138) and the active
 * step's illustration parts, so a canvas adds the part map without nesting another provider.
 */
export function StoryHighlightProviders({
  litEdges,
  parts,
  children,
}: {
  litEdges: ReadonlySet<string> | null;
  parts: StoryPartMap | null;
  children: ReactNode;
}) {
  return (
    <StoryHighlightContext.Provider value={litEdges}>
      <IllustrationStoryContext.Provider value={parts}>
        {children}
      </IllustrationStoryContext.Provider>
    </StoryHighlightContext.Provider>
  );
}
