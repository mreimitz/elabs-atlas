import { LIST_CUT_LINE } from "./list-cut";

/**
 * The quiet line at the end of a cut list. It stays mounted while there is nothing to say, so a
 * screen reader hears it once, when it comes.
 */
export function ListCutLine({ cut }: { readonly cut: boolean | undefined }) {
  return (
    <p
      role="status"
      data-slot="list-cut"
      className={
        cut ? "m-0 px-2 py-1 text-caption text-muted-foreground" : "sr-only"
      }
    >
      {cut ? LIST_CUT_LINE : ""}
    </p>
  );
}
