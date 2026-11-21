/**
 * DG-365 (D6): the undo history is shared by Story, Slides and Source, so a step made in another
 * view leaves the studio's own stack as it was. The shared-section removal's message must still
 * not take that step back: its Undo says nothing was undone and leaves the text as it is.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, beforeEach, test } from "node:test";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "story-studio-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0story-studio-css" : null),
  load: (id) => (id === "\0story-studio-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());
const studio = await server.ssrLoadModule(
  "/scripts/tests/helpers/story-studio-entry.ts",
);
const { sectionStudio, SECTION_STUDIO_LABELS } = await server.ssrLoadModule(
  "/src/story-studio/section-studio.tsx",
);
const { scenePanel } = await server.ssrLoadModule(
  "/src/story-studio/scene-panel.tsx",
);
const { StoryStudio, studioActions, toast, Toaster } = studio;
const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const P = "/stories/studio-section-undo";
const HOST = readFileSync(
  new URL(
    "../../tests/fixtures/stories/edits/section-recover-host.md",
    import.meta.url,
  ),
  "utf8",
);

let mounted = null;
beforeEach(async () => {
  if (mounted) {
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    mounted = null;
  }
  studioActions.reset();
});

const frame = () =>
  act(async () => new Promise((done) => requestAnimationFrame(done)));
const toastsSaying = (text) =>
  [...document.querySelectorAll("[data-sonner-toast]")].filter((el) =>
    el.textContent.includes(text),
  );

/** A library whose every source was withdrawn: the instance offers its recovery choices. */
const library = {
  findSections: async () => ({ entries: [], more: false }),
  sourceOf: () => ({ state: "unavailable" }),
  sourceHref: () => "#",
  readSource: async () => ({ text: "" }),
};

test("a shared section's removal message: its Undo after another view changed the text says nothing was undone and changes nothing", async () => {
  const toasterHost = document.createElement("div");
  document.body.append(toasterHost);
  const toasterRoot = createRoot(toasterHost);
  const theme = (child) =>
    h(ThemeProvider, { storageKey: null, motionStorageKey: null }, child);
  await act(async () => toasterRoot.render(theme(h(Toaster))));
  try {
    const page = { text: HOST, writes: [] };
    function Host() {
      const [current, setText] = useState(HOST);
      page.text = current;
      page.set = setText;
      return h(StoryStudio, {
        path: P,
        text: current,
        onSourceEdit: (next) => {
          page.writes.push(next);
          setText(next);
        },
        editable: true,
        phone: false,
        extensions: sectionStudio({ library, scene: scenePanel() }),
      });
    }
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(theme(h(Host))));
    mounted = { root, host };

    await act(async () => studioActions.select(P, "in-gov", true));
    await frame();
    const open = host.querySelector('[data-slot="studio-panel-toggle"]');
    if (open && !host.querySelector('[data-slot="section-recover-remove"]'))
      await act(async () =>
        open.dispatchEvent(new MouseEvent("click", { bubbles: true })),
      );
    const remove = host.querySelector('[data-slot="section-recover-remove"]');
    assert.ok(remove, "the recovery choices are offered");
    await act(async () =>
      remove.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
    await frame();
    assert.equal(page.writes.length, 1, "the removal is written once");
    const [message] = toastsSaying(SECTION_STUDIO_LABELS.removedTitle);
    assert.ok(message, "the removal's message stands");
    // A step made outside the studio: the text changes, the studio's own stack does not.
    const outside = `${page.text}\n`;
    await act(async () => page.set(outside));
    await frame();
    const action = message.querySelector("button");
    assert.equal(action?.textContent, SECTION_STUDIO_LABELS.undo);
    await act(async () =>
      action.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      ),
    );
    await frame();
    await frame();
    assert.ok(
      toastsSaying(SECTION_STUDIO_LABELS.undoGone).length,
      "the message says nothing was undone",
    );
    assert.equal(page.text, outside, "the text is the other view's, unchanged");
    assert.equal(page.writes.length, 1, "nothing more was written");
  } finally {
    await act(async () => toast.dismiss());
    await act(async () => toasterRoot.unmount());
    toasterHost.remove();
  }
});
