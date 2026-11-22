/**
 * DG-165 with DG-315: a diagram view block filed into the Public document a
 * publication made names the Public document standing for its target, as the
 * text's own `ws/` references do (block-kinds.mjs `rewriteBlockViewRef`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";

const { rewriteBlockViewRef, blockViewTarget } =
  await import("../../server/managed/block-kinds.mjs");

const SOURCE = "11111111-1111-4111-8111-111111111111";
const COPY = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

test("rewriteBlockViewRef: the ref names the Public document, every other byte kept", () => {
  const before = `# what readers see\nref: "ws/${SOURCE}" # the diagram\nlens: visual\ncaption: Drawn from ws/${SOURCE}\n`;
  const after = rewriteBlockViewRef("diagram-view", before, {
    [SOURCE]: COPY,
  });
  assert.equal(
    after,
    `# what readers see\nref: "ws/${COPY}" # the diagram\nlens: visual\ncaption: Drawn from ws/${SOURCE}\n`,
  );
  assert.equal(blockViewTarget("diagram-view", after), COPY);
  // Plain and single-quoted scalars too.
  assert.equal(
    rewriteBlockViewRef("diagram-view", `ref: ws/${SOURCE}\n`, {
      [SOURCE]: COPY,
    }),
    `ref: ws/${COPY}\n`,
  );
  assert.equal(
    rewriteBlockViewRef(
      "diagram-view",
      `lens: technical\nref: 'ws/${SOURCE}'\n`,
      {
        [SOURCE]: COPY,
      },
    ),
    `lens: technical\nref: 'ws/${COPY}'\n`,
  );
});

test("rewriteBlockViewRef: a target the plan does not switch, another kind or an invalid definition is unchanged", () => {
  const view = `ref: ws/${OTHER}\n`;
  assert.equal(
    rewriteBlockViewRef("diagram-view", view, { [SOURCE]: COPY }),
    view,
  );
  assert.equal(rewriteBlockViewRef("diagram-view", view, null), view);
  const hero = `title: Hi\nlinks:\n  - label: ws/${SOURCE}\n    href: https://example.com\n`;
  assert.equal(rewriteBlockViewRef("hero", hero, { [SOURCE]: COPY }), hero);
  const invalid = `ref: ws/${SOURCE}\nnope: 1\n`;
  assert.equal(
    rewriteBlockViewRef("diagram-view", invalid, { [SOURCE]: COPY }),
    invalid,
  );
});

test("rewriteBlockViewRef: a ref that cannot be rewritten in place is null, never a guess", () => {
  // An escaped double-quoted scalar reads as the source id but does not hold it as written.
  const escaped = `ref: "ws/\\x31${SOURCE.slice(1)}"\n`;
  assert.equal(blockViewTarget("diagram-view", escaped), SOURCE);
  assert.equal(
    rewriteBlockViewRef("diagram-view", escaped, { [SOURCE]: COPY }),
    null,
  );
});
