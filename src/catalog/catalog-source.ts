/**
 * Where the catalog comes from. Hosted mode (a version 2 session) has no `/api/catalog`: the
 * session gate turns the live source off, so the editor's completions and hovers read the
 * bundled catalog without asking (`catalog-service.ts`). Local mode keeps the default. A
 * module of its own so the gate does not import the catalog service and its workspace graph.
 */
let live = true;

export function setCatalogLive(next: boolean): void {
  live = next;
}

export function catalogLive(): boolean {
  return live;
}

/** A hosted host (version 2 session): writes carry a CSRF token, changes are polled. */
let hosted = false;

export function setCatalogHosted(next: boolean): void {
  hosted = next;
}

export function catalogHosted(): boolean {
  return hosted;
}
