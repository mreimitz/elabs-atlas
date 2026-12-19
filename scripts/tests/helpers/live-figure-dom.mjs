/**
 * DG-474 milestone 4: a small stand-in for the browser, enough for the live figure runtime and the
 * reference engine to mount, take pointer, wheel and key events and run frames in Node, with no
 * GPU. Time is a fake clock (`advance(ms)` runs the animation frames and timers that fall due);
 * `installDom()` puts the globals in place and returns a handle whose `restore()` takes them out.
 *
 * Only what the runtime and the engine touch is modelled: elements with attributes, inline style
 * (with custom properties), children, listeners (with an abort signal), focus and a fixed box;
 * `matchMedia` with a switchable reduced-motion answer; `document.hidden`; IntersectionObserver
 * and ResizeObserver whose entries a test sends.
 *
 * `stageMaker()` stands in for the engine's shared stage (one WebGL context for many plates) with
 * the same rules and no renderer: a plate ticks only while it is on screen (its intersection
 * entry) and the page is visible, its first drawn frame calls `onFirst`, and `remove` drops the
 * plate's canvas and disposes the figure.
 */

class Style {
  constructor() {
    this.vars = new Map();
  }
  setProperty(name, value) {
    if (name.startsWith("--")) this.vars.set(name, String(value));
    else this[name] = String(value);
  }
  removeProperty(name) {
    if (name.startsWith("--")) this.vars.delete(name);
    else delete this[name];
  }
  getPropertyValue(name) {
    return name.startsWith("--")
      ? (this.vars.get(name) ?? "")
      : (this[name] ?? "");
  }
}

export class FakeEvent {
  constructor(type, init = {}) {
    Object.assign(this, init);
    this.type = type;
    this.defaultPrevented = false;
    this.target = null;
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {}
}

export class FakeElement {
  constructor(tag, doc) {
    this.tagName = String(tag).toUpperCase();
    this.localName = String(tag).toLowerCase();
    this.ownerDocument = doc;
    this.attributes = new Map();
    this.children = [];
    this.parentNode = null;
    this.style = new Style();
    this.dataset = {};
    this.listeners = [];
    this.box = { left: 0, top: 0, width: 400, height: 320 };
    const classes = new Set();
    this.classList = {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, on) => {
        const want = on ?? !classes.has(c);
        if (want) classes.add(c);
        else classes.delete(c);
        return want;
      },
    };
  }
  get clientWidth() {
    return this.box.width;
  }
  get clientHeight() {
    return this.box.height;
  }
  get tabIndex() {
    return Number(this.attributes.get("tabindex") ?? -1);
  }
  set tabIndex(v) {
    this.attributes.set("tabindex", String(v));
  }
  get nextSibling() {
    const sibs = this.parentNode?.children ?? [];
    return sibs[sibs.indexOf(this) + 1] ?? null;
  }
  getBoundingClientRect() {
    const b = this.box;
    return { ...b, right: b.left + b.width, bottom: b.top + b.height };
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  appendChild(child) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  prepend(child) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    this.children.unshift(child);
  }
  insertBefore(child, ref) {
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    const at = ref ? this.children.indexOf(ref) : -1;
    if (at < 0) this.children.push(child);
    else this.children.splice(at, 0, child);
    return child;
  }
  removeChild(child) {
    const at = this.children.indexOf(child);
    if (at >= 0) this.children.splice(at, 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  querySelector(sel) {
    for (const c of this.children) {
      if (c.localName === sel) return c;
      const deep = c.querySelector(sel);
      if (deep) return deep;
    }
    return null;
  }
  matches(sel) {
    return (
      sel === ":focus-visible" && this.ownerDocument.activeElement === this
    );
  }
  focus() {
    const doc = this.ownerDocument;
    if (doc.activeElement === this) return;
    doc.activeElement?.blur();
    doc.activeElement = this;
    this.dispatchEvent(new FakeEvent("focus"));
  }
  blur(relatedTarget = null) {
    const doc = this.ownerDocument;
    if (doc.activeElement !== this) return;
    doc.activeElement = doc.body;
    this.dispatchEvent(new FakeEvent("blur", { relatedTarget }));
    this.dispatchEvent(new FakeEvent("focusout", { relatedTarget }));
  }
  setPointerCapture() {}
  getContext() {
    return {
      clearRect() {},
      drawImage() {},
      fillRect() {},
      getImageData: () => ({ data: [0, 0, 0, 255] }),
    };
  }
  addEventListener(type, fn, options = {}) {
    const entry = { type, fn };
    this.listeners.push(entry);
    options?.signal?.addEventListener?.("abort", () =>
      this.removeEventListener(type, fn),
    );
  }
  removeEventListener(type, fn) {
    const at = this.listeners.findIndex((l) => l.type === type && l.fn === fn);
    if (at >= 0) this.listeners.splice(at, 1);
  }
  listenerCount(type) {
    return this.listeners.filter((l) => !type || l.type === type).length;
  }
  dispatchEvent(event) {
    event.target ??= this;
    for (const l of [...this.listeners])
      if (l.type === event.type && this.listeners.includes(l)) l.fn(event);
    return !event.defaultPrevented;
  }
  /** Sends an event of `type` with `init`; returns the event (its `defaultPrevented`). */
  fire(type, init = {}) {
    const event = new FakeEvent(type, init);
    this.dispatchEvent(event);
    return event;
  }
}

class FakeTarget {
  constructor() {
    this.listeners = [];
  }
  addEventListener(type, fn, options = {}) {
    this.listeners.push({ type, fn });
    options?.signal?.addEventListener?.("abort", () =>
      this.removeEventListener(type, fn),
    );
  }
  removeEventListener(type, fn) {
    const at = this.listeners.findIndex((l) => l.type === type && l.fn === fn);
    if (at >= 0) this.listeners.splice(at, 1);
  }
  dispatchEvent(event) {
    for (const l of [...this.listeners]) if (l.type === event.type) l.fn(event);
    return true;
  }
  listenerCount(type) {
    return this.listeners.filter((l) => !type || l.type === type).length;
  }
}

/** A query list whose `matches` a test switches with `set(value)` (fires `change`). */
class FakeMedia extends FakeTarget {
  constructor(matches) {
    super();
    this.matches = matches;
  }
  set(value) {
    this.matches = value;
    this.dispatchEvent({ type: "change", matches: value });
  }
}

/** Puts a fake browser in the globals. Options: `reduced` (the media query's first answer). */
export function installDom({ reduced = false } = {}) {
  const saved = new Map();
  const put = (name, value) => {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true,
    });
  };

  let now = 0;
  let nextId = 1;
  const frames = new Map();
  const timers = new Map();
  const win = new FakeTarget();
  const doc = new FakeTarget();
  doc.hidden = false;
  doc.title = "Atlas";
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  doc.documentElement = doc.createElement("html");
  doc.activeElement = doc.body;
  const media = {
    reduced: new FakeMedia(reduced),
    dark: new FakeMedia(false),
    other: new FakeMedia(false),
  };
  const intersections = [];
  const resizes = [];

  class IO {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      intersections.push(this);
    }
    observe(el) {
      this.targets.add(el);
    }
    unobserve(el) {
      this.targets.delete(el);
    }
    disconnect() {
      this.targets.clear();
    }
  }
  class RO {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      resizes.push(this);
    }
    observe(el) {
      this.targets.add(el);
    }
    unobserve(el) {
      this.targets.delete(el);
    }
    disconnect() {
      this.targets.clear();
    }
  }

  put("window", globalThis);
  put("document", doc);
  put("parent", globalThis);
  put("frameElement", null);
  put("devicePixelRatio", 1);
  put("addEventListener", win.addEventListener.bind(win));
  put("removeEventListener", win.removeEventListener.bind(win));
  put("dispatchEvent", win.dispatchEvent.bind(win));
  put("matchMedia", (q) =>
    q.includes("reduced-motion")
      ? media.reduced
      : q.includes("color-scheme")
        ? media.dark
        : media.other,
  );
  put("getComputedStyle", (el) => ({
    getPropertyValue: (name) => el?.style?.getPropertyValue?.(name) ?? "",
    get position() {
      return el?.style?.position || "static";
    },
    get pointerEvents() {
      return el?.style?.pointerEvents || "auto";
    },
    get color() {
      return el?.style?.color || "rgb(0, 0, 0)";
    },
  }));
  put("requestAnimationFrame", (fn) => {
    const id = nextId++;
    frames.set(id, fn);
    return id;
  });
  put("cancelAnimationFrame", (id) => frames.delete(id));
  put("setTimeout", (fn, ms = 0) => {
    const id = nextId++;
    timers.set(id, { fn, at: now + ms });
    return id;
  });
  put("clearTimeout", (id) => timers.delete(id));
  put("requestIdleCallback", (fn) => globalThis.setTimeout(fn, 200));
  put("performance", { now: () => now });
  put("IntersectionObserver", IO);
  put("ResizeObserver", RO);
  put("WebGLRenderingContext", function WebGLRenderingContext() {});

  /** Runs every animation frame due, once (none while the page is hidden, as a browser does). */
  function frame() {
    if (doc.hidden) return;
    const due = [...frames.entries()];
    frames.clear();
    for (const [, fn] of due) fn(now);
  }
  /** Moves the clock `ms` on in `step` ms frames, running frames and timers as they fall due. */
  function advance(ms, step = 16) {
    for (let left = ms; left > 0; left -= step) {
      now += Math.min(step, left);
      for (const [id, t] of [...timers.entries()])
        if (t.at <= now && timers.has(id)) {
          timers.delete(id);
          t.fn();
        }
      frame();
    }
  }

  return {
    doc,
    win,
    media,
    intersections,
    resizes,
    get now() {
      return now;
    },
    advance,
    frame,
    /** Tells every observer watching `el` whether it is on screen. */
    intersect(el, isIntersecting) {
      for (const io of intersections)
        if (io.targets.has(el))
          io.callback([{ target: el, isIntersecting }], io);
    },
    /** Hides or shows the page and fires `visibilitychange`. */
    setHidden(hidden) {
      doc.hidden = hidden;
      doc.dispatchEvent({ type: "visibilitychange" });
    },
    restore() {
      for (const [name, d] of saved) {
        if (d) Object.defineProperty(globalThis, name, d);
        else delete globalThis[name];
      }
    },
  };
}

/**
 * A maker of stand-in stages (see the header). Each stage is kept in `made`; a stage's `plates`
 * maps a plate element to `{ fig, cv, on, drawn, ticks, painted }`, where `fig` is the engine's
 * mounted figure, `ticks` counts the frames it ran and `painted` the frames the stage drew to the
 * plate (DG-475: a tick that moved, or a dirty plate, as the engine's stage decides).
 */
export function stageMaker() {
  const made = [];
  const make = () => {
    const style = document.createElement("style");
    document.head.prepend(style);
    const renderer = {
      disposed: false,
      lost: false,
      getPixelRatio: () => 1,
      setClearColor() {},
      render() {},
      setViewport() {},
      setScissor() {},
      domElement: { width: 400, height: 320 },
      dispose() {
        this.disposed = true;
      },
      forceContextLoss() {
        this.lost = true;
      },
    };
    const plates = new Map();
    let raf = 0;
    const request = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    function frame() {
      raf = 0;
      let again = false;
      for (const p of plates.values()) {
        if (!p.on) continue;
        const moved = p.fig.tick();
        if (moved) p.ticks += 1;
        // the engine's stage draws a plate only on a frame whose tick moved, or once it is dirty
        if (moved || p.dirty) p.painted += 1;
        if ((moved || p.dirty) && !p.drawn) {
          p.drawn = true;
          for (const fn of p.first.splice(0)) fn();
        }
        p.dirty = false;
        again ||= p.fig.running;
      }
      if (again) request();
    }
    const seen = new IntersectionObserver((es) => {
      for (const e of es) {
        const p = plates.get(e.target);
        if (!p) continue;
        p.on = e.isIntersecting;
        if (p.on) p.fig.wake();
      }
      request();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      for (const p of plates.values()) if (p.on) p.fig.wake();
      request();
    });
    const stage = {
      renderer,
      style,
      plates,
      targets: {},
      request,
      add(fig) {
        const el = fig.el;
        const cv = document.createElement("canvas");
        cv.className = "kl-view";
        cv.setAttribute("aria-hidden", "true");
        if (getComputedStyle(el).position === "static")
          el.style.position = "relative";
        el.prepend(cv);
        plates.set(el, {
          fig,
          el,
          cv,
          on: false,
          dirty: true,
          drawn: false,
          first: [],
          ticks: 0,
          painted: 0,
        });
        seen.observe(el);
        request();
      },
      remove(el) {
        const p = plates.get(el);
        if (!p) return false;
        plates.delete(el);
        seen.unobserve(el);
        p.first.length = 0;
        p.cv.remove();
        p.fig.dispose();
        return true;
      },
      shown: (el) => !!plates.get(el)?.on,
      onFirst(el, fn) {
        const p = plates.get(el);
        if (!p) return;
        if (p.drawn) fn();
        else p.first.push(fn);
      },
    };
    made.push(stage);
    return stage;
  };
  return { make, made };
}
