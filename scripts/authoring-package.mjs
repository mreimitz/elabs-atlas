import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const NAME = "atlas-authoring";
const ADAPTER = "skill-directory-v1";
const SKILLS = [
  "atlas",
  "atlas-comments",
  "atlas-diagrams",
  "atlas-documents",
  "atlas-illustrations",
  "atlas-stories",
];
const MAX_BYTES = 4 * 1024 * 1024;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fail = (message) => {
  throw new Error(message);
};
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const exists = (file) => {
  try {
    fs.lstatSync(file);
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
};

// The pack test kit's staged copy of the sources (test-kit/data.mjs, its STAGED_DATA): the
// builder image has no mcp/ or docs/ at /app, only this copy, so the command line builds and
// checks from it there. The import is computed: an installed package carries no test-kit/
// (see moduleClosure), and there the command reads no staged copy.
const MANIFEST = "mcp/authoring-package.json";
const KIT_DATA = new URL("../test-kit/data.mjs", import.meta.url);
const STAGED_SOURCES = exists(fileURLToPath(KIT_DATA))
  ? `${stagedData(await import(KIT_DATA.href))}/authoring`
  : null;
/** The kit's STAGED_DATA, or a clear error now rather than a missing file at the first read. */
function stagedData(kit) {
  if (typeof kit.STAGED_DATA !== "string" || !kit.STAGED_DATA)
    fail(
      `${fileURLToPath(KIT_DATA)} exports no STAGED_DATA; the authoring package cannot find the pack test kit's staged sources`,
    );
  return kit.STAGED_DATA;
}
/**
 * The folder the package's sources are read from under `root`: the checkout when it holds the
 * manifest, else the pack test kit's staged copy when that holds it, else the checkout (so a
 * missing manifest is reported at its checkout place). The kit's dataRoot("authoring") agrees.
 */
export function sourceRoot(root = ROOT) {
  if (exists(path.join(root, MANIFEST)) || !STAGED_SOURCES) return root;
  const staged = path.join(root, STAGED_SOURCES);
  return exists(path.join(staged, MANIFEST)) ? staged : root;
}

// Check every component, including dangling symlinks. Never resolve user links away.
function safePath(file) {
  const absolute = path.resolve(file);
  let cursor = path.parse(absolute).root;
  for (const part of absolute
    .slice(cursor.length)
    .split(path.sep)
    .filter(Boolean)) {
    cursor = path.join(cursor, part);
    if (exists(cursor) && fs.lstatSync(cursor).isSymbolicLink())
      fail(`Symlink forbidden: ${cursor}`);
  }
  return absolute;
}
function read(file) {
  safePath(file);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_BYTES)
    fail(`Expected bounded regular file: ${file}`);
  return fs.readFileSync(file, "utf8");
}
function relative(file) {
  if (
    typeof file !== "string" ||
    file.includes("\\") ||
    file.startsWith("/") ||
    file.split("/").some((p) => !p || p === "." || p === "..") ||
    !/^[a-zA-Z0-9_./-]+$/.test(file)
  )
    fail(`Unsafe package path: ${file}`);
  const parts = file.split("/");
  const skill =
    parts[0] === "skills" &&
    SKILLS.includes(parts[1]) &&
    ((parts.length === 3 && parts[2] === "SKILL.md") ||
      (parts.length === 4 &&
        parts[2] === "references" &&
        /^[a-z0-9-]+\.md$/.test(parts[3])));
  const generated =
    file === ".claude-plugin/plugin.json" ||
    (parts.length === 4 &&
      parts[0] === ".agents" &&
      parts[1] === "skills" &&
      SKILLS.includes(parts[2]) &&
      parts[3] === "SKILL.md");
  const runtime =
    /^src\/illustration\/(authoring|kit)\/[a-z0-9-]+\.mjs$/.test(file) ||
    [
      "schema/illustration-build.v1.json",
      "scripts/illustration-author.mjs",
      "scripts/authoring-package.mjs",
      "scripts/authoring-package-launch.mjs",
      "docs/illustration-authoring.md",
    ].includes(file);
  if (!skill && !generated && !runtime)
    fail(`Not an allowed skill/reference/runtime file: ${file}`);
  return file;
}
/** The plugin author when no organization pack words one (`authoringPackage.author`). */
export const DEFAULT_AUTHOR = "Atlas";
function generatedFiles(files, version, author) {
  const result = [
    {
      path: ".claude-plugin/plugin.json",
      content: json({
        name: NAME,
        version,
        author: { name: author },
        description:
          "Canonical Atlas authoring skills and portable illustration toolkit.",
      }),
    },
  ];
  for (const skill of SKILLS) {
    const canonical = files.find((f) => f.path === `skills/${skill}/SKILL.md`);
    if (!canonical) fail(`Missing canonical skill: ${skill}`);
    const description = canonical.content.match(/^description: (.+)$/m)?.[1];
    if (!description) fail(`Missing skill description: ${skill}`);
    const parsed = description.startsWith('"')
      ? JSON.parse(description)
      : description;
    result.push({
      path: `.agents/skills/${skill}/SKILL.md`,
      content: `---\nname: ${skill}\ndescription: ${JSON.stringify(parsed)}\n---\n\nRead and follow the [canonical ${skill} skill](../../../skills/${skill}/SKILL.md). This generated adapter adds no authoring policy.\n`,
    });
  }
  return result;
}
function header(value) {
  if (
    value.schemaVersion !== 1 ||
    value.name !== NAME ||
    value.adapter !== ADAPTER ||
    !/^\d+\.\d+\.\d+$/.test(value.version)
  )
    fail("Unsupported package schema, name, adapter or version");
  if (
    !value.dependencies ||
    Object.keys(value.dependencies).sort().join(",") !==
      "installer,service,toolkit" ||
    Object.values(value.dependencies).some(
      (v) => typeof v !== "string" || v.length > 1000,
    )
  )
    fail("Invalid dependency inventory");
}
export function references(files) {
  const names = new Set(files.map((f) => f.path));
  const report = [];
  for (const file of files.filter((f) => f.path.endsWith(".md"))) {
    // Validate inline links/images, reference definitions, autolinks and HTML links
    // throughout every Markdown file. Code examples are literal, not navigation.
    const prose = file.content
      .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, "")
      .replace(/`+[^`]*`+/g, "");
    const links = [
      ...Array.from(
        prose.matchAll(
          /!?\[[^\]]*\]\(\s*(?:<([^>]+)>|([^\s)]+))(?:\s+["'][^"']*["'])?\s*\)/g,
        ),
        (m) => m[1] ?? m[2],
      ),
      ...Array.from(
        prose.matchAll(/^ {0,3}\[[^\]^]+\]:\s*(?:<([^>]+)>|(\S+))/gm),
        (m) => m[1] ?? m[2],
      ),
      ...Array.from(prose.matchAll(/<(https?:[^>]+)>/g), (m) => m[1]),
      ...Array.from(
        prose.matchAll(/(?:href|src)=["']([^"']+)["']/g),
        (m) => m[1],
      ),
    ];
    for (const link of links) {
      if (/^(https?:\/\/|mailto:|#)/.test(link)) {
        report.push({
          from: file.path,
          target: link,
          kind: link.startsWith("#") ? "anchor" : "external",
        });
        continue;
      }
      const target = decodeURIComponent(link.split("#")[0]);
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(file.path), target),
      );
      if (
        target.startsWith("/") ||
        target.includes("\\") ||
        !names.has(resolved)
      )
        fail(`Unbundled reference: ${file.path} -> ${link}`);
      report.push({ from: file.path, target: resolved, kind: "bundled" });
    }
  }
  return report;
}
function moduleClosure(files) {
  const names = new Set(files.map((f) => f.path));
  for (const file of files.filter((f) => f.path.endsWith(".mjs"))) {
    const imports = [
      ...file.content.matchAll(
        /^\s*(?:import|export)\s+(?:[\w*{},\s]+\s+from\s*)?["']([^"'\n]+)["']/gm,
      ),
    ];
    for (const [, specifier] of imports) {
      if (specifier.startsWith("node:")) continue;
      const target = path.posix.normalize(
        path.posix.join(path.posix.dirname(file.path), specifier),
      );
      if (!specifier.startsWith(".") || !names.has(target))
        fail(`Unbundled module dependency: ${file.path} -> ${specifier}`);
    }
  }
}
/** The author a bundle's own plugin manifest names; a bundle is checked against itself. */
function bundleAuthor(files) {
  let author;
  try {
    author = JSON.parse(
      files.find((f) => f.path === ".claude-plugin/plugin.json")?.content,
    )?.author?.name;
  } catch {
    author = undefined;
  }
  if (typeof author !== "string" || !author.trim() || author.length > 80)
    fail("Generated client adapter mismatch: .claude-plugin/plugin.json");
  return author;
}
export function validateBundle(bundle) {
  header(bundle);
  if (
    !Array.isArray(bundle.files) ||
    !bundle.files.length ||
    bundle.files.length > 256
  )
    fail("Invalid file inventory");
  const names = new Set();
  let total = 0;
  for (const file of bundle.files) {
    relative(file.path);
    if (
      names.has(file.path) ||
      typeof file.content !== "string" ||
      file.sha256 !== hash(file.content) ||
      file.bytes !== Buffer.byteLength(file.content)
    )
      fail(`Duplicate or corrupt file: ${file.path}`);
    names.add(file.path);
    total += file.bytes;
    if (file.bytes > 512 * 1024 || total > MAX_BYTES)
      fail("Package exceeds size limit");
  }
  for (const skill of SKILLS)
    if (!names.has(`skills/${skill}/SKILL.md`))
      fail(`Missing canonical skill: ${skill}`);
  for (const generated of generatedFiles(
    bundle.files,
    bundle.version,
    bundleAuthor(bundle.files),
  )) {
    if (
      bundle.files.find((f) => f.path === generated.path)?.content !==
      generated.content
    )
      fail(`Generated client adapter mismatch: ${generated.path}`);
  }
  references(bundle.files);
  moduleClosure(bundle.files);
  const { sha256, ...payload } = bundle;
  if (sha256 !== hash(json(payload))) fail("Package checksum mismatch");
  return bundle;
}
/**
 * A skill file's text with every `{{pack:<key>}}` replaced by `markers[key]` (the organization
 * pack's wording, `packMarkerTable` in server/authoring-guidance.mjs); an unknown key stays.
 */
const withPackMarkers = (text, markers) =>
  text.replace(/\{\{pack:(\w+)\}\}/g, (marker, key) =>
    Object.hasOwn(markers, key) ? markers[key] : marker,
  );
export function build(
  root = ROOT,
  { author = DEFAULT_AUTHOR, markers = {} } = {},
) {
  const manifest = JSON.parse(read(path.join(root, MANIFEST)));
  header(manifest);
  if (!Array.isArray(manifest.sources) || manifest.sources.length > 256)
    fail("Invalid source allowlist");
  const files = [...manifest.sources].sort().map((source) => {
    if (
      typeof source !== "string" ||
      source.startsWith(".") ||
      source.startsWith("/")
    )
      fail(`Invalid canonical source: ${source}`);
    const destination = relative(
      source.startsWith("mcp/") ? source.slice(4) : source,
    );
    const raw = read(path.join(root, source));
    const text = destination.startsWith("skills/")
      ? withPackMarkers(raw, markers)
      : raw;
    const content = destination.endsWith("/SKILL.md")
      ? text.replace(
          /^description: (.+)$/m,
          (_, text) =>
            `description: ${text.startsWith('"') ? text : JSON.stringify(text)}`,
        )
      : text;
    return {
      path: destination,
      bytes: Buffer.byteLength(content),
      sha256: hash(content),
      sourceSha256: hash(raw),
      content,
    };
  });
  for (const file of generatedFiles(files, manifest.version, author))
    files.push({
      ...file,
      bytes: Buffer.byteLength(file.content),
      sha256: hash(file.content),
    });
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const payload = {
    schemaVersion: 1,
    name: NAME,
    version: manifest.version,
    adapter: ADAPTER,
    dependencies: manifest.dependencies,
    files,
  };
  return validateBundle({ ...payload, sha256: hash(json(payload)) });
}
export function check(bundle, root = ROOT, options = {}) {
  validateBundle(bundle);
  if (json(bundle) !== json(build(root, options)))
    fail(
      "Stale authoring package; regenerate from the canonical manifest and sources",
    );
  return bundle.sha256;
}
export function writeBundle(bundle, output) {
  validateBundle(bundle);
  safePath(output);
  fs.writeFileSync(output, json(bundle), { flag: "wx", mode: 0o600 });
}
function releaseId(bundle) {
  return `${bundle.version}-${bundle.sha256}`;
}
function id(value) {
  if (typeof value !== "string" || !/^\d+\.\d+\.\d+-[a-f0-9]{64}$/.test(value))
    fail("Invalid release ID");
  return value;
}
function manager(profile, create = false) {
  profile = safePath(profile);
  if (!fs.statSync(profile).isDirectory())
    fail("Profile must be an existing directory");
  const home = path.join(profile, NAME);
  safePath(home);
  if (!exists(home)) {
    if (!create) fail("No authoring package installed");
    fs.mkdirSync(home, { mode: 0o700 });
    fs.writeFileSync(
      path.join(home, "owner.json"),
      json({ schemaVersion: 1, name: NAME }),
      { flag: "wx", mode: 0o600 },
    );
    fs.mkdirSync(path.join(home, "releases"), { mode: 0o700 });
  }
  if (
    read(path.join(home, "owner.json")) !==
    json({ schemaVersion: 1, name: NAME })
  )
    fail(
      "Unrecognized managed directory; preserve it and choose a clean profile",
    );
  safePath(path.join(home, "releases"));
  return home;
}
function treeFiles(directory, prefix = "") {
  safePath(directory);
  return fs
    .readdirSync(directory)
    .sort()
    .flatMap((name) => {
      const file = path.join(directory, name);
      safePath(file);
      const stat = fs.lstatSync(file);
      return stat.isDirectory()
        ? treeFiles(file, `${prefix}${name}/`)
        : [`${prefix}${name}`];
    });
}
function verifyRelease(home, release) {
  const directory = path.join(home, "releases", id(release));
  const bundle = validateBundle(
    JSON.parse(read(path.join(directory, "package.json"))),
  );
  if (releaseId(bundle) !== release) fail("Release identity mismatch");
  const expected = ["package.json", ...bundle.files.map((f) => f.path)].sort();
  if (json(treeFiles(directory).sort()) !== json(expected))
    fail("Unexpected installed release files");
  for (const file of bundle.files)
    if (read(path.join(directory, file.path)) !== file.content)
      fail(`Installed file changed: ${file.path}`);
  return directory;
}
function state(home, verifyCurrent = true) {
  const file = path.join(home, "active.json");
  if (!exists(file)) return null;
  const value = JSON.parse(read(file));
  if (value.schemaVersion !== 1) fail("Unsupported activation schema");
  id(value.current);
  if (value.previous !== null) id(value.previous);
  if (verifyCurrent) verifyRelease(home, value.current);
  return value;
}
function activate(home, current, previous) {
  const pointer = path.join(home, "active.json");
  safePath(pointer);
  const temporary = path.join(home, `.active-${crypto.randomUUID()}.json`);
  fs.writeFileSync(temporary, json({ schemaVersion: 1, current, previous }), {
    flag: "wx",
    mode: 0o600,
  });
  fs.renameSync(temporary, pointer);
}
function locked(home, action) {
  const lock = path.join(home, ".install-lock");
  safePath(lock);
  try {
    fs.mkdirSync(lock);
  } catch (e) {
    if (e.code === "EEXIST")
      fail(
        "Another install or interrupted operation holds .install-lock; inspect before retrying",
      );
    throw e;
  }
  try {
    return action();
  } finally {
    fs.rmdirSync(lock);
  }
}
export function install(bundle, profile) {
  validateBundle(bundle); // Unsupported/corrupt artifacts fail before any profile writes.
  const home = manager(profile, true);
  return locked(home, () => {
    const before = state(home);
    const release = releaseId(bundle);
    const destination = path.join(home, "releases", release);
    safePath(destination);
    if (!exists(destination)) {
      const stage = path.join(
        home,
        "releases",
        `.stage-${crypto.randomUUID()}`,
      );
      fs.mkdirSync(stage, { mode: 0o700 });
      for (const file of bundle.files) {
        const target = path.join(stage, file.path);
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
        fs.writeFileSync(target, file.content, { flag: "wx", mode: 0o600 });
      }
      fs.writeFileSync(path.join(stage, "package.json"), json(bundle), {
        flag: "wx",
        mode: 0o600,
      });
      fs.renameSync(stage, destination);
    }
    verifyRelease(home, release);
    if (before?.current !== release)
      activate(home, release, before?.current ?? null);
    return path.join(destination, "skills");
  });
}
export function rollback(profile) {
  const home = manager(profile);
  return locked(home, () => {
    const before = state(home, false);
    if (!before?.previous) fail("No previous release to roll back to");
    const directory = verifyRelease(home, before.previous);
    activate(home, before.previous, before.current);
    return path.join(directory, "skills");
  });
}
export function registerCodex(profile, project) {
  const home = manager(profile);
  resolveProfile(profile); // Refuse to launch an invalid active release.
  const root = safePath(project);
  if (!fs.statSync(root).isDirectory())
    fail("Project must be an existing directory");
  const directory = path.join(root, ".agents", "skills");
  safePath(directory);
  const adapters = SKILLS.map((name) => {
    const file = path.join(directory, name, "SKILL.md");
    const pointer = path.join(home, "active.json");
    const content = `---\nname: ${name}\ndescription: ${JSON.stringify(`Atlas ${name} workflow from the registered canonical authoring package. Load the current canonical skill before authoring.`)}\n---\n\n# Generated Atlas profile adapter\n\nRead the [active package pointer](<${encodeURI(pointer)}>) on every invocation. Its current field selects the release under ${JSON.stringify(path.join(home, "releases"))}. Read skills/${name}/SKILL.md within that release and follow its canonical references. Never reuse a previously cached release selection after an upgrade or rollback. This adapter adds no authoring policy.\n`;
    safePath(file);
    const parent = path.dirname(file);
    if (exists(parent)) {
      if (
        !exists(file) ||
        read(file) !== content ||
        json(treeFiles(parent)) !== json(["SKILL.md"])
      )
        fail(`Unowned or modified Codex adapter; preserve it: ${parent}`);
    }
    return { file, content };
  });
  // Preflight all six collisions before writing any project entry.
  for (const { file, content } of adapters) {
    if (exists(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, content, { flag: "wx", mode: 0o600 });
  }
  return adapters.map(({ file }) => file);
}
export function clientRoot(profile) {
  return path.dirname(resolveProfile(profile));
}
export function resolveProfile(profile) {
  const home = manager(profile);
  const active = state(home);
  if (!active) fail("No active release; retry installation");
  return path.join(home, "releases", active.current, "skills");
}

/**
 * The active organization pack's part of a package: the plugin author (`guidance` slot
 * `authoringPackage.author`, docs/organization-pack.md), else DEFAULT_AUTHOR, and the
 * `{{pack:<key>}}` wording of the skill files. `env` chooses the pack as the build does (default:
 * process.env). Only a repository checkout (or the pack test kit) builds a package; the
 * loader is imported by a computed path because an installed package carries no server/ (see
 * moduleClosure).
 */
export async function packBuildOptions(root = ROOT, { env } = {}) {
  const at = (file) => new URL(`../server/${file}`, import.meta.url).href;
  const [{ loadOrganizationPack }, { packServerData }, { packMarkerTable }] =
    await Promise.all([
      import(at("organization-pack.mjs")),
      import(at("organization-pack-plugin.mjs")),
      import(at("authoring-guidance.mjs")),
    ]);
  const { pack } = packServerData(
    loadOrganizationPack({ root, ...(env ? { env } : {}), log: () => {} }),
  );
  return {
    author: pack.guidance["authoringPackage.author"] ?? DEFAULT_AUTHOR,
    markers: packMarkerTable(pack),
  };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [command, first, second, ...extra] = process.argv.slice(2);
    if (
      extra.length ||
      !first ||
      ![
        "build",
        "check",
        "install",
        "rollback",
        "resolve",
        "client-root",
      ].includes(command) ||
      (command === "install" ? !second : second)
    )
      fail(
        "Usage: node scripts/authoring-package.mjs build|check <bundle.json> OR install <bundle.json> <existing-profile> OR rollback|resolve|client-root <profile>",
      );
    if (command === "build") {
      const bundle = build(sourceRoot(), await packBuildOptions());
      writeBundle(bundle, first);
      console.log(bundle.sha256);
    }
    if (command === "check")
      console.log(
        check(JSON.parse(read(first)), sourceRoot(), await packBuildOptions()),
      );
    if (command === "install")
      console.log(install(JSON.parse(read(first)), second));
    if (command === "rollback") console.log(rollback(first));
    if (command === "resolve") console.log(resolveProfile(first));
    if (command === "client-root") console.log(clientRoot(first));
  } catch (error) {
    console.error(`Authoring package: ${error.message}`);
    process.exitCode = 1;
  }
}
