/**
 * DG-290b: the demo scene adapter (DG-290 scope 4, RS-26 study 7 decision). An outside page in a
 * guarded frame, shown only after a deliberate Start demo.
 *
 * - Before Start: the poster card. Its picture is optional and only ever an image already in Atlas
 *   (an authorized asset content route, `atlasPictureAddress`); an outside address is ignored, so
 *   no outside host is asked for a poster (owner decision 2026-11-06). Without one the card is
 *   plain: the title and the site it opens. Below them what the frame may and may not do, Start
 *   demo and Open in a new tab. No frame is in the DOM and nothing is requested from the site:
 *   demo frames are never preloaded (scope 7).
 * - Start asks the server's guarded fetch (`GET /api/v1/link-info`, the link Preview's cached
 *   read) first. A site that refuses framing (`frameable: false`) shows the static fallback at
 *   once and nothing is framed. Otherwise the frame is created with the link Preview's sandbox
 *   and `no-referrer` (`src/links/frame-policy.ts`, one shared rule) and falls back when it has
 *   not fired `load` within `frameTimeoutMs` (the shared 10 s). Chromium fires `load` for a frame
 *   refused by `X-Frame-Options`, so the server's answer, not the timer, catches a refusal.
 * - Never steered (S17): no `postMessage`, no synthetic input, no credential forwarding, no proxy.
 * - The scene's own bar (outside the frame) keeps "Open in a new tab" and "Leave demo" in reach
 *   at all times, because keys pressed after a click into the frame reach only the frame and the
 *   frame may swallow Escape. "Leave demo" acts like the chrome's Continue: it calls
 *   `signals.continue()` (owner decision 2026-11-06), so the story goes on to the next step.
 *   Both are the gray plate with their words (DG-448, `.claude/rules/ui-controls.md`): the bar
 *   sits inside the scene's bordered frame, so no control in it has a border, and an icon alone
 *   would be guessed wrong (Leave demo goes on to the next step, it does not close the story).
 *   The fallback panel's Open in a new tab is the same plate. The scene draws in the audience
 *   window too, where a hover tooltip would open in the presenter's document, so the name stays
 *   on the button.
 * - Leaving the scene (`pause`) removes the frame at once and returns to the poster: nothing of
 *   the page keeps running or is captured. The scene id never changes while the demo runs.
 * - An address that is not `https:` (an Atlas reference or a plain http page) is never framed:
 *   it shows the static fallback when started (the hosted policy frames `https:` pages only).
 * - A demo set to open in a new tab (`open: tab`, DG-622, the readiness fix for a site that
 *   refuses framing) is never framed: its card says the page opens in a new tab and carries the
 *   one "Open in a new tab" as its main action, in place of Start demo; the bar keeps Leave demo
 *   only. Nothing is asked of the link check and the Present audience has nothing to follow.
 *   An address that is not a checked https page still opens nothing (its readiness row stays).
 * - A still preview (`still`, DG-449: the presenter's Next press) draws the poster card alone:
 *   the poster picture when it is in Atlas, the title and the site it opens. No bar, no Start,
 *   nothing to press, and no frame is ever made.
 */
import { Button, Heading, Text } from "@elabs-ai/components-ui";
import {
  FRAME_REFERRER_POLICY,
  FRAME_SANDBOX,
  FRAME_TIMEOUT_MS,
  framingDecision,
} from "../../links/frame-policy";
import { linkInfo, type LinkInfoResult } from "../../links/link-info";
import { outsideLinkAttributes } from "../../links/link-navigation";
import {
  SCENE_CAPABILITIES,
  showableScene,
  type AdapterScene,
  type SceneAdapter,
  type SceneEntryState,
  type SceneLive,
  type SceneSignals,
  type StaticFallback,
} from "../adapter";
import { CANONICAL_UUID } from "../../managed/uuid";
import { placeholderForScene } from "../placeholder-adapter";
import type { ReadableScene } from "../manifest";
import {
  MEDIA_SCENE_LABELS,
  SceneFallbackPanel,
  StageSurface,
  describeScene,
  fallbackOf,
  httpsAddress,
  mountScene,
  type SceneMount,
} from "./media-scene";

export interface DemoSceneOptions {
  readonly entry: SceneEntryState;
  /** The chrome's calls: "Leave demo", always drawn outside the frame, is `continue()`. */
  readonly signals: Pick<SceneSignals, "continue">;
  /** Defaults to the shared `FRAME_TIMEOUT_MS`. */
  readonly frameTimeoutMs?: number;
  /** Defaults to the link Preview's cached `link-info` read. */
  readonly linkInfo?: (url: string) => Promise<LinkInfoResult>;
  /** DG-449: a still preview draws the poster card alone, with nothing to press. */
  readonly still?: boolean;
}

export type DemoView = "poster" | "checking" | "live" | "fallback";

export interface DemoSceneAdapter extends SceneAdapter {
  /** The state drawn now (for the chrome and tests). */
  view(): DemoView;
}

/**
 * The address the demo frames, or null when it must never be framed: not `https:`, or on Atlas's
 * own origin (DG-283 finding: `allow-scripts` with `allow-same-origin` is safe only for an outside
 * origin, a same-origin page could lift its own sandbox).
 */
export function demoAddress(
  entry: SceneEntryState,
  own: string = globalThis.location?.origin ?? "",
): URL | null {
  const url = httpsAddress(entry.ref);
  return url && url.origin !== own ? url : null;
}

const UUID = CANONICAL_UUID.source.slice(1, -1);
const ATLAS_PICTURE = new RegExp(
  `^/api/v1/(?:assets/${UUID}/content(?:\\?revisionId=${UUID})?|publications/${UUID}/assets/${UUID}/content)$`,
);

/**
 * The demo poster when it is an image already in Atlas: the same-origin content route of an asset
 * (`/api/v1/assets/{id}/content`, optionally `?revisionId={id}`) or of a publication's asset
 * (`/api/v1/publications/{id}/assets/{id}/content`), which the server authorizes. Anything else,
 * an outside address included, is null: a demo poster is never read from another host.
 */
export function atlasPictureAddress(value: string | undefined): string | null {
  const text = value?.trim() ?? "";
  return ATLAS_PICTURE.test(text) ? text : null;
}

export function createDemoAdapter(
  scene: ReadableScene,
  options: DemoSceneOptions,
): SceneAdapter {
  const shown = showableScene(scene);
  if (!shown) return placeholderForScene(scene);
  return createLiveDemoAdapter(shown, options);
}

function createLiveDemoAdapter(
  scene: AdapterScene,
  options: DemoSceneOptions,
): DemoSceneAdapter {
  const url = demoAddress(options.entry);
  // Links and the frame use only the checked address, never the authored text.
  const href = url?.href ?? null;
  const host = url?.host ?? "";
  // The bar names the site it opens, or says plainly that nothing will open.
  const opens = url
    ? MEDIA_SCENE_LABELS.demoOpens(url.host)
    : MEDIA_SCENE_LABELS.demoRefused;
  const poster = atlasPictureAddress(options.entry.poster);
  const timeoutMs = options.frameTimeoutMs ?? FRAME_TIMEOUT_MS;
  const ask = options.linkInfo ?? linkInfo;
  const description = describeScene(scene, `${opens}. ${scene.fallback ?? ""}`);
  // DG-622: a demo set to open in a new tab is never framed and never checked. Only a checked
  // address opens; one that is not keeps Start, which shows the authored fallback.
  const tabbed = options.entry.open === "tab" && url !== null;
  let mount: SceneMount | null = null;
  let view: DemoView = "poster";
  /** Bumped on every Start and every leave: a late answer or timer of an old run is ignored. */
  let run = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** The presenter's Present session watching whether the demo was started (DG-291). */
  const watchers = new Set<() => void>();
  const notify = () => watchers.forEach((listener) => listener());

  const fallback = (): StaticFallback | null => fallbackOf(scene, poster);

  const stopTimer = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };

  const stage = () =>
    mount?.host.querySelector<HTMLElement>('[data-slot="scene-stage"]') ?? null;

  const set = (next: DemoView) => {
    // Focus inside the scene (on Start demo) would be lost with the poster: keep it on the stage.
    const hadFocus = !!mount?.host.contains(
      mount.host.ownerDocument.activeElement,
    );
    view = next;
    draw();
    if (hadFocus && next !== "live") stage()?.focus({ preventScroll: true });
    notify();
  };

  const start = async () => {
    if (tabbed) return;
    const mine = ++run;
    if (!url) {
      set("fallback");
      return;
    }
    set("checking");
    const answer = await ask(url.href);
    if (mine !== run) return;
    if (framingDecision(answer) === "refused") {
      set("fallback");
      return;
    }
    set("live");
    timer = setTimeout(() => {
      timer = null;
      if (mine === run && view === "live") set("fallback");
    }, timeoutMs);
  };

  const loaded = () => stopTimer();

  const leave = () => {
    // Leaving removes the frame at once (study 7 result 12) and forgets the run.
    run++;
    stopTimer();
    if (view !== "poster") {
      view = "poster";
      draw();
      notify();
    }
  };

  /**
   * Present (DG-291 milestone 3): the audience window follows the presenter's Start demo. Only
   * whether the demo was started crosses the channel, never the address; each window then asks
   * the link check itself and shows the page, or the authored fallback when the site refuses.
   * A still card (a preview) has nothing to start and is not followed.
   */
  const live: SceneLive | undefined =
    options.still || tabbed
      ? undefined
      : {
          read: () =>
            mount
              ? { frame: null, card: null, started: view !== "poster" }
              : null,
          apply(next) {
            if (next.started === true && view === "poster") void start();
            else if (next.started === false) leave();
          },
          subscribe(listener) {
            watchers.add(listener);
            return () => void watchers.delete(listener);
          },
        };

  const openLink = (main = false) =>
    href ? (
      <Button
        asChild
        variant={main ? undefined : "secondary"}
        size={main ? undefined : "sm"}
      >
        <a
          data-slot="demo-open-tab"
          href={href}
          {...outsideLinkAttributes}
          referrerPolicy={FRAME_REFERRER_POLICY}
        >
          {MEDIA_SCENE_LABELS.openInNewTab}
        </a>
      </Button>
    ) : null;

  // DG-449: the still card has no border of its own (the preview's frame has the one hairline).
  const stillCard = () => (
    <StageSurface
      scene={scene}
      kind="demo"
      state="still"
      description={description}
    >
      <div
        data-slot="demo-still"
        className="flex size-full min-h-0 flex-col items-center justify-center gap-2 overflow-hidden p-4 text-center"
      >
        {poster ? (
          <img
            data-slot="demo-still-image"
            src={poster}
            alt=""
            className="max-h-[55%] min-h-0 max-w-full rounded-sm object-contain"
          />
        ) : null}
        <Text as="p" className="line-clamp-2 font-semibold">
          {scene.title}
        </Text>
        <Text
          as="p"
          variant="caption"
          tone="muted"
          translate="no"
          data-slot="demo-still-site"
          className="max-w-full truncate"
        >
          {url ? host : MEDIA_SCENE_LABELS.demoRefused}
        </Text>
      </div>
    </StageSurface>
  );

  const draw = () => {
    if (!mount) return;
    if (options.still) {
      mount.draw(stillCard());
      return;
    }
    mount.draw(
      <StageSurface
        scene={scene}
        kind="demo"
        state={view}
        description={description}
      >
        <div
          data-slot="demo-bar"
          className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-card px-3 py-2"
        >
          <Text
            as="span"
            variant="caption"
            tone="muted"
            translate="no"
            className="min-w-0 flex-1 truncate"
          >
            {opens}
          </Text>
          {/* The fallback panel carries the one "Open in a new tab" while it shows; a tab demo's
              card carries it as its main action. */}
          {view === "fallback" || tabbed ? null : openLink()}
          <Button
            data-slot="demo-leave"
            variant="secondary"
            size="sm"
            onClick={() => options.signals.continue()}
          >
            {MEDIA_SCENE_LABELS.leaveDemo}
          </Button>
        </div>
        <div className="relative min-h-0 flex-1">
          {view === "live" ? (
            <iframe
              data-slot="demo-frame"
              src={href ?? undefined}
              title={MEDIA_SCENE_LABELS.demoFrameTitle(host)}
              sandbox={FRAME_SANDBOX}
              referrerPolicy={FRAME_REFERRER_POLICY}
              onLoad={loaded}
              className="absolute inset-0 size-full border-0 bg-background"
            />
          ) : view === "fallback" ? (
            <SceneFallbackPanel
              reason={MEDIA_SCENE_LABELS.demoCannotShow}
              fallback={fallback()}
              action={openLink()}
            />
          ) : (
            <div
              data-slot="demo-poster"
              className="flex size-full min-h-0 flex-col items-center justify-center gap-4 overflow-auto p-6 text-center"
            >
              {poster ? (
                <img
                  data-slot="demo-poster-image"
                  src={poster}
                  alt=""
                  className="max-h-[50%] min-h-0 max-w-full rounded-md border object-contain"
                />
              ) : null}
              <Heading level={2}>{scene.title}</Heading>
              <Text
                as="p"
                variant="caption"
                tone="muted"
                translate="no"
                data-slot="demo-poster-site"
              >
                {url ? host : MEDIA_SCENE_LABELS.demoRefused}
              </Text>
              <Text as="p" tone="muted" className="max-w-lg">
                {tabbed
                  ? MEDIA_SCENE_LABELS.demoTabAccess
                  : MEDIA_SCENE_LABELS.demoAccess}
              </Text>
              {tabbed ? (
                openLink(true)
              ) : (
                <Button
                  data-slot="demo-start"
                  disabled={view === "checking"}
                  onClick={() => void start()}
                >
                  {view === "checking"
                    ? MEDIA_SCENE_LABELS.demoChecking
                    : MEDIA_SCENE_LABELS.startDemo}
                </Button>
              )}
            </div>
          )}
        </div>
      </StageSurface>,
    );
  };

  return {
    capabilities: SCENE_CAPABILITIES.demo,
    view: () => view,
    ...(live ? { live } : {}),

    async load() {
      // Nothing to fetch before Start: the poster is an image and the page is never preloaded.
    },

    render(container) {
      mount = mountScene(container, "demo-scene-root");
      draw();
    },

    focus() {
      stage()?.focus({ preventScroll: true });
    },

    pause() {
      leave();
    },

    dispose() {
      run++;
      stopTimer();
      watchers.clear();
      mount?.unmount();
      mount = null;
    },

    staticFallback: fallback,
    accessibleDescription: () => description,
  };
}
