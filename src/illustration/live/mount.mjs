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
 * DG-475, the host contract: a host drives the figure by a progress from 0 to 1 (the engine's
 * scrub: the assembly, then the hero's move), names a state per part while it drives, hears the
 * action once the progress reaches 1, and turns the turntable on or off.
 *
 * The engine is never told the page's hero action, ids or titles: given an action it would make
 * the plate a button with a keyboard of its own and post the action to a framing page with any
 * origin. It gets a counter id (`live-figure-N`); the action comes from the adapter's state.
 */
import { engineTones, PLATE_SHARE, toEngineDefinition } from "./adapter.mjs";
import { createStage, mountFigure, STYLE_MODULES } from "./vendor/index.js";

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

/** DG-476: the page's accent as `#rrggbb` in `el`'s context, or undefined when it is not opaque. */
function accentHex(el, tokens) {
  const value = tokens?.accent;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const hex = resolveColour(el, value);
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex : undefined;
}

/** DG-476: the GPU's renderbuffer limit, read from the stage's context (8192 when unknown). */
function renderbufferLimit(stage) {
  try {
    const gl = stage?.renderer?.getContext?.();
    const max = gl?.getParameter?.(gl.MAX_RENDERBUFFER_SIZE);
    return Number.isFinite(max) && max > 0 ? max : PRINT_MAX_SIDE;
  } catch {
    return PRINT_MAX_SIDE;
  }
}

/**
 * DG-476 slice 2: runs `fn` and adds to `into` each WebGL context made while it runs. The engine's
 * export (`capture`) draws with a renderer of its own, made on the first capture and only
 * disposed with the figure, which leaves its context to the garbage collector; the mount keeps
 * those contexts so its `dispose` can let them go at once (`loseContexts`).
 */
function noteNewContexts(fn, into) {
  if (typeof HTMLCanvasElement !== "function") return fn();
  const proto = HTMLCanvasElement.prototype;
  const getContext = proto.getContext;
  proto.getContext = function (kind, ...rest) {
    const gl = getContext.call(this, kind, ...rest);
    if (gl && /webgl/i.test(String(kind))) into.add(gl);
    return gl;
  };
  try {
    return fn();
  } finally {
    proto.getContext = getContext;
  }
}

/** Loses each context in `contexts` (freed now, not at garbage collection) and forgets them. */
function loseContexts(contexts) {
  for (const gl of contexts) {
    try {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      // a context already lost or gone
    }
  }
  contexts.clear();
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

/** DG-476: the engine's name for each shader style (Atlas's `walls` is the engine's `readout`). */
export const ENGINE_STYLE = Object.freeze({
  dots: "dots",
  pencil: "pencil",
  walls: "readout",
});

/** DG-476: each shader style's load (style name to a promise of true, or false when it failed). */
const styleLoads = new Map();
/** The shader styles registered with the engine. */
const loadedStyles = new Set();
/** Each mounted figure's way to put Atlas's tones back after an add-on repainted it. */
const settlers = new Set();

/**
 * DG-476: loads shader style `style`'s file (dots, pencil or walls) once; resolves true when it is
 * registered with the engine, false when it failed (the figure then stays in line). Line and
 * accent need no file and resolve true at once. A failed load is forgotten, so a later figure
 * tries again.
 *
 * The dots file adds an extension to every figure on the page, which writes its own accent tones
 * over the plate's on each repaint; once it is in, every mounted figure is settled again
 * (`settle` in `mountLiveFigure`) so a line or accent figure keeps Atlas's tones.
 */
export function loadFigureStyle(style, modules = STYLE_MODULES) {
  const load = modules[style];
  if (typeof load !== "function") return Promise.resolve(true);
  let p = styleLoads.get(style);
  if (!p) {
    p = load().then(
      () => {
        loadedStyles.add(style);
        for (const settle of [...settlers]) settle();
        return true;
      },
      (error) => {
        styleLoads.delete(style);
        console.warn(
          `Atlas: the ${style} figure style did not load, so the figure is drawn in line.`,
          error,
        );
        return false;
      },
    );
    styleLoads.set(style, p);
  }
  return p;
}

/** DG-476: whether shader style `style` is registered (line and accent always are). */
export const figureStyleReady = (style) =>
  !ENGINE_STYLE[style] || loadedStyles.has(style);

/**
 * DG-476: the hero drawing the engine is given for display `display` (`{ style, hero }`): the solid
 * accent hero for accent, the chosen line hero for line, none for a shader style (it draws its
 * own hero). An explicit `hero` option wins (a caller that predates the display).
 */
export function displayHero(display, hero) {
  if (hero) return hero;
  if (display?.style === "accent") return "solid-accent";
  if (display?.style === "line" || !display?.style)
    return display?.hero && display.hero !== "accent-line"
      ? display.hero
      : undefined;
  return undefined;
}

/**
 * The engine's mount query for the runtime's choices: `reduced` (reduced motion: the engine's
 * springs and intros settle at once and the view stays where it is left), `intro` (`stack`,
 * `draw` or `none`; left out, the model's own intro plays), and (DG-476) `style`, a shader style
 * already registered (`loadFigureStyle`; else it is left out and the figure draws in line, since
 * the engine's own loader would import the file by a URL the build does not keep), and `brand`,
 * the page's accent as hex, which the shader styles derive their hero tones from.
 */
export function engineQuery({ reduced = false, intro, style, brand } = {}) {
  const q = new URLSearchParams();
  if (reduced) q.set("reduced", "1");
  if (intro) q.set("intro", intro);
  if (style && ENGINE_STYLE[style] && loadedStyles.has(style))
    q.set("style", ENGINE_STYLE[style]);
  if (typeof brand === "string" && /^#[0-9a-f]{6}$/i.test(brand))
    q.set("brand", brand);
  return q.toString();
}

/** DG-476: the print frame's resolution: placed width at 300 dpi (CSS px are 96 to the inch). */
export const PRINT_DPI = 300;
/** DG-476: a print frame's longest side never exceeds this (and the GPU's renderbuffer limit). */
export const PRINT_MAX_SIDE = 8192;
/** DG-476: a print frame above this many bytes (as PNG) is reported; it is never reduced. */
export const PRINT_BUDGET_BYTES = 50 * 1024 * 1024;

/**
 * DG-476: the print frame's scale for a plate of `width` by `height` CSS px: 300 dpi
 * (`PRINT_DPI / 96`), held so the longest side stays within `maxSide`
 * (min(`PRINT_MAX_SIDE`, the GPU's renderbuffer limit)).
 */
export function printScale(width, height, maxSide = PRINT_MAX_SIDE) {
  return frameScale(width, height, PRINT_DPI / 96, maxSide);
}

/**
 * DG-476 slice 2: a frame's scale for a plate of `width` by `height` CSS px at `density` device
 * px per CSS px (a screen's pixel ratio, or 300/96 for paper), held so the longest side stays
 * within `maxSide` (min(`PRINT_MAX_SIDE`, the GPU's renderbuffer limit)). A density that is no
 * positive number is 1.
 */
export function frameScale(width, height, density, maxSide = PRINT_MAX_SIDE) {
  const want = Number.isFinite(density) && density > 0 ? density : 1;
  const side = Math.max(width, height);
  if (!(side > 0)) return want;
  return Math.min(want, Math.min(maxSide, PRINT_MAX_SIDE) / side);
}

/** DG-475: a driven figure's progress where the assembly ends and the hero's move begins. */
export const DRIVE_SPLIT = 0.75;

/**
 * The definition with the runtime's hooks: every pointer event on every part (the hero's too) told
 * to `onPointer(id, event)` before the adapter's own handler runs, and `onOpened()` called each
 * time the hero reaches its click state (the adapter's `opened`, read from each frame's state).
 * The definition itself when there is none of the hooks.
 *
 * DG-475, `driven()`: while it returns true a host drives the figure, so the hook tells nothing
 * (the engine re-simulates the figure's motion on each progress, which would read as many
 * openings), and a pointer event reaches neither `onPointer` nor the adapter (the figure plays
 * nothing of its own), except the engine's own scripted hero click inside a re-simulation, which
 * moves the hero over the last stretch of the progress: `scripted()` returns true during one.
 */
export function withHooks(
  definition,
  { onPointer, onOpened, driven, scripted } = {},
) {
  const tell = typeof onPointer === "function" ? onPointer : null;
  const open = typeof onOpened === "function" ? onOpened : null;
  const held = typeof driven === "function" ? driven : null;
  const inSim = typeof scripted === "function" ? scripted : () => false;
  if (!tell && !open && !held) return definition;
  const H = definition.HERO;
  const quiet = () => held?.() ?? false;
  // a pointer event while driven: dropped; the engine's own script inside a re-simulation: kept
  const pass = () => !quiet() || inSim();
  let was = false;
  return {
    ...definition,
    ...(open
      ? {
          state: (K) => {
            const st = definition.state(K);
            const now = H.opened(st);
            if (now && !was && !quiet()) open();
            was = now;
            return st;
          },
        }
      : {}),
    HERO:
      tell || held
        ? {
            ...H,
            onHover: (id, p, K) => {
              if (!pass()) return;
              if (!quiet()) tell?.(id, "hover");
              H.onHover(id, p, K);
            },
            onLeave: (id, K) => {
              if (!pass()) return;
              if (!quiet()) tell?.(id, "leave");
              H.onLeave(id, K);
            },
            onClick: (id, p, K) => {
              if (!pass()) return;
              if (!quiet()) tell?.(id, "click");
              H.onClick(id, p, K);
            },
          }
        : H,
  };
}

/**
 * Mounts figure body `figure` (`atlas-figure/1`) on element `el` (which sets the plate's size).
 * Options: `tokens` (the page's illustration tokens), `display` (DG-476: `{ style, hero }`, the
 * figure's style and hero drawing; a shader style must be loaded first, `loadFigureStyle`),
 * `hero` (a hero drawing that overrides the display's), `theme` (`light` or `dark`), `onPart` (the adapter's: pointer events on parts outside the hero),
 * `action` with `onAction(action)` (told each time the hero reaches its click state), and for the
 * runtime `reduced`, `intro` (`engineQuery`), `onPointer(id, event)` (`withHooks`) and
 * `createStage` (makes the shared stage when there is none; a test passes one without a GPU).
 *
 * Returns `{ ok: false, findings }` for an invalid model, `{ ok: false, findings: [], error }`
 * when the engine cannot start (no WebGL): everything written on `el` is taken back. Else
 * `{ ok: true, members, order, targetOf(id), retheme(tokens, theme), replay(), click(id),
 * hover(id), leave(id), state(part, name), release(part?), progress(t), driven, turntable(on),
 * resetView(), pause(), resume(), onDrawn(fn), style, printFrame(into), dispose() }`; dispose takes back what the mount wrote on `el` (tones, theme, the engine's
 * classes, style name, position and cursor) and leaves the rest of `el` as it was.
 */
export function mountLiveFigure(el, figure, options = {}) {
  // DG-476: the display (`{ style, hero }`); a shader style whose file is not in draws in line.
  const asked = options.display?.style ?? "line";
  const style = figureStyleReady(asked) ? asked : "line";
  const hero = displayHero(
    style === asked ? options.display : { style },
    options.hero,
  );
  const made = toEngineDefinition(figure, {
    id: `live-figure-${++serial}`,
    ...(hero ? { hero } : {}),
    ...(options.onPart ? { onPart: options.onPart } : {}),
  });
  if (!made.ok) return made;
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
  // DG-475: the host's drive: the progress (null: the figure's own clock), whether the action is
  // armed (the hero has not reached its click state since the progress was last below the split),
  // and whether a call into the engine re-simulates the figure (its scripted hero click then
  // reaches the adapter); the states the host names while driving are held by the adapter
  const drive = { at: null, armed: true, sim: false };
  const onAction =
    options.action && typeof options.onAction === "function"
      ? () => options.onAction(options.action)
      : null;
  const driven = () => drive.at !== null;
  const simulate = (fn) => {
    drive.sim = true;
    try {
      return fn();
    } finally {
      drive.sim = false;
    }
  };
  try {
    setTheme(options.theme);
    names = paintTones(el, options.tokens, hero);
    s = acquireStage(options.createStage);
    live = mountFigure(
      s,
      el,
      withHooks(made.definition, {
        onPointer: options.onPointer,
        onOpened: onAction,
        driven,
        scripted: () => drive.sim,
      }),
      engineQuery({ ...options, style, brand: accentHex(el, options.tokens) }),
    );
  } catch (error) {
    if (s) {
      s.remove(el);
      releaseStage();
    }
    restore();
    return { ok: false, findings: [], error };
  }
  // DG-476: once an add-on style is in, its extension writes its own accent tones over the
  // plate's at a paint where the plate changed (the figure's first paint among them, which the
  // engine leaves to the first repaint). The engine paints, Atlas's tones go back on and it paints
  // again (the add-on, seeing the same plate, leaves them): a line or accent figure keeps them.
  const repaint = () => {
    const kept = el.dataset.theme;
    live.setTheme(kept);
    if (kept !== "light" && kept !== "dark") putBack("theme", kept);
  };
  let tokensNow = options.tokens;
  const settle = () => {
    if (!loadedStyles.size) return;
    repaint();
    const next = paintTones(el, tokensNow, hero);
    for (const name of names)
      if (!next.includes(name)) el.style.removeProperty(name);
    names = next;
    repaint();
  };
  settle();
  settlers.add(settle);
  /** A hero move the engine did not start: the state machine on the engine's clock, then a frame. */
  const move = (fn) => {
    const done = fn(live.K);
    if (done) live.wake();
    return done;
  };
  let gone = false;
  /** The WebGL contexts the engine's export made for this figure, lost on dispose. */
  const exportContexts = new Set();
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
      tokensNow = tokens;
      const next = paintTones(el, tokens, hero);
      for (const name of names)
        if (!next.includes(name)) el.style.removeProperty(name);
      names = next;
      const brand = accentHex(el, tokens);
      if (brand) live.setBrand?.(brand);
      // the engine's setter repaints, but drops any value other than light or dark: put it back
      repaint();
      settle();
    },
    /** DG-476: the style drawn (`line` when the asked shader style's file is not in). */
    style,
    /**
     * DG-476: the print frame: the figure at rest, drawn by the engine at the plate's size times
     * `printScale` (300 dpi, longest side within the cap), into `into` (a canvas) when given.
     * Slice 2: `density` (device px per CSS px) over the 300 dpi, for a frame drawn for a screen.
     * Synchronous, so it can run in `beforeprint`. Returns `{ canvas, width, height, scale }` in
     * device px.
     *
     * Framed as on screen: the engine's export fits its plate to the whole width, where on screen
     * the staged plate spans the element's height (`PLATE_SHARE` of a 5:4 element's width). So the
     * figure is captured at `PLATE_SHARE` of the scale (its own pixels at 300 dpi) and centred in
     * the frame, whose margins take the plate's colour (the capture's corner).
     */
    printFrame(into, density = PRINT_DPI / 96) {
      const width = Math.max(1, el.clientWidth);
      const height = Math.max(1, el.clientHeight);
      const scale = frameScale(width, height, density, renderbufferLimit(s));
      const t = typeof live.duration === "function" ? live.duration() : 0;
      const figure = noteNewContexts(
        () =>
          live.capture({
            t,
            width,
            height,
            scale: scale * PLATE_SHARE,
            reduced: true,
          }),
        exportContexts,
      );
      const canvas = into ?? el.ownerDocument.createElement("canvas");
      canvas.width = Math.floor(width * scale);
      canvas.height = Math.floor(height * scale);
      const g = canvas.getContext("2d");
      g.clearRect(0, 0, canvas.width, canvas.height);
      const [r, gr, b, a] = figure
        .getContext("2d")
        .getImageData(0, 0, 1, 1).data;
      g.fillStyle = `rgba(${r}, ${gr}, ${b}, ${a / 255})`;
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(
        figure,
        Math.round((canvas.width - figure.width) / 2),
        Math.round((canvas.height - figure.height) / 2),
      );
      // the capture's own canvas lets go of its pixels at once
      figure.width = 0;
      figure.height = 0;
      return { canvas, width: canvas.width, height: canvas.height, scale };
    },
    /** The figure's intro played again (nothing while driven: the host owns the clock). */
    replay: () => {
      if (!driven()) live.replay();
    },
    /** The hero part `id` clicked, as a pointer press on it would (nothing while driven). */
    click: (id) => {
      if (!driven()) live.click(id);
    },
    /** The hero part `id` in its hover state (false when it has no states, or while driven). */
    hover: (id) => !driven() && move((K) => made.hero.hover(id, K)),
    /** The hero part `id` back to rest (false when it has no states, or while driven). */
    leave: (id) => !driven() && move((K) => made.hero.leave(id, K)),
    /**
     * The hero part `part` in its declared state `name` (`null`: rest); the host's named state.
     * DG-475, while driven: the part is put in that state at once and kept there whatever the
     * progress, rest included (`null` holds it at rest; `release` lets it follow the progress
     * again). False for an unknown part or state.
     */
    state(part, name) {
      if (!driven()) return move((K) => made.hero.select(part, name, K));
      if (!made.hero.hold(part, name)) return false;
      simulate(() => live.state({ part, state: name }));
      return true;
    },
    /**
     * DG-475, while driven: lets go of the hold on part `part` (every held part when left out),
     * so it follows the progress again. Nothing when not driven or nothing is held.
     */
    release(part) {
      if (gone || !driven()) return;
      const ids = (part === undefined ? made.hero.members : [part]).filter(
        (id) => made.hero.heldOf(id) !== undefined,
      );
      for (const id of ids) {
        made.hero.unhold(id);
        simulate(() => live.state({ part: id, state: null }));
      }
    },
    /**
     * DG-475: drives the figure at progress `t`, clamped to 0..1: the assembly up to
     * `DRIVE_SPLIT`, the hero's move to its click state after it. While driven the figure plays
     * nothing of its own (no intro, hover, pointer, turntable or hold; `resume` is a no-op) and
     * moves only when the progress or a named state changes. The action is told once when the
     * progress moves up to 1, and again only after the progress went below the split; never on
     * the way back, and not for a drive that starts at 1. `null` hands the figure back to its own
     * clock (it plays its intro again, or shows it settled under reduced motion) and lets go of
     * every named state. A value that is not a number changes nothing.
     */
    progress(t) {
      if (gone) return;
      if (t === null || t === undefined) {
        if (!driven()) return;
        drive.at = null;
        made.hero.unhold();
        simulate(() => live.scrub(null));
        return;
      }
      const v = Number(t);
      if (typeof t === "boolean" || !Number.isFinite(v)) return;
      const next = Math.min(1, Math.max(0, v));
      const was = drive.at;
      if (was === null) {
        drive.armed = next < 1;
        // a plate not built yet (never on screen) is built now: the engine finds the hero to
        // script its click among the drawn parts, else it draws an export with a renderer of
        // its own (a second WebGL context)
        live.prebuild?.();
      }
      drive.at = next;
      simulate(() => live.scrub(next, { split: DRIVE_SPLIT }));
      if (next < DRIVE_SPLIT) drive.armed = true;
      if (was !== null && was < 1 && next >= 1 && drive.armed) {
        drive.armed = false;
        onAction?.();
      }
    },
    /** DG-475: whether a host drives the figure (`progress` with a number, until `null`). */
    get driven() {
      return driven();
    },
    /**
     * DG-475: the turntable: a slow swing within the turn limits, with no pointer; off, the view
     * springs back to rest. It does not turn while driven or under reduced motion.
     */
    turntable(on) {
      if (gone) return;
      live.setMode(on ? "turntable" : "interactive");
    },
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
      drive.at = null;
      settlers.delete(settle);
      s.remove(el);
      loseContexts(exportContexts);
      releaseStage();
      restore();
    },
  };
}
