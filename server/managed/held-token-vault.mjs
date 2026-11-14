import { objectIdPattern } from "./identity-config.mjs";
import { createTokenSeal } from "./token-seal.mjs";

/**
 * Durable custody of each signed-in person's delegated Graph refresh token
 * (owner decision 2026-10-21, "keep directory link"): the directory's
 * `vault` (directory.mjs). It seals the token for one person of this tenant
 * (token-seal.mjs, a key derived from ATLAS_CURSOR_KEYS) and keeps it in
 * held_directory_tokens (migration 038), so a restart or another replica can
 * redeem it again. Only the refresh token is stored; an access token never
 * leaves process memory.
 *
 *   load(objectId)                          -> {refreshToken, holdUntil} | null
 *   save(objectId, {refreshToken, holdUntil})   a sign-in (a later one wins)
 *   rotate(objectId, {refreshToken, holdUntil}) Entra rotated that sign-in's token
 *   remove(objectId, {holdUntil}?)          sign-out, refusal (one sign-in only)
 *
 * `holdUntil` is milliseconds since the epoch. A stored row this server
 * cannot open (a key no longer listed, another person's row, tampering)
 * answers null and stays: during a key rotation another replica may still
 * read it, and its hold ends on its own. Errors never carry token text.
 */
export function createHeldTokenVault({
  store,
  keys,
  tenantId,
  clock = Date.now,
}) {
  if (
    typeof store?.transaction !== "function" ||
    typeof tenantId !== "string" ||
    !objectIdPattern.test(tenantId)
  )
    throw new TypeError("Invalid held token vault.");
  const seal = createTokenSeal(keys);
  const tenant = tenantId.toLowerCase();
  const person = (objectId) => {
    if (typeof objectId !== "string" || !objectIdPattern.test(objectId))
      throw new TypeError("Invalid held token person.");
    return objectId.toLowerCase();
  };
  const sealed = (objectId, refreshToken) =>
    seal.seal({ tenantId: tenant, objectId, token: refreshToken });
  return Object.freeze({
    async load(objectId) {
      const id = person(objectId);
      const row = await store.transaction((tx) =>
        tx.heldDirectoryTokens.get({
          tenantId: tenant,
          objectId: id,
          now: new Date(clock()),
        }),
      );
      if (!row) return null;
      const refreshToken = seal.open({
        tenantId: tenant,
        objectId: id,
        sealed: row.sealed,
      });
      return refreshToken === null
        ? null
        : { refreshToken, holdUntil: +row.holdUntil };
    },
    async save(objectId, { refreshToken, holdUntil }) {
      const id = person(objectId);
      const text = sealed(id, refreshToken);
      return store.transaction((tx) =>
        tx.heldDirectoryTokens.save({
          tenantId: tenant,
          objectId: id,
          sealed: text,
          holdUntil: new Date(holdUntil),
          now: new Date(clock()),
        }),
      );
    },
    async rotate(objectId, { refreshToken, holdUntil }) {
      const id = person(objectId);
      const text = sealed(id, refreshToken);
      return store.transaction((tx) =>
        tx.heldDirectoryTokens.rotate({
          tenantId: tenant,
          objectId: id,
          sealed: text,
          holdUntil: new Date(holdUntil),
        }),
      );
    },
    async remove(objectId, { holdUntil } = {}) {
      const id = person(objectId);
      return store.transaction((tx) =>
        tx.heldDirectoryTokens.remove({
          tenantId: tenant,
          objectId: id,
          ...(holdUntil === undefined
            ? {}
            : { holdUntil: new Date(holdUntil) }),
        }),
      );
    },
  });
}
