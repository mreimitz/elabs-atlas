/**
 * DG-295 (b): the story readiness report, `GET /api/v1/stories/{documentId}/readiness`.
 *
 * What it is. Before a session an author asks what will not work. The report runs the DG-288
 * resolver in check mode for the reader (`createStoryResolution(...).inspect`: the same
 * policy-checked source selection as the manifest, one read transaction, nothing written), asks
 * link-info whether each demo may be framed, reads each video scene's source and poster, and
 * walks every route, the default route first. It is computed on request and never stored; no
 * session, audit or cache row is written. It needs read permission on the story; an unknown,
 * deleted, unreadable or non-story id is the uniform `not-found`, as the manifest is.
 *
 * Rows. Per route `{ id, title, default, ready, problems }`; each problem is
 * `{ class, cause, stop, position, sceneId?, stopId?, source?, blocking, fix }`:
 * - `stop` the 1-based place of the authored route stop the problem sits under, `position` the
 *   1-based place of the scene in the route's played order (the scenes the stops open, linked
 *   sections expanded), null when the stop opens nothing or the scene is a section detail;
 * - `sceneId` the scene or instance key, except on `restricted` rows (no title, key or id of a
 *   target the reader may not read is ever sent); `stopId` the authored stop on `unreachable`
 *   rows; `source` the linked source story on `source-changed` rows (readable by definition);
 * - `blocking` false only for `source-changed` (informational, never blocking, S9).
 * A key opened by two stops of one route is reported once, at its first place.
 *
 * Classes and causes (the item's seven):
 * - `unavailable`: `withdrawn` (the source is in the Trash) or `missing` (the reference names
 *   nothing readable of the right shape);
 * - `restricted`: `restricted` (the reader cannot read a transitive asset or linked source);
 * - `demo-unframeable`: `refused` (link-info `frameable === false`; not for a demo set to open
 *   in a new tab, `open: tab`, DG-622) or `address` (link-info refuses the address: not https, a
 *   private or loopback host, a port it does not allow);
 * - `media-missing`: `source` (the video names no https address) or `poster` (no https poster;
 *   the presenter shows the poster when the video cannot play, study 7);
 * - `unreachable`: `unknown` or `empty-section` (src/spec/story-reachability.mjs, shared with
 *   MCP `story` (verb validate));
 * - `source-changed`: `republished` (the source of a linked instance, a shared section or,
 *   DG-613, a scene or route of another story, moved past the revision the story pins,
 *   `observe.changed`);
 * - `over-budget`: the budget exceeded (`embeds`, `pins`, `sourceBytes`, `resolvedBytes`,
 *   `includeDepth`) or `cycle`, the limit named in the fix;
 * - `unfinished`: `required-region` (owner ruling 2026-11-09: a slide of the story itself saved
 *   with an empty required region; the fix names the slide. An approval is refused until it is
 *   filled. A slide on no route is listed under the default route's first stop, without a place.)
 *   `required-input`: a shared section saved with an empty required input (L-502), which an
 *   approval refuses just the same; the fix names the section and the input.
 *
 * What it cannot prove. `scope` is always `"this-device"`: the server cannot see the
 * audience's network, a second screen or the devices in the room, and `notChecked` names those
 * checks; it gains `demo-framing` when link-info is not configured, was busy or rate-limited,
 * could not reach a demo, or the story has more distinct demo addresses than one report asks
 * (`MAX_DEMO_CHECKS`, inside link-info's per-person burst). The UI says "Ready on this
 * device" for an empty report, never "Ready everywhere".
 */
import {
  unreachableStops,
  routeStops,
} from "../../src/spec/story-reachability.mjs";
import { LinkInfoError } from "./link-info.mjs";
import { unfinishedArea, unfinishedInput } from "./story-save-problems.mjs";
import { DEFAULT_STORY_VIEW } from "./story-resolution.mjs";

export const READINESS_CLASSES = Object.freeze([
  "unavailable",
  "restricted",
  "demo-unframeable",
  "media-missing",
  "unreachable",
  "source-changed",
  "over-budget",
  "unfinished",
]);
export const ALWAYS_NOT_CHECKED = Object.freeze([
  "network-reach",
  "second-screen",
  "audience-devices",
]);
/** Distinct demo addresses one report asks link-info about (its burst is 30 per person). */
export const MAX_DEMO_CHECKS = 20;
const DEMO_CONCURRENCY = 4;
/** The schema's bound on a route title and a stop id (the manifest's text limit). */
const MAX_TEXT = 400;

/**
 * The over-budget repair per budget, naming its limit; with no limit known (the resolver
 * reported none) the same advice without a number.
 */
const BUDGET_FIX = Object.freeze({
  embeds: (limit) =>
    limit === null
      ? "The story embeds more stops and shared sections than one story may. Remove some, or split the story."
      : `The story embeds more than ${limit} stops and shared sections. Remove some, or split the story.`,
  pins: (limit) =>
    limit === null
      ? "One story text refers to more documents than one story may. Remove some references, or move stops into a shared section."
      : `One story text refers to more than ${limit} documents. Remove some references, or move stops into a shared section.`,
  sourceBytes: (limit) =>
    limit === null
      ? "The linked stories add up to more text than one story may. Link fewer or smaller sections."
      : `The linked stories add up to more than ${Math.round(limit / 1_000_000)} MB of text. Link fewer or smaller sections.`,
  resolvedBytes: (limit) =>
    limit === null
      ? "The resolved stops add up to more than one story may. Link fewer or smaller sections."
      : `The resolved stops add up to more than ${Math.round(limit / 1_000_000)} MB. Link fewer or smaller sections.`,
  includeDepth: (limit) =>
    limit === null
      ? "Shared sections nest deeper than one story may. Link this section from a higher level, or copy it."
      : `Shared sections nest more than ${limit} levels deep. Link this section from a higher level, or copy it.`,
  cycle: () =>
    "This shared section leads back to a story that already contains it. Remove the link.",
});

export const READINESS_FIX = Object.freeze({
  unavailable:
    "The source was deleted or withdrawn. Replace the stop, remove it, or keep it as unavailable (its fallback shows).",
  restricted:
    "You, or the people you present to, cannot read this stop's source. Ask its owner for access, or remove the stop.",
  "demo-unframeable": {
    refused:
      "The site refuses to be shown inside another page. Switch the stop to open in a new tab, or add a fallback picture.",
    address:
      "This demo address cannot be shown. Use a public https address, or switch the stop to open in a new tab.",
  },
  "media-missing": {
    source:
      "The video has no https address yet. Add the video's link, or remove the stop.",
    poster:
      "The video has no https poster picture, so nothing shows when it cannot play. Add a poster.",
  },
  unfinished: (sentence) =>
    `${sentence} Fill it or remove the stop. Until then the story cannot be approved or published, and readers keep any version already published.`,
  "source-changed":
    "The story it comes from was republished since this story last saved it. Open source to see what changed, then Preview my story.",
});

const isHttps = (value) => {
  if (typeof value !== "string" || !value) return false;
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
};

/**
 * A row's header already names its stop ("Stop 3 / Pricing"), so a slide's row says only what is
 * missing ("The content area is empty.") and a section's only its input ("Customer name needs a
 * value."). A row without a place keeps the whole sentence.
 */
const unfinishedRow =
  (sceneId, cause = "required-region") =>
  (sentence) => ({
    class: "unfinished",
    cause,
    ...(sceneId === null ? {} : { sceneId }),
    fix: READINESS_FIX.unfinished(
      sceneId === null
        ? sentence
        : cause === "required-region"
          ? unfinishedArea(sentence)
          : unfinishedInput(sentence),
    ),
  });

/** A shared section waits for an input of its own; a slide for a region. */
const unfinishedCause = (key, sections) =>
  sections.has(key) ? "required-input" : "required-region";

/**
 * The problems of one manifest key (scene or instance), in the reader's terms; `framing`
 * url -> "ok" | "refused" | "address" | "unchecked".
 */
function problemsOf(key, input) {
  const { entries, settled, changed, framing } = input;
  const entry = input.scenes.get(key) ?? input.sections.get(key) ?? null;
  if (!entry) return [];
  if (entry.status !== "ok") {
    const status = entry.status;
    if (status === "restricted")
      return [{ class: "restricted", cause: "restricted" }];
    if (status === "withdrawn" || status === "missing")
      return [{ class: "unavailable", cause: status, sceneId: key }];
    const seen = settled.get(key);
    const budget = status === "cycle" ? "cycle" : (seen?.budget ?? "embeds");
    const limit = seen?.limit ?? null;
    return [
      {
        class: "over-budget",
        cause: budget,
        sceneId: key,
        fix: BUDGET_FIX[budget](limit),
      },
    ];
  }
  const out = (input.unfinished?.get(key) ?? []).map(
    unfinishedRow(key, unfinishedCause(key, input.sections)),
  );
  if (input.sections.has(key) && changed.has(key))
    out.push({
      class: "source-changed",
      cause: "republished",
      sceneId: key,
      source: entry.documentId,
      blocking: false,
    });
  const own = entries.get(key);
  if (own?.type === "demo") {
    const state = framing.get(String(own.entry.ref ?? ""));
    // DG-622: a demo set to open in a new tab is never framed, so a refusal is no problem; an
    // address the player will not open stays a problem either way.
    const tabbed = own.entry.open === "tab";
    if ((state === "refused" && !tabbed) || state === "address")
      out.push({
        class: "demo-unframeable",
        cause: state,
        sceneId: key,
        fix: READINESS_FIX["demo-unframeable"][state],
      });
  }
  if (own?.type === "video") {
    if (!isHttps(own.entry.src))
      out.push({
        class: "media-missing",
        cause: "source",
        sceneId: key,
        fix: READINESS_FIX["media-missing"].source,
      });
    if (!isHttps(own.entry.poster))
      out.push({
        class: "media-missing",
        cause: "poster",
        sceneId: key,
        fix: READINESS_FIX["media-missing"].poster,
      });
  }
  return out;
}

/**
 * The pure report over a resolver inspection (`resolution.inspect`) plus demo framing states.
 * `input` `{ manifest, envelope, entries, settled, changed, framing, notChecked, view,
 * checkedAt }`.
 */
export function readinessReport(input) {
  const { manifest, envelope } = input;
  const scenes = new Map(manifest.scenes.map((s) => [s.id, s]));
  const sections = new Map(manifest.sections.map((s) => [s.id, s]));
  const ctx = { ...input, scenes, sections };
  const unreachable = new Map(
    unreachableStops(envelope).map((r) => [r.route, r.unreachable]),
  );
  // Listed under the default route when no route reaches the slide, or it has no id.
  const onARoute = new Set();
  const stopRoutes = routeStops(envelope);
  for (const route of stopRoutes)
    for (const stop of route.stops)
      for (const key of stop.keys) onARoute.add(key);
  // A section this reader may not read says nothing here: its input's name is its source's.
  const offRoutes = [...(input.unfinished ?? new Map())].filter(
    ([key]) =>
      !onARoute.has(key) && (sections.get(key)?.status ?? "ok") === "ok",
  );
  const routes = stopRoutes.map((route) => {
    const problems = [];
    const reported = new Set();
    let position = 0;
    // Every key counts toward the played order; each is reported once per route.
    const visit = (key, stop, detail) => {
      const section = sections.get(key);
      const readableSection = section?.status === "ok";
      const at = detail || readableSection ? null : ++position;
      if (!reported.has(key)) {
        reported.add(key);
        for (const problem of problemsOf(key, ctx))
          problems.push({ ...problem, stop, position: at });
      }
      if (readableSection) {
        for (const inner of section.scenes ?? []) visit(inner, stop, detail);
        for (const inner of section.details ?? []) visit(inner, stop, true);
      }
    };
    for (const stop of route.stops)
      for (const key of stop.keys) visit(key, stop.position, false);
    if (route.default)
      for (const [key, sentences] of offRoutes)
        for (const sentence of sentences)
          problems.push({
            ...unfinishedRow(key, unfinishedCause(key, sections))(sentence),
            stop: 1,
            position: null,
          });
    for (const u of unreachable.get(route.route) ?? [])
      problems.push({
        class: "unreachable",
        cause: u.cause,
        stop: u.position,
        position: null,
        stopId: u.stop.slice(0, MAX_TEXT),
        fix: u.fix,
      });
    const rows = problems
      .map((p) => ({
        ...p,
        blocking: p.blocking ?? true,
        fix: p.fix ?? READINESS_FIX[p.class],
      }))
      .sort((a, b) => a.stop - b.stop);
    return {
      id: route.route,
      title: route.title.slice(0, MAX_TEXT),
      default: route.default,
      ready: rows.every((row) => !row.blocking),
      problems: rows.map(order),
    };
  });
  return {
    story: manifest.story,
    title: manifest.title,
    revisionId: manifest.revisionId,
    ...(manifest.publicationId
      ? { publicationId: manifest.publicationId }
      : {}),
    view: input.view,
    checkedAt: input.checkedAt,
    scope: "this-device",
    ready: routes.every((route) => route.ready),
    routes,
    notChecked: [...ALWAYS_NOT_CHECKED, ...(input.notChecked ?? [])],
  };
}

/** A stable key order for one row (the response shape the schema declares). */
const order = (row) => ({
  class: row.class,
  cause: row.cause,
  stop: row.stop,
  position: row.position,
  ...(row.sceneId !== undefined ? { sceneId: row.sceneId } : {}),
  ...(row.stopId !== undefined ? { stopId: row.stopId } : {}),
  ...(row.source !== undefined ? { source: row.source } : {}),
  blocking: row.blocking,
  fix: row.fix,
});

/** Runs `work` over `items` with at most `limit` at once. */
async function pool(items, limit, work) {
  let next = 0;
  const lanes = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) await work(items[next++]);
    },
  );
  await Promise.all(lanes);
}

/**
 * `createStoryReadiness({ resolution, linkInfo, clock })`: `resolution` the DG-288 service
 * (`createStoryResolution`), `linkInfo` the DG-283 service (`createLinkInfo`; absent means
 * demo framing is not checked). `check({ actor, documentId, view })` returns the report.
 */
export function createStoryReadiness(config) {
  const { resolution, linkInfo } = config;
  const clock = config.clock ?? Date.now;
  const maxDemoChecks = config.maxDemoChecks ?? MAX_DEMO_CHECKS;
  if (typeof resolution?.inspect !== "function")
    throw new TypeError("story readiness requires a story resolution");
  return Object.freeze({
    async check({ actor, documentId, view }) {
      const seen = await resolution.inspect({ actor, documentId, view });
      const readable = new Set(
        seen.manifest.scenes.filter((s) => s.status === "ok").map((s) => s.id),
      );
      const urls = [
        ...new Set(
          [...seen.entries]
            .filter(([key, e]) => e.type === "demo" && readable.has(key))
            .map(([, e]) => String(e.entry.ref ?? "")),
        ),
      ];
      const framing = new Map();
      const notChecked = new Set();
      if (urls.length > 0 && typeof linkInfo?.lookup !== "function")
        notChecked.add("demo-framing");
      else {
        if (urls.length > maxDemoChecks) notChecked.add("demo-framing");
        await pool(
          urls.slice(0, maxDemoChecks),
          DEMO_CONCURRENCY,
          async (url) => {
            try {
              const info = await linkInfo.lookup({ actor, url });
              if (info?.frameable === false) framing.set(url, "refused");
              else if (info?.frameable === true) framing.set(url, "ok");
              else notChecked.add("demo-framing");
            } catch (error) {
              if (error instanceof LinkInfoError && error.code === "disallowed")
                framing.set(url, "address");
              else notChecked.add("demo-framing");
            }
          },
        );
      }
      return readinessReport({
        ...seen,
        framing,
        notChecked: [...notChecked],
        view: view ?? DEFAULT_STORY_VIEW,
        checkedAt: new Date(clock()).toISOString(),
      });
    },
  });
}
