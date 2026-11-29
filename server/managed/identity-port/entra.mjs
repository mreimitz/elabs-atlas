import { validateIdentityConfig } from "../identity-config.mjs";
import { createEntraIdentity, createEntraIdentityParts } from "../identity.mjs";

/**
 * The Entra adapter (identity port, contract D1): today's Microsoft Entra
 * code behind the port, unchanged. `validateConfig` is validateIdentityConfig
 * (no network), `create` returns the OIDC proof, the Entra directory with its
 * capabilities and the readiness probe, and `createIdentity` assembles them
 * with the shared session layer (createEntraIdentity, which also takes the
 * integration-test seams `oidcConfigurationFactory`, `directory`,
 * `directoryFetch`, plus `heldTokenKeys` and `logger`). It owns no routes:
 * the shared `/api/auth/*` routes serve it.
 */
export const entraIdentityAdapter = Object.freeze({
  kind: "entra",
  validateConfig: (input) => validateIdentityConfig(input),
  create: (options) => createEntraIdentityParts(options),
  createIdentity: (options) => createEntraIdentity(options),
});
