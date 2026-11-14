/**
 * Writes the DG-289 navigation test manifests (tests/fixtures/stories/nav/*.manifest.json) from
 * the story fixtures, compiled by the RS-26 study 2 prototype compiler
 * (scripts/spikes/story-nav/compile.mjs). The JSON files are committed: they are the shape the
 * controller reads (src/story-player/manifest.ts, the contract DG-288's producer
 * server/managed/story-resolution.mjs writes). The fixture stories use study keys
 * (`link: govlib#se-gov`) and id-less elements the producer does not accept, so the prototype
 * compiler stays the source here; the statuses, capabilities and source fields follow the
 * contract (DG-288: one readable status `ok`, `too-deep`, per-scene capabilities, `documentId`
 * and `revisionId` per scene and section, the story key standing in for a document id).
 * The tests read only the JSON, never this script.
 *
 * Run after changing a story fixture: node tests/story-player/build-nav-manifests.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { compileStory } from "../../scripts/spikes/story-nav/compile.mjs";
import { parsePresentation } from "../../server/managed/story-source.mjs";

const STORIES = fileURLToPath(new URL("../fixtures/stories/", import.meta.url));
const OUT = `${STORIES}nav/`;

/** Story keys as the fixtures' `link: <key>#<section>` values name them. */
const FILES = {
  host: "reuse-host.md",
  govlib: "reuse-governance-library.md",
  platform: "reuse-platform-section.md",
  concept: "concept-data-to-decisions.md",
  branch: "branching-two-routes.md",
  study1: "linked-section-host.md",
  lib: "linked-section-library.md",
  loop: "linked-section-cycle.md",
  origins: "nav/two-origins.md",
  ping: "nav/ping.md",
  off: "nav/off-route.md",
};

/** Reader explanations and presenter notes for the concept §5 story (concept §5 wording). */
const CONCEPT_TEXT = {
  "s-open": [
    "Why data should reach decisions faster.",
    "Open with the customer's question.",
  ],
  "s-overview": [
    "The platform in one picture: sources, engine, apps.",
    "Offer the two detours.",
  ],
  "s-value": [
    "What the platform changes for the business.",
    "Name their numbers.",
  ],
  "s-demo": ["A live app built on the platform.", "Keep it to two minutes."],
  "s-evidence": [
    "Customers who made the same move.",
    "Pick the closest reference.",
  ],
  "s-next": ["The steps from here to a pilot.", "Ask for the pilot date."],
  "s-arch": ["How the parts connect.", "Only if they ask about the stack."],
  "s-engine": [
    "What the engine does with a question.",
    "Use the query example.",
  ],
  "s-security": [
    "How access and data stay governed.",
    "Mention the audit trail.",
  ],
  "s-query": ["One query from question to answer.", "Show the timing."],
};

const PLACEHOLDER_STATUS = {
  cycle: "cycle",
  depth: "too-deep",
  "unresolved-link": "missing",
};

function fallbacksOf(key) {
  const data =
    parsePresentation(readFileSync(STORIES + FILES[key], "utf8")).frontMatter
      ?.data ?? {};
  return new Map(
    (data.story?.scenes ?? []).map((scene) => [scene.id, scene.fallback]),
  );
}

export function buildManifest(key) {
  const m = compileStory(key, (k) => readFileSync(STORIES + FILES[k], "utf8"));
  const fallbacks = fallbacksOf(key);
  const statusOf = new Map(
    m.diagnostics
      .filter((d) => PLACEHOLDER_STATUS[d.code])
      .map((d) => [d.key, PLACEHOLDER_STATUS[d.code]]),
  );
  const scenes = [];
  const sections = [];
  for (const node of m.nodes.values()) {
    if (node.unavailable) {
      sections.push({
        id: node.key,
        status: statusOf.get(node.key) ?? "missing",
        fallback: "",
      });
      continue;
    }
    const top = node.path === "";
    const fallback = top ? fallbacks.get(node.id) : undefined;
    const text = key === "concept" ? CONCEPT_TEXT[node.key] : undefined;
    const type =
      top && fallbacks.has(node.id) ? sceneType(key, node.id) : "slide";
    const source = top ? key : m.instances.get(node.path).story;
    scenes.push({
      id: node.key,
      status: "ok",
      type,
      title: node.title,
      ...(node.beats > 1 ? { beats: node.beats } : {}),
      ...(node.beats > 1 && node.beatIds.length
        ? { beatIds: node.beatIds }
        : {}),
      ...(text ? { explanation: text[0], notes: text[1] } : {}),
      ...(fallback ? { fallback } : {}),
      capabilities: ASSET_TYPES.has(type)
        ? ["show", "open-in-atlas"]
        : ["show"],
      documentId: source,
      revisionId: `${source}-r1`,
    });
  }
  for (const inst of m.instances.values())
    sections.push({
      id: inst.key,
      status: "ok",
      title: inst.title,
      parent: inst.parent || null,
      scenes: inst.sequence.map((r) => r.key),
      details: inst.details.map((r) => r.key),
      complete: inst.complete?.key ?? null,
      documentId: inst.story,
      revisionId: `${inst.story}-r1`,
    });
  return {
    story: key,
    title: m.title,
    revisionId: `${key}-r1`,
    resolvedAt: "2026-11-06T00:00:00.000Z",
    scenes,
    sections,
    routes: m.routes.map((r) => ({
      id: r.id,
      title: r.title,
      default: r.default,
      stops: r.stops.map((s) => s.key),
    })),
    connections: m.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      meaning: e.meaning,
      label: e.label,
      via: e.via,
    })),
    diagnostics: m.diagnostics,
  };
}

const ASSET_TYPES = new Set([
  "diagram",
  "illustration",
  "document-excerpt",
  "image",
]);

function sceneType(key, id) {
  const data =
    parsePresentation(readFileSync(STORIES + FILES[key], "utf8")).frontMatter
      ?.data ?? {};
  return data.story.scenes.find((s) => s.id === id).type;
}

const BUILT = ["concept", "host", "branch", "study1", "origins", "ping", "off"];

if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const key of BUILT) {
    const file = `${OUT}${key}.manifest.json`;
    writeFileSync(file, `${JSON.stringify(buildManifest(key), null, 2)}\n`);
    console.log(file);
  }
