/**
 * DG-217 collaboration statistics: the browser's model of the three statistics routes and of
 * DG-205's batched view counts. Pure: no React, no network, no DOM (the CSV download is in
 * `stats-download.ts`).
 *
 * - `GET /api/v1/documents/{id}/activity?window=30d` → `AssetActivity` (the Details panel's
 *   Activity tab). `readers` is present only for the document's owners, co-owners and
 *   administrators; the key is absent for everyone else.
 * - `GET /api/v1/me/activity?window=30d` → `PersonalActivity` (Settings › Activity).
 * - `GET /api/v1/admin/statistics?window=30d` → `PlatformStatistics` (Administration ›
 *   Statistics; 404 `not-found` for everyone but administrators).
 * - `GET /api/v1/stats/views?documentIds=…&window=30d` → `AssetViewsBatch` (the "eye N" count on
 *   Home cards and Explorer rows), at most `VIEW_BATCH_LIMIT` ids per request.
 *
 * Every body is read by a strict reader below; anything else is `invalid-response`. Days are
 * UTC calendar days, oldest first. An owner's views of their own draft are never counted (the
 * server leaves them out).
 */
import { ManagedApiError, MANAGED_ERROR_MESSAGES } from "../managed/client";

/** The one window the screens show. */
export const STATS_WINDOW = "30d";
/** DG-205's batch route takes at most this many ids per request. */
export const VIEW_BATCH_LIMIT = 100;

// ── Shapes ────────────────────────────────────────────────────────────────────────────────

/** The counts every caller of the asset Activity route gets. */
export interface AssetViewCounts {
  viewsUser: number;
  viewsMcp: number;
  uniqueViewers: number;
}
/**
 * The comment and revision counts: sent to a caller who may read the asset itself, and left out
 * (all three keys, from every day and the totals) for one who may read only its current
 * publication.
 */
export interface AssetCollaborationCounts {
  commentsCreated: number;
  commentsResolved: number;
  revisions: number;
}
export type AssetActivityTotals = AssetViewCounts &
  Partial<AssetCollaborationCounts>;
export type AssetActivityDay = { date: string } & AssetActivityTotals;

/** One reader of a document (DG-205 `AssetViews.readers`). */
export interface ActivityReader {
  name: string;
  lastViewedAt: string;
  count: number;
}

export interface AssetActivity {
  documentId: string;
  window: string;
  days: AssetActivityDay[];
  totals: AssetActivityTotals;
  /** Owners, co-owners and administrators only; absent for everyone else. */
  readers?: ActivityReader[];
}

export interface PersonalActivityDay {
  date: string;
  viewsUser: number;
  viewsMcp: number;
  assetsViewed: number;
  commentsCreated: number;
  commentsResolved: number;
  revisions: number;
}
export type PersonalActivityTotals = Omit<PersonalActivityDay, "date">;

export interface PersonalActivity {
  window: string;
  days: PersonalActivityDay[];
  totals: PersonalActivityTotals;
}

export interface PlatformStatisticsDay {
  date: string;
  viewsUser: number;
  viewsMcp: number;
  uniqueViewers: number;
  activeUsers: number;
  commentsCreated: number;
  commentsResolved: number;
  revisions: number;
}
export type PlatformStatisticsTotals = Omit<PlatformStatisticsDay, "date">;

export interface PlatformStatistics {
  window: string;
  days: PlatformStatisticsDay[];
  totals: PlatformStatisticsTotals;
}

/** One document's 30-day count from the batch route. */
export interface ViewCount {
  documentId: string;
  total: number;
  uniqueViewers: number;
  byChannel: { user: number; mcp: number };
  lastViewedAt: string | null;
}

export interface ViewCountBatch {
  window: string;
  items: ViewCount[];
}

// ── Readers ───────────────────────────────────────────────────────────────────────────────

function invalid(): ManagedApiError {
  return new ManagedApiError(
    503,
    "invalid-response",
    MANAGED_ERROR_MESSAGES["invalid-response"],
  );
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw invalid();
  return value as Record<string, unknown>;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw invalid();
  return value;
}

function text(value: unknown, max = 512): string {
  if (typeof value !== "string" || value.length > max) throw invalid();
  return value;
}

const WINDOW = /^[1-9][0-9]{0,2}d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function windowOf(value: unknown): string {
  const window = text(value, 4);
  if (!WINDOW.test(window)) throw invalid();
  return window;
}

function dayOf(value: unknown): string {
  const day = text(value, 10);
  if (!DAY.test(day)) throw invalid();
  return day;
}

function array(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw invalid();
  return value;
}

/** The numbers of one row, read in `keys` order. */
function counts<K extends string>(
  value: unknown,
  keys: readonly K[],
): Record<K, number> {
  const v = record(value);
  const out = {} as Record<K, number>;
  for (const key of keys) out[key] = count(v[key]);
  return out;
}

function days<K extends string>(
  value: unknown,
  keys: readonly K[],
): ({ date: string } & Record<K, number>)[] {
  return array(value, 366).map((row) => ({
    date: dayOf(record(row).date),
    ...counts(row, keys),
  }));
}

const ASSET_VIEW_KEYS = [
  "viewsUser",
  "viewsMcp",
  "uniqueViewers",
] as const satisfies readonly (keyof AssetViewCounts)[];

const ASSET_COLLABORATION_KEYS = [
  "commentsCreated",
  "commentsResolved",
  "revisions",
] as const satisfies readonly (keyof AssetCollaborationCounts)[];

/**
 * One row of the asset Activity route: the view counts always, the comment and revision counts
 * all three or none, as `collaboration` says for the whole answer.
 */
function assetCounts(
  value: unknown,
  collaboration: boolean,
): AssetActivityTotals {
  const v = record(value);
  const sent = ASSET_COLLABORATION_KEYS.filter((key) => key in v);
  if (sent.length !== (collaboration ? ASSET_COLLABORATION_KEYS.length : 0))
    throw invalid();
  return {
    ...counts(v, ASSET_VIEW_KEYS),
    ...(collaboration ? counts(v, ASSET_COLLABORATION_KEYS) : {}),
  };
}

const PERSONAL_KEYS = [
  "viewsUser",
  "viewsMcp",
  "assetsViewed",
  "commentsCreated",
  "commentsResolved",
  "revisions",
] as const satisfies readonly (keyof PersonalActivityTotals)[];

const PLATFORM_KEYS = [
  "viewsUser",
  "viewsMcp",
  "uniqueViewers",
  "activeUsers",
  "commentsCreated",
  "commentsResolved",
  "revisions",
] as const satisfies readonly (keyof PlatformStatisticsTotals)[];

function readers(value: unknown): ActivityReader[] {
  return array(value, 200).map((row) => {
    const v = record(row);
    return {
      name: text(v.name),
      lastViewedAt: text(v.lastViewedAt, 64),
      count: count(v.count),
    };
  });
}

export function parseAssetActivity(value: unknown): AssetActivity {
  const v = record(value);
  // The totals decide whether the comment and revision counts were sent; every day must agree.
  const collaboration = "commentsCreated" in record(v.totals);
  const activity: AssetActivity = {
    documentId: text(v.documentId, 36),
    window: windowOf(v.window),
    days: array(v.days, 366).map((row) => ({
      date: dayOf(record(row).date),
      ...assetCounts(row, collaboration),
    })),
    totals: assetCounts(v.totals, collaboration),
  };
  // The key's absence is the rule (not an empty list): only then is the list hidden.
  if ("readers" in v && v.readers !== undefined)
    activity.readers = readers(v.readers);
  return activity;
}

export function parsePersonalActivity(value: unknown): PersonalActivity {
  const v = record(value);
  return {
    window: windowOf(v.window),
    days: days(v.days, PERSONAL_KEYS),
    totals: counts(v.totals, PERSONAL_KEYS),
  };
}

export function parsePlatformStatistics(value: unknown): PlatformStatistics {
  const v = record(value);
  return {
    window: windowOf(v.window),
    days: days(v.days, PLATFORM_KEYS),
    totals: counts(v.totals, PLATFORM_KEYS),
  };
}

export function parseViewCountBatch(value: unknown): ViewCountBatch {
  const v = record(value);
  return {
    window: windowOf(v.window),
    items: array(v.items, VIEW_BATCH_LIMIT).map((row) => {
      const item = record(row);
      const channel = record(item.byChannel);
      const last = item.lastViewedAt;
      return {
        documentId: text(item.documentId, 36),
        total: count(item.total),
        uniqueViewers: count(item.uniqueViewers),
        byChannel: { user: count(channel.user), mcp: count(channel.mcp) },
        lastViewedAt: last === null ? null : text(last, 64),
      };
    }),
  };
}

// ── The Activity tab's toggle ─────────────────────────────────────────────────────────────

/** All / Users / MCP. */
export const ACTIVITY_MODES = ["all", "users", "mcp"] as const;
export type ActivityMode = (typeof ACTIVITY_MODES)[number];

export type ViewSeriesKey = "viewsUser" | "viewsMcp";

/**
 * The series the sparkline stacks for a mode, bottom first: All stacks people's views under
 * MCP reads; Users and MCP each show only their own channel.
 */
export function activitySeries(mode: ActivityMode): ViewSeriesKey[] {
  switch (mode) {
    case "users":
      return ["viewsUser"];
    case "mcp":
      return ["viewsMcp"];
    default:
      return ["viewsUser", "viewsMcp"];
  }
}

/** The views a mode counts: the sum of its series. */
export function viewsIn(
  mode: ActivityMode,
  row: Pick<AssetActivityTotals, ViewSeriesKey>,
): number {
  return activitySeries(mode).reduce((sum, key) => sum + row[key], 0);
}

// ── CSV ───────────────────────────────────────────────────────────────────────────────────

/** A CSV column: its header (the server's `format=csv` header) and the row's field. */
export type CsvColumn<T> = readonly [header: string, key: keyof T & string];

/** The server's columns for each table, in its order (`format=csv`). */
export const ASSET_ACTIVITY_CSV: readonly CsvColumn<AssetActivityDay>[] = [
  ["date", "date"],
  ["views_user", "viewsUser"],
  ["views_mcp", "viewsMcp"],
  ["unique_viewers", "uniqueViewers"],
  ["comments_created", "commentsCreated"],
  ["comments_resolved", "commentsResolved"],
  ["revisions", "revisions"],
];

/** Whether the answer carries the comment and revision counts (see `AssetCollaborationCounts`). */
export function hasCollaborationCounts(
  activity: Pick<AssetActivity, "totals">,
): boolean {
  return activity.totals.commentsCreated !== undefined;
}

/** The asset CSV's columns for an answer: without the comment and revision ones when absent. */
export function assetActivityCsvColumns(
  activity: Pick<AssetActivity, "totals">,
): readonly CsvColumn<AssetActivityDay>[] {
  return hasCollaborationCounts(activity)
    ? ASSET_ACTIVITY_CSV
    : ASSET_ACTIVITY_CSV.filter(([, key]) =>
        (["date", ...ASSET_VIEW_KEYS] as string[]).includes(key),
      );
}

export const PERSONAL_ACTIVITY_CSV: readonly CsvColumn<PersonalActivityDay>[] =
  [
    ["date", "date"],
    ["views_user", "viewsUser"],
    ["views_mcp", "viewsMcp"],
    ["assets_viewed", "assetsViewed"],
    ["comments_created", "commentsCreated"],
    ["comments_resolved", "commentsResolved"],
    ["revisions", "revisions"],
  ];

export const PLATFORM_STATISTICS_CSV: readonly CsvColumn<PlatformStatisticsDay>[] =
  [
    ["date", "date"],
    ["views_user", "viewsUser"],
    ["views_mcp", "viewsMcp"],
    ["unique_viewers", "uniqueViewers"],
    ["active_users", "activeUsers"],
    ["comments_created", "commentsCreated"],
    ["comments_resolved", "commentsResolved"],
    ["revisions", "revisions"],
  ];

/** One CSV field: quoted when it holds a comma, a quote or a line break (RFC 4180). */
function field(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(raw) ? `"${raw.replaceAll('"', '""')}"` : raw;
}

/**
 * The CSV of the rows on screen: a header row and one line per row, CRLF line ends and a final
 * line end (RFC 4180), so the file holds exactly the numbers the screen shows.
 */
export function csvText<T>(
  columns: readonly CsvColumn<T>[],
  rows: readonly T[],
): string {
  const lines = [
    columns.map(([header]) => field(header)).join(","),
    ...rows.map((row) =>
      columns
        .map(([, key]) => field((row as Record<string, unknown>)[key]))
        .join(","),
    ),
  ];
  return `${lines.join("\r\n")}\r\n`;
}

/** The download's file name, e.g. `atlas-activity-30d.csv`. */
export function csvFileName(subject: string, window = STATS_WINDOW): string {
  const safe = subject.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `atlas-${safe || "statistics"}-${window}.csv`;
}

// ── Labels and number formats ─────────────────────────────────────────────────────────────

/** A day as the chart's axis and tooltip name it ("27 Oct"), read as a UTC calendar day. */
export function dayLabel(date: string): string {
  const time = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(time)) return date;
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(time);
}

export function numberLabel(value: number): string {
  return new Intl.NumberFormat().format(value);
}

/** The words every statistics view shares (`conventions/i18n-strings`). */
export const STATS_LABELS = {
  window: "Last 30 days",
  download: "Download CSV",
  loading: "Loading activity…",
  views: "Views",
  viewsUser: "Views by people",
  viewsMcp: "Reads through MCP",
  uniqueViewers: "Unique readers",
  assetsViewed: "Items viewed",
  activeUsers: "Active people",
  commentsCreated: "Comments",
  commentsResolved: "Resolved comments",
  revisions: "Revisions",
  metric: "Measure",
  value: "Last 30 days",
  /** The eye count's spoken text. */
  viewCount: (n: number) =>
    `${numberLabel(n)} ${n === 1 ? "view" : "views"} in the last 30 days`,
} as const;
