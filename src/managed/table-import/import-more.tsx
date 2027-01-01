/** DG-592 (slice 592-E): every shortened list of the plan says how many more there are. */
import type { Listed } from "./import-model";
import { moreThan } from "./plan-view";

/** What a shortened list leaves unsaid; nothing for a whole one. */
export function More({ list, what }: { list: Listed<unknown>; what?: string }) {
  const more = moreThan(list);
  if (!more) return null;
  return (
    <p data-slot="import-more" className="text-sm text-muted-foreground">
      and {more.toLocaleString("en-US")} more{what ? ` ${what}` : ""}
    </p>
  );
}
