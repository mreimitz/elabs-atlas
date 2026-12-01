/**
 * DG-489 step 8: Needs you, from the needs read (DG-488). A card with the count in a `Badge`,
 * one row per cause (two lines and its one action as a link, `needsRowText`). On a quiet day the
 * card keeps its place with a zero and no body; a failed read shows "–", says the inbox still
 * has everything and offers "Try again". Narrow: two rows and "N more in your inbox".
 * The starter-content row's action runs today's flow (`AddStarterContent`, lead decision d).
 */
import {
  AtSign,
  Bell,
  ClipboardCheck,
  FolderPlus,
  FolderX,
  LayoutTemplate,
  MessageSquareReply,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { Badge, Card, Heading, Text } from "@elabs-ai/components-ui";
import type { NeedsKind, NeedsRow } from "../guards";
import { AddStarterContent } from "../starter-content";
import { openInbox } from "../inbox-button";
import { useTimedLoader } from "../timed-loader";
import { HOME_PAGE_LABELS, needsRowText, needsShown } from "./page-model";
import { slotView } from "./slot-loader";
import type { HomeSlotProps } from "./home-context";
import { RowsSkeleton, SlotFailure, SlotLink } from "./slot-parts";

const NEEDS_ICONS: Record<NeedsKind, LucideIcon> = {
  mention: AtSign,
  reply: MessageSquareReply,
  "review-request": ClipboardCheck,
  "takeover-request": Bell,
  "project-application": UserPlus,
  "template-update": LayoutTemplate,
  "starter-content": FolderPlus,
  "orphaned-folders": FolderX,
};

const ACTION =
  "focus-ring self-start rounded-sm text-body font-medium text-primary-text hover:underline";

export function NeedsSlot({ home }: HomeSlotProps) {
  const view = slotView(useTimedLoader(home.slots.needs));
  const count =
    view.phase === "ready"
      ? String(view.value.total)
      : view.phase === "failed"
        ? HOME_PAGE_LABELS.needsUnknownCount
        : null;
  const shown =
    view.phase === "ready"
      ? needsShown(view.value.items, view.value.total, home.narrow)
      : null;
  return (
    <section aria-label={HOME_PAGE_LABELS.needsTitle} data-slot="home-needs">
      <Card className="min-w-0 gap-0 overflow-hidden p-0">
        <div className="flex items-center gap-2 px-4 py-3">
          <Heading level={2} size="subtitle">
            {HOME_PAGE_LABELS.needsTitle}
          </Heading>
          {count !== null ? (
            <Badge
              variant={view.phase === "failed" ? "secondary" : "default"}
              appearance={view.phase === "failed" ? undefined : "tint"}
              className="rounded-full tabular-nums"
              data-slot="home-needs-count"
            >
              {count}
            </Badge>
          ) : null}
        </div>
        {view.phase === "skeleton" ? (
          <div className="border-t border-rule">
            <RowsSkeleton count={2} />
          </div>
        ) : view.phase === "failed" ? (
          <SlotFailure
            className="border-t border-rule px-4 py-3"
            message={HOME_PAGE_LABELS.needsFailed}
            onRetry={() => void home.slots.needs.retry()}
          />
        ) : shown && shown.rows.length > 0 ? (
          <ul>
            {shown.rows.map((row) => (
              <li key={row.id} className="border-t border-rule">
                <NeedsItem row={row} />
              </li>
            ))}
            {shown.more > 0 ? (
              <li className="border-t border-rule px-4 py-3">
                <SlotLink
                  label={HOME_PAGE_LABELS.needsMore(shown.more)}
                  arrow={false}
                  onClick={openInbox}
                />
              </li>
            ) : null}
          </ul>
        ) : null}
      </Card>
    </section>
  );
}

function NeedsItem({ row }: { row: NeedsRow }) {
  const text = needsRowText(row);
  const Icon = NEEDS_ICONS[row.kind];
  return (
    <div data-slot="home-needs-row" className="flex min-w-0 gap-3 px-4 py-3">
      <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-surface-muted text-muted-foreground">
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Text className="font-medium">{text.title}</Text>
        {text.detail ? (
          <Text variant="caption" tone="muted" className="break-words">
            {text.detail}
          </Text>
        ) : null}
        {"starterContent" in text.action ? (
          <AddStarterContent label={text.action.label} />
        ) : (
          <a href={text.action.href} className={ACTION}>
            {text.action.label}
          </a>
        )}
      </div>
    </div>
  );
}
