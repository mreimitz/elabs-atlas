/**
 * Submitting a story with an unfinished slide (owner decision 2026-11-09): the submit dialog names
 * the slides, says it can be reviewed but not approved until filled, and the action reads "Submit
 * anyway". No warning without an unfinished slide; another kind never has one. The dialog itself
 * is walked in the hosted proof (storyStudioWireWalk). A refused save's `problems` reach the client.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "no-css",
  enforce: "pre",
  load(id) {
    if (id.split("?")[0].endsWith(".css")) return "";
  },
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());

const {
  SubmitProposalDialog,
  UNFINISHED_SUBMIT_LABELS,
  UnfinishedSubmitWarning,
  unfinishedOfHead,
} = await server.ssrLoadModule("/src/managed/proposals.tsx");
const { GateSessionProvider } = await server.ssrLoadModule(
  "/src/shell/sign-in-screen.tsx",
);
const { parseErrorBody } = await server.ssrLoadModule("/src/managed/guards.ts");

const SENTENCE = "Stop 2, “Pricing”: the content area is empty.";
const finding = (message, severity = "warning", code = "L-003") => ({
  stage: "structure",
  code,
  severity,
  path: "",
  message,
});

test("a story's unfinished slides, and only those", () => {
  const head = {
    diagnostics: [
      finding(SENTENCE),
      finding("Not unfinished: an approval's error.", "error"),
      finding("Another warning.", "warning", "L-200"),
    ],
  };
  assert.deepEqual(unfinishedOfHead({ kind: "story" }, head), [SENTENCE]);
  assert.deepEqual(unfinishedOfHead({ kind: "doc" }, head), []);
  assert.deepEqual(
    unfinishedOfHead({ kind: "story" }, { diagnostics: [] }),
    [],
  );
});

test("the warning names each slide and the way on, and is nothing without one", () => {
  const render = (sentences) =>
    renderToStaticMarkup(createElement(UnfinishedSubmitWarning, { sentences }));
  assert.equal(render([]), "");
  const one = render([SENTENCE]);
  assert.match(one, /One stop is not filled yet/);
  assert.ok(one.includes(SENTENCE));
  assert.match(one, /text-warning-text/, "its triangle stands at 3:1 (P5)");
  assert.ok(one.includes(UNFINISHED_SUBMIT_LABELS.why));
  assert.match(
    UNFINISHED_SUBMIT_LABELS.why,
    /reviewed, but not approved until filled/,
  );
  assert.equal(UNFINISHED_SUBMIT_LABELS.action, "Submit anyway");
  const many = render(
    Array.from({ length: 7 }, (_, i) => `Stop ${i + 1}: empty.`),
  );
  assert.match(many, /7 stops are not filled yet/);
  assert.match(many, /And 2 more\./);
  assert.ok(!many.includes("Stop 6: empty."));
});

/** The real dialog, opened on a story's head. */
async function openDialog(diagnostics, session = null) {
  const host = document.createElement("div");
  document.body.append(host);
  const tree = createRoot(host);
  await act(async () =>
    tree.render(
      createElement(
        GateSessionProvider,
        { value: session },
        createElement(SubmitProposalDialog, {
          open: true,
          onOpenChange() {},
          document: {
            id: "11111111-1111-4111-8111-111111111111",
            kind: "story",
            title: "A story",
            folderId: "33333333-3333-4333-8333-333333333333",
            ownerId: "someone-else",
            owner: { id: "someone-else", displayName: "Someone Else" },
          },
          head: {
            id: "22222222-2222-4222-8222-222222222222",
            diagnostics,
            createdAt: "2026-11-09T10:00:00Z",
            actorId: "someone-else",
          },
        }),
      ),
    ),
  );
  const shell = document.querySelector('[data-slot="managed-submit"]');
  return {
    shell,
    close: () => act(async () => tree.unmount()).then(() => host.remove()),
  };
}

test("the submit dialog warns and reads Submit anyway only when a slide is unfinished", async () => {
  const warned = await openDialog([finding(SENTENCE)]);
  const warning = warned.shell.querySelector(
    '[data-slot="managed-submit-unfinished"]',
  );
  assert.ok(warning, "the dialog holds the warning");
  assert.ok(warning.textContent.includes(SENTENCE));
  assert.ok(
    warned.shell
      .querySelector('button[type="submit"]')
      .textContent.includes(UNFINISHED_SUBMIT_LABELS.action),
  );
  await warned.close();
  const clean = await openDialog([]);
  assert.equal(
    clean.shell.querySelector('[data-slot="managed-submit-unfinished"]'),
    null,
  );
  assert.ok(
    !clean.shell
      .querySelector('button[type="submit"]')
      .textContent.includes(UNFINISHED_SUBMIT_LABELS.action),
  );
  await clean.close();
});

test("someone who could approve their own change still sends an unfinished story to a review", async () => {
  const owner = { version: 2, subject: { id: "someone-else" } };
  const clean = await openDialog([], owner);
  assert.ok(clean.shell.textContent.includes("Publish now"));
  await clean.close();
  const warned = await openDialog([finding(SENTENCE)], owner);
  assert.ok(!warned.shell.textContent.includes("Publish now"));
  assert.ok(warned.shell.textContent.includes("Suggest changes"));
  await warned.close();
});

test("a refused save's problems reach the client, with the slide to open", () => {
  const body = parseErrorBody({
    error: "This change was not saved: Stop 2: empty.",
    code: "validation-failed",
    requestId: "req-1",
    problems: [
      { message: "Stop 2: empty.", sceneId: "s-new", line: 12 },
      { message: "Front matter: broken.", sceneId: null, line: null },
    ],
  });
  assert.deepEqual(body.problems, [
    { message: "Stop 2: empty.", sceneId: "s-new", line: 12 },
    { message: "Front matter: broken.", sceneId: null, line: null },
  ]);
  assert.equal(
    parseErrorBody({ error: "No.", code: "conflict", requestId: "req-2" })
      .problems,
    undefined,
  );
});
