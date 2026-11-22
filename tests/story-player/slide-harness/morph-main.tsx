/**
 * DG-369 test harness: the auto morph on the player's one stage, through the real story page
 * (`src/story-player/page/story-page.tsx`: the session, its scene runtime and its player stage,
 * exactly as the hosted story page steps). Four slides of
 * `tests/fixtures/story-player/morph-scenes.md`, compiled here with the shipped compiler on the
 * corporate starter template and drawn by the real slide adapter, each in its own shadow root.
 * Box `b-move` (with card `c-move` in it) has a different place, size and fill on each slide;
 * slides b, c and d have `auto-animate=true`, and c's box carries `speed=slow delay=3
 * easing=exit`.
 *
 *   route rt-main: a → b → c
 *   cn-detail (explore): a → d        cn-jump (goto): c → d
 *
 * Nothing forces `auto`: the player resolves each step itself (RS-32 motion contract section 2)
 * and pairs the two scenes of the step actually taken.
 *
 * `window.morphHarness`: `session()`, `step(op, edgeId?)` (one operation of the strip:
 * continue, back, explore, return, goto; resolves once the step's transition has started),
 * `stage()` (the stage host), `node()` (the scene shown).
 *
 * Query: `theme=light|dark`; `slowfit=1`: every ResizeObserver reports 200 ms late, as on a slow
 * first load, so a slide shown only now fits its canvas to the stage late (DG-369's fit race).
 */
import { harnessTheme } from "../../harness-theme";
import { createElement, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@elabs-ai/components-tokens";
import { TooltipProvider } from "@elabs-ai/components-ui";
import "@elabs-ai/components-tokens/styles.css";
import "../../../src/index.css";
import scenesText from "../../fixtures/story-player/morph-scenes.md?raw";
import {
  appThemes as packThemes,
  schemeAttributes,
} from "../../../src/themes/app-theme";
import { registerIconPacks } from "../../../src/icons/register-packs";
import { setManagedRoutes } from "../../../src/routes/use-hash";
import {
  contractFromManifest,
  parseTemplate,
} from "../../../server/managed/story-template.mjs";
import { compilePresentation } from "../../../server/managed/story-compile.mjs";
import { templatePreviewResolve } from "../../../src/managed/template-preview-model";
import type { SceneAdapter } from "../../../src/story-player/adapter";
import type {
  ReadableScene,
  StoryManifest,
} from "../../../src/story-player/manifest";
import type { OperationId } from "../../../src/story-player/navigation";
import { deckSlides } from "../../../src/story-player/slide/slide-deck";
import { createSlideAdapter } from "../../../src/story-player/slide/slide-adapter";
import { StoryPage } from "../../../src/story-player/page/story-page";
import type { StorySession } from "../../../src/story-player/page/story-session";
import { packStarterText } from "../../pack-content";

const params = new URLSearchParams(location.search);
const scheme = params.get("theme") === "dark" ? "dark" : "light";
document.documentElement.dataset.theme = harnessTheme(params.get("theme"));
if (params.get("slowfit") === "1") {
  const Native = window.ResizeObserver;
  window.ResizeObserver = class extends Native {
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) =>
        setTimeout(() => callback(entries, observer), 200),
      );
    }
  };
}

const parsed = parseTemplate(packStarterText("corporate.story-template.yaml"));
if (!parsed.manifest) throw new Error(JSON.stringify(parsed.diagnostics));
const template = parsed.manifest;
const compiled = compilePresentation(
  scenesText,
  contractFromManifest(template),
  null,
);
if (
  compiled.diagnostics.some((d: { severity: string }) => d.severity === "error")
)
  throw new Error(JSON.stringify(compiled.diagnostics));
const slides = new Map(
  deckSlides(compiled.tree, template).flatMap((d) =>
    d.id ? [[d.id, d] as const] : [],
  ),
);
const ORDER = ["s-morph-a", "s-morph-b", "s-morph-c", "s-morph-d"] as const;
const slideScene = (id: string) => ({
  id,
  status: "ok",
  type: "slide",
  title: id,
  beats: slides.get(id)?.beats ?? 1,
  explanation: id,
  fallback: id,
  capabilities: ["show"],
  documentId: "morph-story",
  revisionId: "morph-story-r1",
  revisionKind: "publication",
});
const manifest = {
  story: "stage-morph",
  title: "Auto-animate on one stage",
  revisionId: "stage-morph-r1",
  resolvedAt: "2026-11-22T00:00:00.000Z",
  defaults: { transition: "fade" },
  scenes: ORDER.map(slideScene),
  sections: [],
  routes: [
    {
      id: "rt-main",
      title: "Main",
      default: true,
      stops: ["s-morph-a", "s-morph-b", "s-morph-c"],
    },
  ],
  connections: [
    {
      id: "cn-detail",
      from: "s-morph-a",
      to: "s-morph-d",
      meaning: "explore",
      label: "The engine in detail",
    },
    {
      id: "cn-jump",
      from: "s-morph-c",
      to: "s-morph-d",
      meaning: "goto",
      label: "Jump to the detail",
    },
  ],
  diagnostics: [],
} as unknown as StoryManifest;

setManagedRoutes(true);
registerIconPacks();
const providers = (children: ReactNode) =>
  createElement(
    ThemeProvider,
    {
      themes: packThemes,
      defaultTheme: schemeAttributes(scheme)["data-theme"],
      storageKey: null,
      motionStorageKey: null,
      defaultMotionPreference: "system",
    },
    createElement(TooltipProvider, null, children),
  );

const adapters =
  () =>
  (scene: ReadableScene): SceneAdapter => {
    const slide = slides.get(scene.id);
    if (!slide) throw new Error(`no slide ${scene.id}`);
    return createSlideAdapter(scene, {
      mode: "present",
      showRevisionBanner: false,
      load: async () => ({
        slide,
        template,
        options: { resolve: templatePreviewResolve },
      }),
    });
  };

let session: StorySession | null = null;
const opened = new Promise<StorySession>((done) => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      {providers(
        <StoryPage
          manifest={manifest}
          mode="explore"
          adapters={adapters}
          hash={`#story/${manifest.story}/${ORDER[0]}`}
          onSession={(created) => {
            session = created;
            done(created);
          }}
        />,
      )}
    </StrictMode>,
  );
});

/** Runs the strip's operation `op` (an explore or a goto by its connection); the scene shown. */
async function step(op: OperationId, edgeId?: string): Promise<string | null> {
  const s = session!;
  const snap = s.snapshot();
  const offered = snap.state ? snap.nav.available(snap.state) : [];
  const operation = offered.find(
    (o) =>
      o.op === op &&
      (!edgeId ||
        o.edgeId === edgeId ||
        o.choices?.some((c) => c.edgeId === edgeId)),
  );
  if (!operation)
    throw new Error(
      `no ${op} ${edgeId ?? ""} from ${snap.state?.node}: ${offered.map((o) => o.op).join(", ")}`,
    );
  const choice = operation.choices?.find((c) => c.edgeId === edgeId);
  await s.run(operation, choice);
  // A morph starts once the scene entered has laid out (two frames after the step).
  const stage = document.querySelector('[data-slot="story-stage"]');
  for (let n = 0; n < 60 && !stage?.hasAttribute("data-transition"); n += 1)
    await new Promise((resolve) => requestAnimationFrame(resolve));
  return s.snapshot().state?.node ?? null;
}

Object.assign(window, {
  morphHarness: {
    session: () => session,
    step,
    stage: () =>
      document.querySelector<HTMLElement>('[data-slot="story-stage"]'),
    node: () => session?.snapshot().state?.node ?? null,
  },
});

const ready = await opened;
await ready.idle();
for (let n = 0; n < 200 && ready.snapshot().state?.node !== ORDER[0]; n += 1)
  await new Promise((resolve) => setTimeout(resolve, 25));
document.documentElement.dataset.harness = "ready";
