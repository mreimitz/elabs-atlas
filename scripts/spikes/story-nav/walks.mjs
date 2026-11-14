/**
 * RS-26 study 2 spike: the fixtures and the scripted walks both models are run over. Each step
 * names an operation and the scene a presenter must reach; `stack` is the return stack model
 * A must hold afterwards (origins, innermost last).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compileStory } from "./compile.mjs";

const FIXTURES = fileURLToPath(
  new URL("../../../tests/fixtures/stories/", import.meta.url),
);

/** Story keys as the fixtures' `link: <key>#<section>` values name them. */
export const STORY_FILES = Object.freeze({
  host: "reuse-host.md",
  govlib: "reuse-governance-library.md",
  platform: "reuse-platform-section.md",
  concept: "concept-data-to-decisions.md",
  branch: "branching-two-routes.md",
  study1: "linked-section-host.md",
  lib: "linked-section-library.md",
  loop: "linked-section-cycle.md",
});

export const loadFixture = (key, extra = {}) =>
  extra[key] ?? readFileSync(FIXTURES + STORY_FILES[key], "utf8");

export const compileFixture = (key, extra = {}) =>
  compileStory(key, (k) => loadFixture(k, extra));

const to = (node, more = {}) => ({ node, ...more });

export const WALKS = {
  // A shared section used twice: each detour returns to its own instance, captures do not mix.
  twice: {
    story: "host",
    steps: [
      { do: "start", expect: to("s-open", { stack: [] }) },
      { do: "next", expect: to("in-first/s-why") },
      { do: "next", expect: to("in-first/s-how") },
      {
        do: "explore",
        capture: { cam: "first" },
        expect: to("sc-demo", { stack: ["in-first/s-how"] }),
      },
      {
        do: "return",
        expect: to("in-first/s-how", { stack: [], restore: { cam: "first" } }),
      },
      {
        do: "next",
        label: "Finish Governance (first pass)",
        expect: to("s-mid"),
      },
      { do: "next", expect: to("in-plat/s-p-intro") },
      { do: "next", expect: to("in-plat/in-pgov/s-why") },
      { do: "next", expect: to("in-plat/in-pgov/s-how") },
      {
        do: "next",
        label: "Finish Governance inside the platform",
        expect: to("in-plat/s-p-wrap"),
      },
      {
        do: "next",
        label: "Finish Platform essentials",
        expect: to("in-recap/s-why"),
      },
      { do: "next", expect: to("in-recap/s-how") },
      {
        do: "explore",
        capture: { cam: "recap" },
        expect: to("sc-demo", { stack: ["in-recap/s-how"] }),
      },
      {
        do: "next",
        label: "Return to How it works",
        expect: to("in-recap/s-how", { stack: [], restore: { cam: "recap" } }),
      },
      { do: "next", label: "Finish Governance (recap)", expect: to("s-close") },
      { do: "next", label: "End", expect: to("s-close") },
    ],
  },
  // Two linked levels (host → platform section → governance section) and three detour frames.
  nested: {
    story: "host",
    steps: [
      { do: "start", expect: to("s-open") },
      { do: "next", expect: to("in-first/s-why") },
      { do: "next", expect: to("in-first/s-how") },
      { do: "next", expect: to("s-mid") },
      { do: "next", expect: to("in-plat/s-p-intro") },
      { do: "next", expect: to("in-plat/in-pgov/s-why") },
      { do: "next", expect: to("in-plat/in-pgov/s-how") },
      {
        do: "explore",
        capture: { zoom: 2 },
        expect: to("in-plat/s-p-live", { stack: ["in-plat/in-pgov/s-how"] }),
      },
      {
        do: "explore",
        expect: to("sc-demo", {
          stack: ["in-plat/in-pgov/s-how", "in-plat/s-p-live"],
        }),
      },
      {
        do: "explore",
        expect: to("s-detail", {
          stack: ["in-plat/in-pgov/s-how", "in-plat/s-p-live", "sc-demo"],
        }),
      },
      {
        do: "return",
        expect: to("sc-demo", {
          stack: ["in-plat/in-pgov/s-how", "in-plat/s-p-live"],
        }),
      },
      {
        do: "return",
        expect: to("in-plat/s-p-live", { stack: ["in-plat/in-pgov/s-how"] }),
      },
      {
        do: "next",
        label: "Return to How it works",
        expect: to("in-plat/in-pgov/s-how", {
          stack: [],
          restore: { zoom: 2 },
        }),
      },
      { do: "next", expect: to("in-plat/s-p-wrap") },
      { do: "next", expect: to("in-recap/s-why") },
    ],
  },
  // Concept §5: the same demo scene returns to Architecture as a detour, continues on the route.
  concept: {
    story: "concept",
    steps: [
      { do: "start", expect: to("s-open") },
      { do: "next", expect: to("s-overview") },
      {
        do: "explore",
        arg: "cn-arch",
        expect: to("s-arch", { stack: ["s-overview"] }),
      },
      {
        do: "explore",
        arg: "cn-security",
        expect: to("s-security", { stack: ["s-overview", "s-arch"] }),
      },
      { do: "return", expect: to("s-arch", { stack: ["s-overview"] }) },
      {
        do: "explore",
        arg: "cn-see-demo",
        expect: to("s-demo", { stack: ["s-overview", "s-arch"] }),
      },
      {
        do: "next",
        label: "Return to Architecture",
        expect: to("s-arch", { stack: ["s-overview"] }),
      },
      { do: "return", expect: to("s-overview", { stack: [] }) },
      {
        do: "explore",
        arg: "cn-engine",
        expect: to("s-engine", { stack: ["s-overview"] }),
      },
      {
        do: "explore",
        arg: "cn-query",
        expect: to("s-query", { stack: ["s-overview", "s-engine"] }),
      },
      { do: "continueMain", expect: to("s-value", { stack: [] }) },
      { do: "next", expect: to("s-demo") },
      { do: "next", label: "Next scene", expect: to("s-evidence") },
      { do: "next", expect: to("s-next") },
    ],
  },
  // Continue, Explore and a Map jump; Back restores the detour context the jump cleared.
  branch: {
    story: "branch",
    steps: [
      { do: "start", expect: to("s-cover") },
      { do: "next", expect: to("sc-arch", { beat: 0 }) },
      { do: "next", label: "Next reveal", expect: to("sc-arch", { beat: 1 }) },
      {
        do: "explore",
        capture: { camera: "engine" },
        expect: to("sc-lineage", { stack: ["sc-arch"] }),
      },
      { do: "jump", arg: "s-end", expect: to("s-end", { stack: [] }) },
      { do: "back", expect: to("sc-lineage", { stack: ["sc-arch"] }) },
      {
        do: "return",
        expect: to("sc-arch", {
          beat: 1,
          stack: [],
          restore: { camera: "engine" },
        }),
      },
      { do: "next", expect: to("sc-demo") },
      { do: "next", expect: to("s-end") },
    ],
  },
};

const OPS = {
  start: (nav) => nav.start(),
  next: (nav, s, step) => nav.next(s, { capture: step.capture }),
  explore: (nav, s, step) =>
    nav.explore(s, step.arg, { capture: step.capture }),
  return: (nav, s, step) => nav.return(s, { capture: step.capture }),
  back: (nav, s) => nav.back(s),
  jump: (nav, s, step) => nav.jump(s, step.arg, { capture: step.capture }),
  goTo: (nav, s, step) => nav.goTo(s, step.arg, { capture: step.capture }),
  continueMain: (nav, s, step) =>
    nav.continueMain(s, { capture: step.capture }),
};

/** Runs a walk; each row records the label shown before the step and the state after it. */
export function runWalk(nav, steps) {
  let state = null;
  return steps.map((step, index) => {
    const label =
      state && step.do === "next" ? nav.successor(state).label : null;
    let error = null;
    try {
      state = OPS[step.do](nav, state, step);
    } catch (problem) {
      error = problem.message; // the state stays where it was
    }
    return {
      n: index + 1,
      op: step.do + (step.arg ? ` ${step.arg}` : ""),
      label,
      node: state.node,
      beat: state.beat,
      stack: state.stack.map((f) => f.origin),
      restore: state.restore,
      expected:
        step.expect.node +
        (step.expect.beat ? ` (beat ${step.expect.beat})` : ""),
      error,
      ok:
        !error &&
        state.node === step.expect.node &&
        (step.expect.beat == null || state.beat === step.expect.beat),
      state,
    };
  });
}
