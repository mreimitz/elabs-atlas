/**
 * DG-474 milestone 4: the live figure runtime, beside the still illustration runtime
 * (`../runtime/`). A host calls `startLiveFigure(container, figure, options)` on the element that
 * holds the still; the runtime loads the reference engine on demand (`load.mjs`), mounts the
 * figure over the still and hides the still once the first frame is on screen. When the engine
 * cannot start (no WebGL, the load fails, an invalid model) the still stays as it is.
 *
 * What it adds around the mount (`mount.mjs`):
 * - the intro: the model's own (`stack` or `draw`), `none` under reduced motion;
 * - reduced motion from the page's media query (or the host), followed while it changes: the
 *   engine reads it once, so a change mounts the figure again, with no intro;
 * - keyboard, as the still runtime has it: the container is a focus stop; arrows, Home and End
 *   walk the parts in model order (a hero part takes its hover state while the walk is on it),
 *   Enter or Space clicks the hero part under the walk, Escape ends the walk, puts the hero back
 *   to rest and the view to its rest turn and zoom; each step is announced politely;
 * - touch: a tap on a part makes it the active part (the engine has no hover for touch), a tap
 *   beside every part clears it;
 * - pause: the figure's clock stops while the container is off screen or the page is hidden, so
 *   an intro or a hold resumes where it was;
 * - DG-476, the display (`{ style, hero }`): a shader style's file is loaded before the mount
 *   (`loadFigureStyle`); when it fails the figure draws in line and `onFallback` hears
 *   `style-failed` (the figure itself stays live);
 * - DG-476, print: a figure in a shader style swaps its drawing for a frame the engine draws at
 *   300 dpi of the plate's size on `beforeprint` (synchronously, so the print takes it) and drops
 *   it on `afterprint`. A frame over the budget (`PRINT_BUDGET_BYTES` as PNG) is told to
 *   `onPrintFrame` and announced, never reduced; a frame that cannot be drawn leaves the line
 *   still in the print, told and announced the same way. Line and accent print their still,
 *   which is vector and the same drawing;
 * - DG-475, the host contract: `progress(t)` drives the figure from 0 to 1 (the assembly, then the
 *   hero's move to its click state) and `null` hands it back to its own clock; `state(part, name)`
 *   names a part's state, at once and held while driven (rest too), until `release(part?)`; the
 *   action is told once the progress reaches 1;
 *   `turntable(on)` is the slow swing with no pointer. Called before the mount they wait for it,
 *   a remount (a reduced-motion change) applies them again, and after a fallback or dispose they
 *   do nothing;
 * - dispose: everything the runtime and the mount wrote is taken back and the still shows again.
 *
 * Turning (inside the engine's limits, back to rest after a release), zooming (only with Ctrl and
 * the wheel or a two-finger pinch, so a scrolling page keeps its wheel) and the double-click
 * reset are the engine's own. Two runtimes on one page share nothing but the engine's stage.
 */
import { LIVE_DEFAULT_NAME, LIVE_KEY_HINT } from "./hint.mjs";
import { loadLiveFigures } from "./load.mjs";

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
const INTROS = new Set(["stack", "draw", "none"]);
/** The container's accessible name: the host's name (or "Live figure") with the keyboard hint. */
const labelFor = (name) => {
  const base =
    typeof name === "string" && name.trim() ? name.trim() : LIVE_DEFAULT_NAME;
  return `${base}${/[.!?]$/.test(base) ? "" : "."} ${LIVE_KEY_HINT}`;
};
/** A pointer that travels further than this between press and release did not tap. */
const TAP_SLOP = 4;

/**
 * The intro a mount plays: `none` under reduced motion, else the host's `intro` when it names
 * one, else the model's own, else `stack`.
 */
export function chooseIntro(figure, { reduced = false, intro } = {}) {
  if (reduced) return "none";
  if (INTROS.has(intro)) return intro;
  return INTROS.has(figure?.intro) ? figure.intro : "stack";
}

/** The keyboard walk: the model's part ids in model order, kept to the ids in `drawn` when given. */
export function walkOrder(figure, drawn) {
  const ids = (Array.isArray(figure?.parts) ? figure.parts : [])
    .map((p) => p?.id)
    .filter((id) => typeof id === "string" && id);
  if (!drawn) return ids;
  const keep = new Set(drawn);
  return ids.filter((id) => keep.has(id));
}

/**
 * A part's spoken name: its title in `titles` (the illustration file's `parts` map, entries
 * `{ title }` or a string), else the humanised id.
 */
export function partName(id, titles) {
  const entry = titles?.[id];
  const title = typeof entry === "string" ? entry : entry?.title;
  if (typeof title === "string" && title.trim()) return title.trim();
  const words = String(id).replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "";
}

/**
 * Starts the live figure for `figure` (an `atlas-figure/1` body) in `container`. Options:
 * `tokens`, `theme`, `hero` (as `mountLiveFigure` takes them), `name` (the container's accessible
 * name; the keyboard hint is kept after it), `parts` (titles by part id), `still` (the still to hide once drawn; default the
 * container's first `svg`), `reducedMotion` (true: always reduced; else the media query decides),
 * `intro` (a host's choice over the model's), `action` and `onAction(action)` (the hero's action,
 * told when the hero opens), `onPart`, `announce(text)` (else a polite live region in the
 * container), `onActive(partId | null)` (the part under the walk, the pointer or the last tap),
 * `onFallback(reason, detail)` with reason `no-webgl`, `load-failed`, `invalid-model` or
 * `engine-failed`. For tests: `load` (default the lazy loader) and `createStage`.
 *
 * Returns at once `{ ready, retheme(tokens, theme), state(part, name), release(part?),
 * progress(t), turntable(on), driven, dispose() }`; `ready` resolves to `"live"` once the figure is mounted or
 * `"still"` when it fell back or was disposed first.
 */
export function startLiveFigure(container, figure, options = {}) {
  const doc = container.ownerDocument ?? document;
  const ac = new AbortController();
  const { signal } = ac;
  const still =
    options.still === undefined
      ? (container.querySelector?.("svg") ?? null)
      : options.still;
  const stillOpacity = still?.style?.opacity ?? "";
  /** What hiding the still changes besides its opacity: out of the accessibility tree and focus. */
  const HIDES = { "aria-hidden": "true", inert: "" };
  const stillBefore = Object.fromEntries(
    Object.keys(HIDES).map((a) => [a, still?.getAttribute?.(a) ?? null]),
  );
  const attrs = ["tabindex", "role", "aria-label"];
  const attrsBefore = attrs.map((a) => container.getAttribute(a));
  const liveBefore = container.dataset.live;
  const media =
    typeof matchMedia === "function" ? matchMedia(REDUCED_QUERY) : null;
  const reducedNow = () =>
    options.reducedMotion === true || Boolean(media?.matches);

  let tokens = options.tokens;
  let theme = options.theme;
  let reduced = reducedNow();
  let lib = null;
  let m = null;
  let mountAc = null;
  let walk = [];
  let members = [];
  let cursor = null;
  let active = null;
  let onScreen = typeof IntersectionObserver !== "function";
  let paused = false;
  let gone = false;
  let region = null;
  // DG-475: the host's drive, kept so a mount that comes later (or again) takes it: the progress
  // (null: the figure's own clock), the states named while driving, and the turntable
  let progressAt = null;
  const named = new Map();
  let spinning = false;
  let settle;
  const ready = new Promise((resolve) => {
    settle = resolve;
  });

  const tellActive = (id) => {
    if (id === active) return;
    active = id;
    options.onActive?.(id);
  };
  const say = (text) => {
    if (typeof options.announce === "function") return options.announce(text);
    if (!region) {
      region = doc.createElement("span");
      region.setAttribute("aria-live", "polite");
      region.setAttribute("role", "status");
      region.setAttribute("data-live-figure-status", "");
      region.style.cssText =
        "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap";
      container.appendChild(region);
    }
    region.textContent = text;
  };
  const hideStill = () => {
    if (still?.style) still.style.opacity = "0";
    for (const [a, v] of Object.entries(HIDES)) still?.setAttribute?.(a, v);
  };
  const showStill = () => {
    if (still?.style) still.style.opacity = stillOpacity;
    for (const [a, v] of Object.entries(stillBefore))
      if (v === null) still?.removeAttribute?.(a);
      else still?.setAttribute?.(a, v);
  };
  const restoreAttrs = () => {
    attrs.forEach((a, i) => {
      if (attrsBefore[i] === null) container.removeAttribute(a);
      else container.setAttribute(a, attrsBefore[i]);
    });
    if (liveBefore === undefined) delete container.dataset.live;
    else container.dataset.live = liveBefore;
  };

  // ---------------------------------------------------------------- pause

  const applyPause = () => {
    if (!m) return;
    const want = Boolean(doc.hidden) || !onScreen;
    if (want === paused) return;
    paused = want;
    if (want) m.pause();
    else m.resume();
  };
  const seen =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver((entries) => {
          for (const e of entries)
            if (e.target === container) onScreen = e.isIntersecting;
          applyPause();
        })
      : null;
  seen?.observe(container);
  doc.addEventListener?.("visibilitychange", applyPause, { signal });

  // ---------------------------------------------------------------- the walk

  const setCursor = (id) => {
    const was = cursor;
    cursor = id;
    if (was !== null && was !== id && members.includes(was)) m?.leave(was);
    if (id !== null && members.includes(id)) m?.hover(id);
    tellActive(id);
    if (id !== null) say(partName(id, options.parts));
  };
  const step = (by) => {
    if (!walk.length) return;
    const at = cursor === null ? -1 : walk.indexOf(cursor);
    const next =
      at < 0
        ? by > 0
          ? 0
          : walk.length - 1
        : (at + by + walk.length) % walk.length;
    setCursor(walk[next]);
  };
  const restAll = () => {
    let moved = false;
    for (const id of members)
      if (m?.targetOf(id) !== null) moved = m.leave(id) || moved;
    return moved;
  };
  const onKey = (e) => {
    if (!m || e.altKey || e.ctrlKey || e.metaKey) return;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        step(1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        step(-1);
        break;
      case "Home":
        if (walk.length) setCursor(walk[0]);
        break;
      case "End":
        if (walk.length) setCursor(walk[walk.length - 1]);
        break;
      case "Enter":
      case " ":
        if (cursor === null || !members.includes(cursor)) return;
        if (!e.repeat) m.click(cursor);
        break;
      case "Escape": {
        const had = cursor !== null;
        const moved = restAll();
        const away = zoomed || m.viewTurned();
        cursor = null;
        tellActive(null);
        m.resetView();
        zoomed = false;
        if (!had && !moved && !away) return;
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  };
  container.addEventListener("keydown", onKey, { signal });
  container.addEventListener(
    "focusout",
    (e) => {
      if (cursor === null) return;
      if (e.relatedTarget && container.contains(e.relatedTarget)) return;
      setCursor(null);
    },
    { signal },
  );

  // ---------------------------------------------------------------- pointer and touch

  let press = null;
  // The view is zoomed after a Ctrl+wheel the engine took (it prevents the page's scroll) or a
  // pinch; a double click, a double tap (the engine's rule: two still taps within 320 ms) or
  // Escape puts it back. The turn is read from the engine itself (`viewTurned`).
  let zoomed = false;
  let lastTap = -Infinity;
  const fingers = new Set();
  const onPointer = (id, event) => {
    if (event === "hover") tellActive(id);
    else if (event === "leave") tellActive(cursor);
    else if (event === "click" && press && press.type !== "mouse") {
      press.part = id;
      tellActive(id);
    }
  };
  const watchPointer = (signal) => {
    container.addEventListener(
      "pointerdown",
      (e) => {
        press = { type: e.pointerType, x: e.clientX, y: e.clientY, part: null };
        fingers.add(e.pointerId);
      },
      { signal },
    );
    container.addEventListener(
      "pointermove",
      (e) => {
        if (fingers.size >= 2 && fingers.has(e.pointerId)) zoomed = true;
      },
      { signal },
    );
    container.addEventListener(
      "pointercancel",
      (e) => {
        fingers.delete(e.pointerId);
      },
      { signal },
    );
    container.addEventListener(
      "wheel",
      (e) => {
        if (e.defaultPrevented) zoomed = true;
      },
      { signal },
    );
    container.addEventListener(
      "dblclick",
      () => {
        zoomed = false;
      },
      { signal },
    );
    container.addEventListener(
      "pointerup",
      (e) => {
        const p = press;
        press = null;
        fingers.delete(e.pointerId);
        if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > TAP_SLOP)
          return;
        const now = performance.now();
        if (p.type !== "mouse" && now - lastTap < 320) zoomed = false;
        lastTap = now;
        if (p.type === "mouse" || p.part !== null) return;
        tellActive(null);
      },
      { signal },
    );
  };

  // ---------------------------------------------------------------- print (DG-476)

  let frame = null;
  const dropFrame = () => {
    frame?.remove();
    frame = null;
    delete container.dataset.printFrame;
  };
  const tellFrame = (report) => {
    options.onPrintFrame?.(report);
    if (report.state === "over-budget")
      say(
        `The printed figure is ${Math.round(report.bytes / 1048576)} MB, over the ${Math.round(lib.PRINT_BUDGET_BYTES / 1048576)} MB budget; it was printed at full resolution.`,
      );
    else if (report.state === "failed")
      say(
        "The figure could not be drawn for print; its line drawing was printed.",
      );
  };
  const beforePrint = () => {
    if (!m || typeof m.printFrame !== "function") return;
    if (!lib.ENGINE_STYLE?.[m.style]) return;
    dropFrame();
    const canvas = doc.createElement("canvas");
    canvas.setAttribute("data-print-frame", "");
    canvas.setAttribute("aria-hidden", "true");
    canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:none";
    let drawn;
    try {
      drawn = m.printFrame(canvas);
    } catch (error) {
      container.dataset.printFrame = "failed";
      tellFrame({ state: "failed", error });
      return;
    }
    frame = canvas;
    container.appendChild(canvas);
    container.dataset.printFrame = "drawn";
    const { width, height, scale } = drawn;
    // the size is known only as PNG, after the print has taken the frame: told, never reduced
    canvas.toBlob?.((blob) => {
      if (!blob) return;
      const over = blob.size > lib.PRINT_BUDGET_BYTES;
      if (over && frame === canvas)
        container.dataset.printFrame = "over-budget";
      tellFrame({
        state: over ? "over-budget" : "drawn",
        bytes: blob.size,
        width,
        height,
        scale,
      });
    }, "image/png");
  };
  const watchPrint = () => {
    const win = doc.defaultView;
    win?.addEventListener?.("beforeprint", beforePrint, { signal });
    win?.addEventListener?.("afterprint", dropFrame, { signal });
  };

  // ---------------------------------------------------------------- mount

  const fallBack = (reason, detail) => {
    if (gone) return;
    gone = true;
    ac.abort();
    mountAc?.abort();
    seen?.disconnect();
    dropFrame();
    region?.remove();
    showStill();
    restoreAttrs();
    container.dataset.live = "still";
    options.onFallback?.(reason, detail);
    settle("still");
  };

  const mount = (intro) => {
    const made = lib.mountLiveFigure(container, figure, {
      tokens,
      theme,
      ...(options.display ? { display: options.display } : {}),
      ...(options.hero ? { hero: options.hero } : {}),
      onPart: options.onPart,
      action: options.action,
      onAction: options.onAction,
      reduced,
      intro,
      onPointer,
      ...(options.createStage ? { createStage: options.createStage } : {}),
    });
    if (!made.ok) return made;
    m = made;
    members = [...made.members];
    walk = walkOrder(figure, made.order);
    paused = false;
    // DG-475: the host's drive, its named states and the turntable, on this mount too
    if (spinning) made.turntable(true);
    if (progressAt !== null) {
      made.progress(progressAt);
      for (const [part, name] of named) made.state(part, name);
    }
    mountAc = new AbortController();
    watchPointer(mountAc.signal);
    const current = made;
    made.onDrawn(() => {
      if (m !== current) return;
      hideStill();
      container.dataset.live = "drawn";
    });
    applyPause();
    return made;
  };

  const remount = () => {
    if (!m) return;
    const was = cursor;
    mountAc?.abort();
    // the stage, and its WebGL context, outlive the swap
    const release = lib.holdStage?.() ?? (() => {});
    m.dispose();
    m = null;
    showStill();
    container.dataset.live = "live";
    let made;
    try {
      made = mount("none");
    } catch (error) {
      made = { ok: false, findings: [], error };
    } finally {
      release();
    }
    if (!made.ok)
      return fallBack(
        made.findings?.length ? "invalid-model" : "engine-failed",
        made,
      );
    if (was !== null && members.includes(was)) m.hover(was);
  };

  media?.addEventListener?.(
    "change",
    () => {
      const next = reducedNow();
      if (next === reduced) return;
      reduced = next;
      remount();
    },
    { signal },
  );

  (async () => {
    if (typeof WebGLRenderingContext === "undefined")
      return fallBack("no-webgl");
    try {
      lib = await (options.load ?? loadLiveFigures)();
    } catch (error) {
      return fallBack("load-failed", error);
    }
    if (gone) return;
    const style = options.display?.style;
    if (style && typeof lib.loadFigureStyle === "function") {
      const loaded = await lib.loadFigureStyle(style);
      if (gone) return;
      if (!loaded) options.onFallback?.("style-failed", style);
    }
    let made;
    try {
      made = mount(chooseIntro(figure, { reduced, intro: options.intro }));
    } catch (error) {
      return fallBack("engine-failed", error);
    }
    if (!made.ok)
      return fallBack(
        made.findings?.length ? "invalid-model" : "engine-failed",
        made.findings?.length ? made.findings : made.error,
      );
    container.setAttribute("tabindex", "0");
    container.setAttribute("role", "group");
    container.setAttribute("aria-label", labelFor(options.name));
    container.dataset.live = "live";
    watchPrint();
    settle("live");
  })();

  return {
    ready,
    retheme(nextTokens, nextTheme) {
      tokens = nextTokens;
      theme = nextTheme;
      m?.retheme(nextTokens, nextTheme);
    },
    /**
     * The hero part in a declared state (`null`: rest); false when nothing moved. While driven
     * the part is put in that state at once and kept there whatever the progress, rest included;
     * `release` lets it follow the progress again.
     */
    state(part, name) {
      if (gone) return false;
      const moved = m ? m.state(part, name) : false;
      // kept for a later mount or a remount (a rest hold as null): before the mount, as asked;
      // after, when it held
      if (progressAt !== null && (moved || !m)) named.set(part, name);
      return moved;
    },
    /**
     * DG-475, while driven: lets go of the hold on `part` (every held part when left out), so it
     * follows the progress again; for a later mount too. A no-op when not driven, after a
     * fallback or dispose.
     */
    release(part) {
      if (gone || progressAt === null) return;
      if (part === undefined) named.clear();
      else named.delete(part);
      m?.release(part);
    },
    /**
     * DG-475: drives the figure at progress `t` (0 to 1: the assembly over the first three
     * quarters, the hero's move to its click state over the last); `null` hands it back to its
     * own clock and lets go of the named states.
     */
    progress(t) {
      if (gone) return;
      if (t === null || t === undefined) {
        if (progressAt === null) return;
        progressAt = null;
        named.clear();
        if (!m) return;
        m.progress(null);
        // the engine kept its clock held while driven: pause or resume it as the page now asks
        paused = null;
        applyPause();
        return;
      }
      const v = Number(t);
      if (typeof t === "boolean" || !Number.isFinite(v)) return;
      progressAt = Math.min(1, Math.max(0, v));
      m?.progress(progressAt);
    },
    /** DG-475: whether a host drives the figure. */
    get driven() {
      return !gone && progressAt !== null;
    },
    /** DG-475: the turntable mode, a slow swing with no pointer; off, the view goes back to rest. */
    turntable(on) {
      if (gone) return;
      spinning = Boolean(on);
      m?.turntable(spinning);
    },
    dispose() {
      if (gone) return;
      gone = true;
      ac.abort();
      mountAc?.abort();
      seen?.disconnect();
      dropFrame();
      m?.dispose();
      m = null;
      region?.remove();
      region = null;
      showStill();
      restoreAttrs();
      settle("still");
    },
  };
}
