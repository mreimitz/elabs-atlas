// The builder image's file tree, read from the Dockerfile and .dockerignore of this checkout
// (DG-529): the files the `source` and `builder` stages copy from the build context. Shared by
// the tests that rebuild a builder-shaped tree, so each reads the image the same way.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { dockerignoreAdmits } from "../../builder-parity.mjs";

const repository = fileURLToPath(new URL("../../../", import.meta.url));

/** The stage `name` of the Dockerfile text `source`, from its FROM line to the next one. */
export function stage(source, name) {
  const from = source.search(new RegExp(`^FROM .* AS ${name}$`, "m"));
  if (from < 0) throw new Error(`The Dockerfile has no stage ${name}`);
  const next = source.indexOf("\nFROM ", from + 1);
  return source.slice(from, next === -1 ? undefined : next);
}

/** The COPY sources of `stages` (no `--from` copies): `{ src, target }` each. */
function copies(dockerfile, stages) {
  const found = [];
  for (const name of stages)
    for (const m of stage(dockerfile, name).matchAll(
      /^COPY (?!--)(.+) (\S+)$/gm,
    ))
      for (const src of m[1].split(" ")) found.push({ src, target: m[2] });
  return found;
}

/**
 * Files and folders (ending in `/`) that `stages` copy, relative to /app; glob sources are left
 * out (`builderTreeFiles` reads them). `dockerfile` is the Dockerfile's text (default this
 * checkout's).
 */
export function copiedPaths(
  stages = ["source", "builder"],
  dockerfile = readFileSync(join(repository, "Dockerfile"), "utf8"),
) {
  return copies(dockerfile, stages)
    .filter(({ src }) => !src.includes("*"))
    .map(({ src, target }) =>
      target === "./"
        ? src
        : src.endsWith("/")
          ? src
          : posix.join(target.replace(/^\.\//, ""), posix.basename(src)),
    );
}

/** Whether `file` is one of `paths` or below one of its folders. */
export const inImage = (file, paths) =>
  paths.some((p) => p === file || (p.endsWith("/") && file.startsWith(p)));

/**
 * The files the builder image carries from the build context of `root`: the files git tracks
 * (cached only: an untracked local file is not evidence the image has it) that the `source` and
 * `builder` stages copy, globs included, that .dockerignore admits and that exist.
 */
export function builderTreeFiles(root = repository) {
  const read = (path) => readFileSync(join(root, path), "utf8");
  const dockerfile = read("Dockerfile");
  const ignore = read(".dockerignore").split("\n");
  const paths = copiedPaths(["source", "builder"], dockerfile);
  const globs = copies(dockerfile, ["source", "builder"])
    .filter(({ src }) => src.includes("*"))
    .map(
      ({ src }) =>
        new RegExp(
          `^${src.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`,
        ),
    );
  return execFileSync("git", ["ls-files", "-z", "--cached"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(
      (file) =>
        file &&
        (inImage(file, paths) || globs.some((glob) => glob.test(file))) &&
        dockerignoreAdmits(ignore, file) &&
        existsSync(join(root, file)),
    );
}
