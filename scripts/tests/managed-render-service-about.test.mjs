// DG-382: the administrator's render service line in Settings, About Atlas.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window ??= {
  location: {
    hash: "#settings",
    pathname: "/",
    search: "",
    origin: "https://x.test",
  },
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }),
  localStorage: globalThis.localStorage,
};
const load = async (path) =>
  (
    await runnerImport(`${root}/${path}`, {
      root,
      configFile: false,
      logLevel: "error",
    })
  ).module;
const about = await load("src/settings/about-tab.tsx");
const guards = await load("src/managed/admin/guards.ts");

test("DG-382: one plain line per render service state, readable without colour", () => {
  const { renderServiceLine, RENDER_SERVICE_LABELS: L } = about;
  assert.equal(
    renderServiceLine({
      configured: true,
      state: "configured",
      reachable: true,
    }),
    "Render service: set up and reachable",
  );
  assert.equal(
    renderServiceLine({
      configured: false,
      state: "not-configured",
      reachable: null,
      reason: "not-configured",
    }),
    "Render service: not set up on this deployment",
  );
  assert.equal(
    renderServiceLine({
      configured: true,
      state: "configured",
      reachable: false,
      reason: "unreachable",
    }),
    "Render service: set up but not reachable",
  );
  for (const state of ["config-invalid", "keys-required"])
    assert.equal(
      renderServiceLine({
        configured: false,
        state,
        reachable: null,
        reason: state,
      }),
      L.incomplete,
    );
  assert.equal(renderServiceLine(null), L.unknown);
  for (const label of Object.values(L))
    assert.match(label, /^Render service: [a-z]/);
});

test("DG-382: the client accepts only the closed status shape", () => {
  const { parseRenderServiceStatus: parse } = guards;
  assert.deepEqual(
    parse({
      configured: false,
      state: "not-configured",
      reachable: null,
      reason: "not-configured",
    }),
    {
      configured: false,
      state: "not-configured",
      reachable: null,
      reason: "not-configured",
    },
  );
  assert.deepEqual(
    parse({ configured: true, state: "configured", reachable: true }),
    {
      configured: true,
      state: "configured",
      reachable: true,
    },
  );
  for (const bad of [
    {
      configured: true,
      state: "configured",
      reachable: true,
      url: "https://render.example",
    },
    { configured: true, state: "up", reachable: true },
    { configured: true, state: "configured", reachable: "yes" },
    {
      configured: true,
      state: "configured",
      reachable: false,
      reason: "cancelled",
    },
    { configured: true, state: "configured" },
  ])
    assert.throws(() => parse(bad), undefined, JSON.stringify(bad));
});

test("DG-382: a non-administrator's About tab has no render service line", () => {
  const release = { version: "1.0.0", builtAt: "2026-11-23T00:00:00.000Z" };
  const markup = (administrator) =>
    renderToStaticMarkup(
      h(about.AboutTab, { release, notes: [], administrator }),
    );
  assert.doesNotMatch(markup(false), /about-render-service|Render service/);
});
