// DG-141 steps 5 and 6: the browser page of `document-print-probe.mjs`. It installs the real
// figure renderer (off-screen canvas, SVG) and a part reader over fixture sources (no server),
// then lays out a fixture document through `layoutPrintDocument`, the code `printDocument` runs.
import "../../../src/index.css";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import {
  layoutPrintDocument,
  printDocument,
  type PrintLayout,
} from "../../../src/managed/document-export/print-document";
import { pageLabel } from "../../../src/managed/document-export/paged-layout";
import { createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  PagedView,
  type PagedViewInput,
  type ZoomMode,
} from "../../../src/managed/paged-view";
import {
  createFigureRenderer,
  type FigurePart,
  type FigureSource,
} from "../../../src/managed/figures/figure-renderer";
import {
  drawFigure,
  storyOfSource,
} from "../../../src/managed/figures/offscreen-figure";
import {
  createPartReader,
  replacePartReader,
} from "../../../src/managed/figures/part-content";
import { partContentOf } from "../../../src/managed/figures/part-content-load";
import { replaceFigureRenderer } from "../../../src/managed/figures/render-figure";
import { pngBlob } from "../../../src/io/export";

const A = "00000000-0000-4000-8000-00000000a001";
const A_REV = "00000000-0000-4000-8000-00000000a002";
const X = "00000000-0000-4000-8000-00000000b001";
const X_REV = "00000000-0000-4000-8000-00000000b002";
const X_PUB = "00000000-0000-4000-8000-00000000b003";

export const SENTINELS = {
  block: "Probe internal sentinel sentence.",
  included: "Probe included internal sentinel.",
  node: "Probe Internal Node",
};

const DIAGRAM = `diagram: "1"
title: Shop
nodes:
  - id: api
    title: Orders API
    type: service
    description: "Takes orders from the shop. ${"A line of the long description. ".repeat(10)}Description end sentinel."
    docs: ws/00000000-0000-4000-8000-00000000c0d5#section:intro
  - id: db
    title: Orders DB
    type: datastore
  - id: secret
    title: ${SENTINELS.node}
    type: service
    audience: internal
flows:
  - api -> db: writes
  - api -> secret: audits
`;

const filler = (topic: string, n: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `${topic} paragraph ${i + 1}. The orders platform takes requests from the storefront, ` +
      "checks stock, writes the order and tells the warehouse. Each step is retried on failure " +
      "and every change is recorded, so support staff can follow an order from start to end.",
  ).join("\n\n");

const INCLUDED = [
  "---",
  "kind: note",
  "---",
  "# Included setup",
  "",
  filler("Included", 3),
  "",
  ":::internal",
  SENTINELS.included,
  ":::",
  "",
  "## Included details",
  "",
  filler("Included detail", 4),
  "",
].join("\n");

/** The closing chapter's one line (`documentText`). */
const SUMMARY_LINE =
  "Orders reach the warehouse once, and every step is on record.";

/** DG-166: `extra` adds front matter lines (`design:`, `type:`, `category:`, `subtitle:`). */
export function documentText(
  kind: string | null,
  audience: string,
  extra: readonly string[] = [],
): string {
  return [
    "---",
    "title: Orders Platform",
    ...(kind ? [`kind: ${kind}`] : []),
    `audience: ${audience}`,
    "customer: Acme Corp",
    "author: Grace Hopper",
    'version: "2.1"',
    ...extra,
    "---",
    "# Overview",
    "",
    filler("Overview", 5),
    "",
    ":::internal",
    SENTINELS.block,
    ":::",
    "",
    "## Architecture",
    "",
    `::diagram{ref=ws/${A}}`,
    "",
    filler("Architecture", 4),
    "",
    `::element{ref=ws/${A} node=secret}`,
    "",
    `::element{ref=ws/${A} node=api}`,
    "",
    "## Included guide",
    "",
    `::include{ref=ws/${X}}`,
    "",
    "# Operations",
    "",
    filler("Operations", 8),
    "",
    "## Runbook",
    "",
    filler("Runbook", 6),
    "",
    "### Escalation",
    "",
    filler("Escalation", 5),
    "",
    // The third chapter opener, alone on its page with one short line: a whitepaper places its
    // chapter art on the first and the third, and only here is the page foot free of text, so
    // the art draws (DG-179: on a full page it yields to the text).
    "::pagebreak",
    "",
    "# Summary",
    "",
    SUMMARY_LINE,
    "",
  ].join("\n");
}

const sources = new Map<string, FigureSource>([
  [A, { yaml: DIAGRAM, files: new Map(), catalog: new Map() }],
  [X, { yaml: INCLUDED, files: new Map(), catalog: new Map() }],
]);
const sourceOf = (part: FigurePart): FigureSource => {
  const source = sources.get(part.documentId);
  if (!source) throw new Error(`no fixture for ${part.documentId}`);
  return source;
};

function resolved(
  text: string,
  answer: (ref: string) => Record<string, unknown> | null,
) {
  const parsed = parseDocumentBody(text, documentBodyStart(text));
  const out: Array<Record<string, unknown>> = [];
  parsed.directives.forEach(
    (
      directive: {
        name: string;
        ref?: { form: string };
        attributes: Record<string, string>;
      },
      index: number,
    ) => {
      const reference = directive.attributes.ref;
      if (directive.ref?.form !== "ws" || !reference) return;
      const fields = answer(reference);
      if (fields)
        out.push({
          directive: index,
          name: directive.name,
          reference,
          ...fields,
        });
    },
  );
  return out;
}

const answer = (ref: string): Record<string, unknown> | null =>
  ref === `ws/${A}`
    ? {
        status: "published",
        target: {
          documentId: A,
          kind: "diagram",
          title: "Shop",
          revisionId: A_REV,
          publicationId: null,
        },
      }
    : ref === `ws/${X}`
      ? {
          status: "published",
          target: {
            documentId: X,
            kind: "doc",
            title: "Included Guide",
            revisionId: X_REV,
            publicationId: X_PUB,
          },
          embeds: resolved(INCLUDED, answer),
        }
      : null;

const drawnSvg = new Map<string, string>();
const renderer = createFigureRenderer({
  load: async (part) => sourceOf(part),
  draw: (source, request, signal) => drawFigure(source, request, signal),
  story: (source, audience) => storyOfSource(source, audience),
  theme: () => "light",
  // The probe keeps each figure's SVG text: the hosted policy lets no page fetch a blob URL.
  createUrl: (svg) => {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    drawnSvg.set(url, svg);
    return url;
  },
  revokeUrl: (url) => URL.revokeObjectURL(url),
});
replaceFigureRenderer(renderer);
replacePartReader(
  createPartReader(async (part) => partContentOf(sourceOf(part))),
);

const violations: string[] = [];
document.addEventListener("securitypolicyviolation", (event) =>
  violations.push(`${event.violatedDirective} ${event.blockedURI}`),
);

function inputFor(
  kind: string | null,
  audience: string,
  extra: readonly string[] = [],
) {
  const text = documentText(kind, audience, extra);
  return {
    text,
    name: "orders-platform",
    references: {
      view: "live" as const,
      documentId: "00000000-0000-4000-8000-00000000c001",
      revisionId: "00000000-0000-4000-8000-00000000c002",
      publicationId: null,
      changedSinceApproval: 0,
      embeds: resolved(text, answer),
    },
    images: null,
    ownerName: "Owner Person",
    exportDate: new Date("2026-10-17T09:00:00Z"),
  } as unknown as Parameters<typeof layoutPrintDocument>[0];
}

const marginText = (page: Element, box: string): string => {
  const content = page.querySelector(
    `.pagedjs_margin-${box} > .pagedjs_margin-content`,
  );
  if (!content) return "";
  const value = getComputedStyle(content, "::after").content;
  if (!value || value === "none" || value === "normal") return "";
  // DG-166: a box can show several strings (the whitepaper's `title | n`); they read as one.
  const strings = Array.from(value.matchAll(/"((?:[^"\\]|\\.)*)"/g), (m) =>
    (m[1] ?? "").replace(/\\(.)/g, "$1"),
  );
  return strings.length ? strings.join("") : value;
};

let current: PrintLayout | null = null;

/** DG-166: the words of a cover slot on the laid-out cover page; null when it is absent. */
const coverSlot = (page: Element | undefined, slot: string): string | null => {
  const el = page?.querySelector(`[data-slot="${slot}"]`);
  return el ? (el.textContent ?? "").replace(/\s+/g, " ").trim() : null;
};

async function lay(
  kind: string | null,
  audience: string,
  extra: readonly string[] = [],
) {
  current?.cleanup();
  const started = performance.now();
  current = await layoutPrintDocument(inputFor(kind, audience, extra));
  const pages = current.pages.map((page) => ({
    number: Number(page.dataset.pageNumber),
    header: marginText(page, "top-center"),
    footerMark: marginText(page, "bottom-left"),
    footerNumber: marginText(page, "bottom-center"),
    // DG-166: the whitepaper's footer (`title | n`) sits bottom right.
    footerRight: marginText(page, "bottom-right"),
    // DG-166: artwork overlays drawn on this page (`paintPageArt`).
    art: Array.from(page.querySelectorAll("img.atlas-page-art")).map(
      (img) => img.getAttribute("src") ?? "",
    ),
    // The design rules' art markers on this page (`insertChapterArt`), drawn or yielded.
    ruleArt: Array.from(
      page.querySelectorAll(
        '.pagedjs_area [data-slot="atlas-decoration"][data-rule]',
      ),
    ).map((marker) => marker.getAttribute("data-src") ?? ""),
    band: {
      top: page.hasAttribute("data-atlas-band-top"),
      bottom: page.hasAttribute("data-atlas-band-bottom"),
      page: page.hasAttribute("data-atlas-band-page"),
    },
    cover: Boolean(page.querySelector('[data-slot="document-print-cover"]')),
    chars: (page.querySelector(".pagedjs_page_content")?.textContent ?? "")
      .length,
    imgs: page.querySelectorAll(".pagedjs_page_content img").length,
    cards: Array.from(page.querySelectorAll("[data-card]")).map(
      (c) =>
        `${c.getAttribute("data-card")}:${Math.round(c.getBoundingClientRect().height)}`,
    ),
    figureHeight: Math.round(
      page
        .querySelector('[data-slot="document-figure"]')
        ?.getBoundingClientRect().height ?? 0,
    ),
    headings: Array.from(
      page.querySelectorAll(
        '[data-slot="document-print-body"] :is(h1,h2,h3,h4,h5,h6)',
      ),
    )
      .filter((h) => !h.closest(".sr-only, [data-card], figure"))
      .map((h) => (h.textContent ?? "").replace(/\s+/g, " ").trim())
      .filter(Boolean),
  }));
  const contents = Array.from(
    current.surface.querySelectorAll<HTMLElement>(
      '[data-slot="document-print-contents-entry"]',
    ),
  ).map((entry) => ({
    text: entry.firstElementChild?.textContent ?? "",
    number: entry.querySelector("[data-print-page-of]")?.textContent ?? "",
  }));
  const figures = await Promise.all(
    Array.from(
      current.surface.querySelectorAll<HTMLImageElement>(
        '[data-slot="document-figure"] img',
      ),
    ).map(async (img) => ({
      src: img.src.slice(0, 5),
      loaded: img.complete && img.naturalWidth > 0,
      svg: drawnSvg.get(img.src) ?? "",
    })),
  );
  const coverPage = current.pages.find((page) =>
    page.querySelector('[data-slot="document-print-cover"]'),
  );
  return {
    ms: Math.round(performance.now() - started),
    settled: current.settled,
    audience: current.audience,
    cover: current.cover,
    // DG-166: the design chosen, the one the drawn view carries, and the one the pages carry.
    design: current.design.id,
    viewDesign:
      current.surface
        .querySelector<HTMLElement>('[data-slot="document-print"]')
        ?.getAttribute("data-design") ?? null,
    pageDesign:
      current.pages[0]?.parentElement
        ?.closest<HTMLElement>("[data-design]")
        ?.getAttribute("data-design") ?? null,
    coverSlots: {
      type: coverSlot(coverPage, "document-print-type"),
      category: coverSlot(coverPage, "document-print-category"),
      title: coverSlot(coverPage, "document-print-title"),
      subtitle: coverSlot(coverPage, "document-print-subtitle"),
      site: coverSlot(coverPage, "document-print-cover-site"),
      markers: coverPage
        ? coverPage.querySelectorAll('[data-slot="atlas-decoration"]').length
        : 0,
    },
    pages,
    contents,
    text: current.surface.textContent ?? "",
    deadLinks: Array.from(
      current.surface.querySelectorAll<HTMLAnchorElement>('a[href^="#"]'),
    )
      .map((a) => a.getAttribute("href") ?? "")
      .filter(
        (href) =>
          !current!.surface.querySelector(
            `[id="${CSS.escape(decodeURIComponent(href.slice(1)))}"]`,
          ),
      ),
    figures: figures.map((f) => ({
      src: f.src,
      loaded: f.loaded,
      bytes: f.svg.length,
      hasNode: f.svg.includes(SENTINELS.node),
      hasOrders: f.svg.includes("Orders API"),
    })),
    figureSlots: Array.from(
      current.surface.querySelectorAll<HTMLElement>("[data-figure]"),
    ).map((el) => ({
      slot: el.dataset.slot,
      figure: el.dataset.figure,
      text: (el.textContent ?? "").slice(0, 160),
      imgs: el.querySelectorAll("img").length,
    })),
    loadingFigures: current.surface.querySelectorAll(
      '[data-figure="loading"], [data-figure="idle"]',
    ).length,
    pagedStyles: document.querySelectorAll(
      "style[data-pagedjs-inserted-styles]",
    ).length,
    violations: [...violations],
    // DG-141: drawn for paper, nothing that only works on screen.
    paper: {
      buttons: current.surface.querySelectorAll("button").length,
      screenWords: [
        "More",
        "Open linked section",
        "Open docs",
        "View in catalog",
      ].filter((words) =>
        Array.from(current!.surface.querySelectorAll("a, button, span")).some(
          (el) => el.textContent?.trim() === words,
        ),
      ),
      references: ["ws/", "#section:", "section:intro"].filter((words) =>
        current!.surface.outerHTML.includes(words),
      ),
      descriptionWhole: (current.surface.textContent ?? "").includes(
        "Description end sentinel.",
      ),
      cards: current.surface.querySelectorAll('[data-card="element"]').length,
    },
    // How a page's label would read, for the check that numbering starts after the cover.
    expectedLabels: current.pages.map((page) =>
      pageLabel(Number(page.dataset.pageNumber)),
    ),
  };
}

/**
 * The laid out document's own `print`, its dialog held open until `releasePrint`: the print-only
 * rule exists only while the dialog is open, so `page.pdf()` in between prints what the dialog
 * would print.
 */
let held: { done: Promise<void>; original: typeof window.print } | null = null;
async function holdPrint() {
  if (!current) throw new Error("Nothing is laid out.");
  const original = window.print;
  let opened!: () => void;
  const open = new Promise<void>((resolve) => (opened = resolve));
  window.print = () => opened();
  const done = current.print();
  try {
    await Promise.race([open, done]);
  } catch (error) {
    window.print = original;
    throw error;
  }
  held = { done, original };
}

/** Closes the dialog `holdPrint` opened and waits for the print to finish. */
async function releasePrint() {
  if (!held) return;
  const { done, original } = held;
  held = null;
  window.dispatchEvent(new Event("afterprint"));
  try {
    await done;
  } finally {
    window.print = original;
  }
}

/** `printDocument` end to end, the dialog replaced by an immediate `afterprint`. */
async function printFlow() {
  current?.cleanup();
  current = null;
  const editor = document.querySelector<HTMLTextAreaElement>("#editor")!;
  editor.focus();
  editor.setSelectionRange(3, 7);
  const before = {
    value: editor.value,
    title: document.title,
    children: document.body.children.length,
  };
  let printed = 0;
  let pagesWhenPrinted = 0;
  const original = window.print;
  window.print = () => {
    printed += 1;
    pagesWhenPrinted = document.querySelectorAll(".pagedjs_page").length;
    window.dispatchEvent(new Event("afterprint"));
  };
  let titleDuring = "";
  window.addEventListener("afterprint", () => (titleDuring = document.title), {
    once: true,
  });
  try {
    await printDocument(inputFor("reference-architecture", "internal"));
  } finally {
    window.print = original;
  }
  return {
    printed,
    pagesWhenPrinted,
    titleDuring,
    titleAfter: document.title,
    titleBefore: before.title,
    surfaces: document.querySelectorAll('[data-slot="document-print-surface"]')
      .length,
    printStyles: document.querySelectorAll('[data-slot="document-print-style"]')
      .length,
    pagedStyles: document.querySelectorAll(
      "style[data-pagedjs-inserted-styles]",
    ).length,
    bodyChildren: document.body.children.length,
    childrenBefore: before.children,
    editorValueKept: editor.value === before.value,
    editorFocused: document.activeElement === editor,
    selection: [editor.selectionStart, editor.selectionEnd],
    violations: [...violations],
  };
}

const outcome = (work: Promise<unknown>) =>
  work.then(
    () => "resolved",
    (error: Error) => `${error.name}: ${error.message}`,
  );
const count = (selector: string) => document.querySelectorAll(selector).length;

/** One print at a time, per-run styles, the title, an abort and the customer refusals. */
async function guards() {
  current?.cleanup();
  current = null;
  const original = window.print;
  const title = document.title;
  const out: Record<string, unknown> = {};
  try {
    // Two calls: the second is refused while the first runs; the page renames itself meanwhile.
    window.print = () => {
      const surface = document.querySelector<HTMLElement>(
        '[data-slot="document-print-surface"]',
      );
      const style = document.querySelector<HTMLElement>(
        '[data-slot="document-print-style"]',
      );
      const run = surface?.dataset.printRun ?? "";
      out.run = {
        run,
        styleRun: style?.dataset.printRun,
        styleTargetsRun:
          !!run &&
          (style?.textContent ?? "").includes(`[data-print-run="${run}"]`),
        surfaces: count('[data-slot="document-print-surface"]'),
      };
      document.title = "Renamed meanwhile";
      window.dispatchEvent(new Event("afterprint"));
    };
    const first = outcome(
      printDocument(inputFor("reference-architecture", "internal")),
    );
    out.second = await outcome(printDocument(inputFor("research", "internal")));
    out.first = await first;
    out.titleAfterRename = document.title;
    document.title = title;
    out.afterTwo = {
      surfaces: count('[data-slot="document-print-surface"]'),
      styles: count('[data-slot="document-print-style"]'),
    };

    // An abort while the dialog is open (no afterprint comes).
    const controller = new AbortController();
    window.print = () => {
      setTimeout(() => controller.abort(), 50);
    };
    out.abort = await outcome(
      printDocument({
        ...inputFor("reference-architecture", "internal"),
        signal: controller.signal,
      }),
    );
    out.afterAbort = {
      surfaces: count('[data-slot="document-print-surface"]'),
      styles: count('[data-slot="document-print-style"]'),
      pagedStyles: count("style[data-pagedjs-inserted-styles]"),
      title: document.title === title,
    };

    // A customer document with an internal block in a list item: refused, nothing left behind.
    let printed = 0;
    window.print = () => {
      printed += 1;
      window.dispatchEvent(new Event("afterprint"));
    };
    const bad = inputFor("solution-design", "customer") as unknown as {
      text: string;
      references: { embeds: unknown };
    };
    const text = bad.text.replace(
      "## Architecture",
      "- An item\n\n  :::internal\n  Probe malformed sentinel.\n  :::\n\n## Architecture",
    );
    out.malformed = await outcome(
      printDocument({
        ...bad,
        text,
        references: { ...bad.references, embeds: resolved(text, answer) },
      } as unknown as Parameters<typeof printDocument>[0]),
    );
    out.malformedPrinted = printed;
    out.afterMalformed = count('[data-slot="document-print-surface"]');

    // The backstop: a laid-out customer surface that shows an internal mark is never printed.
    const layout = await layoutPrintDocument(
      inputFor("solution-design", "customer"),
    );
    const mark = document.createElement("div");
    mark.dataset.slot = "document-internal";
    layout.surface.append(mark);
    out.backstop = await outcome(layout.print());
    out.backstopPrinted = printed;
    layout.cleanup();
    out.afterAll = {
      surfaces: count('[data-slot="document-print-surface"]'),
      styles: count('[data-slot="document-print-style"]'),
      pagedStyles: count("style[data-pagedjs-inserted-styles]"),
    };
  } finally {
    window.print = original;
    document.title = title;
  }
  return out;
}

/**
 * A same-origin image request that never ends (the probe server holds `/print-probe-hang`):
 * a cancel ends the print at once, the settle time ends it too, and neither keeps the one-print
 * lock. Each run is raced against a cap so an unfixed print reports "hung" instead of stalling.
 */
async function hangs() {
  const original = window.print;
  const out: Record<string, unknown> = {};
  let printed = 0;
  window.print = () => {
    printed += 1;
    window.dispatchEvent(new Event("afterprint"));
  };
  let hung = 0;
  const watcher = new MutationObserver(() => {
    for (const body of document.querySelectorAll<HTMLElement>(
      // The drawn view only: Paged.js's pages wait on their own copies.
      '[data-slot="document-print-surface"] > div:not([data-slot]) [data-slot="document-print-body"]',
    )) {
      if (body.querySelector("img[data-probe-hang]")) continue;
      const image = document.createElement("img");
      image.dataset.probeHang = "";
      image.alt = "";
      image.src = `/print-probe-hang?${(hung += 1)}`;
      body.append(image);
    }
  });
  watcher.observe(document.body, { childList: true, subtree: true });
  const capped = (work: Promise<string>, ms: number) =>
    Promise.race([
      work,
      new Promise<string>((resolve) => setTimeout(() => resolve("hung"), ms)),
    ]);
  const left = () => ({
    surfaces: count('[data-slot="document-print-surface"]'),
    styles: count('[data-slot="document-print-style"]'),
  });
  try {
    // A cancel while the image hangs.
    const controller = new AbortController();
    const cancelled = outcome(
      printDocument({
        ...inputFor("research", "internal"),
        signal: controller.signal,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    const at = performance.now();
    controller.abort();
    out.abort = await capped(cancelled, 5_000);
    out.abortMs = Math.round(performance.now() - at);
    out.afterAbort = left();
    out.hungRequests = hung;

    // The settle time runs out on the hanging image: the print goes ahead and lets go.
    const started = performance.now();
    out.timeout = await capped(
      outcome(
        printDocument({
          ...inputFor("research", "internal"),
          settleTimeout: 5_000,
        }),
      ),
      20_000,
    );
    out.timeoutMs = Math.round(performance.now() - started);
    out.timeoutPrinted = printed;
    out.afterTimeout = left();

    // Nothing hangs now: the next print is not refused as busy.
    watcher.disconnect();
    out.next = await capped(
      outcome(printDocument(inputFor("research", "internal"))),
      20_000,
    );
    out.nextPrinted = printed;
    out.afterNext = left();
    out.hungTotal = hung;
  } finally {
    watcher.disconnect();
    window.print = original;
  }
  return out;
}

/**
 * DG-163: the paged view draws the export's pages: the same count as `layoutPrintDocument`
 * gives for the same input, side by side at a small zoom, and leaves nothing behind once it
 * is unmounted.
 */
async function pagedView() {
  current?.cleanup();
  const reference = await layoutPrintDocument(inputFor("research", "internal"));
  const expected = reference.pages.length;
  reference.cleanup();

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;inset:0;width:1200px;height:800px";
  document.body.append(host);
  const root = createRoot(host);
  const input = inputFor("research", "internal") as unknown as PagedViewInput;
  const draw = (zoom: ZoomMode): ReactNode =>
    createElement(PagedView, { input, zoom, onZoom: () => undefined });
  const settled = (status: string) =>
    new Promise<void>((resolve, reject) => {
      const started = performance.now();
      const tick = () => {
        const view = host.querySelector('[data-slot="paged-view"]');
        if (view?.getAttribute("data-status") === status) resolve();
        else if (performance.now() - started > 30_000)
          reject(new Error(`the paged view never became ${status}`));
        else requestAnimationFrame(tick);
      };
      tick();
    });
  const rows = () => {
    const tops = Array.from(host.querySelectorAll(".pagedjs_page")).map(
      (page) => Math.round(page.getBoundingClientRect().top),
    );
    return new Set(tops).size;
  };
  root.render(draw("fit-width"));
  await settled("ready");
  await new Promise((resolve) => requestAnimationFrame(resolve));
  const out: Record<string, unknown> = {
    expected,
    shown: host.querySelectorAll(".pagedjs_page").length,
    counter: host
      .querySelector('[data-slot="paged-view"]')
      ?.getAttribute("data-pages"),
    zoomFitWidth: host
      .querySelector('[data-slot="paged-view"]')
      ?.getAttribute("data-zoom"),
    rowsFitWidth: rows(),
    duringStyles: count("style[data-pagedjs-inserted-styles]"),
  };
  root.render(draw(0.3));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  out.zoomSmall = host
    .querySelector('[data-slot="paged-view"]')
    ?.getAttribute("data-zoom");
  out.paper = (() => {
    const paper = host.querySelector<HTMLElement>(
      '[data-slot="paged-view-paper"]',
    );
    return paper
      ? {
          visible: paper.style.visibility,
          masked: paper.style.maskImage.startsWith("url("),
        }
      : null;
  })();
  out.marks = Boolean(host.querySelector('[data-slot="paged-view-marks"]'));
  out.rowsSmall = rows();
  root.unmount();
  host.remove();
  out.after = {
    surfaces: count('[data-slot="document-print-surface"]'),
    styles: count('[data-slot="document-print-style"]'),
    pagedStyles: count("style[data-pagedjs-inserted-styles]"),
    pages: count(".pagedjs_page"),
  };
  return out;
}

/**
 * DG-159: a page break ends the page whatever follows it: a paragraph, a sized figure, or a
 * column grid (its column template is an inline style, and Paged.js skipped an inline-styled
 * element as not displayed when it moved the break onto the next element).
 * Gives the page each marker sentence landed on.
 */
async function breaks() {
  current?.cleanup();
  const text = [
    "---",
    'title: "Breaks"',
    "---",
    "",
    "Marker one before every break.",
    "",
    "::pagebreak",
    "",
    "Marker two after a break before a paragraph.",
    "",
    "::pagebreak",
    "",
    `::diagram{ref=ws/${A} width="50%" align=center caption="Marker three"}`,
    "",
    "::pagebreak",
    "",
    ':::columns{ratio="2:1"}',
    ":::column",
    "Marker four in a column after a break.",
    ":::",
    ":::column",
    "Right column.",
    ":::",
    ":::",
    "",
  ].join("\n");
  const input = inputFor(null, "internal") as unknown as {
    text: string;
    references: { embeds: unknown };
  };
  input.text = text;
  input.references.embeds = resolved(text, answer);
  const layout = await layoutPrintDocument(
    input as unknown as Parameters<typeof layoutPrintDocument>[0],
  );
  const pageOf = (marker: string) =>
    Number(
      layout.pages
        .find((page) => page.textContent?.includes(marker))
        ?.getAttribute("data-page-number") ?? 0,
    );
  const out = {
    one: pageOf("Marker one"),
    two: pageOf("Marker two"),
    three: pageOf("Marker three"),
    four: pageOf("Marker four"),
  };
  layout.cleanup();
  return out;
}

/**
 * DG-161: a cropped figure prints its crop: the window is the crop's share of the width, it
 * hides what lies outside, and the picture inside is scaled and moved by the crop. A figure
 * sized in pixels wider than the text prints no wider than the page's text (owner decision
 * 2026-10-27).
 */
async function crops() {
  current?.cleanup();
  const text = [
    "---",
    'title: "Crops"',
    "---",
    "",
    `::diagram{ref=ws/${A} width="50%" align=center crop="0.25,0,0.5,1" caption="Cropped"}`,
    "",
    `::diagram{ref=ws/${A} width="1600px" caption="Wide"}`,
    "",
  ].join("\n");
  const input = inputFor(null, "internal") as unknown as {
    text: string;
    references: { embeds: unknown };
  };
  input.text = text;
  input.references.embeds = resolved(text, answer);
  const layout = await layoutPrintDocument(
    input as unknown as Parameters<typeof layoutPrintDocument>[0],
  );
  const windows = Array.from(
    layout.surface.querySelectorAll<HTMLElement>(
      '.pagedjs_page [data-slot="framed-picture-window"]',
    ),
  );
  const content = windows[0]
    ?.closest(".pagedjs_page")
    ?.querySelector<HTMLElement>(".pagedjs_page_content");
  const box = (element: Element | null | undefined) => {
    const rect = element?.getBoundingClientRect();
    return rect
      ? { left: Math.round(rect.left), width: Math.round(rect.width) }
      : null;
  };
  const out = {
    found: windows.length,
    content: box(content),
    cropped: windows[0]
      ? {
          window: box(windows[0]),
          overflow: getComputedStyle(windows[0]).overflow,
          picture: box(windows[0].querySelector("img")),
        }
      : null,
    wide: windows[1] ? { figure: box(windows[1].closest("figure")) } : null,
  };
  layout.cleanup();
  return out;
}

/**
 * DG-176: a chart prints as drawn: its bars at full height (not caught growing in) and its
 * drawing inside the page's text, not measured at the sheet's width and cut at the margin.
 */
async function charts() {
  current?.cleanup();
  const text = [
    "---",
    'title: "Charts"',
    "---",
    "",
    ':::chart{type="bar" title="Quarterly revenue"}',
    "series: [{ key: Revenue, labels: outside }]",
    "---",
    "Quarter,Revenue",
    "Q1,42",
    "Q2,48",
    "Q3,51",
    "Q4,67",
    ":::",
    "",
  ].join("\n");
  const input = inputFor(null, "internal") as unknown as {
    text: string;
    references: { embeds: unknown };
  };
  input.text = text;
  input.references.embeds = resolved(text, answer);
  const layout = await layoutPrintDocument(
    input as unknown as Parameters<typeof layoutPrintDocument>[0],
  );
  const figure = layout.surface.querySelector<HTMLElement>(
    '.pagedjs_page [data-slot="atlas-chart"]',
  );
  const svg = figure?.querySelector("svg") ?? null;
  const content = figure
    ?.closest(".pagedjs_page")
    ?.querySelector<HTMLElement>(".pagedjs_page_content");
  const out = {
    found: Boolean(svg),
    // A bar mark's height in px, the tallest first: none at 0 once printed.
    bars: svg
      ? Array.from(svg.querySelectorAll("rect"))
          .filter((rect) => rect.getAttribute("fill") !== "transparent")
          .map((rect) => Math.round(rect.getBoundingClientRect().height))
      : [],
    svgWidth: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
    contentWidth: content
      ? Math.round(content.getBoundingClientRect().width)
      : 0,
  };
  layout.cleanup();
  return out;
}

/**
 * Owner report 2026-10-19: a diagram drawn with dots (as a document reference with `dots=true`),
 * read back as pixels on a transparent ground. The dots fade out around the boxes as on the
 * canvas, so the picture's outer band holds no visible dot; before, they filled the picture.
 */
async function dots() {
  const part = { documentId: A, revisionId: A_REV, publicationId: null };
  const picture = await drawFigure(
    sourceOf(part),
    {
      part,
      lens: "technical",
      look: { background: false, dots: true, titleCard: false, legend: false },
      theme: "light",
    },
    new AbortController().signal,
  );
  const { blob, width, height } = await pngBlob(picture, 1);
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(0, 0, width, height);
  const band = 24;
  let edgeInk = 0;
  let ink = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const alpha = data[(y * width + x) * 4 + 3]!;
      if (alpha <= 24) continue;
      ink += 1;
      if (x < band || y < band || x >= width - band || y >= height - band)
        edgeInk += 1;
    }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return {
    width,
    height,
    ink,
    edgeInk,
    layer: picture.svg.includes('data-slot="picture-dots"'),
    masked: /mask-image:\s*url\(/.test(picture.svg),
    png: btoa(binary),
  };
}

Object.assign(window, {
  __printProbe: {
    lay,
    holdPrint,
    releasePrint,
    printFlow,
    guards,
    hangs,
    pagedView,
    breaks,
    charts,
    crops,
    dots,
    sentinels: SENTINELS,
  },
});
document.body.dataset.probeReady = "true";
