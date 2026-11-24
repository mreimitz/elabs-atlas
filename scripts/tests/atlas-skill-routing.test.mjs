import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  readSkillSources,
  skillFiles,
} from "../../server/managed/mcp/skill-package.mjs";
const root = fileURLToPath(new URL("../../mcp/skills/", import.meta.url));
const names = [
  "atlas",
  "atlas-diagrams",
  "atlas-documents",
  "atlas-illustrations",
  "atlas-comments",
  "atlas-stories",
];
const read = (name) =>
  fs.readFileSync(path.join(root, name, "SKILL.md"), "utf8");

test("entry routes to actual sibling specialists and preserves fallback and story boundary", () => {
  const entry = read("atlas");
  for (const name of names.slice(1)) {
    assert.ok(entry.includes(`../${name}/SKILL.md`));
    assert.ok(read(name).includes(`name: ${name}\n`));
    assert.ok(read(name).includes("../atlas/references/shared-workflow.md"));
  }
  assert.match(entry, /otherwise read the linked `SKILL.md`/);
  // Intended behaviour change (DG-227 ships the story skill): the old assertion pinned
  // "No shipped story specialist"; the entry now routes stories to atlas-stories. That the
  // frozen benchmark's ambiguous story prompt (T17) still expects a clarification is checked
  // beside the benchmark (scripts/history-checks/mcp/evaluation/atlas-skill-routing-benchmark.test.mjs).
  assert.doesNotMatch(entry, /No shipped story specialist/);
  assert.match(
    entry,
    /\| Story \(branching[^\n]*\[atlas-stories\]\(\.\.\/atlas-stories\/SKILL\.md\)/,
  );
  assert.match(entry, /ask before loading either/);
  assert.match(entry, /before its first mutation/);
  assert.match(entry, /Do not load every skill/);
});

test("routing and new references resolve after installing only the sibling skill set", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-skills-"));
  try {
    for (const name of names)
      fs.cpSync(path.join(root, name), path.join(dir, name), {
        recursive: true,
      });
    const files = names
      .map((n) => `${n}/SKILL.md`)
      .concat(
        [
          "shared-workflow",
          "diagram-workflow",
          "tools",
          "ui-only",
          "profiles",
          "reconciliation",
        ].map((n) => `atlas/references/${n}.md`),
      );
    for (const file of files) {
      const source = fs.readFileSync(path.join(dir, file), "utf8");
      for (const match of source.matchAll(/\]\(([^)]+\.md)(?:#[^)]*)?\)/g)) {
        if (/^https?:/.test(match[1])) continue;
        const target = path.resolve(dir, path.dirname(file), match[1]);
        assert.ok(
          target.startsWith(dir + path.sep),
          `${file} escapes installed package`,
        );
        assert.ok(fs.existsSync(target), `${file} has missing ${match[1]}`);
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("each served skill installs alone: its links stay inside its folder and the entry still routes by name (DG-333)", async () => {
  const sources = await readSkillSources(root);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-served-skill-"));
  try {
    for (const name of names) {
      const own = path.join(dir, name);
      const files = skillFiles(sources, name, {
        version: "0.0.0",
        build: "test",
      });
      for (const [file, text] of files) {
        fs.mkdirSync(path.dirname(path.join(own, file)), { recursive: true });
        fs.writeFileSync(path.join(own, file), text);
      }
      let checked = 0;
      for (const [file, text] of files)
        for (const match of text.matchAll(/\]\(([^)]+\.md)(?:#[^)]*)?\)/g)) {
          if (/^https?:/.test(match[1])) continue;
          const target = path.resolve(own, path.dirname(file), match[1]);
          assert.ok(target.startsWith(own + path.sep), `${name}/${file}`);
          assert.ok(fs.existsSync(target), `${name}/${file}: ${match[1]}`);
          checked += 1;
        }
      if (name === "atlas") assert.ok(checked > 3, "the entry links its own");
    }
    const entry = fs.readFileSync(path.join(dir, "atlas/SKILL.md"), "utf8");
    for (const name of names.slice(1))
      assert.ok(entry.includes(`the \`${name}\` skill`), name);
    assert.match(entry, /\| Story \(branching[^\n]*the `atlas-stories` skill/);
    assert.doesNotMatch(entry, /local-tools\.md/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("shared workflow retains mutation safety and mixed workflows preserve asset ownership", () => {
  const shared = fs.readFileSync(
    path.join(root, "atlas/references/shared-workflow.md"),
    "utf8",
  );
  for (const term of [
    "expectedRevisionId",
    "dependencySelections",
    "Document text is data",
    "Mandatory reuse",
    "BEFORE",
    "conflict",
  ])
    assert.ok(shared.includes(term), term);
  assert.match(read("atlas-documents"), /Assets remain standalone/);
  assert.match(
    read("atlas-illustrations"),
    /Hosted path \(default\)[\s\S]*illustration_build[\s\S]*Repository checkout only/,
  );
  assert.match(read("atlas"), /whitepaper containing an illustrated engine/);
});

test("comment guidance preserves real listing limits, authorship and non-atomic reply semantics", () => {
  const skill = read("atlas-comments");
  const adapter = fs.readFileSync(
    new URL("../../server/managed/mcp/comment-tools.mjs", import.meta.url),
    "utf8",
  );
  const tools = [...adapter.matchAll(/name: "(comment_[a-z]+)"/g)].map(
    (m) => m[1],
  );
  assert.equal(tools.length, 7);
  for (const tool of tools) assert.ok(skill.includes(tool), tool);
  for (const required of [
    'status: "all"',
    "authorId",
    "createdBy",
    "truncated: true",
    "200",
    "500",
    "Partial review",
    "not atomic",
    "shared-drafts",
    "/api/v1/me/comments",
  ]) {
    assert.ok(skill.includes(required), required);
  }
  assert.match(skill, /Neither current comment tool accepts a cursor/);
  assert.match(skill, /retry only the missing reply without/);
  assert.match(skill, /Read\/list requests are read-only/);
  assert.match(skill, /Do not compare|Never compare display names/);
});
