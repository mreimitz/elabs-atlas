/**
 * DG-326 (RS-27 concept 4.2): the Impact report tab of a design proposal in Reviews: what the
 * version would change, how many follow it, the contrast pairs it takes below their threshold,
 * what a major leaves on the old version, and samples drawn under both versions in both schemes.
 *
 * A sample draws with its own look, never the app's tokens: a look arrives as the content-root
 * custom properties of each scheme, set on the sample's own element. The text of a sample's
 * picture therefore follows that look in either app scheme.
 */
import { useMemo, type CSSProperties, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  StatePanel,
  Text,
} from "@elabs-ai/components-ui";
import {
  MEMBER_WORDS,
  memberVersions,
  packageLabel,
} from "../design/design-model";
import { documentLookOf, storyModelOf } from "../design/design-source";
import { DocumentThumbnail } from "../design/document-look";
import { StoryCover } from "../design/story-design-editor";
import {
  FollowerThumbnail,
  PageThumbnail,
  SAMPLE_ROLES_READ,
  SlideThumbnail,
} from "../design/theme-preview";
import type {
  DesignImpact,
  DesignImpactGroupName,
  DesignImpactSample,
  DesignImpactSide,
} from "../managed/guards";
import { toHash } from "../routes/use-hash";
import { DesignFollowerRow } from "./design-follower-row";
import {
  DESIGN_IMPACT_LABELS as LABELS,
  contrastDropWords,
  followerRoute,
  goesPastCurrent,
  impactGroupTotal,
  impactGroups,
  impactHasFollowers,
  impactHeadline,
  impactMeaning,
  impactTileLabel,
  impactTileNote,
  impactTileValue,
  isCapped,
  lookVariables,
  majorOf,
  stayingTotal,
  stepLabel,
} from "./design-impact-model";
import { DesignImpactSkeleton } from "./design-impact-skeleton";
import { ReviewTiles } from "./review-tiles";
import type { DesignImpactLoad } from "./use-design-impact";
import { schemeAttributes } from "../themes/app-theme";

type Scheme = "light" | "dark";
const SCHEMES: readonly Scheme[] = ["light", "dark"];

/** Each look's custom properties, by look id and scheme. */
type LookTable = ReadonlyMap<string, Record<Scheme, Record<string, string>>>;

/** The roles a sample's stand-in reads; null when it draws its own layout from the whole look. */
function rolesRead(
  group: DesignImpactGroupName,
  sample: DesignImpactSample,
  impact: Pick<DesignImpact, "kind" | "manifests">,
): readonly string[] | null {
  if (group === "stories" && impact.kind === "story-template") return null;
  if (group === "documents" && impact.kind === "document-design") return null;
  if (group === "diagrams") return SAMPLE_ROLES_READ.diagram;
  if (group === "illustrations") return SAMPLE_ROLES_READ.illustration;
  return group === "documents" || sample.kind === "document-design"
    ? SAMPLE_ROLES_READ.page
    : SAMPLE_ROLES_READ.slide;
}

/** Whether a look's two schemes would draw this sample alike. A missing look draws no picture. */
function drawsAlike(
  look: string | null,
  looks: LookTable,
  roles: readonly string[] | null,
): boolean {
  const both = look ? looks.get(look) : undefined;
  if (!both) return true;
  if (roles)
    return roles.every(
      (role) =>
        both.light[`--atlas-brand-${role}`] ===
        both.dark[`--atlas-brand-${role}`],
    );
  const keys = new Set([...Object.keys(both.light), ...Object.keys(both.dark)]);
  return [...keys].every((key) => both.light[key] === both.dark[key]);
}

/** One scheme's miniature of one side of a sample, by what kind of work it is. */
function Miniature({
  group,
  sample,
  variables,
  manifest,
  impact,
}: {
  group: DesignImpactGroupName;
  sample: DesignImpactSample;
  variables: Record<string, string>;
  manifest: Record<string, unknown> | null;
  impact: Pick<DesignImpact, "kind">;
}) {
  // A story design or a document design draws its own layout; a theme draws the sample of each.
  if (group === "stories" && impact.kind === "story-template" && manifest)
    return (
      <StoryCover
        model={storyModelOf(manifest)}
        variables={variables}
        label={sample.title}
      />
    );
  if (group === "documents" && impact.kind === "document-design" && manifest)
    return (
      <DocumentThumbnail
        look={documentLookOf(manifest)}
        variables={variables}
      />
    );
  if (group === "diagrams" || group === "illustrations")
    return (
      <FollowerThumbnail
        sample={group === "diagrams" ? "diagram" : "illustration"}
        variables={variables}
        className="absolute inset-0"
      />
    );
  if (group === "documents" || sample.kind === "document-design")
    return <PageThumbnail variables={variables} className="absolute inset-0" />;
  return (
    <SlideThumbnail
      variables={variables}
      label={sample.title}
      className="absolute inset-0"
    />
  );
}

/** One picture: one side of one sample in one scheme, or a plain placeholder without a look. */
function SamplePicture({
  group,
  sample,
  side,
  sideName,
  scheme,
  schemeWord,
  looks,
  manifest,
  impact,
}: {
  group: DesignImpactGroupName;
  sample: DesignImpactSample;
  side: DesignImpactSide;
  sideName: string;
  scheme: Scheme;
  /** What the row says it draws: a scheme, or both when they draw alike. */
  schemeWord: string;
  looks: LookTable;
  manifest: Record<string, unknown> | null;
  impact: Pick<DesignImpact, "kind">;
}) {
  const variables = side.look ? looks.get(side.look)?.[scheme] : undefined;
  const label = LABELS.picture(
    sample.title,
    sideName,
    side.version,
    schemeWord,
  );
  if (!variables)
    return (
      <div
        data-slot="design-impact-picture"
        data-side={sideName}
        data-scheme={scheme}
        data-look="none"
        className="flex aspect-video min-w-0 items-center justify-center rounded-sm border border-dashed border-border px-1 text-center"
      >
        <Text as="span" variant="meta" tone="muted">
          {side.version ? LABELS.noLook : LABELS.firstVersion}
        </Text>
      </div>
    );
  return (
    <figure
      role="img"
      aria-label={label}
      title={label}
      data-slot="design-impact-picture"
      data-side={sideName}
      data-scheme={scheme}
      {...schemeAttributes(scheme === "dark" ? "dark" : "light")}
      data-look={side.look ?? undefined}
      className="relative m-0 aspect-video min-w-0 overflow-hidden rounded-sm border border-border"
      style={
        {
          ...variables,
          fontFamily: "var(--atlas-brand-fonts-body, inherit)",
        } as CSSProperties
      }
    >
      <Miniature
        group={group}
        sample={sample}
        variables={variables}
        manifest={manifest}
        impact={impact}
      />
    </figure>
  );
}

/** A sample's title, what happens to it and its way in: all a card draws once the picture is shown. */
function SampleHeading({
  sample,
  impact,
}: {
  sample: DesignImpactSample;
  impact: DesignImpact;
}) {
  const title = sample.title || LABELS.untitled;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 flex-1 truncate font-medium" title={title}>
        {title}
      </span>
      <Badge variant="secondary" className="shrink-0">
        {sample.outcome === "stays"
          ? LABELS.stays(sample.current.version)
          : LABELS.follows(sample.proposed.version ?? impact.proposedVersion)}
      </Badge>
      <Button asChild variant="ghost" size="sm" className="shrink-0">
        <a
          href={toHash(followerRoute(sample.kind, sample.documentId))}
          aria-label={LABELS.openItem(title)}
        >
          {LABELS.open}
        </a>
      </Button>
    </div>
  );
}

/** A sample that looks like one already drawn above it in its group: the same picture, once. */
function SampleRow({
  sample,
  impact,
}: {
  sample: DesignImpactSample;
  impact: DesignImpact;
}) {
  return (
    <li
      data-slot="design-impact-sample"
      data-compact="true"
      data-outcome={sample.outcome}
      data-document={sample.documentId}
      className="min-w-0 rounded-md border border-border px-3 py-1.5"
    >
      <SampleHeading sample={sample} impact={impact} />
    </li>
  );
}

/** One sample's card: its name, what happens to it, and the pictures under both versions. */
function SampleCard({
  group,
  sample,
  looks,
  impact,
}: {
  group: DesignImpactGroupName;
  sample: DesignImpactSample;
  looks: LookTable;
  impact: DesignImpact;
}) {
  const named = { ...sample, title: sample.title || LABELS.untitled };
  const stays = sample.outcome === "stays";
  const unchanged = sample.current.look === sample.proposed.look;
  // A sample that stays is drawn as if it moved, so its Proposed column names where it would go.
  const proposedVersion = stays
    ? impact.proposedVersion
    : (sample.proposed.version ?? impact.proposedVersion);
  const roles = rolesRead(group, sample, impact);
  const alike =
    drawsAlike(sample.current.look, looks, roles) &&
    drawsAlike(sample.proposed.look, looks, roles);
  const rows: readonly { scheme: Scheme; word: string }[] = alike
    ? [{ scheme: "light", word: LABELS.bothSchemes }]
    : SCHEMES.map((scheme) => ({ scheme, word: LABELS[scheme] }));
  const columns = [
    {
      name: LABELS.current,
      side: sample.current,
      manifest: impact.manifests?.current ?? null,
    },
    {
      name: LABELS.proposed,
      side: { ...sample.proposed, version: proposedVersion },
      manifest: impact.manifests?.proposed ?? null,
    },
  ];
  return (
    <li
      data-slot="design-impact-sample"
      data-outcome={sample.outcome}
      data-document={sample.documentId}
      className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3"
    >
      <SampleHeading sample={sample} impact={impact} />
      <div className="grid min-w-0 grid-cols-[3.25rem_minmax(0,1fr)_minmax(0,1fr)] items-center gap-x-2 gap-y-1.5">
        <span aria-hidden="true" />
        {columns.map((column) => (
          <span
            key={column.name}
            className="truncate text-meta font-medium"
            title={`${column.name} ${column.side.version ?? ""}`.trim()}
          >
            {column.name}
            {column.side.version ? (
              <span className="font-normal text-muted-foreground tabular-nums">
                {` ${column.side.version}`}
              </span>
            ) : null}
          </span>
        ))}
        {rows.map(({ scheme, word }) => (
          <div key={scheme} className="contents">
            <Text as="span" variant="meta" tone="muted">
              {word}
            </Text>
            {columns.map((column) => (
              <SamplePicture
                key={column.name}
                group={group}
                sample={named}
                side={column.side}
                sideName={column.name}
                scheme={scheme}
                schemeWord={word}
                looks={looks}
                manifest={column.manifest}
                impact={impact}
              />
            ))}
          </div>
        ))}
      </div>
      {stays ? (
        <Text variant="meta" tone="muted">
          {LABELS.staysNote(impact.proposedVersion, sample.current.version)}
        </Text>
      ) : unchanged && impact.kind === "theme" ? (
        <Text variant="meta" tone="muted">
          {LABELS.noChange}
        </Text>
      ) : null}
    </li>
  );
}

function ReportSection({
  title,
  children,
  slot,
  aside,
  heading: Title = "h3",
}: {
  title: string;
  slot: string;
  heading?: "h3" | "h4";
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section data-slot={slot} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <Title className="text-meta font-medium">{title}</Title>
        {aside}
      </div>
      {children}
    </section>
  );
}

function ContrastSection({ impact }: { impact: DesignImpact }) {
  if (
    impact.kind !== "theme" &&
    !impact.members.some((member) => member.kind === "theme")
  )
    return null;
  const drops = impact.contrastDrops;
  return (
    <ReportSection title={LABELS.contrastTitle} slot="design-impact-contrast">
      {drops.length === 0 ? (
        <div
          data-contrast="pass"
          className="flex items-center gap-2 text-meta text-muted-foreground"
        >
          <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
          {LABELS.contrastNone}
        </div>
      ) : (
        <>
          <div
            data-contrast="fail"
            className="flex items-center gap-2 text-meta font-medium"
          >
            <AlertTriangle
              aria-hidden="true"
              className="size-4 shrink-0 text-warning"
            />
            {LABELS.contrastSome(drops.length)}
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {drops.map((drop) => {
              const words = contrastDropWords(drop);
              return (
                <li
                  key={`${drop.scheme}:${drop.role}:${drop.on}`}
                  data-slot="design-impact-contrast-drop"
                  className="flex min-w-0 flex-col gap-1 px-3 py-2"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Badge variant="secondary" className="shrink-0">
                      {words.scheme}
                    </Badge>
                    <span className="min-w-0 break-words">{words.pair}</span>
                  </span>
                  <Text
                    as="span"
                    variant="meta"
                    tone="muted"
                    className="tabular-nums"
                  >
                    {words.ratios}; {words.needs}
                  </Text>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </ReportSection>
  );
}

function StayingSection({ impact }: { impact: DesignImpact }) {
  const { staysOnOldMajor: staying, step, currentVersion } = impact;
  if (
    step !== "major" ||
    !currentVersion ||
    (staying.total === 0 && staying.complete)
  )
    return null;
  const hidden = staying.total - staying.items.length;
  const old = majorOf(currentVersion);
  const total = stayingTotal(impact);
  return (
    <section data-slot="design-impact-staying" className="flex flex-col gap-2">
      <Alert variant="warning">
        <AlertTitle>{LABELS.stayingTitle(total, old)}</AlertTitle>
        <AlertDescription>{LABELS.stayingBody(total)}</AlertDescription>
      </Alert>
      {staying.items.length > 0 ? (
        <ul
          aria-label={LABELS.stayingList(old)}
          className="flex flex-col divide-y divide-border rounded-md border border-border"
        >
          {staying.items.map((item) => (
            <DesignFollowerRow
              key={item.documentId}
              slot="design-impact-staying-item"
              className="px-3 py-1.5"
              kind={item.kind}
              documentId={item.documentId}
              title={item.title}
            >
              <Badge variant="secondary" className="shrink-0 tabular-nums">
                {LABELS.stays(item.version)}
              </Badge>
            </DesignFollowerRow>
          ))}
        </ul>
      ) : null}
      {!staying.complete ? (
        <Text variant="meta" tone="muted">
          {LABELS.stayingCapped}
        </Text>
      ) : hidden > 0 ? (
        <Text variant="meta" tone="muted">
          {LABELS.stayingHidden(hidden)}
        </Text>
      ) : null}
    </section>
  );
}

function SampleGroups({
  impact,
  heading,
}: {
  impact: DesignImpact;
  heading?: "h3" | "h4";
}) {
  const looks = useMemo<LookTable>(
    () =>
      new Map(
        impact.looks.map((look) => [
          look.id,
          {
            light: lookVariables(look.light.style),
            dark: lookVariables(look.dark.style),
          },
        ]),
      ),
    [impact.looks],
  );
  return (
    <>
      {impactGroups(impact).map(({ name, label, many, group }) => {
        const total = group.count + group.stays + group.pinned;
        return (
          <ReportSection
            key={name}
            heading={heading}
            title={label}
            slot={`design-impact-group-${name}`}
            aside={
              group.samples.length > 0 ? (
                <Text as="span" variant="meta" tone="muted">
                  {LABELS.showing(
                    group.samples.length,
                    impactGroupTotal(group),
                  )}
                </Text>
              ) : null
            }
          >
            {group.samples.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {group.samples.map((sample, at) =>
                  // The same pair of looks draws the same picture: once is enough.
                  group.samples
                    .slice(0, at)
                    .some(
                      (earlier) =>
                        earlier.current.look === sample.current.look &&
                        earlier.proposed.look === sample.proposed.look,
                    ) ? (
                    <SampleRow
                      key={sample.documentId}
                      sample={sample}
                      impact={impact}
                    />
                  ) : (
                    <SampleCard
                      key={sample.documentId}
                      group={name}
                      sample={sample}
                      looks={looks}
                      impact={impact}
                    />
                  ),
                )}
              </ul>
            ) : (
              <Text variant="meta" tone="muted">
                {total > 0 ? LABELS.noneToOpen : LABELS.noFollowers(many)}
              </Text>
            )}
          </ReportSection>
        );
      })}
    </>
  );
}

/**
 * DG-547: a theme package's samples, one part per changed design under that design's versions.
 * DG-326: a part names its design by its document's title, as the Design area and the What changed
 * tab do.
 */
function MemberSamples({ impact }: { impact: DesignImpact }) {
  return (
    <>
      {impact.members.map((member) => {
        const own = { ...impact, ...member };
        return (
          <section
            key={`${member.kind}:${member.name}`}
            data-impact-member={`${member.kind}:${member.name}`}
            className="flex min-w-0 flex-col gap-3 border-t border-rule pt-4"
          >
            <div className="flex min-w-0 flex-col">
              <h3 className="min-w-0 break-words font-medium">
                {packageLabel({ name: member.name, label: member.title })}
              </h3>
              <Text variant="meta" tone="muted">
                {[
                  MEMBER_WORDS.kind[member.kind],
                  memberVersions(member.currentVersion, member.proposedVersion),
                ].join(" · ")}
              </Text>
            </div>
            {impactHasFollowers(own) ? (
              <SampleGroups impact={own} heading="h4" />
            ) : (
              <Text variant="meta" tone="muted">
                {LABELS.nothingFollows(member.kind)}.
              </Text>
            )}
          </section>
        );
      })}
    </>
  );
}

/** A hyphen is a place a line may break; a word that reads wrong split there stays whole. */
function KeepWhole({ text, word }: { text: string; word: string }) {
  const at = text.indexOf(word);
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span className="whitespace-nowrap">{word}</span>
      {text.slice(at + word.length)}
    </>
  );
}

function ReadyReport({ impact }: { impact: DesignImpact }) {
  const groups = impactGroups(impact);
  const capped = isCapped(impact);
  const past = goesPastCurrent(impact);
  const step = stepLabel(impact);
  const followed = impactHasFollowers(impact);
  return (
    <div
      data-slot="design-impact-report"
      data-step={impact.step ?? "first"}
      data-complete={!capped}
      className="flex min-w-0 flex-col gap-4"
    >
      <header className="flex flex-col gap-1">
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <h3 className="min-w-0 break-words font-medium">
            {impactHeadline(impact)}
          </h3>
          {step ? (
            <Badge
              variant={impact.step === "major" ? "warning" : "secondary"}
              data-slot="design-impact-step"
            >
              {step}
            </Badge>
          ) : null}
        </div>
        <Text
          variant="meta"
          tone="muted"
          data-slot={followed ? "design-impact-meaning" : "design-impact-empty"}
        >
          <KeepWhole text={impactMeaning(impact)} word="As-approved" />
        </Text>
      </header>
      {!past && impact.currentVersion ? (
        <Alert variant="warning" data-slot="design-impact-not-past">
          <AlertDescription>
            {LABELS.notPastCurrent(
              impact.proposedVersion,
              impact.currentVersion,
              impact.viewer.author,
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      {followed ? (
        <>
          <ReviewTiles
            label={LABELS.counts}
            slot="design-impact-tiles"
            className={
              groups.length === 5
                ? "grid-cols-6 min-[600px]:grid-cols-6 [&>*]:col-span-2 [&>*:nth-child(n+4)]:col-span-3"
                : undefined
            }
            tiles={groups.map((entry) => ({
              slot: `design-impact-tile-${entry.name}`,
              value: impactTileValue(entry.group, impact),
              label: impactTileLabel(entry, impact),
              note: impactTileNote(entry.group, impact),
            }))}
          />
          {capped ? (
            <Text variant="meta" tone="muted" data-slot="design-impact-capped">
              {LABELS.capped}
            </Text>
          ) : null}
        </>
      ) : null}
      <StayingSection impact={impact} />
      <ContrastSection impact={impact} />
      {followed ? (
        <>
          {impact.kind === "design-package" ? (
            <MemberSamples impact={impact} />
          ) : (
            <SampleGroups impact={impact} />
          )}
          <Text variant="meta" tone="muted">
            {LABELS.samplesNote} {LABELS.scope}
          </Text>
        </>
      ) : null}
    </div>
  );
}

/** The tab's body, in whichever state the report's read is in. */
export default function DesignImpactReport({
  load,
  onRetry,
  author,
}: {
  load: DesignImpactLoad;
  onRetry: () => void;
  /** Whether the reader wrote this proposal: a sentence never tells them to ask themselves. */
  author: boolean;
}) {
  switch (load.status) {
    case "loading":
      return <DesignImpactSkeleton />;
    case "ready":
      return <ReadyReport impact={load.impact} />;
    case "restricted":
      return (
        <div data-slot="design-impact-restricted">
          <StatePanel
            size="sm"
            title={LABELS.restrictedTitle}
            description={LABELS.restrictedBody}
          />
        </div>
      );
    case "unreadable":
      return (
        <div data-slot="design-impact-unreadable">
          <StatePanel
            kind="error"
            size="sm"
            title={LABELS.unreadableTitle}
            description={LABELS.unreadableBody(author)}
          />
        </div>
      );
    case "capacity":
      return (
        <div data-slot="design-impact-capacity">
          <StatePanel
            kind="error"
            size="sm"
            title={LABELS.capacityTitle}
            description={LABELS.capacityBody}
            actions={
              <Button variant="outline" size="sm" onClick={onRetry}>
                {LABELS.retry}
              </Button>
            }
          />
        </div>
      );
    case "failed":
      return (
        <div data-slot="design-impact-failed">
          <StatePanel
            kind="error"
            size="sm"
            title={LABELS.failed}
            description={load.message}
            actions={
              <Button variant="outline" size="sm" onClick={onRetry}>
                {LABELS.retry}
              </Button>
            }
          />
        </div>
      );
  }
}
