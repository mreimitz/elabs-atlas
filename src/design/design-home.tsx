/**
 * DG-603: Design home (`#m/design`), one card per design system. A system holds the colours,
 * type, logos, artwork, slide and document designs every story, document and diagram is drawn
 * with (RS-50). The right column keeps what waits for review and who owns the designs.
 *
 * Controls follow the controls rule: one lime primary ("New design system", the existing new
 * theme start), icon buttons named by their tooltip for the rest.
 */
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Heading,
  IconButton,
  LoadingState,
  Text,
} from "@elabs-ai/components-ui";
import { Download, LayoutGrid, List, MoreHorizontal, Plus } from "lucide-react";
import { useState } from "react";
import { PersonFace } from "../managed/person-face";
import { FaceStack } from "../managed/person-face-stack";
import { PersonButton } from "../managed/person-card";
import { WithTooltip } from "../shell/with-tooltip";
import { useDesignData } from "./design-data";
import {
  DesignBar,
  designOwnerLine,
  PartError,
  PersonLine,
  useDesignView,
} from "./design-shared";
import { downloadFile, jsonBody } from "./design-system-download";
import { HealthIcon } from "./design-health-list";
import {
  homeHealth,
  systemCard,
  systemSections,
  unfiledSummary,
  type SystemCard,
  type SystemRow,
} from "./design-system-model";

/** DG-665: the card's line on a design system's owner. */
const OWNER_LINE = "Owner";

/** Owners as overlapping faces, then how many. */
export function OwnerFaces({
  owners,
  label,
  cards = false,
}: {
  owners: readonly { id: string; name: string }[];
  label: string | null;
  /** DG-665: each face opens its card; not inside a card that opens as a whole. */
  cards?: boolean;
}) {
  if (owners.length === 0) return null;
  return (
    <span className="inline-flex items-center gap-2" data-system-owners="">
      <span className="relative flex items-center gap-1">
        {owners
          .slice(0, 3)
          .map((owner) =>
            cards ? (
              <PersonButton
                key={owner.id}
                person={{ subjectId: owner.id, name: owner.name }}
                place="owner"
                line={OWNER_LINE}
              />
            ) : (
              <PersonFace
                key={owner.id}
                subjectId={owner.id}
                name={owner.name}
                standalone
              />
            ),
          )}
        {owners.length > 3 ? (
          // The owners without a face, for assistive technology.
          <span className="sr-only">
            {owners
              .slice(3)
              .map((owner) => owner.name)
              .join(", ")}
          </span>
        ) : null}
        {cards ? (
          // A layer over the faces would take the pointer from them: the rest are a count.
          // A label already says how many there are.
          owners.length > 3 && !label ? (
            <span
              aria-hidden="true"
              data-system-owner-more=""
              title={owners
                .slice(3)
                .map((owner) => owner.name)
                .join(", ")}
            >
              +{owners.length - 3}
            </span>
          ) : null
        ) : (
          // Every name for a pointer. The faces say them to assistive technology, once.
          <span
            aria-hidden="true"
            data-system-owner-names=""
            title={owners.map((owner) => owner.name).join(", ")}
            className="absolute inset-0 z-[2]"
          />
        )}
      </span>
      {label ? (
        <span
          className="text-caption text-muted-foreground"
          title={owners.map((owner) => owner.name).join(", ")}
        >
          {label}
        </span>
      ) : null}
    </span>
  );
}

function Board({ card }: { card: SystemCard }) {
  return (
    <div
      className="flex min-h-36 flex-col justify-between gap-3 bg-muted/50 p-4"
      data-system-board=""
    >
      <div className="flex items-end gap-3">
        <span
          aria-hidden="true"
          className="text-title leading-none text-foreground"
          style={card.font ? { fontFamily: `"${card.font}", sans-serif` } : {}}
        >
          Aa
        </span>
        {card.font ? (
          <span className="text-caption text-muted-foreground">
            {card.font}
          </span>
        ) : null}
      </div>
      <div
        className="flex h-10 gap-0 overflow-hidden rounded-sm"
        aria-hidden="true"
      >
        {card.swatches.map((swatch) => (
          <span
            key={swatch.role}
            className="h-full min-w-0 flex-1 border-y border-border first:border-s last:border-e"
            style={{ backgroundColor: swatch.colour }}
          />
        ))}
      </div>
      <Text className="text-caption text-muted-foreground">{card.counts}</Text>
    </div>
  );
}

export function SystemCardView({ card }: { card: SystemCard }) {
  return (
    <Card
      className="relative h-full gap-0 overflow-hidden py-0"
      data-design-system={card.id}
    >
      <Board card={card} />
      <div className="flex flex-col gap-2 p-4">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 truncate text-subtitle">
            <a
              href={card.href}
              data-open={`system-${card.id}`}
              className="focus-ring rounded-sm after:absolute after:inset-0"
              data-design-system-link=""
            >
              {card.label}
            </a>
          </h2>
          <Badge variant="secondary">{card.chip}</Badge>
          {card.isDefault ? (
            <Badge variant="secondary">Default for new work</Badge>
          ) : null}
          <div className="relative z-10 ms-auto">
            <DropdownMenu>
              <WithTooltip label={`More about ${card.label}`}>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-sm">
                    <MoreHorizontal aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
              </WithTooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <a href={card.href}>Open</a>
                </DropdownMenuItem>
                <DropdownMenuItem asChild>
                  <a href={`${card.href}/usage`}>Usage and export</a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-muted-foreground">
          <OwnerFaces owners={card.owners} label={card.ownersLabel} />
          <span>{card.usage}</span>
          {card.note ? <span>{card.note}</span> : null}
          {card.lastPublished ? (
            <span className="inline-flex items-center gap-1.5">
              {/* The words beside it are a date, so the face says who. */}
              <FaceStack
                size="xs"
                label="Published by"
                people={[
                  {
                    subjectId: card.lastPublished.id,
                    name: card.lastPublished.name,
                  },
                ]}
              />
              {card.lastPublished.label}
            </span>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

const LIST_LABELS = {
  official: "Official",
  inFolders: "In folders",
  name: "Name",
  livesIn: "Lives in",
  usedBy: "Used by",
  owner: "Owner",
  more: "More",
  workspaceDefault: "Workspace default",
  cards: "Cards",
  list: "List",
  none: "No design systems in folders yet",
} as const;

function RowMenu({ row }: { row: SystemRow }) {
  return (
    <DropdownMenu>
      <WithTooltip label={`${LIST_LABELS.more}: ${row.label}`}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm">
            <MoreHorizontal aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
      </WithTooltip>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <a href={row.href}>Open</a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href={`${row.href}/usage`}>Usage and export</a>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One section of the list view: a table with a caption naming it. */
function SystemTable({
  heading,
  rows,
  empty,
}: {
  heading: string;
  rows: SystemRow[];
  empty?: string;
}) {
  return (
    <section className="flex flex-col gap-2" data-section={heading}>
      <h2 className="text-subtitle">{heading}</h2>
      {rows.length === 0 ? (
        <Text className="text-caption text-muted-foreground">{empty}</Text>
      ) : (
        <table className="w-full text-start text-body" data-list="systems">
          <thead className="text-caption text-muted-foreground">
            <tr>
              <th scope="col" className="py-1 text-start font-normal">
                {LIST_LABELS.name}
              </th>
              <th scope="col" className="py-1 text-start font-normal">
                {LIST_LABELS.livesIn}
              </th>
              <th scope="col" className="py-1 text-start font-normal">
                {LIST_LABELS.usedBy}
              </th>
              <th scope="col" className="py-1 text-start font-normal">
                {LIST_LABELS.owner}
              </th>
              <th scope="col" className="w-10 py-1">
                <span className="sr-only">{LIST_LABELS.more}</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr key={row.id} data-design-system={row.id}>
                <td className="py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <a
                      href={row.href}
                      className="focus-ring truncate rounded-sm"
                      data-open={`system-${row.id}`}
                    >
                      {row.label}
                    </a>
                    {row.isDefault ? (
                      <Badge variant="secondary">
                        {LIST_LABELS.workspaceDefault}
                      </Badge>
                    ) : null}
                  </span>
                </td>
                <td className="py-2 text-muted-foreground">{row.livesIn}</td>
                <td className="py-2 text-muted-foreground">{row.usage}</td>
                <td className="py-2">
                  <OwnerFaces owners={row.owners} label={null} cards />
                </td>
                <td className="py-2">
                  <RowMenu row={row} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function WaitingPanel() {
  const data = useDesignData();
  const { canEdit, state, navigate } = useDesignView();
  const reviews = canEdit && state !== "restricted" && state !== "readonly";
  const proposals = data.proposals;
  return (
    <Card className="gap-2 p-4" data-panel="waiting-for-review">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-subtitle">Waiting for review</h2>
        {proposals.length > 0 ? (
          <Badge variant="secondary">{proposals.length}</Badge>
        ) : null}
      </div>
      {data.proposalsFailed ? (
        <PartError
          title="The proposals did not load"
          description="Atlas could not reach the design store. The rest of the Design area is up to date."
          onRetry={data.retryProposals}
        />
      ) : proposals.length === 0 ? (
        <p className="text-caption text-muted-foreground">
          Nothing waits for review.
        </p>
      ) : (
        <ul
          className="flex flex-col divide-y divide-border"
          data-list="proposals"
        >
          {proposals.map((proposal) => (
            <li key={proposal.id} className="py-2">
              <button
                type="button"
                className="focus-ring flex w-full min-w-0 items-start gap-3 rounded-sm text-start"
                data-review-proposal={proposal.id}
                aria-label={`${reviews ? "Review" : "View"} ${proposal.subject}`}
                onClick={() =>
                  data.reviewProposal
                    ? data.reviewProposal(proposal.id)
                    : navigate({ surface: "overview" })
                }
              >
                <span className="mt-0.5 inline-flex shrink-0">
                  <PersonFace
                    subjectId={proposal.by.id}
                    name={proposal.by.name}
                    size="md"
                  />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-body text-foreground">
                    {proposal.subject}
                    {proposal.version ? ` ${proposal.version}` : ""}
                    {proposal.summary ? ` · ${proposal.summary}` : ""}
                  </span>
                  <span className="truncate text-caption text-muted-foreground">
                    {proposal.by.name} · {proposal.when}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function OwnersPanel() {
  const { owners } = useDesignData();
  return (
    <Card className="gap-2 p-4" data-panel="design-owners">
      <h2 className="text-subtitle">Design owners</h2>
      {owners.length === 0 ? (
        <p
          className="text-caption text-muted-foreground"
          data-design-owners-none=""
        >
          No one is named yet. Administrators change and publish every design.
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {owners.map(({ person, scope }) => (
            <li key={person.id} className="flex flex-col gap-0.5 py-2">
              <PersonLine
                person={person}
                place="owner"
                line={designOwnerLine(scope)}
              />
              <span className="ps-8 text-caption text-muted-foreground">
                {scope}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function DesignHome() {
  const data = useDesignData();
  const { state, retry, phone } = useDesignView();
  const reading = state === "loading" || data.systemsState === "loading";
  const failed = state === "error" || data.systemsState === "error";
  const cards = (data.systems ?? []).map((system) => systemCard(system));
  const canStart = data.startNewSystem && !phone;
  const unfiled = unfiledSummary(data.entryIds, data.packages ?? []);
  const [view, setView] = useState<"cards" | "list">("cards");
  const sections = systemSections(data.systems ?? []);
  const health = homeHealth(data.systemsHealth);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-surface="overview">
      <DesignBar trail={[{ label: "Design" }]} />
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:p-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex max-w-prose flex-col gap-1">
            <Heading level={1} className="text-title">
              Design
            </Heading>
            <Text className="text-muted-foreground">
              Each design system holds the colours, type, logos, artwork, slide
              and document designs every story, document and diagram is drawn
              with.
            </Text>
          </div>
          <div className="flex items-center gap-2">
            <IconButton
              label={view === "cards" ? LIST_LABELS.list : LIST_LABELS.cards}
              icon={view === "cards" ? <List /> : <LayoutGrid />}
              variant="ghost"
              size="icon-sm"
              data-design-view={view}
              disabled={reading || failed}
              onClick={() => setView(view === "cards" ? "list" : "cards")}
            />
            <IconButton
              label="Download design systems"
              icon={<Download />}
              variant="ghost"
              size="icon-sm"
              disabled={reading || failed}
              onClick={() =>
                downloadFile(
                  "design-systems.json",
                  jsonBody({ systems: data.systems ?? [] }),
                  "application/json",
                )
              }
            />
            {canStart ? (
              <Button
                data-create-theme=""
                onClick={() => data.startNewSystem?.()}
              >
                <Plus aria-hidden="true" />
                New design system
              </Button>
            ) : null}
          </div>
        </header>
        {reading ? (
          <div className="flex flex-1 flex-col" data-home-loading="">
            <LoadingState label="Reading the design systems" />
          </div>
        ) : failed ? (
          <ErrorState
            title="The design systems did not load"
            description="Atlas could not read them. Try again in a moment."
            actions={
              <Button
                variant="secondary"
                onClick={() => {
                  retry();
                  data.retrySystems?.();
                }}
              >
                Try again
              </Button>
            }
          />
        ) : (
          <>
            {health.length > 0 ? (
              <ul className="flex flex-col gap-2" data-home-health="">
                {health.map((item) => (
                  <li
                    key={item.id}
                    data-health-item={item.id}
                    data-status={item.status}
                    className="flex items-start gap-2 text-body"
                  >
                    <HealthIcon status={item.status} />
                    <span className="min-w-0 flex-1">{item.text}</span>
                    {item.action ? (
                      <a
                        href={item.action.href}
                        className="focus-ring shrink-0 rounded-sm text-caption underline"
                      >
                        {item.action.label}
                      </a>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="flex min-w-0 flex-col gap-4">
                {cards.length > 0 && view === "list" ? (
                  <div className="flex flex-col gap-6" data-systems-list="">
                    <SystemTable
                      heading={LIST_LABELS.official}
                      rows={sections.official}
                    />
                    <SystemTable
                      heading={LIST_LABELS.inFolders}
                      rows={sections.inFolders}
                      empty={LIST_LABELS.none}
                    />
                  </div>
                ) : cards.length === 0 ? (
                  <EmptyState
                    title="No design systems yet"
                    description="Stories, documents and diagrams use the built-in look until a design system is published."
                  />
                ) : (
                  <ul
                    className="grid grid-cols-1 content-start gap-4 xl:grid-cols-2"
                    aria-label="Design systems"
                    data-section-cards=""
                  >
                    {cards.map((card) => (
                      <li key={card.id} className="min-w-0">
                        <SystemCardView card={card} />
                      </li>
                    ))}
                  </ul>
                )}
                {unfiled.count > 0 ? (
                  <p
                    className="text-caption text-muted-foreground"
                    data-unfiled=""
                  >
                    <a
                      href={`#m/design/unfiled/${unfiled.page}`}
                      className="focus-ring rounded-sm underline"
                    >
                      {unfiled.count === 1
                        ? "1 design not in a design system"
                        : `${unfiled.count} designs not in a design system`}
                    </a>
                  </p>
                ) : null}
              </div>
              <div className="flex flex-col gap-4" data-overview-panels="">
                <WaitingPanel />
                <OwnersPanel />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
