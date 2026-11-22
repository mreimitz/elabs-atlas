/**
 * A story scene's own theme provider (story-route.tsx, `sceneThemeProps`) keeps the page's motion,
 * decoration, density and register settings. Found by the stage agent (DG-367): the scene provider
 * had no motion default, so mounting it wrote "system" and removed `data-motion-pref` from the
 * page root: Atlas's own "reduce motion" setting stopped working once a diagram scene opened
 * (the system setting still worked).
 *
 * Mounts the real token provider in jsdom as the app does (its own storage keys), sets the
 * page's settings, then mounts a scene provider inside it with the props the route passes, and
 * reads the page root.
 *
 * Run: node --test scripts/tests/story-scene-providers.test.mjs
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM(
  "<!doctype html><html><body><div id=app></div></body></html>",
  {
    url: "https://atlas.test/",
    pretendToBeVisual: true,
  },
);
const { window } = dom;
window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
});
Object.assign(globalThis, {
  window,
  document: window.document,
  localStorage: window.localStorage,
  HTMLElement: window.HTMLElement,
  IS_REACT_ACT_ENVIRONMENT: true,
});

const load = async (file) =>
  (
    await runnerImport(`${root}${file}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const { sceneThemeProps } = await load("src/story-player/page/scene-theme.ts");
const { createElement: h, act, useEffect, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider, useTheme } = await import("@elabs-ai/components-tokens");

test("a scene's theme provider keeps the page's reduced motion, decoration and density", async () => {
  const html = window.document.documentElement;
  let page;
  let showScene;
  function Page() {
    page = useTheme();
    const [scene, setScene] = useState(false);
    showScene = () => setScene(true);
    return scene ? h(Scene) : null;
  }
  function Scene() {
    const inherited = useTheme();
    return h(ThemeProvider, {
      ...sceneThemeProps(inherited),
      children: h(Mounted),
    });
  }
  let mounted = false;
  function Mounted() {
    useEffect(() => {
      mounted = true;
    }, []);
    return null;
  }

  const app = createRoot(window.document.getElementById("app"));
  await act(async () => {
    app.render(h(ThemeProvider, { defaultTheme: "light", children: h(Page) }));
  });
  await act(async () => {
    page.setMotionPreference("reduced");
    page.setDecoration(4);
    page.setDensity("compact");
  });
  assert.equal(
    html.dataset.motionPref,
    "reduced",
    "the page's own setting is on",
  );
  const before = {
    decoration: html.getAttribute("data-decoration"),
    density: html.getAttribute("data-density"),
  };

  await act(async () => showScene());
  assert.ok(mounted, "the scene provider mounted");
  assert.equal(
    html.dataset.motionPref,
    "reduced",
    "a scene opening keeps Atlas's reduce-motion setting on the page root",
  );
  assert.deepEqual(
    {
      decoration: html.getAttribute("data-decoration"),
      density: html.getAttribute("data-density"),
    },
    before,
    "nor resets decoration or density",
  );
  await act(async () => app.unmount());
  dom.window.close();
});
