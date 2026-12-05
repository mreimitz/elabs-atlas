/**
 * DG-553: a release of this repository publishes images (with manifest, notes and a release
 * record) and never deploys (owner decision 2026-12-05). These tests pin the release command
 * and the instructions that describe it to that rule: no cloud CLI, no live rollout step, the
 * publish command named, and the operator's deploy sequence handed on by its heading.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const read = (path) => readFileSync(join(repoRoot, path), "utf8");
const DEPLOY_HEADING = "Deploying a published release";

/** The command's frontmatter and body, split once. */
function releaseCommand() {
  const text = read(".claude/commands/release.md");
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  assert.ok(match, "release.md has frontmatter");
  return { text, frontmatter: match[1], body: match[2] };
}

test("DG-553: /release runs no cloud command and changes nothing live", () => {
  const { text } = releaseCommand();
  // No Azure CLI call of any kind (`az acr`, `az containerapp`, `az graph`, ...).
  assert.doesNotMatch(text, /(^|[\s`"'(])az\s+[a-z]/m, "an az command");
  assert.doesNotMatch(text, /containerapp/i, "a Container App step");
  assert.doesNotMatch(text, /traffic/i, "a traffic step");
  assert.doesNotMatch(text, /--set commit/, "the registry release task");
  assert.doesNotMatch(text, /\bcurl\b/, "a request to a host");
  assert.doesNotMatch(text, /restore point/i, "a restore point");
});

test("DG-553: /release may not call the Azure CLI or curl", () => {
  const { frontmatter } = releaseCommand();
  const tools = /^allowed-tools:\s*(.+)$/m.exec(frontmatter);
  assert.ok(tools, "release.md lists its allowed tools");
  assert.doesNotMatch(tools[1], /Bash\(az\b/);
  assert.doesNotMatch(tools[1], /Bash\(curl\b/);
  const description = /^description:\s*(.+)$/m.exec(frontmatter);
  assert.ok(description, "release.md has a description");
  assert.match(description[1], /never deploys/);
  assert.match(description[1], /publish/i);
});

test("DG-553: /release publishes with pnpm release and hands on the operator's deploy sequence", () => {
  const { body } = releaseCommand();
  assert.match(body, /\bpnpm release --channel\b/, "the publish invocation");
  assert.match(body, /--dry-run/, "the proof check before building");
  assert.match(body, /docs\/releases\//, "the release record");
  // The report links the operator's sequence by its exact heading.
  assert.match(
    body,
    new RegExp(
      `\\]\\(\\.\\./\\.\\./docs/release-artifacts\\.md\\), "${DEPLOY_HEADING}"`,
    ),
    "a link to the deploy sequence heading",
  );
  // Proof runs stay with the test supervisor: the command never sets the proof mark.
  assert.doesNotMatch(body, /ATLAS_PROOF=1/);
});

test("DG-553: the heading /release links exists in the release artifacts page", () => {
  const page = read("docs/release-artifacts.md");
  assert.match(page, new RegExp(`^#{2,3} ${DEPLOY_HEADING}$`, "m"));
});

test("DG-553: the instructions never say /release deploys", () => {
  for (const path of [".claude/CLAUDE.md", ".claude/README.md"]) {
    const text = read(path);
    for (const line of text.split("\n").filter((l) => l.includes("/release")))
      assert.doesNotMatch(
        line,
        /\/release`?\s+(deploys|puts|goes live|releases to production)|registry task|human tag step/i,
        `${path}: ${line}`,
      );
  }
});
