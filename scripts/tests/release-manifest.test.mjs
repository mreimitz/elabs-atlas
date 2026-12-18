// DG-389 D3: the release manifest and the release-note skeleton (contract A5/A6).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildManifest,
  IMAGE_ORDER,
  migrationsAdded,
  NOTE_HEADINGS,
  releaseNote,
  validateManifest,
} from "../release/manifest.mjs";
import { releaseFacts } from "../release/version.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixtures = join(root, "scripts/tests/fixtures/release-artifact");
const script = join(root, "scripts/release/manifest.mjs");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const digest = (c) => `sha256:${c.repeat(64)}`;
const images = {
  atlas: digest("1"),
  "atlas-ops": digest("2"),
  "atlas-render": digest("3"),
};

const facts = () =>
  releaseFacts({
    channel: "stable",
    packageVersion: "1.4.2",
    commit: COMMIT,
    now: new Date(Date.UTC(2026, 0, 5, 3, 5, 7)),
    remote: "https://github.com/example/atlas.git",
  });

test("a manifest built from the release facts validates and names every image", () => {
  const manifest = buildManifest({
    facts: facts(),
    images,
    migrationAdded: [100, 101],
    previousReleaseRuns: true,
  });
  assert.deepEqual(validateManifest(manifest), []);
  assert.equal(manifest.build, "1.260105.30507");
  assert.equal(manifest.version, "1.4.2");
  assert.deepEqual(Object.keys(manifest.images), [
    "atlas",
    "atlas-ops",
    "atlas-render",
  ]);
  assert.deepEqual(manifest.migration, {
    added: [100, 101],
    previousReleaseRuns: true,
  });
});

test("atlas-builder is accepted but not required", () => {
  const manifest = buildManifest({
    facts: facts(),
    images: { ...images, "atlas-builder": digest("4") },
  });
  assert.deepEqual(validateManifest(manifest), []);
});

test("DG-528: atlas-local is accepted but not required, and listed last", () => {
  const manifest = buildManifest({
    facts: facts(),
    images: {
      "atlas-local": digest("5"),
      ...images,
      "atlas-builder": digest("4"),
    },
  });
  assert.deepEqual(validateManifest(manifest), []);
  assert.deepEqual(Object.keys(manifest.images), [
    "atlas",
    "atlas-ops",
    "atlas-render",
    "atlas-builder",
    "atlas-local",
  ]);
  // Manifests written before atlas-local existed stay valid; an unknown image does not.
  assert.deepEqual(
    validateManifest(buildManifest({ facts: facts(), images })),
    [],
  );
  assert.notDeepEqual(
    validateManifest(
      buildManifest({
        facts: facts(),
        images: { ...images, "atlas-other": digest("6") },
      }),
    ),
    [],
  );
});

test("DG-578: atlas-convert is accepted but not required, and listed after atlas-local", () => {
  const manifest = buildManifest({
    facts: facts(),
    images: {
      "atlas-convert": digest("6"),
      "atlas-local": digest("5"),
      ...images,
      "atlas-builder": digest("4"),
    },
  });
  assert.deepEqual(validateManifest(manifest), []);
  // Every release builds, smokes and pushes it: release.mjs refuses a push without a digest
  // for each image of this list.
  assert.deepEqual(IMAGE_ORDER.slice(-2), ["atlas-local", "atlas-convert"]);
  assert.deepEqual(Object.keys(manifest.images), [
    "atlas",
    "atlas-ops",
    "atlas-render",
    "atlas-builder",
    "atlas-local",
    "atlas-convert",
  ]);
  // A manifest written before atlas-convert existed stays valid.
  assert.deepEqual(
    validateManifest(
      buildManifest({
        facts: facts(),
        images: { ...images, "atlas-local": digest("5") },
      }),
    ),
    [],
  );
  assert.notDeepEqual(
    validateManifest(
      buildManifest({
        facts: facts(),
        images: { ...images, "atlas-convert": "sha256:short" },
      }),
    ),
    [],
  );
});

test("a missing required image digest is refused, and named", () => {
  for (const name of Object.keys(images)) {
    const partial = { ...images };
    delete partial[name];
    const problems = validateManifest(
      buildManifest({ facts: facts(), images: partial }),
    );
    assert.ok(
      problems.some((p) => p.includes(name) && p.includes("no digest")),
      `${name}: ${problems.join("; ")}`,
    );
  }
});

test("a malformed digest, an unknown image and a bad build are refused", () => {
  assert.notDeepEqual(
    validateManifest(
      buildManifest({
        facts: facts(),
        images: { ...images, atlas: "sha256:abc" },
      }),
    ),
    [],
  );
  assert.notDeepEqual(
    validateManifest(
      buildManifest({
        facts: facts(),
        images: { ...images, other: digest("5") },
      }),
    ),
    [],
  );
  for (const build of [
    "1.260105.030507",
    "1.1234567.5",
    "1.01.5",
    "2.260105.30507",
    "1.a.b",
  ]) {
    const manifest = buildManifest({ facts: { ...facts(), build }, images });
    assert.notDeepEqual(validateManifest(manifest), [], build);
  }
});

test("the example manifest fixture validates against schema/release-manifest.v1.json", () => {
  const example = JSON.parse(
    readFileSync(join(fixtures, "release-manifest.example.json"), "utf8"),
  );
  assert.deepEqual(validateManifest(example), []);
});

const headings = (text) =>
  [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1]);

test("the note skeleton carries every A6 heading, in the example's order", () => {
  const example = readFileSync(
    join(fixtures, "release-note.example.md"),
    "utf8",
  );
  assert.deepEqual(headings(example), NOTE_HEADINGS);
  const manifest = buildManifest({
    facts: facts(),
    images,
    migrationAdded: [100, 101],
    previousReleaseRuns: true,
  });
  const note = releaseNote(manifest);
  assert.deepEqual(headings(note), headings(example));
  assert.ok(note.startsWith("# Atlas 1.4.2\n"));
  assert.match(note, /- Build: 1\.260105\.30507\n/);
  assert.match(note, new RegExp(`- Commit: ${COMMIT}\\n`));
  assert.match(note, /Schema versions 100 and 101 are added\./);
  assert.match(note, /- Pack contract: none \(/);
  assert.match(note, /## Changes\n\n- TODO/);
  for (const [name, d] of Object.entries(images))
    assert.ok(note.includes(`- ${name}: ${d}`), name);
});

test("the note reproduces the example's wording for the example's manifest", () => {
  const example = readFileSync(
    join(fixtures, "release-note.example.md"),
    "utf8",
  );
  const manifest = JSON.parse(
    readFileSync(join(fixtures, "release-manifest.example.json"), "utf8"),
  );
  const note = releaseNote(manifest, {
    previousVersion: "1.4.1",
    changes:
      "- Fixed: a story with one scene no longer shows an empty route picker.",
  });
  const body = (text) => text.split("\n## ").slice(1).join("\n## ");
  assert.equal(body(note), body(example));
});

test("migration text covers none, one version and a release that cannot roll back", () => {
  const base = { facts: facts(), images };
  assert.match(releaseNote(buildManifest(base)), /## Migration\n\nNone\.\n/);
  assert.match(
    releaseNote(
      buildManifest({
        ...base,
        migrationAdded: [102],
        previousReleaseRuns: true,
      }),
    ),
    /Schema version 102 is added\./,
  );
  assert.match(
    releaseNote(
      buildManifest({
        ...base,
        migrationAdded: [102],
        previousReleaseRuns: false,
      }),
    ),
    /does not run against the migrated database \(no rollback\)/,
  );
});

test("migrationsAdded diffs migration file names", () => {
  assert.deepEqual(
    migrationsAdded(
      [
        "server/managed/migrations/099-a.sql",
        "server/managed/migrations/100-b.sql",
      ],
      ["099-a.sql", "100-b.sql", "101-c.sql", "102-d.sql", "README.md"],
    ),
    [101, 102],
  );
  assert.deepEqual(migrationsAdded(["001-a.sql"], ["001-a.sql"]), []);
});

function run(args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

test("the CLI writes a validated manifest and note, and exits 0", () => {
  const out = mkdtempSync(join(tmpdir(), "release-manifest-"));
  const result = run([
    "--out-dir",
    out,
    "--channel",
    "edge",
    "--commit",
    COMMIT,
    "--image",
    `atlas=${images.atlas}`,
    "--image",
    `atlas-ops=${images["atlas-ops"]}`,
    "--image",
    `atlas-render=${images["atlas-render"]}`,
    "--migrations-added",
    "100,101",
    "--previous-release-runs",
    "true",
    "--contract-change",
    "api=adds one route",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(
    readFileSync(join(out, "release-manifest.json"), "utf8"),
  );
  assert.deepEqual(validateManifest(manifest), []);
  assert.equal(manifest.version, `0.0.0-edge.${COMMIT.slice(0, 12)}`);
  assert.deepEqual(manifest.migration.added, [100, 101]);
  assert.equal(manifest.contractChanges.api, "adds one route");
  const note = readFileSync(join(out, "release-note.md"), "utf8");
  assert.deepEqual(headings(note), NOTE_HEADINGS);
  assert.match(note, /- Hosted API: adds one route\./);
});

test("the CLI reads digests from a file", () => {
  const out = mkdtempSync(join(tmpdir(), "release-manifest-"));
  const file = join(out, "digests.json");
  writeFileSync(file, JSON.stringify(images));
  const result = run([
    "--out-dir",
    out,
    "--commit",
    COMMIT,
    "--digests",
    file,
    "--migrations-added",
    "",
  ]);
  assert.equal(result.status, 0, result.stderr);
});

test("the CLI refuses a missing digest with exit 1 and writes nothing", () => {
  const out = mkdtempSync(join(tmpdir(), "release-manifest-"));
  const result = run([
    "--out-dir",
    out,
    "--commit",
    COMMIT,
    "--image",
    `atlas=${images.atlas}`,
    "--image",
    `atlas-ops=${images["atlas-ops"]}`,
    "--migrations-added",
    "",
  ]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /atlas-render/);
  assert.match(result.stderr, /invalid/);
  assert.equal(spawnSync("ls", [out], { encoding: "utf8" }).stdout.trim(), "");
});

test("the CLI exits 2 on wrong usage and 1 on a refused value", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--out-dir", tmpdir(), "--bogus", "x"]).status, 2);
  assert.equal(
    run(["--out-dir", tmpdir(), "--digests", "a", "--image", "atlas=x"]).status,
    2,
  );
  const noMigrations = ["--migrations-added", ""];
  const badCommit = run([
    "--out-dir",
    tmpdir(),
    "--commit",
    "nope",
    "--image",
    "atlas=x",
    ...noMigrations,
  ]);
  assert.equal(badCommit.status, 1);
  assert.match(badCommit.stderr, /Commit must be 40 lowercase hex/);
  const badImage = run([
    "--out-dir",
    tmpdir(),
    "--commit",
    COMMIT,
    "--image",
    "atlas",
    ...noMigrations,
  ]);
  assert.equal(badImage.status, 1);
  assert.match(badImage.stderr, /--image atlas is not name=sha256/);
});

const cliBase = (out) => [
  "--out-dir",
  out,
  "--commit",
  COMMIT,
  "--digests",
  digestsFile(out),
];
function digestsFile(out) {
  const file = join(out, "digests.json");
  writeFileSync(file, JSON.stringify(images));
  return file;
}

test("added migrations need an explicit --previous-release-runs (exit 2)", () => {
  const out = mkdtempSync(join(tmpdir(), "release-manifest-"));
  const result = run([...cliBase(out), "--migrations-added", "100"]);
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /--previous-release-runs true\|false/);
  assert.equal(
    run([
      ...cliBase(out),
      "--migrations-added",
      "100",
      "--previous-release-runs",
      "false",
    ]).status,
    0,
  );
});

test("missing migration input exits 2; an empty --migrations-added means none", () => {
  const out = mkdtempSync(join(tmpdir(), "release-manifest-"));
  const missing = run(cliBase(out));
  assert.equal(missing.status, 2, missing.stdout + missing.stderr);
  assert.match(
    missing.stderr,
    /Give --previous <git ref> or --migrations-added/,
  );
  const none = run([...cliBase(out), "--migrations-added", ""]);
  assert.equal(none.status, 0, none.stderr);
  const manifest = JSON.parse(
    readFileSync(join(out, "release-manifest.json"), "utf8"),
  );
  assert.deepEqual(manifest.migration.added, []);
});

test("--previous diffs the migrations at --commit, not the working tree", () => {
  const git = (...args) =>
    spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout.trim();
  const added = git(
    "log",
    "--diff-filter=A",
    "-1",
    "--format=%H",
    "--",
    "server/managed/migrations/100-document-import-sources.sql",
  );
  assert.match(added, /^[0-9a-f]{40}$/);
  const names = (ref) =>
    git("ls-tree", "--name-only", ref, "server/managed/migrations/").split(
      "\n",
    );
  const expected = migrationsAdded(names(`${added}^`), names(added));
  assert.ok(expected.includes(100));
  const working = migrationsAdded(names(`${added}^`), names("HEAD"));
  assert.notDeepEqual(
    expected,
    working,
    "the commit must differ from the tree",
  );
  const out = mkdtempSync(join(tmpdir(), "release-manifest-"));
  const result = run([
    "--out-dir",
    out,
    "--commit",
    added,
    "--digests",
    digestsFile(out),
    "--previous",
    `${added}^`,
    "--previous-release-runs",
    "true",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(
    readFileSync(join(out, "release-manifest.json"), "utf8"),
  );
  assert.deepEqual(manifest.migration.added, expected);
});

test("a contract-change text that ends in a period gets no second period", () => {
  const manifest = buildManifest({
    facts: facts(),
    images,
    contractChanges: { api: "adds one route.", mcp: "none" },
  });
  const note = releaseNote(manifest);
  assert.match(note, /- Hosted API: adds one route\.\n/);
  assert.doesNotMatch(note, /\.\./);
});
