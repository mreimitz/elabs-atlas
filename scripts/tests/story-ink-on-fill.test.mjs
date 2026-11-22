// DG-419 (RS-36 contract B6): an ink class written on an element that also carries a fill (or
// on an element below one) wins over the ink the fill implies, in the stylesheet the slide is
// drawn with and in the validator's contrast check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { templateVocabulary } from "../../server/managed/story-template.mjs";
import { presentationStylesheet } from "../../server/managed/story-render.mjs";
import { contractFromManifest } from "../../server/managed/story-template.mjs";
import { compilePresentation } from "../../server/managed/story-compile.mjs";
import { sampleDesign } from "./helpers/presentation-brand.mjs";

const manifest = await sampleDesign();

/**
 * The rules of one `@layer <name> { … }` block of a stylesheet, in source order, as
 * `{ selector, declarations }`. The generated layers hold flat rules only.
 */
function layerRules(css, name) {
  const start = css.indexOf(`@layer ${name} {`);
  assert.ok(start >= 0, `the stylesheet has a ${name} layer`);
  let depth = 0;
  let end = start;
  for (let i = css.indexOf("{", start); i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = css.slice(css.indexOf("{", start) + 1, end);
  return [...body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    ([, selector, decl]) => ({
      selector: selector.trim(),
      declarations: Object.fromEntries(
        decl
          .split(";")
          .map((d) => d.split(":").map((part) => part.trim()))
          .filter(([key, value]) => key && value !== undefined),
      ),
    }),
  );
}

/**
 * The `color` an element with `classes` gets from one layer of single-class rules: every rule
 * there has the same specificity, so the last matching declaration wins (CSS Cascade 5, order of
 * appearance). The vocabulary layer is single-class rules only; the test holds it to that.
 */
function colourIn(rules, classes) {
  let colour = null;
  for (const rule of rules) {
    const match = /^\.([a-z0-9-]+)$/.exec(rule.selector);
    if (match && classes.includes(match[1]) && rule.declarations.color)
      colour = rule.declarations.color;
  }
  return colour;
}

test("every vocabulary rule that sets a colour is one class, so its order decides", () => {
  const rules = layerRules(templateVocabulary(manifest).css, "content");
  const colouring = rules.filter((rule) => rule.declarations.color);
  assert.ok(colouring.length > 0);
  for (const rule of colouring)
    assert.match(rule.selector, /^\.[a-z0-9-]+$/, rule.selector);
});

test("an ink class on a filled element wins over the fill's implied ink", () => {
  // The sample design's highlight fill implies ink-inverse; the author writes ink-strong.
  assert.equal(manifest.vocabulary.fills.highlight, "ink-inverse");
  const rules = layerRules(presentationStylesheet(manifest), "content");
  assert.equal(
    colourIn(rules, ["pr-card", "pr-fill-highlight", "u-ink-ink-strong"]),
    "var(--pr-ink-strong)",
    "u-ink-ink-strong on pr-fill-highlight draws ink-strong",
  );
  // In either order on the element, and with any fill and any ink the design issues.
  for (const fill of Object.keys(manifest.vocabulary.fills))
    for (const ink of manifest.vocabulary.ink)
      assert.equal(
        colourIn(rules, [`u-ink-${ink}`, `pr-fill-${fill}`]),
        `var(--pr-${ink})`,
        `u-ink-${ink} on pr-fill-${fill}`,
      );
  // A surface class also implies an ink; a written ink class wins there too.
  for (const surface of manifest.vocabulary.surfaces)
    assert.equal(
      colourIn(rules, [`pr-surface-${surface}`, "u-ink-accent"]),
      "var(--pr-accent)",
      `u-ink-accent on pr-surface-${surface}`,
    );
  // Without an ink class the fill's own ink still holds.
  assert.equal(
    colourIn(rules, ["pr-card", "pr-fill-highlight"]),
    "var(--pr-ink-inverse)",
  );
});

test("the validator reads the same pair: ink-strong on highlight, not the fill's ink", () => {
  const contract = contractFromManifest(manifest);
  const source = (body) =>
    [
      "---",
      "kind: customer-pitch",
      "template: corporate",
      "title: Ink on fill",
      'customer: "Sample"',
      "---",
      "",
      "--- {#s-a layout=title-content surface=light}",
      "# Title",
      "",
      body,
      "",
    ].join("\n");
  // ink-strong on highlight holds the sample design's minimum; ink-inverse on highlight does not.
  const written = compilePresentation(
    source(
      '<div class="pr-card pr-fill-highlight u-ink-ink-strong">Data pipelines</div>',
    ),
    contract,
    null,
  ).diagnostics;
  assert.deepEqual(written, [], "the slide compiles clean");
  const implied = compilePresentation(
    source('<div class="pr-card pr-fill-highlight">Data pipelines</div>'),
    contract,
    null,
  ).diagnostics.filter((d) => d.code === "L-109");
  assert.equal(implied.length, 1, "the fill's own ink is the pair checked");
  assert.match(implied[0].message, /ink-inverse on highlight/);
});
