/**
 * Where the catalog comes from, and whether a session exists. A module of its own so the session
 * gate does not import the catalog service and its workspace graph.
 *
 * `live` (on by default) reads the server's catalog (`/api/catalog`); a test turns it off to read
 * the bundled catalog without asking (`catalog-service.ts`).
 */
let live = true;

export function setCatalogLive(next: boolean): void {
  live = next;
}

export function catalogLive(): boolean {
  return live;
}

/**
 * DG-113: whether the session gate has a session. Without one (the probe failed) the catalog's
 * revision is not polled and the design state is not read: it stays "not loaded".
 */
let session = false;

export function setCatalogSession(next: boolean): void {
  session = next;
}

export function catalogSession(): boolean {
  return session;
}
