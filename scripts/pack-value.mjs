#!/usr/bin/env node
// Prints one value of the active organization pack's deploy settings, for shell scripts and
// the /release command: `node scripts/pack-value.mjs azure.resourceGroup`. A list prints one
// item per line. Refuses (exit 2, message on stderr) a pack whose settings still hold
// placeholders, unless --allow-placeholder is given. `ATLAS_PACK` chooses the pack.
import { fileURLToPath } from "node:url";
import { OrganizationPackError } from "../server/organization-pack.mjs";
import {
  activeDeploySettings,
  assertDeployable,
  deployValue,
} from "../server/pack-deploy.mjs";

export function run(
  argv,
  env = process.env,
  out = process.stdout,
  err = process.stderr,
) {
  const allow = argv.includes("--allow-placeholder");
  const paths = argv.filter((a) => !a.startsWith("--"));
  if (paths.length !== 1) {
    err.write(
      "usage: node scripts/pack-value.mjs <section.key> [--allow-placeholder]\n",
    );
    return 64;
  }
  try {
    const { pack, settings } = activeDeploySettings({ env });
    err.write(`Organization pack "${pack.id}" active (${pack.source})\n`);
    if (!allow) assertDeployable(pack, settings);
    const value = deployValue(settings, paths[0]);
    if (value === undefined) {
      err.write(
        `Organization pack "${pack.id}": deploy value "${paths[0]}" does not exist\n`,
      );
      return 2;
    }
    out.write([].concat(value).join("\n") + "\n");
    return 0;
  } catch (error) {
    if (!(error instanceof OrganizationPackError)) throw error;
    err.write(error.message + "\n");
    return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = run(process.argv.slice(2));
