/**
 * DG-295 check mode of the story resolver: `resolveStory`'s `observe` hook hears what the
 * readiness report needs and the manifest does not carry (the root envelope, each readable
 * story-owned scene's entry, each placeholder with the budget it exceeded, each linked
 * section whose source moved past the pin) and never changes the manifest. Imports only the
 * resolver, so it fails, not crashes, without the change.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { resolveStory } from "../../server/managed/story-resolution.mjs";

const LIB = "00000000-0000-4000-8000-000000000001";

test("the resolver's observe hears entries, budgets and a moved source, and changes nothing", async () => {
  const lib = `---
title: Lib
story:
  scenes:
    - { type: video, id: sc-v, title: V, src: "https://m.example/v.mp4", poster: "https://m.example/p.png", fallback: P }
  sections:
    - id: se-lib
      scenes: [sc-v]
      exits: [done]
  routes:
    - { id: rt-l, title: L, default: true, stops: [se-lib] }
---
`;
  const host = `---
title: Host
story:
  scenes:
    - { type: demo, id: sc-d, title: D, ref: "https://d.example/", fallback: P }
  sections:
    - { link: "ws/${LIB}#se-lib", id: in-a, exits: {} }
    - { link: "ws/${LIB}#se-lib", id: in-b, exits: {} }
    - { link: "ws/${LIB}#se-lib", id: in-c, exits: {} }
  routes:
    - { id: rt-h, title: H, default: true, stops: [sc-d, in-a, in-b, in-c] }
---
`;
  const lookup = async () => ({
    status: "published",
    target: { documentId: LIB, revisionId: "lib-r2", publicationId: "p2" },
    text: lib,
    pins: [],
  });
  const input = () => ({
    root: {
      documentId: "host",
      revisionId: "host-r1",
      text: host,
      pins: [{ reference: `ws/${LIB}`, revisionId: "lib-r1" }],
    },
    lookup,
    budgets: { embeds: 2 },
  });
  const heard = { root: 0, scenes: [], settled: [], changed: [] };
  const observed = await resolveStory({
    ...input(),
    observe: {
      root: () => heard.root++,
      scene: (key, scene) => heard.scenes.push([key, scene.type, scene.entry]),
      settled: (...args) => heard.settled.push(args),
      changed: (key) => heard.changed.push(key),
    },
  });
  assert.equal(heard.root, 1);
  assert.deepEqual(heard.scenes, [
    ["sc-d", "demo", { ref: "https://d.example/" }],
    [
      "in-a/sc-v",
      "video",
      { src: "https://m.example/v.mp4", poster: "https://m.example/p.png" },
    ],
    [
      "in-b/sc-v",
      "video",
      { src: "https://m.example/v.mp4", poster: "https://m.example/p.png" },
    ],
  ]);
  // A demo is not an embed; in-a and in-b are, so in-c is the third.
  assert.deepEqual(heard.settled, [["in-c", "over-budget", "embeds", 2]]);
  assert.deepEqual(heard.changed, ["in-a", "in-b"]);
  const plain = await resolveStory(input());
  assert.deepEqual(observed, plain);
});
