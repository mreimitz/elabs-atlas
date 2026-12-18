/**
 * DG-552: what the Preview tab of a design proposal decides, without a browser: the client's
 * parsing of the answer, what each refusal says, and its words. The drawings themselves:
 * scripts/tests/design-review-browser.mjs ("preview: …") and the walk's `designReviewWalk`.
 */
import "../register-css-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { emitThemeRoot } from "../../src/spec/theme-css.mjs";
import {
  SHIPPED_BASE,
  mergeThemeLayers,
} from "../../src/spec/theme-resolution.mjs";
import { managedValidator } from "./helpers/managed-ui-fixtures.mjs";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  pretendToBeVisual: true,
  url: "http://localhost/",
});
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const server = await ssrTestServer(root);
after(() => server.close());
const guards = await server.ssrLoadModule("/src/managed/guards.ts");
const model = await server.ssrLoadModule("/src/reviews/design-impact-model.ts");
const { default: DesignPreviewTab } = await server.ssrLoadModule(
  "/src/reviews/design-preview.tsx",
);

const uuid = (n) =>
  `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const ID = "a".repeat(16);
const effective = mergeThemeLayers([], SHIPPED_BASE, {
  name: "autumn",
  version: "1.1.0",
});
const envelope = {
  theme: { name: "autumn", version: "1.1.0", publicationId: null },
  design: null,
  package: null,
  chain: [],
  problems: [],
  defaults: [],
  effective,
  root: emitThemeRoot(effective),
};
const sample = (n, extra = {}) => ({
  kind: "story",
  documentId: uuid(0x100 + n),
  title: `Story ${n}`,
  publicationId: uuid(0x200 + n),
  revisionId: uuid(0x300 + n),
  follows: true,
  ...extra,
});
const design = (extra = {}) => ({
  kind: "story-template",
  name: "autumn",
  documentId: uuid(3),
  change: "changed",
  version: "1.1.0",
  previousVersion: "1.0.0",
  manifest: { title: "Autumn" },
  theme: ID,
  contract: null,
  samples: [sample(1), sample(2, { publicationId: null, follows: false })],
  ...extra,
});
const bodyOf = (extra = {}) => ({
  proposalId: uuid(2),
  package: null,
  designs: [design()],
  themes: [{ id: ID, theme: envelope }],
  omitted: 0,
  ...extra,
});
const validate = managedValidator("DesignPreview");
const parsed = (body) => {
  assert.ok(validate(body), JSON.stringify(validate.errors));
  return guards.parseDesignPreview(body);
};

test("the answer reads as the contract states it, its themes as the drawings take them", () => {
  const preview = parsed(
    bodyOf({
      package: {
        name: "autumn",
        version: "2.0.0",
        previousVersion: "1.4.0",
        step: "major",
      },
      omitted: 2,
    }),
  );
  // The answer wraps the theme in how it was resolved; the drawings read the theme itself.
  assert.deepEqual(preview.themes, [{ id: ID, theme: effective }]);
  assert.equal(preview.package.step, "major");
  assert.equal(preview.omitted, 2);
  assert.deepEqual(
    preview.designs[0].samples.map((one) => [one.publicationId, one.follows]),
    [
      [uuid(0x201), true],
      [null, false],
    ],
  );
});

test("a new package has no version before this one and no step", () => {
  const preview = parsed(
    bodyOf({
      package: {
        name: "autumn",
        version: "1.0.0",
        previousVersion: null,
        step: null,
      },
      designs: [design({ change: "added", previousVersion: null })],
    }),
  );
  assert.equal(preview.package.previousVersion, null);
  assert.equal(preview.package.step, null);
  assert.equal(preview.designs[0].change, "added");
});

test("a design drawn in a theme the answer does not hold is refused, never drawn in another", () => {
  assert.throws(
    () =>
      guards.parseDesignPreview(
        bodyOf({ designs: [design({ theme: "b".repeat(16) })] }),
      ),
    /designs\[0\]\.theme/,
  );
});

const SAYS = {
  restricted: ["You cannot see this preview", false],
  decided: ["This proposal has been decided", false],
  unreadable: ["design text cannot be read", false],
  capacity: ["too much to draw right now", true],
  failed: ["The preview did not load", true],
};
for (const [status, [words, retry]] of Object.entries(SAYS))
  test(`${status}: the tab says why, and ${retry ? "offers" : "does not offer"} another try`, () => {
    const load =
      status === "failed" ? { status, message: "No answer." } : { status };
    const markup = renderToStaticMarkup(
      createElement(DesignPreviewTab, { load, onRetry: () => {} }),
    );
    const panel = new JSDOM(markup).window.document.querySelector(
      `[data-slot="design-preview-${status}"]`,
    );
    assert.ok(panel, `the panel names its state: ${markup.slice(0, 200)}`);
    assert.match(panel.textContent.replaceAll("’", "'"), new RegExp(words));
    assert.equal(panel.querySelectorAll("button").length, retry ? 1 : 0);
    if (status === "failed") assert.match(panel.textContent, /No answer\./);
  });

test("counts read right at 1 and 2", () => {
  const { omitted, firstSlides } = model.DESIGN_PREVIEW_LABELS;
  assert.equal(omitted(1), "1 more design is not drawn here.");
  assert.equal(omitted(2), "2 more designs are not drawn here.");
  assert.equal(firstSlides(3, 4), "First 3 of 4 slides");
});
