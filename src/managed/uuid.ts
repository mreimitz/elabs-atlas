/**
 * The one identifier rule the managed UI uses for response IDs, request path segments and
 * `#m/doc/<id>` routes: a canonical lowercase UUID. The contract's `format: uuid` also admits
 * uppercase and `urn:uuid:` forms; the server emits neither (PostgreSQL `uuid` text is lowercase),
 * so anything else is treated as an unexpected response or an invalid link.
 */
export const CANONICAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A fresh canonical UUID (an `Idempotency-Key` for one approval attempt). */
export function newUuid(): string {
  const value = globalThis.crypto.randomUUID().toLowerCase();
  if (!CANONICAL_UUID.test(value)) throw new Error("Unexpected UUID format.");
  return value;
}

export function isCanonicalUuid(value: unknown): value is string {
  return typeof value === "string" && CANONICAL_UUID.test(value);
}
