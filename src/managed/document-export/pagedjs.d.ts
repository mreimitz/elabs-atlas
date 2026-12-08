/** The part of Paged.js 0.4.3 (`node_modules/pagedjs/src`) the print path uses (DG-141). */
declare module "pagedjs" {
  export class Handler {
    constructor(chunker: unknown, polisher: unknown, caller: unknown);
  }
  /** The layout of one page (`chunker/layout.js`), as a handler's `onOverflow` receives it. */
  export interface Layout {
    /** The column gap the page's content overflows into, in px. */
    gap: number;
    /** The offset of the first letter of `node` past `end` (left) or `vEnd` (top), if any. */
    textBreak(
      node: Text,
      start: number,
      end: number,
      vStart: number,
      vEnd: number,
    ): number | undefined;
  }
  export class Polisher {
    /** The sheet the handlers write into (`polisher/polisher.js` `setup`). */
    styleEl?: HTMLStyleElement;
    /** Every stylesheet `insert` added to the document's head, the base styles first. */
    inserted?: HTMLStyleElement[];
    /** Adds a stylesheet to the document's head. */
    insert(css: string): HTMLStyleElement;
    destroy(): void;
  }
  export class Chunker {
    /** Destroys every page from `fromIndex`: its resize observer and its element. */
    removePages(fromIndex?: number): void;
  }
  export class Previewer {
    constructor(options?: Record<string, unknown>);
    polisher: Polisher;
    chunker: Chunker;
    preview(
      content: Node,
      stylesheets: ReadonlyArray<Record<string, string>>,
      renderTo: Element,
    ): Promise<{ total: number }>;
  }
  export function registerHandlers(
    ...handlers: Array<
      new (chunker: unknown, polisher: unknown, caller: unknown) => Handler
    >
  ): void;
}
