#!/usr/bin/env node
// Prints one deploy value, for shell scripts and the /release command:
// `node scripts/pack-value.mjs azure.resourceGroup` reads deploy/azure/settings.json (a list
// prints one item per line) and refuses (exit 2, message on stderr) settings that still hold
// placeholders, unless --allow-placeholder is given. `wording.<key>` prints the active
// organization pack's product wording key instead (`ATLAS_PACK` chooses the pack), for display
// text such as `wording.signIn.accountLabel`; a key the pack does not set exits 2.
import { fileURLToPath } from "node:url";
import {
  loadOrganizationPack,
  OrganizationPackError,
} from "../server/organization-pack.mjs";
import {
  assertDeployable,
  deployValue,
  DeploySettingsError,
  loadDeploySettings,
} from "../server/pack-deploy.mjs";

const repository = fileURLToPath(new URL("..", import.meta.url));

export function run(
  argv,
  env = process.env,
  out = process.stdout,
  err = process.stderr,
  { root = repository } = {},
) {
  const allow = argv.includes("--allow-placeholder");
  const paths = argv.filter((a) => !a.startsWith("--"));
  if (paths.length !== 1) {
    err.write(
      "usage: node scripts/pack-value.mjs <section.key> [--allow-placeholder]\n" +
        "       node scripts/pack-value.mjs wording.<key>\n",
    );
    return 64;
  }
  const [path] = paths;
  try {
    if (path.startsWith("wording.")) {
      const key = path.slice("wording.".length);
      const pack = loadOrganizationPack({ root, env, log: null });
      const wording = pack.manifest.product.wording;
      if (!Object.hasOwn(wording, key)) {
        err.write(
          `Organization pack "${pack.id}": product.wording sets no "${key}"\n`,
        );
        return 2;
      }
      out.write(`${wording[key]}\n`);
      return 0;
    }
    const settings = loadDeploySettings({ root });
    if (!allow) assertDeployable(settings);
    const value = deployValue(settings, path);
    if (value === undefined) {
      err.write(
        `Deploy settings (deploy/azure/settings.json): "${path}" does not exist\n`,
      );
      return 2;
    }
    out.write([].concat(value).join("\n") + "\n");
    return 0;
  } catch (error) {
    if (
      !(error instanceof OrganizationPackError) &&
      !(error instanceof DeploySettingsError)
    )
      throw error;
    err.write(error.message + "\n");
    return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = run(process.argv.slice(2));
