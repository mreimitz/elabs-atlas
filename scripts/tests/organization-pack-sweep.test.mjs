// DG-352: core files name no organization. The values they used to spell out (the illustration
// icon set, the picker's shelfless sets, the data model's import note, the export privacy line,
// the release repository example) come from the active organization pack. The neutral pack
// resolves each to none or to neutral text; what an organization's pack resolves them to is
// checked in that pack's checks.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { NEUTRAL_PACK } from "../../server/organization-pack.mjs";
import { readGuard } from "../check-organization-words.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const run = promisify(execFile);

/**
 * The words that name an organization: the id and the organization's names of every pack
 * under pack/ other than the neutral one, plus the guard words of every pack
 * (scripts/check-organization-words.mjs). The neutral pack's output may contain none of them.
 */
function readOrganizationWords(base) {
  const words = new Set(
    readGuard(base).words.map((word) => word.toLowerCase()),
  );
  for (const id of readdirSync(join(base, "pack"))) {
    const file = join(base, "pack", id, "pack.json");
    if (id === NEUTRAL_PACK || !existsSync(file)) continue;
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const word of [
      manifest.id,
      manifest.organization?.name,
      manifest.organization?.shortName,
    ])
      if (word) words.add(word.toLowerCase());
  }
  return [...words];
}
const organizationWordList = readOrganizationWords(root);
const organizationWords = organizationWordList.length
  ? new RegExp(
      organizationWordList
        .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
      "i",
    )
  : /(?!)/;

const probe = `import { runnerImport } from "vite";
const root = ${JSON.stringify(root)};
const load = async (file) => (await runnerImport(root + "/" + file, { root, configFile: false, logLevel: "error" })).module;
const icons = await load("src/icons/illustration-icon-set.ts");
const paper = await load("src/document-editor/engine/whitepaper.ts");
const W = await load("src/pack/wording.ts");
const snippets = await load("src/editor/snippets.ts");
const callout = paper.WHITEPAPER_INSERTS.find((insert) => insert.id === "callout");
process.stdout.write(JSON.stringify({
  set: icons.ILLUSTRATION_ICON_SET ?? null,
  blockSet: icons.BLOCK_ICON_SET,
  rocket: icons.illustrationIcon("rocket") ?? null,
  shelfless: [...icons.SHELFLESS_ICON_SETS],
  callout: paper.DEFAULT_CALLOUT_ICON ?? null,
  feature: paper.DEFAULT_FEATURE_ICON ?? null,
  calloutAttributes: callout?.attributes ?? null,
  createNote: W.wording("erd.createNote", "FALLBACK"),
  exportPrivacy: W.wording("erd.exportPrivacy", "FALLBACK"),
  repository: W.wording("release.repository", "FALLBACK"),
  componentSnippet: snippets.ENTRY_SNIPPETS?.find((s) => s.label === "component reference")?.body ?? null,
}));
`;

async function resolved(pack) {
  const { stdout } = await run(
    process.execPath,
    [
      "--import",
      join(root, "scripts/register-css-test-loader.mjs"),
      "--input-type=module",
      "--eval",
      probe,
    ],
    {
      cwd: root,
      env: { ...process.env, ATLAS_PACK: pack },
      maxBuffer: 1 << 24,
    },
  );
  return JSON.parse(stdout);
}

test("with the neutral pack nothing names an organization, no illustration icon is offered and callouts start with a base line icon", async () => {
  const out = await resolved("neutral");
  assert.equal(out.set, null);
  assert.equal(out.rocket, null);
  assert.deepEqual(out.shelfless, []);
  // DG-356 (owner decision 2026-11-14): the callout's icon stays required; without an
  // illustration set a new callout or feature starts with a base line icon.
  assert.equal(out.blockSet, "lucide");
  assert.equal(out.callout, "lucide/sparkles");
  assert.equal(out.feature, "lucide/zap");
  assert.deepEqual(out.calloutAttributes, {
    icon: "lucide/sparkles",
    tone: "teal",
  });
  assert.equal(out.createNote, "FALLBACK");
  assert.equal(out.exportPrivacy, "FALLBACK");
  assert.equal(out.repository, "FALLBACK");
  assert.doesNotMatch(JSON.stringify(out), organizationWords);
});
