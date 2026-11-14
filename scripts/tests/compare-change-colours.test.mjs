/**
 * Rescore 1 (design critic, 2026-11-07): the template compare and the structured tab follow the
 * compare's colours and the brand's link button. Owner decision 2026-11-07: added green
 * (success), changed amber (warning), removed red (destructive), in every version compare; the
 * template compare drew "Changed" grey (`secondary`) inside a green (`primary`) frame. The
 * structured tab's "show all" was a hand-styled underline button; it is the brand
 * `Button variant="link"`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = fileURLToPath(new URL("../../", import.meta.url));
const css = {
  name: "no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
  load: (id) => (id === "\0no-css" ? "export default {}" : null),
};
// The compare's module graph reads the page's storage and location when it loads.
const storage = new Map();
globalThis.localStorage ??= {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: (key) => storage.delete(key),
};
globalThis.window ??= {
  location: { hash: "#home", pathname: "/", search: "", origin: "http://x" },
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
    await runnerImport(`${root}${path}`, {
      root,
      configFile: false,
      logLevel: "error",
      plugins: [css],
    })
  ).module;
const { createElement: h } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");

test("template compare: Changed is an amber badge in an amber frame; added green, removed red", async () => {
  const { ChangeBadge, SLIDE_ROW_CLASS } = await load(
    "src/history/compare/template-compare.tsx",
  );
  const badge = (change) => renderToStaticMarkup(h(ChangeBadge, { change }));
  assert.match(badge("changed"), /bg-warning/, "changed badge is amber");
  assert.doesNotMatch(badge("changed"), /bg-secondary/);
  assert.match(badge("added"), /bg-success/, "added badge is green");
  assert.match(badge("removed"), /bg-destructive/, "removed badge is red");
  assert.equal(badge("unchanged"), "", "an unchanged slide has no badge");
  assert.match(SLIDE_ROW_CLASS, /data-\[change=changed\]:border-warning/);
  assert.doesNotMatch(
    SLIDE_ROW_CLASS,
    /data-\[change=changed\]:border-primary/,
  );
  assert.match(SLIDE_ROW_CLASS, /data-\[change=added\]:border-success/);
  assert.match(SLIDE_ROW_CLASS, /data-\[change=removed\]:border-destructive/);
});

test("structured tab: the filter's show-all is the brand link button", async () => {
  const { StructuredTab, STRUCTURED_LABELS } = await load(
    "src/history/compare/structured-tab.tsx",
  );
  const html = renderToStaticMarkup(
    h(StructuredTab, {
      structured: [],
      filter: "added",
      onFilter() {},
      available: true,
      truncated: false,
      current: -1,
    }),
  );
  const tag = new RegExp(
    '<button[^>]*data-slot="compare-structured-all"[^>]*>([^<]*)</button>',
  );
  const all = html.match(tag);
  assert.ok(all, "the show-all control is a button with its slot");
  assert.equal(all[1], STRUCTURED_LABELS.all);
  assert.match(all[0], /text-link/, "the brand link variant's ink");
  assert.match(all[0], /underline-offset-4/);
});
