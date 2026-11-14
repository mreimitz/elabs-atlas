import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, after } from "node:test";
import { loadStudio } from "./helpers/story-studio-dom.mjs";
const { studio, close } = await loadStudio();
after(close);
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ThemeProvider } = await import("@elabs-ai/components-tokens");
const { StudioMap, studioActions, readStudio } = studio;

test("an expanded presenter section exposes a named native navigation button without editor controls", async () => {
  const text = readFileSync(
    new URL(
      "../../tests/fixtures/story-ops/section-create.after.md",
      import.meta.url,
    ),
    "utf8",
  );
  const model = readStudio(text);
  const section = model.story.sections.find((s) => s.kind === "owned");
  assert.ok(section);
  const path = "present-map-keyboard";
  studioActions.setCollapsed(path, section.id, false);
  const visits = [];
  let writes = 0;
  const context = {
    path,
    text,
    model,
    editable: false,
    selection: null,
    apply: () => {
      writes++;
      return false;
    },
    propose: () => {
      writes++;
      return false;
    },
    select: () => {},
    open: () => {},
    announce: () => {},
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        h(
          ThemeProvider,
          { storageKey: null },
          h(StudioMap, {
            path,
            context,
            extensions: {},
            readOnly: true,
            onNavigate: (id) => visits.push(id),
          }),
        ),
      ),
    );
    const button = host.querySelector('[data-slot="studio-section-navigate"]');
    assert.ok(
      button,
      "the expanded section has a keyboard-operable navigation action",
    );
    assert.equal(button.tagName, "BUTTON");
    assert.equal(
      button.getAttribute("aria-label"),
      `Go to section: ${section.title}`,
    );
    await act(async () => button.click());
    assert.deepEqual(visits, [section.id]);
    assert.equal(
      host.querySelector(
        '[data-slot="studio-section-rename"], [data-slot="studio-card-add-after"]',
      ),
      null,
    );
    assert.equal(writes, 0);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    studioActions.forget(path);
  }
});

test("read-only map keeps the shared slide schematic visible when a thumbnail returns no picture", async () => {
  const text =
    "---\nkind: story\n---\n--- {#a}\n# A meaningful visual\n\nA useful summary\n";
  const model = readStudio(text);
  const path = "present-map-fallback";
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        h(
          ThemeProvider,
          { storageKey: null },
          h(StudioMap, {
            path,
            readOnly: true,
            context: {
              path,
              model,
              text: "",
              editable: false,
              selection: null,
              apply: () => false,
              propose: () => false,
              select: () => {},
              open: () => {},
              announce: () => {},
            },
            parsedSlides: studio.parsePresentation(text).slides,
            extensions: {
              sceneThumbnail: () => h("span", { "data-thumbnail": "failed" }),
            },
          }),
        ),
      ),
    );
    const preview = host.querySelector('[data-slot="studio-card-preview"]');
    assert.ok(preview.querySelector('[data-thumbnail="failed"]'));
    assert.equal(
      preview.querySelector('[data-slot="studio-schematic-title"]')
        ?.textContent,
      "A meaningful visual",
    );
    assert.match(preview.textContent, /A useful summary/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    studioActions.forget(path);
  }
});
