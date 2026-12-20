/**
 * DG-329 test harness: the real Create window and the real Properties window on the design
 * fixtures, served by a throwaway Vite server (scripts/tests/design-picker-browser.mjs). No server:
 * the client is `configureManaged`'s stand-in, and what is created or written is recorded on
 * `window.__created` and `window.__edits`.
 *
 * Query: `theme=light|dark`; `view=story-create|document-create|story-props|document-props|
 * diagram-props`; `state=filled|empty|loading|error|nodefault|unnamed|none|pinned|restricted|
 * conflict|readonly|notediting|reader|fields|fields13|fields-notediting|fields-reader|long|single|
 * custom|unsorted|thin|bare`;
 * `hold=1` keeps the designs and the panel unanswered in any state, `reading=1` the starters,
 * `versions=hold` a design's version history alone, `changes=<n>` a pin (a story's or a document's)
 * that many versions behind, `summary=long` with a story change summary longer than a line,
 * `slides=<n>` a story of that many slides (one by default);
 * `closed=1` opens Properties only on `__openProperties`, and `menu=1` adds the real File menu items
 * for it. `__prepareProperties(kind)` runs what that menu runs, on these designs, and answers once
 * the read has. `ownread=1` leaves the panel to read as the app does; `__designAreaReads` counts the
 * designs reads that reach the stand-in client, which refuses them.
 * DG-611: Properties also mounts the choice panel (`design-choice-panel`), which reads the design
 * systems (Corporate, official; Summit 2026) through `getDesignSystems` in the same states (held in
 * `loading` and `hold=1`, refused in `error` until `__designsOk`, none in `empty` and `none`);
 * `folder=corporate` has a folder design system reach the asset, so Follow names it.
 */
import { harnessTheme } from "../harness-theme";
import { lazy, StrictMode, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import { parse, stringify } from "yaml";
import "@elabs-ai/components-tokens/styles.css";
import "../../src/index.css";
import customerStoryText from "../../workspace/templates/customer-story.md?raw";
import solutionDesignText from "../../workspace/templates/solution-design.md?raw";
import { FIXTURE_DESIGN_DATA } from "../../src/design/design-data";
import { setCatalogSession } from "../../src/catalog/catalog-source";
import { CreateDialog, type CreateTarget } from "../../src/home/create-dialog";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Toaster,
} from "@elabs-ai/components-ui";
import { DocumentPropertiesDialog } from "../../src/managed/document-properties-dialog";
import { prepareProperties } from "../../src/managed/prepare-properties";
import { managedDocumentActions } from "../../src/managed/document-store";
import { configureManaged } from "../../src/managed/store";
import { setStorageAccount } from "../../src/managed/account-storage";
import { storyStartSet } from "../../src/managed/story-starters";
import {
  contractFromManifest,
  parseTemplate,
} from "../../server/managed/story-template.mjs";
import type { HostedDesign } from "../../src/design/design-source";
import { packStarterText } from "../pack-content";

const brand = packStarterText("corporate.story-template.yaml");
const linear = packStarterText("linear-deck.story.md");
const walkthrough = packStarterText("walkthrough-with-detours.story.md");
const demo = packStarterText("demo-story.story.md");
const whitepaperText = packStarterText("whitepaper.md");

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
const view = params.get("view") ?? "story-create";
const state = params.get("state") ?? "filled";
const hold = params.get("hold") === "1";
const reading = params.get("reading") === "1";
const holdVersions = params.get("versions") === "hold";
const closedAtFirst =
  params.get("closed") === "1" || params.get("menu") === "1";
const withMenu = params.get("menu") === "1";
const changesBehind = Number(params.get("changes") ?? 0);
const slideCount = Math.max(1, Number(params.get("slides") ?? 1));
const changeSummary =
  params.get("summary") === "long"
    ? "A wider quote layout, a calmer cover, section dividers that carry the chapter's number, and a closing slide that names the next step."
    : "A wider quote layout and a calmer cover.";

const created: { name: string; folder: string; text?: string }[] = [];
const edits: string[] = [];
Object.assign(window, {
  __created: created,
  __edits: edits,
  __designsOk: false,
  __closed: 0,
  __holdDesigns: false,
  __designAreaReads: 0,
  __openProperties: () => managedDocumentActions.openDialog("properties"),
});

const noDefault = <T extends { isDefault: boolean }>(list: readonly T[]) =>
  list.map((entry) => ({ ...entry, isDefault: false }));

/** `long`: a label with spaces and one that has none to wrap at; the block is pinned as well. */
const LONG_LABEL =
  "Quarterly enterprise architecture review and customer-presentation-master-design-for-the-northern-region";
const LONG_THEME = "Northern region enterprise architecture review boards";
const PINNED = state === "pinned" || state === "long";

/** The fixtures as `long` draws them: every design and theme with a long name. */
function longFixture() {
  const fixture = FIXTURE_DESIGN_DATA;
  return {
    ...fixture,
    storyDesigns: fixture.storyDesigns.map((design, index) =>
      index === 0 ? { ...design, label: LONG_LABEL } : design,
    ),
    documentDesigns: fixture.documentDesigns.map((design, index) =>
      index === 0 ? { ...design, label: LONG_LABEL } : design,
    ),
    themes: fixture.themes.map((theme) => ({ ...theme, label: LONG_THEME })),
  };
}

/** `single`: the tenant has one design of each kind, as a freshly seeded one does. */
function singleFixture() {
  const fixture = FIXTURE_DESIGN_DATA;
  return {
    ...fixture,
    storyDesigns: fixture.storyDesigns.slice(0, 1),
    documentDesigns: fixture.documentDesigns.slice(0, 1),
  };
}

/** `custom`: a tenant's own document design, which Atlas has no print look for. */
function customFixture() {
  const fixture = FIXTURE_DESIGN_DATA;
  return {
    ...fixture,
    documentDesigns: fixture.documentDesigns.map((design, index) =>
      index === 1
        ? { ...design, name: "northwind-report", label: "Northwind report" }
        : design,
    ),
  };
}

/** `unsorted`: the listing's own order, with the default last and the rest not by label. */
function unsortedFixture() {
  const fixture = FIXTURE_DESIGN_DATA;
  const others = <T extends { name: string; label: string }>(
    list: readonly T[],
  ) => [
    { ...list[1]!, name: "zulu", label: "Zulu" },
    { ...list[1]!, name: "alpha", label: "Alpha" },
    list[0]!,
  ];
  return {
    ...fixture,
    storyDesigns: others(fixture.storyDesigns),
    documentDesigns: others(fixture.documentDesigns),
  };
}

function hostedDesign(): HostedDesign {
  const fixture =
    state === "long"
      ? longFixture()
      : state === "single"
        ? singleFixture()
        : state === "custom"
          ? customFixture()
          : state === "unsorted"
            ? unsortedFixture()
            : FIXTURE_DESIGN_DATA;
  const empty = state === "empty";
  const data = {
    ...fixture,
    themeSummaries: empty
      ? []
      : state === "nodefault"
        ? noDefault(fixture.themeSummaries)
        : fixture.themeSummaries,
    storyDesigns: empty
      ? []
      : state === "nodefault" || state === "none"
        ? noDefault(fixture.storyDesigns)
        : fixture.storyDesigns,
    documentDesigns: empty
      ? []
      : state === "nodefault" || state === "none"
        ? noDefault(fixture.documentDesigns)
        : fixture.documentDesigns,
  };
  const entries = new Map<string, unknown>();
  for (const design of data.storyDesigns)
    entries.set(`stories:${design.name}`, {
      section: "stories",
      name: design.name,
      document: { id: `story-${design.name}` },
    });
  for (const design of data.documentDesigns)
    entries.set(`documents:${design.name}`, {
      section: "documents",
      name: design.name,
      document: { id: `doc-${design.name}` },
    });
  return { data, entries, absent: false } as unknown as HostedDesign;
}

const refused = () => Promise.reject(new Error("The read was refused."));
const held = () => new Promise<never>(() => undefined);

/** The designs read, as `state` asks; a retry succeeds once the test sets `__designsOk`. */
function designs(): Promise<HostedDesign> {
  if (
    state === "loading" ||
    hold ||
    (window as unknown as { __holdDesigns: boolean }).__holdDesigns
  )
    return held();
  if (
    state === "error" &&
    !(window as unknown as { __designsOk: boolean }).__designsOk
  )
    return refused();
  return Promise.resolve(hostedDesign());
}

const firstStory = FIXTURE_DESIGN_DATA.storyDesigns[0]!;
const firstDocument = FIXTURE_DESIGN_DATA.documentDesigns[0]!;

const ref = (version: string, number: number) => ({
  version,
  publicationId: `pub-${number}`,
  publicationNumber: number,
});

/** A story design's manifest at one version, as a publication holds it. */
const storyManifest = (version: string) =>
  brand
    .replace(/^template:\s*\S+/m, `template: ${firstStory.name}`)
    .replace(/^version:\s*\S+/m, `version: ${version}`);

/** Which version each harness publication of a story design holds. */
const STORY_PUBLICATIONS: Record<string, string> = {
  "pub-3": firstStory.version,
  "pub-2": "1.1.0",
  "pub-1": "1.0.0",
  "sp-2": "1.1.0",
  "sp-1": "1.0.0",
};

const author = (id: string, displayName: string) => ({ id, displayName });

/**
 * DG-611: the design systems the choice panel lists, read through `getDesignSystems`. Corporate is
 * the official one (its members are the fixtures' default story design, document design and
 * theme); Summit 2026 is another one the person can read. `empty` and `none`: none readable.
 * `folder=corporate`: a folder design system reaches the asset, so Follow says which.
 */
const FOLDER_ID = "folder-harness";
const systemRow = (
  id: string,
  name: string,
  label: string,
  official: boolean,
  members: Record<"story-template" | "document-design" | "theme", string>,
) => ({
  id,
  name,
  label,
  description: null,
  version: "1.0.0",
  publicationId: `pub-${id}`,
  official,
  lives: { area: "design", folderId: null, path: ["Brand"] },
  isDefault: false,
  owners: [],
  lastPublished: null,
  usage: { total: 0 },
  board: {
    swatches: [],
    font: null,
    counts: { colours: 0, fonts: 0, artwork: 0 },
  },
  members: (["story-template", "document-design", "theme"] as const).map(
    (kind) => ({
      kind,
      documentId: `${id}-${kind}`,
      name: members[kind],
      label: members[kind],
      version: "1.0.0",
      publicationId: `pub-${id}-${kind}`,
    }),
  ),
});
const SYSTEMS = [
  systemRow(
    "sys-corporate",
    "corporate",
    state === "long" ? LONG_LABEL : "Corporate",
    true,
    {
      "story-template": "corporate",
      "document-design": "plain",
      theme: "corporate",
    },
  ),
  systemRow("sys-summit", "summit", "Summit 2026", false, {
    "story-template": "summit",
    "document-design": "whitepaper",
    theme: "event",
  }),
];
/** The systems read as `state` asks: held, refused until `__designsOk`, none, or the list. */
function systemsRead(): Promise<unknown[]> {
  if (
    state === "loading" ||
    hold ||
    (window as unknown as { __holdDesigns: boolean }).__holdDesigns
  )
    return held();
  if (
    state === "error" &&
    !(window as unknown as { __designsOk: boolean }).__designsOk
  )
    return refused();
  return Promise.resolve(state === "empty" || state === "none" ? [] : SYSTEMS);
}

const client = {
  // A read of a page of the area is the designs'; the one row the tenant's default asks for is not.
  getDesignArea: async ({ limit }: { limit: number }) => {
    const seen = window as unknown as { __designAreaReads: number };
    if (limit > 1) seen.__designAreaReads += 1;
    throw new Error("The harness passes its designs through `load`.");
  },
  documentWatch: async () => ({ state: "default" }),
  getDesignSystems: async () => ({ systems: await systemsRead() }),
  getDesignSystem: async (id: string) => {
    const found = SYSTEMS.find((system) => system.id === id);
    if (!found) throw new Error("not found");
    return found;
  },
  getFolderDesignSystem: async (folderId: string) => ({
    folderId,
    own: null,
    nearest:
      params.get("folder") === "corporate"
        ? { packageId: "sys-corporate", folderId, inherited: false }
        : null,
  }),
  getStoryTemplatePanel: async (documentId: string) => {
    if (
      state === "loading" ||
      hold ||
      (window as unknown as { __holdDesigns: boolean }).__holdDesigns
    )
      return held();
    if (
      state === "restricted" ||
      (state === "error" &&
        !(window as unknown as { __designsOk: boolean }).__designsOk)
    )
      return refused();
    return {
      documentId,
      template: firstStory.name,
      templateDocument: {
        documentId: `story-${firstStory.name}`,
        // As the server sends it: the design document's stored title, not the label it is listed by.
        title: firstStory.name,
      },
      mode: PINNED || state === "conflict" ? "pinned" : "latest",
      resolved: PINNED ? ref("1.0.0", 1) : ref(firstStory.version, 3),
      latest: ref(
        changesBehind ? `1.${changesBehind}.0` : firstStory.version,
        3,
      ),
      step: PINNED ? "minor" : null,
      changes: changesBehind
        ? Array.from({ length: changesBehind }, (_, index) => ({
            version: `1.${changesBehind - index}.0`,
            publicationId: `pub-many-${index}`,
            publishedAt: "2026-09-01T09:00:00Z",
            step: "minor",
            summary: changeSummary,
          }))
        : PINNED
          ? [
              {
                version: firstStory.version,
                publicationId: "pub-3",
                publishedAt: "2026-10-01T09:00:00Z",
                step: "minor",
                summary: "A wider quote layout and a calmer cover.",
              },
              {
                version: "1.1.0",
                publicationId: "pub-2",
                publishedAt: "2026-09-01T09:00:00Z",
                step: "minor",
                summary: "",
              },
            ]
          : [],
      migration: null,
    };
  },
  listPublications: async (documentId: string) =>
    holdVersions
      ? held()
      : {
          items: documentId.startsWith("story-")
            ? [
                {
                  id: "sp-2",
                  number: 2,
                  author: author("p-dana", "Dana Reed"),
                  createdAt: "2026-09-01T09:00:00Z",
                },
                {
                  id: "sp-1",
                  number: 1,
                  author: author("p-erin", "Erin Holt"),
                  createdAt: "2026-08-01T09:00:00Z",
                },
              ]
            : changesBehind
              ? // `changes=<n>`: the document's pin at 1.0.0 is n versions behind as well.
                Array.from({ length: changesBehind + 1 }, (_, index) => ({
                  id: `dp-many-${changesBehind + 1 - index}`,
                  number: changesBehind + 1 - index,
                  author: author("p-dana", "Dana Reed"),
                  createdAt: "2026-10-01T09:00:00Z",
                }))
              : [
                  {
                    id: "dp-2",
                    number: 2,
                    author: author("p-dana", "Dana Reed"),
                    createdAt: "2026-10-01T09:00:00Z",
                  },
                  {
                    id: "dp-1",
                    number: 1,
                    author: author("p-erin", "Erin Holt"),
                    createdAt: "2026-08-01T09:00:00Z",
                  },
                ],
          nextCursor: null,
        },
  getPublicationSnapshot: async (id: string) => ({
    snapshot: {
      root: {
        yaml:
          id in STORY_PUBLICATIONS
            ? storyManifest(STORY_PUBLICATIONS[id]!)
            : // The Create sheet draws a story with the design its contract names.
              id.startsWith("design:")
              ? designManifest(id.slice("design:".length))
              : id === "dp-2" || id === `dp-many-${changesBehind + 1}`
                ? `version: ${firstDocument.version}\n`
                : id.startsWith("dp-many-") && id !== "dp-many-1"
                  ? `version: 1.0.${Number(id.slice("dp-many-".length)) - 1}\n`
                  : "version: 1.0.0\n",
      },
    },
  }),
  getTemplatePublicationContract: async (id: string) => ({
    contract: contractFromManifest(
      parseTemplate(storyManifest(STORY_PUBLICATIONS[id] ?? "1.0.0")).manifest,
    ),
  }),
};
configureManaged({ client: client as never });
// A signed-in person, as the app's gate sets one: what the account keeps on this browser (the
// design count among it) is theirs. Each check's tab starts with nothing kept.
setStorageAccount({ tenantId: "harness", id: "person" });

/**
 * A story design's manifest as the starters read it. `thin`: its second design has no walkthrough
 * kind and no layout of that name. `bare`: its second design has no kind and no outline at all, so
 * it can draw none of the starters.
 */
function designManifest(name: string) {
  if (name === firstStory.name || (state !== "thin" && state !== "bare"))
    return brand.replace(/^template:\s*\S+/m, `template: ${name}`);
  const manifest = parse(brand) as {
    template: string;
    kinds: Record<string, unknown>;
    layouts: Record<string, unknown>;
  };
  manifest.template = name;
  if (state === "bare") manifest.kinds = {};
  else {
    delete manifest.kinds["solution-walkthrough"];
    delete manifest.layouts["title-2-content"];
  }
  return stringify(manifest);
}

const tree = [{ path: "f1", name: "Personal", children: [] }];
const target: CreateTarget = {
  initialFolder: () => "f1",
  load: async () => ({ sources: [], files: [], folders: () => tree }),
  roleOf: () => "diagram",
  trail: () => ["Personal"],
  ancestors: () => [],
  create: () => Promise.reject(new Error("The harness creates no diagrams.")),
  designs,
  stories: {
    allowed: () => true,
    initialFolder: () => "f1",
    folders: () => tree,
    load: async () =>
      reading
        ? held()
        : storyStartSet(
            [
              { id: "t1", title: "Linear deck", text: linear },
              {
                id: "t2",
                title: "Walkthrough with detours",
                text: walkthrough,
              },
              { id: "t3", title: "Demo story", text: demo },
            ],
            FIXTURE_DESIGN_DATA.storyDesigns.map((design) => ({
              id: design.name,
              title: design.label,
              text: designManifest(design.name),
            })),
          ),
    create: async (input) => {
      created.push(input);
      return { open: () => undefined };
    },
  },
  documents: {
    allowed: () => true,
    initialFolder: () => "f1",
    folders: () => tree,
    source: (name) => `# ${name}\n`,
    // As Public/Templates holds them: each titled from its file's name.
    templates: async () => [
      { id: "tpl-whitepaper", title: "Whitepaper", text: whitepaperText },
      {
        id: "tpl-customer-story",
        title: "Customer story",
        text: customerStoryText,
      },
      {
        id: "tpl-solution-design",
        title: "Solution design",
        text: solutionDesignText,
      },
    ],
    create: async (input) => {
      created.push(input);
      return { open: () => undefined };
    },
  },
};

/** `reader`: the person may not write, and is outside Edit, as a reader of a shared story is. */
const MAY_NOT_WRITE = ["readonly", "reader", "fields-reader"];
const OUTSIDE_EDIT = [
  "notediting",
  "reader",
  "fields-notediting",
  "fields-reader",
];

/** The `fields*` states leave one field open, so the window lists fields and says what for. */
const OPEN_FIELD =
  state === "fields13"
    ? `\n${Array.from({ length: 13 }, (_, index) => `{{field-${index + 1}}}`).join("\n\n")}\n`
    : state.startsWith("fields")
      ? "\nFor {{customer}}.\n"
      : "";

function storyText() {
  const pin = PINNED
    ? "template-version: 1.0.0\n"
    : state === "conflict"
      ? "template-version: 9.9.9\n"
      : "";
  if (state === "unnamed" || state === "none" || state === "empty")
    return `---\nkind: title-content\ntitle: Quarterly pitch\n---\n\n# Hello\n`;
  const name = state === "restricted" ? "secret-design" : firstStory.name;
  // `slides=<n>`: the slides after the first, each its own section.
  const more = Array.from(
    { length: slideCount - 1 },
    (_, index) =>
      `\n--- {#s-more-${index + 2} layout=title-content}\n# Slide ${index + 2}\n`,
  ).join("");
  return `---\nkind: title-content\ntemplate: ${name} # the house look\n${pin}title: Quarterly pitch\n---\n\n# Hello\n${OPEN_FIELD}${more}`;
}

function documentText() {
  const pin = PINNED
    ? "design-version: 1.0.0\n"
    : state === "conflict"
      ? "design-version: 9.9.9\n"
      : "";
  if (state === "unnamed" || state === "none" || state === "empty")
    return `---\ntitle: Quarterly report\n---\n\n# Hello\n`;
  const name = state === "restricted" ? "secret-design" : firstDocument.name;
  return `---\ndesign: ${name} # the house look\n${pin}title: Quarterly report\n---\n\n# Hello\n${OPEN_FIELD}`;
}

function diagramText() {
  if (state === "unnamed" || state === "none" || state === "empty")
    return "version: 1\ntitle: Flow\nnodes: []\n";
  const name =
    state === "restricted"
      ? "secret-theme"
      : FIXTURE_DESIGN_DATA.themeSummaries[0]!.name;
  return `version: 1\ntheme: ${name} # house\ntitle: Flow\nnodes: []\n`;
}

const KINDS: Record<string, { kind: string; text: () => string }> = {
  "story-props": { kind: "story", text: storyText },
  "document-props": { kind: "doc", text: documentText },
  "diagram-props": { kind: "diagram", text: diagramText },
};

function Properties() {
  const entry = KINDS[view]!;
  const [text, setText] = useState(entry.text);
  return (
    <>
      <Toaster />
      {withMenu ? <FileMenu /> : null}
      <pre
        data-testid="source"
        style={{ position: "absolute", left: -9999, top: 0 }}
      >
        {text}
      </pre>
      <DocumentPropertiesDialog
        text={text}
        onChange={(next) => {
          edits.push(next);
          setText(next);
        }}
        readOnly={MAY_NOT_WRITE.includes(state)}
        editing={!OUTSIDE_EDIT.includes(state)}
        // `ownread=1`: the panel reads as the app does; the stand-in client refuses that read, so
        // the panel can only draw from what the menu read for it.
        loadDesigns={params.get("ownread") === "1" ? undefined : designs}
      />
    </>
  );
}

// Signed in, so the Create sheet draws an asset before it exists.
if (!(view in KINDS)) setCatalogSession(true);

if (view in KINDS) {
  const path = `managed/${view}`;
  managedDocumentActions.show({
    path,
    document: {
      id: `id-${view}`,
      kind: KINDS[view]!.kind,
      title: "Harness",
      folderId: FOLDER_ID,
    },
    head: { yaml: KINDS[view]!.text() },
    publication: null,
    permissions: {},
    settled: true,
  } as never);
  if (!closedAtFirst) managedDocumentActions.openDialog("properties");
}

Object.assign(window, {
  __prepareProperties: async (kind: string) => {
    let answered: Promise<unknown> = Promise.resolve();
    prepareProperties(kind, () => {
      const read = designs();
      answered = read;
      return read;
    });
    await answered;
  },
});

/** The File menu's items for the document on show: the real ones, as the top bar mounts them. */
const ManagedFileItems = lazy(() =>
  import("../../src/managed/document-chrome").then((module) => ({
    default: module.ManagedFileItems,
  })),
);

function FileMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline">
          File
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <Suspense fallback={null}>
          <ManagedFileItems path={`managed/${view}`} />
        </Suspense>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function App() {
  const [open, setOpen] = useState(true);
  if (view in KINDS) return <Properties />;
  return (
    <>
      <CreateDialog
        open={open}
        onOpenChange={(next) => {
          if (!next)
            Object.assign(window, {
              __closed:
                (window as unknown as { __closed: number }).__closed + 1,
            });
          setOpen(next);
        }}
        target={target}
      />
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
document.documentElement.dataset.harness = "ready";
