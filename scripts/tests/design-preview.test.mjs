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
const { default: DesignPreviewTab, PreviewMissing } =
  await server.ssrLoadModule("/src/reviews/design-preview.tsx");
const { DraftAdvice, SampleRow } = await server.ssrLoadModule(
  "/src/reviews/design-draft-preview.tsx",
);
const { TooltipProvider } = await server.ssrLoadModule(
  "@elabs-ai/components-ui",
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
  chosenSamples: [],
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

test("a draft's preview carries its advice, and of a sample one may not read only the id", () => {
  const { proposalId, ...body } = bodyOf();
  assert.ok(proposalId);
  const draft = {
    ...body,
    documentId: uuid(9),
    advice: {
      ok: false,
      currentVersion: "1.0.0",
      proposedVersion: "1.0.1",
      required: "major",
      suggestedVersion: "2.0.0",
      problems: ["The change needs a major release."],
    },
    maySetSamples: true,
    chosenSamples: [
      { documentId: uuid(1), kind: "doc", title: "Report", readable: true },
      { documentId: uuid(4), readable: false },
    ],
  };
  const valid = managedValidator("DesignDraftPreview");
  assert.ok(valid(draft), JSON.stringify(valid.errors));
  const read = guards.parseDesignDraftPreview(draft);
  assert.deepEqual(read.advice, draft.advice);
  assert.deepEqual(read.chosenSamples, draft.chosenSamples);
  assert.equal(read.maySetSamples, true);
  // The drawings read the same designs and themes as a proposal's.
  assert.deepEqual(read.designs, guards.parseDesignPreview(bodyOf()).designs);
  assert.deepEqual(read.themes, [{ id: ID, theme: effective }]);
  const named = {
    ...draft,
    chosenSamples: [{ documentId: uuid(4), title: "Secret", readable: false }],
  };
  assert.equal(valid(named), false);
  assert.throws(
    () => guards.parseDesignDraftPreview(named),
    /chosenSamples\[0\]/,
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

/** What `element` draws, as a document fragment's root. */
const drawn = (element) =>
  new JSDOM(renderToStaticMarkup(createElement(TooltipProvider, null, element)))
    .window.document.body;

test("a draft's own preview never speaks of a proposal", () => {
  for (const status of ["restricted", "decided", "unreadable", "loading"]) {
    const { textContent } = drawn(
      createElement(PreviewMissing, {
        load: { status },
        words: model.DRAFT_PREVIEW_STATES,
        onRetry: () => {},
      }),
    );
    assert.match(textContent, /draft/i, status);
    assert.doesNotMatch(textContent, /proposal/i, status);
  }
});

const advice = (extra = {}) => ({
  ok: true,
  currentVersion: "1.0.0",
  proposedVersion: "1.1.0",
  required: "minor",
  suggestedVersion: "1.1.0",
  problems: [],
  ...extra,
});

test("the advice names the version a draft needs, and the size of the release", () => {
  const breaking = advice({
    ok: false,
    required: "major",
    suggestedVersion: "2.0.0",
    problems: ["The layout two-column is gone."],
  });
  for (const [given, line] of [
    [advice(), "Version 1.1.0 fits: what changed needs a minor release."],
    [advice({ required: null }), "Version 1.1.0 fits what changed."],
    [
      advice({ currentVersion: null, proposedVersion: "1.0.0" }),
      "Version 1.0.0, the first one.",
    ],
    [breaking, "This draft needs version 2.0.0, a major release."],
    // The version is right and something else stands in the way: the problems say it.
    [advice({ ok: false, problems: ["No title."] }), null],
  ])
    assert.equal(model.adviceLine(given), line);
  const panel = drawn(
    createElement(DraftAdvice, { advice: breaking }),
  ).querySelector('[data-slot="design-draft-advice"]');
  assert.equal(panel.dataset.ok, "false");
  assert.equal(panel.dataset.required, "major");
  assert.deepEqual(
    [...panel.querySelectorAll("li")].map((item) => item.textContent),
    breaking.problems,
  );
});

test("a sample one may not open is listed without its name, and can still be taken off", () => {
  const row = (sample, onRemove) =>
    drawn(
      createElement(SampleRow, { sample, onRemove, disabled: false }),
    ).querySelector('[data-slot="design-sample"]');
  const hidden = row({ documentId: uuid(4), readable: false }, () => {});
  assert.match(hidden.textContent, /Work you cannot open/);
  assert.doesNotMatch(hidden.outerHTML, new RegExp(uuid(4)));
  assert.equal(
    hidden.querySelector("button").getAttribute("aria-label"),
    "Remove Work you cannot open",
  );
  const readable = {
    documentId: uuid(1),
    kind: "doc",
    title: "Report",
    readable: true,
  };
  assert.match(row(readable, () => {}).textContent, /Report/);
  // Only who keeps the set sees a control.
  assert.equal(row(readable, null).querySelector("button"), null);
});

test("counts read right at 1 and 2", () => {
  const { omitted, firstSlides } = model.DESIGN_PREVIEW_LABELS;
  assert.equal(omitted(1), "1 more design is not drawn here.");
  assert.equal(omitted(2), "2 more designs are not drawn here.");
  assert.equal(firstSlides(3, 4), "First 3 of 4 slides");
});
