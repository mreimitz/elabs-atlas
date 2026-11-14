/**
 * DG-296 (criterion 8): how a story part is drawn on paper. The print view of an export
 * (`../document-export/print-view.tsx`) provides `PaperStoryPart`
 * (`../document-export/paper-story-part.tsx`), which shows the live words the Markdown export
 * writes; the reading page provides nothing and draws the thumbnails. A context of its own, with
 * no import of the part reader, keeps `story-part.tsx` out of the figures' import cycle (DG-219,
 * `scripts/tests/core-ui-imports.test.mjs`).
 */
import { createContext, type ComponentType } from "react";
import type { EmbedEntry } from "../document-embeds";

export type PaperStoryPartView = ComponentType<{ entry: EmbedEntry }>;

export const StoryPartPaperContext = createContext<PaperStoryPartView | null>(
  null,
);
