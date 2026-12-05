// A release of this repository builds, checks and publishes images; it never deploys (owner
// decision 2026-12-05, DG-553). No workflow migrates a database, starts a registry task or touches
// a Container App, the registry task that built and then deployed is gone, and every file of the
// deploy kit that stays says it is a reference an operator runs, never Atlas's release.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

function filesUnder(dir) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs).flatMap((name) => {
    const path = join(abs, name);
    return statSync(path).isDirectory()
      ? filesUnder(relative(root, path))
      : [relative(root, path)];
  });
}

test("no workflow deploys: no Container App change, registry task run or migration job start", () => {
  const workflows = filesUnder(".github/workflows").filter((file) =>
    /\.ya?ml$/.test(file),
  );
  assert.ok(workflows.length > 0, "the workflows folder has workflows");
  for (const file of workflows) {
    const text = readFileSync(join(root, file), "utf8");
    assert.doesNotMatch(
      text,
      /containerapp/i,
      `${file} changes a Container App`,
    );
    assert.doesNotMatch(
      text,
      /az\s+acr\s+task\s+run/,
      `${file} starts a registry task`,
    );
    // The migration runs as a Container Apps job, started by the deploy scripts' job.sh.
    assert.doesNotMatch(
      text,
      /job\.sh\s+(run|start)|job\s+start\b|atlas-migrate/,
      `${file} starts the migration job`,
    );
    assert.doesNotMatch(
      text,
      /scripts\/deploy\//,
      `${file} runs a deploy script`,
    );
  }
});

test("the registry task that built and deployed Atlas itself is gone", () => {
  assert.equal(existsSync(join(root, "infra/azure/release-task.yaml")), false);
  assert.equal(existsSync(join(root, ".github/workflows/release.yml")), false);
});

// Comment markers and line breaks removed, so a label wrapped over lines reads as one sentence.
function prose(text) {
  return text
    .replace(/^\s*(#|\/\/)/gm, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

test("every kept deploy kit file says it is a reference Atlas's release never runs", () => {
  const kit = [
    ...filesUnder("scripts/deploy"),
    ...filesUnder("edition-template/deploy"),
    ...filesUnder("infra/azure").filter((file) => file.endsWith(".bicep")),
  ];
  // The kit's three parts are all present, so an emptied or moved folder cannot pass.
  for (const part of [
    "scripts/deploy/",
    "edition-template/deploy/",
    "infra/azure/",
  ]) {
    assert.ok(
      kit.some((file) => file.startsWith(part)),
      `${part} holds kit files`,
    );
  }
  for (const file of kit) {
    const raw = readFileSync(join(root, file), "utf8");
    // JSON has no comments: a settings file carries the label in its "$comment".
    const text = file.endsWith(".json")
      ? (JSON.parse(raw).$comment ?? "")
      : raw;
    const words = prose(text);
    assert.ok(
      words.includes(
        "reference for deploying already-published atlas images to your own installation",
      ),
      `${file} says it is a reference for deploying published images`,
    );
    assert.ok(
      words.includes("atlas's release never runs it"),
      `${file} says the release never runs it`,
    );
  }
});
