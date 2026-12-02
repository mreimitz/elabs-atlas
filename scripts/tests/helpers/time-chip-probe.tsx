// DG-514: stands in for the search window's time chip in a component test. It draws, as text,
// the bars the real chip's chart would draw from the timeline the window hands it (one count
// per bucket of the shown date field), so the test reads what the window passed.
import { bucketsOf } from "../../../src/shell/search-modal/model";
import type { SearchPageWithComments } from "../../../src/managed/guards";

type Timeline = NonNullable<SearchPageWithComments["timeline"]>;

export function TimeChip({
  timeline,
  dateField,
}: {
  timeline: Timeline | undefined;
  dateField: "updated" | "created";
}) {
  return (
    <output data-probe-bars="">
      {timeline
        ? bucketsOf(timeline, dateField)
            .map((bucket) => bucket.count)
            .join(",")
        : "none"}
    </output>
  );
}
