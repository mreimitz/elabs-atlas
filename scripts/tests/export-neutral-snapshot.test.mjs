// DG-353: the neutral snapshot export. Each case builds a small git repository with a neutral
// pack and one organization pack, exports it and checks the export with the real script.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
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
  exportNeutralSnapshot,
  snapshotExclusions,
  snapshotFiles,
  verifyNeutralSnapshot,
  walk,
} from "../export-neutral-snapshot.mjs";

const script = fileURLToPath(
  new URL("../export-neutral-snapshot.mjs", import.meta.url),
);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

const ARTWORK = "<svg><!-- supplied artwork --></svg>\n";
const MIGRATION = "-- seeds the acme collection\n";

function repository(t, extra = {}) {
  const base = mkdtempSync(path.join(tmpdir(), "atlas-neutral-export-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "source");
  const out = path.join(base, "export");
  const files = {
    "pack/neutral/pack.json": JSON.stringify({
      id: "neutral",
      contract: 2,
      atlas: ">=0.1.0 <1.0.0",
    }),
    "pack/acme/pack.json": JSON.stringify({
      id: "acme",
      contract: 2,
      atlas: ">=0.1.0 <1.0.0",
      guard: {
        words: ["acme"],
        allow: ["planning/", "docs/findings/", "notes/history.md"],
        pinned: { "server/migrations/014.sql": sha256(MIGRATION) },
        // Another vendor's symbol name that only happens to contain the word.
        ignore: ["Jacmel"],
      },
    }),
    "pack/acme/theme.css": "/* Acme colours */\n",
    "pack/acme/curation/acme-source-inventory.json": JSON.stringify({
      files: { "icons/logo.svg": sha256(ARTWORK) },
    }),
    "pack/README.md": "How packs work.\n",
    "planning/item.md": "Acme rollout\n",
    "docs/findings/2026.md": "Seen at Acme\n",
    "docs/guide.md": "A guide.\n",
    "notes/history.md": "Acme, 2025\n",
    "notes/today.md": "Nothing.\n",
    "src/app.ts": "export const name = 'Atlas';\n",
    "src/icons.ts": "export { Jacmel } from './symbols';\n",
    "server/migrations/014.sql": MIGRATION,
    ...extra,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
  const git = (...args) => execFileSync("git", ["-C", root, ...args]);
  git("init", "-q");
  git("add", "-A");
  // Untracked files never reach the export.
  writeFileSync(path.join(root, "src/scratch.ts"), "// local only\n");
  return { root, out };
}

test("the export holds the tracked files without organization packs and history", (t) => {
  const { root, out } = repository(t);
  assert.deepEqual(snapshotExclusions(root), [
    "pack/acme/",
    "planning/",
    "docs/findings/",
    "notes/history.md",
    "scripts/history-checks/planning/",
    "scripts/history-checks/docs/findings/",
  ]);
  const { files } = exportNeutralSnapshot({ root, out });
  const expected = [
    "docs/guide.md",
    "notes/today.md",
    "pack/README.md",
    "pack/neutral/pack.json",
    "server/migrations/014.sql",
    "src/app.ts",
    "src/icons.ts",
  ];
  assert.deepEqual([...files].sort(), expected);
  assert.deepEqual(walk(out), expected);
  assert.equal(
    readFileSync(path.join(out, "src/app.ts"), "utf8"),
    "export const name = 'Atlas';\n",
  );
  assert.ok(!existsSync(path.join(out, ".git")));
});

test("the checks of a left-out history folder are left out with it; other tests stay", (t) => {
  const { root, out } = repository(t, {
    "scripts/history-checks/planning/items.test.mjs": "// reads planning/\n",
    "scripts/history-checks/docs/findings/a.test.mjs": "// reads findings\n",
    "scripts/history-checks/notes/today.test.mjs": "// notes/ is kept\n",
    "scripts/tests/app.test.mjs": "// a core test\n",
  });
  assert.deepEqual(snapshotExclusions(root), [
    "pack/acme/",
    "planning/",
    "docs/findings/",
    "notes/history.md",
    "scripts/history-checks/planning/",
    "scripts/history-checks/docs/findings/",
  ]);
  const { files } = exportNeutralSnapshot({ root, out });
  assert.ok(files.includes("scripts/tests/app.test.mjs"));
  assert.ok(files.includes("scripts/history-checks/notes/today.test.mjs"));
  assert.ok(!files.some((file) => file.startsWith("planning/")));
  assert.ok(
    !files.some((file) =>
      /^scripts\/history-checks\/(planning|docs)\//.test(file),
    ),
  );
});

test("DG-357: this repository's export leaves out the authoring evaluation scripts and their guide", () => {
  // The evaluation harness belongs with its records (`mcp/evaluation/`); a pack lists its files
  // under `guard.allow`, so the export script names none of them. In a checkout without them
  // (the neutral export itself) there is nothing to leave out.
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const evaluation = execFileSync(
    "git",
    [
      "-C",
      root,
      "ls-files",
      "--",
      "scripts/evaluate-authoring*.mjs",
      "docs/authoring-evaluation.md",
    ],
    { encoding: "utf8" },
  )
    .split("\n")
    .filter(Boolean);
  const exclusions = snapshotExclusions(root);
  for (const file of evaluation)
    assert.ok(exclusions.includes(file), `not left out: ${file}`);
  const kept = new Set(snapshotFiles(root, exclusions));
  assert.deepEqual(
    evaluation.filter((file) => kept.has(file)),
    [],
  );
  assert.ok(kept.has("scripts/export-neutral-snapshot.mjs"));
  assert.ok(!readFileSync(script, "utf8").includes("evaluate-authoring"));
});

test("the export refuses a target inside the repository or one that holds files", (t) => {
  const { root, out } = repository(t);
  assert.throws(
    () => exportNeutralSnapshot({ root, out: path.join(root, "export") }),
    /outside the repository/,
  );
  mkdirSync(out);
  writeFileSync(path.join(out, "keep.txt"), "mine\n");
  assert.throws(() => exportNeutralSnapshot({ root, out }), /missing or empty/);
  assert.equal(readFileSync(path.join(out, "keep.txt"), "utf8"), "mine\n");
});

test("a clean export verifies; the pinned file is reported as a carried exemption", (t) => {
  const { root, out } = repository(t);
  exportNeutralSnapshot({ root, out });
  const result = verifyNeutralSnapshot({ root, out });
  assert.deepEqual(result.words, []);
  assert.deepEqual(result.hashes, []);
  assert.deepEqual(result.secrets, []);
  assert.deepEqual(result.pinned, [
    { path: "server/migrations/014.sql", hits: 1 },
  ]);
  const run = spawnSync(
    process.execPath,
    [script, "--verify-only", "--root", root, "--out", out],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /words: {3}0 hit\(s\)/);
  assert.match(run.stdout, /pinned: {2}1 file\(s\)/);
  assert.match(run.stdout, /secrets: 0 finding\(s\)/);
});

test("a word, a file name, inventory artwork and a credential each fail the check", (t) => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  const { root, out } = repository(t, {
    "src/planted.ts": "// fine\n// built for ACME staff\n",
    "scripts/import-acme-icons.mjs": "export {};\n",
    "public/icons/renamed.svg": ARTWORK,
    "deploy/settings.env": `TOKEN=${token}\n`,
    "server/migrations/015.sql": "-- acme, not pinned\n",
    // A real word beside an ignored string is still a hit.
    "src/both.ts": "// Jacmel, drawn for Acme\n",
  });
  const run = spawnSync(
    process.execPath,
    [script, "--verify", "--root", root, "--out", out],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /src\/planted\.ts:2: \/\/ built for ACME staff/);
  assert.match(run.stderr, /scripts\/import-acme-icons\.mjs: file name/);
  assert.match(run.stderr, /server\/migrations\/015\.sql:1/);
  assert.match(
    run.stderr,
    /public\/icons\/renamed\.svg = pack\/acme\/curation\/acme-source-inventory\.json: icons\/logo\.svg/,
  );
  assert.match(run.stderr, /deploy\/settings\.env:1: GitHub token/);
  const result = verifyNeutralSnapshot({ root, out });
  assert.match(run.stderr, /src\/both\.ts:1/);
  assert.equal(result.words.length, 4);
  assert.equal(result.hashes.length, 1);
  assert.equal(result.secrets.length, 1);
});

test("a recorded sample value passes only at its recorded count", (t) => {
  const token = `ghp_${"a1B2".repeat(9)}`;
  const samples = JSON.stringify({
    samples: [
      {
        path: "tests/redact.test.mjs",
        label: "GitHub token",
        count: 1,
        reason: "input of the redaction test",
      },
    ],
  });
  const one = repository(t, {
    "scripts/export-neutral-snapshot.samples.json": samples,
    "tests/redact.test.mjs": `const input = "${token}";\n`,
    "tests/other.test.mjs": `const input = "${token}";\n`,
  });
  exportNeutralSnapshot(one);
  const first = verifyNeutralSnapshot(one);
  assert.equal(first.samples, 1);
  assert.deepEqual(
    first.secrets.map((hit) => hit.path),
    ["tests/other.test.mjs"],
  );
  const two = repository(t, {
    "scripts/export-neutral-snapshot.samples.json": samples,
    "tests/redact.test.mjs": `const a = "${token}";\nconst b = "${token}";\n`,
  });
  exportNeutralSnapshot(two);
  const second = verifyNeutralSnapshot(two);
  assert.equal(second.samples, 0);
  assert.equal(second.secrets.length, 2);
});

test("a pinned file whose content changed is a hit again", (t) => {
  const { root, out } = repository(t, {
    "server/migrations/014.sql": `${MIGRATION}-- more acme\n`,
  });
  exportNeutralSnapshot({ root, out });
  const result = verifyNeutralSnapshot({ root, out });
  assert.deepEqual(result.pinned, []);
  assert.deepEqual(
    result.words.map((hit) => `${hit.path}:${hit.line}`),
    ["server/migrations/014.sql:1", "server/migrations/014.sql:2"],
  );
});
