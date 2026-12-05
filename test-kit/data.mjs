// The pack test kit's data (kit-internal; a check reaches it only through test-kit/index.mjs):
// the files the kit reads that the builder image keeps out of /app, because contract A3 allows
// no docs/ folder and no core tests there (docs/release-artifacts.md, "The builder image").
//
//   authoring       the authoring package's sources (mcp/authoring-package.json, every source
//                   it lists and the served skills of mcp/skills/), at their repository paths
//   presentations   the presentation linter fixtures of tests/fixtures/presentations/
//   other sets      the other core fixtures the kit's fixture names read (FIXTURE_DATA below,
//                   used by test-kit/fixtures.mjs): each one folder, or some files of one
//
// A source checkout reads each at its repository place. The builder image carries a copy
// staged by the Dockerfile's `test-kit-data` stage (`node test-kit/data.mjs <out>`) at
// test-kit/data/<name>/, built from the same build context as the rest of /app.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  lstatSync,
  realpathSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

/** Where the builder image stages the kit's data, relative to the repository root. */
export const STAGED_DATA = "test-kit/data";

/** The presentation fixtures' folder in a source checkout. */
export const PRESENTATION_FIXTURES = "tests/fixtures/presentations";

/** The authoring package manifest, relative to the authoring source root. */
export const AUTHORING_MANIFEST = "mcp/authoring-package.json";

/** The served skills folder, relative to the authoring source root. */
export const SERVED_SKILLS = "mcp/skills";

/**
 * The core fixtures the kit carries (test-kit/fixtures.mjs): data set name to its checkout folder
 * and, where the set holds only some of the folder's files, the pattern its paths (relative to
 * the folder) match. A fixture outside these is not in the builder image, so the kit's fixture
 * names do not read it in a source checkout either.
 */
export const FIXTURE_DATA = Object.freeze({
  dialect: { checkout: "src/spec/dialect/__fixtures__" },
  "kind-baseline": { checkout: "scripts/fixtures/kind-baseline" },
  "layout-baseline": { checkout: "scripts/fixtures/layout-baseline" },
  "layout-quality": { checkout: "scripts/fixtures/layout-quality" },
  model: {
    checkout: "scripts/tests/fixtures",
    include: /^banking-model\.json$/,
  },
  presentations: { checkout: PRESENTATION_FIXTURES, marker: "expected.json" },
  stories: { checkout: "tests/fixtures/stories" },
  "story-ops": { checkout: "tests/fixtures/story-ops" },
  design: { checkout: "tests/fixtures/design" },
  // The story player's fixture sources, not its screenshot baselines or Vite entries.
  "story-player": {
    checkout: "tests/fixtures/story-player",
    include: /^[^/]+\.(?:md|yaml|json|mjs)$/,
  },
  "story-template-harness": {
    checkout: "tests/story-template-harness",
    include: /^fixtures\.mjs$/,
  },
});

/**
 * The data sets and how a checkout holds each: name to its checkout folder (`""`: the root), the
 * file whose presence marks the checkout place (none: the folder itself) and the pattern of the
 * files a set holds (none: every file below the folder).
 */
const DATA_SETS = Object.freeze({
  authoring: { checkout: "", marker: AUTHORING_MANIFEST },
  ...FIXTURE_DATA,
});

/** Whether data set `name` holds its folder's file `rel` (a `/`-separated relative path). */
export function carries(name, rel) {
  const set = DATA_SETS[name];
  if (!set) throw new Error(`Unknown kit data set "${name}"`);
  return !set.include || set.include.test(rel);
}

/**
 * The folder holding data set `name` under `root`: its checkout place when that holds the set,
 * else the staged copy (test-kit/data/<name>/). An absent set names the checkout place, so a
 * read fails naming the file a checkout would have.
 */
export function dataRoot(name, root = repositoryRoot) {
  const set = DATA_SETS[name];
  if (!set) throw new Error(`Unknown kit data set "${name}"`);
  const checkout = join(root, set.checkout);
  const marker = set.marker ?? "";
  if (existsSync(join(checkout, marker))) return checkout;
  const staged = join(root, STAGED_DATA, name);
  return existsSync(join(staged, marker)) ? staged : checkout;
}

/**
 * Repository path `path` under `root`, or its staged authoring copy when the checkout place is
 * absent and the staged copy holds it (the served skills in the builder image).
 */
export function located(path, root = repositoryRoot) {
  const own = join(root, path);
  if (existsSync(own)) return own;
  const staged = join(root, STAGED_DATA, "authoring", path);
  return existsSync(staged) ? staged : own;
}

/**
 * Every file below `dir`, as `/`-separated paths relative to it, sorted. A dotfile or anything
 * below a dot folder (`.DS_Store`, an editor's swap file) is local junk and skipped; a symbolic
 * link is refused rather than skipped, so a link never silently drops or adds a file.
 */
function filesBelow(dir) {
  const files = [];
  for (const entry of readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = relative(dir, join(entry.parentPath ?? entry.path, entry.name))
      .split("\\")
      .join("/");
    if (path.split("/").some((part) => part.startsWith("."))) continue;
    if (entry.isSymbolicLink())
      throw new Error(`Kit data ${path} is a symbolic link`);
    if (entry.isFile()) files.push(path);
  }
  return files.sort();
}

/**
 * The repository paths of each data set, as `stageData` copies them: `authoring` is the
 * manifest, every source it lists and every file of the served skills folder; every other set
 * the files of its folder it holds (relative to the folder).
 */
export function dataFiles(root = repositoryRoot) {
  const manifest = JSON.parse(
    readFileSync(join(root, AUTHORING_MANIFEST), "utf8"),
  );
  if (!Array.isArray(manifest.sources))
    throw new Error(`${AUTHORING_MANIFEST} lists no sources`);
  const authoring = new Set([AUTHORING_MANIFEST, ...manifest.sources]);
  for (const file of filesBelow(join(root, SERVED_SKILLS)))
    authoring.add(`${SERVED_SKILLS}/${file}`);
  const files = { authoring: [...authoring].sort() };
  for (const [name, set] of Object.entries(FIXTURE_DATA)) {
    // A missing folder is an error, never an empty set: the image would lack the fixtures.
    if (!existsSync(join(root, set.checkout)))
      throw new Error(`Kit data set ${name}: ${set.checkout} is missing`);
    files[name] = filesBelow(join(root, set.checkout)).filter((file) =>
      carries(name, file),
    );
  }
  return files;
}

/**
 * Copies the kit's data from the checkout at `root` to `out/<name>/` (the builder image's
 * test-kit/data/). Refuses a path that leaves its set, and a source that is not a regular file.
 */
export function stageData(out, root = repositoryRoot) {
  const files = dataFiles(root);
  const counts = {};
  for (const [name, list] of Object.entries(files)) {
    const source = join(root, DATA_SETS[name].checkout);
    const base = realpathSync(source);
    for (const file of list) {
      if (
        typeof file !== "string" ||
        file.startsWith("/") ||
        file.split("/").some((part) => !part || part === "." || part === "..")
      )
        throw new Error(`Unsafe kit data path: ${file}`);
      const from = join(source, file);
      if (!lstatSync(from).isFile())
        throw new Error(`Kit data ${file} is not a regular file`);
      // A symlinked folder on the way would carry a file from outside the set.
      if (!realpathSync(from).startsWith(base + sep))
        throw new Error(`Kit data ${file} leaves its folder through a link`);
      const to = join(out, name, file);
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to);
    }
    counts[name] = list.length;
  }
  return counts;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [out, ...extra] = process.argv.slice(2);
  if (!out || extra.length) {
    console.error("Usage: node test-kit/data.mjs <out>");
    process.exit(2);
  }
  console.log(JSON.stringify(stageData(resolve(out))));
}
