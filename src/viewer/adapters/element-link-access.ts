/**
 * A published page reads no hosted document (DG-147): an Atlas link target is unavailable there.
 * The publisher leaves no `ws/` link in a published file (DG-286), so this is never asked in
 * practice.
 */
export type LinkAccess = { status: "unavailable" };

export const useLinkAccess = (): LinkAccess => ({ status: "unavailable" });
