import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PACK_CONTRACT } from "../../server/organization-pack.mjs";
import {
  databaseSchemaVersion,
  packContractRange,
  releaseFacts,
  releaseName,
  runtimeBase,
  sourceUrl,
} from "../release/version.mjs";

const script = fileURLToPath(
  new URL("../release/version.mjs", import.meta.url),
);
const migrations = fileURLToPath(
  new URL("../../server/managed/migrations", import.meta.url),
);
const commit = "0123456789abcdef0123456789abcdef01234567";
const now = new Date(Date.UTC(2026, 0, 5, 3, 5, 7));

function refused(fn, code) {
  assert.throws(fn, (error) => error instanceof Error && error.code === code);
}

test("edge names the release from the commit", () => {
  assert.deepEqual(releaseName({ commit, now }), {
    version: "0.0.0-edge.0123456789ab",
    build: "1.260105.30507",
    commit,
    channel: "edge",
  });
});

test("stable uses the package version, rc appends the candidate number", () => {
  const stable = releaseName({
    channel: "stable",
    packageVersion: "1.2.3",
    commit,
    now,
  });
  assert.equal(stable.version, "1.2.3");
  assert.equal(stable.channel, "stable");
  const rc = releaseName({
    channel: "rc",
    packageVersion: "1.2.3",
    commit,
    now,
    rc: 4,
  });
  assert.equal(rc.version, "1.2.3-rc.4");
  assert.equal(
    releaseName({ channel: "rc", packageVersion: "1.2.3", commit, rc: "12" })
      .version,
    "1.2.3-rc.12",
  );
});

test("refusals carry a code", () => {
  refused(
    () => releaseName({ channel: "beta", commit }),
    "release_channel_invalid",
  );
  refused(
    () => releaseName({ commit: commit.toUpperCase() }),
    "release_commit_invalid",
  );
  refused(
    () => releaseName({ commit: commit.slice(0, 12) }),
    "release_commit_invalid",
  );
  refused(() => releaseName({}), "release_commit_invalid");
  for (const packageVersion of [
    undefined,
    "1.2",
    "1.2.3-rc.1",
    "v1.2.3",
    "01.2.3",
    "1.2.3.4",
  ]) {
    refused(
      () => releaseName({ channel: "stable", packageVersion, commit }),
      "release_package_version_invalid",
    );
    refused(
      () => releaseName({ channel: "rc", packageVersion, commit, rc: 1 }),
      "release_package_version_invalid",
    );
  }
  for (const rc of [undefined, 0, -1, 1.5, "0", "x", "1.5", NaN]) {
    refused(
      () => releaseName({ channel: "rc", packageVersion: "1.2.3", commit, rc }),
      "release_rc_invalid",
    );
  }
});

test("the build field matches the date name azure-release.sh makes", () => {
  const sh = readFileSync(
    new URL("../deploy/azure-release.sh", import.meta.url),
    "utf8",
  );
  assert.match(sh, /date -u \+%y%m%d\.%H%M%S/);
  assert.match(
    sh,
    /release_version="1\.\$\(\(10#\$\{stamp%\.\*\}\)\)\.\$\(\(10#\$\{stamp#\*\.\}\)\)"/,
  );
  // zero-padded month (01) and hour (03): the shell reads each half as decimal
  assert.equal(releaseName({ commit, now }).build, "1.260105.30507");
  const late = new Date(Date.UTC(2026, 10, 24, 23, 59, 58));
  assert.equal(releaseName({ commit, now: late }).build, "1.261124.235958");
  // midnight: hhmmss 000000 reads as 0
  assert.equal(
    releaseName({ commit, now: new Date(Date.UTC(2026, 11, 31, 0, 0, 0)) })
      .build,
    "1.261231.0",
  );
});

test("databaseSchemaVersion reads the highest prefix", () => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-migrations-"));
  try {
    for (const name of [
      "001-a.sql",
      "009-b.sql",
      "010-c.sql",
      "notes.txt",
      "x-011.sql",
    ]) {
      writeFileSync(join(dir, name), "");
    }
    assert.equal(databaseSchemaVersion(dir), 10);
    const empty = mkdtempSync(join(tmpdir(), "atlas-migrations-empty-"));
    try {
      refused(() => databaseSchemaVersion(empty), "release_schema_missing");
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const highest = Math.max(
    ...readdirSync(migrations)
      .map((name) => /^(\d+)-.*\.sql$/.exec(name))
      .filter(Boolean)
      .map((match) => Number(match[1])),
  );
  assert.equal(databaseSchemaVersion(), highest);
  assert.ok(Number.isInteger(highest) && highest > 0);
});

test("packContractRange equals PACK_CONTRACT", () => {
  assert.deepEqual(packContractRange(), {
    oldest: PACK_CONTRACT.oldest,
    current: PACK_CONTRACT.current,
  });
});

test("runtimeBase reads the pinned runtime stage", () => {
  const base = runtimeBase();
  assert.match(base, /^[^\s@]+@sha256:[0-9a-f]{64}$/);
  const text = readFileSync(
    new URL("../../Dockerfile", import.meta.url),
    "utf8",
  );
  assert.ok(
    text
      .split("\n")
      .some(
        (line) =>
          line.startsWith("FROM ") &&
          line.includes(base) &&
          line.endsWith("AS runtime"),
      ),
  );
  const digest = "a".repeat(64);
  assert.equal(
    runtimeBase(
      `FROM x AS build\nFROM node:22@sha256:${digest} AS runtime\nCMD ["x"]\n`,
    ),
    `node:22@sha256:${digest}`,
  );
  refused(
    () => runtimeBase("FROM node:22 AS runtime\n"),
    "release_runtime_base_unpinned",
  );
  refused(
    () => runtimeBase("FROM node:22 AS build\n"),
    "release_runtime_base_missing",
  );
});

test("sourceUrl gives a credential-free https URL", () => {
  const want = "https://github.com/owner/repo";
  assert.equal(sourceUrl("https://github.com/owner/repo"), want);
  assert.equal(sourceUrl("https://github.com/owner/repo.git"), want);
  assert.equal(
    sourceUrl("https://user:secret@github.com/owner/repo.git"),
    want,
  );
  assert.equal(sourceUrl("https://token@github.com/owner/repo"), want);
  assert.equal(sourceUrl("git@github.com:owner/repo.git"), want);
  assert.equal(sourceUrl("git@github.com:owner/repo"), want);
  assert.equal(sourceUrl("ssh://git@github.com/owner/repo.git"), want);
  assert.equal(
    sourceUrl("git@git.example.org:group/sub/repo.git"),
    "https://git.example.org/group/sub/repo",
  );
  refused(() => sourceUrl(""), "release_source_invalid");
  refused(() => sourceUrl("file:///srv/repo.git"), "release_source_invalid");
});

test("releaseFacts joins the name with the other facts", () => {
  const facts = releaseFacts({
    commit,
    now,
    remote: "git@github.com:owner/repo.git",
  });
  assert.equal(facts.version, "0.0.0-edge.0123456789ab");
  assert.equal(facts.schema, databaseSchemaVersion());
  assert.deepEqual(facts.packContract, packContractRange());
  assert.equal(facts.runtimeBase, runtimeBase());
  assert.equal(facts.source, "https://github.com/owner/repo");
});

function cli(...args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

test("the CLI prints one JSON line and exits 0, 1 or 2", () => {
  const ok = cli("--commit", commit);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout.trim().split("\n").length, 1);
  const facts = JSON.parse(ok.stdout);
  assert.equal(facts.version, "0.0.0-edge.0123456789ab");
  assert.equal(facts.commit, commit);
  assert.match(facts.build, /^1\.\d+\.\d+$/);
  assert.equal(facts.schema, databaseSchemaVersion());
  assert.doesNotMatch(facts.source, /@|\.git$/);
  assert.match(facts.source, /^https:\/\//);

  const rc = cli("--channel", "rc", "--rc", "2", "--commit", commit);
  assert.equal(rc.status, 0, rc.stderr);
  assert.match(JSON.parse(rc.stdout).version, /-rc\.2$/);

  const refusedRun = cli("--channel", "rc", "--commit", commit);
  assert.equal(refusedRun.status, 1);
  assert.match(refusedRun.stderr, /rc/);
  assert.equal(refusedRun.stdout, "");
  assert.equal(cli("--commit", "abc").status, 1);
  assert.equal(cli("--channel", "beta", "--commit", commit).status, 1);

  assert.equal(cli("--bogus", "x").status, 2);
  assert.equal(cli("--channel").status, 2);
});
