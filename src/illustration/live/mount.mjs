/**
 * DG-474: mounts a live figure on a page. The only module that loads the reference engine (and
 * three), and only ever reached through `load.mjs`'s dynamic import, so neither is in an entry
 * chunk. Browser only: it needs a DOM and WebGL.
 *
 * The adapter it drives (`adapter.mjs`) and this module's wiring are unit-tested without a GPU,
 * with the engine running on a stand-in stage; no browser has drawn a figure through it yet.
 *
 * What the runtime (`runtime.mjs`) needs around the engine (milestone 4): the reduced-motion and
 * intro choice (`engineQuery`), every pointer event on every part and the hero's action
 * (`withHooks`), the hero's hover, leave, click and named state from outside, the view's reset,
 * pause and resume, and the first frame (`onDrawn`).
 *
 * The engine is never told the page's hero action, ids or titles: given an action it would make
 * the plate a button with a keyboard of its own and post the action to a framing page with any
 * origin. It gets a counter id (`live-figure-N`); the action comes from the adapter's state.
 */
import { engineTones, toEngineDefinition } from "./adapter.mjs";
import { createStage, mountFigure } from "./vendor/index.js";

/** The page's one stage (one WebGL context), its stylesheet, and how many figures use it. */
let shared = null;
let users = 0;
let serial = 0;

/**
 * The shared stage, made on first use with `make` (default the engine's): one WebGL context for
 * every live figure on the page. Counted; `releaseStage` tears it down when the last figure goes.
 */
function acquireStage(make = createStage) {
  if (!shared) {
    const before = new Set(document.head.children);
    const added = () =>
      [...document.head.children].filter(
        (n) => !before.has(n) && n.localName === "style",
      );
    try {
      const stage = make();
      shared = { stage, styles: added() };
    } catch (error) {
      for (const n of added()) n.remove();
      throw error;
    }
  }
  users += 1;
  return shared.stage;
}

/**
 * One figure fewer on the shared stage; at none, its WebGL context is lost and freed and its
 * stylesheet removed. (The stage's own scroll and visibility listeners and observers cannot be
 * reached from outside the engine; with no plate they do nothing.)
 */
function releaseStage() {
  users = Math.max(0, users - 1);
  if (users || !shared) return;
  const { stage, styles } = shared;
  shared = null;
  for (const n of styles) n.remove();
  stage.renderer?.forceContextLoss?.();
  stage.renderer?.dispose?.();
}

/**
 * Holds the shared stage (when there is one) until the returned release is called, so a figure
 * mounted again in its place (the runtime's remount on a reduced-motion change) keeps the stage
 * and its WebGL context instead of tearing them down and making new ones. Release is idempotent.
 */
export function holdStage() {
  if (!shared) return () => {};
  users += 1;
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    releaseStage();
  };
}

/** How many figures (and holds) use the shared stage (0 when there is none). */
export const stageUsers = () => (shared ? users : 0);

/**
 * A CSS colour as `#rrggbb` (or `rgba(...)` when translucent), resolved by the browser: the engine
 * reads its tone variables with a parser that knows hex, rgb, hsl and names only, while Atlas
 * tokens may be `color-mix()` or `var()` expressions. The colour is resolved in `el`'s context.
 */
function resolveColour(el, value) {
  const probe = document.createElement("span");
  probe.style.color = value;
  probe.style.display = "none";
  el.appendChild(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) return computed;
  g.clearRect(0, 0, 1, 1);
  g.fillStyle = computed;
  g.fillRect(0, 0, 1, 1);
  const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
  const hex = (n) => n.toString(16).padStart(2, "0");
  return a === 255
    ? `#${hex(r)}${hex(gr)}${hex(b)}`
    : `rgba(${r}, ${gr}, ${b}, ${(a / 255).toFixed(3)})`;
}

/** Writes the engine's tone variables onto `el` as concrete colours; returns their names. */
function paintTones(el, tokens, hero) {
  const tones = engineTones(tokens, { hero });
  for (const [name, value] of Object.entries(tones))
    el.style.setProperty(
      name,
      name === "--glow-alpha" ? value : resolveColour(el, value),
    );
  return Object.keys(tones);
}

/**
 * The engine's mount query for the runtime's choices: `reduced` (reduced motion: the engine's
 * springs and intros settle at once and the view stays where it is left) and `intro` (`stack`,
 * `draw` or `none`; left out, the model's own intro plays).
 */
export function engineQuery({ reduced = false, intro } = {}) {
  const q = new URLSearchParams();
  if (reduced) q.set("reduced", "1");
  if (intro) q.set("intro", intro);
  return q.toString();
}

/**
 * The definition with the runtime's hooks: every pointer event on every part (the hero's too) told
 * to `onPointer(id, event)` before the adapter's own handler runs, and `onOpened()` called each
 * time the hero reaches its click state (the adapter's `opened`, read from each frame's state).
 * The definition itself when there is neither.
 */
export function withHooks(definition, { onPointer, onOpened } = {}) {
  const tell = typeof onPointer === "function" ? onPointer : null;
  const open = typeof onOpened === "function" ? onOpened : null;
  if (!tell && !open) return definition;
  const H = definition.HERO;
  let was = false;
  return {
    ...definition,
    ...(open
      ? {
          state: (K) => {
            const st = definition.state(K);
            const now = H.opened(st);
            if (now && !was) open();
            was = now;
            return st;
          },
        }
      : {}),
    HERO: tell
      ? {
          ...H,
          onHover: (id, p, K) => {
            tell(id, "hover");
            H.onHover(id, p, K);
          },
          onLeave: (id, K) => {
            tell(id, "leave");
            H.onLeave(id, K);
          },
          onClick: (id, p, K) => {
            tell(id, "click");
            H.onClick(id, p, K);
          },
        }
      : H,
  };
}

/**
 * Mounts figure body `figure` (`atlas-figure/1`) on element `el` (which sets the plate's size).
 * Options: `tokens` (the page's illustration tokens), `hero` (the hero drawing), `theme`
 * (`light` or `dark`), `onPart` (the adapter's: pointer events on parts outside the hero),
 * `action` with `onAction(action)` (told each time the hero reaches its click state), and for the
 * runtime `reduced`, `intro` (`engineQuery`), `onPointer(id, event)` (`withHooks`) and
 * `createStage` (makes the shared stage when there is none; a test passes one without a GPU).
 *
 * Returns `{ ok: false, findings }` for an invalid model, `{ ok: false, findings: [], error }`
 * when the engine cannot start (no WebGL): everything written on `el` is taken back. Else
 * `{ ok: true, members, order, targetOf(id), retheme(tokens, theme), replay(), click(id),
 * hover(id), leave(id), state(part, name), resetView(), pause(), resume(), onDrawn(fn),
 * dispose() }`; dispose takes back what the mount wrote on `el` (tones, theme, the engine's
 * classes, style name, position and cursor) and leaves the rest of `el` as it was.
 */
export function mountLiveFigure(el, figure, options = {}) {
  const made = toEngineDefinition(figure, {
    id: `live-figure-${++serial}`,
    ...(options.hero ? { hero: options.hero } : {}),
    ...(options.onPart ? { onPart: options.onPart } : {}),
  });
  if (!made.ok) return made;
  const hero = options.hero;
  const before = {
    theme: el.dataset.theme,
    style: el.dataset.style,
    position: el.style.position,
    cursor: el.style.cursor,
    plate: el.classList.contains("kl-plate"),
    embed: el.classList.contains("embed"),
  };
  let names = [];
  const setTheme = (theme) => {
    if (theme === "light" || theme === "dark") el.dataset.theme = theme;
    else if (before.theme === undefined) delete el.dataset.theme;
    else el.dataset.theme = before.theme;
  };
  const putBack = (key, value) => {
    if (value === undefined) delete el.dataset[key];
    else el.dataset[key] = value;
  };
  const restore = () => {
    for (const name of names) el.style.removeProperty(name);
    names = [];
    putBack("theme", before.theme);
    putBack("style", before.style);
    if (!before.plate) el.classList.remove("kl-plate");
    if (!before.embed) el.classList.remove("embed");
    el.style.position = before.position;
    el.style.cursor = before.cursor;
  };
  let s = null;
  let live;
  try {
    setTheme(options.theme);
    names = paintTones(el, options.tokens, hero);
    s = acquireStage(options.createStage);
    const onAction =
      options.action && typeof options.onAction === "function"
        ? () => options.onAction(options.action)
        : null;
    live = mountFigure(
      s,
      el,
      withHooks(made.definition, {
        onPointer: options.onPointer,
        onOpened: onAction,
      }),
      engineQuery(options),
    );
  } catch (error) {
    if (s) {
      s.remove(el);
      releaseStage();
    }
    restore();
    return { ok: false, findings: [], error };
  }
  /** A hero move the engine did not start: the state machine on the engine's clock, then a frame. */
  const move = (fn) => {
    const done = fn(live.K);
    if (done) live.wake();
    return done;
  };
  let gone = false;
  return {
    ok: true,
    findings: [],
    /** The parts that move between states (the hero, or each part of its family). */
    members: [...made.hero.members],
    order: made.order,
    /** The state a moving part is heading to, or null for rest. */
    targetOf: (id) => made.hero.targetOf(id),
    /**
     * New tones, and the theme when it is "light" or "dark". Any other value leaves the element's
     * theme as it is (the host's own value included); the engine still repaints with the new tones.
     */
    retheme(tokens, theme) {
      const named = theme === "light" || theme === "dark";
      if (named) setTheme(theme);
      const next = paintTones(el, tokens, hero);
      for (const name of names)
        if (!next.includes(name)) el.style.removeProperty(name);
      names = next;
      const kept = el.dataset.theme;
      // the engine's setter repaints, but drops any value other than light or dark: put it back
      live.setTheme(named ? theme : kept);
      if (!named) putBack("theme", kept);
    },
    replay: () => live.replay(),
    /** The hero part `id` clicked, as a pointer press on it would. */
    click: (id) => live.click(id),
    /** The hero part `id` in its hover state (false when it has no states). */
    hover: (id) => move((K) => made.hero.hover(id, K)),
    /** The hero part `id` back to rest (false when it has no states). */
    leave: (id) => move((K) => made.hero.leave(id, K)),
    /** The hero part `part` in its declared state `name` (`null`: rest); the host's named state. */
    state: (part, name) => move((K) => made.hero.select(part, name, K)),
    /** The view back to its rest turn and zoom, on the engine's spring. */
    resetView: () => live.reset(),
    /** Whether the view is turned away from its rest direction (a drag, or springing back). */
    viewTurned() {
      const { az, el: up } = live.K.REST;
      const [a, e] = [(az * Math.PI) / 180, (up * Math.PI) / 180];
      const rest = [
        Math.sin(a) * Math.cos(e),
        Math.cos(a) * Math.cos(e),
        Math.sin(e),
      ];
      return live.K.DV.some((v, i) => Math.abs(v - rest[i]) > 1e-4);
    },
    pause: () => live.pause(),
    resume: () => live.resume(),
    /** Calls `fn` once the plate's first frame is on screen (at once when it already is). */
    onDrawn: (fn) => s.onFirst(el, fn),
    dispose() {
      if (gone) return;
      gone = true;
      s.remove(el);
      releaseStage();
      restore();
    },
  };
}
