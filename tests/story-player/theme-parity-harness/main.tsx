/**
 * DG-324 parity harness (scripts/tests/theme-parity-probe.mjs): one drawing in the views a person
 * sees it in, through the shipped code, on any checkout (it imports nothing DG-324 added, so the
 * same file draws the commit before and after). The figures go through the real off-screen
 * pipeline; only the server is replaced, by the fixture sources.
 *
 * Query: `subject=marketecture|illustration`, `theme=light|dark`, `view`:
 * - `canvas`: the shipped pane, as a diagram's own route mounts it;
 * - `pages`: the shipped paged view of a document embedding the drawing;
 * - `pdf`: that document's print layout, its print dialog held open for `page.pdf()`.
 */
import "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
const marketecture = packCheckText("design/theme-marketecture.yaml");
import illustration from "../../fixtures/story-player/scene-illustration.yaml?raw";
import {
  documentBodyStart,
  parseDocumentBody,
} from "../../../server/managed/document-references.mjs";
import {
  appThemes as packThemes,
  schemeAttributes,
} from "../../../src/themes/app-theme";
import { registerIconPacks } from "../../../src/icons/register-packs";
import { setManagedRoutes } from "../../../src/routes/use-hash";
import { managedPath } from "../../../src/state/managed-path";
import { diagramActions } from "../../../src/state/diagram-store";
import { CanvasPane } from "../../../src/panes/canvas-pane";
import { layoutPrintDocument } from "../../../src/managed/document-export/print-document";
import {
  PagedView,
  type PagedViewInput,
} from "../../../src/managed/paged-view";
import { createFigureRenderer } from "../../../src/managed/figures/figure-renderer";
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
import { packCheckText } from "../../pack-content";

const DOCUMENT = "00000000-0000-4000-8000-00000000a001";
const REVISION = "00000000-0000-4000-8000-00000000a002";

const params = new URLSearchParams(location.search);
const scheme = params.get("theme") === "dark" ? "dark" : "light";
const view = params.get("view");
const source =
  params.get("subject") === "illustration" ? illustration : marketecture;
const attributes = schemeAttributes(scheme);
const themeName = attributes["data-theme"];
for (const [name, value] of Object.entries(attributes))
  document.documentElement.setAttribute(name, value);
setManagedRoutes(true);
registerIconPacks();

const figureSource = { yaml: source, files: new Map(), catalog: new Map() };
replaceFigureRenderer(
  createFigureRenderer({
    load: async () => figureSource,
    draw: (from, request, signal) => drawFigure(from, request, signal),
    story: (from, audience) => storyOfSource(from, audience),
    theme: () => scheme,
    createUrl: (svg) =>
      URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" })),
    revokeUrl: (url) => URL.revokeObjectURL(url),
  }),
);
replacePartReader(createPartReader(async () => partContentOf(figureSource)));

const TEXT = [
  "---",
  "title: Theme parity",
  "author: Grace Hopper",
  "---",
  "# The drawing",
  "",
  "The drawing below is embedded by reference.",
  "",
  `::diagram{ref=ws/${DOCUMENT}}`,
  "",
].join("\n");

function embeds() {
  const parsed = parseDocumentBody(TEXT, documentBodyStart(TEXT));
  const out: Array<Record<string, unknown>> = [];
  parsed.directives.forEach(
    (
      directive: { name: string; attributes: Record<string, string> },
      index: number,
    ) => {
      if (directive.attributes.ref)
        out.push({
          directive: index,
          name: directive.name,
          reference: directive.attributes.ref,
          status: "published",
          target: {
            documentId: DOCUMENT,
            kind: "diagram",
            title: "The drawing",
            revisionId: REVISION,
            publicationId: null,
          },
        });
    },
  );
  return out;
}

const input = {
  text: TEXT,
  name: "theme-parity",
  references: {
    view: "live" as const,
    documentId: "00000000-0000-4000-8000-00000000c001",
    revisionId: "00000000-0000-4000-8000-00000000c002",
    publicationId: null,
    changedSinceApproval: 0,
    embeds: embeds(),
  },
  images: null,
  ownerName: "Owner Person",
  exportDate: new Date("2026-10-17T09:00:00Z"),
};

const providers = (children: ReactNode) =>
  createElement(
    ThemeProvider,
    {
      themes: packThemes,
      defaultTheme: themeName,
      storageKey: null,
      motionStorageKey: null,
    },
    createElement(TooltipProvider, null, children),
  );
const root = document.getElementById("root")!;

if (view === "canvas") {
  diagramActions.load(source, managedPath(DOCUMENT));
  createRoot(root).render(providers(createElement(CanvasPane)));
} else if (view === "pages") {
  createRoot(root).render(
    providers(
      createElement(PagedView, {
        input: input as unknown as PagedViewInput,
        zoom: "fit-width",
        onZoom: () => undefined,
      }),
    ),
  );
} else {
  const layout = await layoutPrintDocument(
    input as unknown as Parameters<typeof layoutPrintDocument>[0],
  );
  let opened!: () => void;
  const open = new Promise<void>((resolve) => (opened = resolve));
  window.print = () => opened();
  void layout.print();
  await open;
}
document.documentElement.dataset.harness = "ready";
