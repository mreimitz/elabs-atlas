/**
 * DG-260: the pure parts of the project services. `newProjectText` and
 * `patchProjectText` (server/managed/project-text.mjs) write a project file's
 * text; `firstRelease` (project-services.mjs) reads a card's last release;
 * `projectSearchFields` (src/spec/search-fields.ts) is what search and the
 * project list's `q` match; `grantOwner` (profile-save.mjs) makes a new
 * project owner a co-owner of the folder.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";
import {
  PROJECT_SET_KEYS,
  PROJECT_STAGES,
  addReleaseText,
  contributorsProjectText,
  newProjectText,
  nextReleaseVersion,
  ownerProjectText,
  patchProjectText,
  stageProjectText,
} from "../../server/managed/project-text.mjs";
import {
  firstRelease,
  projectMembers,
  stageSummary,
} from "../../server/managed/project-services.mjs";
import { grantOwner } from "../../server/managed/profile-save.mjs";
import { inspectProfileDescriptor } from "../../server/managed/profile-descriptor.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const spec = (
  await runnerImport(`${root}/src/spec/search-fields.ts`, {
    root,
    configFile: false,
    logLevel: "error",
  })
).module;

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const code = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.code;
  }
  return "ok";
};

test("newProjectText writes a valid planning project owned by the creator", () => {
  const text = newProjectText({
    name: "Atlas: maps",
    slug: "atlas-maps",
    type: "software",
    summary: "Diagrams kept as YAML.",
    ownerId: OWNER,
  });
  const inspected = inspectProfileDescriptor("project", text);
  assert.equal(inspected.valid, true, JSON.stringify(inspected.diagnostics));
  assert.deepEqual(inspected.profile, {
    name: "Atlas: maps",
    slug: "atlas-maps",
    type: "software",
    stage: "planning",
    summary: "Diagrams kept as YAML.",
    owner: { subject: OWNER },
  });
  // No summary key at all when none is given.
  const bare = newProjectText({
    name: "B",
    slug: "b",
    type: "demo",
    ownerId: OWNER,
  });
  assert.ok(!bare.includes("summary"));
  assert.equal(inspectProfileDescriptor("project", bare).valid, true);
});

test("patchProjectText sets, removes and keeps keys and the author's comments", () => {
  const text = [
    "# The project file",
    "name: Atlas",
    "slug: atlas # stays",
    "type: software",
    "stage: building",
    "summary: Old",
    "tags: [a, b]",
    "owner:",
    `  subject: ${OWNER}`,
    "",
  ].join("\n");
  const out = patchProjectText(text, {
    summary: "New",
    tags: null,
    links: [{ label: "Repo", url: "https://example.test", kind: "github" }],
  });
  assert.match(out, /^# The project file\n/);
  assert.match(out, /slug: atlas # stays/);
  assert.match(out, /summary: New/);
  assert.ok(!out.includes("tags"));
  assert.match(out, /stage: building/);
  const profile = inspectProfileDescriptor("project", out).profile;
  assert.deepEqual(profile.links, [
    { label: "Repo", url: "https://example.test", kind: "github" },
  ]);
  assert.equal(profile.owner.subject, OWNER);
  // An empty patch changes nothing.
  assert.equal(patchProjectText(text, {}), text);
});

test("patchProjectText refuses contributors, stage, unknown keys and a non-mapping text", () => {
  const text = "name: A\nslug: a\n";
  assert.equal(
    code(() => patchProjectText(text, { contributors: [] })),
    "profile-key-readonly",
  );
  assert.equal(
    code(() => patchProjectText(text, { stage: "released" })),
    "invalid-input",
  );
  assert.equal(
    code(() => patchProjectText(text, { nickname: "x" })),
    "invalid-input",
  );
  assert.equal(
    code(() => patchProjectText(text, null)),
    "invalid-input",
  );
  assert.equal(
    code(() => patchProjectText(text, ["name"])),
    "invalid-input",
  );
  assert.equal(
    code(() => patchProjectText("- a\n- b\n", { name: "B" })),
    "invalid-input",
  );
  assert.equal(
    code(() => patchProjectText("name: A\nname: B\n", { slug: "b" })),
    "invalid-input",
  );
  assert.ok(!PROJECT_SET_KEYS.includes("contributors"));
  assert.ok(!PROJECT_SET_KEYS.includes("stage"));
});

// DG-261: the stage move's text, revision summary and notified members.
test("stageProjectText moves the stage and keeps the author's comments and keys", () => {
  const text = [
    "# The project file",
    "name: Atlas",
    "slug: atlas # stays",
    "type: software",
    "stage: building # board column",
    "owner:",
    `  subject: ${OWNER}`,
    "",
  ].join("\n");
  const out = stageProjectText(text, { stage: "testing" });
  assert.equal(out, text.replace("stage: building", "stage: testing"));
  const inspected = inspectProfileDescriptor("project", out);
  assert.equal(inspected.valid, true, JSON.stringify(inspected.diagnostics));
  assert.equal(inspected.profile.stage, "testing");
  assert.deepEqual(PROJECT_STAGES, [
    "planning",
    "building",
    "testing",
    "released",
    "archived",
  ]);
});

test("stageProjectText writes archivedReason only when archived, keeps it without a new reason and removes it on leaving", () => {
  const text = "name: A\nslug: a\ntype: demo\nstage: released\n";
  const archived = stageProjectText(text, {
    stage: "archived",
    reason: "Replaced by B",
  });
  assert.equal(
    inspectProfileDescriptor("project", archived).profile.archivedReason,
    "Replaced by B",
  );
  // Archiving again without a reason keeps the one written.
  const again = stageProjectText(archived, { stage: "archived" });
  assert.match(again, /archivedReason: Replaced by B/);
  // Leaving archived removes it (the key table allows it only there).
  const back = stageProjectText(archived, { stage: "building" });
  assert.ok(!back.includes("archivedReason"));
  assert.match(back, /stage: building/);
  // Any other stage drops a stray reason even if the caller passed one.
  assert.ok(
    !stageProjectText(archived, { stage: "testing", reason: "x" }).includes(
      "archivedReason",
    ),
  );
});

test("stageProjectText refuses an unknown stage and a text that is not one mapping", () => {
  const text = "name: A\nstage: planning\n";
  for (const stage of ["done", "Planning", "", undefined, null])
    assert.equal(
      code(() => stageProjectText(text, { stage })),
      "invalid-input",
      String(stage),
    );
  assert.equal(
    code(() => stageProjectText("- a\n", { stage: "testing" })),
    "invalid-input",
  );
  assert.equal(
    code(() => stageProjectText("a: 1\na: 2\n", { stage: "testing" })),
    "invalid-input",
  );
});

test("stageSummary names the new stage; projectMembers lists owner and contributors once each", () => {
  assert.equal(stageSummary("testing"), "Moved to Testing");
  assert.equal(stageSummary("archived"), "Moved to Archived");
  const THIRD = "33333333-3333-4333-8333-333333333333";
  assert.deepEqual(
    projectMembers({
      owner: { subject: OWNER },
      contributors: [
        { subject: OTHER },
        { subject: OWNER },
        { subject: THIRD },
        { subject: OTHER },
        {},
        null,
      ],
    }),
    [OWNER, OTHER, THIRD],
  );
  assert.deepEqual(projectMembers({}), []);
  assert.deepEqual(projectMembers(undefined), []);
  assert.deepEqual(projectMembers({ owner: { subject: OWNER } }), [OWNER]);
});

test("firstRelease reads the first level-two heading of the form `<version> — <date>`", () => {
  assert.deepEqual(
    firstRelease(
      "# Releases\n\n## 1.2.0 — 2026-10-01\n\n- x\n## 1.1 — 2026-09-01",
    ),
    {
      version: "1.2.0",
      date: "2026-10-01",
    },
  );
  assert.deepEqual(
    firstRelease("---\nkind: release-notes\n---\n## v2 - 2026-01-31\n"),
    { version: "v2", date: "2026-01-31" },
  );
  // A drafted heading above the newest release is skipped (owner decision 2026-10-28).
  assert.deepEqual(
    firstRelease("## Next release — 2026-10-28\n\n## 1.0 — 2026-10-01\n"),
    {
      version: "1.0",
      date: "2026-10-01",
    },
  );
  assert.equal(firstRelease("# Only a title\n"), null);
  assert.equal(firstRelease("### 1.0 — 2026-10-01\n"), null);
  assert.equal(firstRelease("## 1.0 — 1 October\n"), null);
  assert.equal(firstRelease(null), null);
  // DG-262: a heading id the editor adds is not part of the date; a version
  // longer than 64 characters is not a release version.
  assert.deepEqual(firstRelease("## v1.4.0 — 2026-10-27 {#s-abc}\n"), {
    version: "v1.4.0",
    date: "2026-10-27",
  });
  assert.deepEqual(firstRelease(`## v${"1".repeat(63)} — 2026-10-27\n`), {
    version: `v${"1".repeat(63)}`,
    date: "2026-10-27",
  });
  assert.equal(firstRelease(`## v${"1".repeat(64)} — 2026-10-27\n`), null);
});

test("DG-262: nextReleaseVersion increments the last number, else starts at v0.1.0", () => {
  assert.equal(nextReleaseVersion("v1.2.3"), "v1.2.4");
  assert.equal(nextReleaseVersion("2.0-beta.1"), "2.0-beta.2");
  assert.equal(nextReleaseVersion("v1.09"), "v1.10");
  assert.equal(nextReleaseVersion("v1.2.9-rc"), "v1.2.10-rc");
  assert.equal(nextReleaseVersion(undefined), "v0.1.0");
  assert.equal(nextReleaseVersion("Next"), "v0.1.0");
});

test("DG-262: addReleaseText puts the release above the first release and keeps every other byte", () => {
  const front = "---\nkind: release-notes\ntitle: Atlas releases\n---\n";
  const before = `${front}\nIntro.\n\n## v1.0.0 — 2026-10-01 {#s-a}\n\n- **New** Maps\n`;
  const added = addReleaseText(before, {
    date: "2026-10-27",
    changes: [{ type: "fixed", text: "  Rivers  " }, { text: "Plain change" }],
  });
  assert.equal(added.version, "v1.0.1");
  assert.equal(added.date, "2026-10-27");
  assert.equal(
    added.text,
    `${front}\nIntro.\n\n## v1.0.1 — 2026-10-27\n\n- **Fixed** Rivers\n- Plain change\n\n## v1.0.0 — 2026-10-01 {#s-a}\n\n- **New** Maps\n`,
  );
  assert.deepEqual(firstRelease(added.text), {
    version: "v1.0.1",
    date: "2026-10-27",
  });
  // An empty document gets the release with one empty bullet; CRLF stays.
  assert.equal(
    addReleaseText(front, { version: "v2", date: "2026-10-27" }).text,
    `${front}## v2 — 2026-10-27\n\n- \n`,
  );
  const crlf = addReleaseText("Intro.\r\n", {
    version: "v1",
    date: "2026-10-27",
  });
  assert.equal(crlf.text, "Intro.\r\n\r\n## v1 — 2026-10-27\r\n\r\n- \r\n");
  // A heading inside a code fence is not a release.
  const fenced = addReleaseText("```\n## v9 — 2026-01-01\n```\n", {
    version: "v1",
    date: "2026-10-27",
  });
  assert.ok(fenced.text.startsWith("```\n## v9"));
  for (const bad of [
    { date: "27.10.2026" },
    { date: "2026-10-27", version: "two" },
    { date: "2026-10-27", version: `v${"1".repeat(64)}` },
    { date: "2026-10-27", changes: [{ text: "a\nb" }] },
    { date: "2026-10-27", changes: [{ type: "broke", text: "x" }] },
    {
      date: "2026-10-27",
      changes: Array.from({ length: 101 }, () => ({ text: "x" })),
    },
  ])
    assert.equal(
      code(() => addReleaseText(front, bad)),
      "invalid-input",
      JSON.stringify(bad),
    );
});

test("DG-262: contributorsProjectText and ownerProjectText keep the author's comments; the new owner leaves contributors", () => {
  const text = newProjectText({
    name: "Atlas",
    slug: "atlas",
    type: "software",
    ownerId: OWNER,
  }).replace("name: Atlas", "name: Atlas # the product");
  const people = contributorsProjectText(text, [
    { subject: OTHER, since: "2026-10-27" },
  ]);
  assert.match(people, /# the product/);
  const inspected = inspectProfileDescriptor("project", people);
  assert.equal(inspected.valid, true, JSON.stringify(inspected.diagnostics));
  assert.deepEqual(inspected.profile.contributors, [
    { subject: OTHER, since: "2026-10-27" },
  ]);
  const handed = inspectProfileDescriptor(
    "project",
    ownerProjectText(people, OTHER),
  ).profile;
  assert.deepEqual(handed.owner, { subject: OTHER });
  assert.equal(handed.contributors, undefined);
  assert.equal(
    inspectProfileDescriptor("project", contributorsProjectText(people, []))
      .profile.contributors,
    undefined,
  );
});

test("project search fields: slug, summary, type, stage, tags, link labels and attributes; never people or references", () => {
  const text = [
    "name: Atlas",
    "slug: atlas-maps",
    "type: research",
    "stage: testing",
    "summary: Diagram workspace",
    "tags: [geo, ai]",
    "links:",
    "  - {label: Source code, url: 'https://example.test/x', kind: github}",
    "attributes: {team: Platform, size: 3, regions: [emea, amer]}",
    `owner: {subject: ${OWNER}}`,
    `contributors: [{subject: ${OTHER}, since: 2026-01-01}]`,
    "image: ws/33333333-3333-4333-8333-333333333333",
    "",
  ].join("\n");
  const index = spec.searchIndexText(text, "project");
  for (const word of [
    "atlas-maps",
    "diagram workspace",
    "research",
    "testing",
    "geo",
    "source code",
    "team",
    "platform",
    "emea",
    "3",
  ])
    assert.ok(index.includes(word), word);
  for (const hidden of [OWNER, OTHER, "33333333", "example.test"])
    assert.ok(!index.includes(hidden), hidden);
  const match = (query, kind = "project") =>
    spec.matchDocumentText({ title: "Atlas", text, query, kind }) !== null;
  assert.equal(match("workspace emea"), true);
  assert.equal(match("geo"), true);
  assert.equal(match(OWNER.slice(0, 8)), false);
  // Read as a diagram, the same text offers none of the project's fields.
  assert.equal(match("emea", "architecture"), false);
});

/** A transaction that holds one folder's owners and grants. */
function fakeTx({ ownerIds, grants }) {
  const calls = [];
  const subjects = {
    [OWNER]: { id: OWNER, objectId: "obj-owner" },
    [OTHER]: { id: OTHER, objectId: "obj-other" },
  };
  return {
    calls,
    tx: {
      subjects: { get: async (id) => subjects[id] },
      projects: { grantsOf: async () => structuredClone(grants) },
      folders: {
        get: async () => ({
          id: "f",
          version: "4",
          accessMode: "inherited",
          ownerIds: [...ownerIds],
        }),
        replacePolicy: async (input) => calls.push(input),
      },
    },
  };
}
const actor = { id: OWNER, sessionId: "s" };
const requestId = "33333333-3333-4333-8333-333333333333";
const grant = (objectId, role) => ({
  id: `g-${objectId}`,
  role,
  principal: { tenantId: "t", type: "user", objectId },
});

test("grantOwner makes a new owner both a folder-owner grant holder and one of the folder's owners", async () => {
  const fresh = fakeTx({
    ownerIds: [OWNER],
    grants: [grant("obj-owner", "folder-owner")],
  });
  await grantOwner(fresh.tx, {
    actor,
    tenantId: "t",
    folderId: "f",
    subjectId: OTHER,
    requestId,
  });
  assert.equal(fresh.calls.length, 1);
  assert.deepEqual(fresh.calls[0].ownerIds, [OWNER, OTHER]);
  assert.deepEqual(
    fresh.calls[0].grants.map((g) => [g.principal.objectId, g.role]),
    [
      ["obj-owner", "folder-owner"],
      ["obj-other", "folder-owner"],
    ],
  );
  // A contributor grant is raised, and the owner list follows.
  const raised = fakeTx({
    ownerIds: [OWNER],
    grants: [grant("obj-other", "contributor")],
  });
  await grantOwner(raised.tx, {
    actor,
    tenantId: "t",
    folderId: "f",
    subjectId: OTHER,
    requestId,
  });
  assert.deepEqual(raised.calls[0].ownerIds, [OWNER, OTHER]);
  assert.equal(raised.calls[0].grants[0].role, "folder-owner");
  // A folder-owner grant without a place among the owners still gains it.
  const unlisted = fakeTx({
    ownerIds: [OWNER],
    grants: [grant("obj-other", "folder-owner")],
  });
  await grantOwner(unlisted.tx, {
    actor,
    tenantId: "t",
    folderId: "f",
    subjectId: OTHER,
    requestId,
  });
  assert.deepEqual(unlisted.calls[0].ownerIds, [OWNER, OTHER]);
  // Holding both: nothing is written.
  const both = fakeTx({
    ownerIds: [OWNER, OTHER],
    grants: [grant("obj-other", "folder-owner")],
  });
  await grantOwner(both.tx, {
    actor,
    tenantId: "t",
    folderId: "f",
    subjectId: OTHER,
    requestId,
  });
  assert.equal(both.calls.length, 0);
});
