/** Types of document-story.mjs (DG-227). */
export declare const DOCUMENT_STORY_KIND: "from-document";
export declare const DOCUMENT_STORY_LIST_ITEMS: number;
export declare const DOCUMENT_STORY_SLIDES_MAX: number;
export declare class DocumentStoryError extends Error {}
export interface DocumentBrand {
  template: string;
  kinds: Record<string, Record<string, unknown>>;
  layouts: Record<string, Record<string, unknown>>;
}
export declare function documentBrand(contract: unknown): DocumentBrand;
export interface DocumentStory {
  text: string;
  slides: { id: string; layout: string }[];
  placeholders: string[];
}
export declare function buildDocumentStory(options: {
  markdown: string;
  contract: unknown;
  documentId: string;
  title?: string;
  fallbackTitle?: string;
  headings?: string[];
  version?: string;
  packageVersion?: string;
}): DocumentStory;
