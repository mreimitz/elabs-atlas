import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";
const root = fileURLToPath(new URL("../../", import.meta.url));
// DG-283: captions draw the link layer in Atlas; the entry hands it in as the hosted app does.
const server = await ssrTestServer(root);
after(() => server.close());
const { StoryMarkdown, setManagedRoutes } = await server.ssrLoadModule(
  `${root}scripts/tests/helpers/link-surfaces-entry.ts`,
);
// A hosted session: `#m/…` routes exist (the session gate sets this before the app mounts).
setManagedRoutes(true);
const render = (text) =>
  renderToStaticMarkup(createElement(StoryMarkdown, { text }));
test("caption prose formats emphasis, code and paragraphs", () => {
  const html = render(
    "The **gateway** dials *out*.\n\nUse `<tenant>` and __bold__ or _italics_.",
  );
  assert(html.includes("<strong>gateway</strong>"));
  assert(html.includes("<em>out</em>"));
  assert(html.includes("&lt;tenant&gt;</code>"));
  assert.equal((html.match(/<p /g) ?? []).length, 2);
});
test("only safe links render as links", () => {
  const html = render(
    "[Docs](https://example.com) [Mail](mailto:a@example.com) [Bad](javascript:alert) [Encoded](java&#115;cript:alert) [Local](#steps)",
  );
  assert.equal((html.match(/<a /g) ?? []).length, 2);
  assert(html.includes('rel="noopener noreferrer"'));
  assert(!html.includes('href="javascript:'));
  assert(html.includes("[Local](#steps)"));
});
test("DG-283: an Atlas hash route in a caption is a link that stays in the window", () => {
  // Before DG-283 every hash stayed text; an Atlas route now opens its Atlas tab (owner
  // decision 2026-10-31: story captions follow the link rule). An in-page anchor stays text.
  const html = render(
    "[Home](#home) [Doc](#m/doc/00000000-0000-4000-8000-000000000001) [Anchor](#steps)",
  );
  assert.equal((html.match(/<a /g) ?? []).length, 2);
  assert(html.includes('href="#home"'));
  assert(html.includes('href="#m/doc/00000000-0000-4000-8000-000000000001"'));
  assert(!/href="#(home|m\/doc[^"]*)"[^>]*target=/.test(html));
  assert(html.includes("[Anchor](#steps)"));
});
test("HTML and images stay inert text without media or network elements", () => {
  const html = render(
    '<img src="https://example.com/pixel" onerror="alert(1)"> ![tracker](https://example.com/pixel) <script>alert(1)</script>',
  );
  assert(!/<(?:img|script|iframe|video|audio)\b/.test(html));
  assert(!html.includes("<a "));
  assert(html.includes("&lt;script&gt;"));
  assert(html.includes("![tracker]"));
});
