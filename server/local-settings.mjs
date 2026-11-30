/**
 * The local ports and Docker names of this checkout: the development server and its database,
 * `vite preview`, a local `start:managed`, the two local Docker
 * stacks, the test image tags and the throwaway browser-test servers. One setting, the active
 * organization pack's optional `local` section (docs/organization-pack.md, "Local ports and
 * Docker names"), over these defaults; a fork sets its own values there and edits nothing else.
 * Production never reads it: the image sets PORT=8080 and names nothing local.
 *
 * Command line, for shell scripts and Compose:
 *   node server/local-settings.mjs --get <key>    one value
 *   node server/local-settings.mjs --json         every value, as JSON
 *   node server/local-settings.mjs --env          the Compose variables, one NAME=value a line
 */
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { loadOrganizationPack } from "./organization-pack.mjs";

export const LOCAL_DEFAULTS = Object.freeze({
  /** `pnpm dev`: the app, its PostgreSQL port, container, volume and secrets directory (under the home folder). */
  devPort: 6181,
  devDatabasePort: 55329,
  devContainer: "elabs-dev-postgres",
  devVolume: "elabs-dev-pgdata",
  devStateDir: ".elabs-dev",
  /** `pnpm preview`, and `pnpm start:managed` without PORT. */
  previewPort: 6181,
  serverPort: 6181,
  /** The local Docker stack (compose.yaml) and the one with Entra sign-in (compose.entra.yaml). */
  dockerProject: "elabs-local",
  dockerPort: 9080,
  entraProject: "elabs-local-entra",
  entraPort: 9443,
  /** `<prefix>-internal-v1-test`, `-ops-test`, `-render-test`, `-convert-test`. */
  imagePrefix: "elabs",
  /** Added to each throwaway browser-test server's base port (scripts/tests/*-browser.mjs). */
  testPortOffset: 1000,
});

/**
 * Keys a pack may still set but nothing reads (docs/organization-pack.md): `localModePort`, the
 * removed local mode's port (DG-113), stays valid so an older fork's pack passes the contract.
 */
const IGNORED_KEYS = Object.freeze(["localModePort"]);

/** The settings of `manifest` (a pack.json), its `local` values over the defaults. */
export function localSettingsOf(manifest) {
  const local = { ...(manifest?.local ?? {}) };
  for (const key of IGNORED_KEYS) delete local[key];
  return Object.freeze({ ...LOCAL_DEFAULTS, ...local });
}

let cached = null;
/** The settings of the active organization pack (`ATLAS_PACK`), loaded once. */
export function localSettings() {
  cached ??= localSettingsOf(loadOrganizationPack({ log: null }).manifest);
  return cached;
}

/** The test image tags of `settings`. */
export const testImageTags = (settings = localSettings()) =>
  Object.freeze({
    managed: `${settings.imagePrefix}-internal-v1-test`,
    ops: `${settings.imagePrefix}-ops-test`,
    render: `${settings.imagePrefix}-render-test`,
    convert: `${settings.imagePrefix}-convert-test`,
  });

/** A throwaway browser-test server's port: its base port plus the offset. */
export const testPort = (base, settings = localSettings()) =>
  base + settings.testPortOffset;

/** The variables compose.yaml and compose.entra.yaml read. */
export function composeEnv(settings = localSettings()) {
  return {
    ATLAS_LOCAL_PROJECT: settings.dockerProject,
    ATLAS_LOCAL_IMAGES: settings.dockerProject,
    ATLAS_LOCAL_PORT: String(settings.dockerPort),
    ATLAS_ENTRA_PROJECT: settings.entraProject,
    ATLAS_ENTRA_IMAGES: settings.entraProject,
    ATLAS_ENTRA_PORT: String(settings.entraPort),
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const [flag, key] = process.argv.slice(2);
  const settings = localSettings();
  if (flag === "--get" && key && Object.hasOwn(settings, key))
    console.log(String(settings[key]));
  else if (flag === "--json") console.log(JSON.stringify(settings));
  else if (flag === "--env")
    for (const [name, value] of Object.entries(composeEnv(settings)))
      console.log(`${name}=${value}`);
  else {
    console.error(
      "Usage: node server/local-settings.mjs --get <key> | --json | --env",
    );
    process.exitCode = 2;
  }
}
