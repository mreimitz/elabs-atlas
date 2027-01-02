/** DG-592 (slice 592-E): every shortened list of the plan says how many more there are. */
import type { Listed } from "./import-model";
import { moreThan, plural } from "./plan-view";

/**
 * What a shortened list leaves unsaid; nothing for a whole one. `what` names one entry, `many`
 * several where an "s" at the end is not enough.
 */
export function More({
  list,
  what,
  many = `${what}s`,
}: {
  list: Listed<unknown>;
  what?: string;
  many?: string;
}) {
  const more = moreThan(list);
  if (!more) return null;
  return (
    <p data-slot="import-more" className="text-sm text-muted-foreground">
      and{" "}
      {what
        ? plural(more, `more ${what}`, `more ${many}`)
        : `${more.toLocaleString("en-US")} more`}
    </p>
  );
}
