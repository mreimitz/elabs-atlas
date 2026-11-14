import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The person one request acts as, for directory reads that Microsoft Graph
 * must answer with that person's own delegated permission (directory access
 * `delegated`, docs/managed-identity.md). The HTTP server opens one scope per
 * request; session and API-key authentication record the authenticated
 * person in it. Outside a scope, or before authentication, there is nobody:
 * every read that needs a person then fails closed.
 */
const storage = new AsyncLocalStorage();
const objectIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Runs `fn` in a fresh request scope with nobody recorded. */
export function withActingScope(fn) {
  return storage.run({ objectId: null }, fn);
}

/** Records the authenticated person of the current request scope. */
export function setActingPerson(objectId) {
  const scope = storage.getStore();
  if (scope && typeof objectId === "string" && objectIdPattern.test(objectId))
    scope.objectId = objectId.toLowerCase();
}

/** The Entra object ID the current request acts as, or null. */
export function actingPerson() {
  return storage.getStore()?.objectId ?? null;
}
