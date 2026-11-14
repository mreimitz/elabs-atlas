import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const server = await ssrTestServer(
  fileURLToPath(new URL("../../", import.meta.url)),
);
after(() => server.close());
const { StoryPresentationSettings } = await server.ssrLoadModule(
  "/src/design/story-presentation-settings.tsx",
);
const { storyModelOf } = await server.ssrLoadModule(
  "/src/design/design-source.ts",
);
const { storyChangeCount } = await server.ssrLoadModule(
  "/src/design/design-model.ts",
);
const base = { master: [], layouts: [] };
const stage = {
  background: {
    kind: "gradient",
    from: "surface-dark",
    to: "surface-dark-deep",
    angle: 135,
  },
  transition: "slide",
};

function render(model, editable) {
  return renderToStaticMarkup(
    createElement(StoryPresentationSettings, {
      model,
      editable,
      variables: {},
      preview: createElement("div", null, "Slide"),
      onBackground: () => {},
      onTransition: () => {},
    }),
  );
}

test("old designs show the default surround and fade without needing a stored stage", () => {
  const markup = render(base, true);
  assert.match(markup, /Surface dark deep/);
  assert.match(markup, /Gentle fade/);
  assert.match(markup, /aria-label="Background colour"/);
  assert.match(markup, /aria-label="Slide transition"/);
  assert.match(markup, /data-story-stage-preview/);
  assert.match(
    markup,
    /background-color:var\(--atlas-brand-surface-dark-deep\)/,
  );
});

test("the preview uses stored gradient colours and the same role variables as the slide", () => {
  const markup = render({ ...base, stage }, true);
  assert.match(markup, /Starting colour/);
  assert.match(markup, /Ending colour/);
  assert.match(
    markup,
    /linear-gradient\(135deg,\s*var\(--atlas-brand-surface-dark\),\s*var\(--atlas-brand-surface-dark-deep\)\)/,
  );
});

test("read-only presentation settings name their values but contain no editing controls", () => {
  const markup = render({ ...base, stage }, false);
  assert.match(markup, /Gradient/);
  assert.match(markup, /Slide transition/);
  assert.doesNotMatch(markup, /role="combobox"|<input|<button/);
});

test("stored presentation settings and existing artwork survive the editor model", () => {
  const model = storyModelOf({
    stage,
    artwork: { wash: { ref: "design/wash-corner" } },
  });
  assert.deepEqual(model.stage, stage);
  assert.deepEqual(model.artwork, { wash: { ref: "design/wash-corner" } });
  const image = {
    ...model,
    stage: {
      background: { kind: "image", artwork: "wash", colour: "surface-dark" },
      transition: "fade",
    },
  };
  assert.match(
    render(image, true),
    /background-image:url\(&quot;\/icons\/design\/wash-corner.svg&quot;\)/,
  );
});

test("presentation changes count toward the draft summary while explicit defaults do not", () => {
  assert.equal(storyChangeCount(base, { ...base, stage }), 2);
  assert.equal(
    storyChangeCount(base, {
      ...base,
      stage: {
        background: { kind: "colour", colour: "surface-dark-deep" },
        transition: "fade",
      },
    }),
    0,
  );
  assert.equal(storyChangeCount({ ...base, stage }, { ...base, stage }), 0);
});
