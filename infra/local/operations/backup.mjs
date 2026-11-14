import { createHash } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listTree, openBackup } from "../../../scripts/backup-managed.mjs";
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_MANIFEST_NAME,
} from "../../../server/managed/backup-export-services.mjs";

// This worker uses the Git database HTTPS API, not a credential-bearing git
// URL, subprocess environment, or plaintext token file. Azure SSH is separate.
const MARKER = ".atlas-backup.json";
const SHA = /^[a-f0-9]{40}$/;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MESSAGES = {
  "backup-config-invalid": "Enter a GitHub owner/repository, branch and token.",
  "backup-private-required":
    "The backup repository must be private and writable.",
  "backup-repository-mismatch":
    "GitHub returned a different repository. Check the configured name.",
  "backup-repository-not-dedicated":
    "Use an empty private repository or this tenant's existing Atlas backup repository.",
  "backup-access-denied":
    "GitHub denied access. Grant this repository's token Contents read and write permission.",
  "backup-remote-changed":
    "The remote branch changed. No successful backup was recorded. Retry the backup.",
  "backup-github-unavailable":
    "GitHub could not complete the request. Retry the backup later.",
  "backup-capacity-exceeded": "The backup exceeds the GitHub transport limits.",
  "backup-database-config-invalid":
    "Configure the dedicated atlas_backup database credential and tenant.",
  "backup-failed": "The backup failed. No successful backup was recorded.",
};
export class GitHubBackupError extends Error {
  constructor(code) {
    super(MESSAGES[code] ?? MESSAGES["backup-failed"]);
    this.code = Object.hasOwn(MESSAGES, code) ? code : "backup-failed";
  }
}
const fail = (code) => {
  throw new GitHubBackupError(code);
};
const gitBlobSha = (bytes) =>
  createHash("sha1")
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest("hex");
const sha = (value) =>
  SHA.test(value ?? "") ? value : fail("backup-github-unavailable");

function settings({ repository, branch = "main", token, env = {} }) {
  if (
    typeof repository !== "string" ||
    repository.length > 200 ||
    !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(
      repository,
    ) ||
    repository.endsWith(".git") ||
    typeof branch !== "string" ||
    branch.length > 100 ||
    branch.endsWith(".") ||
    !/^(?!.*\.\.)(?!.*\.lock(?:\/|$))[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/.test(
      branch,
    ) ||
    typeof token !== "string" ||
    !/^[A-Za-z0-9_]{1,512}$/.test(token)
  )
    fail("backup-config-invalid");
  if (!UUID.test(env.ATLAS_BACKUP_TENANT_ID ?? ""))
    fail("backup-database-config-invalid");
  return { repository, branch, token, tenantId: env.ATLAS_BACKUP_TENANT_ID };
}

function client(config, deps) {
  const deadline = Date.now() + (deps.runTimeoutMs ?? 15 * 60 * 1000);
  return async (suffix = "", { method = "GET", body, allow = [] } = {}) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) fail("backup-github-unavailable");
    const abort = new AbortController();
    const timer = setTimeout(
      () => abort.abort(),
      Math.min(deps.requestTimeoutMs ?? 30000, remaining),
    );
    try {
      const response = await (deps.fetch ?? fetch)(
        `https://api.github.com/repos/${config.repository}${suffix}`,
        {
          method,
          redirect: "error",
          signal: abort.signal,
          headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${config.token}`,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "Atlas-backup",
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      );
      if (allow.includes(response.status)) {
        await response.body?.cancel();
        return null;
      }
      if (!response.ok) {
        await response.body?.cancel();
        if ([401, 403, 404].includes(response.status))
          fail("backup-access-denied");
        if ([409, 422].includes(response.status)) fail("backup-remote-changed");
        fail("backup-github-unavailable");
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.byteLength;
        if (size > MAX_RESPONSE_BYTES) {
          abort.abort();
          fail("backup-capacity-exceeded");
        }
        chunks.push(chunk);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch (error) {
      if (error instanceof GitHubBackupError) throw error;
      // No network message, response body, URL, token, or database exception is exposed.
      throw new GitHubBackupError("backup-github-unavailable");
    } finally {
      clearTimeout(timer);
    }
  };
}

async function blobJson(api, entry) {
  const blob = await api(`/git/blobs/${sha(entry.sha)}`);
  if (blob.encoding !== "base64" || typeof blob.content !== "string")
    fail("backup-repository-not-dedicated");
  const bytes = Buffer.from(blob.content, "base64");
  if (gitBlobSha(bytes) !== entry.sha) fail("backup-repository-not-dedicated");
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return fail("backup-repository-not-dedicated");
  }
}

async function inspect(config, api) {
  const metadata = await api();
  if (metadata.full_name?.toLowerCase() !== config.repository.toLowerCase())
    fail("backup-repository-mismatch");
  if (
    metadata.private !== true ||
    metadata.permissions?.push !== true ||
    metadata.archived === true ||
    metadata.disabled === true
  )
    fail("backup-private-required");
  const ref = await api(`/git/ref/heads/${encodeURIComponent(config.branch)}`, {
    allow: [404, 409],
  });
  if (!ref) {
    const branches = await api("/branches?per_page=1");
    if (
      !Array.isArray(branches) ||
      branches.length !== 0 ||
      metadata.size !== 0
    )
      fail("backup-repository-not-dedicated");
    return { head: null, files: new Map() };
  }
  const head = sha(ref.object?.sha);
  const commit = await api(`/git/commits/${head}`);
  const tree = await api(`/git/trees/${sha(commit.tree?.sha)}?recursive=1`);
  if (
    tree.truncated !== false ||
    !Array.isArray(tree.tree) ||
    tree.tree.length > 100000
  )
    fail("backup-capacity-exceeded");
  const files = new Map();
  for (const entry of tree.tree) {
    if (entry.type === "tree" && entry.mode === "040000") continue;
    if (
      entry.type !== "blob" ||
      entry.mode !== "100644" ||
      typeof entry.path !== "string" ||
      files.has(entry.path)
    )
      fail("backup-repository-not-dedicated");
    files.set(entry.path, { ...entry, sha: sha(entry.sha) });
  }
  if (files.has(MARKER)) {
    const marker = await blobJson(api, files.get(MARKER));
    if (
      marker.format !== BACKUP_FORMAT ||
      marker.formatVersion !== BACKUP_FORMAT_VERSION ||
      marker.tenantId !== config.tenantId
    )
      fail("backup-repository-not-dedicated");
    if (files.size === 1) return { head, files };
  }
  if (!files.has(BACKUP_MANIFEST_NAME)) fail("backup-repository-not-dedicated");
  const manifest = await blobJson(api, files.get(BACKUP_MANIFEST_NAME));
  if (
    manifest.format !== BACKUP_FORMAT ||
    manifest.formatVersion !== BACKUP_FORMAT_VERSION ||
    manifest.tenantId !== config.tenantId ||
    !Array.isArray(manifest.items)
  )
    fail("backup-repository-not-dedicated");
  const expected = new Set([
    BACKUP_MANIFEST_NAME,
    ...(files.has(MARKER) ? [MARKER] : []),
  ]);
  if (
    manifest.catalogSources !== undefined &&
    !Array.isArray(manifest.catalogSources)
  )
    fail("backup-repository-not-dedicated");
  for (const item of [...manifest.items, ...(manifest.catalogSources ?? [])]) {
    if (
      typeof item.path !== "string" ||
      !/\.ya?ml$/.test(item.path) ||
      expected.has(item.path) ||
      !files.has(item.path)
    )
      fail("backup-repository-not-dedicated");
    expected.add(item.path);
  }
  // Comment files of a backup with comments (DG-203): per-document JSON, the
  // pictures and the people file, all below comments/ and listed exactly.
  const comments = manifest.comments;
  if (
    comments !== undefined &&
    (typeof comments !== "object" ||
      comments === null ||
      !Array.isArray(comments.files) ||
      !Array.isArray(comments.pictures) ||
      typeof comments.people !== "object" ||
      comments.people === null)
  )
    fail("backup-repository-not-dedicated");
  for (const item of comments
    ? [...comments.files, ...comments.pictures, comments.people]
    : []) {
    if (
      typeof item?.path !== "string" ||
      !/^comments\/(?:pictures\/)?[a-z0-9-]+\.(?:json|png|jpg|webp|svg)$/.test(
        item.path,
      ) ||
      expected.has(item.path) ||
      !files.has(item.path)
    )
      fail("backup-repository-not-dedicated");
    expected.add(item.path);
  }
  if (expected.size !== files.size) fail("backup-repository-not-dedicated");
  return { head, files };
}

/** Read-only check; GitHub's push metadata is user authority. The first write
 * also proves the token's Contents permission, without a probe commit. */
export async function checkBackupRepository(options) {
  const config = settings(options);
  const result = await inspect(config, client(config, options.deps ?? {}));
  return {
    repository: config.repository,
    branch: config.branch,
    empty: result.head === null,
  };
}

export async function runGitHubBackup(options) {
  const config = settings(options),
    deps = options.deps ?? {},
    env = options.env ?? {};
  try {
    if (
      decodeURIComponent(new URL(env.ATLAS_BACKUP_DATABASE_URL).username) !==
      "atlas_backup"
    )
      fail("backup-database-config-invalid");
  } catch {
    fail("backup-database-config-invalid");
  }
  const api = client(config, deps);
  let backup, scratch;
  try {
    let remote = await inspect(config, api);
    scratch = await realpath(
      await mkdtemp(join(deps.tmpdir ?? tmpdir(), "atlas-github-backup-")),
    );
    backup = await (deps.openBackup ?? openBackup)({ env });
    const out = join(scratch, "export");
    const exported = await backup.exportTo(out);
    const paths = await listTree(out);
    if (paths.length > 20001) fail("backup-capacity-exceeded");
    // Export is complete before any remote mutation. An empty repository needs
    // an initial Contents commit: GitHub refuses Git refs for empty repos.
    if (!remote.head) {
      const bytes = Buffer.from(
        `${JSON.stringify({ format: BACKUP_FORMAT, formatVersion: BACKUP_FORMAT_VERSION, tenantId: config.tenantId })}\n`,
      );
      await api(`/contents/${MARKER}`, {
        method: "PUT",
        body: {
          message: "Initialize Atlas backup repository",
          branch: config.branch,
          content: bytes.toString("base64"),
        },
      });
      remote = await inspect(config, api);
      if (!remote.head) fail("backup-remote-changed");
    }
    const tree = [];
    if (remote.files.has(MARKER))
      tree.push({
        path: MARKER,
        mode: "100644",
        type: "blob",
        sha: remote.files.get(MARKER).sha,
      });
    let changed = paths.length + tree.length !== remote.files.size;
    for (const path of paths) {
      const bytes = await readFile(join(out, ...path.split("/")));
      if (bytes.length > 24 * 1024 * 1024) fail("backup-capacity-exceeded");
      const digest = gitBlobSha(bytes);
      if (remote.files.get(path)?.sha !== digest) {
        changed = true;
        const blob = await api("/git/blobs", {
          method: "POST",
          body: { content: bytes.toString("base64"), encoding: "base64" },
        });
        if (blob.sha !== digest) fail("backup-github-unavailable");
      }
      tree.push({ path, mode: "100644", type: "blob", sha: digest });
    }
    let commit = remote.head;
    if (changed) {
      // Omitting base_tree replaces exactly this dedicated backup tree; deleted
      // YAML vanishes from this commit and remains reachable in its parents.
      const createdTree = await api("/git/trees", {
        method: "POST",
        body: { tree },
      });
      const createdCommit = await api("/git/commits", {
        method: "POST",
        body: {
          message: "Back up Atlas YAML",
          tree: sha(createdTree.sha),
          parents: [remote.head],
        },
      });
      commit = sha(createdCommit.sha);
      await api(`/git/refs/heads/${encodeURIComponent(config.branch)}`, {
        method: "PATCH",
        body: { sha: commit, force: false },
      });
    }
    const verified = await api(
      `/git/ref/heads/${encodeURIComponent(config.branch)}`,
    );
    if (verified.object?.sha !== commit) fail("backup-remote-changed");
    await backup.record({ exported, destination: "git", gitCommit: commit });
    return {
      commit,
      lastCommit: commit,
      changed,
      documentCount: exported.documentCount,
    };
  } catch (error) {
    if (error instanceof GitHubBackupError) throw error;
    throw new GitHubBackupError("backup-failed");
  } finally {
    try {
      await backup?.close();
    } finally {
      if (scratch) await rm(scratch, { recursive: true, force: true });
    }
  }
}
