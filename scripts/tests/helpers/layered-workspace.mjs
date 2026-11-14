// DG-348: the starter files as the seed and New diagram see them, the base workspace/ with the
// active organization pack's starters folder layered over it, copied into one temporary folder
// laid out like workspace/ (removed when the process exits). Tests that read the starter content
// as one folder (`readStarterContent`) read this one.
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";
import {
  layeredStarterContent,
  layeredStarters,
} from "../../../server/organization-pack-starters.mjs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

/** The layered starter folder for the active pack (`env` chooses it). */
export function layeredWorkspace({ env = process.env } = {}) {
  const pack = loadOrganizationPack({ root: repoRoot, env });
  const out = mkdtempSync(join(tmpdir(), "atlas-layered-workspace-"));
  process.once("exit", () => rmSync(out, { recursive: true, force: true }));
  for (const { key, file } of [
    ...layeredStarterContent({ root: repoRoot, pack }),
    ...layeredStarters({ root: repoRoot, pack }),
  ]) {
    mkdirSync(dirname(join(out, key)), { recursive: true });
    cpSync(file, join(out, key));
  }
  return out;
}
