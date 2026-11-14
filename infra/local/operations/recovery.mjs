import { createHmac, timingSafeEqual } from "node:crypto";
import { readFile, writeFile, rename, rm, open } from "node:fs/promises";
import { join } from "node:path";
import { problem } from "./config.mjs";
export const recoveryPath = (env) =>
  join(env.ATLAS_OPERATIONS_STATE_DIR, "update-recovery.json");
function mac(env, data) {
  const key = Buffer.from(env.ATLAS_OPERATIONS_KEY ?? "", "base64url");
  if (key.length !== 32) throw problem("operations-key-invalid", 503);
  return createHmac("sha256", key)
    .update("atlas-local-update-recovery-v1\0")
    .update(data)
    .digest();
}
export async function saveRecovery(env, data) {
  const serialized = JSON.stringify(data),
    path = recoveryPath(env);
  await writeFile(
    `${path}.tmp`,
    JSON.stringify({
      version: 1,
      data: serialized,
      mac: mac(env, serialized).toString("base64url"),
    }),
    { mode: 0o600, flush: true },
  );
  await rename(`${path}.tmp`, path);
  const directory = await open(env.ATLAS_OPERATIONS_STATE_DIR, "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}
/** Authenticate durable recovery before executing its fixed project/app operation. */
export async function recoverInstallation({ env, run, verify }) {
  let record;
  try {
    record = JSON.parse(await readFile(recoveryPath(env), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw problem("recovery-journal-invalid", 503);
  }
  const signature = Buffer.from(record.mac ?? "", "base64url");
  if (
    record.version !== 1 ||
    typeof record.data !== "string" ||
    record.data.length > 65536 ||
    signature.length !== 32 ||
    !timingSafeEqual(signature, mac(env, record.data))
  )
    throw problem("recovery-journal-invalid", 503);
  let journal;
  try {
    journal = JSON.parse(record.data);
  } catch {
    throw problem("recovery-journal-invalid", 503);
  }
  const project = env.ATLAS_COMPOSE_PROJECT ?? "atlas-local";
  if (
    journal.project !== project ||
    !/^[a-f0-9]{40}$/.test(journal.commit ?? "") ||
    typeof journal.version !== "string" ||
    typeof journal.previousVersion !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(
      journal.previous?.services?.atlas?.image ?? "",
    ) ||
    !/^sha256:[a-f0-9]{64}$/.test(
      journal.previous?.services?.["db-grants"]?.image ?? "",
    ) ||
    journal.candidate?.name !== project ||
    journal.previous?.name !== project
  )
    throw problem("recovery-journal-invalid", 503);
  let healthy = false;
  try {
    await verify(journal.version, journal.commit, 3);
    healthy = true;
  } catch {
    /* Restore the retained image. */
  }
  if (healthy) {
    await writeFile(
      join(env.ATLAS_OPERATIONS_STATE_DIR, "installed-compose.json"),
      JSON.stringify(journal.candidate),
      { mode: 0o600 },
    );
    await rm(recoveryPath(env));
    return { state: "succeeded", currentVersion: journal.version, error: null };
  }
  const file = join(env.ATLAS_OPERATIONS_STATE_DIR, "recovery-compose.json");
  await writeFile(file, JSON.stringify(journal.previous), { mode: 0o600 });
  try {
    await run("docker", [
      "compose",
      "--project-name",
      project,
      "--file",
      file,
      "run",
      "--rm",
      "--no-deps",
      "db-grants",
    ]);
    await run("docker", [
      "compose",
      "--project-name",
      project,
      "--file",
      file,
      "up",
      "--detach",
      "--no-deps",
      "--no-build",
      "atlas",
    ]);
    await verify(journal.previousVersion, journal.previousCommit, 60);
    await writeFile(
      join(env.ATLAS_OPERATIONS_STATE_DIR, "installed-compose.json"),
      JSON.stringify(journal.previous),
      { mode: 0o600 },
    );
    await rm(recoveryPath(env));
    await rm(file);
    return {
      state: "failed",
      currentVersion: journal.previousVersion,
      error: "update-interrupted-restored",
    };
  } catch {
    throw problem("update-rollback-failed", 503);
  }
}
