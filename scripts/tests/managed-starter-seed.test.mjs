import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { starterContentFiles } from "../build-managed.mjs";
import { layeredWorkspace } from "./helpers/layered-workspace.mjs";
import {
  STARTER_FOLDERS,
  readStarterContent,
  seedStarterContent,
  starterContentRoot,
  storyText,
} from "../../server/managed/starter-seed.mjs";
import {
  STARTER_CONTENT_BATCH_MS,
  STARTER_CONTENT_EVIDENCE_MARGIN_MS,
  createStarterContentServices,
  starterBatchBudget,
} from "../../server/managed/starter-content-services.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const workspaceRoot = layeredWorkspace();

test("DG-109: the release copy is <app>/starter-content/, beside server/", () => {
  assert.equal(starterContentRoot(), join(repoRoot, "starter-content/"));
});

test("DG-109: the seed reads exactly the files the image stages, byte for byte", async () => {
  const files = await readStarterContent(workspaceRoot);
  // Every file belongs to a starter group; which groups a pack fills is its own check.
  for (const file of files)
    assert.ok(Object.hasOwn(STARTER_FOLDERS, file.group), file.path);
  assert.deepEqual(
    files.map((f) => `workspace/${f.path}`).sort(),
    await starterContentFiles(repoRoot),
  );
  for (const file of files)
    assert.equal(
      file.yaml,
      await readFile(join(workspaceRoot, file.path), "utf8"),
      file.path,
    );
});

test("DG-109: only YAML below the three groups is read; dot files, links and other files are not", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const write = async (path, text) => {
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), text);
  };
  await write("examples/a.yaml", "title: A\n");
  await write("examples/a.thumb.png", "png");
  await write("examples/.hidden.yaml", "title: Hidden\n");
  await write("examples/.git/b.yaml", "title: Hidden too\n");
  await write("components/Acme/c.yaml", "title: C\n");
  await write("diagrams/mine.yaml", "title: Mine\n");
  await write("outside.yaml", "title: Outside\n");
  await symlink(join(dir, "outside.yaml"), join(dir, "templates.yaml"));
  await mkdir(join(dir, "templates"));
  await symlink(join(dir, "outside.yaml"), join(dir, "templates/link.yaml"));
  await write("templates/broken.yaml", "title: [unclosed\n");
  const files = await readStarterContent(dir);
  assert.deepEqual(
    files.map((f) => [f.path, f.title]),
    [
      ["components/Acme/c.yaml", "C"],
      ["templates/broken.yaml", "broken"],
      ["examples/a.yaml", "A"],
    ],
  );
});

test("DG-228: a story starter's path references become the seeded documents' own, nothing else changes", () => {
  const id = "0b9c7a52-3f1e-4c7d-9a8e-2d4f6b1c3e5a";
  const yaml = [
    "---",
    "template: corporate",
    "story:",
    "  scenes:",
    "    - {type: diagram, id: sc-a, ref: ws/examples/lake}",
    "    - {type: diagram, id: sc-b, ref: ws/examples/lakehouse}",
    "    - {type: diagram, id: sc-c, ref: ws/examples/lake/part}",
    '    - {type: diagram, id: sc-d, ref: "ws/examples/lake.yaml"}',
    "---",
    "",
    "--- {#s-a layout=title-content}",
    "# ref: ws/examples/lake in a slide is prose",
    "",
  ].join("\n");
  const file = { yaml, wsRefs: ["ws/templates/t", "ws/examples/lake"] };
  const text = storyText(file, new Map([["ws/examples/lake", id]]));
  // Only an exact front matter reference (with or without `.yaml`), never one
  // it is a prefix of, nor the same words in a slide; the template reference
  // has no document in the map.
  assert.equal(
    text,
    yaml
      .replace("ref: ws/examples/lake}", `ref: ws/${id}}`)
      .replace('ref: "ws/examples/lake.yaml"', `ref: "ws/${id}"`),
  );
  assert.ok(text.includes("ref: ws/examples/lakehouse}"));
  assert.ok(text.includes("ref: ws/examples/lake/part}"));
  assert.ok(text.includes("# ref: ws/examples/lake in a slide is prose"));
  // Without a document for it the text is the file's own.
  assert.equal(storyText(file, new Map()), yaml);
});

test("DG-222: the shape decides, not the file name; a diagram declaring a kind stays a diagram", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-template-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const shaped =
    "template: brand-a\nversion: 1.0.0\nlayouts: {}\nprimitives: {}\n";
  for (const [path, text] of [
    ["templates/brand.yaml", shaped],
    ["templates/plain.story-template.yaml", "title: Plain\n"],
    ["templates/with-kind.yaml", `kind: architecture\n${shaped}`],
  ]) {
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), text);
  }
  const files = await readStarterContent(dir);
  assert.deepEqual(
    files.map((f) => [f.path, f.kind, f.title]),
    [
      ["templates/brand.yaml", "story-template", "brand-a"],
      ["templates/plain.story-template.yaml", "diagram", "Plain"],
      ["templates/with-kind.yaml", "diagram", "with-kind"],
    ],
  );
});

test("DG-140: Markdown is read only in the templates group", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "atlas-starter-md-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const path of [
    "examples/notes.md",
    "components/readme.md",
    "templates/my-doc-template.md",
    "templates/.hidden.md",
  ]) {
    await mkdir(join(dir, path, ".."), { recursive: true });
    await writeFile(join(dir, path), "---\ntitle: ignored\n---\n# Hi\n");
  }
  const files = await readStarterContent(dir);
  assert.deepEqual(
    files.map((f) => [f.path, f.kind, f.title]),
    [["templates/my-doc-template.md", "doc", "My doc template"]],
  );
});

test("DG-109: a recorded completion stops the seed before anyone signs in", async () => {
  const events = [];
  const result = await seedStarterContent({
    store: null,
    tenantId: "00000000-0000-4000-8000-000000000000",
    directory: null,
    administratorEvidence: null,
    signIn: () => assert.fail("must not sign in"),
    root: workspaceRoot,
    logger: (entry) => events.push(entry),
    completion: {
      done: async () => true,
      record: () => assert.fail("must not record"),
    },
  });
  assert.deepEqual(result, { folders: {}, items: [] });
  assert.deepEqual(
    events.map((e) => [e.event, e.reason]),
    [["starter-seed-skipped", "complete"]],
  );
});

test("DG-109: a hosted batch's budget lets the first starter through, then stops at its count, its time or its evidence", async () => {
  let now = 1000;
  const clock = () => now;
  const actor = (expiresAt, writableUntil) => ({ expiresAt, writableUntil });
  const asks = async (pause, n) => {
    const out = [];
    for (let i = 0; i < n; i++) out.push(await pause());
    return out;
  };
  // By count.
  assert.deepEqual(
    await asks(
      starterBatchBudget({
        actor: actor(1e9, 1e9),
        clock,
        batchMs: 8000,
        batchItems: 2,
      }),
      3,
    ),
    [false, false, true],
  );
  // By time: nothing further once batchMs has passed.
  let pause = starterBatchBudget({ actor: actor(1e9, 1e9), clock });
  assert.equal(await pause(), false);
  now += STARTER_CONTENT_BATCH_MS - 1;
  assert.equal(await pause(), false);
  now += 1;
  assert.equal(await pause(), true);
  // By evidence: the writable window ends within the margin.
  now = 1000;
  pause = starterBatchBudget({
    actor: actor(1e9, now + STARTER_CONTENT_EVIDENCE_MARGIN_MS + 500),
    clock,
  });
  assert.equal(await pause(), false);
  now += 499;
  assert.equal(await pause(), false);
  now += 1;
  assert.equal(await pause(), true);
  // Evidence already near its end: the first starter still proceeds, no further one.
  pause = starterBatchBudget({ actor: actor(now + 10, now + 10), clock });
  assert.deepEqual(await asks(pause, 2), [false, true]);
});

test("DG-109: the hosted batch configuration is bounded by the request timeout", () => {
  for (const bad of [
    { batchMs: 0 },
    { batchMs: STARTER_CONTENT_BATCH_MS + 1 },
    { batchItems: 0 },
    { batchItems: 1.5 },
  ])
    assert.throws(
      () => createStarterContentServices({ ...bad }),
      /Invalid starter content batch/,
      JSON.stringify(bad),
    );
});
