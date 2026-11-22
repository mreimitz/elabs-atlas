/**
 * DG-411 story page v2 harness: the reader (`mountExplore`) over the v2 design target's story
 * (scripts/spikes/rs32/design/v2/story-page.html, its data block): nine scenes on eight routes,
 * three detours, one scene on no route, three sections. Every name is invented for the target.
 * Scenes draw as stubs; the opening's pictures are plain themed cards naming the scene.
 *
 * Used by scripts/tests/story-page-v2-browser.mjs. Query: `theme=dark`, `routes=<n>`,
 * `title=token`, and (deliverable C) `mode=edit`: the same page in Edit, over an in-memory
 * stand-in for the DG-363 story-editing paths that records each call and applies the simple ones
 * to its own copy of the story, so the page redraws as it would after the write.
 * Hooks: `window.boardHarness` (`view()`, `state()`, `idle()`; in Edit `calls()`, `stops(id)`).
 */
import { useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { offeredTransitions } from "../../../src/design/transition-model";
import { openingModel } from "../../../src/story-player/explore/explore-model";
import { ExploreOpening } from "../../../src/story-player/explore/opening";
import { routeMapModel } from "../../../src/story-player/explore/route-map-model";
import type { StorylinePageEdit } from "../../../src/story-player/explore/storyline-page";
import { harnessTheme } from "../../harness-theme";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import { setStorageAccount } from "../../../src/managed/account-storage";
import { mountExplore } from "../../../src/story-player/explore/explore";
import type { ExploreStoryInfo } from "../../../src/story-player/explore/explore-model";
import type { StoryManifest } from "../../../src/story-player/manifest";
import { createStubFactory } from "../stub-adapter";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
setStorageAccount({ tenantId: "tenant-1", id: "board" });

const SCENES: Record<string, [string, string, number?]> = {
  s1: ["From nightly batch to streaming", "slide"],
  s2: ["Where the nightly load hurts", "slide", 3],
  s3: ["Today: the batch pipeline", "diagram"],
  s4: ["Target: one event backbone", "diagram", 4],
  s5: ["What moves first", "slide"],
  s6: ["Replay one order end to end", "demo"],
  s7: ["Decision record: delivery guarantees", "document-excerpt"],
  s8: ["Cost and capacity", "slide", 2],
  s9: ["Decisions we need today", "slide"],
  d1: ["Schema registry in detail", "diagram"],
  d2: ["Why not change data capture everywhere", "slide"],
  d3: ["Sizing assumptions", "document-excerpt"],
  b1: ["Glossary of event terms", "slide"],
};
const ROUTES = [
  [
    "full",
    "Full walkthrough",
    "Architecture review board",
    "s1 s2 s3 s4 s5 s6 s7 s8 s9",
    "s7",
  ],
  ["exec", "Executive brief", "Steering committee", "s1 s2 s4 s8 s9", ""],
  [
    "eng",
    "Engineering deep dive",
    "Platform and data engineers",
    "s1 s3 s4 s5 s6 s7 s9",
    "",
  ],
  ["ops", "Operations handover", "Run and support teams", "s1 s4 s6 s9", "s6"],
  ["fin", "Finance review", "Finance business partners", "s1 s8 s9", ""],
  ["w1", "Workshop, day 1", "Order and stock teams", "s1 s2 s3 s4", ""],
  ["w2", "Workshop, day 2", "Order and stock teams", "s4 s5 s6 s7 s9", ""],
  ["new", "Onboarding for new joiners", "New engineers", "s1 s3 s4 s9", ""],
] as const;
const words = (text: string) => text.split(" ").filter(Boolean);
const only = params.get("routes");
const routes = only ? ROUTES.slice(0, Number(only)) : ROUTES;

const manifest = {
  story: "board",
  // `title=token` proves reading falls back to the document name.
  title:
    params.get("title") === "token"
      ? "{{ title }}"
      : "From nightly batch to streaming",
  revisionId: "board-r1",
  resolvedAt: "2026-11-22T00:00:00.000Z",
  scenes: Object.entries(SCENES).map(([id, [title, type, beats]]) => ({
    id,
    status: "ok",
    type,
    title,
    documentId: "board",
    revisionId: "board-r1",
    revisionKind: "draft",
    capabilities: ["show"],
    ...(beats ? { beats } : {}),
  })),
  sections: [],
  routes: routes.map(([id, title, , stops], i) => ({
    id,
    title,
    default: i === 0,
    stops: words(stops),
  })),
  connections: [
    ["cn-d1", "s4", "d1"],
    ["cn-d2", "s4", "d2"],
    ["cn-d3", "s8", "d3"],
  ].map(([id, from, to]) => ({
    id,
    from,
    to,
    meaning: "explore",
    label: "",
    via: null,
  })),
  diagnostics: [],
} as unknown as StoryManifest;

const info: ExploreStoryInfo = {
  promise:
    "How the order pipeline moves from a nightly load to one event backbone, what changes for each team, and what it costs.",
  owner: "Dana Whitfield",
  updated: "2026-11-21T09:30:00.000Z",
  documentName: "Streaming migration",
  routes: Object.fromEntries(
    routes.map(([id, , audience, , optional]) => [
      id,
      { audience, ...(optional ? { optional: words(optional) } : {}) },
    ]),
  ),
  groups: [
    { title: "The problem", scenes: ["s1", "s2", "s3"] },
    { title: "The target", scenes: ["s4", "d1", "d2", "s5", "s6"] },
    { title: "The decision", scenes: ["s7", "s8", "d3", "s9"] },
  ],
};

/** DG-411: the owned sections behind the groups; "The decision" is left out as a shared one. */
const SECTION_OF_GROUP: Record<string, string> = {
  "The problem": "se-problem",
  "The target": "se-target",
};

const stubs = createStubFactory({
  capabilities: { beats: false, native: false, frame: false, media: false },
});

const pictureOf = (key: string) => (
  <div
    data-harness-picture={key}
    className="grid size-full place-items-center bg-card p-3 text-center text-meta text-muted-foreground"
  >
    {SCENES[key]?.[0] ?? key}
  </div>
);

const frames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

if (params.get("mode") === "edit") mountEdit();
else mountRead();

function mountRead() {
  const mounted = mountExplore(document.getElementById("explore")!, {
    manifest,
    info,
    studioHref: null,
    draft: false,
    adapterFor: (scene) => stubs.adapterFor(scene),
    picture: pictureOf,
  });
  Object.assign(window, {
    boardHarness: {
      async idle() {
        await mounted.session.idle();
        await frames();
      },
      view: () => mounted.session.snapshot().view,
      state: () => {
        const s = mounted.session.snapshot().state;
        return s ? { node: s.node, route: s.route ?? null } : null;
      },
    },
  });
}

type Call = [string, ...unknown[]];

/** Edit: the board over a stand-in for the DG-363 paths (`StorylinePageEdit`). */
function mountEdit() {
  const calls: Call[] = [];
  let current = { manifest, info };
  let redraw: () => void = () => {};
  const routesOf = () =>
    current.manifest.routes as unknown as {
      id: string;
      title: string;
      stops: string[];
    }[];
  const change = (next: (m: typeof current) => typeof current) => {
    current = next(current);
    redraw();
  };
  const setStops = (route: string, stops: string[]) =>
    change((c) => ({
      ...c,
      manifest: {
        ...c.manifest,
        routes: c.manifest.routes.map((r) =>
          r.id === route ? { ...r, stops } : r,
        ),
      } as StoryManifest,
    }));
  const routeInfo = (route: string, patch: Record<string, unknown>) =>
    change((c) => ({
      ...c,
      info: {
        ...c.info,
        routes: {
          ...c.info.routes,
          [route]: { ...(c.info.routes?.[route] ?? {}), ...patch },
        },
      },
    }));
  const explanations = new Map<string, string>();
  const sceneTransitions = new Map<string, string>();
  let storyTransition: string | null = null;
  let description: string | null = info.promise ?? null;
  let renameRoute: string | null = null;
  const record =
    (name: string, apply?: (...args: never[]) => void) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
      (apply as ((...a: unknown[]) => void) | undefined)?.(...args);
    };
  let added = 0;
  const addToGroup = (title: string) => {
    const key = `n${++added}`;
    const groups = current.info.groups ?? [];
    const group = groups.find((g) => g.title === title);
    const full = routesOf().find((r) => r.id === "full")!.stops;
    const last = group
      ? Math.max(...group.scenes.map((k) => full.indexOf(k)))
      : full.length - 1;
    change((c) => ({
      manifest: {
        ...c.manifest,
        scenes: [
          ...c.manifest.scenes,
          { ...c.manifest.scenes[0]!, id: key, title: "New slide" },
        ],
        routes: c.manifest.routes.map((r) =>
          r.id === "full"
            ? {
                ...r,
                stops: [
                  ...r.stops.slice(0, last + 1),
                  key,
                  ...r.stops.slice(last + 1),
                ],
              }
            : r,
        ),
      } as StoryManifest,
      info: {
        ...c.info,
        groups: group
          ? groups.map((g) =>
              g === group ? { ...g, scenes: [...g.scenes, key] } : g,
            )
          : [...groups, { title, scenes: [key] }],
      },
    }));
  };
  const optionalOf = (route: string) =>
    ((current.info.routes?.[route] as { optional?: string[] } | undefined)
      ?.optional ?? []) as string[];
  const build = (): StorylinePageEdit =>
    ({
      description,
      cover: null,
      checks: [],
      optionalStops: new Map(),
      canUndo: true,
      canRedo: false,
      canAddRoute: true,
      renameRoute,
      onRenameShown: () => {
        renameRoute = null;
      },
      ownScenes: new Set(Object.keys(SCENES)),
      transitionDesign: null,
      offeredTransitions: offeredTransitions(undefined),
      storyTransition,
      sceneTransitionOf: (key: string) => sceneTransitions.get(key) ?? null,
      explanationOf: (key: string) => explanations.get(key) ?? null,
      visibilityOf: (key: string, route: string) =>
        routesOf()
          .find((r) => r.id === route)
          ?.stops.includes(key)
          ? optionalOf(route).includes(key)
            ? "optional"
            : "stop"
          : "off",
      canStop: () => true,
      canMove: () => true,
      onlyStopOf: () => null,
      onUndo: record("undo"),
      onRedo: record("redo"),
      onArrange: record("arrange"),
      onTitle: record("title", (title: string) =>
        change((c) => ({
          ...c,
          manifest: { ...c.manifest, title } as StoryManifest,
        })),
      ),
      onDescription: record("description", (next: string | null) => {
        description = next;
        change((c) => ({
          ...c,
          info: { ...c.info, promise: next ?? undefined },
        }));
      }),
      onAddScene: record("addScene"),
      onAddStop: record("addStop"),
      onRemoveStop: record("removeStop"),
      onInsert: record("insert"),
      onNewRoute: record("newRoute", (copyOf?: string) => {
        const id = `r${routesOf().length + 1}`;
        renameRoute = id;
        change((c) => ({
          ...c,
          manifest: {
            ...c.manifest,
            routes: [
              ...c.manifest.routes,
              {
                id,
                title: "",
                default: false,
                stops: copyOf
                  ? [...(routesOf().find((r) => r.id === copyOf)?.stops ?? [])]
                  : ["s1"],
              },
            ],
          } as StoryManifest,
        }));
      }),
      onRenameRoute: record("renameRoute", (route: string, title: string) =>
        change((c) => ({
          ...c,
          manifest: {
            ...c.manifest,
            routes: c.manifest.routes.map((r) =>
              r.id === route ? { ...r, title } : r,
            ),
          } as StoryManifest,
        })),
      ),
      onRouteAudience: record(
        "routeAudience",
        (route: string, audience: string | null) =>
          routeInfo(route, { audience: audience ?? undefined }),
      ),
      onMainRoute: record("mainRoute"),
      onDeleteRoute: record("deleteRoute"),
      onRenameScene: record("renameScene"),
      onDeleteScene: record("deleteScene"),
      onMove: record("move"),
      onCover: record("cover"),
      onAddDetour: record("addDetour"),
      onRelabelDetour: record("relabelDetour"),
      onRemoveDetour: record("removeDetour"),
      onStoryTransition: record("storyTransition", (next: string | null) => {
        storyTransition = next;
        redraw();
      }),
      onSceneTransition: record(
        "sceneTransition",
        (key: string, next: string | null) => {
          if (next) sceneTransitions.set(key, next);
          else sceneTransitions.delete(key);
          redraw();
        },
      ),
      onExplanation: record(
        "explanation",
        (key: string, next: string | null) => {
          if (next) explanations.set(key, next);
          else explanations.delete(key);
          redraw();
        },
      ),
      onVisibility: record(
        "visibility",
        (key: string, route: string, state: string, at?: number) => {
          const stops = [
            ...(routesOf().find((r) => r.id === route)?.stops ?? []),
          ];
          const optional = optionalOf(route).filter((k) => k !== key);
          if (state === "off") {
            setStops(
              route,
              stops.filter((k) => k !== key),
            );
            routeInfo(route, { optional });
            return;
          }
          if (!stops.includes(key)) stops.splice(at ?? stops.length, 0, key);
          setStops(route, stops);
          routeInfo(route, {
            optional: state === "optional" ? [...optional, key] : optional,
          });
        },
      ),
      onEditScene: record("editScene"),
      onAddDetailScene: record("addDetailScene"),
      onDuplicate: record("duplicate"),
      onMoves: record(
        "moves",
        (moves: { route: string; stop: string; to: number }[]) => {
          for (const move of moves) {
            const stops = (
              routesOf().find((r) => r.id === move.route)?.stops ?? []
            ).filter((k) => k !== move.stop);
            stops.splice(move.to, 0, move.stop);
            setStops(move.route, stops);
          }
        },
      ),
      onOperations: record("operations"),
      // DG-411: the Scenes tab's add tiles. "The decision" stands for a shared section (no
      // tile); the others are owned. A new scene joins its group and the full route after the
      // group's last stop there, so the page redraws as after the write.
      sectionOfGroup: (group: { title: string }) =>
        SECTION_OF_GROUP[group.title] ?? null,
      onAddSceneToSection: record("addSceneToSection", (section: string) =>
        addToGroup(
          Object.keys(SECTION_OF_GROUP).find(
            (title) => SECTION_OF_GROUP[title] === section,
          )!,
        ),
      ),
      onNewSection: record("newSection", () => addToGroup("New section")),
    }) as unknown as StorylinePageEdit;

  function Page() {
    const [, setTurn] = useState(0);
    redraw = () => setTurn((n) => n + 1);
    const { manifest: m, info: i } = current;
    const model = useMemo(() => openingModel(m, i), [m, i]);
    const map = useMemo(() => routeMapModel(m, i), [m, i]);
    return (
      <ExploreOpening
        layout="storyline"
        model={model}
        map={map}
        picture={pictureOf}
        edit={build()}
        onStart={record("play")}
      />
    );
  }
  createRoot(document.getElementById("explore")!).render(<Page />);
  Object.assign(window, {
    boardHarness: {
      idle: frames,
      calls: () => JSON.parse(JSON.stringify(calls)) as Call[],
      stops: (route: string) =>
        routesOf().find((r) => r.id === route)?.stops ?? null,
    },
  });
}
document.documentElement.dataset.harness = "ready";
