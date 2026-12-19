/**
 * DG-294 "Used by": an owned section selected in the Scene tab lists the stories that use it, as
 * the library answers for this person (each with how often and the exits it leaves at; the
 * stories they cannot open counted, never named). A library that answers null (a reader) or has
 * no `usedBy` (the harness) shows nothing, and a section no story uses shows nothing either.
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
const { StoryStudio, studioActions } = studio;
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");

const P = "/stories/studio-used-by";
const TEXT = readFileSync(
  new URL("../../tests/fixtures/stories/edits/base.md", import.meta.url),
  "utf8",
);
const SECTION = "se-core";
const CONSUMER = "33333333-3333-4333-8333-333333333333";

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

function libraryWith(usedBy) {
  return {
    findSections: async () => ({ sections: [], cut: null }),
    sourceOf: () => ({ state: "unavailable" }),
    sourceHref: () => "#",
    readSource: async () => ({ text: "" }),
    ...(usedBy ? { usedBy } : {}),
  };
}

/** Mounts the studio over `library`, selects the owned section and answers its panel. */
async function panelWith(library) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  mounted = { root, host };
  await act(async () =>
    root.render(
      h(
        ThemeProvider,
        { storageKey: null, motionStorageKey: null },
        h(StoryStudio, {
          path: P,
          text: TEXT,
          onSourceEdit: () => {},
          editable: true,
          phone: false,
          extensions: sectionStudio({ library, scene: scenePanel() }),
        }),
      ),
    ),
  );
  await act(async () => studioActions.select(P, SECTION, true));
  await frame();
  const open = host.querySelector('[data-slot="studio-panel-toggle"]');
  if (open && !host.querySelector('[data-slot="section-interface"]'))
    await act(async () =>
      open.dispatchEvent(new MouseEvent("click", { bubbles: true })),
    );
  await frame();
  await frame();
  return host;
}

test("an owned section lists the stories using it, how often, where they leave, and counts the rest", async () => {
  const asked = [];
  const host = await panelWith(
    libraryWith(async (sectionId) => {
      asked.push(sectionId);
      return {
        consumers: [
          {
            documentId: CONSUMER,
            title: "Pitch A",
            href: `#m/doc/${CONSUMER}`,
            instanceCount: 2,
            exits: ["deep-dive", "done"],
          },
        ],
        unreadable: 1,
        capped: false,
      };
    }),
  );
  assert.ok(asked.includes(SECTION), "the selected section is asked about");
  const list = host.querySelector('[data-slot="section-used-by"]');
  assert.ok(list, "Used by is shown");
  const link = list.querySelector(`a[href="#m/doc/${CONSUMER}"]`);
  assert.equal(link?.textContent, "Pitch A");
  assert.match(list.textContent, /2 times, leaves at Deep dive, Done/);
  assert.match(
    list.textContent,
    new RegExp(SECTION_STUDIO_LABELS.usedUnreadable(1)),
  );
  assert.doesNotMatch(list.textContent, /More stories use it/);
});

test("a reader, a library without Used by, and an unused section show nothing", async () => {
  for (const usedBy of [
    async () => null,
    undefined,
    async () => ({ consumers: [], unreadable: 0, capped: false }),
  ]) {
    const host = await panelWith(libraryWith(usedBy));
    assert.ok(
      host.querySelector('[data-slot="section-interface"]') ||
        host.textContent.includes("The core"),
      "the section's panel is open",
    );
    assert.equal(host.querySelector('[data-slot="section-used-by"]'), null);
    await act(async () => mounted.root.unmount());
    mounted.host.remove();
    mounted = null;
    studioActions.reset();
  }
});

test("a failed read says so instead of showing an empty list", async () => {
  const host = await panelWith(
    libraryWith(async () => {
      throw new Error("down");
    }),
  );
  const line = host.querySelector('[data-slot="section-used-by"]');
  assert.equal(line?.textContent, SECTION_STUDIO_LABELS.usedFailed);
});
