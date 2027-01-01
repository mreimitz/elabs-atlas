/**
 * DG-294 sections harness: the shipped `StoryStudio` with the reusable-section extensions
 * (`sectionStudio()`) and the chooser's Sections source plugged in, over a fixture story, served
 * by a throwaway Vite server (scripts/tests/story-studio-sections-browser.mjs). The library is a
 * fixture `SectionLibrary` built from the shared section fixtures; no server.
 *
 * Query: `theme=light|dark`, `fixture=pilot|island|host|brief|gov`, `phone=1`, `select=<id>`,
 * `library=empty` (no section can be read), `cut=list|search` (the picker's answer was cut),
 * `restricted=<scene id>` (a scene this person may not read), `source=restricted|unavailable` (every linked
 * instance's source is in that state), `readonly=1`. Asset inputs pick from a fixture list
 * (`ASSETS`).
 */
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { Toaster, TooltipProvider } from "@elabs-ai/components-ui";
import { useCallback, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
const pilotText = packCheckText("stories/sections/pilot-sections.md");
const islandText = packCheckText("stories/sections/pilot-island.md");
import briefText from "../../fixtures/stories/sections/brief.md?raw";
import govText from "../../fixtures/stories/reuse-governance-library.md?raw";
import hostText from "../../fixtures/stories/edits/section-host.md?raw";
import briefInsertedText from "../../fixtures/stories/edits/section-brief-inserted.md?raw";
import govInsertedText from "../../fixtures/stories/edits/section-inserted.md?raw";
import {
  dispatchStoryOperations,
  type AnyStoryOperation,
} from "../../../src/spec/story-ops/dispatch";
import type {
  StudioContext,
  StudioExtensions,
} from "../../../src/story-studio/extensions";
import { scenePanel } from "../../../src/story-studio/scene-panel";
import { sectionStudio } from "../../../src/story-studio/section-studio";
import type {
  ReusableSectionEntry,
  SectionLibrary,
  SectionSourceState,
} from "../../../src/story-studio/section-model";
import {
  StudioChooser,
  useStudioChooser,
} from "../../../src/story-studio/studio-chooser";
import { StoryStudio } from "../../../src/story-studio/story-studio";
import { readStudio } from "../../../src/story-studio/studio-model";
import { parsePresentation } from "../../../server/managed/story-source.mjs";
import type { ChooserAsset } from "../../../src/story-studio/studio-chooser";
import { studioActions } from "../../../src/story-studio/studio-store";
import { packCheckText } from "../../pack-content";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const phone = params.get("phone") === "1";
const PATH = "/stories/sections-harness";
const FIXTURES: Record<string, string> = {
  pilot: pilotText,
  island: islandText,
  host: hostText,
  brief: briefInsertedText,
  gov: govInsertedText,
};
const fixtureText = FIXTURES[params.get("fixture") ?? "host"] ?? hostText;
// `localtitle=<title>`: the fixture's instance holds a local title, the text a restricted or
// withdrawn source must never show.
const localTitle = params.get("localtitle");
const initial = localTitle
  ? fixtureText.replace(
      /(\n {4}- id: in-[\w-]+\n)(?= {6}link: )/,
      `$1      title: ${JSON.stringify(localTitle)}\n`,
    )
  : fixtureText;
const forced = params.get("source");
// `sourcelink=<link>`: only that source is restricted or withdrawn; the others stay readable.
const forcedLink = params.get("sourcelink");
const isForced = (link: string) => !forcedLink || link === forcedLink;

const SOURCES: Record<string, { text: string; title: string }> = {
  brief: { text: briefText, title: "Customer brief library" },
  govlib: { text: govText, title: "Governance library" },
};

function entryOf(
  source: string,
  section: string,
  owner: ReusableSectionEntry["owner"],
): ReusableSectionEntry {
  // Read as the studio reads a story, so slide scenes are scenes too.
  const story = readStudio(SOURCES[source]!.text).story!;
  const found = story.sections.find((s) => s.id === section)!;
  const scenes = found.scenes.flatMap((id) =>
    story.scenes.filter((s) => s.id === id),
  );
  return {
    link: `${source}#${section}`,
    access: "available",
    title: found.title ?? "",
    ...(found.purpose ? { purpose: found.purpose } : {}),
    owner,
    ...(found.estimate ? { estimate: found.estimate } : {}),
    ...(found.audience ? { audience: found.audience } : {}),
    exits: found.exits.map((e) => e.name),
    inputs: (found.inputSchema ?? []).map((i) => ({
      name: i.name,
      type: i.type,
      ...(i.label ? { label: i.label } : {}),
      ...(i.required ? { required: true } : {}),
    })),
    scenes,
    slides: parsePresentation(SOURCES[source]!.text).slides,
  };
}

export const SECTIONS: ReusableSectionEntry[] =
  params.get("library") === "empty"
    ? []
    : [
        entryOf("govlib", "se-gov", { subjectId: null, name: "Dana Reyes" }),
        entryOf("brief", "se-brief", { subjectId: null, name: "Sam Okafor" }),
        // Restricted: listed so the picker shows it as unavailable, with nothing of it.
        { link: "board#se-board", access: "restricted" },
      ];

/** What an asset input offers: one readable picture, one the person may not read. */
const ASSETS: ChooserAsset[] = [
  {
    id: "assets/acme-logo.png",
    title: "Acme logo",
    type: "image",
    access: "available",
  },
  {
    id: "assets/board-only.png",
    title: "Board only",
    type: "image",
    access: "restricted",
  },
];
// Every asset search an input's picker makes; `assets=fresh` hands the studio a new search
// function on every render, which must not search again.
const assetSearches: string[] = [];
const searchAssets = (query: string) => {
  assetSearches.push(query);
  return Promise.resolve(
    ASSETS.filter((a) => a.title.toLowerCase().includes(query.toLowerCase())),
  );
};
const freshAssets = params.get("assets") === "fresh";

const edits: string[] = [];
const operations: AnyStoryOperation[][] = [];
const announced: string[] = [];
const searches: string[] = [];
let current = initial;

const library: SectionLibrary = {
  findSections(query) {
    searches.push(query);
    const q = query.trim().toLowerCase();
    // A withdrawn source is not listed; a restricted one is listed as restricted.
    const listed = SECTIONS.flatMap((s): ReusableSectionEntry[] =>
      forcedLink && s.link === forcedLink
        ? forced === "unavailable"
          ? []
          : forced === "restricted"
            ? [{ link: s.link, access: "restricted" }]
            : [s]
        : [s],
    );
    const cut = params.get("cut");
    return Promise.resolve({
      sections: listed.filter(
        (s) =>
          !q ||
          (s.access === "available" &&
            [s.title, s.owner?.name].some((v) => v?.toLowerCase().includes(q))),
      ),
      cut: cut === "list" || cut === "search" ? cut : null,
    });
  },
  sourceOf(link): SectionSourceState {
    if (forced === "restricted" && isForced(link))
      return { state: "restricted" };
    if (forced === "unavailable" && isForced(link))
      return { state: "unavailable" };
    const entry = SECTIONS.find((s) => s.link === link);
    if (!entry) return { state: "unavailable" };
    if (entry.access === "restricted") return { state: "restricted" };
    return { state: "available", entry };
  },
  sourceHref: (link) =>
    `/tests/story-player/studio-harness/index.html#source=${encodeURIComponent(link)}`,
  readSource(link) {
    const source = SOURCES[link.split("#")[0]!];
    return source
      ? Promise.resolve(source)
      : Promise.reject(new Error("unreadable"));
  },
};

(window as unknown as { harness: unknown }).harness = {
  text: () => current,
  initial,
  edits,
  operations,
  announced,
  searches,
  assetSearches,
  replay: (ops: AnyStoryOperation[]) => dispatchStoryOperations(initial, ops),
  replayOn: (text: string, ops: AnyStoryOperation[]) =>
    dispatchStoryOperations(text, ops),
};

const select = params.get("select");
if (select) {
  studioActions.setPanel(PATH, "scene");
  setTimeout(() => studioActions.select(PATH, select, true), 300);
}

function Harness() {
  const [text, setText] = useState(initial);
  const write = useCallback((next: string) => {
    edits.push(next);
    current = next;
    setText(next);
  }, []);
  const chooser = useStudioChooser();
  const { onInsert, onReplace } = chooser;
  // A fresh search per render when asked; otherwise one for the page.
  const findAssets = useMemo(
    () => (freshAssets ? (q: string) => searchAssets(q) : searchAssets),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new function per text, on purpose
    [freshAssets ? text : null],
  );
  const bridge = useCallback(
    (context: StudioContext): StudioContext => ({
      ...context,
      apply(ops, label) {
        operations.push(ops as AnyStoryOperation[]);
        return context.apply(ops, label);
      },
      announce(message) {
        announced.push(message);
        context.announce(message);
      },
    }),
    [],
  );
  const extensions = useMemo<StudioExtensions>(() => {
    const scene = scenePanel({
      access: () => "available",
      assetHref: (ref) =>
        `/tests/story-player/studio-harness/index.html#${ref}`,
    });
    const sections = sectionStudio({
      library,
      scene,
      phone,
      findAssets,
      // The panel and the card already hand over the recorded context.
      onReplace,
      restricted: (id) => id !== null && id === params.get("restricted"),
    });
    return {
      onInsert: (at, context) => onInsert(at, bridge(context)),
      panels: sections.panels.map((panel) => ({
        ...panel,
        render: (context) => panel.render(bridge(context)),
      })),
      linkedSection: sections.linkedSection,
      sectionInputs: (section, context) =>
        sections.sectionInputs(section, bridge(context)),
    };
  }, [onInsert, onReplace, bridge, findAssets]);
  return (
    <>
      <StoryStudio
        path={PATH}
        text={text}
        onSourceEdit={write}
        editable={params.get("readonly") !== "1"}
        phone={phone}
        extensions={extensions}
      />
      <StudioChooser
        request={chooser.request}
        onClose={chooser.close}
        layouts={[{ name: "title-content", title: "Title and content" }]}
        findAssets={() => Promise.resolve([])}
        assetHref={() => "#"}
        sections={library}
      />
    </>
  );
}

createRoot(document.getElementById("app")!).render(
  <TooltipProvider>
    <Harness />
    {/* The app's one Toaster (src/app.tsx): a change's Undo message shows in it. */}
    <Toaster />
  </TooltipProvider>,
);
document.documentElement.dataset.harness = "ready";
