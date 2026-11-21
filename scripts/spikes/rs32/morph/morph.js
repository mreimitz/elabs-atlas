/**
 * RS-32 spike: one stage, two layers, and the motion contract's pairing and morph, with no
 * framework and no Atlas import. It is the reference for the contract's visible rules, not
 * shipped code: the implementing item rebuilds it inside the player's stage.
 *
 * - `pairElements(from, to)`: the element-identity contract's four rules, in order.
 * - `createStage(host)`: keeps the scene shown and plays `go(next, { transition, direction })`.
 *   A change made while one plays finishes the running one at once (never two leave layers).
 * - Morph ("auto"): a paired element starts at its old place, size and style and animates to its
 *   new ones. Place is a translate; size is width and height, so text reflows and is never
 *   stretched; colour, fill, border colour, opacity and type size interpolate.
 */
export const SPEEDS = { fast: 200, base: 400, slow: 700 };
export const EASINGS = {
  standard: "cubic-bezier(0.2, 0, 0, 1)",
  enter: "cubic-bezier(0, 0, 0, 1)",
  exit: "cubic-bezier(0.3, 0, 1, 1)",
};
const STYLE_PROPS = [
  "color",
  "backgroundColor",
  "borderTopColor",
  "opacity",
  "fontSize",
];

const norm = (text) => (text ?? "").replace(/\s+/g, " ").trim();
const idOf = (el) => el.getAttribute("data-id");
const roleOf = (el) => el.getAttribute("data-role");
const kindOf = (el) => el.getAttribute("data-block");
const refOf = (el) => el.getAttribute("data-ref");

/** Every element of a scene that can pair: ids, roles, text blocks and embeds. */
export function candidates(scene) {
  return Array.from(
    scene.querySelectorAll("[data-id], [data-role], [data-block], [data-ref]"),
  );
}

/** Pairs `[from, to, rule]`; each element pairs at most once. */
export function pairElements(fromScene, toScene) {
  const from = candidates(fromScene);
  const to = candidates(toScene);
  const usedFrom = new Set();
  const usedTo = new Set();
  const pairs = [];
  const pass = (rule, key) => {
    for (const b of to) {
      if (usedTo.has(b)) continue;
      const kb = key(b);
      if (kb === null) continue;
      const a = from.find((el) => !usedFrom.has(el) && key(el) === kb);
      if (!a) continue;
      usedFrom.add(a);
      usedTo.add(b);
      pairs.push([a, b, rule]);
    }
  };
  pass("id", (el) => idOf(el));
  pass("role", (el) => (roleOf(el) ? `role:${roleOf(el)}` : null));
  pass("text", (el) =>
    kindOf(el) && !idOf(el) && !roleOf(el)
      ? `${kindOf(el)}|${norm(el.textContent)}`
      : null,
  );
  pass("ref", (el) =>
    refOf(el) ? `${el.getAttribute("data-embed") ?? ""}|${refOf(el)}` : null,
  );
  return {
    pairs,
    enter: to.filter((el) => !usedTo.has(el)),
    leave: from.filter((el) => !usedFrom.has(el)),
  };
}

const reduced = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

const LAYER = {
  fade: {
    enter: [{ opacity: 0 }, { opacity: 1 }],
    leave: [{ opacity: 1 }, { opacity: 0 }],
  },
  slide: {
    enter: {
      forward: [{ transform: "translateX(100%)" }, { transform: "none" }],
      back: [{ transform: "translateX(-100%)" }, { transform: "none" }],
    },
    leave: {
      forward: [{ transform: "none" }, { transform: "translateX(-100%)" }],
      back: [{ transform: "none" }, { transform: "translateX(100%)" }],
    },
  },
  zoom: {
    enter: {
      forward: [
        { opacity: 0, transform: "scale(0.8)" },
        { opacity: 1, transform: "none" },
      ],
      back: [
        { opacity: 0, transform: "scale(1.2)" },
        { opacity: 1, transform: "none" },
      ],
    },
    leave: {
      forward: [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "scale(1.2)" },
      ],
      back: [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "scale(0.8)" },
      ],
    },
  },
};
const frames = (name, phase, direction) => {
  const entry = LAYER[name]?.[phase];
  return Array.isArray(entry) ? entry : entry?.[direction];
};

function timingOf(el, base) {
  const speed = SPEEDS[el.getAttribute("data-speed")] ?? base;
  const delay = Number(el.getAttribute("data-delay") ?? 0) * 100;
  const easing = EASINGS[el.getAttribute("data-easing")] ?? EASINGS.standard;
  return { duration: speed, delay, easing, fill: "both" };
}

/** The morph of one pair: `b` starts where and how `a` was. Returns its animations. */
function morph(a, b, rectA, styleA, base) {
  const rectB = b.getBoundingClientRect();
  const styleB = getComputedStyle(b);
  const from = {
    transform: `translate(${rectA.left - rectB.left}px, ${rectA.top - rectB.top}px)`,
  };
  const to = { transform: "none" };
  // An ancestor that also moves carries its children: only the outermost pair moves.
  if (b.parentElement?.closest("[data-morph]")) {
    delete from.transform;
    delete to.transform;
  }
  if (
    Math.abs(rectA.width - rectB.width) > 0.5 ||
    Math.abs(rectA.height - rectB.height) > 0.5
  ) {
    from.width = `${rectA.width}px`;
    from.height = `${rectA.height}px`;
    to.width = `${rectB.width}px`;
    to.height = `${rectB.height}px`;
    from.boxSizing = to.boxSizing = "border-box";
  }
  for (const prop of STYLE_PROPS)
    if (styleA[prop] !== styleB[prop]) {
      from[prop] = styleA[prop];
      to[prop] = styleB[prop];
    }
  b.setAttribute("data-morph", "");
  return [b.animate([from, to], timingOf(b, base))];
}

export function createStage(host) {
  let current = null;
  let running = [];
  let leaving = null;
  const finish = () => {
    for (const animation of running) animation.finish();
    running = [];
    leaving?.remove();
    leaving = null;
    host
      .querySelectorAll("[data-morph]")
      .forEach((el) => el.removeAttribute("data-morph"));
    host.removeAttribute("data-transition");
    host.removeAttribute("data-direction");
  };
  return {
    get current() {
      return current;
    },
    finish,
    /** Shows `next`; resolves when the change is over. */
    go(
      next,
      {
        transition = "fade",
        direction = "forward",
        duration = SPEEDS.base,
      } = {},
    ) {
      finish();
      const previous = current;
      current = next;
      next.setAttribute("data-stage-layer", "enter");
      // Old places and styles are read before the new scene joins the stage.
      const snapshot = previous
        ? new Map(
            candidates(previous).map((el) => [
              el,
              {
                rect: el.getBoundingClientRect(),
                style: { ...pick(getComputedStyle(el)) },
              },
            ]),
          )
        : new Map();
      host.append(next);
      if (!previous) return Promise.resolve();
      leaving = previous;
      previous.setAttribute("data-stage-layer", "leave");
      if (reduced() || transition === "none") {
        finish();
        return Promise.resolve();
      }
      host.setAttribute("data-transition", transition);
      host.setAttribute("data-direction", direction);
      const layer = { duration, easing: EASINGS.standard, fill: "both" };
      if (transition === "auto") {
        const { pairs, enter } = pairElements(previous, next);
        running.push(previous.animate(frames("fade", "leave"), layer));
        for (const [a, b] of pairs) {
          const before = snapshot.get(a);
          running.push(...morph(a, b, before.rect, before.style, duration));
        }
        for (const el of enter)
          running.push(
            el.animate(frames("fade", "enter"), timingOf(el, duration)),
          );
      } else {
        running.push(
          next.animate(frames(transition, "enter", direction), layer),
        );
        running.push(
          previous.animate(frames(transition, "leave", direction), layer),
        );
      }
      const mine = running;
      return Promise.all(
        mine.map((animation) => animation.finished.catch(() => {})),
      ).then(() => {
        if (running === mine) finish();
      });
    },
  };
}

function pick(style) {
  const out = {};
  for (const prop of STYLE_PROPS) out[prop] = style[prop];
  return out;
}
