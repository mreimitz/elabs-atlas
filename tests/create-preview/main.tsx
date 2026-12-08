/**
 * DG-580 harness: one live preview of the Create window, 424 px wide, drawn from text the
 * window's own text makers write for an unsaved asset (never from a saved one). Served by
 * scripts/tests/create-preview-browser.mjs. Query: `type`, `start`, `theme=light|dark`.
 * `window.__starts` lists every built-in start; `window.__preview` changes what is drawn.
 * `gallery=3|2|phone` shows the type list and every type's tiles at their real size instead.
 */
import { harnessTheme } from "../harness-theme";
import { StrictMode, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import "@elabs-ai/components-tokens/styles.css";
import "../../src/index.css";
import { setCatalogSession } from "../../src/catalog/catalog-source";
import { newChartText } from "../../src/chart/chart-create-model.mjs";
import { OFFERED_CHART_FORMS } from "../../src/home/create/chart-forms";
import { Gallery } from "../../src/home/create/gallery";
import { galleryGroups } from "../../src/home/create/gallery-model";
import { PREVIEWS, type AssetType } from "../../src/home/create/preview";
import { TypeList } from "../../src/home/create/type-list";
import {
  documentPreview,
  DOCUMENT_STEP_CHOICES,
  OUTLINE_OPTION,
} from "../../src/home/document-create-start";
import { listStarters, textFor } from "../../src/home/starters";
import {
  STORY_STARTERS,
  storyStartSet,
  storyStartText,
} from "../../src/managed/story-starters";
import { configureManaged, managedClient } from "../../src/managed/store";
import type { DiagramKind } from "../../src/spec/types";
import {
  whiteboardStarts,
  whiteboardStartText,
} from "../../src/whiteboard/create-start";
import { packStarterText, packStoryDesignText } from "../pack-content";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));

// Signed in, as in the app: without a session the layout waits out its design timeout.
setCatalogSession(true);

const NAME = "Your title";
const brand = packStoryDesignText();
// The story's design, as the server's published snapshot answers it.
configureManaged({
  client: Object.assign(Object.create(managedClient()), managedClient(), {
    getPublicationSnapshot: async () => ({
      snapshot: { root: { yaml: brand } },
    }),
  }),
});

const starterFiles = import.meta.glob<string>(
  "../../workspace/starters/*/*.yaml",
  { query: "?raw", import: "default", eager: true },
);
const diagramKinds = [
  ...new Set(
    Object.keys(starterFiles).map(
      (path) => path.split("/").at(-2) as DiagramKind,
    ),
  ),
];
const diagrams = diagramKinds.flatMap((kind) =>
  listStarters(
    kind,
    Object.entries(starterFiles).map(([path, text]) => ({
      path: path.replace("../../workspace/", ""),
      text,
    })),
  ).map((starter) => ({
    start: `${kind}/${starter.id}`,
    text: () =>
      textFor({
        kind,
        role: "diagram",
        name: NAME,
        description: "",
        folder: "",
        starter,
      }),
  })),
);
const checked = (made: { text: string | null; error: string | null }) => {
  if (made.error || !made.text) throw new Error(made.error || "no text");
  return made.text;
};
const stories = storyStartSet(
  [
    ["Linear deck", "linear-deck.story.md"],
    ["Walkthrough with detours", "walkthrough-with-detours.story.md"],
    ["Demo story", "demo-story.story.md"],
  ].map(([title, file], i) => ({
    id: `t${i}`,
    title: title!,
    text: packStarterText(file!),
  })),
  [{ id: "brand", title: "Corporate", text: brand }],
);
const design = Object.keys(stories.brands)[0]!;

const STARTS: Record<AssetType, { start: string; text: () => string }[]> = {
  diagram: diagrams,
  document: DOCUMENT_STEP_CHOICES.map((choice) => ({
    start: choice.id,
    text: () => checked(documentPreview(choice.id, OUTLINE_OPTION, [], NAME)),
  })),
  story: STORY_STARTERS.map(({ id }) => ({
    start: id,
    text: () =>
      checked(
        storyStartText(
          stories,
          id,
          stories.brands[design]!.defaultKind ?? null,
          NAME,
          design,
        ),
      ),
  })),
  whiteboard: whiteboardStarts([]).map(({ id }) => ({
    start: id,
    text: () => whiteboardStartText([], id, NAME),
  })),
  chart: OFFERED_CHART_FORMS.map((form) => ({
    start: form.id,
    text: () => checked(newChartText({ form: form.id, name: NAME })),
  })),
};

interface Shown {
  type: AssetType;
  start: string;
}

function App() {
  const [shown, setShown] = useState<Shown | null>(() =>
    params.has("type")
      ? { type: params.get("type") as AssetType, start: params.get("start")! }
      : null,
  );
  Object.assign(window, { __preview: setShown });
  if (!shown) return null;
  const Preview = PREVIEWS[shown.type];
  const entry = STARTS[shown.type].find((s) => s.start === shown.start);
  return (
    <div
      data-slot="harness-sheet"
      className="relative overflow-hidden"
      style={{ width: 382, height: 392 }}
    >
      <Suspense fallback={null}>
        <Preview
          text={entry!.text()}
          name={NAME}
          onSettled={(ms) => Object.assign(window, { __settledMs: ms })}
        />
      </Suspense>
    </div>
  );
}

const GALLERY_WIDTHS = { "3": 440, "2": 370, phone: 390 };

function Galleries({ size }: { size: keyof typeof GALLERY_WIDTHS }) {
  const types = Object.keys(STARTS) as AssetType[];
  return (
    <div
      data-slot="harness-galleries"
      className="flex w-max flex-wrap items-start gap-6 bg-card text-foreground"
    >
      <div style={{ width: size === "phone" ? 390 : 160 }}>
        <TypeList types={types} value="story" onChange={() => {}} />
      </div>
      {types.map((type) => {
        const groups = galleryGroups(type, {
          types,
          starts: {},
          whiteboardTemplates: [],
          chartTemplates: [],
          profile: null,
          storyRefusal: (id) =>
            id === "demo-story" ? "This design has no demo slide." : null,
        });
        return (
          <div
            key={type}
            className="flex flex-col"
            style={{ width: GALLERY_WIDTHS[size] }}
          >
            <Gallery
              groups={groups}
              query=""
              onQuery={() => {}}
              chosenKey={groups[0]!.tiles[1]!.key}
              onChoose={() => {}}
              onDone={() => {}}
              tilesPerRow={size === "phone" ? null : size === "2" ? 2 : 3}
              searchRef={null}
            />
          </div>
        );
      })}
    </div>
  );
}

/** An open Pages view: another document, laid out and left standing under the sheet. */
async function openPages(start: string) {
  const { layoutPrintDocument } =
    await import("../../src/managed/document-export/print-document");
  const { surface } = await layoutPrintDocument({
    text: STARTS.document.find((entry) => entry.start === start)!.text(),
    name: NAME,
    references: null,
    images: null,
  });
  surface.setAttribute("style", "position:absolute;top:460px;left:0");
  surface.dataset.slot = "harness-pages";
}

/** The page labels of two texts in different designs, laid out one by one or at the same time. */
async function pageLabels(together: boolean) {
  const [{ layoutPages }, { PLAIN_DESIGN }] = await Promise.all([
    import("../../src/managed/document-export/paged-layout"),
    import("../../src/managed/document-export/designs"),
  ]);
  const run = async (offset: number, apart: boolean) => {
    const content = document.createDocumentFragment();
    for (let i = 0; i < 120; i += 1) {
      const line = document.createElement("p");
      line.textContent = `Paragraph ${i}`;
      content.append(line);
    }
    const target = document.createElement("div");
    target.setAttribute("style", "position:absolute;top:460px;left:0");
    document.body.append(target);
    const layout = await layoutPages(
      content,
      target,
      { title: NAME, mark: null },
      { ...PLAIN_DESIGN, frame: { "page-number-offset": offset } },
      apart,
    );
    const labels = layout.pages.map((page) =>
      page.style.getPropertyValue("--atlas-page-label"),
    );
    layout.destroy();
    target.remove();
    return labels;
  };
  if (together) return Promise.all([run(0, false), run(1, true)]);
  return [await run(0, false), await run(1, true)];
}

Object.assign(window, {
  __openPages: openPages,
  __pageLabels: pageLabels,
  __starts: Object.entries(STARTS).flatMap(([type, list]) =>
    list.map(({ start }) => ({ type, start })),
  ),
  __design: design,
});
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {params.has("gallery") ? (
      <Galleries size={params.get("gallery") as keyof typeof GALLERY_WIDTHS} />
    ) : (
      <App />
    )}
  </StrictMode>,
);
document.documentElement.dataset.harness = "ready";
