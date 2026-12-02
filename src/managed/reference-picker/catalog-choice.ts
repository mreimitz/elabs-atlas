/**
 * DG-516: what a catalog chooser offers and answers (`CatalogChooser`, the search modal on a
 * local catalog source). No React: the entries it offers from the whole catalog, the answer a
 * chosen entry makes, and the modal's source for a chooser's props.
 */
import type { CatalogEntry } from "../../catalog/catalog-entry";
import type { CatalogInsert } from "../../shell/search-modal/catalog-source";
import {
  catalogPick,
  choosableCatalogEntries,
  pickableCatalogEntries,
  type CatalogPick,
} from "./model";
import { rememberIcon } from "./recent-icons";

/** The words of each chooser (the caller may name its own). */
export const CATALOG_CHOOSER_LABELS = {
  entryTitle: "Choose a catalog entry",
  entryDescription: "Choose a catalog component.",
  productDescription:
    "Only a vendor's own entries that no product is made from yet are listed.",
  iconTitle: "Choose an icon",
  iconDescription: "Choose the picture this element is drawn with.",
} as const;

/** Which entries an entries chooser offers: every one a reference names, or a product's. */
export type CatalogOffer = "pickable" | "product";

/**
 * The entries a chooser offers, from the whole catalog: a product's (a vendor's own entry no
 * product is made from yet), or every entry a `catalog/` reference can name; the icons by name.
 */
export function offeredEntries(
  all: readonly CatalogEntry[],
  view: "entries" | "icons",
  offer: CatalogOffer = "pickable",
): CatalogEntry[] {
  if (view === "icons")
    return pickableCatalogEntries(all).sort((a, b) =>
      a.label.localeCompare(b.label),
    );
  return offer === "product"
    ? pickableCatalogEntries(choosableCatalogEntries(all))
    : pickableCatalogEntries(all);
}

export type ChooserProps = {
  open: boolean;
  title?: string;
  description?: string;
  onClose: () => void;
} & (
  | {
      view: "entries";
      offer?: CatalogOffer;
      onChoose: (pick: CatalogPick) => void;
    }
  | { view: "icons"; onChoose: (entry: CatalogEntry) => void }
);

/**
 * What the chosen entry answers: an entries chooser the entry's pick, an icons chooser the entry
 * (remembered first, so it leads Recent next time).
 */
export function answerChoice(props: ChooserProps, entry: CatalogEntry): void {
  if (props.view === "icons") {
    rememberIcon(entry.name);
    props.onChoose(entry);
    return;
  }
  const pick = catalogPick(entry);
  if (pick.source === "catalog") props.onChoose(pick);
}

/** The modal's local catalog source for a chooser's props. */
export function chooserSource(
  props: ChooserProps,
  read: (signal: AbortSignal) => Promise<readonly CatalogEntry[]>,
): CatalogInsert {
  const entries = props.view === "entries";
  return {
    mode: "catalog",
    view: props.view,
    title:
      props.title ??
      (entries
        ? CATALOG_CHOOSER_LABELS.entryTitle
        : CATALOG_CHOOSER_LABELS.iconTitle),
    description:
      props.description ??
      (entries
        ? props.offer === "product"
          ? CATALOG_CHOOSER_LABELS.productDescription
          : CATALOG_CHOOSER_LABELS.entryDescription
        : CATALOG_CHOOSER_LABELS.iconDescription),
    read: (signal) =>
      read(signal).then((all) =>
        offeredEntries(
          all,
          props.view,
          props.view === "entries" ? props.offer : undefined,
        ),
      ),
    onChoose: (entry) => answerChoice(props, entry),
    onClose: props.onClose,
  };
}
