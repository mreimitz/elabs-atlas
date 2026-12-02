/**
 * DG-160, DG-191: the one read source of the reference picker dialog and the editor's `@` menu:
 * the managed client (search, lists) and the catalog the palette reads. The server decides what
 * each read returns; nothing is filtered here for permission.
 */
import { catalogService } from "../../catalog/catalog-service";
import { managedClient } from "../store";
import type { MentionReads } from "./mention";
import type { PickerReads } from "./model";

export function pickerReads(): PickerReads {
  return {
    client: managedClient(),
    catalog: async (signal) => {
      await catalogService.ready();
      signal?.throwIfAborted();
      return catalogService.all();
    },
  };
}

/** DG-485: what the `@` menu reads: the reference search and the same catalog. */
export function mentionReads(): MentionReads {
  return { client: managedClient(), catalog: pickerReads().catalog };
}
