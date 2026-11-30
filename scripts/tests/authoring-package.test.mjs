import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  build,
  check,
  install,
  rollback,
  resolveProfile,
  registerCodex,
  validateBundle,
  writeBundle,
} from "../authoring-package.mjs";

import {
  repositoryAdapters,
  checkRepositoryAdapters,
  generateRepositoryAdapters,
  checkWorkflowPointers,
  generateWorkflowPointers,
} from "../authoring-package-adapters.mjs";

const repo = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const digest = (value) =>
  crypto.createHash("sha256").update(value).digest("hex");
function resign(bundle) {
  for (const file of bundle.files) {
    file.sha256 = digest(file.content);
    file.bytes = Buffer.byteLength(file.content);
  }
  const { sha256: _old, ...payload } = bundle;
  bundle.sha256 = digest(`${JSON.stringify(payload, null, 2)}\n`);
  return bundle;
}
function bump(bundle) {
  const plugin = bundle.files.find(
    (f) => f.path === ".claude-plugin/plugin.json",
  );
  const metadata = JSON.parse(plugin.content);
  metadata.version = bundle.version;
  plugin.content = `${JSON.stringify(metadata, null, 2)}\n`;
  return resign(bundle);
}
function fixture(t) {
  const root = fs.mkdtempSync(
    path.join(fs.realpathSync(os.tmpdir()), "atlas-package-test-"),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const manifest = JSON.parse(
    fs.readFileSync(path.join(repo, "mcp/authoring-package.json"), "utf8"),
  );
  fs.mkdirSync(path.join(root, "mcp"));
  fs.writeFileSync(
    path.join(root, "mcp/authoring-package.json"),
    JSON.stringify(manifest),
  );
  for (const source of manifest.sources) {
    fs.mkdirSync(path.dirname(path.join(root, source)), { recursive: true });
    fs.copyFileSync(path.join(repo, source), path.join(root, source));
  }
  return root;
}
function profile(root, name = "client") {
  const p = path.join(root, name);
  fs.mkdirSync(p);
  return p;
}
function snapshot(root) {
  return fs
    .readdirSync(root)
    .sort()
    .flatMap((name) => {
      const f = path.join(root, name);
      return fs.lstatSync(f).isDirectory()
        ? snapshot(f).map(([p, data]) => [`${name}/${p}`, data])
        : [[name, fs.readFileSync(f).toString("base64")]];
    });
}

test("deterministic byte-identical builds and explicit exclusion of workspace, credentials and evidence", (t) => {
  const root = fixture(t);
  const original = build(root);
  for (const file of [
    "workspace/private.md",
    ".env",
    ".local/evidence/private.md",
    "mcp/skills/atlas/references/not-allowed.md",
  ]) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), "DO-NOT-PACK-SECRET");
  }
  const first = path.join(root, "one.json");
  const second = path.join(root, "two.json");
  writeBundle(build(root), first);
  writeBundle(build(root), second);
  assert.deepEqual(fs.readFileSync(first), fs.readFileSync(second));
  assert.deepEqual(build(root), original);
  assert.equal(
    fs.readFileSync(first, "utf8").includes("DO-NOT-PACK-SECRET"),
    false,
  );
  assert.throws(() => writeBundle(original, first), /EEXIST/);
});

test("canonical source changes fail stale check until regenerated; manifest version is tracked", (t) => {
  const root = fixture(t);
  const old = build(root);
  assert.equal(check(old, root), old.sha256);
  fs.appendFileSync(
    path.join(root, "mcp/skills/atlas/SKILL.md"),
    "\nChanged canonical content.\n",
  );
  assert.throws(() => check(old, root), /Stale/);
  const fresh = build(root);
  assert.equal(check(fresh, root), fresh.sha256);
  const m = path.join(root, "mcp/authoring-package.json");
  const manifest = JSON.parse(fs.readFileSync(m));
  manifest.version = "1.0.1";
  fs.writeFileSync(m, JSON.stringify(manifest));
  assert.throws(() => check(fresh, root), /Stale/);
});

test("two clean profiles install complete standalone references; upgrade and rollback preserve all user files", (t) => {
  const root = fixture(t);
  const old = build(root);
  const newer = structuredClone(old);
  newer.version = "1.1.0";
  newer.files.find(
    (f) => f.path === "skills/atlas/references/kinds.md",
  ).content += "\nUpgrade.\n";
  bump(newer);
  for (const name of ["coding-client", "desktop-client"]) {
    const p = profile(root, name);
    const first = install(old, p);
    for (const file of old.files)
      assert.equal(
        fs.readFileSync(path.join(path.dirname(first), file.path), "utf8"),
        file.content,
      );
    // Real package validation resolves all bundled links, independently of checkout paths.
    assert.doesNotThrow(() =>
      validateBundle(
        JSON.parse(
          fs.readFileSync(path.join(path.dirname(first), "package.json")),
        ),
      ),
    );
    fs.writeFileSync(
      path.join(p, "credentials.json"),
      '{"token":"keep-private"}',
      { mode: 0o600 },
    );
    fs.writeFileSync(path.join(p, "config.toml"), 'endpoint = "existing"\n');
    fs.mkdirSync(path.join(p, "skills"));
    fs.writeFileSync(path.join(p, "skills/user.md"), "user-owned");
    const saved = ["credentials.json", "config.toml", "skills/user.md"].map(
      (f) => [
        f,
        fs.readFileSync(path.join(p, f)),
        fs.statSync(path.join(p, f)).mode,
      ],
    );
    assert.equal(install(old, p), first);
    assert.throws(() => rollback(p), /No previous/);
    const next = install(newer, p);
    assert.notEqual(next, first);
    assert.equal(resolveProfile(p), next);
    assert.equal(install(newer, p), next); // Reinstall must not erase rollback history.
    assert.equal(rollback(p), first);
    assert.equal(resolveProfile(p), first);
    assert.equal(rollback(p), next); // Roll-forward is also reversible.
    for (const [f, content, mode] of saved) {
      assert.deepEqual(fs.readFileSync(path.join(p, f)), content);
      assert.equal(fs.statSync(path.join(p, f)).mode, mode);
    }
  }
});

test("source symlinks, ancestor symlinks and hardlinks cannot enter artifacts", (t) => {
  const root = fixture(t);
  const source = path.join(root, "mcp/skills/atlas/SKILL.md");
  const outside = path.join(root, "private.md");
  fs.writeFileSync(outside, "secret");
  fs.unlinkSync(source);
  fs.symlinkSync(outside, source);
  assert.throws(() => build(root), /Symlink/);
  fs.unlinkSync(source);
  fs.linkSync(outside, source);
  assert.throws(() => build(root), /regular file/);
  const alias = path.join(root, "alias");
  fs.symlinkSync(path.join(root, "mcp"), alias);
  fs.renameSync(path.join(root, "mcp"), path.join(root, "real-mcp"));
  fs.unlinkSync(alias);
  fs.symlinkSync(path.join(root, "real-mcp"), path.join(root, "mcp"));
  assert.throws(() => build(root), /Symlink/);
});

test("allowlist rejects traversal, absolute paths, credentials, duplicates and missing required skills", (t) => {
  const root = fixture(t);
  const file = path.join(root, "mcp/authoring-package.json");
  const original = JSON.parse(fs.readFileSync(file));
  for (const bad of [
    "../.env",
    "/etc/passwd",
    "mcp/skills/atlas/../../.env",
    "mcp/skills/atlas/references/../../private.md",
    "mcp/skills/atlas/references/.env",
    "mcp/skills/atlas/references/%2e%2e.md",
    "mcp/skills/atlas/references\\secret.md",
    original.sources[0],
  ]) {
    fs.writeFileSync(
      file,
      JSON.stringify({ ...original, sources: [...original.sources, bad] }),
    );
    assert.throws(() => build(root));
  }
  fs.writeFileSync(
    file,
    JSON.stringify({
      ...original,
      sources: original.sources.filter((p) => !p.includes("atlas-comments/")),
    }),
  );
  assert.throws(() => build(root), /Missing canonical skill/);
});

test("corrupt, unsupported and malicious bundles fail before profile writes", (t) => {
  const root = fixture(t);
  const bundle = build(root);
  const p = profile(root);
  const corrupt = structuredClone(bundle);
  corrupt.files[0].content += "tampered";
  const unsupported = structuredClone(bundle);
  unsupported.adapter = "unknown";
  resign(unsupported);
  const badPath = structuredClone(bundle);
  badPath.files[0].path = "../config.toml";
  resign(badPath);
  const badLink = structuredClone(bundle);
  badLink.files[0].content += "\n[escape](../../../../private.md)";
  resign(badLink);
  const duplicate = structuredClone(bundle);
  duplicate.files.push(duplicate.files[0]);
  resign(duplicate);
  const large = structuredClone(bundle);
  large.files[0].content = "x".repeat(512 * 1024 + 1);
  resign(large);
  for (const bad of [
    corrupt,
    unsupported,
    badPath,
    badLink,
    duplicate,
    large,
  ]) {
    assert.throws(() => install(bad, p));
    assert.deepEqual(fs.readdirSync(p), []);
  }
});

test("missing canonical reference fails before creating an artifact", (t) => {
  const root = fixture(t);
  fs.appendFileSync(
    path.join(root, "mcp/skills/atlas/SKILL.md"),
    "\n[missing](references/absent.md)",
  );
  assert.throws(() => build(root), /Unbundled reference/);
});

test("refuse unowned managed directory without changing it", (t) => {
  const root = fixture(t);
  const p = profile(root);
  fs.mkdirSync(path.join(p, "atlas-authoring"));
  fs.writeFileSync(path.join(p, "atlas-authoring/keep.txt"), "keep");
  const before = snapshot(p);
  assert.throws(() => install(build(root), p));
  assert.deepEqual(snapshot(p), before);
});

test("profile, managed directory, releases and activation symlinks cannot escape", (t) => {
  const root = fixture(t);
  const b = build(root);
  const outside = profile(root, "outside");
  fs.writeFileSync(path.join(outside, "private"), "keep");
  const before = snapshot(outside);
  const alias = path.join(root, "alias");
  fs.symlinkSync(outside, alias);
  assert.throws(() => install(b, alias), /Symlink/);
  for (const entry of [
    "atlas-authoring",
    "atlas-authoring/releases",
    "atlas-authoring/active.json",
  ]) {
    const p = profile(root, crypto.randomUUID());
    if (entry !== "atlas-authoring") install(b, p);
    const target = path.join(p, entry);
    if (fs.existsSync(target)) fs.renameSync(target, `${target}.saved`);
    fs.symlinkSync(outside, target);
    assert.throws(() => install(b, p), /Symlink/);
  }
  assert.deepEqual(snapshot(outside), before);
});

test("existing release corruption and unexpected files block upgrades without changing activation", (t) => {
  const root = fixture(t);
  const p = profile(root);
  const b = build(root);
  const skills = install(b, p);
  const pointer = path.join(p, "atlas-authoring/active.json");
  const before = fs.readFileSync(pointer);
  fs.writeFileSync(path.join(skills, "atlas/SKILL.md"), "user-edited");
  assert.throws(() => install(b, p), /Installed file changed/);
  assert.deepEqual(fs.readFileSync(pointer), before);
  fs.writeFileSync(
    path.join(skills, "atlas/SKILL.md"),
    b.files.find((f) => f.path === "skills/atlas/SKILL.md").content,
  );
  fs.writeFileSync(path.join(skills, "unexpected.md"), "keep");
  assert.throws(() => install(b, p), /Unexpected installed/);
  assert.deepEqual(fs.readFileSync(pointer), before);
});

test("rollback validates previous release and rejects unsafe pointer IDs", (t) => {
  const root = fixture(t);
  const p = profile(root);
  const b = build(root);
  const previous = install(b, p);
  const next = structuredClone(b);
  next.version = "2.0.0";
  bump(next);
  install(next, p);
  const pointer = path.join(p, "atlas-authoring/active.json");
  const before = fs.readFileSync(pointer);
  fs.appendFileSync(path.join(previous, "atlas/SKILL.md"), "tampered");
  assert.throws(() => rollback(p), /Installed file changed/);
  assert.deepEqual(fs.readFileSync(pointer), before);
  fs.writeFileSync(
    pointer,
    JSON.stringify({
      schemaVersion: 1,
      current: "../../outside",
      previous: null,
    }),
  );
  assert.throws(() => resolveProfile(p), /Invalid release ID/);
});

test("installer lock prevents concurrent mutation; interrupted stages never activate", (t) => {
  const root = fixture(t);
  const p = profile(root);
  const b = build(root);
  const active = install(b, p);
  const home = path.join(p, "atlas-authoring");
  const lock = path.join(home, ".install-lock");
  fs.mkdirSync(lock);
  const before = snapshot(p);
  assert.throws(() => install(b, p), /holds .install-lock/);
  assert.deepEqual(snapshot(p), before);
  fs.rmdirSync(lock);
  fs.mkdirSync(path.join(home, "releases/.stage-interrupted"));
  assert.equal(resolveProfile(p), active);
});

test("link validation visits every legacy file and reference-definition, image and HTML target", (t) => {
  const root = fixture(t);
  for (const name of ["documents", "kinds", "sketches"]) {
    const file = path.join(root, `mcp/skills/atlas/references/${name}.md`);
    const saved = fs.readFileSync(file, "utf8");
    for (const link of [
      "[missing](../../../../docs/unbundled.md)",
      "[source]: ../../../../docs/unbundled.md",
      "![image](absent.svg)",
      '<a href="../../../../docs/unbundled.md">Read</a>',
    ]) {
      fs.writeFileSync(file, `${saved}\n${link}\n`);
      assert.throws(() => build(root), /Unbundled reference/);
    }
    fs.writeFileSync(file, saved);
  }
});

test("generated adapters expose all six skills and cannot substitute policy", (t) => {
  const root = fixture(t);
  const bundle = build(root);
  for (const skill of [
    "atlas",
    "atlas-comments",
    "atlas-diagrams",
    "atlas-documents",
    "atlas-illustrations",
    "atlas-stories",
  ]) {
    const adapter = bundle.files.find(
      (f) => f.path === `.agents/skills/${skill}/SKILL.md`,
    );
    assert.match(adapter.content, new RegExp(`name: ${skill}\\n`));
    assert.ok(adapter.content.includes(`../../../skills/${skill}/SKILL.md`));
  }
  bundle.files.find((f) => f.path.startsWith(".agents/")).content +=
    "\nSubstituted policy";
  resign(bundle);
  assert.throws(
    () => validateBundle(bundle),
    /Generated client adapter mismatch/,
  );
});

test("portable toolkit executes all samples outside checkout with no node_modules", (t) => {
  const root = fixture(t);
  const p = profile(root);
  const skills = install(build(root), p);
  const release = path.dirname(skills);
  for (const sample of ["analytical-engine", "dashboard", "storage"]) {
    const output = path.join(p, sample);
    const result = JSON.parse(
      execFileSync(
        process.execPath,
        [
          path.join(release, "scripts/illustration-author.mjs"),
          "--sample",
          sample,
          "--out",
          output,
        ],
        { cwd: p, encoding: "utf8", timeout: 10000 },
      ),
    );
    assert.equal(result.ok, true);
    assert.deepEqual(result.diagnostics, []);
    assert.ok(
      fs
        .readFileSync(path.join(output, "illustration.svg"), "utf8")
        .includes("<svg"),
    );
  }
});

test("runtime module closure rejects omitted and bare dependencies before install", (t) => {
  const root = fixture(t);
  const bundle = build(root);
  const p = profile(root);
  const missing = structuredClone(bundle);
  missing.files = missing.files.filter(
    (f) => f.path !== "src/illustration/kit/camera.mjs",
  );
  resign(missing);
  assert.throws(() => install(missing, p), /Unbundled module dependency/);
  const bare = structuredClone(bundle);
  bare.files.find(
    (f) => f.path === "src/illustration/authoring/index.mjs",
  ).content += '\nimport unwanted from "unbundled-library";\n';
  resign(bare);
  assert.throws(() => install(bare, p), /Unbundled module dependency/);
  assert.deepEqual(fs.readdirSync(p), []);
});

test("rollback recovers a damaged current release while preserving it and user credentials", (t) => {
  const root = fixture(t);
  const p = profile(root);
  const a = build(root);
  const previous = install(a, p);
  const b = structuredClone(a);
  b.version = "2.0.0";
  bump(b);
  const current = install(b, p);
  const damaged = path.join(current, "atlas/SKILL.md");
  fs.writeFileSync(damaged, "corrupted upgrade retained for diagnosis");
  fs.writeFileSync(path.join(p, "credentials.json"), "untouched credentials");
  assert.equal(rollback(p), previous);
  assert.equal(resolveProfile(p), previous);
  assert.equal(
    fs.readFileSync(damaged, "utf8"),
    "corrupted upgrade retained for diagnosis",
  );
  assert.equal(
    fs.readFileSync(path.join(p, "credentials.json"), "utf8"),
    "untouched credentials",
  );
  assert.throws(() => rollback(p), /Installed file changed/);
});

test("unrelated-project registration follows active selection across upgrade and rollback without overwriting user skills", (t) => {
  const root = fixture(t);
  const p = profile(root);
  const project = profile(root, "unrelated-project");
  const a = build(root);
  install(a, p);
  const paths = registerCodex(p, project);
  assert.equal(paths.length, 6);
  const before = paths.map((f) => fs.readFileSync(f, "utf8"));
  const newer = structuredClone(a);
  newer.version = "2.0.0";
  bump(newer);
  install(newer, p);
  assert.deepEqual(
    registerCodex(p, project).map((f) => fs.readFileSync(f, "utf8")),
    before,
  );
  rollback(p);
  assert.deepEqual(
    registerCodex(p, project).map((f) => fs.readFileSync(f, "utf8")),
    before,
  );
  assert.ok(
    before.every(
      (text) => text.includes("active.json") && !text.includes(a.sha256),
    ),
  );
  fs.writeFileSync(paths[0], "user replacement");
  const saved = snapshot(project);
  assert.throws(() => registerCodex(p, project), /Unowned or modified/);
  assert.deepEqual(snapshot(project), saved);
});

test("project registration refuses symlink ancestors and collisions before any writes", (t) => {
  const root = fixture(t);
  const p = profile(root);
  const project = profile(root, "unrelated");
  install(build(root), p);
  const outside = profile(root, "outside");
  fs.symlinkSync(outside, path.join(project, ".agents"));
  assert.throws(() => registerCodex(p, project), /Symlink/);
  assert.deepEqual(fs.readdirSync(outside), []);
  fs.unlinkSync(path.join(project, ".agents"));
  fs.mkdirSync(path.join(project, ".agents/skills/atlas-documents"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(project, ".agents/skills/atlas-documents/SKILL.md"),
    "existing skill",
  );
  const before = snapshot(project);
  assert.throws(() => registerCodex(p, project), /Unowned or modified/);
  assert.deepEqual(snapshot(project), before);
});

test("repository aliases regenerate deterministically and detect source/target drift without changing historical or unrelated files", (t) => {
  const root = fixture(t);
  for (const name of ["atlas-diagram", "atlas-illustration"]) {
    for (const owner of [".claude", ".agents"]) {
      const directory = path.join(root, owner, "skills", name);
      fs.mkdirSync(directory, { recursive: true });
      fs.copyFileSync(
        path.join(repo, owner, "skills", name, "SKILL.md"),
        path.join(directory, "SKILL.md"),
      );
    }
    for (const part of [
      "kit/old.mjs",
      "fixtures/example.svg",
      "references/old.md",
    ]) {
      const file = path.join(root, ".agents", "skills", name, part);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `keep ${part}`);
    }
  }
  const unrelated = path.join(root, ".agents/skills/unrelated/SKILL.md");
  fs.mkdirSync(path.dirname(unrelated));
  fs.writeFileSync(unrelated, "unrelated unchanged");
  const untouched = () =>
    snapshot(path.join(root, ".agents")).filter(
      ([file]) =>
        ![
          "skills/atlas-diagram/SKILL.md",
          "skills/atlas-illustration/SKILL.md",
        ].includes(file),
    );
  const before = untouched();
  // Force target drift even when this checkout already contains generated aliases.
  fs.appendFileSync(
    path.join(root, ".agents/skills/atlas-diagram/SKILL.md"),
    "\nold policy",
  );
  assert.throws(
    () => checkRepositoryAdapters(root),
    /Stale repository adapters/,
  );
  generateRepositoryAdapters(root);
  assert.equal(checkRepositoryAdapters(root), 2);
  const generated = repositoryAdapters(root);
  assert.ok(
    generated.every((entry) =>
      entry.content.includes(`../../../${entry.source}`),
    ),
  );
  const mtimes = generated.map((entry) => fs.statSync(entry.file).mtimeMs);
  assert.deepEqual(generateRepositoryAdapters(root), {
    checked: 2,
    updated: 0,
  });
  assert.deepEqual(
    repositoryAdapters(root).map((entry) => fs.statSync(entry.file).mtimeMs),
    mtimes,
  );
  fs.appendFileSync(
    path.join(root, ".claude/skills/atlas-illustration/SKILL.md"),
    "\nCanonical guidance updated.\n",
  );
  assert.throws(
    () => checkRepositoryAdapters(root),
    /Stale repository adapters/,
  );
  assert.deepEqual(generateRepositoryAdapters(root), {
    checked: 2,
    updated: 1,
  });
  assert.deepEqual(untouched(), before);
});

test("repository alias preflight rejects missing entries and symlink targets before changing either alias", (t) => {
  const root = fixture(t);
  for (const name of ["atlas-diagram", "atlas-illustration"]) {
    for (const owner of [".claude", ".agents"]) {
      const target = path.join(root, owner, "skills", name, "SKILL.md");
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(
        path.join(repo, owner, "skills", name, "SKILL.md"),
        target,
      );
    }
  }
  const first = path.join(root, ".agents/skills/atlas-diagram/SKILL.md");
  const second = path.join(root, ".agents/skills/atlas-illustration/SKILL.md");
  const before = fs.readFileSync(first);
  fs.unlinkSync(second);
  assert.throws(() => generateRepositoryAdapters(root), /ENOENT/);
  assert.deepEqual(fs.readFileSync(first), before);
  const outside = path.join(root, "outside.md");
  fs.writeFileSync(outside, "unchanged");
  fs.symlinkSync(outside, second);
  assert.throws(() => generateRepositoryAdapters(root), /Symlink/);
  assert.deepEqual(fs.readFileSync(first), before);
  assert.equal(fs.readFileSync(outside, "utf8"), "unchanged");
});

test("the checked-in Codex workflow pointers match every .claude skill and command", () => {
  assert.ok(checkWorkflowPointers(repo) >= 10);
});

test("Codex workflow pointers link to their canonical file and go stale when it changes", (t) => {
  const root = fixture(t);
  fs.mkdirSync(path.join(root, ".claude/skills/demo"), { recursive: true });
  fs.mkdirSync(path.join(root, ".claude/commands"), { recursive: true });
  fs.writeFileSync(
    path.join(root, ".claude/skills/demo/SKILL.md"),
    "---\nname: demo\ndescription: Demo skill.\n---\n\nBody.\n",
  );
  fs.writeFileSync(
    path.join(root, ".claude/commands/demo.md"),
    "---\ndescription: Same name as the skill.\n---\n",
  );
  fs.writeFileSync(
    path.join(root, ".claude/commands/run.md"),
    '---\ntype: "Agent Command"\ndescription: "Run it."\n---\n',
  );
  assert.throws(
    () => checkWorkflowPointers(root),
    /Stale Codex workflow pointers/,
  );
  assert.deepEqual(generateWorkflowPointers(root), { checked: 2, updated: 2 });
  const skill = fs.readFileSync(
    path.join(root, ".agents/skills/demo/SKILL.md"),
    "utf8",
  );
  assert.match(skill, /description: "Demo skill\."/);
  assert.match(
    skill,
    /\(\.\.\/\.\.\/\.\.\/\.claude\/skills\/demo\/SKILL\.md\)/,
  );
  const command = fs.readFileSync(
    path.join(root, ".agents/skills/source-command-run/SKILL.md"),
    "utf8",
  );
  assert.match(command, /name: source-command-run/);
  assert.match(command, /\.claude\/commands\/run\.md/);
  assert.ok(
    !fs.existsSync(path.join(root, ".agents/skills/source-command-demo")),
  );
  assert.deepEqual(generateWorkflowPointers(root), { checked: 2, updated: 0 });
  fs.writeFileSync(
    path.join(root, ".claude/commands/run.md"),
    '---\ndescription: "Run it differently."\n---\n',
  );
  assert.throws(() => checkWorkflowPointers(root), /source-command-run/);
});
