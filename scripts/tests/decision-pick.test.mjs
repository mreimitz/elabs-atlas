/**
 * DG-327 — a decision block with nothing to decide settles. The picked choice's effect used to
 * set a fresh `{ item, value }` on every run when no choice was offered (an author's own
 * proposal, a closed folder publication), and the block rebuilds its choices on every render,
 * so React looped ("Maximum update depth exceeded") and the Reviews modal never settled (the
 * design review harness's 17 failures). A closed folder publication offers no choice at all,
 * so its block is the cheapest way to reach the hook.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
const { window } = dom;
for (const key of Object.getOwnPropertyNames(window)) {
  if (key in globalThis) continue;
  try {
    globalThis[key] = window[key];
  } catch {
    // A read-only global Node already owns.
  }
}
globalThis.window = window;
globalThis.document = window.document;
globalThis.HTMLElement = window.HTMLElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.getComputedStyle = window.getComputedStyle.bind(window);
// Outside act(): act() would flush a looping effect forever, while the scheduler yields between
// commits as a browser does, so a loop shows as React's warning and the test still ends.
globalThis.IS_REACT_ACT_ENVIRONMENT = false;

const { runnerImport } = await import("vite");
const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");

const root = fileURLToPath(new URL("../../", import.meta.url));
const { FolderDecisionBlock } = (
  await runnerImport(`${root}src/reviews/decision-block.tsx`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

test("a decision block with no choice to offer settles without an update loop", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  const logged = [];
  const error = console.error;
  console.error = (...args) => {
    logged.push(args.map(String).join(" "));
  };
  let drawn;
  try {
    tree.render(
      h(FolderDecisionBlock, {
        // Approved already: nobody has a decision left on it.
        publication: {
          id: "11111111-1111-4111-8111-111111111111",
          status: "approved",
          requesterId: "22222222-2222-4222-8222-222222222222",
        },
        etag: '"1"',
        subjectId: "33333333-3333-4333-8333-333333333333",
        onDone: () => {},
        onStale: () => {},
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    drawn = host.innerHTML;
  } finally {
    tree.unmount();
    console.error = error;
  }
  const loops = logged.filter((line) => /maximum update depth/i.test(line));
  assert.equal(loops.length, 0, loops[0]);
  assert.equal(drawn, "", "nothing to decide draws nothing");
});
