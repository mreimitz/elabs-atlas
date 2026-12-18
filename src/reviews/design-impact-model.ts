/**
 * DG-326 (RS-27 concept 4.2): the words and rules of a design proposal's impact report in Reviews,
 * apart from drawing it, so they load anywhere and test on their own. What a person reads names
 * no internal code.
 *
 * Counts are of the whole tenant and samples only what this person may read, so no sentence may
 * imply the samples are all of them; a scan that stopped at its cap reads "500+", never a total.
 */
import type {
  DesignContrastDrop,
  DesignFollowerKind,
  DesignImpact,
  DesignImpactGroup,
  DesignImpactGroupName,
  DesignMigrationReport,
  DesignProposalKind,
  DesignVersionAdvice,
  DocumentKind,
} from "../managed/guards";
import type { Route } from "../routes/use-hash";

/** The kinds whose proposals carry an impact report. */
export const DESIGN_PROPOSAL_KINDS: readonly DocumentKind[] = [
  "theme",
  "story-template",
  "document-design",
  "design-package",
];

const KIND_WORD: Record<DesignProposalKind, string> = {
  theme: "theme",
  "story-template": "story design",
  "document-design": "document design",
  "design-package": "theme package",
};

/** The groups a report may hold, in the order a reader takes them in. */
export const IMPACT_GROUPS: readonly {
  name: DesignImpactGroupName;
  label: string;
  /** The tile's label over a count of exactly 1. */
  labelOne: string;
  /** "1 story": the singular. */
  one: string;
  /** "2 stories": the plural in a sentence. */
  many: string;
}[] = [
  {
    name: "stories",
    label: "Stories",
    labelOne: "Story",
    one: "story",
    many: "stories",
  },
  {
    name: "documents",
    label: "Documents",
    labelOne: "Document",
    one: "document",
    many: "documents",
  },
  {
    name: "diagrams",
    label: "Diagrams",
    labelOne: "Diagram",
    one: "diagram",
    many: "diagrams",
  },
  {
    name: "illustrations",
    label: "Illustrations",
    labelOne: "Illustration",
    one: "illustration",
    many: "illustrations",
  },
  {
    name: "designs",
    label: "Designs",
    labelOne: "Design",
    one: "design",
    many: "designs",
  },
];

const STEP_LABEL = {
  major: "Major update",
  minor: "Minor update",
  patch: "Small update",
} as const;
const LABEL_FIRST = "First version";
const SCHEME_WORD = { light: "Light", dark: "Dark" } as const;
const CONTRAST_NEEDS = {
  text: "text needs",
  large: "large text needs",
  graphic: "graphics need",
} as const;

/** DG-552: the words of the Preview tab. */
export const DESIGN_PREVIEW_LABELS = {
  loading: "Drawing this proposal",
  failed: "The preview did not load",
  retry: "Try again",
  capacityTitle: "There is too much to draw right now",
  capacityBody: "Nothing changed. Try again in a few minutes.",
  unreadableTitle: "This version's design text cannot be read",
  unreadableBody:
    "Atlas cannot draw it. The author can fix it and send it again.",
  restrictedTitle: "You cannot see this preview",
  restrictedBody:
    "This proposal is no longer open to you. Ask one of this section's design owners if you need it.",
  decidedTitle: "This proposal has been decided",
  decidedBody: "Reload the page to see the decision.",
  intro:
    "How everything looks once this is approved. Nothing published changes before that.",
  scheme: "Preview scheme",
  unchanged: "Same design, new theme",
  standalone: { changed: "Changed", added: "New" },
  layouts: "Every layout",
  onWork: {
    theme: "On your diagrams",
    "story-template": "On your stories",
    "document-design": "On your documents",
  },
  paper: "Documents print on light paper, so dark changes nothing here.",
  noSamples: {
    theme: "There is no diagram you can open to draw this on.",
    "story-template": "There is no story you can open to draw this on.",
    "document-design": "There is no document you can open to draw this on.",
  },
  follows: "Takes this version",
  example: "Example only",
  firstSlides: (shown: number, total: number) =>
    `First ${shown} of ${total} slides`,
  sampleLoading: "Drawing",
  sampleFailed: "This one cannot be drawn.",
  sampleUnread: "This one did not load.",
  omitted: (count: number) =>
    count === 1
      ? "1 more design is not drawn here."
      : `${count} more designs are not drawn here.`,
  picture: (title: string, scheme: string) => `${title}, ${scheme}`,
} as const;

/** DG-552: what a draft's own preview says in other words than a proposal's. */
export const DRAFT_PREVIEW_STATES = {
  loading: "Drawing this draft",
  restrictedTitle: "You cannot see this preview",
  restrictedBody:
    "This draft, or a design its theme package holds, is not open to you.",
  decidedTitle: "This draft has been published",
  decidedBody: "Open the published design to see it.",
  unreadableTitle: "This draft cannot be read",
  unreadableBody: "Atlas cannot draw it. Fix its text in Source.",
} as const;

export const DRAFT_PREVIEW_LABELS = {
  title: (name: string) => `Preview of ${name}`,
  intro:
    "How everything looks once this is published. Nothing published changes before that.",
  updating: "Drawing the newest version",
  problems: "Before you can submit",
  samples: "Samples",
  samplesPicked: "Atlas picks work you can open to draw this on.",
  samplesChosen:
    "These are drawn first. Where none fits a design, Atlas picks others.",
  add: "Add sample",
  pick: "Choose a story, document or diagram",
  remove: (title: string) => `Remove ${title}`,
  hidden: "Work you cannot open",
  hiddenNote: "Skipped in your preview",
  full: (count: number) => `${count} samples is the most a design keeps.`,
  already: "This is a sample already.",
} as const;

const STEP_WORDS = {
  major: "a major",
  minor: "a minor",
  patch: "a patch",
} as const;

/** The version a draft needs, in one sentence; null when its problems say it all. */
export function adviceLine(advice: DesignVersionAdvice): string | null {
  const { currentVersion, proposedVersion, required, suggestedVersion } =
    advice;
  if (!advice.ok)
    return suggestedVersion && suggestedVersion !== proposedVersion
      ? `This draft needs version ${suggestedVersion}${required ? `, ${STEP_WORDS[required]} release` : ""}.`
      : null;
  if (!proposedVersion) return null;
  if (!currentVersion) return `Version ${proposedVersion}, the first one.`;
  return required
    ? `Version ${proposedVersion} fits: what changed needs ${STEP_WORDS[required]} release.`
    : `Version ${proposedVersion} fits what changed.`;
}

export const DESIGN_IMPACT_LABELS = {
  changesTab: "What changed",
  tab: "Impact report",
  tabs: "This proposal",
  previewTab: "Preview",
  loading: "Working out what this version would change",
  failed: "The impact report did not load",
  retry: "Try again",
  capacityTitle: "There is too much to check right now",
  capacityBody:
    "Atlas stopped working out this report so other people stay fast. Nothing changed. Try again in a few minutes.",
  unreadableTitle: "This version's design text cannot be read",
  unreadableBody: (author: boolean) =>
    author
      ? "Atlas cannot work out what it would change. Fix the draft and send it again."
      : "Atlas cannot work out what it would change. Ask the author to fix the draft and send it again.",
  restrictedTitle: "You cannot see this report",
  restrictedBody:
    "This proposal is no longer open to you. Ask one of this section's design owners if you need it.",
  counts: "How much follows this version",
  scope:
    "Counts cover everyone's work, including private work you cannot open. Samples show only what you can read.",
  capped:
    "A number with a + stopped counting at the newest 500 of that kind, so the real number may be higher.",
  nothingFollows: (kind: DesignProposalKind) =>
    `Nothing follows this ${KIND_WORD[kind]} yet`,
  nothingFollowsBody:
    "Approving publishes this version, and no other work changes.",
  contrastTitle: "Contrast",
  contrastNone: "No colour pair drops below its contrast threshold.",
  contrastSome: (count: number) =>
    count === 1
      ? "1 colour pair drops below its threshold."
      : `${count} colour pairs drop below their thresholds.`,
  samplesNote:
    "Each picture draws a sample layout in that item's look under each version, not the item's own content.",
  noneToOpen: "None you can open.",
  noFollowers: (many: string) => `No ${many} follow this.`,
  showing: (shown: number, total: string) =>
    `Showing ${shown} you can open, of ${total}.`,
  current: "Current",
  proposed: "Proposed",
  firstVersion: "First version",
  noLook: "No look to draw",
  noChange: "This item looks the same under both versions.",
  stays: (version: string | null) =>
    version ? `Stays on ${version}` : "Stays where it is",
  follows: (version: string) => `Takes ${version}`,
  staysNote: (proposed: string, version: string | null) =>
    `Drawn under ${proposed} for comparison. It stays ${version ? `on ${version}` : "where it is"}.`,
  open: "Open",
  openItem: (title: string) => `Open ${title}`,
  untitled: "Untitled",
  picture: (
    title: string,
    side: string,
    version: string | null,
    scheme: string,
  ) => `${title}, ${side}${version ? ` ${version}` : ""}, ${scheme}`,
  light: SCHEME_WORD.light,
  dark: SCHEME_WORD.dark,
  bothSchemes: "Light and dark",
  stayingTitle: (total: string, old: string) =>
    `${total} ${total === "1" ? "stays" : "stay"} on ${old}`,
  stayingBody: (total: string) =>
    total === "1"
      ? "It keeps its current look. Its owner is told when this version is approved."
      : "They keep their current look. Their owners are told when this version is approved.",
  stayingList: (old: string) => `What stays on ${old}`,
  stayingHidden: (count: number) =>
    count === 1
      ? "1 more is private work you cannot open."
      : `${count} more are private work you cannot open.`,
  stayingCapped:
    "The list stopped at the first it could check, so it does not name them all.",
  // The gate on Approve.
  gateLoading: "Approve becomes available once the impact report has loaded.",
  gateNotLoaded: {
    failed: {
      unopened:
        "Approve needs the impact report, which did not load. Open it to see why.",
      opened: "Approve waits for the impact report.",
    },
    capacity: {
      unopened:
        "Approve needs the impact report, which cannot be worked out right now. Open it to see why.",
      opened:
        "Approve waits for the impact report. Try it again in a few minutes.",
    },
    unreadable: {
      unopened:
        "Approve needs the impact report, which cannot be worked out for this draft. Open it to see why.",
      opened: "Approve waits until the author fixes this draft.",
      openedByAuthor: "Approve waits until you fix this draft.",
    },
    restricted: {
      unopened:
        "Approve needs the impact report, which you cannot see. Open it to see why.",
      opened: "You cannot approve without this report.",
    },
  },
  gateUnopened:
    "Open the impact report first. Approve becomes available once you have looked at it.",
  openReport: "Open impact report",
  selfApprovalUnread:
    "You wrote this proposal. As a design owner you may approve it yourself once you have read the report.",
  selfApproval: "As a design owner you may approve your own proposal.",
  ownersOnly: "Only this section's design owners can approve this proposal.",
  /** DG-547: a package needs the approval right for each changed design. */
  packageOwnersOnly:
    "Only someone who can approve every design in this proposal can approve it.",
  notPastCurrent: (proposed: string, current: string, author: boolean) =>
    `Version ${proposed} does not go past the current ${current}, so it cannot be approved. ${author ? "Raise" : "Ask the author to raise"} the version in the draft and send it again.`,
  notPastAside: "Approve waits for a higher version number.",
  approveAction: (version: string) => `Approve and publish version ${version}…`,
  approveConfirm: (version: string) => `Publish version ${version}`,
  nowAvailable: "Approve is now available.",
  approveRefused:
    "Only this section's design owners can approve this proposal. Nothing was published.",
  packageApproveRefused:
    "Only someone who can approve every design in this proposal can approve it. Nothing was published.",
  published: (version: string) => `Version ${version} published`,
  migrationTitle: (version: string) => `Version ${version} is published`,
  migrationCapped:
    "The check stopped at the newest it could read, so the real numbers may be higher.",
  migrationList: "What this version reached",
  migrationListStopped: (listed: number) =>
    listed === 0
      ? "Atlas stopped before it could check which of these you can open."
      : `The list stops at the first ${listed} you can open.`,
  migrationAllHidden: (count: number) =>
    count === 1
      ? "It is private work you cannot open."
      : `All ${count} are private work you cannot open.`,
  migrationStayed: (version: string) => `Stays on ${version}`,
  migrationMoved: (version: string) => `On ${version}`,
  migrationShowAll: (count: number) => `Show all (${count})`,
  migrationShowFewer: "Show fewer",
  problems: (total: number) =>
    total === 0
      ? "No problems"
      : total === 1
        ? "1 problem"
        : `${total} problems`,
} as const;

/** A group's count as a person reads it: "500+" when the scan stopped at its cap. */
export function impactCount(
  group: Pick<DesignImpactGroup, "count" | "complete">,
): string {
  return group.complete ? String(group.count) : `${group.count}+`;
}

type TileGroup = Pick<
  DesignImpactGroup,
  "count" | "complete" | "stays" | "pinned"
>;

/** All of a kind the design holds, as a person reads it: the "of N" under a group's heading. */
export function impactGroupTotal(group: TileGroup): string {
  return impactCount({
    count: group.count + group.stays + group.pinned,
    complete: group.complete,
  });
}

/**
 * The big number on a group's tile. On a minor it is what changes. On a major it is all of the
 * kind, since part of it may stay and a count of takers alone would read as all that follows.
 */
export function impactTileValue(
  group: TileGroup,
  impact: Pick<DesignImpact, "step">,
): string {
  return impact.step === "major" ? impactGroupTotal(group) : impactCount(group);
}

/** A group's tile label: the singular only over a value that is exactly 1. */
export function impactTileLabel(
  entry: { label: string; labelOne: string; group: TileGroup },
  impact: Pick<DesignImpact, "step">,
): string {
  return impactTileValue(entry.group, impact) === "1"
    ? entry.labelOne
    : entry.label;
}

/**
 * What a group's tile says under its number, part by part. On a major, the split of that number;
 * elsewhere, how much the number leaves out. A scan that stopped at its cap cannot say "all", and
 * each part of its split stopped at the same cap.
 */
export function impactTileNote(
  group: TileGroup,
  impact: Pick<DesignImpact, "step" | "proposedVersion">,
): string[] | null {
  const { count, stays, pinned, complete } = group;
  const major = impact.step === "major";
  const more = major && !complete ? "+" : "";
  if (major && complete && pinned === 0) {
    if (count > 1 && stays === 0) return [`All take ${impact.proposedVersion}`];
    if (stays > 1 && count === 0) return ["All stay"];
  }
  const parts: string[] = [];
  if (major && count > 0)
    parts.push(
      `${count}${more} ${count === 1 && complete ? "takes" : "take"} ${impact.proposedVersion}`,
    );
  if (stays > 0)
    parts.push(`${stays}${more} ${stays === 1 && !more ? "stays" : "stay"}`);
  if (pinned > 0) parts.push(`${pinned}${more} pinned`);
  return parts.length > 0 ? parts : null;
}

/** The groups a report holds, in reading order. */
export function impactGroups(
  impact: Pick<DesignImpact, "followers">,
): ((typeof IMPACT_GROUPS)[number] & { group: DesignImpactGroup })[] {
  return IMPACT_GROUPS.flatMap((entry) => {
    const group = impact.followers[entry.name];
    return group ? [{ ...entry, group }] : [];
  });
}

/** Whether any kind's scan stopped at its cap, so no count of it is a total. */
export function isCapped(impact: Pick<DesignImpact, "followers">): boolean {
  return impactGroups(impact).some(({ group }) => !group.complete);
}

/** How many stay on the old major, as a person reads it: their count stops at the same cap. */
export function stayingTotal(
  impact: Pick<DesignImpact, "followers" | "staysOnOldMajor">,
): string {
  return `${impact.staysOnOldMajor.total}${isCapped(impact) ? "+" : ""}`;
}

/** The badge beside the report's headline. */
export function stepLabel(
  impact: Pick<DesignImpact, "currentVersion" | "step">,
): string | null {
  if (!impact.currentVersion) return LABEL_FIRST;
  return impact.step ? STEP_LABEL[impact.step] : null;
}

/** Whether anything at all follows, stays or is pinned. */
export function impactHasFollowers(
  impact: Pick<DesignImpact, "followers">,
): boolean {
  return impactGroups(impact).some(
    ({ group }) => group.count + group.stays + group.pinned > 0,
  );
}

/** The sentence a published notice opens with: what happened, and nothing that did not. */
export function migrationBody(
  report: Pick<
    DesignMigrationReport,
    "follows" | "stays" | "pinned" | "complete"
  >,
): string {
  const more = report.complete ? "" : "+";
  const is1 = (count: number) => count === 1 && !more;
  const parts = [
    report.follows > 0 ? `${report.follows}${more} took it` : null,
    report.stays > 0
      ? `${report.stays}${more} stayed where ${is1(report.stays) ? "it was" : "they were"}`
      : null,
    report.pinned > 0
      ? `${report.pinned}${more} ${is1(report.pinned) ? "is" : "are"} pinned to an earlier version`
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length === 0
    ? "Nothing followed it, so no other work changed."
    : `${listOf(parts)}.`;
}

/**
 * What a published notice says about rows it does not draw: a list that stopped, or private work.
 * Pinned followers never have rows, so they are no part of what is missing.
 */
export function migrationListNote(
  report: Pick<
    DesignMigrationReport,
    "follows" | "stays" | "listStopped" | "followers"
  >,
): string | null {
  const listed = report.followers.length;
  if (report.listStopped)
    return DESIGN_IMPACT_LABELS.migrationListStopped(listed);
  const hidden = report.follows + report.stays - listed;
  if (hidden <= 0) return null;
  return listed === 0
    ? DESIGN_IMPACT_LABELS.migrationAllHidden(hidden)
    : DESIGN_IMPACT_LABELS.stayingHidden(hidden);
}

/** The major of a version ("1.x"), for the sentences about what stays behind. */
export function majorOf(version: string): string {
  return `${version.split(".")[0]}.x`;
}

/** The sentence the report opens with. */
export function impactHeadline(
  impact: Pick<DesignImpact, "kind" | "currentVersion" | "proposedVersion">,
): string {
  const { kind, currentVersion, proposedVersion } = impact;
  if (!currentVersion)
    return `Version ${proposedVersion} would be the first version of this ${KIND_WORD[kind]}.`;
  return `Version ${proposedVersion}, after ${currentVersion}.`;
}

/**
 * What approving does, from what the server counted (never from a follower's kind: an approval
 * holds a follower on its major, whatever the kind). A major leaves what an approval holds on the
 * old major and is at once what everything else draws from.
 */
export function impactMeaning(
  impact: Pick<
    DesignImpact,
    | "kind"
    | "currentVersion"
    | "proposedVersion"
    | "step"
    | "followers"
    | "staysOnOldMajor"
  >,
): string {
  if (!impact.currentVersion)
    return "Approving publishes it, and other work can then choose to use it.";
  // What cannot be approved is told in what it would do; nothing says what approving does.
  const past = goesPastCurrent(impact);
  if (!impactHasFollowers(impact) && impact.staysOnOldMajor.total === 0)
    return past
      ? `${DESIGN_IMPACT_LABELS.nothingFollows(impact.kind)}. ${DESIGN_IMPACT_LABELS.nothingFollowsBody}`
      : `${DESIGN_IMPACT_LABELS.nothingFollows(impact.kind)}.`;
  const groups = impactGroups(impact);
  const taking = groups.reduce((sum, { group }) => sum + group.count, 0);
  const more = isCapped(impact) ? "+" : "";
  const staying = impact.staysOnOldMajor.total;
  if (taking === 0 && staying === 0)
    return `What follows this ${KIND_WORD[impact.kind]} is pinned to an earlier version, so ${past ? "approving changes" : "this version would change"} no other work.`;
  const items = `${taking}${more} ${taking === 1 && !more ? "item" : "items"}`;
  if (!past) return `This version would change the live view of ${items}.`;
  if (impact.step !== "major")
    return `Approving changes the live view of ${items}. As-approved views stay as they were.`;
  const old = majorOf(impact.currentVersion);
  const one = (count: number) => count === 1 && !more;
  const takes =
    taking === 0
      ? ""
      : one(taking)
        ? `1 was never approved, so it takes ${impact.proposedVersion} at once. `
        : `${taking}${more} were never approved, so they take ${impact.proposedVersion} at once. `;
  const stays =
    staying === 0
      ? ""
      : one(staying)
        ? `1 stays on ${old}. `
        : `${staying}${more} stay on ${old}. `;
  return `${takes}${stays}As-approved views do not change.`;
}

/** Whether the proposed version goes past the current one, which approval insists on. */
export function goesPastCurrent(
  impact: Pick<DesignImpact, "currentVersion" | "step">,
): boolean {
  return impact.currentVersion === null || impact.step !== null;
}

/**
 * The confirmation's outcome: how much takes the version and how much stays, named per kind.
 * Counts cover private work too, so it says how many and never which.
 */
export function approveOutcome(
  impact: Pick<
    DesignImpact,
    | "kind"
    | "followers"
    | "proposedVersion"
    | "currentVersion"
    | "step"
    | "staysOnOldMajor"
  >,
): string {
  const taking = impactGroups(impact)
    .filter(({ group }) => group.count > 0)
    .map(({ group, one, many }) =>
      group.count === 1 && group.complete
        ? `1 ${one}`
        : `${impactCount(group)} ${many}`,
    );
  const publishes = `This publishes version ${impact.proposedVersion}.`;
  const takes =
    taking.length === 0
      ? ""
      : ` ${listOf(taking)} ${taking.length === 1 && taking[0]?.startsWith("1 ") ? "takes" : "take"} it at once; their as-approved views stay as they were.`;
  const stays =
    impact.step === "major" &&
    impact.staysOnOldMajor.total > 0 &&
    impact.currentVersion
      ? ` ${stayingTotal(impact)} ${stayingTotal(impact) === "1" ? "stays" : "stay"} on ${majorOf(impact.currentVersion)}.`
      : "";
  if (!takes && !stays)
    return `${publishes} Nothing else changes, because nothing follows this ${KIND_WORD[impact.kind]} yet.`;
  return `${publishes}${takes}${stays}`;
}

function listOf(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/** A role name as a person reads it ("slide-body" reads "slide body"). */
export function roleWords(role: string): string {
  return role.replace(/^brand[.-]/, "").replace(/[.-]/g, " ");
}

/** One contrast drop, in words: colour is never the only signal. */
export function contrastDropWords(drop: DesignContrastDrop): {
  scheme: string;
  pair: string;
  ratios: string;
  needs: string;
} {
  return {
    scheme: SCHEME_WORD[drop.scheme],
    pair: `${roleWords(drop.role)} on ${roleWords(drop.on)}`,
    ratios:
      drop.currentRatio === null
        ? `now ${drop.proposedRatio.toFixed(2)}:1`
        : `${drop.currentRatio.toFixed(2)}:1 to ${drop.proposedRatio.toFixed(2)}:1`,
    needs: `${CONTRAST_NEEDS[drop.kind]} ${drop.threshold}:1`,
  };
}

/**
 * The Design area's sample drawings name a few roles their own way (stand-ins until each real
 * renderer draws them); a look says the same colours under the names a real content root takes.
 * Without these the samples' fills resolve to nothing and draw black.
 */
const SAMPLE_ROLES: Readonly<Record<string, string>> = {
  "slide-background": "slide-surface",
  "slide-dark-background": "slide-surface-dark",
  "slide-title": "slide-ink-strong",
  "slide-dark-title": "slide-ink-inverse",
  "slide-body": "slide-ink",
  "slide-rule": "brand-rule",
  "slide-footer": "slide-muted",
  "document-page": "brand-surface",
  "document-heading-1": "brand-ink-strong",
  "document-body": "brand-ink",
};

/**
 * The custom properties a look's style text sets, under the names a Design preview reads: only
 * custom properties pass, so a sample stays scoped to its own root. The server's grammar already
 * allows nothing but plain values. A brand role is `--atlas-brand-brand-x` in a content root and
 * `--atlas-brand-x` in the previews (`roleVariable`).
 */
export function lookVariables(style: string): Record<string, string> {
  return sampleVariables(
    style.split(";").flatMap((declaration): [string, string][] => {
      const at = declaration.indexOf(":");
      return at < 0
        ? []
        : [[declaration.slice(0, at).trim(), declaration.slice(at + 1).trim()]];
    }),
  );
}

/** `lookVariables` over the properties themselves, as `contentThemeRoot` answers them (DG-552). */
export function sampleVariables(
  properties: Iterable<readonly [string, string]>,
): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [name, value] of properties) {
    if (!name.startsWith("--") || !value) continue;
    variables[name] = value;
    if (name.startsWith("--atlas-brand-brand-"))
      variables[`--atlas-brand-${name.slice("--atlas-brand-brand-".length)}`] =
        value;
  }
  for (const [sample, role] of Object.entries(SAMPLE_ROLES)) {
    const value = variables[`--atlas-brand-${role}`];
    if (value) variables[`--atlas-brand-${sample}`] = value;
  }
  return variables;
}

/** Where a follower or a design opens: a design on its Design page, anything else as a document. */
export function followerRoute(
  kind: DesignFollowerKind | DocumentKind,
  id: string,
): Route {
  const section =
    kind === "theme" || kind === "design-package"
      ? "themes"
      : kind === "story-template"
        ? "stories"
        : kind === "document-design"
          ? "documents"
          : null;
  return section
    ? { kind: "managed", view: "design", section, id }
    : { kind: "managed", view: "document", id };
}

/** Why Approve must wait, by what the report has done so far; null once it may be used. */
export type ImpactProgress =
  | { status: "loading" }
  | {
      status: "failed";
      opened: boolean;
      /** Why it did not load. */
      why: keyof typeof DESIGN_IMPACT_LABELS.gateNotLoaded;
    }
  | { status: "ready"; impact: DesignImpact; opened: boolean };

/** Where the report's read stands, for the gate on Approve. */
export function impactProgress(
  load: { status: string; impact?: DesignImpact },
  opened: boolean,
): ImpactProgress {
  if (load.status === "loading") return { status: "loading" };
  if (load.status === "ready" && load.impact)
    return { status: "ready", impact: load.impact, opened };
  const known = DESIGN_IMPACT_LABELS.gateNotLoaded;
  return {
    status: "failed",
    opened,
    why: load.status in known ? (load.status as keyof typeof known) : "failed",
  };
}

/** What the Decision block does with Approve on a design proposal. */
export interface ApprovalGate {
  /** The server's hint says this person cannot approve: no Approve at all. */
  hidden: boolean;
  /** Why Approve must wait; null when it may be used. */
  reason: string | null;
  /** The reason is cured by opening the report. */
  needsOpening: boolean;
  /** A sentence beside the block ("Only this section's design owners…"). */
  note: string | null;
  /** The button's words once it may be used. */
  action: string | null;
  /** The confirmation's button. */
  confirm: string | null;
  /** The confirmation's outcome sentence. */
  outcome: string | null;
  /** The toast after publishing. */
  published: string | null;
}

/**
 * Approve is on only once the report has loaded and been opened (RS-27 concept 4.2). A person the
 * server's hint refuses gets no Approve, and the server checks again whatever the hint said.
 */
export function designApprovalGate(
  progress: ImpactProgress,
  {
    stale = false,
    author: wrote = false,
  }: { stale?: boolean; author?: boolean } = {},
): ApprovalGate {
  const gate: ApprovalGate = {
    hidden: false,
    reason: null,
    needsOpening: false,
    note: null,
    action: null,
    confirm: null,
    outcome: null,
    published: null,
  };
  if (progress.status === "loading")
    return { ...gate, reason: DESIGN_IMPACT_LABELS.gateLoading };
  if (progress.status === "failed") {
    const words = DESIGN_IMPACT_LABELS.gateNotLoaded;
    return {
      ...gate,
      reason:
        progress.why === "unreadable" && progress.opened && wrote
          ? words.unreadable.openedByAuthor
          : words[progress.why][progress.opened ? "opened" : "unopened"],
      needsOpening: !progress.opened,
    };
  }
  const { impact, opened } = progress;
  // The server also refuses a design owner while the base has moved: the entry says that, and
  // "only design owners" would blame the wrong thing.
  if (!impact.viewer.mayApprove)
    return {
      ...gate,
      hidden: true,
      note: stale
        ? null
        : impact.kind === "design-package"
          ? DESIGN_IMPACT_LABELS.packageOwnersOnly
          : DESIGN_IMPACT_LABELS.ownersOnly,
    };
  const ready = {
    ...gate,
    action: DESIGN_IMPACT_LABELS.approveAction(impact.proposedVersion),
    confirm: DESIGN_IMPACT_LABELS.approveConfirm(impact.proposedVersion),
    outcome: approveOutcome(impact),
    published: DESIGN_IMPACT_LABELS.published(impact.proposedVersion),
  };
  // Nothing tells a person they may approve what cannot be approved.
  if (!goesPastCurrent(impact) && impact.currentVersion)
    return {
      ...ready,
      reason: DESIGN_IMPACT_LABELS.notPastAside,
    };
  const author = impact.viewer.author;
  return opened
    ? { ...ready, note: author ? DESIGN_IMPACT_LABELS.selfApproval : null }
    : {
        ...ready,
        note: author ? DESIGN_IMPACT_LABELS.selfApprovalUnread : null,
        reason: DESIGN_IMPACT_LABELS.gateUnopened,
        needsOpening: true,
      };
}
