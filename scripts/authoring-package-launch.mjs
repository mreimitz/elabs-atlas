/** Resolve the active package afresh on every launch, leaving client credentials alone. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { clientRoot, registerCodex } from "./authoring-package.mjs";

export function launchArguments(client, profile, project, extra = []) {
  const root = clientRoot(profile);
  const cwd = path.resolve(project);
  if (client === "claude")
    return { command: "claude", args: ["--plugin-dir", root, ...extra], cwd };
  if (client === "codex") {
    registerCodex(profile, cwd);
    return { command: "codex", args: ["--cd", cwd, ...extra], cwd };
  }
  throw new Error("Supported clients: claude, codex");
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [client, profile, project, ...extra] = process.argv.slice(2);
    if (!client || !profile || !project)
      throw new Error(
        "Usage: node scripts/authoring-package-launch.mjs claude|codex <profile> <project> [client arguments]",
      );
    const launch = launchArguments(client, profile, project, extra);
    const result = spawnSync(launch.command, launch.args, {
      cwd: launch.cwd,
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
