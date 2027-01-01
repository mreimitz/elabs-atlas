/**
 * DG-489 step 8: Since your last visit, from the since read (DG-488). A plain list under a
 * heading (no card): avatar, the sentence (`sinceRowText`) and when. With nothing new, "Nothing
 * changed since" and the date. "Inbox" opens the bell's popover. The "seen" mark is sent once
 * the slot has been on screen for five seconds (`scheduleSeen`); leaving earlier cancels it.
 * A row the reads cannot word as the state image does reads as a plain line (follow-up DG-502).
 */
import { useEffect, useRef } from "react";
import { Text } from "@elabs-ai/components-ui";
import { explorerActions } from "../../explorer/explorer-store";
import { productName } from "../../pack/wording";
import type { SinceRow } from "../guards";
import { openInbox } from "../inbox-button";
import { PersonButton } from "../person-card";
import { PersonFace } from "../person-face";
import { managedClient } from "../store";
import { useTimedLoader } from "../timed-loader";
import {
  HOME_PAGE_LABELS,
  nothingChangedSince,
  sinceRowText,
} from "./page-model";
import { scheduleSeen, slotFailureText, slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import {
  BlockHeading,
  RowsSkeleton,
  SlotFailure,
  SlotLink,
} from "./slot-parts";

export function SinceSlot({ home }: HomeSlotProps) {
  const view = slotView(useTimedLoader(home.slots.since));
  const ready = view.phase === "ready";
  const ref = useRef<HTMLElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    const element = ref.current;
    if (!ready || !element || sent.current) return;
    let cancel: (() => void) | null = null;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        cancel ??= scheduleSeen(async () => {
          sent.current = true;
          observer.disconnect();
          await managedClient().markHomeSeen();
        });
      } else {
        cancel?.();
        cancel = null;
      }
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      cancel?.();
    };
  }, [ready]);
  return (
    <section
      ref={ref}
      aria-label={HOME_PAGE_LABELS.sinceTitle}
      data-slot="home-since"
      className="flex min-w-0 flex-col"
    >
      <BlockHeading
        title={HOME_PAGE_LABELS.sinceTitle}
        link={
          <SlotLink
            label={HOME_PAGE_LABELS.inbox}
            arrow={false}
            slot="home-inbox"
            onClick={openInbox}
          />
        }
      />
      {view.phase === "skeleton" ? (
        <RowsSkeleton count={2} />
      ) : view.phase === "failed" ? (
        <SlotFailure
          className="py-3"
          message={slotFailureText("since")}
          onRetry={() => void home.slots.since.retry()}
        />
      ) : view.value.items.length === 0 ? (
        <Text variant="caption" tone="muted" className="py-3">
          {nothingChangedSince(view.value.since)}
        </Text>
      ) : (
        <ul>
          {view.value.items.map((row, index) => (
            <li
              key={`${row.kind}:${row.target.id}:${index}`}
              className="border-t border-rule first:border-t-0"
            >
              <SinceItem row={row} now={home.now} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SinceItem({ row, now }: { row: SinceRow; now: number }) {
  const text = sinceRowText(row, productName, now);
  const target = text.target;
  const sentence =
    "href" in target ? (
      <a href={target.href} className="focus-ring rounded-sm hover:underline">
        {text.title}
      </a>
    ) : "folderId" in target ? (
      <button
        type="button"
        className="focus-ring rounded-sm text-start hover:underline"
        onClick={() => explorerActions.open(target.folderId)}
      >
        {text.title}
      </button>
    ) : (
      text.title
    );
  return (
    <div data-slot="home-since-row" className="flex min-w-0 gap-3 py-3">
      {row.actor ? (
        <span className="inline-flex shrink-0 self-start">
          <PersonButton
            person={{
              subjectId: row.actor.id,
              name: row.actor.displayName,
            }}
            place="other"
            line={text.detail}
          />
        </span>
      ) : (
        // No person to name: the product's own row stays a picture.
        <PersonFace subjectId={null} name={productName} />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <Text variant="caption" className="break-words">
          {sentence}
        </Text>
        <Text variant="meta" tone="muted">
          {text.detail}
        </Text>
      </div>
    </div>
  );
}
