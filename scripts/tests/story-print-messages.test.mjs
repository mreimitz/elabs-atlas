/**
 * The print page's two failure texts (design review 2026-11-07): a slide that cannot be drawn is
 * named by its number and title, never by its internal key, and a lost access (403 or 404) says
 * Atlas's own restricted wording, never the server's message. Pure texts, no browser.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root, {
  plugins: [
    {
      name: "no-css",
      enforce: "pre",
      resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : null),
      load: (id) => (id === "\0no-css" ? "export default {}" : null),
    },
  ],
});
after(() => server.close());
const print = await server.ssrLoadModule(
  `${root}src/story-player/print/story-print.tsx`,
);
const link = await server.ssrLoadModule(
  `${root}src/managed/publication-link.ts`,
);

test("a slide that cannot be drawn is named by its number and title, with no id", () => {
  const text = print.STORY_PRINT_LABELS.slideFailed(4, "Legal notice");
  assert.equal(text, "Slide 4 · Legal notice could not be drawn.");
  assert.doesNotMatch(text, /\bs-[a-z]/);
  assert.equal(
    print.STORY_PRINT_LABELS.slideFailed(2, ""),
    "Slide 2 could not be drawn.",
  );
});

test("a lost access prints Atlas's restricted wording, not the server's message", () => {
  const forbidden = Object.assign(new Error("policy 7f3a denied role editor"), {
    status: 403,
  });
  const gone = Object.assign(new Error("document d-123 not found"), {
    status: 404,
  });
  assert.equal(
    print.accessLostDetail(forbidden),
    link.PUBLICATION_LINK_LABELS.deniedDetail,
  );
  assert.equal(
    print.accessLostDetail(gone),
    link.PUBLICATION_LINK_LABELS.missingDetail,
  );
  // Any other failure keeps its own handling.
  assert.equal(print.accessLostDetail(new Error("boom")), null);
  assert.equal(
    print.accessLostDetail(Object.assign(new Error("x"), { status: 500 })),
    null,
  );
});
