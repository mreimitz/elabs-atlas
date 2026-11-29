import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  GIT_BASE_ARGS,
  boundedIdentity,
  GitHistoryError,
  gitHistoryEnv,
  parseFollowLog,
  parseLsTree,
  readFileHistory,
  safeRepositoryPath,
} from "../../server/managed/git-history.mjs";
import {
  historyDigestOf,
  planHistoryChain,
  safeIdentity,
  validateHistoryInput,
  validateProvenance,
} from "../../server/managed/import-services.mjs";
import {
  collectHistory,
  createGitProbe,
  createGitRunner,
  formatReport,
  parseImportArgs,
  readHistoryManifest,
  resolveImportPaths,
  terminalJson,
} from "../import-managed.mjs";
import { parseExportArgs } from "../export-managed.mjs";
import {
  collectReadableRevisions,
  historyRevisionPath,
  operatorExportPlanDigest,
} from "../../server/managed/operator-export-services.mjs";

const folder = "11111111-1111-4111-8111-111111111111",
  actor = "22222222-2222-4222-8222-222222222222";
const code = (c) => (e) => e.code === c;
const sha = (b) => `sha256:${createHash("sha256").update(b).digest("hex")}`;
const runGit = createGitRunner({ env: process.env });
const probe = createGitProbe();

function sandbox() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "atlas-history-")));
  return { dir, done: () => rmSync(dir, { recursive: true, force: true }) };
}
function repo(dir) {
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
  };
  const g = (args, extra = {}) =>
    execFileSync("git", args, { cwd: dir, env: { ...env, ...extra } });
  g(["init", "-q", "-b", "main"]);
  g(["config", "user.name", "Setup"]);
  g(["config", "user.email", "setup@example.com"]);
  g(["config", "commit.gpgsign", "false"]);
  let n = 0;
  const commit = (message, author = {}) => {
    n += 1;
    const at = `2026-01-0${Math.min(n, 9)}T10:00:00Z`;
    g(["add", "-A"]);
    g(["commit", "-q", "--allow-empty", "-m", message], {
      GIT_AUTHOR_NAME: author.name ?? "Ada Author",
      GIT_AUTHOR_EMAIL: author.email ?? "ada@example.com",
      GIT_AUTHOR_DATE: at,
      GIT_COMMITTER_DATE: at,
    });
    return g(["rev-parse", "HEAD"]).toString().trim();
  };
  return { g, commit };
}
const history = (rootReal, file, budget = { bytes: 50_000_000 }) =>
  readFileHistory({
    runGit,
    rootReal,
    fileDir: file.slice(0, file.lastIndexOf("/")),
    basename: file.slice(file.lastIndexOf("/") + 1),
    budget,
    probe,
  });

test("git history: exact bytes, oldest first, across a followed rename", async () => {
  const s = sandbox();
  try {
    const { g, commit } = repo(s.dir);
    const v1 = Buffer.from(
        "title: one\r\nnodes: []\r\n\t# tab and CRLF kept\n",
      ),
      v2 = Buffer.from("title: two\nnodes: [] # Ωmega ü\n"),
      v3 = Buffer.from("title: two\nnodes: [] # Ωmega ü\n# moved\n");
    mkdirSync(join(s.dir, "d"));
    writeFileSync(join(s.dir, "d/a.yaml"), v1);
    const c1 = commit("first");
    writeFileSync(join(s.dir, "d/a.yaml"), v2);
    const c2 = commit("second");
    g(["mv", "d/a.yaml", "d/b.yaml"]);
    writeFileSync(join(s.dir, "d/b.yaml"), v3);
    const c3 = commit("rename");
    // Uncommitted work-tree change is not history; the CLI adds current bytes.
    writeFileSync(join(s.dir, "d/b.yaml"), "title: local\n");
    const h = await history(s.dir, join(s.dir, "d/b.yaml"));
    assert.equal(h.status, "read");
    assert.deepEqual(
      h.versions.map((v) => v.provenance.commit),
      [c1, c2, c3],
    );
    assert.deepEqual(
      h.versions.map((v) => v.provenance.originalPath),
      ["d/a.yaml", "d/a.yaml", "d/b.yaml"],
    );
    for (const [i, bytes] of [v1, v2, v3].entries())
      assert.ok(Buffer.from(h.versions[i].bytes).equals(bytes), `v${i + 1}`);
    assert.deepEqual(
      {
        name: h.versions[0].provenance.authorName,
        email: h.versions[0].provenance.authorEmail,
        at: h.versions[0].provenance.authoredAt,
      },
      {
        name: "Ada Author",
        email: "ada@example.com",
        at: "2026-01-01T10:00:00Z",
      },
    );
    for (const v of h.versions) validateProvenance(v.provenance, "git");
  } finally {
    s.done();
  }
});

test("git history lists oversize, symlink and outside-root versions instead of dropping them", async () => {
  const s = sandbox();
  try {
    const { g, commit } = repo(s.dir);
    mkdirSync(join(s.dir, "outside"));
    mkdirSync(join(s.dir, "root"));
    writeFileSync(join(s.dir, "outside/a.yaml"), "title: outside\n");
    commit("outside");
    g(["mv", "outside/a.yaml", "root/a.yaml"]);
    commit("move in");
    writeFileSync(join(s.dir, "root/a.yaml"), Buffer.alloc(2_000_001, 0x61));
    commit("too big");
    rmSync(join(s.dir, "root/a.yaml"));
    symlinkSync("../outside-secret.yaml", join(s.dir, "root/a.yaml"));
    commit("symlink");
    rmSync(join(s.dir, "root/a.yaml"));
    writeFileSync(join(s.dir, "root/a.yaml"), "title: back\n");
    commit("back");
    const h = await history(join(s.dir, "root"), join(s.dir, "root/a.yaml"));
    assert.equal(h.status, "read");
    assert.deepEqual(
      h.versions.map((v) => v.unavailable ?? "bytes"),
      ["outside-root", "bytes", "too-large", "not-a-file", "bytes"],
    );
    // Outside-root versions are never read, so their bytes never leave git.
    assert.equal(h.versions[0].bytes, undefined);
  } finally {
    s.done();
  }
});

test("preview warns that a shared document's past versions are shared too", () => {
  const notice =
    "Past versions will be readable by everyone who can read this document.";
  const report = (disposition, importedVersions) =>
    formatReport({
      mode: "preview",
      folderId: folder,
      planDigest: `sha256:${"0".repeat(64)}`,
      includeHistory: true,
      summary: {},
      items: [
        {
          action: "create",
          disposition,
          sourcePath: "a.yaml",
          history: {
            source: "git",
            status: "read",
            importedVersions,
            skippedVersions: 0,
            versions: [],
          },
        },
      ],
    });
  assert.ok(report("shared", 2).includes(notice));
  assert.ok(!report("private-draft", 2).includes(notice));
  assert.ok(!report("shared", 0).includes(notice));
});

test("git history: control characters in author and message stay data", async () => {
  const s = sandbox();
  try {
    const { commit } = repo(s.dir);
    writeFileSync(join(s.dir, "a.yaml"), "title: x\n");
    commit("\u001b[2J$(touch pwned) `id` %x00%H‮", {
      name: "Mal\u001b[31mlo\u0007ry",
      email: "m\u001b@example.com",
    });
    const h = await history(s.dir, join(s.dir, "a.yaml"));
    const p = h.versions[0].provenance;
    assert.equal(p.authorName, "Mal\\u001b[31mlo\\u0007ry");
    assert.equal(Object.hasOwn(p, "message"), false);
    assert.equal(existsSync(join(s.dir, "pwned")), false);
    validateProvenance(p, "git");
    const text = formatReport({
      mode: "preview",
      folderId: folder,
      planDigest: `sha256:${"0".repeat(64)}`,
      includeHistory: true,
      summary: {},
      items: [
        {
          action: "create",
          sourcePath: "a.yaml",
          history: {
            source: "git",
            status: "read",
            importedVersions: 1,
            skippedVersions: 0,
            versions: [
              {
                index: 0,
                action: "import",
                provenance: p,
                contentHash: sha("x"),
              },
            ],
          },
        },
      ],
    });
    const control = [...text].filter((c) => {
      const code = c.codePointAt(0);
      return (code < 0x20 && code !== 0x0a) || code === 0x7f;
    });
    assert.deepEqual(control, []);
    assert.match(text, /Mal\\u001b\[31mlo\\u0007ry/);
  } finally {
    s.done();
  }
});

test("git history refuses a git directory outside --root (gitfile)", async () => {
  const s = sandbox();
  try {
    const elsewhere = join(s.dir, "elsewhere");
    mkdirSync(elsewhere);
    const outer = repo(elsewhere);
    writeFileSync(join(elsewhere, "a.yaml"), "title: secret history\n");
    outer.commit("secret");
    const root = join(s.dir, "root");
    mkdirSync(root);
    writeFileSync(join(root, ".git"), `gitdir: ${join(elsewhere, ".git")}\n`);
    writeFileSync(join(root, "a.yaml"), "title: current\n");
    // Without the check, git would read elsewhere's object store here.
    const h = await history(root, join(root, "a.yaml"));
    assert.equal(h.status, "unreadable");
    assert.deepEqual(h.versions, []);
  } finally {
    s.done();
  }
});

test("git history refuses alternates, grafts and shallow repositories", async () => {
  const s = sandbox();
  try {
    const other = join(s.dir, "other");
    mkdirSync(other);
    const o = repo(other);
    writeFileSync(join(other, "x.yaml"), "title: other\n");
    o.commit("other");
    const root = join(s.dir, "root");
    mkdirSync(root);
    const { commit } = repo(root);
    writeFileSync(join(root, "a.yaml"), "title: a\n");
    commit("a");
    const file = join(root, "a.yaml");
    // A normal repository inside --root is read.
    assert.equal((await history(root, file)).status, "read");
    const info = join(root, ".git/objects/info");
    mkdirSync(info, { recursive: true });
    // An empty alternates file borrows nothing and is accepted.
    writeFileSync(join(info, "alternates"), "");
    assert.equal((await history(root, file)).status, "read");
    for (const [name, content] of [
      ["objects/info/alternates", `${join(other, ".git/objects")}\n`],
      ["objects/info/http-alternates", "https://example.invalid/objects\n"],
      ["info/grafts", "0000000000000000000000000000000000000000\n"],
      ["shallow", ""],
    ]) {
      const path = join(root, ".git", name);
      mkdirSync(path.slice(0, path.lastIndexOf("/")), { recursive: true });
      writeFileSync(path, content);
      const h = await history(root, file);
      assert.equal(h.status, "unreadable", name);
      assert.deepEqual(h.versions, [], name);
      rmSync(path);
    }
    // A symlinked alternates file is refused even if it points at nothing.
    symlinkSync("/dev/null", join(info, "alternates"));
    assert.equal((await history(root, file)).status, "unreadable");
    rmSync(join(info, "alternates"));
    assert.equal((await history(root, file)).status, "read");
  } finally {
    s.done();
  }
});

test("git discovery stops at the repository containing --root", async () => {
  const s = sandbox();
  try {
    const root = join(s.dir, "root");
    mkdirSync(root);
    writeFileSync(join(root, "a.yaml"), "title: a\n");
    const seen = [];
    const h = await readFileHistory({
      runGit: (args, options) => {
        seen.push(options);
        return runGit(args, options);
      },
      rootReal: root,
      fileDir: root,
      basename: "a.yaml",
      budget: { bytes: 1000 },
      probe,
    });
    assert.equal(h.status, "not-in-repository");
    assert.ok(seen.some((o) => o.ceiling === s.dir));
    assert.equal(
      gitHistoryEnv({ PATH: "/bin" }, s.dir).GIT_CEILING_DIRECTORIES,
      s.dir,
    );
    assert.equal(
      gitHistoryEnv({ PATH: "/bin" }, "relative").GIT_CEILING_DIRECTORIES,
      undefined,
    );
    await assert.rejects(
      readFileHistory({
        runGit,
        rootReal: root,
        fileDir: root,
        basename: "a.yaml",
        budget: { bytes: 1 },
      }),
      (e) => e instanceof GitHistoryError && e.code === "probe-required",
    );
  } finally {
    s.done();
  }
});

test("git history: untracked, outside a repository, and shared byte budget", async () => {
  const s = sandbox();
  try {
    writeFileSync(join(s.dir, "plain.yaml"), "title: p\n");
    assert.equal(
      (await history(s.dir, join(s.dir, "plain.yaml"))).status,
      "not-in-repository",
    );
    const { commit } = repo(s.dir);
    writeFileSync(join(s.dir, "a.yaml"), "title: a\n");
    commit("a");
    writeFileSync(join(s.dir, "new.yaml"), "title: n\n");
    assert.equal(
      (await history(s.dir, join(s.dir, "new.yaml"))).status,
      "untracked",
    );
    await assert.rejects(
      history(s.dir, join(s.dir, "a.yaml"), { bytes: 3 }),
      (e) => e instanceof GitHistoryError && e.code === "capacity-exceeded",
    );
  } finally {
    s.done();
  }
});

test("git invocation is fixed: no shell, scrubbed environment, literal paths", async () => {
  const env = gitHistoryEnv({
    PATH: "/bin",
    HOME: "/h",
    GIT_DIR: "/evil",
    GIT_CONFIG_PARAMETERS: "'core.pager=sh'",
    GIT_EXTERNAL_DIFF: "x",
    GIT_SSH_COMMAND: "x",
  });
  assert.deepEqual(Object.keys(env).sort(), [
    "GIT_ALLOW_PROTOCOL",
    "GIT_CONFIG_NOSYSTEM",
    "GIT_NO_LAZY_FETCH",
    "GIT_NO_REPLACE_OBJECTS",
    "GIT_OPTIONAL_LOCKS",
    "GIT_TERMINAL_PROMPT",
    "HOME",
    "LANG",
    "LC_ALL",
    "PATH",
  ]);
  assert.equal(env.GIT_NO_LAZY_FETCH, "1");
  assert.equal(env.GIT_ALLOW_PROTOCOL, "none");
  for (const flag of [
    "--no-pager",
    "--literal-pathspecs",
    "--no-replace-objects",
  ])
    assert.ok(GIT_BASE_ARGS.includes(flag), flag);
  // Each -c pair is fixed: no repository hooks, external diff or implicit
  // bare repositories, and no network fetch of missing objects.
  const configs = GIT_BASE_ARGS.flatMap((a, i) =>
    GIT_BASE_ARGS[i - 1] === "-c" ? [a] : [],
  );
  for (const setting of [
    "safe.bareRepository=explicit",
    "core.hooksPath=/dev/null",
    "diff.external=",
    "protocol.allow=never",
    "core.fsmonitor=false",
    "log.showSignature=false",
  ])
    assert.ok(configs.includes(setting), setting);
  const s = sandbox();
  try {
    const { commit } = repo(s.dir);
    const name = "$(touch pwned);*.yaml";
    writeFileSync(join(s.dir, name), "title: q\n");
    writeFileSync(join(s.dir, "other.yaml"), "title: o\n");
    commit("names");
    const calls = [];
    const h = await readFileHistory({
      runGit: (args, options) => {
        calls.push(args);
        return runGit(args, options);
      },
      rootReal: s.dir,
      fileDir: s.dir,
      basename: name,
      budget: { bytes: 50_000_000 },
      probe,
    });
    const logArgs = calls.find((a) => a.includes("log"));
    for (const flag of ["--no-ext-diff", "--no-textconv", "--no-mailmap"])
      assert.ok(logArgs.includes(flag), flag);
    for (const args of calls)
      assert.deepEqual(args.slice(0, GIT_BASE_ARGS.length), [...GIT_BASE_ARGS]);
    assert.equal(h.versions.length, 1);
    assert.equal(h.versions[0].provenance.originalPath, name);
    assert.equal(existsSync(join(s.dir, "pwned")), false);
  } finally {
    s.done();
  }
});

test("git output parsers refuse malformed records and unsafe paths", () => {
  assert.throws(
    () => parseFollowLog("not-a-commit\0a\0b\0c\0d\0"),
    code("git-output-invalid"),
  );
  assert.throws(() => parseLsTree("garbage"), code("git-output-invalid"));
  assert.equal(parseLsTree(""), null);
  const c = "a".repeat(40);
  const [e] = parseFollowLog(
    Buffer.concat([
      Buffer.from(
        `${c}\0n\0e\x002026-01-01T00:00:00Z\x002026-01-01T00:00:00Z\0\n`,
      ),
      Buffer.from([0x66, 0xff, 0x2e, 0x79, 0]),
    ]),
  );
  assert.equal(e.path, null);
  assert.equal(e.pathInvalid, true);
  for (const bad of ["../a", "/a", "a//b", "a\nb", "a\\b", "", "./a"])
    assert.equal(safeRepositoryPath(bad), false, JSON.stringify(bad));
});

const enc = (s) => new TextEncoder().encode(s);
const gitProv = (n) => ({
  source: "git",
  commit: String(n).repeat(40).slice(0, 40),
  authorName: "A",
  authorEmail: "a@example.com",
  authoredAt: "2026-01-01T00:00:00Z",
  committedAt: "2026-01-01T00:00:00Z",
  originalPath: "a.yaml",
});
function annotate(v) {
  if (v.unavailable) return v;
  let decoded;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(v.bytes);
    decoded = { ok: true };
  } catch {
    decoded = { ok: false, reason: "not-utf8" };
  }
  return {
    ...v,
    decoded,
    contentHash: sha(v.bytes),
    byteLength: v.bytes.byteLength,
    valid: v.valid ?? true,
    diagnosticCount: 0,
  };
}

test("history planning skips binary, non-UTF-8, unchanged and invalid shared versions with reasons", () => {
  const versions = [
    { provenance: gitProv(1), bytes: enc("title: a\n") },
    { provenance: gitProv(2), bytes: new Uint8Array([0x74, 0xff, 0x0a]) },
    { provenance: gitProv(3), bytes: new Uint8Array([0x74, 0, 0x0a]) },
    { provenance: gitProv(4), bytes: enc("title: a\n") },
    { provenance: gitProv(5), bytes: enc("bad"), valid: false },
    { provenance: gitProv(6), unavailable: "too-large" },
    {
      provenance: { source: "working-tree", originalPath: "a.yaml" },
      bytes: enc("title: b\n"),
    },
  ].map(annotate);
  const plan = planHistoryChain({
    source: "git",
    versions,
    disposition: "shared",
  });
  assert.deepEqual(
    plan.map((e) => [e.action, e.reason ?? null]),
    [
      ["import", null],
      ["skip", "not-utf8"],
      ["skip", "binary"],
      ["skip", "unchanged"],
      ["skip", "invalid-for-shared-document"],
      ["skip", "too-large"],
      ["import", null],
    ],
  );
  const draft = planHistoryChain({
    source: "git",
    versions,
    disposition: "draft",
  });
  assert.equal(draft[4].action, "import");
  // The digest binds the exact imported sequence and its provenance.
  const d1 = historyDigestOf(plan);
  assert.notEqual(d1, historyDigestOf(draft));
  assert.equal(
    d1,
    historyDigestOf(
      planHistoryChain({ source: "git", versions, disposition: "shared" }),
    ),
  );
});

test("git identities store C0, C1 and bidi controls as visible escapes", () => {
  const raw =
    "A\u001b[31m\u009b2J\u0085\u202eevil\u2066x\u2069\u200e\u200f\u061c\u2028";
  const expected =
    "A\\u001b[31m\\u009b2J\\u0085\\u202eevil\\u2066x\\u2069\\u200e\\u200f\\u061c\\u2028";
  assert.equal(boundedIdentity(raw), expected);
  assert.equal(safeIdentity(raw), expected);
  // Idempotent: the reader's escaped value is stored unchanged.
  assert.equal(safeIdentity(expected), expected);
  // A raw value reaching the service directly is escaped before storage.
  const stored = validateProvenance(
    { ...gitProv(1), authorName: raw, authorEmail: "m\u009b@x\u202e" },
    "git",
  );
  assert.equal(stored.authorName, expected);
  assert.equal(stored.authorEmail, "m\\u009b@x\\u202e");
  // Escaping cannot exceed the identity bound.
  assert.ok(Buffer.byteLength(safeIdentity("\u009b".repeat(200))) <= 256);
  // --json output carries no raw C1, separator or bidi characters.
  const report = { name: raw, nested: [{ v: "\u009b\u202e" }] };
  const json = terminalJson(report);
  assert.doesNotMatch(
    json,
    // eslint-disable-next-line no-control-regex -- the output must contain none of these.
    /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/,
  );
  assert.deepEqual(JSON.parse(json), report);
});

test("history input is closed and bounded", () => {
  assert.equal(validateHistoryInput(undefined, false), null);
  assert.throws(
    () =>
      validateHistoryInput(
        { source: "git", status: "read", versions: [] },
        false,
      ),
    code("invalid-input"),
  );
  assert.throws(
    () =>
      validateHistoryInput(
        { source: "git", status: "read", versions: [], extra: 1 },
        true,
      ),
    code("invalid-input"),
  );
  assert.throws(
    () =>
      validateHistoryInput(
        { source: "shell", status: "read", versions: [] },
        true,
      ),
    code("invalid-input"),
  );
  assert.throws(
    () =>
      validateHistoryInput(
        {
          source: "git",
          status: "read",
          versions: [
            { provenance: gitProv(1), bytes: enc("x"), unavailable: "deleted" },
          ],
        },
        true,
      ),
    code("invalid-input"),
  );
  assert.throws(
    () => validateProvenance({ ...gitProv(1), authorName: "a\u0000b" }, "git"),
    code("invalid-input"),
  );
  assert.throws(
    () =>
      validateProvenance({ ...gitProv(1), originalPath: "../x.yaml" }, "git"),
    code("invalid-input"),
  );
  assert.throws(
    () => validateProvenance({ ...gitProv(1), message: "hi" }, "git"),
    code("invalid-input"),
  );
  assert.throws(
    () =>
      validateHistoryInput(
        {
          source: "git",
          status: "read",
          versions: Array.from({ length: 1001 }, (_, i) => ({
            provenance: gitProv(i % 9),
            bytes: enc("x"),
          })),
        },
        true,
      ),
    code("capacity-exceeded"),
  );
});

test("CLI flags: --include-history on import and export", () => {
  const base = ["--folder", folder, "--actor", actor, "--root", "."];
  assert.equal(parseImportArgs([...base, "a.yaml"]).includeHistory, false);
  assert.equal(
    parseImportArgs([...base, "--include-history", "a.yaml"]).includeHistory,
    true,
  );
  assert.equal(
    parseExportArgs(["--actor", actor, "--out", "x"]).includeHistory,
    false,
  );
  assert.equal(
    parseExportArgs(["--actor", actor, "--out", "x", "--include-history"])
      .includeHistory,
    true,
  );
});

test("CLI refuses traversal and symlink escape before reading any history", async () => {
  const s = sandbox();
  try {
    mkdirSync(join(s.dir, "root"));
    writeFileSync(join(s.dir, "secret.yaml"), "title: s\n");
    symlinkSync("../secret.yaml", join(s.dir, "root/link.yaml"));
    await assert.rejects(
      resolveImportPaths("root", ["root/../secret.yaml"], s.dir),
      code("path-invalid"),
    );
    await assert.rejects(
      resolveImportPaths("root", ["root/link.yaml"], s.dir),
      code("path-invalid"),
    );
  } finally {
    s.done();
  }
});

test("CLI collects git history per file with one shared budget", async () => {
  const s = sandbox();
  try {
    const { commit } = repo(s.dir);
    writeFileSync(join(s.dir, "a.yaml"), "title: 1\n");
    commit("1");
    writeFileSync(join(s.dir, "a.yaml"), "title: 2\n");
    commit("2");
    const files = await resolveImportPaths(".", ["a.yaml"], s.dir);
    const [h] = await collectHistory({
      root: ".",
      files,
      items: [{ path: "a.yaml", bytes: enc("title: 2\n") }],
      runGit,
      cwd: s.dir,
    });
    assert.deepEqual(
      h.versions.map((v) => Buffer.from(v.bytes).toString()),
      ["title: 1\n", "title: 2\n"],
    );
  } finally {
    s.done();
  }
});

test("export manifest history source: verified bytes, refused symlink manifest, hash mismatch listed", async () => {
  const s = sandbox();
  try {
    const doc = "44444444-4444-4444-8444-444444444444",
      exportId = "55555555-5555-4555-8555-555555555555",
      revs = [
        "66666666-6666-4666-8666-666666666661",
        "66666666-6666-4666-8666-666666666662",
      ],
      bytes = [enc("title: r1\n"), enc("title: r2\n")];
    mkdirSync(join(s.dir, "diagrams"));
    mkdirSync(join(s.dir, "history", doc), { recursive: true });
    writeFileSync(join(s.dir, "diagrams/a.yaml"), bytes[1]);
    const revisions = revs.map((revisionId, index) => {
      const path = historyRevisionPath(doc, index, revisionId);
      writeFileSync(join(s.dir, path), bytes[index]);
      return {
        index,
        revisionId,
        parentRevisionId: index ? revs[index - 1] : null,
        actorId: actor,
        createdAt: `2026-01-0${index + 1}T00:00:00.000Z`,
        contentHash: sha(bytes[index]),
        byteLength: bytes[index].byteLength,
        path,
      };
    });
    const manifest = {
      manifestVersion: 2,
      exportId,
      scope: { history: "exported" },
      items: [{ path: "diagrams/a.yaml", documentId: doc, revisions }],
    };
    writeFileSync(
      join(s.dir, "atlas-export-manifest.json"),
      JSON.stringify(manifest),
    );
    const files = await resolveImportPaths(".", ["diagrams/a.yaml"], s.dir);
    const items = [{ path: "diagrams/a.yaml", bytes: bytes[1] }];
    const [h] = await collectHistory({
      root: ".",
      files,
      items,
      runGit,
      cwd: s.dir,
    });
    assert.equal(h.source, "atlas-export");
    assert.deepEqual(
      h.versions.map((v) => [
        v.provenance.revisionId,
        Buffer.from(v.bytes).toString(),
      ]),
      [
        [revs[0], "title: r1\n"],
        [revs[1], "title: r2\n"],
      ],
    );
    for (const v of h.versions)
      validateProvenance(v.provenance, "atlas-export");
    // A tampered revision file is listed, never imported.
    writeFileSync(join(s.dir, revisions[0].path), "title: tampered\n");
    const [t] = await collectHistory({
      root: ".",
      files,
      items,
      runGit,
      cwd: s.dir,
    });
    assert.equal(t.versions[0].unavailable, "hash-mismatch");
    // A revision path that escapes the root through a symlink is unreadable.
    writeFileSync(join(s.dir, "..", "atlas-outside.yaml"), bytes[0]);
    rmSync(join(s.dir, revisions[0].path));
    symlinkSync(
      join(s.dir, "..", "atlas-outside.yaml"),
      join(s.dir, revisions[0].path),
    );
    const [o] = await collectHistory({
      root: ".",
      files,
      items,
      runGit,
      cwd: s.dir,
    });
    assert.equal(o.versions[0].unavailable, "unreadable");
    rmSync(join(s.dir, "..", "atlas-outside.yaml"));
    // Traversal in the manifest is refused outright.
    writeFileSync(
      join(s.dir, "atlas-export-manifest.json"),
      JSON.stringify({
        ...manifest,
        items: [
          {
            ...manifest.items[0],
            revisions: [
              { ...revisions[0], path: `history/${doc}/../../x.yaml` },
            ],
          },
        ],
      }),
    );
    await assert.rejects(
      readHistoryManifest(s.dir),
      code("history-manifest-invalid"),
    );
    // A symlinked manifest is refused.
    rmSync(join(s.dir, "atlas-export-manifest.json"));
    writeFileSync(join(s.dir, "real.json"), JSON.stringify(manifest));
    symlinkSync("real.json", join(s.dir, "atlas-export-manifest.json"));
    await assert.rejects(
      readHistoryManifest(s.dir),
      code("history-manifest-invalid"),
    );
  } finally {
    s.done();
  }
});

function exportFixture(dir) {
  const doc = "44444444-4444-4444-8444-444444444444",
    revs = [
      "66666666-6666-4666-8666-666666666661",
      "66666666-6666-4666-8666-666666666662",
    ],
    bytes = [enc("title: r1\n"), enc("title: r2\n")];
  mkdirSync(join(dir, "diagrams"));
  mkdirSync(join(dir, "history", doc), { recursive: true });
  writeFileSync(join(dir, "diagrams/a.yaml"), bytes[1]);
  const revisions = revs.map((revisionId, index) => {
    const path = historyRevisionPath(doc, index, revisionId);
    writeFileSync(join(dir, path), bytes[index]);
    return {
      index,
      revisionId,
      parentRevisionId: index ? revs[index - 1] : null,
      actorId: actor,
      createdAt: `2026-01-0${index + 1}T00:00:00.000Z`,
      contentHash: sha(bytes[index]),
      byteLength: bytes[index].byteLength,
      path,
    };
  });
  const manifest = {
    manifestVersion: 2,
    exportId: "55555555-5555-4555-8555-555555555555",
    scope: { history: "exported" },
    items: [{ path: "diagrams/a.yaml", documentId: doc, revisions }],
  };
  const write = (m) =>
    writeFileSync(join(dir, "atlas-export-manifest.json"), JSON.stringify(m));
  write(manifest);
  return { manifest, revisions, bytes, write };
}

test("export manifest refuses a repeated revision ID or revision file in one item", async () => {
  const s = sandbox();
  try {
    const { manifest, revisions, write } = exportFixture(s.dir);
    assert.equal((await readHistoryManifest(s.dir)).byPath.size, 1);
    const withRevisions = (list) => ({
      ...manifest,
      items: [{ ...manifest.items[0], revisions: list }],
    });
    write(
      withRevisions([
        revisions[0],
        { ...revisions[1], revisionId: revisions[0].revisionId },
      ]),
    );
    await assert.rejects(
      readHistoryManifest(s.dir),
      code("history-manifest-invalid"),
    );
    write(
      withRevisions([
        revisions[0],
        { ...revisions[1], path: revisions[0].path },
      ]),
    );
    await assert.rejects(
      readHistoryManifest(s.dir),
      code("history-manifest-invalid"),
    );
  } finally {
    s.done();
  }
});

test(
  "export revision files must be regular files: FIFO, symlink and directory are unreadable without blocking",
  { timeout: 20000 },
  async () => {
    const s = sandbox();
    try {
      const { revisions, bytes } = exportFixture(s.dir);
      const files = await resolveImportPaths(".", ["diagrams/a.yaml"], s.dir);
      const items = [{ path: "diagrams/a.yaml", bytes: bytes[1] }];
      const collect = async () =>
        (
          await collectHistory({
            root: ".",
            files,
            items,
            runGit,
            cwd: s.dir,
          })
        )[0];
      const target = join(s.dir, revisions[0].path);
      assert.equal((await collect()).versions[0].unavailable, undefined);
      // A symlink to a matching file inside --root is still refused.
      writeFileSync(join(s.dir, "copy.yaml"), bytes[0]);
      rmSync(target);
      symlinkSync(join(s.dir, "copy.yaml"), target);
      assert.equal((await collect()).versions[0].unavailable, "unreadable");
      rmSync(target);
      mkdirSync(target);
      assert.equal((await collect()).versions[0].unavailable, "unreadable");
      rmSync(target, { recursive: true });
      // Opening a FIFO with no writer would block a plain read forever.
      execFileSync("mkfifo", [target]);
      const fifo = await collect();
      assert.equal(fifo.versions[0].unavailable, "unreadable");
      assert.equal(fifo.versions[1].unavailable, undefined);
    } finally {
      s.done();
    }
  },
);

test("exported history parents skip omitted revisions", async () => {
  const doc = "44444444-4444-4444-8444-444444444444",
    ids = [1, 2, 3, 4].map((n) => `66666666-6666-4666-8666-66666666666${n}`);
  const fact = (n) => ({
    actorId: actor,
    createdAt: `2026-01-0${n}T00:00:00Z`,
    contentHash: sha(Buffer.from(`r${n}`)),
    bytes: Buffer.from(`r${n}`),
  });
  // The first and third revisions are not readable by this actor.
  const hidden = new Set([ids[0], ids[2]]);
  const revisions = await collectReadableRevisions({
    documentId: doc,
    ids,
    totals: { revisions: 0, bytes: 0 },
    readRevision: async (id) =>
      hidden.has(id) ? null : fact(ids.indexOf(id) + 1),
  });
  assert.deepEqual(
    revisions.map((r) => [r.index, r.revisionId, r.parentRevisionId]),
    [
      [0, ids[1], null],
      [1, ids[3], ids[1]],
    ],
  );
  assert.equal(revisions[1].path, historyRevisionPath(doc, 1, ids[3]));
});

test("exported history fails as soon as a run limit is crossed", async () => {
  const doc = "44444444-4444-4444-8444-444444444444",
    ids = [1, 2, 3, 4, 5].map((n) => `66666666-6666-4666-8666-66666666666${n}`);
  let reads = 0;
  const readRevision = async () => {
    reads += 1;
    return {
      actorId: actor,
      createdAt: "2026-01-01T00:00:00Z",
      contentHash: sha(Buffer.from("123456")),
      bytes: Buffer.from("123456"),
    };
  };
  const limits = { maxRevisions: 2, maxTotalBytes: 1_000_000 };
  await assert.rejects(
    collectReadableRevisions({
      documentId: doc,
      ids,
      readRevision,
      totals: { revisions: 1, bytes: 0 },
      limits,
    }),
    code("capacity-exceeded"),
  );
  assert.equal(reads, 2);
  reads = 0;
  const totals = { revisions: 0, bytes: 90 };
  await assert.rejects(
    collectReadableRevisions({
      documentId: doc,
      ids,
      readRevision,
      totals,
      limits: { maxRevisions: 100, maxTotalBytes: 100 },
    }),
    code("capacity-exceeded"),
  );
  assert.equal(reads, 2);
});

test("export digest without history is unchanged; with history it binds revisions", () => {
  const item = {
    documentId: "44444444-4444-4444-8444-444444444444",
    revisionId: "66666666-6666-4666-8666-666666666662",
    contentHash: sha("x"),
    byteLength: 1,
    kind: "diagram",
    visibility: "private",
    title: "A",
    folderPath: [],
    path: "diagrams/A.yaml",
  };
  const plain = operatorExportPlanDigest({
    actorId: actor,
    folderId: null,
    items: [item],
  });
  assert.equal(
    plain,
    operatorExportPlanDigest({
      actorId: actor,
      folderId: null,
      items: [item],
      includeHistory: false,
    }),
  );
  const withHistory = (revisions) =>
    operatorExportPlanDigest({
      actorId: actor,
      folderId: null,
      items: [{ ...item, revisions }],
      includeHistory: true,
    });
  const r = {
    index: 0,
    revisionId: item.revisionId,
    parentRevisionId: null,
    actorId: actor,
    createdAt: "2026-01-01T00:00:00.000Z",
    contentHash: item.contentHash,
    byteLength: 1,
    path: historyRevisionPath(item.documentId, 0, item.revisionId),
  };
  assert.notEqual(withHistory([r]), plain);
  assert.notEqual(
    withHistory([r]),
    withHistory([{ ...r, contentHash: sha("y") }]),
  );
  assert.throws(
    () => historyRevisionPath("../x", 0, item.revisionId),
    code("invalid-input"),
  );
});

test("git reading stays out of the request-serving runtime", () => {
  const dir = new URL("../../server/managed/", import.meta.url);
  const source = readFileSync(new URL("git-history.mjs", dir), "utf8");
  assert.doesNotMatch(source, /from "node:(child_process|fs|fs\/promises)"/);
  // Every runtime file, nested directories (routes, repositories, mcp,
  // migrations) included.
  const names = readdirSync(dir, { recursive: true }).filter(
    (n) => /\.(mjs|js|ts|mts)$/.test(n) && n !== "git-history.mjs",
  );
  assert.ok(
    names.some((n) => n.includes("/")),
    "nested files are scanned",
  );
  // A module specifier: the name starts the string or follows a path separator, so a value
  // that merely ends in the words (the backup's `history: "backup-repository-git-history"`
  // scope) is not an import.
  const reference = /["'/]git-history(?:\.mjs)?["']/;
  for (const specifier of [
    'from "./git-history.mjs"',
    "import('../git-history.mjs')",
    'from "git-history"',
  ])
    assert.match(specifier, reference, specifier);
  assert.doesNotMatch('"backup-repository-git-history"', reference);
  for (const name of names)
    assert.doesNotMatch(
      readFileSync(new URL(name, dir), "utf8"),
      reference,
      name,
    );
});
