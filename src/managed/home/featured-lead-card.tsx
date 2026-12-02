/**
 * DG-494 (lead ruling 10): the readers' wide featured card on Home. One featured publication over
 * the full width: the cover at the start, "Featured" in the primary text colour before the kind
 * (a label, never a `Badge`), the title, the summary when the publication has one, then the
 * owner, the date and "N views in the last 30 days" (`views30d`). It is the ordinary Home card in
 * `CoverCard`'s own wide layout; the cover, title link and "..." menu are the card's.
 */
import { Text } from "@elabs-ai/components-ui";
import type { HomeFeaturedItem } from "../guards";
import { HomeCard, KindLine } from "./home-card";
import { HOME_PAGE_LABELS, sinceWhen } from "./page-model";

export function FeaturedLeadCard({
  item,
  me,
  now,
}: {
  item: HomeFeaturedItem;
  /** The signed-in person's id: their own work reads "You". */
  me: string | null;
  now: number;
}) {
  return (
    <HomeCard
      id={item.id}
      kind={item.kind}
      title={item.title}
      featured
      summaryText={item.summary ?? null}
      kindLine={
        <KindLine kind={item.kind} label={HOME_PAGE_LABELS.featured}>
          {` · ${HOME_PAGE_LABELS.version(item.publicationNumber)}`}
        </KindLine>
      }
      stateLine={
        <Text as="span" variant="meta" tone="muted" data-slot="item-meta">
          {item.owner.id === me ? HOME_PAGE_LABELS.you : item.owner.displayName}
          {` · ${sinceWhen(item.publishedAt, now)}`}
          {item.views30d === undefined
            ? ""
            : ` · ${HOME_PAGE_LABELS.viewsLast30Days(item.views30d)}`}
        </Text>
      }
    />
  );
}
