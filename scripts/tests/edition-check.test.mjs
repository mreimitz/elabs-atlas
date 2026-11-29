import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import * as atlas from "../atlas.mjs";
import { checkEdition } from "../edition-check.mjs";

const acme = new URL("./fixtures/pack-contract-2/acme/", import.meta.url)
  .pathname;
const template = new URL("../../edition-template/", import.meta.url).pathname;
const BUILDER = `sha256:${"a".repeat(64)}`;
const RUNTIME = `sha256:${"b".repeat(64)}`;
const made = [];
after(() =>
  made.forEach((dir) => rmSync(dir, { recursive: true, force: true })),
);

function declaration(overrides = {}) {
  return {
    edition: "acme",
    version: "2.3.0",
    atlas: {
      version: "0.4.0",
      builder: `registry.example/atlas/atlas-builder:0.4.0@${BUILDER}`,
      runtime: `node:22-bookworm-slim@${RUNTIME}`,
    },
    pack: "pack/acme",
    image: "registry.example/acme/acme-atlas",
    targets: ["compose"],
    ...overrides,
  };
}

/** An edition repository in a temp folder: the declaration, and the acme pack (edited by `packEdit`). */
function edition({ decl = declaration(), packEdit } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-edition-"));
  made.push(dir);
  mkdirSync(join(dir, "pack"));
  cpSync(acme, join(dir, "pack", "acme"), { recursive: true });
  if (packEdit) {
    const file = join(dir, "pack", "acme", "pack.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    packEdit(manifest);
    writeFileSync(file, JSON.stringify(manifest));
  }
  writeFileSync(join(dir, "atlas.edition.json"), JSON.stringify(decl));
  return dir;
}

function releaseManifest(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), "atlas-release-"));
  made.push(dir);
  const file = join(dir, "release-manifest.json");
  writeFileSync(
    file,
    JSON.stringify({
      version: "0.4.0",
      runtimeBase: `node:22-bookworm-slim@${RUNTIME}`,
      images: { "atlas-builder": BUILDER },
      ...overrides,
    }),
  );
  return file;
}

const problemsOf = (dir, manifestFile) =>
  checkEdition({ path: dir, manifestFile });

function only(result, text) {
  assert.equal(result.ok, false);
  assert.equal(result.problems.length, 1, result.problems.join("\n"));
  assert.ok(result.problems[0].includes(text), result.problems[0]);
}

test("a valid declaration, pack and matching release manifest pass", () => {
  const result = problemsOf(edition(), releaseManifest());
  assert.deepEqual(result.problems, []);
  assert.equal(result.ok, true);
  assert.deepEqual(result.notes, []);
});

test("the declaration file itself can be given instead of its folder", () => {
  const dir = edition();
  assert.equal(
    checkEdition({ path: join(dir, "atlas.edition.json") }).ok,
    true,
  );
});

test("without a release manifest the digests are not compared, and it says so", () => {
  const result = problemsOf(edition());
  assert.equal(result.ok, true);
  assert.match(result.notes[0], /digests not compared/);
});

test("the template's own declaration validates against its schema", () => {
  // The template holds no pack yet, so the only problem is the missing pack.json; every
  // schema and value check passes.
  const result = checkEdition({ path: join(template, "atlas.edition.json") });
  assert.deepEqual(result.problems, [
    'atlas.edition.json: pack "pack/acme" holds no pack.json',
  ]);
});

test("a missing or unreadable declaration is named", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-edition-"));
  made.push(dir);
  only(checkEdition({ path: dir }), "atlas.edition.json: cannot be read");
  writeFileSync(join(dir, "atlas.edition.json"), "{nope");
  only(checkEdition({ path: dir }), "atlas.edition.json: is not valid JSON");
});

test("a missing required key is named", () => {
  const decl = declaration();
  delete decl.image;
  only(problemsOf(edition({ decl })), "image is missing");
});

test("an unknown key is named", () => {
  only(
    problemsOf(edition({ decl: declaration({ extra: 1 }) })),
    "extra is not a key",
  );
});

test("a malformed value is named with the key and the value", () => {
  const decl = declaration({ pack: "pack/Acme" });
  const result = problemsOf(edition({ decl }));
  assert.ok(
    result.problems.some(
      (p) => p.includes("pack") && p.includes('"pack/Acme"'),
    ),
  );
  const nonDigest = declaration();
  nonDigest.atlas.builder = "registry.example/atlas/atlas-builder:0.4.0";
  const second = problemsOf(edition({ decl: nonDigest }));
  assert.ok(
    second.problems.some(
      (p) => p.includes("atlas.builder") && p.includes("atlas-builder:0.4.0"),
    ),
  );
});

test("an edition ID different from the pack folder is refused", () => {
  const decl = declaration({ edition: "other" });
  only(problemsOf(edition({ decl })), 'must be "pack/other"');
});

test("a missing pack.json is named", () => {
  const dir = edition();
  rmSync(join(dir, "pack", "acme", "pack.json"));
  only(problemsOf(dir), 'pack "pack/acme" holds no pack.json');
});

test("a version outside the pack's range names the key and both versions", () => {
  const decl = declaration();
  decl.atlas.version = "1.4.2";
  const result = problemsOf(edition({ decl }));
  only(result, "atlas");
  assert.match(
    result.problems[0],
    /declares Atlas >=0\.1\.0 <1\.0\.0; this is Atlas 1\.4\.2/,
  );
});

for (const key of ["deploy", "local", "guard"]) {
  test(`a pack with a ${key} key is refused with the key named`, () => {
    const dir = edition({
      packEdit: (manifest) => {
        manifest[key] = {};
      },
    });
    const result = problemsOf(dir);
    assert.ok(
      result.problems.some((p) =>
        p.startsWith(`pack/acme/pack.json: ${key} is a source fork key`),
      ),
      result.problems.join("\n"),
    );
    assert.equal(result.ok, false);
  });
}

test("a pack with all three fork keys names each of them", () => {
  const dir = edition({
    packEdit: (manifest) => {
      manifest.deploy = {};
      manifest.local = {};
      manifest.guard = {};
    },
  });
  const named = problemsOf(dir).problems.filter((p) =>
    p.includes("source fork key"),
  );
  assert.equal(named.length, 3);
});

test("an invalid pack manifest is reported with the pack's own message", () => {
  const dir = edition({
    packEdit: (manifest) => {
      delete manifest.organization;
    },
  });
  const result = problemsOf(dir);
  assert.equal(result.ok, false);
  assert.ok(
    result.problems[0].startsWith("pack/acme/pack.json: Organization pack"),
  );
});

test("a wrong builder digest names the key and both digests", () => {
  const wrong = `sha256:${"c".repeat(64)}`;
  const result = problemsOf(
    edition(),
    releaseManifest({ images: { "atlas-builder": wrong } }),
  );
  only(result, "atlas.builder digest");
  assert.ok(
    result.problems[0].includes(BUILDER) && result.problems[0].includes(wrong),
  );
});

test("a wrong runtime digest names the key and both digests", () => {
  const wrong = `sha256:${"d".repeat(64)}`;
  const result = problemsOf(
    edition(),
    releaseManifest({ runtimeBase: `node:22-bookworm-slim@${wrong}` }),
  );
  only(result, "atlas.runtime digest");
  assert.ok(
    result.problems[0].includes(RUNTIME) && result.problems[0].includes(wrong),
  );
});

test("a release manifest of another version is refused", () => {
  only(
    problemsOf(edition(), releaseManifest({ version: "0.5.0" })),
    'atlas.version "0.4.0" is not the release manifest\'s version "0.5.0"',
  );
});

test("a release manifest without a builder digest cannot confirm the builder", () => {
  only(
    problemsOf(edition(), releaseManifest({ images: {} })),
    "atlas.builder cannot be compared",
  );
});

test("an unreadable release manifest is named", () => {
  only(
    problemsOf(edition(), join(tmpdir(), "no-such-release-manifest.json")),
    "cannot be read",
  );
});

function run(argv, packRoot) {
  const out = { stdout: "", stderr: "" };
  const code = atlas.main(argv, {
    stdout: (t) => (out.stdout += t),
    stderr: (t) => (out.stderr += t),
    run: () => {
      throw new Error("pack check --edition must not run a child process");
    },
    packRoot,
  });
  return { code, ...out };
}

test("atlas pack check --edition exits 0 on a valid edition", () => {
  const { code, stdout } = run(
    ["pack", "check", "--edition", edition(), "--manifest", releaseManifest()],
    "/nonexistent",
  );
  assert.equal(code, 0);
  assert.match(stdout, /Edition acme: declaration and pack are valid/);
});

test("atlas pack check --edition exits 1 and prints each problem", () => {
  const decl = declaration();
  decl.atlas.version = "1.4.2";
  const { code, stderr } = run(
    ["pack", "check", "--edition", edition({ decl })],
    "/nonexistent",
  );
  assert.equal(code, 1);
  assert.match(stderr, /this is Atlas 1\.4\.2/);
  assert.match(stderr, /Edition acme: 1 problem\./);
});

test("--manifest without --edition, and --edition with --pack, are wrong usage", () => {
  for (const argv of [
    ["pack", "check", "--manifest", "x.json"],
    ["pack", "check", "--edition", "x", "--pack", "acme"],
    ["pack", "check", "--edition"],
  ]) {
    const { code, stderr } = run(argv, "/nonexistent");
    assert.equal(code, 2, argv.join(" "));
    assert.match(stderr, /Usage: atlas/);
  }
});

test("a run without --manifest says in its success line that digests were not compared", () => {
  const { code, stdout } = run(["pack", "check", "--edition", edition()], "/x");
  assert.equal(code, 0);
  assert.equal(
    stdout,
    "Edition acme: declaration and pack are valid (digests not compared: no --manifest).\n",
  );
});
