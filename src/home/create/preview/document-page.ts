/**
 * DG-580: the first page of a document that is not saved yet, laid out by the export itself and
 * kept apart from everything else in the app. Paged.js styles every page in the document from
 * the head, so a preview left in the page would restyle an open Pages view and be restyled by
 * it. The finished first page moves into a shadow root with its own copy of the styles, and the
 * layout is taken down at once.
 */
import type {
  PrintDocumentInput,
  PrintLayout,
} from "../../../managed/document-export/print-document";

/** Only the last of several fast choices is shown, so previews are laid out one by one. */
let queue: Promise<unknown> = Promise.resolve();

const PAGED_STYLE = "style[data-pagedjs-inserted-styles]";

/** The app's own styles, for a shadow root: the document's, without any page layout's. */
function appStyles(): (HTMLStyleElement | HTMLLinkElement)[] {
  return Array.from(
    document.querySelectorAll<HTMLStyleElement | HTMLLinkElement>(
      'style, link[rel="stylesheet"]',
    ),
  )
    .filter((style) => !style.matches(PAGED_STYLE) && !style.disabled)
    .map((style) => style.cloneNode(true) as HTMLStyleElement);
}

/** A page layout's rules as they stand (Paged.js inserts some one by one), for a shadow root. */
function pageStyles(layout: PrintLayout): HTMLStyleElement {
  const style = document.createElement("style");
  style.textContent = layout
    .styles()
    .flatMap((element) => Array.from(element.sheet?.cssRules ?? []))
    .map((rule) => rule.cssText)
    .join("\n")
    .replaceAll(":root", ":host");
  return style;
}

/** The page with the elements around it that carry its design, and none of its siblings. */
function withAncestors(page: HTMLElement, top: HTMLElement): HTMLElement {
  let node = page.cloneNode(true) as HTMLElement;
  for (
    let parent = page.parentElement;
    parent;
    parent = parent === top ? null : parent.parentElement
  ) {
    const copy = parent.cloneNode(false) as HTMLElement;
    copy.append(node);
    node = copy;
  }
  // The print surface stands off screen; its copy is the picture.
  node.removeAttribute("style");
  return node;
}

/** Everything a shadow root needs to show the page, with the page's own size in CSS px. */
export interface FirstPage {
  nodes: Node[];
  width: number;
  height: number;
  ready: (root: ShadowRoot) => Promise<void>;
}

/** DG-552: what a preview of a stored document sets besides its text. */
export type PageChoice = Pick<
  PrintDocumentInput,
  "design" | "images" | "convertedCharts"
>;

async function layOut(
  text: string,
  name: string,
  signal: AbortSignal,
  count: number,
  choice: PageChoice,
): Promise<FirstPage[]> {
  signal.throwIfAborted();
  const { layoutPrintDocument } =
    await import("../../../managed/document-export/print-document");
  const layout = await layoutPrintDocument({
    text,
    name,
    references: null,
    images: null,
    ...choice,
    apart: true,
    signal,
  });
  try {
    if (!layout.pages.length) throw new Error("The document has no page.");
    return layout.pages.slice(0, count).map((page) => ({
      nodes: [
        ...appStyles(),
        pageStyles(layout),
        withAncestors(page, layout.surface),
      ],
      width: page.offsetWidth,
      height: page.offsetHeight,
      ready: async (root) => {
        await Promise.all(
          Array.from(root.querySelectorAll("link"), (link) =>
            link.sheet
              ? null
              : new Promise<void>((resolve) => {
                  link.onload = link.onerror = () => resolve();
                }),
          ),
        );
      },
    }));
  } finally {
    layout.cleanup();
  }
}

/** The first `count` pages of `text`, laid out after every earlier preview layout has ended. */
export function firstPages(
  text: string,
  name: string,
  signal: AbortSignal,
  count: number,
  choice: PageChoice = {},
): Promise<FirstPage[]> {
  const turn = queue.then(() => layOut(text, name, signal, count, choice));
  queue = turn.catch(() => undefined);
  return turn;
}

/** The first page alone. */
export async function firstPage(
  text: string,
  name: string,
  signal: AbortSignal,
  choice: PageChoice = {},
): Promise<FirstPage> {
  return (await firstPages(text, name, signal, 1, choice))[0]!;
}
