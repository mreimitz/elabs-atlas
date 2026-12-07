/**
 * DG-569: the artwork of the design the shown content draws with (its theme chain's effective
 * `artwork`), for the views that draw `design/<slug>` pictures inside it: a decoration's chip and
 * form, an inline illustration's art. A picture resolves through it first, then the tenant
 * default theme (the design state), then the release's file (`design-overrides.ts`). Null: the
 * content has none read, and the default theme answers.
 */
import { createContext, useContext } from "react";
import type { ContentArtwork } from "./design-overrides";

export const ContentArtworkContext = createContext<ContentArtwork>(null);

/** The shown content's own design artwork, or null. */
export function useContentArtwork(): ContentArtwork {
  return useContext(ContentArtworkContext);
}
