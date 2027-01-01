/**
 * DG-652: the template asset's preview draws under the theme the template names, so a picture
 * that theme holds (an imported logo, `design/<slug>`) is the theme's own file. Mounted in jsdom;
 * the theme loader is the test's.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, mock, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { act, createElement } from "react";
import { parse, stringify } from "yaml";
import { sampleDesignFile } from "./helpers/presentation-brand.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const server = await ssrTestServer(root);
after(() => server.close());

const { window } = new JSDOM("<!doctype html><body></body>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
globalThis.window = window;
globalThis.document = window.document;
globalThis.AbortController = window.AbortController;
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
globalThis.fetch = async () => ({ ok: false, text: async () => "" });
const { createRoot } = await import("react-dom/client");

const standalone = await server.ssrLoadModule(
  "/src/managed/standalone-theme.tsx",
);
const { default: TemplatePreview } = await server.ssrLoadModule(
  "/src/managed/template-preview.tsx",
);

/** A theme holding one picture, the file named by `digit` repeated. */
const themeWith = (name, digit) => ({
  theme: name,
  artwork: {
    "original-layer": { image: `sha256:${digit.repeat(64)}` },
  },
});
const pictureOf = (digit) =>
  `/api/v1/theme-artwork?image=sha256%3A${digit.repeat(64)}`;

async function templateText(theme) {
  const manifest = parse(await readFile(sampleDesignFile(), "utf8"));
  manifest.theme = theme;
  manifest.artwork["source-layer"] = {
    ref: "design/original-layer",
    anchor: "full",
    flip: false,
  };
  manifest.layouts["title-content"].artwork = ["source-layer"];
  return stringify(manifest);
}

const editing = await server.ssrLoadModule(
  "/src/managed/editing/use-managed-editing.ts",
);
const { TemplatePreviewContext, DocumentPreview } = await server.ssrLoadModule(
  "/src/managed/markdown-document-workspace.tsx",
);

/** The preview mounted; each theme read answers when the test says so, or never. */
async function mounted(run) {
  const asked = [];
  const answers = new Map();
  standalone.replaceStandaloneThemeResolver((_client, names) => {
    asked.push(names);
    return new Promise((done) => answers.set(names.theme, done));
  });
  const host = document.createElement("div");
  document.body.append(host);
  const reactRoot = createRoot(host);
  const settle = () =>
    act(async () => new Promise((done) => setImmediate(done)));
  try {
    await run({
      asked,
      async show(theme) {
        const text = await templateText(theme);
        await act(async () =>
          reactRoot.render(createElement(TemplatePreview, { text })),
        );
        await settle();
      },
      async open(path, theme) {
        const text = await templateText(theme);
        await act(async () => {
          editing.markdownTextStore.set({ text, path });
          reactRoot.render(
            createElement(
              TemplatePreviewContext.Provider,
              { value: true },
              createElement(DocumentPreview),
            ),
          );
        });
        // The pane loads the preview lazily.
        for (let turn = 0; turn < 500 && !answers.has(theme); turn++)
          await act(async () => new Promise((done) => setTimeout(done, 10)));
        assert.ok(answers.has(theme), `${theme} was read`);
      },
      async answer(name, digit) {
        await act(async () => answers.get(name)(themeWith(name, digit)));
        await settle();
      },
      drawn: () =>
        host
          .querySelector('[data-slot="template-preview-frame"]')
          ?.getAttribute("srcdoc") ?? null,
    });
  } finally {
    act(() => reactRoot.unmount());
    host.remove();
    standalone.replaceStandaloneThemeResolver(null);
  }
}

test("the preview draws a picture of the theme its template names", async () => {
  await mounted(async ({ asked, show, answer, drawn }) => {
    await show("imported-deck");
    await answer("imported-deck", "a");
    assert.ok(drawn(), "the preview is drawn");
    assert.ok(
      drawn().includes(pictureOf("a")),
      "the theme's own picture is drawn",
    );
    assert.deepEqual(asked, [{ theme: "imported-deck" }]);
  });
});

test("a theme read that does not settle holds the preview for 3 s, no longer", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await mounted(async ({ show, answer, drawn }) => {
      await show("slow-theme");
      await act(async () => mock.timers.tick(2_999));
      assert.equal(drawn(), null, "still waiting");
      await act(async () => mock.timers.tick(1));
      assert.ok(drawn(), "drawn without the theme");
      assert.ok(!drawn().includes(pictureOf("b")));
      await answer("slow-theme", "b");
      assert.ok(drawn().includes(pictureOf("b")), "the late theme is used");
    });
  } finally {
    mock.timers.reset();
  }
});

test("a changed theme name keeps the page drawn, and an earlier name's theme never wins", async () => {
  await mounted(async ({ show, answer, drawn }) => {
    await show("first-theme");
    await answer("first-theme", "c");
    await show("second-theme");
    assert.ok(drawn()?.includes(pictureOf("c")), "the page stays drawn");
    await show("third-theme");
    await answer("third-theme", "e");
    assert.ok(drawn().includes(pictureOf("e")), "the new theme is drawn");
    await answer("second-theme", "d");
    assert.ok(drawn().includes(pictureOf("e")), "not the earlier name's");
  });
});

test("another template opened in the same place is never drawn with the first one's theme", async () => {
  // The loader keeps a theme once read, so these names are this case's own.
  const before = editing.markdownTextStore.get();
  try {
    await mounted(async ({ open, answer, drawn }) => {
      await open("managed/first", "one-template-theme");
      await answer("one-template-theme", "c");
      assert.ok(drawn().includes(pictureOf("c")));
      await open("managed/second", "other-template-theme");
      assert.equal(drawn(), null, "waits for its own theme");
      await answer("other-template-theme", "d");
      assert.ok(drawn().includes(pictureOf("d")));
    });
  } finally {
    editing.markdownTextStore.set(before);
  }
});
