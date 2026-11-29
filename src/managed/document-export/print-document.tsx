/**
 * DG-141 steps 5 and 6: printing a document as a branded PDF. `printDocument(input)` draws the
 * document's print view (`print-view.tsx`), waits until every figure, story, part and image has
 * loaded or failed into its note, lays it out in pages (`paged-layout.ts`, Paged.js), opens the
 * browser's print dialog ("Save as PDF") and removes everything it added.
 *
 * Input (`PrintDocumentInput`):
 * - `text`: the document's text as saved, front matter included. The front matter gives the
 *   audience (`audience: customer`, else internal), the kind (its export style decides whether
 *   the footer says "Internal"), and the cover's title, customer, author and version. DG-166:
 *   it also gives the design (`design:`, else the kind's export style's, else plain), which
 *   sets the cover (with `type`, `category` and `subtitle` where the design shows them), the
 *   running boxes, the contents page, the body's print styles and the artwork.
 * - `name`: the document's name, the title when the front matter has none.
 * - `references`: the document's resolved references (`useDocumentReferences`), as the reading
 *   page draws them; null: every embed shows its note.
 * - `images`: where `asset:` images come from (`assetSourceOf`); absent: none are drawn.
 * - `ownerName`: the owner's display name, the author when the front matter has none.
 * - `publicationNumber`: the publication's number when a publication is printed; the version
 *   when the front matter has none (absent too: "Draft").
 * - `customerLogo`: an image URL for the cover's customer logo; absent: no logo (its source is a
 *   follow-up of DG-139).
 * - `exportDate`: the cover's date; absent: now.
 * - `signal`: aborts the print (the promise rejects with an `AbortError`).
 * - `settleTimeout`: how long to wait for figures, parts, images and fonts, ms (default 60 000);
 *   after it the layout goes ahead with what has loaded. Laying out the pages gets the same time
 *   again and fails with a `TimeoutError` past it. A cancel ends every wait at once, so a request
 *   that never ends cannot hold the print, or the one-print lock (`PrintBusyError`), for longer.
 *
 * Where it draws: on a print surface of its own, a `div` appended to `document.body`, outside
 * the app's React tree, kept off screen (fixed, far left), `inert` and hidden from assistive
 * technology, so the editor, its selection, focus and undo history are never touched. It is the
 * same document, not an iframe, because Paged.js writes its page styles into the document it
 * runs in and measures there; while the dialog is open a print-only style shows that surface
 * alone. The surface uses the pack's light theme: paper is light whatever the app's theme.
 *
 * A customer print fails closed. The document's own text and every text it includes are drawn as
 * the Markdown export's filter leaves them (`customer-text.ts`); a text the filter refuses
 * refuses the print (`CustomerExportError`). After the layout, a surface that still holds an
 * internal mark, or text that looks like one, refuses it too, before any dialog opens.
 *
 * One print at a time: a call while another runs rejects with `PrintBusyError` (its message is
 * written for the person). Each run's surface and print-only style are its own
 * (`data-print-run`). An abort while the dialog is open rejects with an `AbortError`.
 */
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { AssetSource } from "../document-assets";
import type { DocumentReferences } from "../document-embeds";
import { documentChosenDesign } from "../../../server/managed/document-kinds.mjs";
import { readFrontMatter } from "../document-front-matter";
import { CustomerExportError, looksInternal } from "./customer-plan";
import { printSource } from "./customer-text";
import {
  coverFields,
  designOf,
  exportAudienceOf,
  exportStyleOf,
  footerMarkOf,
  type CoverFields,
  type ExportAudience,
} from "./cover-fields";
import { documentDesign, type DocumentDesign } from "./designs";
import type { DocumentCoverMark } from "./designs/cover-logo";
import type { DesignPlacement } from "./designs/types";
import {
  designDiagramFrame,
  type DiagramFrame,
} from "../figures/diagram-frame";
import { contentLinks } from "../../spec/theme-resolution.mjs";
import {
  designOverrides,
  designPlacementsOf,
} from "../../catalog/design-overrides";
import { insertChapterArt } from "./designs/page-art";
import { layoutPages } from "./paged-layout";
import {
  abortReason,
  createSettleTracker,
  domQuiet,
  imagesSettled,
  within,
} from "./print-settle";
import {
  anchorHeadings,
  numberSteps,
  paperLinks,
  placeFootnotes,
  printHeadings,
  PrintView,
  paperTree,
  type PrintHeading,
} from "./print-view";
import { LIGHT_THEME } from "../../themes/app-theme";

export interface PrintDocumentInput {
  text: string;
  name: string;
  references: DocumentReferences | null;
  images?: AssetSource | null;
  ownerName?: string | null;
  publicationNumber?: number | null;
  customerLogo?: string | null;
  exportDate?: Date;
  signal?: AbortSignal;
  settleTimeout?: number;
  /**
   * DG-141 step 7: runs once the print is laid out, before the print dialog opens (the export
   * record is written here). A rejection opens no dialog and rejects `printDocument` with it.
   */
  beforePrint?: () => Promise<void>;
}

export interface PrintLayout {
  /** The print surface (`data-slot="document-print-surface"`). */
  surface: HTMLElement;
  /** The laid-out pages, in order. */
  pages: HTMLElement[];
  audience: ExportAudience;
  cover: CoverFields;
  /** DG-166: the design the document was laid out in. */
  design: DocumentDesign;
  /** The contents entries; empty for a design without a contents page. */
  contents: PrintHeading[];
  /** False when the wait for figures and parts timed out. */
  settled: boolean;
  /** Opens the print dialog; resolves once it has closed. */
  print(signal?: AbortSignal): Promise<void>;
  /** Removes the surface and every style the print added. Safe to call twice. */
  cleanup(): void;
  /**
   * Turns the layout's page styles on or off. They apply to every laid-out page in the
   * document, so a layout kept for a tab not shown has them off (`remembered-pages.ts`).
   */
  showStyles(shown: boolean): void;
}

const SURFACE_STYLE = [
  "position: fixed",
  "left: -100000px",
  "top: 0",
  // The width of a page's text (A4 less the page frame's 18mm sides, `print.css`): a figure
  // that measures its box (a chart) is drawn at the width it is printed at.
  "width: 174mm",
  "pointer-events: none",
].join("; ");

/** While printing, this run's print surface alone is shown, in the page flow. */
const printOnlyCss = (run: string) => {
  const own = `[data-slot="document-print-surface"][data-print-run="${run}"]`;
  return `@media print {
  body > :not(${own}) { display: none !important; }
  html, body { height: auto !important; overflow: visible !important; }
  ${own} {
    position: static !important; left: auto !important; width: auto !important;
  }
}`;
};

let runs = 0;
let printing = false;

/** A print was asked for while another one is still being prepared or open. */
export class PrintBusyError extends Error {
  constructor() {
    super(
      "Atlas is already preparing a print. Finish or cancel that one, then try again.",
    );
    this.name = "PrintBusyError";
  }
}

/** Whether the laid-out surface still shows anything internal (a customer print refuses it). */
function showsInternal(surface: HTMLElement): boolean {
  return (
    surface.querySelector('[data-slot^="document-internal"]') !== null ||
    looksInternal(surface.textContent ?? "")
  );
}

/** How long `print` waits for the dialog to close before it lets go, ms. */
const DIALOG_CAP = 10 * 60_000;
/** How long the print waits for what it draws to load, ms (`settleTimeout`). */
const SETTLE_TIMEOUT = 60_000;
/** The longest the print waits for a drawing to stop moving, ms. */
const DRAWING_STILL_CAP = 5_000;

function aborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    requestAnimationFrame(() => finish());
    // A hidden tab draws no frames.
    setTimeout(finish, 100);
  });
}

async function fontsReady(): Promise<void> {
  await document.fonts?.ready.catch(() => undefined);
}

/** The tenant's default document design, read only when a print needs it; null without one. */
async function tenantDefaultDesign(): Promise<string | null> {
  try {
    const [{ managedClient }, { defaultDesignName }] = await Promise.all([
      import("../store"),
      import("../design-default"),
    ]);
    return await defaultDesignName(managedClient(), "document-design");
  } catch {
    return null;
  }
}

/**
 * DG-328 D1: the art placements of the published document design `name` the document resolves
 * to (`designs/zones.ts`): pinned to the front matter's `design-version:` when the document
 * names this design itself, else its highest published version. Null when the tenant holds no
 * published design of that name or the read fails; the frozen layout or the code family's
 * placements then draw (`designPlacementsOf`).
 */
async function publishedDesignPlacements(
  name: string,
  frontMatter: Record<string, unknown> | null,
): Promise<readonly DesignPlacement[] | null> {
  try {
    const [{ managedClient }, { loadPublishedDocumentDesign }] =
      await Promise.all([import("../store"), import("./designs/zones")]);
    const link = contentLinks("document", frontMatter).design;
    const pin = link?.name === name ? link.pin : null;
    const design = await loadPublishedDocumentDesign(
      managedClient(),
      name,
      pin,
    );
    return design?.placements ?? null;
  } catch {
    return null;
  }
}

/**
 * DG-467: the default frame the published document design `name` the document resolves to gives
 * its diagram embeds (`figures.diagram-frame`), read as `publishedDesignPlacements` reads it (the
 * loader keeps one read for both). Null when it chooses none or the read fails: an embed without
 * a frame then draws as before.
 */
async function publishedDiagramFrame(
  name: string,
  frontMatter: Record<string, unknown> | null,
): Promise<DiagramFrame | null> {
  try {
    const [{ managedClient }, { loadPublishedDocumentDesign }] =
      await Promise.all([import("../store"), import("./designs/zones")]);
    const link = contentLinks("document", frontMatter).design;
    const pin = link?.name === name ? link.pin : null;
    const design = await loadPublishedDocumentDesign(
      managedClient(),
      name,
      pin,
    );
    return designDiagramFrame(design?.manifest);
  } catch {
    return null;
  }
}

/**
 * DG-328 G: the cover logo of the published document design `name` the document resolves to (as
 * `publishedDesignPlacements` reads it; the loader keeps one read for both): the design's own
 * logo, else its theme's, and the logo zone's place (`designs/zones.ts`,
 * `loadDocumentCoverMark`). Null when the read fails; the cover then draws as before.
 */
async function publishedCoverLogo(
  name: string,
  frontMatter: Record<string, unknown> | null,
): Promise<DocumentCoverMark | null> {
  try {
    const [
      { managedClient },
      { loadPublishedDocumentDesign, loadDocumentCoverMark },
    ] = await Promise.all([import("../store"), import("./designs/zones")]);
    const link = contentLinks("document", frontMatter).design;
    const pin = link?.name === name ? link.pin : null;
    const client = managedClient();
    return await loadDocumentCoverMark(
      client,
      await loadPublishedDocumentDesign(client, name, pin),
    );
  } catch {
    return null;
  }
}

/**
 * Draws, settles and lays out the print view on its surface, without opening the dialog. The
 * browser probe uses this; `printDocument` is the export menu's entry point.
 */
export async function layoutPrintDocument(
  input: PrintDocumentInput,
): Promise<PrintLayout> {
  const { signal } = input;
  aborted(signal);
  // One budget for loading (figures, parts, images, fonts); the page layout gets one of its own.
  const settleTimeout = input.settleTimeout ?? SETTLE_TIMEOUT;
  const deadline = Date.now() + settleTimeout;
  const left = () => deadline - Date.now();
  const frontMatter = readFrontMatter(input.text).value;
  const audience = exportAudienceOf(frontMatter);
  // A customer print draws the filtered text; one that cannot be filtered safely is refused here.
  const shown = printSource(input.text, input.references, audience);
  const cover = coverFields({
    frontMatter,
    name: input.name,
    ownerName: input.ownerName,
    publicationNumber: input.publicationNumber,
    exportDate: input.exportDate ?? new Date(),
    customerLogo: input.customerLogo,
    origin: window.location.origin,
  });
  const frame = {
    title: cover.title,
    mark: footerMarkOf(exportStyleOf(frontMatter)),
  };
  // DG-166: the front matter's design, else its kind's export style's, else plain. DG-178: with
  // the tenant's pictures (the release's own when they cannot be loaded). DG-328: placed by the
  // published document design's zones; the frozen DG-178 layout only without one.
  await within(designOverrides.ready(), left(), signal);
  aborted(signal);
  // DG-329: a document that chooses none takes the tenant's default.
  const tenantDefault = documentChosenDesign(frontMatter)
    ? null
    : await within(tenantDefaultDesign(), left(), signal);
  aborted(signal);
  const chosen = documentDesign(
    designOf(frontMatter, tenantDefault?.value ?? null),
  );
  // DG-328 G: its cover logo is the published version's (read alongside the placements).
  const logoRead = publishedCoverLogo(chosen.id, frontMatter);
  // DG-467: and its default frame for diagram embeds.
  const frameRead = publishedDiagramFrame(chosen.id, frontMatter);
  // DG-328 D1: its artwork goes where the published version of that design puts it.
  const published = await within(
    publishedDesignPlacements(chosen.id, frontMatter),
    left(),
    signal,
  );
  aborted(signal);
  const logo = await within(logoRead, left(), signal);
  aborted(signal);
  const diagramFrame = (await within(frameRead, left(), signal))?.value ?? null;
  aborted(signal);
  const design: DocumentDesign = {
    ...chosen,
    ...(logo?.value ? { logo: logo.value } : {}),
    // DG-467: the published design's default frame for the document's diagram embeds.
    ...(diagramFrame ? { diagramFrame } : {}),
    placements: designPlacementsOf(
      chosen.id,
      chosen.placements,
      published?.value ?? null,
    ),
  };

  const run = String((runs += 1));
  const surface = document.createElement("div");
  surface.dataset.slot = "document-print-surface";
  surface.dataset.printRun = run;
  surface.dataset.theme = LIGHT_THEME;
  surface.dataset.colorScheme = "light";
  surface.setAttribute("aria-hidden", "true");
  surface.inert = true;
  surface.setAttribute("style", SURFACE_STYLE);
  const printOnly = document.createElement("style");
  printOnly.dataset.slot = "document-print-style";
  printOnly.dataset.printRun = run;
  printOnly.textContent = printOnlyCss(run);
  const drawn = document.createElement("div");
  surface.append(drawn);
  document.body.append(surface);

  const root = createRoot(drawn);
  let mounted = true;
  const unmount = () => {
    if (!mounted) return;
    mounted = false;
    root.unmount();
    drawn.remove();
  };
  let destroyPages: (() => void) | undefined;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    unmount();
    destroyPages?.();
    surface.remove();
    printOnly.remove();
  };

  // The first error of an included text the customer filter refused.
  let refused: { error: unknown } | null = null;
  const refuse = (error: unknown) => {
    refused ??= { error };
  };
  const refusal = () => {
    if (refused) throw refused.error;
  };

  try {
    const tracker = createSettleTracker();
    const view = (contents: readonly PrintHeading[]) =>
      paperTree(
        createElement(PrintView, {
          text: shown.text,
          references: shown.references,
          images: input.images ?? null,
          cover,
          audience,
          contents,
          track: tracker.track,
          refuse,
          design,
        }),
        surface,
      );
    flushSync(() => root.render(view([])));
    const settled = await tracker.settled({ timeout: settleTimeout, signal });
    aborted(signal);
    refusal();
    // An image or font still loading when the budget ends is printed as it is.
    await within(imagesSettled(drawn), left(), signal);
    await within(fontsReady(), left(), signal);
    // A chart that animates in is still moving once its code has loaded: the copy waits until
    // nothing in the drawing has changed for a moment.
    await within(domQuiet(drawn), Math.min(left(), DRAWING_STILL_CAP), signal);
    aborted(signal);

    const body = drawn.querySelector('[data-slot="document-print-body"]');
    // Every heading is marked (chapter art finds the openers by the mark); a design without a
    // contents page lists none.
    const headings = body ? printHeadings(body) : [];
    const contents = design.contents ? headings : [];
    flushSync(() => root.render(view(contents)));
    await nextFrame();
    // The contents page can use a weight the body did not.
    await within(fontsReady(), left(), signal);
    aborted(signal);
    refusal();

    // Paged.js marks the content it lays out, so it gets a copy; the drawn view goes away.
    // Paged.js waits for every image it lays out, so one still loading when the budget ended
    // (a request that never ends) goes without its source: printed as it is, empty.
    for (const image of drawn.querySelectorAll("img"))
      if (!image.complete) image.dataset.printUnloaded = "";
    // Paged.js takes an element with an inline style but no inline `display` for one that is
    // not displayed, and skips it when it moves a `break-after` onto the next element, so a
    // page break before a column grid or a sized figure was lost. Each states its display.
    for (const element of drawn.querySelectorAll<HTMLElement>("[style]")) {
      const display = getComputedStyle(element).display;
      if (!element.style.display && display !== "none")
        element.style.display = display;
    }
    const content = document.createDocumentFragment();
    for (const child of Array.from(drawn.childNodes))
      content.append(child.cloneNode(true));
    for (const image of content.querySelectorAll("img[data-print-unloaded]")) {
      image.removeAttribute("srcset");
      image.removeAttribute("src");
    }
    anchorHeadings(content);
    // DG-169: each note moves to its call, floated to the foot of its page.
    placeFootnotes(content);
    paperLinks(content);
    numberSteps(content);
    insertChapterArt(content, design.placements);
    unmount();

    const pagesArea = document.createElement("div");
    pagesArea.dataset.slot = "document-print-pages";
    surface.append(pagesArea);
    const laying = layoutPages(content, pagesArea, frame, design);
    // A layout that ends after the print gave up is taken down when it does.
    const late = () =>
      void laying.then(
        (layout) => layout.destroy(),
        () => undefined,
      );
    const finished = await within(laying, settleTimeout, signal).catch(
      (error: unknown) => {
        late();
        throw error;
      },
    );
    if (!finished) {
      late();
      throw new DOMException(
        "Laying out the pages took too long.",
        "TimeoutError",
      );
    }
    const laid = finished.value;
    destroyPages = laid.destroy;
    aborted(signal);
    await within(imagesSettled(pagesArea), left(), signal);
    aborted(signal);
    // Fail closed: nothing internal may reach paper, whatever drew it.
    if (audience === "customer" && showsInternal(surface))
      throw new CustomerExportError("not-removable");

    return {
      surface,
      pages: laid.pages,
      audience,
      cover,
      design,
      contents,
      settled,
      print: (printSignal) => {
        if (audience === "customer" && showsInternal(surface))
          return Promise.reject(new CustomerExportError("not-removable"));
        // Only while its dialog is open (owner report 2026-10-18): the paged view keeps a laid
        // out surface of its own, and two runs each showing only themselves left paper blank.
        document.head.append(printOnly);
        return openDialog(cover.title, printSignal ?? signal).finally(() =>
          printOnly.remove(),
        );
      },
      cleanup,
      showStyles: (shown) => {
        for (const style of laid.styles()) style.disabled = !shown;
      },
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** Opens the print dialog with the cover's title as the suggested file name. */
async function openDialog(title: string, signal?: AbortSignal): Promise<void> {
  aborted(signal);
  const before = document.title;
  document.title = title;
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = () => {
        window.removeEventListener("afterprint", done);
        signal?.removeEventListener("abort", stop);
        clearTimeout(cap);
      };
      const done = () => {
        finish();
        resolve();
      };
      const stop = () => {
        finish();
        try {
          aborted(signal);
        } catch (error) {
          reject(error);
        }
      };
      const cap = setTimeout(done, DIALOG_CAP);
      window.addEventListener("afterprint", done);
      signal?.addEventListener("abort", stop);
      // Chrome, Edge and Safari return once the dialog closes; others fire `afterprint`.
      window.print();
    });
  } finally {
    // Only the title this print set: the page may have named itself meanwhile.
    if (document.title === title) document.title = before;
  }
}

/** Prints the document as a branded, paged PDF (see the module comment for `input`). */
export async function printDocument(input: PrintDocumentInput): Promise<void> {
  if (printing) throw new PrintBusyError();
  printing = true;
  try {
    const layout = await layoutPrintDocument(input);
    try {
      await input.beforePrint?.();
      await layout.print(input.signal);
    } finally {
      layout.cleanup();
    }
  } finally {
    printing = false;
  }
}
