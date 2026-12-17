/**
 * DG-494-C2: "Feature on Home" and "Stop featuring" in a Public publication's item menu, for
 * administrators only. The featured list is at most two publications (`HOME_FEATURED_MAX`); the
 * menu offers "Feature on Home" even when two are set, and refuses it with a message saying so.
 * The list is read once per page load for an administrator and kept from every write's answer;
 * until it is known the menu offers neither entry (as Watch and Mute do).
 */
import { useEffect, useSyncExternalStore } from "react";
import { toast } from "@elabs-ai/components-ui";
import { isAdministratorSession } from "../settings/settings-tabs";
import { createStore } from "../state/create-store";
import { managedErrorMessage, type ManagedClient } from "./client";
import { HOME_FEATURED_MAX, type DocumentKind } from "./guards";
import { inPublicTree } from "./library-collections";
import type { ActionOffer } from "./menu-entries";
import type { ManagedSession } from "./session-api";
import { managedClient } from "./store";

export const HOME_FEATURED_LABELS = {
  feature: "Feature on Home",
  stop: "Stop featuring",
  featured: (title: string) => `Featured ${title} on Home`,
  stopped: (title: string) => `${title} is no longer featured on Home`,
  full: "Two publications are already featured on Home. Stop featuring one first.",
  failed: "Could not change what Home features",
} as const;

/** Kinds that are not Public work (Home leaves them out of New in Public and Featured). */
const NOT_PUBLIC_WORK: readonly DocumentKind[] = [
  "catalog-entry",
  "image",
  "theme",
  "document-design",
  "design-package",
];

/** The featured publications' ids in order; `null` while unknown. */
const state = createStore<{ ids: readonly string[] | null }>({ ids: null });
let read: Promise<void> | null = null;

/** Read the list once per page load; a failure leaves it unknown and is asked again later. */
export function loadHomeFeaturedIds(
  client: () => ManagedClient = managedClient,
): Promise<void> {
  if (read) return read;
  const asked = (async () => {
    try {
      const { items } = await client().getHomeFeatured();
      state.set({ ids: items.map((item) => item.publicationId) });
    } catch {
      read = null;
    }
  })();
  read = asked;
  return asked;
}

/** The list as last read or written; `null` while unknown (tests and the item menus' callers). */
export const knownHomeFeaturedIds = (): readonly string[] | null =>
  state.get().ids;

/** The known list, read on first use by an administrator; `null` for anyone else or while unknown. */
export function useHomeFeaturedIds(
  session: ManagedSession | null,
): readonly string[] | null {
  const { ids } = useSyncExternalStore(state.subscribe, state.get, state.get);
  const administrator = isAdministratorSession(session);
  useEffect(() => {
    if (administrator) void loadHomeFeaturedIds();
  }, [administrator]);
  return administrator ? ids : null;
}

/** Whether `listing` is a Public publication an administrator may feature. */
export function featurable(
  session: ManagedSession | null,
  listing: {
    kind: DocumentKind;
    publicationId: string | null;
    folderId: string;
  },
  known: Parameters<typeof inPublicTree>[1],
): boolean {
  return (
    isAdministratorSession(session) &&
    listing.publicationId !== null &&
    !NOT_PUBLIC_WORK.includes(listing.kind) &&
    inPublicTree(listing.folderId, known)
  );
}

async function write(
  ids: readonly string[],
  success: string,
  client: () => ManagedClient,
): Promise<void> {
  try {
    const { items } = await client().setHomeFeatured(ids);
    state.set({ ids: items.map((item) => item.publicationId) });
    toast.success(success);
  } catch (error) {
    toast.error(HOME_FEATURED_LABELS.failed, {
      description: managedErrorMessage(error),
    });
  }
}

/** Feature `publicationId` last; refused with a message when two are already set. */
export async function featureOnHome(
  document: { title: string },
  publicationId: string,
  ids: readonly string[],
  client: () => ManagedClient = managedClient,
): Promise<void> {
  if (ids.length >= HOME_FEATURED_MAX) {
    toast.error(HOME_FEATURED_LABELS.full);
    return;
  }
  await write(
    [...ids, publicationId],
    HOME_FEATURED_LABELS.featured(document.title),
    client,
  );
}

/** Stop featuring `publicationId`; the other one keeps its place. */
export async function stopFeaturing(
  document: { title: string },
  publicationId: string,
  ids: readonly string[],
  client: () => ManagedClient = managedClient,
): Promise<void> {
  await write(
    ids.filter((id) => id !== publicationId),
    HOME_FEATURED_LABELS.stopped(document.title),
    client,
  );
}

/**
 * The one entry the menu offers for `listing`: Stop featuring when it is on the list, else
 * Feature on Home; none while the list is unknown.
 */
export function homeFeaturedOffers(
  listing: { title: string; publicationId: string | null },
  ids: readonly string[] | null,
  client: () => ManagedClient = managedClient,
): { "feature-home"?: ActionOffer; "unfeature-home"?: ActionOffer } {
  const { publicationId } = listing;
  if (ids === null || publicationId === null) return {};
  return ids.includes(publicationId)
    ? {
        "unfeature-home": {
          dialog: false,
          run: () => void stopFeaturing(listing, publicationId, ids, client),
        },
      }
    : {
        "feature-home": {
          dialog: false,
          run: () => void featureOnHome(listing, publicationId, ids, client),
        },
      };
}

/** Tests only: forget the known list. */
export function resetHomeFeatured(): void {
  read = null;
  state.set({ ids: null });
}
