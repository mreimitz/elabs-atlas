// DG-333 "Served skill": the six skills under mcp/skills/ as one zip per skill (owner
// decision 2026-11-24), each standalone: every Markdown link inside a zip resolves inside
// that zip, nothing repository-only or local-only ships, and SKILL.md carries the tool
// contract version and the build.
import assert from "node:assert/strict";
import { test } from "node:test";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, inflateRawSync } from "node:zlib";
import { MCP_CONTRACT_VERSION } from "../../server/managed/mcp/authoring-capabilities.mjs";
import {
  REPOSITORY_ONLY,
  SKILL_NAMES,
  readSkillSources,
  skillBundle,
  skillFiles,
  skillPackages,
} from "../../server/managed/mcp/skill-package.mjs";

const root = fileURLToPath(new URL("../../mcp/skills", import.meta.url));
const sources = await readSkillSources(root);
const stamp = { version: MCP_CONTRACT_VERSION, build: "test-build" };
const served = skillPackages(sources, stamp);

/** The entries of a zip (stored or deflated), read from its central directory. */
function unzip(archive) {
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, "end of central directory");
  const count = archive.readUInt16LE(end + 10);
  let at = archive.readUInt32LE(end + 16);
  const entries = new Map();
  for (let index = 0; index < count; index += 1) {
    assert.equal(archive.readUInt32LE(at), 0x02014b50);
    const flags = archive.readUInt16LE(at + 8);
    const method = archive.readUInt16LE(at + 10);
    const checksum = archive.readUInt32LE(at + 16);
    const packedSize = archive.readUInt32LE(at + 20);
    const nameLength = archive.readUInt16LE(at + 28);
    const extraLength = archive.readUInt16LE(at + 30);
    const commentLength = archive.readUInt16LE(at + 32);
    const local = archive.readUInt32LE(at + 42);
    const name = archive.toString("utf8", at + 46, at + 46 + nameLength);
    assert.equal(flags & 0x0800, 0x0800, `${name} is flagged UTF-8`);
    const dataAt =
      local +
      30 +
      archive.readUInt16LE(local + 26) +
      archive.readUInt16LE(local + 28);
    const packed = archive.subarray(dataAt, dataAt + packedSize);
    const data = method === 8 ? inflateRawSync(packed) : packed;
    assert.equal(crc32(data), checksum, `${name} checksum`);
    entries.set(name, data.toString("utf8"));
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

const LINK = /\[[^\]\n]*\]\(([^)\s]+)\)/g;

test("one standalone zip per skill, in the settings order", () => {
  assert.deepEqual(
    served.skills.map((skill) => skill.name),
    SKILL_NAMES,
  );
  assert.equal(served.version, MCP_CONTRACT_VERSION);
  assert.equal(served.build, "test-build");
  for (const skill of served.skills) {
    assert.equal(skill.bytes, skill.zip.length);
    assert.ok(skill.description.length > 40, skill.name);
    const entries = unzip(skill.zip);
    assert.ok(entries.has(`${skill.name}/SKILL.md`), skill.name);
    for (const name of entries.keys())
      assert.ok(name.startsWith(`${skill.name}/`), `${name} in its folder`);
  }
});

test("every Markdown link inside a zip resolves inside that zip", () => {
  let checked = 0;
  for (const skill of served.skills) {
    const entries = unzip(skill.zip);
    for (const [name, text] of entries)
      for (const [, target] of text.matchAll(LINK)) {
        if (/^[a-z][a-z+.-]*:/i.test(target) || target.startsWith("#"))
          continue;
        const file = target.split("#")[0];
        if (!file.endsWith(".md")) continue;
        checked += 1;
        const resolved = posix.normalize(posix.join(posix.dirname(name), file));
        assert.ok(
          entries.has(resolved),
          `${skill.name}: ${name} links ${target}, not in the zip`,
        );
      }
  }
  assert.ok(checked >= 20, `only ${checked} links checked`);
});

test("another skill is named, not linked, and shared references are copied in", () => {
  const diagrams = unzip(served.skills[1].zip);
  const skill = diagrams.get("atlas-diagrams/SKILL.md");
  assert.doesNotMatch(skill, /\.\.\/atlas\//);
  assert.ok(
    diagrams.has("atlas-diagrams/shared/atlas/references/shared-workflow.md"),
  );
  const entry = unzip(served.skills[0].zip).get("atlas/SKILL.md");
  assert.match(entry, /\(the `atlas-stories` skill\)/);
});

test("nothing repository-only ships, and nothing names the removed local tool page", () => {
  const notServed = [...REPOSITORY_ONLY];
  assert.ok(notServed.length >= 2);
  for (const skill of served.skills)
    for (const [name, text] of unzip(skill.zip)) {
      for (const path of notServed)
        assert.ok(!name.endsWith(path), `${skill.name} ships ${path}`);
      assert.doesNotMatch(text, /local-tools\.md/, name);
    }
});

test("SKILL.md carries the contract version and the build in its frontmatter", () => {
  for (const skill of served.skills) {
    const text = unzip(skill.zip).get(`${skill.name}/SKILL.md`);
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1];
    assert.ok(front, skill.name);
    assert.match(front, new RegExp(`^name: ${skill.name}$`, "m"));
    assert.ok(
      front.includes(`description: ${JSON.stringify(skill.description)}`),
      `${skill.name} description is one quoted scalar`,
    );
    assert.ok(
      front.endsWith(
        `metadata:\n  version: "${MCP_CONTRACT_VERSION}"\n  build: "test-build"`,
      ),
      skill.name,
    );
    assert.doesNotMatch(text, /^---\n[\s\S]*?\n---\n\n\n/, "one blank line");
  }
});

test("the same sources, version and build give the same bytes", async () => {
  const again = skillPackages(await readSkillSources(root), stamp);
  for (const [index, skill] of served.skills.entries())
    assert.ok(skill.zip.equals(again.skills[index].zip), skill.name);
  const other = skillPackages(sources, { ...stamp, build: "other" });
  assert.ok(!other.skills[0].zip.equals(served.skills[0].zip));
});

test("a link to a file no package carries fails the build", () => {
  const broken = new Map(sources);
  broken.set(
    "atlas-comments/SKILL.md",
    `${sources.get("atlas-comments/SKILL.md")}\nSee [gone](references/gone.md).\n`,
  );
  assert.throws(
    () => skillFiles(broken, "atlas-comments", stamp),
    /atlas-comments\/SKILL\.md links a file no package carries: references\/gone\.md/,
  );
  assert.throws(() => skillFiles(sources, "atlas-unknown", stamp), /Unknown/);
});

// DG-333 "Served skill", owner decision 2026-11-24 ("One button for all"): the settings
// tab's one download is every skill at once, one folder per skill.
test("the bundle is one zip with every skill's folder, each as its own zip holds it", () => {
  const bundle = skillBundle(sources, stamp);
  const entries = unzip(bundle);
  const expected = new Map();
  for (const skill of served.skills)
    for (const [name, text] of unzip(skill.zip)) expected.set(name, text);
  assert.deepEqual([...entries.keys()].sort(), [...expected.keys()].sort());
  for (const [name, text] of expected)
    assert.equal(entries.get(name), text, name);
  for (const name of SKILL_NAMES)
    assert.ok(entries.has(`${name}/SKILL.md`), name);
  assert.ok(bundle.equals(skillBundle(sources, stamp)), "deterministic");
});
