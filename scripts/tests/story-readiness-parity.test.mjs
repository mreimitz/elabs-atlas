/**
 * DG-295 criterion 10, parity: the studio readiness report and the hosted MCP story verb validate
 * run the same Unreachable stop diagnostic (src/spec/story-reachability.mjs), so for the
 * shared fixture story verb validate's `reachability` is the report's unreachable rows, route for
 * route. The literal rows story verb validate answers are pinned in
 * managed-story-validate-reachability.test.mjs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { compileStorySource } from "../../server/managed/story-resolution.mjs";
import { createStoryReadiness } from "../../server/managed/story-readiness.mjs";
import { actor, validateText } from "./helpers/story-validate-world.mjs";

const STORY = "00000000-0000-4000-8000-000000000010";
const HEAD = "00000000-0000-4000-8000-000000000020";

test("story verb validate reports the readiness report's Unreachable stops for the shared fixture", async () => {
  const text = readFileSync(
    new URL(
      "../../tests/fixtures/stories/readiness/unreachable-stops.md",
      import.meta.url,
    ),
    "utf8",
  );
  const { reachability } = await validateText(text);
  const report = await createStoryReadiness({
    resolution: {
      inspect: async () => ({
        manifest: {
          story: STORY,
          title: "t",
          revisionId: HEAD,
          scenes: [],
          sections: [],
        },
        // The envelope as the resolver's check mode compiles it (over the text's slides).
        envelope: compileStorySource(text).story,
        entries: new Map(),
        settled: new Map(),
        changed: new Set(),
      }),
    },
  }).check({ actor, documentId: STORY });
  const rows = report.routes.map((route) => {
    const unreachable = route.problems
      .filter((p) => p.class === "unreachable")
      .map((p) => ({
        position: p.stop,
        stop: p.stopId,
        cause: p.cause,
        fix: p.fix,
      }));
    return {
      route: route.id,
      title: route.title,
      default: route.default,
      unreachableCount: unreachable.length,
      unreachable,
    };
  });
  assert.deepEqual(rows, reachability);
  // The fixture has something to compare: two dead stops on the second route.
  assert.equal(rows[1].unreachable.length, 2);
});

test("the inline fixture of the story verb validate reachability test is the shared fixture file", () => {
  const file = readFileSync(
    new URL(
      "../../tests/fixtures/stories/readiness/unreachable-stops.md",
      import.meta.url,
    ),
    "utf8",
  );
  const source = readFileSync(
    new URL("./managed-story-validate-reachability.test.mjs", import.meta.url),
    "utf8",
  );
  assert.ok(source.includes(`const SHARED = \`${file}\`;`));
});
