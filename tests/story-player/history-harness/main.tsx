/**
 * DG-226 milestone 5 (history and compare) test harness: the shipped Versions tab entry
 * (`TimelineEntry`, expanded) and the shipped compare Visual tab (`VisualTab`) of a story, served
 * by a throwaway Vite server (scripts/tests/story-history-thumbnails-browser.mjs). The revision
 * read goes through a page-local managed client (`configureManaged`); the thumbnail route is the
 * real `fetch`, answered by the browser test (`page.route`).
 *
 * Query: `theme=light|dark`, `view=history|compare|diagram`, `data=mixed|long|many`,
 * `current=N` (the changed row J and K stopped on; -1 by default).
 *
 * History: one expanded entry of the story (`HISTORY_REV`). Compare: the story (`BEFORE_REV`)
 * against a newer version (`AFTER_REV`) in which the demo leaves the main route, the lineage
 * image joins it after the cover and the end slide is reworded. `data=long` adds four scenes with
 * long titles (8 on the route), `data=many` twenty-six more (30 on the route); in their newer
 * version the last added scene leaves the route too. `view=diagram`: the Visual tab of a diagram
 * (scripts/tests/fixtures/managed-e2e-template.yaml) with a part added, one changed and one
 * removed, for the shared change colours.
 */
import "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TimelineRoot, TooltipProvider } from "@elabs-ai/components-ui";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import mixedText from "../../fixtures/stories/minimal-mixed.md?raw";
import diagramText from "../../../scripts/tests/fixtures/managed-e2e-template.yaml?raw";
import { VisualTab } from "../../../src/history/compare/visual-tab";
import { TimelineEntry } from "../../../src/history/timeline-entry";
import type { HistoryEntry } from "../../../src/history/history-client";
import type { ManagedClient } from "../../../src/managed/client";
import type {
  ManagedRevision,
  RenderSnapshot,
} from "../../../src/managed/guards";
import { configureManaged } from "../../../src/managed/store";
import { registerIconPacks } from "../../../src/icons/register-packs";
import {
  appThemes as packThemes,
  schemeAttributes,
} from "../../../src/themes/app-theme";

const params = new URLSearchParams(location.search);
const scheme = params.get("theme") === "dark" ? "dark" : "light";
const themeName = schemeAttributes(scheme)["data-theme"];
for (const [name, value] of Object.entries(schemeAttributes(scheme)))
  document.documentElement.setAttribute(name, value);
// The diagram compare draws the canvas, which reads the theme and the icon packs.
registerIconPacks();
const view = params.get("view") ?? "history";
const data = params.get("data") ?? "mixed";
const current = Number(params.get("current") ?? -1);

const LONG_TITLE =
  "Data residency and sovereignty across the three European regions, explained";
/** `count` extra image scenes, the first with a long title, every third a diagram. */
function extraScenes(count: number): { ids: string[]; yaml: string } {
  const ids: string[] = [];
  const lines: string[] = [];
  for (let i = 1; i <= count; i += 1) {
    const id = `sc-x${i}`;
    ids.push(id);
    const title =
      i === 1
        ? LONG_TITLE
        : i % 4 === 0
          ? `Support model ${i}`
          : `Scene ${i} of the appendix with a longer name`;
    lines.push(
      i % 3 === 0
        ? `    - type: diagram\n      id: ${id}\n      title: "${title}"\n      ref: ws/fixture-til-layers\n      lens: technical`
        : `    - type: image\n      id: ${id}\n      title: "${title}"\n      ref: ws/fixture-lineage-image\n      alt: "Picture ${i}"`,
    );
  }
  return { ids, yaml: lines.join("\n") };
}
const EXTRA = data === "long" ? 4 : data === "many" ? 26 : 0;
const extra = extraScenes(EXTRA);
const OLD_STOPS = ["s-open", "sc-arch", "sc-demo", ...extra.ids, "s-end"];
const NEW_STOPS = [
  "s-open",
  "sc-detail",
  "sc-arch",
  ...extra.ids.slice(0, EXTRA > 0 ? -1 : undefined),
  "s-end",
];
const STORY = mixedText
  .replace("  connections:", `${extra.yaml}${EXTRA ? "\n" : ""}  connections:`)
  .replace(
    'title: "The architecture"',
    data === "mixed"
      ? 'title: "The architecture"'
      : 'title: "The architecture of the governed analytics platform from source systems to the executive dashboards"',
  )
  .replace(
    "stops: [s-open, sc-arch, sc-demo, s-end]",
    `stops: [${OLD_STOPS.join(", ")}]`,
  );

const DOC = "33333333-3333-4333-8333-333333333333";
const OWNER = "55555555-5555-4555-8555-555555555555";
const HISTORY_REV = "44444444-4444-4444-8444-444444444444";
const BEFORE_REV = "11111111-1111-4111-8111-111111111111";
const AFTER_REV = "22222222-2222-4222-8222-222222222222";

const NEWER = STORY.replace(
  `stops: [${OLD_STOPS.join(", ")}]`,
  `stops: [${NEW_STOPS.join(", ")}]`,
).replace("# Thank you", "# Thank you, and questions");

/**
 * The diagram: `legacy` removed, `cache` added, `store` retitled; and, for the flow marks, the
 * flow legacy -> store removed, cache -> store added and app -> store relabelled.
 */
const DIAGRAM_BEFORE = diagramText
  .replace(
    "      - id: store\n",
    "      - id: legacy\n        title: Legacy export\n      - id: store\n",
  )
  .concat("  - legacy -> store\n");
const DIAGRAM_AFTER = diagramText
  .replace(
    "      - id: store\n",
    "      - id: cache\n        title: Read cache\n      - id: store\n",
  )
  .replace("title: Operational database", "title: Operational database v2")
  .replace("Reads and writes", "Reads, writes and caches")
  .concat("  - cache -> store\n");

function revision(
  id: string,
  yaml: string,
  createdAt: string,
): ManagedRevision {
  return {
    id,
    documentId: DOC,
    parentRevisionId: null,
    restoredFromRevisionId: null,
    actorId: OWNER,
    createdAt,
    summary: "",
    yaml,
    contentHash: id,
    schemaVersion: "1",
    valid: true,
    diagnostics: [],
    lineage: null,
    reviewBasePublicationId: null,
  };
}

const diagram = view === "diagram";
const revisions = new Map([
  [HISTORY_REV, revision(HISTORY_REV, STORY, "2026-11-07T09:30:00Z")],
  [
    BEFORE_REV,
    revision(
      BEFORE_REV,
      diagram ? DIAGRAM_BEFORE : STORY,
      "2026-11-06T15:00:00Z",
    ),
  ],
  [
    AFTER_REV,
    revision(
      AFTER_REV,
      diagram ? DIAGRAM_AFTER : NEWER,
      "2026-11-07T09:30:00Z",
    ),
  ],
]);

configureManaged({
  client: {
    getRevision: async (_document: string, id: string) => {
      const found = revisions.get(id);
      if (!found) throw new Error(`No revision ${id}`);
      return found;
    },
    // A catalog-free diagram: its pinned snapshot carries nothing to resolve.
    getRevisionSnapshot: async () =>
      ({
        root: {},
        components: [],
        catalog: [],
        assets: [],
        rendererVersion: "harness",
        manifestVersion: 2,
        manifestHash: "harness",
      }) as unknown as RenderSnapshot,
  } as unknown as ManagedClient,
});

const entry: HistoryEntry = {
  id: HISTORY_REV,
  documentId: DOC,
  parentRevisionId: BEFORE_REV,
  restoredFromRevisionId: null,
  actorId: OWNER,
  createdAt: "2026-11-07T09:30:00Z",
  kind: "edit",
  summary: "Architecture before the demo",
  summaryEdited: false,
  digest: null,
  valid: true,
  contentHash: HISTORY_REV,
  publications: [],
  resolvedThreadCount: 0,
  orphanedThreadCount: 0,
  author: { id: OWNER, displayName: "Ada Author", markerColor: 1 },
};

function History() {
  return (
    <div className="mx-auto w-full max-w-[24rem] p-4">
      <TimelineRoot variant="plain">
        <TimelineEntry
          entry={entry}
          document={{ id: DOC, kind: "story", ownerId: OWNER }}
          current
          subjectId={null}
          expanded
          onExpandedChange={() => {}}
          checked={false}
          onCheckedChange={() => {}}
          restoredFromAt={undefined}
          canEditSummary={false}
          onSummarySaved={() => {}}
          onComparePrevious={() => {}}
          onCopyLink={() => {}}
        />
      </TimelineRoot>
    </div>
  );
}

function Compare() {
  const [at, setAt] = useState(current);
  return (
    <div className="mx-auto w-full max-w-5xl p-4">
      <VisualTab
        documentId={DOC}
        kind="story"
        before={revisions.get(BEFORE_REV)!}
        after={revisions.get(AFTER_REV)!}
        marks={[]}
        current={at}
        onCurrent={setAt}
      />
    </div>
  );
}

function DiagramCompare() {
  return (
    <div className="mx-auto w-full max-w-5xl p-4">
      <VisualTab
        documentId={DOC}
        kind="diagram"
        before={revisions.get(BEFORE_REV)!}
        after={revisions.get(AFTER_REV)!}
        marks={[
          { elementId: "cache", change: "added", side: "after" },
          { elementId: "store", change: "changed", side: "before" },
          { elementId: "store", change: "changed", side: "after" },
          { elementId: "legacy", change: "removed", side: "before" },
          { elementId: "cache->store", change: "added", side: "after" },
          { elementId: "app->store", change: "changed", side: "before" },
          { elementId: "app->store", change: "changed", side: "after" },
          { elementId: "legacy->store", change: "removed", side: "before" },
        ]}
        current={current}
      />
    </div>
  );
}

createRoot(document.getElementById("app")!).render(
  <ThemeProvider
    themes={packThemes}
    defaultTheme={themeName}
    storageKey={null}
    motionStorageKey={null}
  >
    <TooltipProvider>
      {view === "compare" ? (
        <Compare />
      ) : view === "diagram" ? (
        <DiagramCompare />
      ) : (
        <History />
      )}
    </TooltipProvider>
  </ThemeProvider>,
);
document.documentElement.dataset.harness = "ready";
