/**
 * DG-516: choosing a catalog entry, or an icon, in the search modal (RS-38 contract 4 section 7,
 * insert mode on a local catalog source). The browser reads the catalog (`/api/catalog/all`,
 * `pickerReads().catalog`) and the modal ranks it as the completion does; nothing is asked of
 * the server's search. The modal's list (or picture grid) replaces the reference picker's own
 * search field and list for:
 *
 * - New product from a catalog entry (the entries a product can be made from),
 * - an element's identity when it can name catalog entries only,
 * - an element's icon and a product's icon (the icons' picture grid; the chosen icon leads the
 *   grid's Recent next time, as one inserted from the picker does).
 *
 * The answer is what the picker answered: an entries chooser the entry's pick (`catalogPick`), an
 * icons chooser the entry itself. Escape and the close button cancel (`onClose`).
 */
import { useMemo } from "react";
import { SearchModal } from "../../shell/search-modal/search-modal";
import { chooserSource, type ChooserProps } from "./catalog-choice";
import { pickerReads } from "./reads";

/** The search modal's settings action is not offered while choosing. */
const NO_SETTINGS = () => {};

export function CatalogChooser(props: ChooserProps) {
  const reads = useMemo(pickerReads, []);
  if (!props.open) return null;
  return (
    <SearchModal
      onOpenSettings={NO_SETTINGS}
      catalog={chooserSource(props, (signal) => reads.catalog(signal))}
    />
  );
}
