// DG-346: with the neutral organization pack (ATLAS_PACK=neutral) the sign-in texts, the
// invitation and its email name no organization. Only modules that predate the organization
// pack's wording are loaded, in a child process: the pack is chosen once per process.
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
const out = {};
const signIn = await load("scripts/tests/helpers/sign-in-entry.ts");
out.signIn = JSON.stringify(signIn.SIGN_IN_LABELS);
const invite = await load("src/managed/admin/invite-dialog.tsx");
out.invitation = invite.invitationMessage("https://atlas.example.com");
const email = await import(root + "/server/managed/atlas-email.mjs");
const message = email.inviteEmail({ inviterName: "Gail", origin: "https://atlas.example.com" });
out.emailHtml = message.html;
out.emailText = message.text ?? "";
out.attachments = email.EMAIL_ATTACHMENTS;
process.stdout.write(JSON.stringify(out));
`;

test("the neutral pack names no organization in the sign-in texts, the invitation and its email", async () => {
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
      env: { ...process.env, ATLAS_PACK: "neutral" },
      maxBuffer: 1 << 24,
    },
  );
  const out = JSON.parse(stdout);
  for (const [name, value] of Object.entries(out))
    assert.doesNotMatch(JSON.stringify(value), organizationWords, name);
  assert.match(out.signIn, /Sign in with your Atlas account/);
  assert.equal(
    out.invitation,
    "You're invited to Atlas, a workspace for architecture diagrams. Sign in with your Atlas account at https://atlas.example.com.",
  );
  assert.deepEqual(out.attachments, []);
  assert.doesNotMatch(out.emailHtml, /cid:/);
  assert.match(out.emailHtml, /a workspace for architecture diagrams/);
});
