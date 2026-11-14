/**
 * What a Home card's menu does where the Explorer's would act in place: Open goes to the
 * document's page; History and Used in open the document with the Details panel beside it on
 * that tab (DG-190, owner 2026-10-25), the same place the title menu opens it. No panel docks
 * on Home.
 */
import { navigate } from "../routes/use-hash";
import { openDetails } from "./details-store";
import type { MenuHandlers } from "./menu-entries";

export function homeMenuHandlers(): Pick<
  MenuHandlers,
  "openDocument" | "showSection"
> {
  return {
    openDocument: (id: string) =>
      navigate({ kind: "managed", view: "document", id }),
    showSection: (id: string, section: "history" | "used-in") => {
      openDetails(id, section === "history" ? "versions" : "used-in");
      navigate({ kind: "managed", view: "document", id });
    },
  };
}
