#!/usr/bin/env node
/**
 * The S1 comparison as a script (`pnpm builder:parity [builder-tag]`, after
 * `pnpm image:builder`; DG-390, contract A criterion 2). Never pushes or deploys.
 *
 * 1. Edition build: a temporary context with only scripts/edition/Dockerfile, its
 *    .dockerignore and pack/acme/ (the reference pack), FROM the local builder image, onto
 *    the pinned runtime base of the Dockerfile (runtimeBase in scripts/release/version.mjs).
 * 2. In-tree build: the release Dockerfile's runtime target of the same commit with
 *    ATLAS_PACK=acme, from a temporary `git archive HEAD` with acme copied into pack/acme/
 *    (this checkout's pack/ is never written).
 * 3. /app of both images is exported (`docker create` + `docker cp`), every entry hashed
 *    (SHA-256 for files, the target for symbolic links, plus the permission bits), and the sorted lists compared.
 *
 * With `--template` (`pnpm builder:parity --template`, DG-393 milestone 2) the edition side is
 * the edition template instead: `edition-template/` (Dockerfile, .dockerignore, build.sh) with
 * the acme pack and a declaration naming the local builder (`<tag>@<image id>`, the edition
 * version of the template, the Atlas version the builder stands for), built by `build.sh` with
 * ATLAS_BUILDER_LOCAL. Its labels are then compared with what `atlas edition args` derives
 * (contract C criterion 3) before the trees are (criterion 4).
 *
 * Exit 0 identical, 1 different (or a build failed), 2 NOT RUN (docker or the builder
 * image absent, the builder not built from HEAD, tracked files changed, or untracked files
 * .dockerignore admits present: the builder's context would differ from HEAD's). The temporary
 * folders, containers and both throwaway images are removed on every path.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runningAtlasVersion } from "../server/organization-pack.mjs";
import {
  EDITION_LABELS,
  editionBuildArgs,
  editionTag,
} from "./edition-image.mjs";
import { localImageTags } from "./image-labels.mjs";
import { runtimeBase } from "./release/version.mjs";
import { ACME_FIXTURE, dockerRunner } from "./smoke-builder-image.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const EDITION_TEMPLATE = join(root, "scripts/edition");
export const PARITY_PACK = "acme";
/** The edition template of contract C (DG-393) and the files of it the build reads. */
export const TEMPLATE_DIR = join(root, "edition-template");
export const TEMPLATE_FILES = Object.freeze([
  "Dockerfile",
  ".dockerignore",
  "build.sh",
]);

/**
 * The parity edition's declaration: the template's, with the local builder by its image ID
 * (no registry digest exists for an image that was never pushed), the runtime base the
 * Dockerfile pins, and the Atlas version the builder stands for (an edge builder: the package
 * version it was built from, as the pack loader reads it).
 */
export function templateDeclaration({
  template,
  builderTag,
  builderId,
  builderVersion,
  base,
  packageFile,
}) {
  return {
    ...template,
    $comment: "builder:parity --template: the local builder by image ID.",
    atlas: {
      version: runningAtlasVersion({
        env: { ATLAS_VERSION: builderVersion },
        ...(packageFile ? { packageFile } : {}),
      }),
      builder: `${builderTag}@${builderId}`,
      runtime: base,
    },
  };
}

/**
 * Problems of the edition image's labels against the values `atlas edition args` derives from
 * the declaration, the pack and the builder's `atlas version` (the build time: present only).
 */
export function templateLabelProblems(labels, { declaration, range, facts }) {
  const want = Object.fromEntries(
    editionBuildArgs({ declaration, range, facts, created: "" }),
  );
  const problems = [];
  for (const { label, arg } of EDITION_LABELS) {
    const value = labels?.[label];
    if (value === undefined || value === "") problems.push(`${label}: missing`);
    else if (arg !== "LABEL_CREATED" && value !== want[arg])
      problems.push(
        `${label}: ${JSON.stringify(value)} is not ${JSON.stringify(want[arg])}`,
      );
  }
  return problems;
}

/**
 * Every entry below `dir`, sorted by path: `{path, digest}` with `sha256:<hex>` for a file,
 * `symlink:<target>` for a link and `dir` for a folder, each followed by ` mode:<octal>`
 * (the permission bits, so an executable bit or a writable file differs too).
 * @param {string} dir
 */
export function hashTree(dir) {
  const entries = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      const full = join(current, name);
      const path = relative(dir, full).split(sep).join("/");
      const stat = lstatSync(full);
      const mode = ` mode:${(stat.mode & 0o777).toString(8).padStart(3, "0")}`;
      if (stat.isSymbolicLink())
        entries.push({ path, digest: `symlink:${readlinkSync(full)}${mode}` });
      else if (stat.isDirectory()) {
        entries.push({ path, digest: `dir${mode}` });
        walk(full);
      } else
        entries.push({
          path,
          digest: `sha256:${createHash("sha256").update(readFileSync(full)).digest("hex")}${mode}`,
        });
    }
  };
  walk(dir);
  return entries.sort((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  );
}

/**
 * Compare two hashed trees.
 * @param {{path: string, digest: string}[]} edition
 * @param {{path: string, digest: string}[]} inTree
 */
export function compareTrees(edition, inTree) {
  const a = new Map(edition.map((e) => [e.path, e.digest]));
  const b = new Map(inTree.map((e) => [e.path, e.digest]));
  const onlyEdition = [...a.keys()].filter((p) => !b.has(p)).sort();
  const onlyInTree = [...b.keys()].filter((p) => !a.has(p)).sort();
  const changed = [...a.keys()]
    .filter((p) => b.has(p) && a.get(p) !== b.get(p))
    .sort();
  const files = (m) =>
    [...m.values()].filter((d) => d.startsWith("sha256:")).length;
  return {
    identical: onlyEdition.length + onlyInTree.length + changed.length === 0,
    counts: {
      edition: { entries: a.size, files: files(a) },
      inTree: { entries: b.size, files: files(b) },
    },
    onlyEdition,
    onlyInTree,
    changed,
  };
}

/**
 * True when `.dockerignore` (its lines) lets `path` into the build context: the last
 * matching pattern decides, `!` admits, a pattern matches the path or a folder above it,
 * `*` and `?` stay within one path segment and `**` spans any number of them.
 * @param {string[]} lines
 * @param {string} path a repository-relative path with forward slashes
 */
export function dockerignoreAdmits(lines, path) {
  let excluded = false;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const negated = line.startsWith("!");
    const pattern = (negated ? line.slice(1) : line)
      .replace(/^\/+/, "")
      .replace(/\/+$/, "");
    if (!pattern) continue;
    let source = "";
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i];
      if (c === "*" && pattern[i + 1] === "*") {
        const slash = pattern[i + 2] === "/";
        source += slash ? "(?:.*/)?" : ".*";
        i += slash ? 2 : 1;
      } else if (c === "*") source += "[^/]*";
      else if (c === "?") source += "[^/]";
      else source += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
    if (new RegExp(`^${source}(?:/.*)?$`).test(path)) excluded = !negated;
  }
  return !excluded;
}

/** The two `docker build` argument lists. */
export function parityBuilds({
  builderTag,
  base,
  editionTag,
  editionContext,
  inTreeTag,
  inTreeContext,
  pack = PARITY_PACK,
}) {
  return {
    edition: [
      "build",
      "--build-arg",
      `ATLAS_BUILDER=${builderTag}`,
      "--build-arg",
      `ATLAS_RUNTIME_BASE=${base}`,
      "--build-arg",
      `ATLAS_PACK=${pack}`,
      "--tag",
      editionTag,
      editionContext,
    ],
    inTree: [
      "build",
      "--build-arg",
      `ATLAS_PACK=${pack}`,
      "--tag",
      inTreeTag,
      inTreeContext,
    ],
  };
}

const gitText = (...args) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

/**
 * Lay out both build contexts below `work`; returns their paths. With `declaration` the
 * edition side is the edition template with that declaration.
 */
function makeContexts(work, { declaration } = {}) {
  const edition = join(work, "edition");
  mkdirSync(join(edition, "pack"), { recursive: true });
  if (declaration) {
    for (const file of TEMPLATE_FILES)
      cpSync(join(TEMPLATE_DIR, file), join(edition, file));
    writeFileSync(
      join(edition, "atlas.edition.json"),
      `${JSON.stringify(declaration, null, 2)}\n`,
    );
  } else {
    cpSync(join(EDITION_TEMPLATE, "Dockerfile"), join(edition, "Dockerfile"));
    cpSync(
      join(EDITION_TEMPLATE, ".dockerignore"),
      join(edition, ".dockerignore"),
    );
  }
  cpSync(ACME_FIXTURE, join(edition, "pack", PARITY_PACK), { recursive: true });
  const inTree = join(work, "in-tree");
  mkdirSync(inTree);
  const archive = spawnSync("git", ["archive", "--format=tar", "HEAD"], {
    cwd: root,
    maxBuffer: 2 * 1024 * 1024 * 1024,
  });
  if (archive.status !== 0)
    throw new Error(`git archive failed: ${archive.stderr}`);
  const untar = spawnSync("tar", ["-x", "-C", inTree], {
    input: archive.stdout,
  });
  if (untar.status !== 0) throw new Error(`tar failed: ${untar.stderr}`);
  cpSync(ACME_FIXTURE, join(inTree, "pack", PARITY_PACK), { recursive: true });
  return { edition, inTree };
}

/**
 * Run the comparison. Every dependency is injectable so the exit-code mapping and the
 * cleanup run without docker.
 * @returns {number} 0 identical, 1 different or a build failed, 2 NOT RUN
 */
export function runParity({
  docker = dockerRunner,
  git = gitText,
  builderTag = localImageTags().builder,
  base = runtimeBase,
  workDir = () => mkdtempSync(join(tmpdir(), "atlas-builder-parity-")),
  contexts = makeContexts,
  hash = hashTree,
  removeDir = (dir) => rmSync(dir, { recursive: true, force: true }),
  dockerignore = () => readFileSync(join(root, ".dockerignore"), "utf8"),
  suffix = `${process.pid}-${randomBytes(4).toString("hex")}`,
  out = console.log,
  err = console.error,
  template = false,
  shell = shellRunner,
  readTemplate = () =>
    JSON.parse(readFileSync(join(TEMPLATE_DIR, "atlas.edition.json"), "utf8")),
  packRange = () =>
    JSON.parse(readFileSync(join(ACME_FIXTURE, "pack.json"), "utf8")).atlas,
} = {}) {
  if (docker(["version", "--format", "{{.Server.Version}}"]).status !== 0) {
    err("builder:parity NOT RUN: docker is not available.");
    return 2;
  }
  const inspected = docker([
    "image",
    "inspect",
    "--format",
    '{{index .Config.Labels "org.opencontainers.image.revision"}}',
    builderTag,
  ]);
  if (inspected.status !== 0) {
    err(
      `builder:parity NOT RUN: image ${builderTag} is absent (build it with pnpm image:builder).`,
    );
    return 2;
  }
  const head = git("rev-parse", "HEAD");
  if (inspected.stdout.trim() !== head) {
    err(
      `builder:parity NOT RUN: ${builderTag} was built from ${inspected.stdout.trim() || "an unlabelled tree"}, not HEAD ${head}; rebuild it with pnpm image:builder.`,
    );
    return 2;
  }
  if (git("status", "--porcelain", "--untracked-files=no") !== "") {
    err(
      "builder:parity NOT RUN: tracked files differ from HEAD, so the builder and the in-tree build would not share one commit; commit first.",
    );
    return 2;
  }
  // An untracked file .dockerignore admits was in the builder's context but is not in
  // `git archive HEAD`, so the two sides would not share one tree either.
  const ignore = dockerignore().split("\n");
  const admitted = git("ls-files", "--others", "--exclude-standard", "-z")
    .split("\0")
    .filter((path) => path && dockerignoreAdmits(ignore, path));
  if (admitted.length) {
    err(
      `builder:parity NOT RUN: ${admitted.length} untracked file(s) the image build would copy (${admitted.slice(0, 5).join(", ")}${admitted.length > 5 ? ", ..." : ""}); commit or remove them first.`,
    );
    return 2;
  }
  let declaration = null;
  let facts = null;
  if (template) {
    const meta = docker([
      "image",
      "inspect",
      "--format",
      '{{.Id}} {{index .Config.Labels "org.opencontainers.image.version"}}',
      builderTag,
    ]);
    const version = docker([
      "run",
      "--rm",
      "--network",
      "none",
      builderTag,
      "atlas",
      "version",
    ]);
    const [builderId, builderVersion] = meta.stdout.trim().split(" ");
    try {
      facts = JSON.parse(version.stdout);
    } catch {
      facts = null;
    }
    if (
      meta.status !== 0 ||
      version.status !== 0 ||
      !/^sha256:[0-9a-f]{64}$/.test(builderId ?? "") ||
      !facts
    ) {
      err(
        `builder:parity NOT RUN: cannot read the image ID, version label or atlas version of ${builderTag}.`,
      );
      return 2;
    }
    declaration = templateDeclaration({
      template: readTemplate(),
      builderTag,
      builderId,
      builderVersion,
      base: base(),
    });
  }
  const tags = {
    edition: `atlas-parity-edition-${suffix}`,
    inTree: `atlas-parity-in-tree-${suffix}`,
  };
  const built = [];
  const containers = [];
  let work = null;
  try {
    work = workDir();
    const context = contexts(work, { declaration });
    const builds = parityBuilds({
      builderTag,
      base: base(),
      editionTag: tags.edition,
      editionContext: context.edition,
      inTreeTag: tags.inTree,
      inTreeContext: context.inTree,
    });
    const trees = {};
    for (const side of ["edition", "inTree"]) {
      const started = Date.now();
      const viaTemplate = template && side === "edition";
      // build.sh also tags the image with its C6 tag; both are removed afterwards.
      if (viaTemplate) built.push(editionTag(declaration));
      const result = viaTemplate
        ? shell([join(context.edition, "build.sh"), "--tag", tags.edition], {
            env: { ATLAS_BUILDER_LOCAL: builderTag },
          })
        : docker(builds[side], { inherit: true });
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (result.status !== 0) {
        err(`FAIL ${side} build: exit ${result.status} (${seconds} s)`);
        return 1;
      }
      built.push(tags[side]);
      out(`built ${side} image ${tags[side]} (${seconds} s)`);
      if (viaTemplate) {
        const inspected = docker([
          "image",
          "inspect",
          "--format",
          "{{json .Config.Labels}}",
          tags.edition,
        ]);
        let labels = null;
        try {
          labels = JSON.parse(inspected.stdout);
        } catch {
          labels = null;
        }
        const problems = templateLabelProblems(labels, {
          declaration,
          range: packRange(),
          facts,
        });
        if (inspected.status !== 0 || problems.length) {
          for (const problem of problems) err(`label ${problem}`);
          err("FAIL builder:parity: the edition image's labels are wrong.");
          return 1;
        }
        out(
          `edition labels: the ${EDITION_LABELS.length} labels of contracts A4 and C3 match the declaration, the pack and the builder.`,
        );
      }
      const name = `${tags[side]}-export`;
      if (docker(["create", "--name", name, tags[side]]).status !== 0) {
        err(`FAIL ${side}: docker create`);
        return 1;
      }
      containers.push(name);
      const target = join(work, `export-${side}`);
      const copied = docker(["cp", `${name}:/app`, target]);
      if (copied.status !== 0) {
        err(`FAIL ${side}: docker cp ${copied.stderr.trim()}`);
        return 1;
      }
      trees[side] = hash(target);
    }
    const result = compareTrees(trees.edition, trees.inTree);
    out(
      `edition: ${result.counts.edition.files} files (${result.counts.edition.entries} entries); in-tree: ${result.counts.inTree.files} files (${result.counts.inTree.entries} entries)`,
    );
    if (result.identical) {
      out(
        `builder:parity identical: every path, SHA-256 and permission bits under /app match (pack ${PARITY_PACK}, commit ${head}${template ? ", edition template" : ""}).`,
      );
      return 0;
    }
    const first = (label, list) => {
      if (list.length)
        err(
          `${label} (${list.length}): ${list.slice(0, 20).join(", ")}${list.length > 20 ? ", ..." : ""}`,
        );
    };
    first("only in the edition", result.onlyEdition);
    first("only in the in-tree build", result.onlyInTree);
    first("content differs", result.changed);
    err("FAIL builder:parity: the runtime file trees differ.");
    return 1;
  } finally {
    for (const name of containers)
      if (docker(["rm", "--force", name]).status !== 0)
        err(`builder:parity cleanup: remove container ${name} manually.`);
    for (const tag of built)
      if (docker(["image", "rm", "--force", tag]).status !== 0)
        err(`builder:parity cleanup: remove image ${tag} manually.`);
    if (work) removeDir(work);
  }
}

/** Run `sh <script> ...` with the output shown; the edition template's build.sh. */
export function shellRunner(args, { env } = {}) {
  const result = spawnSync("sh", args, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "inherit", "inherit"],
  });
  return { status: result.status ?? 1 };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const argv = process.argv.slice(2);
  const template = argv.includes("--template");
  const rest = argv.filter((arg) => arg !== "--template");
  process.exitCode = runParity({
    template,
    ...(rest[0] ? { builderTag: rest[0] } : {}),
  });
}
