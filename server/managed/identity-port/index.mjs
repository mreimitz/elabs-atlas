import {
  IdentityProviderKindError,
  identityProviderKind,
  isIdentityAdapter,
} from "./contract.mjs";
import { entraIdentityAdapter } from "./entra.mjs";
import { betterAuthIdentityAdapter } from "./better-auth.mjs";

export {
  IDENTITY_CAPABILITIES,
  IDENTITY_PROVIDER_KINDS,
  IdentityProviderKindError,
  identityProviderKind,
  isIdentityAdapter,
} from "./contract.mjs";
export { entraIdentityAdapter } from "./entra.mjs";
export { betterAuthIdentityAdapter } from "./better-auth.mjs";

/**
 * The identity adapter composition uses (identity port, DG-395).
 *
 * `kind` is the configured adapter kind (`services.identityProvider`, from
 * ATLAS_IDENTITY_PROVIDER); `seam` is `seams.identityProvider`, the
 * development sign-in that only the development harness builds and passes
 * (its module is never staged into the runtime image, so no configuration
 * alone can reach it).
 *
 * - No kind: the development seam when one is passed, else Entra. This is
 *   today's configuration, unchanged.
 * - `entra`: the Entra adapter; a development seam beside it is refused.
 * - `development`: the development seam, which keeps every one of its own
 *   refusals (harness flag, loopback listen host and origin, never in
 *   production); without the seam it is refused.
 * - `better-auth` (DG-397): the Better Auth adapter; a development seam
 *   beside it is refused. The one seam it takes is the harness's own Better
 *   Auth adapter (`kind: "better-auth"`, `development: true`, built by
 *   server/managed/dev-identity.mjs after the same guards, for
 *   `pnpm dev:managed --identity better-auth --ephemeral`): the real adapter
 *   whose origin may be a loopback http origin. It is refused beside any
 *   other kind.
 * - Any other kind refuses composition with the kind named.
 *
 * A seam that is neither a development adapter nor that Better Auth one
 * fails with "Invalid identity provider seam."
 */
export function selectIdentityAdapter({ kind, seam } = {}) {
  const configured = identityProviderKind(kind);
  const developmentBetterAuth =
    seam?.kind === "better-auth" && seam?.development === true;
  if (
    seam !== undefined &&
    (!isIdentityAdapter(seam) ||
      (seam.kind !== "development" && !developmentBetterAuth))
  )
    throw new Error("Invalid identity provider seam.");
  if (developmentBetterAuth) {
    if (configured !== "better-auth")
      throw new Error("Invalid identity provider seam.");
    return seam;
  }
  if (configured === null) return seam ?? entraIdentityAdapter;
  if (configured === "entra") {
    if (seam !== undefined)
      throw new IdentityProviderKindError(
        configured,
        'The identity provider "entra" does not take the development sign-in seam.',
      );
    return entraIdentityAdapter;
  }
  if (configured === "better-auth") {
    if (seam !== undefined)
      throw new IdentityProviderKindError(
        configured,
        'The identity provider "better-auth" does not take the development sign-in seam.',
      );
    return betterAuthIdentityAdapter;
  }
  if (seam === undefined)
    throw new IdentityProviderKindError(
      configured,
      'The identity provider "development" is only available through the development harness.',
    );
  return seam;
}
