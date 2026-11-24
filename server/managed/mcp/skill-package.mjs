/**
 * DG-333 "Served skill": the six Atlas skills under `mcp/skills/`, served by the hosted
 * server as one zip per skill (owner decision 2026-11-24), each stamped with the tool
 * contract version and the server's release build. The settings tab's one download is the
 * bundle, every skill's folder in one zip (owner decision 2026-11-24, "One button for
 * all"); a connected assistant reads the same files through `guide` (verbs skills and
 * skill-file, "Assistants too").
 *
 * A skill zip holds one folder, `<name>/`, with its `SKILL.md` and its references. The
 * skills link each other's files (`../atlas/references/shared-workflow.md`); a client that
 * installs one zip does not have the others' folders, so every linked file of another
 * skill is copied into `<name>/shared/<skill>/...` and the link is rewritten to it, and a
 * link to another skill's `SKILL.md` becomes that skill's name in plain text ("the
 * `atlas` skill"), which is how a client asks for an installed skill. Repository-only and
 * local-mode references stay out. A link to a file that is not there fails the build of the package,
 * so a broken link never ships.
 *
 * Deterministic: the same sources, version and build give the same bytes (fixed entry
 * times, sorted entries), so a client can compare downloads.
 */
import { readdir, readFile } from "node:fs/promises";
import { join, posix } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

/** The skills a hosted client can download, in the order the settings tab lists them. */
export const SKILL_NAMES = Object.freeze([
  "atlas",
  "atlas-diagrams",
  "atlas-documents",
  "atlas-stories",
  "atlas-illustrations",
  "atlas-comments",
]);

/**
 * References that only an Atlas repository checkout can use (the repository adapters
 * under `.claude/skills/` link them); no hosted package carries them.
 */
export const REPOSITORY_ONLY = Object.freeze(
  new Set([
    "atlas-diagrams/references/repository-authoring.md",
    "atlas-illustrations/references/repository-authoring.md",
  ]),
);

/**
 * References for the retiring file-based local mode (DG-113); no hosted text links them
 * (scripts/tests/mcp-skills-hosted.test.mjs) and no hosted package carries them.
 */
export const LOCAL_ONLY = Object.freeze(
  new Set(["atlas/references/local-tools.md"]),
);

const NOT_SERVED = (source) =>
  REPOSITORY_ONLY.has(source) || LOCAL_ONLY.has(source);

const LINK = /\[([^\]\n]*)\]\(([^)\s]+)\)/g;

/**
 * Every Markdown file below `root` (the `mcp/skills` folder in a checkout, its staged
 * copy in the image), as a map from its path below `root` (posix) to its text.
 */
export async function readSkillSources(root) {
  const sources = new Map();
  for (const name of SKILL_NAMES) {
    const walk = async (relative) => {
      const entries = await readdir(join(root, relative), {
        withFileTypes: true,
      });
      for (const entry of entries.sort((a, b) =>
        a.name.localeCompare(b.name),
      )) {
        const path = posix.join(relative, entry.name);
        if (entry.isDirectory()) await walk(path);
        else if (entry.isFile() && entry.name.endsWith(".md"))
          sources.set(path, await readFile(join(root, path), "utf8"));
      }
    };
    await walk(name);
  }
  return sources;
}

/**
 * The files of one skill's package: path inside the zip (below `<name>/`) to text.
 * Throws on a link to a missing or repository-only file.
 */
export function skillFiles(sources, name, { version, build }) {
  if (!SKILL_NAMES.includes(name)) throw new Error(`Unknown skill: ${name}`);
  const own = `${name}/`;
  const packagePath = (source) =>
    source.startsWith(own)
      ? source.slice(own.length)
      : posix.join("shared", source);
  const included = new Map();
  const queue = [...sources.keys()].filter(
    (source) => source.startsWith(own) && !NOT_SERVED(source),
  );
  for (const source of queue) included.set(source, packagePath(source));
  const files = new Map();
  for (let index = 0; index < queue.length; index += 1) {
    const source = queue[index];
    const from = packagePath(source);
    const text = sources.get(source).replace(LINK, (whole, label, target) => {
      if (/^[a-z][a-z+.-]*:/i.test(target) || target.startsWith("#"))
        return whole;
      const [file, anchor] = target.split("#");
      // Only links to Markdown files; `![](ws/<id>)` and the like are syntax examples.
      if (!file.endsWith(".md")) return whole;
      const resolved = posix.normalize(posix.join(posix.dirname(source), file));
      const [skill] = resolved.split("/");
      if (resolved === `${skill}/SKILL.md` && skill !== name) {
        if (!SKILL_NAMES.includes(skill) || !sources.has(resolved))
          throw new Error(`${source} links a missing skill: ${target}`);
        return `${label} (the \`${skill}\` skill)`;
      }
      // A repository-only page is named in a "repository checkout only" passage: keep
      // the words, drop the link the package cannot satisfy.
      if (NOT_SERVED(resolved)) return label;
      if (!sources.has(resolved))
        throw new Error(`${source} links a file no package carries: ${target}`);
      if (!included.has(resolved)) {
        included.set(resolved, packagePath(resolved));
        queue.push(resolved);
      }
      const relative = posix.relative(
        posix.dirname(from),
        included.get(resolved),
      );
      return `[${label}](${relative}${anchor === undefined ? "" : `#${anchor}`})`;
    });
    files.set(
      from,
      from === "SKILL.md" ? stamp(text, { version, build }) : text,
    );
  }
  return files;
}

/**
 * The skill's frontmatter with its description JSON-quoted (a YAML-safe scalar, as the
 * repository authoring package writes it) and the contract version and build added.
 */
function stamp(text, { version, build }) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) throw new Error("A skill starts with its frontmatter.");
  const lines = match[1].split("\n").map((line) => {
    const description = /^description: (.+)$/.exec(line)?.[1];
    if (description === undefined) return line;
    const value = description.startsWith('"')
      ? JSON.parse(description)
      : description;
    return `description: ${JSON.stringify(value)}`;
  });
  return [
    "---",
    ...lines,
    "metadata:",
    `  version: ${JSON.stringify(version)}`,
    `  build: ${JSON.stringify(build)}`,
    "---",
    text.slice(match[0].length),
  ].join("\n");
}

/** The skill's one-line description, from its frontmatter. */
export function skillDescription(sources, name) {
  const line = /^description: (.+)$/m.exec(
    sources.get(`${name}/SKILL.md`) ?? "",
  )?.[1];
  if (line === undefined) throw new Error(`Missing skill: ${name}`);
  return line.startsWith('"') ? JSON.parse(line) : line;
}

// 1980-01-01 00:00, the earliest time a zip entry can carry: fixed so the bytes repeat.
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

/** A zip archive (deflate, UTF-8 names) of `files` below the folder `folder/`. */
export function zip(folder, files) {
  return zipEntries(
    new Map([...files].map(([path, text]) => [`${folder}/${path}`, text])),
  );
}

/** A zip archive (deflate, UTF-8 names) of `entries`, its full entry names to text. */
function zipEntries(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const path of [...entries.keys()].sort()) {
    const name = Buffer.from(path, "utf8");
    const data = Buffer.from(entries.get(path), "utf8");
    const packed = deflateRawSync(data, { level: 9 });
    const checksum = crc32(data);
    const header = (signature, central) => {
      const buffer = Buffer.alloc(central ? 46 : 30);
      let at = 0;
      const u16 = (value) => (at = buffer.writeUInt16LE(value, at));
      const u32 = (value) => (at = buffer.writeUInt32LE(value >>> 0, at));
      u32(signature);
      if (central) u16(20); // made by: version 2.0
      u16(20); // needed to extract: 2.0
      u16(0x0800); // the name is UTF-8
      u16(8); // deflate
      u16(DOS_TIME);
      u16(DOS_DATE);
      u32(checksum);
      u32(packed.length);
      u32(data.length);
      u16(name.length);
      u16(0); // extra field
      if (central) {
        u16(0); // comment
        u16(0); // disk
        u16(0); // internal attributes
        u32(0); // external attributes
        u32(offset);
      }
      return buffer;
    };
    const local = Buffer.concat([header(0x04034b50, false), name, packed]);
    centrals.push(Buffer.concat([header(0x02014b50, true), name]));
    locals.push(local);
    offset += local.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(centrals.length, 8);
  end.writeUInt16LE(centrals.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * The served skill set: `{version, build, skills: [{name, description, files, bytes, zip}],
 * bundle}`, built once from `sources` (see readSkillSources). `files` is the skill's package
 * (skillFiles), `bundle` the zip of every skill's folder (skillBundle).
 */
export function skillPackages(sources, { version, build }) {
  const skills = SKILL_NAMES.map((name) => {
    const files = skillFiles(sources, name, { version, build });
    const archive = zip(name, files);
    return {
      name,
      description: skillDescription(sources, name),
      files,
      bytes: archive.length,
      zip: archive,
    };
  });
  return { version, build, skills, bundle: bundleOf(skills) };
}

/**
 * Every skill in one zip: each skill's folder `<name>/` exactly as that skill's own zip
 * holds it (its `shared/` copies included), so each folder still installs on its own.
 */
export function skillBundle(sources, { version, build }) {
  return bundleOf(
    SKILL_NAMES.map((name) => ({
      name,
      files: skillFiles(sources, name, { version, build }),
    })),
  );
}

const bundleOf = (skills) =>
  zipEntries(
    new Map(
      skills.flatMap(({ name, files }) =>
        [...files].map(([path, text]) => [`${name}/${path}`, text]),
      ),
    ),
  );

/**
 * The text of server/managed/mcp/skill-sources.mjs (`pnpm mcp:reference` writes it): every
 * served skill file `sources` holds (not the repository-only or local-only ones), by its path
 * below mcp/skills/, so the runtime image carries the
 * skills as a module without a copy of mcp/skills/.
 */
export function skillSourcesModule(sources) {
  const entries = [...sources.keys()]
    .filter((path) => !NOT_SERVED(path))
    .sort()
    .map(
      (path) =>
        `  ${JSON.stringify(path)}: ${JSON.stringify(sources.get(path))},`,
    );
  return [
    "// Generated by `pnpm mcp:reference` from mcp/skills/; do not edit by hand.",
    '// DG-333 "Served skill": the skill texts the hosted server packs (skill-service.mjs).',
    "export const SKILL_SOURCES = Object.freeze({",
    ...entries,
    "});",
    "",
  ].join("\n");
}
