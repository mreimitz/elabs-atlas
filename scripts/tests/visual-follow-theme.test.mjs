/**
 * DG-599: the visual lens under a theme-following profile paints a content theme's `diagram`
 * roles where that theme departs from corporate, as the marketecture already does (DG-324).
 *
 * - Under a following profile on the default canvas, the lane's fill (`zone`), its title and a
 *   box's caption (`muted`), a filled box (`other`) and its text (`typography`), the flow label's
 *   matte and the canvas ground (`ground`) read the theme's delta property.
 * - Each falls back to the token of the class it replaces, so on corporate (no delta set) every
 *   part computes what it did before; the browser harness (`themed-diagram-browser.mjs`) checks
 *   the computed colours.
 * - A fixed profile and a dark canvas draw exactly as before; a SaaS box keeps its hatch and no
 *   fill; a frameless canvas (`none`) keeps its transparent ground.
 *
 * Run: node --import ./scripts/register-css-test-loader.mjs --test scripts/tests/visual-follow-theme.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";
import { EXTENSION_DEFAULTS } from "../../src/themes/extension-defaults.mjs";
import { deltaProperty } from "../../src/themes/content-root.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
// A box reads the lens store (`useSyncExternalStore`), which a server render refuses: draw in a DOM.
const { window } = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
});
for (const key of ["window", "document"]) globalThis[key] = window[key];
for (const key of ["HTMLElement", "Element", "Node", "getComputedStyle"])
  globalThis[key] = window[key];
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
globalThis.requestAnimationFrame = window.requestAnimationFrame.bind(window);
globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;

const entry = await load("scripts/tests/helpers/visual-follow-entry.ts");
const {
  act,
  createElement: h,
  createRoot,
  BUILTIN_PROFILES,
  resolveStyle,
  themeBindingFor,
  DiagramCanvasProvider,
  DiagramStyleProvider,
  ReactFlowProvider,
  LanePanelNode,
  CapabilityBoxNode,
  VisualFlowLabel,
  visualFollowClasses,
} = entry;

const following = resolveStyle({
  theme: themeBindingFor("light"),
  profiles: BUILTIN_PROFILES,
});
const fixedStyle = {
  ...following,
  visual: {
    ...following.visual,
    ground: { ...following.visual.ground, followTheme: false },
  },
};

const render = async (style, canvas, node) => {
  const host = document.createElement("div");
  document.body.append(host);
  const view = createRoot(host);
  await act(async () =>
    view.render(
      h(
        DiagramStyleProvider,
        { value: style },
        h(DiagramCanvasProvider, { canvas }, h(ReactFlowProvider, null, node)),
      ),
    ),
  );
  const html = host.innerHTML;
  await act(async () => view.unmount());
  host.remove();
  return html;
};
const lane = h(LanePanelNode, { data: { title: "Lane", role: "sources" } });
// One member: the box's hover card is the lazy details card, so no portal renders.
const box = (owner, extra = {}) =>
  h(CapabilityBoxNode, {
    data: {
      title: "Box",
      members: [{ id: "a", title: "A" }],
      aside: false,
      owner,
      laneTitle: "Lane",
      ...extra,
    },
  });
const label = h(VisualFlowLabel, {
  data: {
    path: "M0 0",
    labelX: 0,
    labelY: 0,
    labelMaxWidth: 120,
    label: "reads",
    solid: true,
    bidirectional: false,
  },
});
const slot = (html, name) => {
  const tag = html.match(new RegExp(`<[a-z]+[^>]*data-slot="${name}"[^>]*>`));
  assert.ok(tag, `${name} renders`);
  return tag[0].match(/class="([^"]*)"/)?.[1] ?? "";
};
const delta = (role) => `var(${deltaProperty("diagram", role)},`;

test("every role the lens follows is a diagram role a theme can set", () => {
  const roles = Object.keys(EXTENSION_DEFAULTS.diagram);
  const classes = visualFollowClasses(following.visual, undefined);
  const named = [
    classes.lane,
    classes.muted,
    classes.boxText,
    classes.boxFill("canvas"),
    classes.boxFill("muted"),
    classes.boxFill("raised"),
    classes.ground,
  ]
    .join(" ")
    .match(/--atlas-delta-diagram-[a-z-]+/g);
  for (const property of new Set(named))
    assert.ok(
      roles.includes(property.slice("--atlas-delta-diagram-".length)),
      property,
    );
});

test("each following class falls back to the token of the class it replaces", () => {
  const classes = visualFollowClasses(following.visual, undefined);
  assert.equal(
    classes.lane,
    `bg-[color:${delta("zone")}var(--color-surface-muted))]`,
  );
  assert.equal(
    classes.muted,
    `text-[color:${delta("muted")}var(--color-muted-foreground))]`,
  );
  assert.equal(
    classes.boxText,
    `text-[color:${delta("typography")}currentColor)]`,
  );
  assert.equal(
    classes.boxFill("canvas"),
    `bg-[color:${delta("other")}var(--color-background))]`,
  );
  assert.equal(
    classes.boxFill("muted"),
    `bg-[color:${delta("other")}var(--color-surface-muted))]`,
  );
  assert.equal(
    classes.boxFill("raised"),
    `bg-[color:${delta("other")}var(--color-card))]`,
  );
  assert.equal(classes.boxFill(null), undefined);
  assert.equal(
    classes.ground,
    `bg-[color:${delta("ground")}var(--color-canvas))]`,
  );
  // Off the default canvas there is no ground to follow; a dark canvas or fixed profile, nothing.
  assert.equal(visualFollowClasses(following.visual, "none").ground, undefined);
  assert.equal(visualFollowClasses(following.visual, "dark"), null);
  assert.equal(visualFollowClasses(fixedStyle.visual, undefined), null);
});

test("under a following profile the lane, box, caption and label read the theme's roles", async () => {
  assert.equal(following.visual.ground.followTheme, true);
  const panel = await render(following, undefined, lane);
  const panelClass = slot(panel, "lane-panel");
  assert.ok(panelClass.includes(delta("zone")), panelClass);
  assert.ok(!/(^| )bg-surface-muted( |$)/.test(panelClass), panelClass);
  const title = slot(panel, "lane-panel-title");
  assert.ok(title.includes(delta("muted")), title);
  assert.ok(!/(^| )text-muted-foreground( |$)/.test(title), title);
  assert.ok(/(^| )text-meta( |$)/.test(title), "the size class stays");
  // DG-550: a lane under the application's theme still carries no inline style.
  assert.doesNotMatch(panel, /style=/);

  // A hosted box (and an unowned one, drawn as hosted) sits on the `muted` rung of its lane.
  const hosted = slot(
    await render(following, undefined, box("hosted")),
    "capability-box",
  );
  assert.ok(hosted.includes(`bg-[color:${delta("other")}`), hosted);
  assert.ok(hosted.includes(delta("typography")), hosted);
  assert.ok(
    !/(^| )bg-(surface-muted|card|background)( |$)/.test(hosted),
    hosted,
  );
  const customer = slot(
    await render(following, undefined, box("customer")),
    "capability-box",
  );
  assert.ok(customer.includes(`bg-[color:${delta("other")}`), customer);

  const unowned = await render(following, undefined, box("unowned"));
  assert.match(
    unowned,
    new RegExp(
      `class="text-meta text-\\[color:${delta("muted").replace(/[()]/g, "\\$&")}`,
    ),
  );

  const matte = slot(
    await render(following, undefined, label),
    "visual-flow-label",
  );
  assert.ok(matte.includes(delta("ground")), matte);
  assert.ok(!/(^| )bg-canvas( |$)/.test(matte), matte);
  assert.ok(/(^| )text-meta( |$)/.test(matte), "the size class stays");
});

test("a SaaS box keeps its hatch and takes no fill", async () => {
  const saas = slot(
    await render(following, undefined, box("saas")),
    "capability-box",
  );
  assert.ok(saas.includes("bg-hairline-hatch"), saas);
  assert.ok(!saas.includes(`bg-[color:${delta("other")}`), saas);
  assert.ok(saas.includes(delta("typography")), "its text still follows");
});

test("a frameless canvas keeps its transparent ground; the label matte keeps its token", async () => {
  const matte = slot(
    await render(following, "none", label),
    "visual-flow-label",
  );
  assert.ok(/(^| )bg-canvas( |$)/.test(matte), matte);
  // Nodes still follow: only the ground is the canvas's.
  const panelClass = slot(await render(following, "none", lane), "lane-panel");
  assert.ok(panelClass.includes(delta("zone")), panelClass);
});

test("a fixed profile and a dark canvas draw no theme role", async () => {
  for (const [style, canvas] of [
    [fixedStyle, undefined],
    [following, "dark"],
  ])
    for (const node of [
      lane,
      box("hosted"),
      box("saas"),
      box("unowned"),
      label,
    ])
      assert.doesNotMatch(
        await render(style, canvas, node),
        /--atlas-delta-diagram/,
        `${style === fixedStyle ? "fixed" : "dark"}`,
      );
});
