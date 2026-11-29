// DG-352: the organization-words guard. Each case builds a small git repository with one
// pack that declares guard words and runs the real check on it.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  OrganizationPackError,
  validatePackManifest,
} from "../../server/organization-pack.mjs";
import {
  findOrganizationWords,
  readGuard,
} from "../check-organization-words.mjs";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

const script = fileURLToPath(
  new URL("../check-organization-words.mjs", import.meta.url),
);

function repository(t, files, guard) {
  const root = mkdtempSync(path.join(tmpdir(), "atlas-words-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  if (guard !== undefined)
    write(
      "pack/acme/pack.json",
      JSON.stringify({
        id: "acme",
        contract: 2,
        atlas: ">=0.1.0 <1.0.0",
        guard,
      }),
    );
  for (const [file, text] of Object.entries(files)) write(file, text);
  execFileSync("git", ["-C", root, "init", "-q"]);
  return { root, write };
}

const run = (root) =>
  spawnSync(process.execPath, [script, "--root", root], { encoding: "utf8" });

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

test("a clean repository passes; the pack itself may name its organization", (t) => {
  const { root } = repository(
    t,
    {
      "src/app.ts": "export const name = 'Atlas';\n",
      "pack/acme/theme.css": "/* Acme Corp colours */\n",
    },
    { words: ["acme", "Roadrunner Ltd"] },
  );
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(
    result.stdout,
    /none outside the organization packs \(2 words from acme\)/,
  );
});

test("a planted word fails the check, whatever its letter case, tracked or not", (t) => {
  const { root, write } = repository(
    t,
    { "src/app.ts": "export const name = 'Atlas';\n" },
    { words: ["acme", "Roadrunner Ltd"] },
  );
  assert.equal(run(root).status, 0);
  // Untracked, mixed case, on line 2.
  write("src/planted.ts", "// fine\n// built for ACME staff\n");
  let result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/planted\.ts:2: \/\/ built for ACME staff/);
  assert.match(result.stderr, /1 hit\(s\) in 1 file\(s\)/);
  // Tracked, a word with a space in it.
  execFileSync("git", ["-C", root, "add", "-A"]);
  write("docs/guide.md", "Hosted by roadrunner ltd.\n");
  result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /docs\/guide\.md:1: Hosted by roadrunner ltd\./);
  assert.match(result.stderr, /2 hit\(s\) in 2 file\(s\)/);
});

test("a pack that declares no words is checked like any other folder", (t) => {
  const { root } = repository(
    t,
    {
      "pack/acme/theme.css": "/* Acme colours */\n",
      "pack/neutral/pack.json": JSON.stringify({
        id: "neutral",
        contract: 2,
        atlas: ">=0.1.0 <1.0.0",
      }),
      "pack/neutral/theme.css": "/* --vendor-acme-tint */\n",
      "pack/README.md": "Written for Acme.\n",
    },
    { words: ["acme"] },
  );
  assert.deepEqual(
    findOrganizationWords(root)
      .map((hit) => `${hit.path}:${hit.line}`)
      .sort(),
    ["pack/README.md:1", "pack/neutral/theme.css:1"],
  );
  assert.equal(run(root).status, 1);
});

test("a file name that carries a word is a hit", (t) => {
  const { root } = repository(
    t,
    { "scripts/import-acme-icons.mjs": "export {};\n" },
    { words: ["acme"] },
  );
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /scripts\/import-acme-icons\.mjs: file name/);
});

test("allowed history folders and files are outside the check; their siblings are not", (t) => {
  const { root } = repository(
    t,
    {
      "planning/item.md": "Acme rollout\n",
      "docs/findings/2026.md": "Seen at Acme\n",
      "notes/history.md": "Acme, 2025\n",
      "docs/guide.md": "Acme guide\n",
      "planning-notes.md": "Acme\n",
    },
    {
      words: ["acme"],
      allow: ["planning/", "docs/findings/", "notes/history.md"],
    },
  );
  const hits = findOrganizationWords(root).map((hit) => hit.path);
  assert.deepEqual(hits.sort(), ["docs/guide.md", "planning-notes.md"]);
});

test("a pinned file is exempt only while its content is exactly the pinned content", (t) => {
  const migration = "-- seeds the acme collection\n";
  const { root, write } = repository(
    t,
    {
      "server/migrations/014.sql": migration,
      "server/migrations/015.sql": "-- acme\n",
    },
    {
      words: ["acme"],
      pinned: { "server/migrations/014.sql": sha256(migration) },
    },
  );
  assert.deepEqual(
    findOrganizationWords(root).map((hit) => `${hit.path}:${hit.reason}`),
    ["server/migrations/015.sql:content"],
  );
  write("server/migrations/014.sql", `${migration}-- more acme\n`);
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /server\/migrations\/014\.sql: pinned in a pack's guard section, but its content changed/,
  );
  rmSync(path.join(root, "server/migrations/014.sql"));
  assert.match(run(root).stderr, /014\.sql: pinned .* the file is gone/);
});

test("an ignored string hides only itself: the word beside it on the same line is still a hit", (t) => {
  const { root, write } = repository(
    t,
    {
      "src/icons.ts": "import { PacMenu } from 'icons';\n",
      "src/PacMenu.ts": "export {};\n",
    },
    { words: ["acme"], ignore: ["PacMenu"] },
  );
  assert.equal(run(root).status, 0);
  const plain = repository(
    t,
    { "src/icons.ts": "import { PacMenu } from 'icons';\n" },
    { words: ["acme"] },
  );
  assert.equal(run(plain.root).status, 1);
  write("src/icons.ts", "import { PacMenu } from 'icons'; // for Acme\n");
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/icons\.ts:1:/);
});

test("without guard words there is nothing to check", (t) => {
  const none = repository(t, { "src/app.ts": "acme\n" }, undefined);
  assert.deepEqual(readGuard(none.root).words, []);
  const result = run(none.root);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /no pack declares guard words/);
  const empty = repository(t, { "src/app.ts": "acme\n" }, { words: [] });
  assert.equal(run(empty.root).status, 0);
});

test("several packs: every pack's words are checked", (t) => {
  const { root, write } = repository(
    t,
    { "src/a.ts": "for acme\n", "src/b.ts": "for globex\n" },
    { words: ["acme"] },
  );
  write(
    "pack/globex/pack.json",
    JSON.stringify({
      id: "globex",
      contract: 2,
      atlas: ">=0.1.0 <1.0.0",
      guard: { words: ["globex"] },
    }),
  );
  assert.deepEqual(
    findOrganizationWords(root)
      .map((hit) => hit.path)
      .sort(),
    ["src/a.ts", "src/b.ts"],
  );
});

test("the pack contract takes words, digested words, allowed history, pinned files and ignored strings, and nothing else", () => {
  const neutral = JSON.parse(
    readFileSync(path.join(repoRoot, "pack/neutral/pack.json"), "utf8"),
  );
  const withGuard = (guard) => ({ ...neutral, guard });
  const pin = "a".repeat(64);
  assert.doesNotThrow(() =>
    validatePackManifest(
      withGuard({
        words: ["acme"],
        allow: ["planning/", "notes/old history.md"],
        pinned: { "server/migrations/014.sql": pin },
        ignore: ["PacMenu"],
        wordDigests: [pin],
      }),
      { id: "neutral" },
    ),
  );
  for (const guard of [
    { words: ["a"] },
    { words: "acme" },
    { allow: ["/absolute/"] },
    { allow: ["docs/../pack/"] },
    { pinned: { "a.sql": "not-a-hash" } },
    { pinned: { "../a.sql": pin } },
    { ignore: ["a"] },
    { ignore: "PacMenu" },
    { wordDigests: ["acme"] },
    { wordDigests: ["A".repeat(64)] },
    { wordDigests: pin },
    { exclude: ["src/"] },
  ])
    assert.throws(
      () => validatePackManifest(withGuard(guard), { id: "neutral" }),
      OrganizationPackError,
      JSON.stringify(guard),
    );
});

test("a digested word is found as a whole word without the word being written down", (t) => {
  const { root, write } = repository(
    t,
    { "planning/item.md": "Plain text.\n" },
    { wordDigests: [sha256("globex")] },
  );
  let result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0 words and 1 digested words from acme/);
  write("planning/new.md", "line one\nShipped to GLOBEX first.\n");
  write("src/ui.ts", "const globexTheme = 1; // GlobexTheme\n");
  write("notes/globex-rollout.md", "nothing here\n");
  // Not whole words: a longer word that only contains it.
  write("src/other.ts", "const globexville = 'subglobex';\n");
  result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /planning\/new\.md:2: Shipped to GLOBEX first\./);
  assert.match(result.stderr, /src\/ui\.ts:1:/);
  assert.match(result.stderr, /notes\/globex-rollout\.md: file name/);
  assert.doesNotMatch(result.stderr, /src\/other\.ts/);
  assert.match(result.stderr, /3 hit\(s\) in 3 file\(s\)/);
});

test("a digest-only pack keeps its own folder in the check, and pins and ignores still apply", (t) => {
  const migration = "-- seeds the globex collection\n";
  const { root, write } = repository(
    t,
    {
      "server/migrations/014.sql": migration,
      "src/icons.ts": "import { GlobexMenu } from 'icons';\n",
    },
    {
      wordDigests: [sha256("globex")],
      pinned: { "server/migrations/014.sql": sha256(migration) },
      ignore: ["GlobexMenu"],
    },
  );
  assert.deepEqual(findOrganizationWords(root), []);
  write("pack/acme/theme.css", "/* Globex colours */\n");
  write("server/migrations/014.sql", `${migration}-- more\n`);
  assert.deepEqual(
    findOrganizationWords(root)
      .map((hit) => `${hit.path}:${hit.reason}`)
      .sort(),
    [
      "pack/acme/theme.css:content",
      "server/migrations/014.sql:pinned in a pack's guard section, but its content changed since the pin was recorded",
      "server/migrations/014.sql:content",
    ].sort(),
  );
});

test("text files are read for digested words, binary files are not", (t) => {
  const { root, write } = repository(
    t,
    {},
    { wordDigests: [sha256("globex")] },
  );
  write(
    "assets/logo.bin",
    Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(" globex ")]),
  );
  write("assets/logo.txt", "drawn for globex\n");
  assert.deepEqual(
    findOrganizationWords(root).map((hit) => hit.path),
    ["assets/logo.txt"],
  );
});

test("the neutral pack keeps a former name out by digest and exempts only the seven old migrations", () => {
  const guard = JSON.parse(
    readFileSync(path.join(repoRoot, "pack/neutral/pack.json"), "utf8"),
  ).guard;
  assert.equal(guard.words, undefined, "the neutral pack writes no name down");
  assert.ok(guard.wordDigests.length > 0);
  const pinned = Object.keys(guard.pinned);
  for (const file of pinned)
    assert.match(file, /^server\/managed\/migrations\/\d{3}-[a-z-]+\.sql$/);
  assert.deepEqual(
    pinned.map((file) => path.basename(file).slice(0, 3)).sort(),
    ["014", "015", "023", "061", "081", "093", "099"],
  );
});
