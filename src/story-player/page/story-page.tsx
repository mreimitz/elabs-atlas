/**
 * DG-289: the story page, the seam DG-291 (Present) and DG-292 (Explore) mount into. It draws
 * the control strip (DG-289b) above the stage, in the tab order before it, so a frame scene can
 * never trap the keyboard, and hands one slot to the active mode.
 *
 * Slot API (`StoryPageSlots`): each mode gets a render function called with the page's
 * `StoryPageContext` on every change. Its output is drawn in a layer over the stage
 * (`[data-story-slot]`, the stage's size, pointer events off except on the slot's own
 * children), so an opening screen, a map, a panel or presenter notes can cover or sit beside the
 * scene without moving it. The context is the whole controller surface a mode needs: the
 * manifest and navigator, the state, `run` for any operation, `jump` for the map, the map's and
 * the Explore list's open state, and the stage element. A mode never builds its own controller.
 */
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ControlStrip } from "../chrome/control-strip";
import type { StoryManifest } from "../manifest";
import type {
  ExploreChoice,
  NavState,
  Navigator,
  Operation,
} from "../navigation";
import type { StoryMode } from "./manifest-client";
import {
  createStorySession,
  type AdaptersFor,
  type StorySession,
  type StorySnapshot,
} from "./story-session";

/** What a mode's slot is given. */
export interface StoryPageContext {
  readonly mode: StoryMode;
  readonly manifest: StoryManifest;
  readonly nav: Navigator;
  /** Null while the first scene loads. */
  readonly state: NavState | null;
  readonly mapOpen: boolean;
  readonly exploreOpen: boolean;
  /** How many times Story overview was chosen (a mode shows its overview on a change). */
  readonly overviews: number;
  readonly stage: HTMLElement | null;
  run(operation: Operation, choice?: ExploreChoice): Promise<void>;
  /** A map jump: leaves the detour, clears the stack, Back still works. */
  jump(key: string): Promise<void>;
  setMapOpen(open: boolean): void;
  setExploreOpen(open: boolean): void;
}

export interface StoryPageSlots {
  /** DG-292: Explore's opening screen, map and explanation panel. */
  readonly explore?: (context: StoryPageContext) => ReactNode;
  /** DG-291: Present's presenter surfaces (notes, audience window control). */
  readonly present?: (context: StoryPageContext) => ReactNode;
}

export interface StoryPageProps {
  readonly manifest: StoryManifest;
  readonly mode: StoryMode;
  readonly adapters: AdaptersFor;
  /** The hash the page opened with. */
  readonly hash: string;
  readonly slots?: StoryPageSlots;
  readonly reread?: () => Promise<StoryManifest>;
  readonly onAdapterError?: (key: string) => void;
  /** Tests and harnesses: the session once it exists. */
  readonly onSession?: (session: StorySession) => void;
  /**
   * DG-367: the page draws for capture or print (its adapters draw in render mode): the stage
   * plays no transition. Read once, at mount, as the session's other inputs are.
   */
  readonly renderMode?: boolean;
}

const EMPTY_SUBSCRIBE = () => () => undefined;

export function StoryPage({
  manifest,
  mode,
  adapters,
  hash,
  slots,
  reread,
  onAdapterError,
  onSession,
  renderMode,
}: StoryPageProps) {
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [session, setSession] = useState<StorySession | null>(null);
  // The page's inputs at mount: a session keeps its manifest (S14) and its first hash.
  const opened = useRef({
    manifest,
    mode,
    adapters,
    hash,
    reread,
    onAdapterError,
    onSession,
    renderMode,
  });

  useEffect(() => {
    if (!stage) return;
    const o = opened.current;
    const created = createStorySession({
      manifest: o.manifest,
      mode: o.mode,
      stage,
      adapters: o.adapters,
      hash: o.hash,
      ...(o.reread ? { reread: o.reread } : {}),
      ...(o.onAdapterError ? { onAdapterError: o.onAdapterError } : {}),
      ...(o.renderMode ? { renderMode: true } : {}),
    });
    setSession(created);
    o.onSession?.(created);
    // Opening draws the loading surface with `flushSync`, which React refuses inside an effect.
    queueMicrotask(() => void created.open());
    const keydown = (event: KeyboardEvent) => created.onKeyDown(event);
    stage.ownerDocument.addEventListener("keydown", keydown);
    return () => {
      stage.ownerDocument.removeEventListener("keydown", keydown);
      created.dispose();
    };
  }, [stage]);

  const snap = useSyncExternalStore<StorySnapshot | null>(
    session ? session.subscribe : EMPTY_SUBSCRIBE,
    () => (session ? session.snapshot() : null),
  );

  const context: StoryPageContext | null =
    session && snap
      ? {
          mode,
          manifest: snap.manifest,
          nav: snap.nav,
          state: snap.state,
          mapOpen: snap.mapOpen,
          exploreOpen: snap.exploreOpen,
          overviews: snap.overviews,
          stage,
          run: session.run,
          jump: session.jump,
          setMapOpen: session.setMapOpen,
          setExploreOpen: session.setExploreOpen,
        }
      : null;
  const slot = context
    ? (mode === "present" ? slots?.present : slots?.explore)?.(context)
    : null;
  const state = snap?.state ?? null;

  return (
    <div
      data-slot="story-page"
      data-story-mode={mode}
      data-story-ready={state ? "true" : "false"}
      aria-label={manifest.title || undefined}
      className={
        mode === "present"
          ? "flex h-dvh w-full flex-col bg-background text-foreground"
          : "flex h-full min-h-0 w-full flex-col bg-background text-foreground max-md:isolate"
      }
    >
      <header data-slot="story-strip" className="shrink-0">
        {session && snap && state ? (
          <ControlStrip
            operations={snap.nav.available(state)}
            sceneTitle={snap.nav.title(state.node)}
            progress={snap.nav.progress(state)}
            frameExit={snap.frame}
            routeless={snap.manifest.routes.length === 0}
            mapOpen={snap.mapOpen}
            notice={state.notice?.message ?? null}
            exploreOpen={snap.exploreOpen}
            onExploreOpenChange={session.setExploreOpen}
            onOperation={(operation, choice) =>
              void session.run(operation, choice)
            }
            onMap={() => session.setMapOpen(!snap.mapOpen)}
            onLeaveFrame={() =>
              (
                stage?.ownerDocument.querySelector(
                  '[data-story-control="continue"]',
                ) as HTMLElement | null
              )?.focus()
            }
          />
        ) : null}
      </header>
      <div className="relative min-h-0 flex-1">
        <main
          ref={setStage}
          data-slot="story-stage"
          className="absolute inset-0 overflow-hidden"
        />
        {slot ? (
          <div
            data-story-slot={mode}
            className="pointer-events-none absolute inset-0 [&>*]:pointer-events-auto"
          >
            {slot}
          </div>
        ) : null}
      </div>
    </div>
  );
}
