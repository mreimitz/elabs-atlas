#!/usr/bin/env node
// RS-26 study 8: the compute-only part of "manifest resolve": walk the 46 scene instances, apply
// a per-scene permission predicate, serialize. It excludes the database reads and permission
// lookups DG-288 will add (those cannot be measured before the route exists).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const story = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL(
        "../../../tests/fixtures/stories/synthetic-large-story.json",
        import.meta.url,
      ),
    ),
    "utf8",
  ),
);
const allowed = (id) => id.length > 0;
const resolve = () => {
  const out = story.sections.map((sec) => ({
    id: sec.id,
    scenes: sec.scenes
      .filter(allowed)
      .map((id) => story.scenes.find((s) => s.id === id)),
  }));
  return JSON.stringify({
    sections: out,
    routes: story.routes,
    connections: story.connections,
  });
};
const times = [];
let bytes = 0;
for (let i = 0; i < 2000; i += 1) {
  const t = process.hrtime.bigint();
  bytes = resolve().length;
  times.push(Number(process.hrtime.bigint() - t) / 1e6);
}
times.sort((a, b) => a - b);
console.log(
  JSON.stringify({
    runs: times.length,
    medianMs: +times[1000].toFixed(3),
    p99Ms: +times[1980].toFixed(3),
    maxMs: +times.at(-1).toFixed(3),
    bytes,
  }),
);
