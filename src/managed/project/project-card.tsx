/**
 * DG-261: the project card as drawn (RS-23 board chapter 02): logo or the type's icon on its
 * tint, name, type, a two-line summary, three tags and "+n", the owner's avatar with the
 * people count, followers, product icons, the last release, a cover band from
 * `coverDocumentId` and a Draft ribbon on a Personal draft. One component for the board, the
 * Explorer grid and the `::project` card: `embed` drops the hover action and the drag.
 *
 * The name is a stretched link to the Project page (a draft's is its Personal page: the same
 * document route), so the whole card opens it and the keyboard reaches it as one link. In the
 * Explorer grid (`linked={false}`, owner 2026-10-27) the name is plain text: the grid cell around
 * the card selects on a click and opens on a double-click or Enter, as every tile does.
 */
import type { DragEvent, ReactNode } from "react";
import {
  AppWindow,
  BookOpen,
  FlaskConical,
  Presentation,
  Puzzle,
  Server,
  Shapes,
  type LucideIcon,
} from "lucide-react";
import { AvatarGroup, Card, Heading, cn } from "@elabs-ai/components-ui";
import { toHash } from "../../routes/use-hash";
import type { ProjectType } from "../guards";
import { PersonAvatar } from "../person-avatar";
import { useDocumentPicture } from "../profile/profile-picture";
import {
  PROJECT_STAGE_LABELS,
  PROJECT_TYPE_LABELS,
} from "./project-descriptor";
import type { ProjectCard } from "./project-guards";
import { peopleCount, releaseAge, shownTags } from "./project-board-model";

export const PROJECT_CARD_LABELS = {
  draft: "Draft",
  open: "Open",
  people: (n: number) => (n === 1 ? "1 person" : `${n} people`),
  followers: (n: number) => (n === 1 ? "1 follower" : `${n} followers`),
  morePeople: "People on this project",
  moreTags: (n: number) => `${n} more ${n === 1 ? "tag" : "tags"}`,
  products: "Products",
  release: (version: string) => `Last release ${version}`,
  stage: (stage: string) => `Stage: ${stage}`,
} as const;

/** The type's default logo and its tint (owner concept: software green, extension teal, …). */
export const PROJECT_TYPE_LOOK: Readonly<
  Record<ProjectType, { Icon: LucideIcon; tint: string }>
> = Object.freeze({
  software: { Icon: AppWindow, tint: "bg-success/15 text-success-text" },
  extension: { Icon: Puzzle, tint: "bg-info/15 text-info-text" },
  "mcp-server": { Icon: Server, tint: "bg-primary/15 text-primary-text" },
  demo: { Icon: Presentation, tint: "bg-secondary text-secondary-foreground" },
  story: { Icon: BookOpen, tint: "bg-warning/15 text-warning-text" },
  research: { Icon: FlaskConical, tint: "bg-muted text-muted-foreground" },
  other: { Icon: Shapes, tint: "bg-muted text-muted-foreground" },
});

/** The page a card opens: the project file's document route (Public page or Personal draft). */
export function projectCardHref(card: Pick<ProjectCard, "documentId">): string {
  return toHash({ kind: "managed", view: "document", id: card.documentId });
}

export interface ProjectCardViewProps {
  card: ProjectCard;
  /** Inside a document or the Explorer grid: no hover action and no drag. */
  embed?: boolean;
  /**
   * The name is a stretched link to the project's page (default). `false` in the Explorer grid:
   * the cell around the card takes the click, the keyboard and the open gesture itself.
   */
  linked?: boolean;
  /** Heading level in the surrounding outline (the board's columns are h2). */
  level?: 2 | 3 | 4;
  /** The board's drag wiring for a card that lifts (`stage-drop.ts`); ignored with `embed`. */
  drag?: {
    onDragStart(event: DragEvent<HTMLElement>): void;
    onDragEnd(): void;
  };
  /** Being dragged right now (the drawn lift). */
  lifted?: boolean;
  /** A stage move for this card is in flight. */
  busy?: boolean;
  /** Extra controls above the stretched link (the phone's stage menu, a grid tile's "…" menu). */
  actions?: ReactNode;
  /** DG-262: Follow / Following, beside the hover's Open (`CardFollow`); also with `embed`. */
  follow?: ReactNode;
  /** Days are counted from here (tests and stories pin it). */
  now?: Date;
  className?: string;
}

function Logo({ card }: { card: ProjectCard }) {
  const src = useDocumentPicture(card.iconDocumentId);
  const look = PROJECT_TYPE_LOOK[card.type];
  return (
    <span
      aria-hidden="true"
      data-slot="project-logo"
      className={cn(
        "grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-border",
        src ? "bg-card" : look.tint,
        card.coverDocumentId && "-mt-7 shadow-sm",
      )}
    >
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className="size-full object-contain"
        />
      ) : (
        <look.Icon className="size-5" />
      )}
    </span>
  );
}

function Cover({ documentId }: { documentId: string }) {
  const src = useDocumentPicture(documentId);
  return (
    <div
      aria-hidden="true"
      data-slot="project-cover"
      className="h-18 overflow-hidden border-b border-border bg-surface-muted"
    >
      {src ? (
        <img
          src={src}
          alt=""
          draggable={false}
          className="size-full object-cover"
        />
      ) : null}
    </div>
  );
}

function ProductMark({
  product,
}: {
  product: ProjectCard["products"][number];
}) {
  const src = useDocumentPicture(product.iconDocumentId);
  return (
    <li
      title={product.name}
      className="grid size-4 place-items-center overflow-hidden rounded-sm bg-muted text-muted-foreground"
    >
      {src ? (
        <img
          src={src}
          alt={product.name}
          draggable={false}
          className="size-full object-contain"
        />
      ) : (
        <span className="text-eyebrow font-semibold leading-none">
          <span aria-hidden="true">
            {product.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="sr-only">{product.name}</span>
        </span>
      )}
    </li>
  );
}

export function ProjectCardView({
  card,
  embed = false,
  linked = true,
  level = 3,
  drag,
  lifted = false,
  busy = false,
  actions,
  follow,
  now,
  className,
}: ProjectCardViewProps) {
  const look = PROJECT_TYPE_LOOK[card.type];
  const { tags, more } = shownTags(card.tags);
  const people = peopleCount(card);
  const draggable = !embed && drag !== undefined;
  return (
    <Card
      data-slot="project-card"
      data-project-card={card.documentId}
      data-project-stage={card.stage}
      data-draft={card.draft || undefined}
      data-lifted={lifted || undefined}
      aria-busy={busy || undefined}
      draggable={draggable || undefined}
      onDragStart={draggable ? drag.onDragStart : undefined}
      onDragEnd={draggable ? drag.onDragEnd : undefined}
      className={cn(
        "group/project relative flex min-w-0 flex-col overflow-hidden rounded-xl p-0",
        draggable && "cursor-grab active:cursor-grabbing",
        lifted && "outline-2 outline-primary",
        busy && "opacity-60",
        className,
      )}
    >
      {card.coverDocumentId ? (
        <Cover documentId={card.coverDocumentId} />
      ) : null}
      {card.draft ? (
        <span
          data-slot="project-draft-ribbon"
          className="pointer-events-none absolute top-2.5 -right-7 z-10 rotate-45 bg-warning px-8 py-0.5 text-eyebrow font-bold tracking-widest text-warning-foreground uppercase"
        >
          {PROJECT_CARD_LABELS.draft}
        </span>
      ) : null}
      {!embed || follow ? (
        <div
          className={cn(
            "pointer-events-none absolute top-2 z-20 flex items-center gap-1.5",
            card.draft ? "right-12" : "right-2",
          )}
        >
          {follow}
          {!embed ? (
            <span
              aria-hidden="true"
              data-slot="project-card-open"
              className="rounded-md border border-border bg-card px-2 py-0.5 text-meta font-semibold text-muted-foreground opacity-0 group-focus-within/project:opacity-100 group-hover/project:opacity-100 motion-safe:transition-opacity"
            >
              {PROJECT_CARD_LABELS.open}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-col px-3 pt-2.5 pb-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo card={card} />
          <div className="flex min-w-0 flex-col">
            <Heading
              level={level}
              size="subtitle"
              className="truncate text-body font-semibold leading-tight"
            >
              {linked ? (
                <a
                  href={projectCardHref(card)}
                  draggable={false}
                  className="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:focus-ring-static"
                >
                  {card.name}
                </a>
              ) : (
                card.name
              )}
            </Heading>
            <span className="mt-0.5 flex items-center gap-1 text-meta text-muted-foreground">
              <look.Icon aria-hidden="true" className="size-3" />
              {PROJECT_TYPE_LABELS[card.type]}
              <span className="sr-only">
                , {PROJECT_CARD_LABELS.stage(PROJECT_STAGE_LABELS[card.stage])}
                {card.draft ? `, ${PROJECT_CARD_LABELS.draft}` : ""}
              </span>
            </span>
          </div>
        </div>
        {card.summary ? (
          <p className="mt-2 line-clamp-2 text-caption text-muted-foreground">
            {card.summary}
          </p>
        ) : null}
        {tags.length > 0 ? (
          <ul className="mt-2 flex flex-wrap gap-1" data-slot="project-tags">
            {tags.map((tag) => (
              <li
                key={tag}
                className="rounded-sm bg-muted px-1.5 py-px text-meta text-muted-foreground"
              >
                {tag}
              </li>
            ))}
            {more > 0 ? (
              <li
                className="rounded-sm bg-muted px-1.5 py-px text-meta text-muted-foreground"
                title={card.tags.slice(3).join(", ")}
              >
                <span aria-hidden="true">+{more}</span>
                <span className="sr-only">
                  {PROJECT_CARD_LABELS.moreTags(more)}
                </span>
              </li>
            ) : null}
          </ul>
        ) : null}
        <div className="mt-2.5 flex min-w-0 items-center gap-2 border-t border-border pt-2 text-meta text-muted-foreground">
          {card.owner ? (
            <AvatarGroup
              max={1}
              total={people}
              aria-label={PROJECT_CARD_LABELS.morePeople}
              className="shrink-0 *:-me-1 *:size-6 *:ring-2 *:ring-card"
            >
              <PersonAvatar
                subjectId={card.owner.id}
                name={card.owner.displayName}
              />
            </AvatarGroup>
          ) : null}
          <span className="min-w-0 truncate">
            {PROJECT_CARD_LABELS.people(people)}
            {card.followerCount > 0
              ? ` · ${PROJECT_CARD_LABELS.followers(card.followerCount)}`
              : ""}
          </span>
          {card.lastRelease ? (
            <span
              data-slot="project-release"
              className="ms-auto shrink-0"
              title={card.lastRelease.date}
            >
              <span className="sr-only">
                {PROJECT_CARD_LABELS.release(card.lastRelease.version)}
              </span>
              <span aria-hidden="true">
                <b className="font-semibold text-foreground">
                  {card.lastRelease.version}
                </b>
                {` · ${releaseAge(card.lastRelease.date, now)}`}
              </span>
            </span>
          ) : null}
          {card.products.length > 0 ? (
            <ul
              aria-label={PROJECT_CARD_LABELS.products}
              data-slot="project-products"
              className={cn(
                "flex shrink-0 gap-0.5",
                !card.lastRelease && "ms-auto",
              )}
            >
              {card.products.slice(0, 3).map((product) => (
                <ProductMark key={product.documentId} product={product} />
              ))}
            </ul>
          ) : null}
          {actions ? (
            <span className="relative z-20 shrink-0">{actions}</span>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
