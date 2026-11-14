// What the DB integration suites expect of the active organization pack's content
// (docs/organization-pack.md, "Checks"). A suite that asserts something only the pack's seeded
// content makes true (its starter products, its catalog entries, its story template, the exact
// receipts of its migrations) keeps those expected values as data beside the pack's checks, in
// `pack/<id>/checks/fixtures/integration/<suite>.json`, and reads them here. A pack without that
// file seeds no such content: the case then either runs against base content (when it tests a
// mechanism) or skips itself (`t.skip(noPackContent(…))`), with a reason the run prints. The default pack
// never skips: its file exists for every suite that reads one.
//
// `ATLAS_PACK` chooses the pack, as the application resolves it. Reads data only; never imports
// or runs anything from a pack.
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrganizationPack } from "../../../server/organization-pack.mjs";
import { layeredStarterContent } from "../../../server/organization-pack-starters.mjs";

export const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

/** The active pack (`loadOrganizationPack`), loaded once. */
export const activePack = loadOrganizationPack({ log: () => {} });

/** `pack/<id>/checks/fixtures/integration/<suite>.json` of the active pack, or `null`. */
export function packExpectations(suite, pack = activePack) {
  const file = join(
    pack.directory,
    "checks/fixtures/integration",
    `${suite}.json`,
  );
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

/**
 * The reason a case skips when the active pack seeds no `what`, for `t.skip()`:
 * `if (!value) return t.skip(noPackContent("starter products"));`
 */
export function noPackContent(what, pack = activePack) {
  return `the active pack (${pack.id}) seeds no ${what}`;
}

/** A file of the active pack, by its path inside the pack (`catalog/x.yaml`). */
export function packFile(path, pack = activePack) {
  return join(pack.directory, path);
}

/** The starter content file of a key (`components/x.yaml`), the pack's or the base one, or `null`. */
export function findStarterContent(key, pack = activePack) {
  return (
    layeredStarterContent({ root: repoRoot, pack }).find(
      (entry) => entry.key === key,
    )?.file ?? null
  );
}

/** The starter content file of a key; throws when neither the pack nor the base has it. */
export function starterContentFile(key, pack = activePack) {
  const file = findStarterContent(key, pack);
  if (!file) throw new Error(`no starter content ${key} in base or pack`);
  return file;
}

/**
 * Copy the layered starter content (base plus pack, at their keys) into `dir`, the layout
 * scripts/build-managed.mjs stages as the image's starter-content/ for the starter seed.
 */
export async function layeredStarterRoot(dir, pack = activePack) {
  for (const { key, file } of layeredStarterContent({ root: repoRoot, pack })) {
    await mkdir(dirname(join(dir, key)), { recursive: true });
    await copyFile(file, join(dir, key));
  }
  return dir.endsWith("/") ? dir : `${dir}/`;
}
