import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  checkBackupRepository,
  runGitHubBackup,
} from "../../infra/local/operations/backup.mjs";
import { fakeBackup } from "./helpers/backup-fakes.mjs";

const token = "github_pat_TEST_SECRET_DO_NOT_LOG";
const tenant = "33333333-3333-4333-8333-333333333333";
const env = {
  ATLAS_BACKUP_TENANT_ID: tenant,
  ATLAS_BACKUP_DATABASE_URL: "postgresql://atlas_backup:secret@db/atlas",
};
const blobSha = (b) =>
  createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex");
const objectSha = (b) =>
  createHash("sha1").update(JSON.stringify(b)).digest("hex");

function github() {
  const state = {
    head: null,
    files: [],
    metadata: {
      full_name: "example/backups",
      private: true,
      permissions: { push: true },
      size: 0,
    },
    calls: [],
    blobs: new Map(),
    trees: new Map(),
    commits: new Map(),
    rejectPush: false,
    changedHead: false,
    rejectWrite: false,
    responseHook: null,
  };
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  const addBlob = (bytes) => {
    const digest = blobSha(bytes);
    state.blobs.set(digest, bytes);
    return digest;
  };
  const commit = (files, parents = []) => {
    const tree = objectSha(files);
    state.trees.set(tree, files);
    const digest = objectSha({ tree, parents });
    state.commits.set(digest, { tree: { sha: tree }, parents });
    state.head = digest;
    state.files = files;
    state.metadata.size = 1;
    return digest;
  };
  state.seed = (files) =>
    commit(
      Object.entries(files).map(([path, text]) => ({
        path,
        type: "blob",
        mode: "100644",
        sha: addBlob(Buffer.from(text)),
      })),
    );
  state.fetch = async (url, options) => {
    assert.equal(new URL(url).origin, "https://api.github.com");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.ok(!url.includes(token));
    assert.ok(!options.body?.includes(token));
    const path = new URL(url).pathname.replace("/repos/example/backups", "");
    const method = options.method;
    const body = options.body ? JSON.parse(options.body) : null;
    state.calls.push({ path, method, body });
    const intercepted = state.responseHook?.(path, options);
    if (intercepted) return intercepted;
    if (method !== "GET" && state.rejectWrite)
      return json({ message: token }, 403);
    if (!path) return json(state.metadata);
    if (path === "/branches") return json(state.head ? [{ name: "main" }] : []);
    if (path.startsWith("/git/ref/"))
      return state.head
        ? json({
            object: { sha: state.changedHead ? "f".repeat(40) : state.head },
          })
        : json({}, 404);
    if (path.startsWith("/git/commits/") && method === "GET")
      return json(state.commits.get(path.split("/").at(-1)));
    if (path.startsWith("/git/trees/") && method === "GET")
      return json({
        tree: state.trees.get(path.split("/").at(-1)),
        truncated: false,
      });
    if (path.startsWith("/git/blobs/") && method === "GET")
      return json({
        encoding: "base64",
        content: state.blobs.get(path.split("/").at(-1)).toString("base64"),
      });
    if (path.startsWith("/contents/") && method === "PUT") {
      assert.equal(body.branch, "main");
      const files = [
        {
          path: path.slice(10),
          mode: "100644",
          type: "blob",
          sha: addBlob(Buffer.from(body.content, "base64")),
        },
      ];
      return json({ commit: { sha: commit(files) } }, 201);
    }
    if (path === "/git/blobs" && method === "POST")
      return json({ sha: addBlob(Buffer.from(body.content, "base64")) }, 201);
    if (path === "/git/trees" && method === "POST") {
      assert.ok(!("base_tree" in body));
      const digest = objectSha(body.tree);
      state.trees.set(digest, body.tree);
      return json({ sha: digest }, 201);
    }
    if (path === "/git/commits" && method === "POST") {
      const digest = objectSha(body);
      state.commits.set(digest, { ...body, tree: { sha: body.tree } });
      return json({ sha: digest }, 201);
    }
    if (path.startsWith("/git/refs/") && method === "PATCH") {
      assert.equal(body.force, false);
      if (state.rejectPush) return json({ message: token }, 422);
      assert.deepEqual(state.commits.get(body.sha).parents, [state.head]);
      state.head = body.sha;
      state.files = state.trees.get(state.commits.get(state.head).tree.sha);
      return json({ object: { sha: state.head } });
    }
    throw new Error(`Unexpected request ${method} ${path}`);
  };
  return state;
}

async function harness(
  t,
  docs = { "team/example.yaml": "# exact\nname: Café  \n" },
) {
  const directory = await mkdtemp(join(tmpdir(), "atlas-backup-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const remote = github(),
    rows = [];
  const options = {
    repository: "example/backups",
    branch: "main",
    token,
    env,
    deps: {
      fetch: remote.fetch,
      openBackup: fakeBackup(docs, rows),
      tmpdir: directory,
    },
  };
  return { remote, options, rows, directory };
}

test("private empty repository check is read-only; first export, unchanged and changed/deleted YAML preserve history", async (t) => {
  const h = await harness(t);
  assert.deepEqual(await checkBackupRepository(h.options), {
    repository: "example/backups",
    branch: "main",
    empty: true,
  });
  assert.ok(h.remote.calls.every((c) => c.method === "GET"));
  const first = await runGitHubBackup(h.options);
  assert.equal(first.changed, true);
  assert.equal(h.rows[0].gitCommit, h.remote.head);
  const yaml = h.remote.files.find((f) => f.path === "team/example.yaml");
  assert.equal(
    h.remote.blobs.get(yaml.sha).toString(),
    "# exact\nname: Café  \n",
  );
  h.remote.calls.length = 0;
  const second = await runGitHubBackup(h.options);
  assert.equal(second.changed, false);
  assert.equal(second.commit, first.commit);
  assert.ok(h.remote.calls.every((c) => c.method === "GET"));
  h.options.deps.openBackup = fakeBackup(
    { "personal/new.yml": "invalid: [\n" },
    h.rows,
  );
  const third = await runGitHubBackup(h.options);
  assert.equal(third.changed, true);
  assert.notEqual(third.commit, first.commit);
  assert.ok(!h.remote.files.some((f) => f.path === "team/example.yaml"));
  assert.ok(h.remote.files.some((f) => f.path === "personal/new.yml"));
  assert.deepEqual(h.remote.commits.get(third.commit).parents, [first.commit]);
  assert.equal(h.rows.length, 3);
  assert.deepEqual(await readdir(h.directory), []);
});

test("repository and branch validation prevent credential URLs, SSRF, traversal and option injection", async () => {
  for (const repository of [
    "https://github.com/example/backups",
    "example/../other",
    "example/backups.git",
    "example/backups?secret",
    "x@evil/repo",
    "//127.0.0.1/x",
  ]) {
    await assert.rejects(checkBackupRepository({ repository, token, env }), {
      code: "backup-config-invalid",
    });
  }
  for (const branch of [
    "--force",
    "../main",
    "main.lock",
    "a/.hidden",
    "main\n",
  ])
    await assert.rejects(
      checkBackupRepository({
        repository: "example/backups",
        branch,
        token,
        env,
      }),
      { code: "backup-config-invalid" },
    );
});

test("public, wrong, archived, read-only and existing unrelated repositories are refused without writes", async (t) => {
  for (const patch of [
    { private: false },
    { full_name: "other/backups" },
    { permissions: { push: false } },
    { archived: true },
  ]) {
    const h = await harness(t);
    Object.assign(h.remote.metadata, patch);
    await assert.rejects(runGitHubBackup(h.options), /repository/i);
    assert.equal(h.rows.length, 0);
    assert.ok(h.remote.calls.every((c) => c.method === "GET"));
  }
  const h = await harness(t);
  h.remote.seed({ "README.md": "Do not replace me" });
  await assert.rejects(runGitHubBackup(h.options), {
    code: "backup-repository-not-dedicated",
  });
  assert.ok(h.remote.calls.every((c) => c.method === "GET"));
});

test("wrong tenant and unexpected remote files cannot be replaced", async (t) => {
  const h = await harness(t);
  await runGitHubBackup(h.options);
  h.options.env = {
    ...env,
    ATLAS_BACKUP_TENANT_ID: "44444444-4444-4444-8444-444444444444",
  };
  await assert.rejects(runGitHubBackup(h.options), {
    code: "backup-repository-not-dedicated",
  });
  h.options.env = env;
  const tree = h.remote.files;
  tree.push({
    path: "other.txt",
    mode: "100644",
    type: "blob",
    sha: "a".repeat(40),
  });
  await assert.rejects(runGitHubBackup(h.options), {
    code: "backup-repository-not-dedicated",
  });
  assert.equal(h.rows.length, 1);
});

test("rejected token writes and non-fast-forward pushes redact secrets, clean scratch and record nothing", async (t) => {
  for (const rejection of ["rejectWrite", "rejectPush"]) {
    const h = await harness(t);
    h.remote[rejection] = true;
    await assert.rejects(
      runGitHubBackup(h.options),
      (error) =>
        !error.message.includes(token) &&
        ["backup-access-denied", "backup-remote-changed"].includes(error.code),
    );
    assert.equal(h.rows.length, 0);
    assert.deepEqual(await readdir(h.directory), []);
  }
});

test("remote head is checked before recording even for an unchanged snapshot", async (t) => {
  const h = await harness(t);
  await runGitHubBackup(h.options);
  let refs = 0;
  h.remote.responseHook = (path) =>
    path.startsWith("/git/ref/") && ++refs === 2
      ? new Response(JSON.stringify({ object: { sha: "f".repeat(40) } }))
      : null;
  await assert.rejects(runGitHubBackup(h.options), {
    code: "backup-remote-changed",
  });
  assert.equal(h.rows.length, 1);
  assert.deepEqual(await readdir(h.directory), []);
});

test("request timeout and network errors never expose credentials", async (t) => {
  const h = await harness(t);
  h.options.deps.requestTimeoutMs = 10;
  h.options.deps.fetch = (_url, { signal }) =>
    new Promise((_resolve, reject) =>
      signal.addEventListener("abort", () => reject(new Error(token))),
    );
  await assert.rejects(checkBackupRepository(h.options), {
    code: "backup-github-unavailable",
    message: "GitHub could not complete the request. Retry the backup later.",
  });
});

test("requires backup database identity and cleans up failed exports", async (t) => {
  const h = await harness(t);
  await assert.rejects(
    runGitHubBackup({
      ...h.options,
      env: { ...env, ATLAS_BACKUP_DATABASE_URL: "postgresql://admin@db/atlas" },
    }),
    { code: "backup-database-config-invalid" },
  );
  h.options.deps.openBackup = fakeBackup({}, [], {
    failExport: new Error(token),
  });
  await assert.rejects(runGitHubBackup(h.options), {
    code: "backup-failed",
    message: "The backup failed. No successful backup was recorded.",
  });
  assert.equal(h.rows.length, 0);
  assert.deepEqual(await readdir(h.directory), []);
  assert.ok(h.remote.calls.every((c) => c.method === "GET"));
});

test("existing manifest catalogSources is recognized and unknown extra YAML still refused", async (t) => {
  const h = await harness(t);
  const catalog = "\uFEFF# exact\r\nvendors: []\r\n";
  const manifest = {
    format: "atlas-backup",
    formatVersion: 1,
    tenantId: tenant,
    items: [],
    catalogSources: [
      {
        path: "catalog/acme.yaml",
        role: "vendor",
        vendor: "acme",
        contentHash: `sha256:${createHash("sha256").update(catalog).digest("hex")}`,
        byteLength: Buffer.byteLength(catalog),
      },
    ],
  };
  h.remote.seed({
    "atlas-backup-manifest.json": JSON.stringify(manifest),
    "catalog/acme.yaml": catalog,
  });
  assert.equal((await checkBackupRepository(h.options)).empty, false);
  h.remote.seed({
    "atlas-backup-manifest.json": JSON.stringify(manifest),
    "catalog/acme.yaml": catalog,
    "catalog/unlisted.yaml": "unrelated",
  });
  await assert.rejects(checkBackupRepository(h.options), {
    code: "backup-repository-not-dedicated",
  });
  h.remote.seed({
    "atlas-backup-manifest.json": JSON.stringify({
      ...manifest,
      catalogSources: {},
    }),
    "catalog/acme.yaml": catalog,
  });
  await assert.rejects(checkBackupRepository(h.options), {
    code: "backup-repository-not-dedicated",
  });
});

test("existing manifest comments files are recognized and unlisted comment files still refused", async (t) => {
  const h = await harness(t);
  const doc = "00000000-0000-4000-8000-000000000201";
  const pic = "00000000-0000-4000-8000-000000000800";
  const manifest = {
    format: "atlas-backup",
    formatVersion: 1,
    tenantId: tenant,
    items: [],
    comments: {
      files: [{ path: `comments/${doc}.json` }],
      pictures: [{ path: `comments/pictures/${pic}.png` }],
      people: { path: "comments/people.json" },
    },
  };
  const files = {
    "atlas-backup-manifest.json": JSON.stringify(manifest),
    [`comments/${doc}.json`]: "{}",
    [`comments/pictures/${pic}.png`]: "png",
    "comments/people.json": "{}",
  };
  h.remote.seed(files);
  assert.equal((await checkBackupRepository(h.options)).empty, false);
  for (const seed of [
    { ...files, "comments/unlisted.json": "{}" },
    {
      ...files,
      "atlas-backup-manifest.json": JSON.stringify({
        ...manifest,
        comments: { ...manifest.comments, files: {} },
      }),
    },
    {
      ...files,
      "atlas-backup-manifest.json": JSON.stringify({
        ...manifest,
        comments: {
          ...manifest.comments,
          people: { path: "team/diagrams/x.yaml" },
        },
      }),
    },
  ]) {
    h.remote.seed(seed);
    await assert.rejects(checkBackupRepository(h.options), {
      code: "backup-repository-not-dedicated",
    });
  }
});

test("a backup with every section is recognized on the next run, and a malformed one is refused", async (t) => {
  const h = await harness(t);
  const files = (name) => ({ files: [{ path: `${name}/a.json` }] });
  const split = (name) => ({
    files: [{ path: `${name}/documents/a.json` }],
    people: { path: `${name}/people.json` },
    storedFiles: [{ path: `${name}/files/b.png` }],
  });
  const manifest = {
    format: "atlas-backup",
    formatVersion: 1,
    tenantId: tenant,
    // A written document is Markdown, not YAML.
    items: [{ path: "team/documents/guide.md" }],
    documentImages: files("document-images"),
    sharedArrangements: files("shared-arrangements"),
    tags: files("tags"),
    blocks: files("blocks"),
    reviews: {
      ...files("publications"),
      revisionFiles: [{ path: "publications/a.yaml" }],
    },
    themeArtwork: files("theme-artwork"),
    themeFonts: files("theme-fonts"),
    reviewHistory: split("review-history"),
    contentDetails: split("content-details"),
  };
  const paths = [
    "team/documents/guide.md",
    "document-images/a.json",
    "shared-arrangements/a.json",
    "tags/a.json",
    "blocks/a.json",
    "publications/a.json",
    "publications/a.yaml",
    "theme-artwork/a.json",
    "theme-fonts/a.json",
    "review-history/documents/a.json",
    "review-history/people.json",
    "review-history/files/b.png",
    "content-details/documents/a.json",
    "content-details/people.json",
    "content-details/files/b.png",
  ];
  const seed = (m) => ({
    "atlas-backup-manifest.json": JSON.stringify(m),
    ...Object.fromEntries(paths.map((p) => [p, "x"])),
  });
  h.remote.seed(seed(manifest));
  assert.equal((await checkBackupRepository(h.options)).empty, false);
  for (const broken of [
    { ...manifest, tags: undefined },
    { ...manifest, tags: { files: [{ path: "blocks/a.json" }] } },
    { ...manifest, reviewHistory: { files: 1 } },
    { ...manifest, contentDetails: { files: [null] } },
    // A font file the manifest does not list (DG-549).
    { ...manifest, themeFonts: undefined },
  ]) {
    h.remote.seed(seed(broken));
    await assert.rejects(checkBackupRepository(h.options), {
      code: "backup-repository-not-dedicated",
    });
  }
});
