/**
 * DG-294 reusable sections in the studio, the pure half (src/story-studio/section-model.ts) and
 * the linked card face (src/story-studio/card-preview.ts). The browser half is
 * scripts/tests/story-studio-sections-browser.mjs.
 *
 * - Boundary: the pilot's connected set has its entry, continuation, detail and the links that
 *   leave it; a part linked to none of the rest is named by its title.
 * - Insert: the operation the chooser writes replays to the shared fixture's bytes; the scene
 *   that followed is the completion destination.
 * - Inputs: an empty required input is named; Make a copy's ids replay without collision.
 * - The new modules carry no colour literal and no company name.
 */
import { join } from "node:path";
import {
  NEUTRAL_PACK,
  loadOrganizationPack,
} from "../../server/organization-pack.mjs";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import { ssrTestServer } from "./helpers/vite-server.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Every organization pack's names (docs/organization-pack.md: the neutral pack names none) as one
 * pattern, so this file names no organization; with no organization pack there is none to name.
 */
const organizationNames = readdirSync(join(root, "pack"))
  .filter((id) => id !== NEUTRAL_PACK)
  .flatMap((id) => {
    try {
      const { organization } = loadOrganizationPack({
        root,
        env: { ATLAS_PACK: id },
      }).manifest;
      return [organization.name, organization.shortName];
    } catch {
      return [];
    }
  })
  .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const ORGANIZATION = (bounded) =>
  organizationNames.length
    ? new RegExp(
        bounded
          ? `\\b(?:${organizationNames.join("|")})\\b`
          : organizationNames.join("|"),
        "i",
      )
    : /(?!)/;
const server = await ssrTestServer(root);
after(() => server.close());
const sections = await server.ssrLoadModule(
  "/src/story-studio/section-model.ts",
);
const { readStudio } = await server.ssrLoadModule(
  "/src/story-studio/studio-model.ts",
);
const { dispatchStoryOperations } = await server.ssrLoadModule(
  "/src/spec/story-ops/dispatch.ts",
);

const read = (path) =>
  readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const HOST = read("tests/fixtures/stories/edits/section-host.md");
const BRIEF_HOST = read(
  "tests/fixtures/stories/edits/section-brief-inserted.md",
);
const BRIEF = read("tests/fixtures/stories/sections/brief.md");

const GOV = {
  link: "govlib#se-gov",
  access: "available",
  title: "Governance",
  exits: ["done", "deep"],
};
const BRIEF_ENTRY = {
  link: "brief#se-brief",
  access: "available",
  title: "Customer brief",
  exits: ["done"],
  inputs: [
    { name: "customer", type: "text", label: "Customer name", required: true },
    { name: "logo", type: "asset", label: "Customer logo" },
  ],
};

test("the chooser's insert replays to the shared fixture; the successor is done", () => {
  const m = readStudio(HOST);
  const at = { after: "s-open", route: "rt-main" };
  assert.equal(sections.successorOf(m, at), "s-mid");
  const ops = sections.insertSectionOperations(at, "in-gov", GOV, {});
  const { text } = dispatchStoryOperations(HOST, ops);
  assert.equal(text, read("tests/fixtures/stories/edits/section-inserted.md"));
});

// DG-613 S4: Other story's insertion of a scene or a whole route of another story is the replay
// set's operation, which MCP story verb write replays too (managed-story-write-parity).
test("DG-613: Other story inserts a scene and a route of another story with the replay set's operations", async () => {
  const { storyPartEntriesOf } = await server.ssrLoadModule(
    "/src/managed/story-section-library.ts",
  );
  const replay = JSON.parse(
    read("tests/fixtures/stories/edits/section-operations.json"),
  );
  const fixture = (id) => replay.find((entry) => entry.operation.id === id);
  const SOURCE = "00000000-0000-4000-8000-000000000613";
  const parts = storyPartEntriesOf(
    SOURCE,
    read("tests/fixtures/stories/reuse-governance-library.md"),
    "Governance library",
  );
  for (const [link, id, after] of [
    [`ws/${SOURCE}#s-why`, "in-why", "s-open"],
    [`ws/${SOURCE}#rt-lib`, "in-lib", "s-mid"],
  ]) {
    const entry = parts.find((part) => part.link === link);
    assert.ok(entry, link);
    const ops = sections.insertSectionOperations(
      { after, route: "rt-main" },
      id,
      entry,
      {},
    );
    const expected = fixture(id);
    assert.deepEqual(ops, [expected.operation]);
    const { text } = dispatchStoryOperations(HOST, ops);
    assert.equal(text, read(expected.after));
  }
});

test("an empty required input is named; a set one is not", () => {
  const empty = readStudio(BRIEF_HOST).story.sections.find(
    (s) => s.id === "in-brief",
  );
  assert.deepEqual(sections.missingInputs(empty, BRIEF_ENTRY), [
    "Customer name",
  ]);
  const set = readStudio(
    read("tests/fixtures/stories/edits/section-brief-customer.md"),
  ).story.sections.find((s) => s.id === "in-brief");
  assert.deepEqual(sections.missingInputs(set, BRIEF_ENTRY), []);
  assert.equal(sections.ASSET_REFERENCE.test("ws/assets/logo.png"), true);
  assert.equal(sections.ASSET_REFERENCE.test("logo.png"), false);
});

test("the outline flags a shared section left without a required input, in the warning tone, and says nothing of one unread or set (N5)", async () => {
  const { incompleteSectionIssues } = await server.ssrLoadModule(
    "/src/story-studio/section-studio.tsx",
  );
  const library = (state) => ({
    sourceOf: () =>
      state === "available" ? { state, entry: BRIEF_ENTRY } : { state },
  });
  const empty = readStudio(BRIEF_HOST).story.sections;
  assert.deepEqual(
    [...incompleteSectionIssues(empty, library("available"))],
    [
      [
        "in-brief",
        [{ sentence: "Incomplete: Customer name", tone: "warning" }],
      ],
    ],
  );
  for (const state of ["reading", "restricted", "unavailable"])
    assert.equal(incompleteSectionIssues(empty, library(state)).size, 0, state);
  const set = readStudio(
    read("tests/fixtures/stories/edits/section-brief-customer.md"),
  ).story.sections;
  assert.equal(incompleteSectionIssues(set, library("available")).size, 0);
});

test("Make a copy's ids are fresh and the copy replays", () => {
  const instance = readStudio(BRIEF_HOST).story.sections.find(
    (s) => s.id === "in-brief",
  );
  const fresh = sections.copyIdsOf(BRIEF_HOST, BRIEF, instance);
  assert.ok(fresh);
  for (const id of ["s-intro", "s-ask", "sc-estate", "cn-estate"])
    assert.ok(fresh.ids[id], `a fresh id for ${id}`);
  const { text } = dispatchStoryOperations(BRIEF_HOST, [
    {
      op: "makeSectionCopy",
      instance: "in-brief",
      confirm: true,
      source: { text: BRIEF, title: "Customer brief library" },
      ids: fresh.ids,
      completionId: fresh.completionId,
    },
  ]);
  assert.match(text, /provenance: brief#se-brief/);
  assert.doesNotMatch(text, /link: brief#se-brief/);
  assert.equal(
    new Set(Object.values(fresh.ids)).size,
    Object.keys(fresh.ids).length,
  );
});

test("the new modules carry no colour literal and no company name", () => {
  for (const path of [
    "src/story-studio/section-model.ts",
    "src/story-studio/section-studio.tsx",
  ]) {
    const code = read(path);
    assert.doesNotMatch(
      code,
      /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|oklch\(/,
      path,
    );
    assert.doesNotMatch(code, ORGANIZATION(true), path);
  }
});

// The remove confirm counts links with the rule removal itself runs (sectionRemovalPlan), so
// the sentence the author confirms is what removeSection then does: a route arrow into the
// instance, a connection that starts and ends on it, and an instance whose done exit points at
// itself.
test("the remove confirm's counts equal what removeSection leads on and removes", async () => {
  const { removeSection } = await server.ssrLoadModule(
    "/src/spec/story-ops/section-ops.ts",
  );
  const { removalOf } = await server.ssrLoadModule(
    "/src/story-studio/section-studio.tsx",
  );
  const base = read("tests/fixtures/stories/edits/section-recover-host.md");
  const arrow = (id, from, to) =>
    `    - id: ${id}\n      from: ${from}\n      to: ${to}\n      meaning: continue\n`;
  const cases = {
    "links in, an exit in, a done destination": base,
    "a route arrow in": base.replace(
      "    - id: cn-demo\n",
      arrow("cn-route", "s-close", "in-gov") + "    - id: cn-demo\n",
    ),
    "a connection from the instance to itself": base.replace(
      "    - id: cn-demo\n",
      arrow("cn-self", "in-gov", "in-gov") + "    - id: cn-demo\n",
    ),
    "a done exit that points at the instance itself": base.replace(
      "      exits:\n        done: s-mid\n",
      "      exits:\n        done: in-gov\n",
    ),
  };
  for (const [name, text] of Object.entries(cases)) {
    if (name !== "links in, an exit in, a done destination")
      assert.notEqual(text, base, name);
    const model = readStudio(text);
    const shown = removalOf({ model }, "in-gov");
    const result = removeSection(text, { instance: "in-gov" });
    assert.ok(result.text, name);
    const before = model.story;
    const after = readStudio(result.text).story;
    let moved = 0;
    let dropped = 0;
    for (const c of before.connections) {
      if (c.to !== "in-gov") continue;
      const kept = after.connections.find((o) => o.id === c.id);
      if (kept) moved += 1;
      else dropped += 1;
    }
    for (const s of before.sections) {
      if (s.id === "in-gov") continue;
      for (const e of s.exits) {
        if (e.to !== "in-gov") continue;
        const now = after.sections
          .find((o) => o.id === s.id)
          ?.exits.find((o) => o.name === e.name);
        if (now?.to) moved += 1;
        else dropped += 1;
      }
    }
    assert.deepEqual(
      { moved: shown.moved, dropped: shown.dropped },
      { moved, dropped },
      name,
    );
  }
  // The self-loop is a link into the instance that goes; the self-pointing done leads nowhere.
  const loop = readStudio(cases["a connection from the instance to itself"]);
  assert.deepEqual(removalOf({ model: loop }, "in-gov"), {
    moved: 3,
    dropped: 1,
    to: "Between the sections",
  });
  const stuck = readStudio(
    cases["a done exit that points at the instance itself"],
  );
  assert.deepEqual(removalOf({ model: stuck }, "in-gov"), {
    moved: 0,
    dropped: 3,
    to: null,
  });
});
