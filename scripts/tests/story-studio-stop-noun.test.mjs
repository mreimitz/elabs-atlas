// Owner decision 2026-11-09 (critic round 2, N1): authors see "Stop" everywhere in the studio;
// the presenter and the audience keep "Scene". Every author-facing label table of the studio is
// read here, its words and its sentences built with sample values, and none may say "scene".
// A kind name (a choice called "Slide", "Diagram", "Shared section") is not a place noun and is
// not listed in these tables.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { installDom } from "./helpers/story-studio-dom.mjs";

installDom();
const { ssrTestServer } = await import("./helpers/vite-server.mjs");
const root = fileURLToPath(new URL("../../", import.meta.url));
const noCss = {
  name: "stop-noun-no-css",
  enforce: "pre",
  resolveId: (id) => (id.endsWith(".css") ? "\0stop-noun-css" : null),
  load: (id) => (id === "\0stop-noun-css" ? "export default '';" : null),
};
const server = await ssrTestServer(root, { plugins: [noCss] });
after(() => server.close());

const TABLES = {
  "/src/story-studio/story-studio.tsx": ["STUDIO_LABELS"],
  "/src/story-studio/scene-panel.tsx": ["SCENE_PANEL_LABELS"],
  "/src/story-studio/scene-steps.tsx": ["SCENE_STEPS_LABELS"],
  "/src/story-studio/route-model.ts": ["ROUTE_LABELS", "CONNECTION_LABELS"],
  "/src/story-studio/studio-chooser.tsx": ["CHOOSER_LABELS"],
  "/src/story-studio/section-model.ts": ["SECTION_LABELS", "GROUP_LABELS"],
  "/src/managed/story-readiness-model.ts": [
    "READINESS_CLASS_LABELS",
    "READINESS_LABELS",
  ],
  "/src/story-studio/studio-map.tsx": ["STUDIO_MAP_LABELS"],
  "/src/story-studio/studio-outline.tsx": ["STUDIO_OUTLINE_LABELS"],
  "/src/story-studio/section-studio.tsx": ["SECTION_STUDIO_LABELS"],
  "/src/managed/story-studio-extensions.tsx": ["HOSTED_STUDIO_LABELS"],
  // Critic round 3, POLISH 3: the sentences the studio says when it refuses or reports a change.
  "/src/story-studio/studio-store.ts": ["STUDIO_MESSAGES", "REFUSAL_SENTENCES"],
  "/src/story-studio/map-drop.ts": ["ISSUE_SENTENCES"],
  "/src/story-studio/studio-toast.ts": ["STUDIO_TOAST_LABELS"],
  "/src/story-studio/card-preview.ts": ["OWNERSHIP_NAMES"],
  "/src/story-studio/studio-model.ts": ["EDGE_NAMES", "SCENE_TYPE_NAMES"],
};

/** Every sentence a table can say: its strings, and its functions called with sample values. */
function sayings(value, path, out) {
  if (typeof value === "string") out.push([path, value]);
  else if (typeof value === "function") {
    for (const args of [
      ["Pricing", "Technical", "Main"],
      [1, 2, 3],
      [2, 2, "just now"],
      [null, 1, "just now"],
    ]) {
      let said;
      try {
        said = value(...args);
      } catch {
        continue;
      }
      sayings(said, `${path}()`, out);
    }
  } else if (Array.isArray(value))
    value.forEach((v, i) => sayings(v, `${path}[${i}]`, out));
  else if (value && typeof value === "object" && !("$$typeof" in value))
    for (const [k, v] of Object.entries(value)) sayings(v, `${path}.${k}`, out);
  return out;
}

test("no author-facing studio label says scene; the place is a stop (N1)", async () => {
  const found = [];
  let read = 0;
  for (const [file, names] of Object.entries(TABLES)) {
    const module = await server.ssrLoadModule(file);
    for (const name of names) {
      assert.ok(module[name], `${file} exports ${name}`);
      for (const [path, text] of sayings(module[name], name, [])) {
        read += 1;
        if (/\bscenes?\b/i.test(text)) found.push(`${path}: ${text}`);
      }
    }
  }
  assert.ok(read > 200, `read ${read} sayings`);
  assert.deepEqual(found, []);
});
