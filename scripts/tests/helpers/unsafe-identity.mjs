/**
 * DG-342: unsafe routes call `identity.authenticateUnsafe`, which the real
 * identity answers in one transaction with the same refusals, codes and
 * order as `assertUnsafe` followed by `authenticate` (managed-identity's
 * "authenticateUnsafe refuses exactly as assertUnsafe then authenticate").
 * A test double that models those two keeps modelling them: its
 * `authenticateUnsafe` is this composition, called with the double as `this`
 * so an override of either method (or a counter on it) still applies.
 */
export async function unsafeThenAuthenticate(
  identity,
  { origin, sessionToken, csrfToken } = {},
) {
  await identity.assertUnsafe({ origin, sessionToken, csrfToken });
  return identity.authenticate({ sessionToken });
}
