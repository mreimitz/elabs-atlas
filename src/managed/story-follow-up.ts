/**
 * DG-296: the follow-up draft composed from the scenes a story session covered.
 *
 * Pure and React free. The input carries scene identities, titles (or a restricted flag), the order
 * they were covered in, how deep inside a detour each one was, and the names of the routes used. It
 * has no field for notes, timings, durations, dwell times, audience data or the raw navigation
 * path, so none of them can reach the draft (owner decisions S15, S16). Nothing is stored: the
 * caller hands the result to the ordinary document create path, or drops it.
 *
 * Every covered scene becomes one entry: a neutral heading "Scene <n>" (its position among the
 * entries), one `::scene` directive in the grammar of `server/managed/document-references.mjs` (a
 * leaf directive alone on its line, at most three leading spaces), and the Explore deep link
 * `#story/<story>/<scene-key>`. The draft types no scene title: the draft is shared as it stands,
 * and a title written in it would show a reader who may not read the scene what it is called.
 * The directive's live rendering shows the title to a reader who may read the scene and the
 * restricted placeholder, nothing of the scene, to one who may not (criterion 6). A detour is an
 * entry under a "Detour" label one heading level deeper (a list nested four columns deep would
 * turn the directive into code, so the nesting is carried by heading levels). A scene covered
 * twice appears once, at its first position, marked "revisited". A scene the presenter could not
 * show is the entry "A part you could not show", with no directive or link.
 */

/** One covered scene, as the caller learned it from the player. */
export interface FollowUpScene {
  /** The scene's runtime key in the session (the deep link names it; unique per scene). */
  readonly key: string;
  /** The scene's id in its own story (what `::scene{scene=…}` takes). */
  readonly sceneId: string;
  /**
   * The story the scene lives in, when it came in through a shared section (DG-294 provenance);
   * the session's story otherwise.
   */
  readonly sourceStoryId?: string;
  /**
   * The title, or `null` when the presenter could not show the scene (restricted or missing).
   * Only whether it is `null` reaches the draft; the title itself is never written into it.
   */
  readonly title: string | null;
  /** 0 on the route; 1 or more inside a detour (how many Explore detours deep). */
  readonly detourDepth: number;
  /** The route the scene was covered on, when the session used named routes. */
  readonly route?: { readonly id: string; readonly title: string } | null;
}

export interface FollowUpInput {
  /** The story's document id (the one the deep link and the references use). */
  readonly storyId: string;
  readonly storyTitle: string;
  /** Today's date as written in the title, e.g. `2026-11-06`. The caller supplies it. */
  readonly date: string;
  /** The scenes in the order they were first covered, revisits included. */
  readonly covered: readonly FollowUpScene[];
}

export type FollowUpDraft =
  | { readonly kind: "empty"; readonly message: "No scenes covered yet" }
  | {
      readonly kind: "draft";
      readonly title: string;
      readonly markdown: string;
      /** Entries written (distinct scenes). */
      readonly entries: number;
    };

export const EMPTY_FOLLOW_UP_MESSAGE = "No scenes covered yet";
export const RESTRICTED_ENTRY_LABEL = "A part you could not show";
export const FOLLOW_UP_HEADING = "Topics we covered — content stays current";
export const FOLLOW_UP_INTRO =
  "The references below show the current content of each scene, for the people who can read the story.";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The scene id rule of the document grammar (`HEADING_ID_PATTERN`). */
const SCENE_ID = /^[a-z][a-z0-9-]{0,63}$/;
/**
 * One key segment as it goes into the link: percent-encoded (`encodeURIComponent`, plus the
 * parentheses and `*` a Markdown link destination or the encoder leave alone), so a key with any
 * other character keeps its deep link; the player's deep-link parser decodes each segment.
 */
const linkSegment = (part: string) =>
  encodeURIComponent(part).replace(
    /[()*!']/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** Plain one-line text safe in a heading: collapses whitespace and neutralises Markdown syntax. */
function plain(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.replace(/[\\`*_{}[\]<>#|~:]/g, (c) => `\\${c}`);
}

const isoDay = (text: string) => text.replace(/[^0-9A-Za-z-]/g, "");

function headingLevel(depth: number, base: number): number {
  return Math.min(6, base + Math.max(0, depth));
}

function deepLink(storyId: string, key: string): string | null {
  if (!UUID.test(storyId)) return null;
  const parts = key.split("/");
  if (!parts.length || parts.some((p) => !p)) return null;
  return `#story/${storyId}/${parts.map(linkSegment).join("/")}`;
}

/** The `::scene` line, or null when the ids could not be written as a directive the grammar takes. */
function directive(scene: FollowUpScene, storyId: string): string | null {
  const story = scene.sourceStoryId ?? storyId;
  if (!UUID.test(story) || !SCENE_ID.test(scene.sceneId)) return null;
  return `::scene{ref=ws/${story} scene=${scene.sceneId}}`;
}

/**
 * Collapses revisits: the first visit of a scene keeps its place, later visits only mark it.
 * A scene the presenter could not show is keyed by its runtime key like any other.
 */
function collapse(covered: readonly FollowUpScene[]) {
  const seen = new Map<string, { scene: FollowUpScene; revisited: boolean }>();
  for (const scene of covered) {
    const hit = seen.get(scene.key);
    if (hit) hit.revisited = true;
    else seen.set(scene.key, { scene, revisited: false });
  }
  return [...seen.values()];
}

export function composeFollowUp(input: FollowUpInput): FollowUpDraft {
  const entries = collapse(input.covered);
  if (!entries.length)
    return { kind: "empty", message: EMPTY_FOLLOW_UP_MESSAGE };

  const named = entries.some((e) => (e.scene.route?.title ?? "").trim());
  // Scenes sit one level under the section heading, or one under a route heading.
  const sceneBase = 3;
  const title = `Follow-up: ${plain(input.storyTitle) || "Story"} — ${isoDay(input.date)}`;
  const out: string[] = [
    `# ${title}`,
    "",
    FOLLOW_UP_INTRO,
    "",
    `## ${FOLLOW_UP_HEADING}`,
    "",
  ];

  let routeId: string | null | undefined;
  let position = 0;
  for (const { scene, revisited } of entries) {
    position += 1;
    if (named && scene.detourDepth === 0) {
      const id = scene.route?.id ?? null;
      const label = (scene.route?.title ?? "").trim();
      if (id !== routeId) {
        // A scene off any named route ends the route's heading: the next scene back on that
        // route repeats it, so the off-route scene never reads as part of the route.
        if (label) out.push(`### ${plain(label)}`, "");
        routeId = label ? id : null;
      }
    }
    const depth = Math.max(0, Math.floor(scene.detourDepth) || 0);
    const level = headingLevel(depth, named ? sceneBase + 1 : sceneBase);
    const marks: string[] = [];
    if (depth > 0) marks.push("Detour");
    const prefix = marks.length ? `${marks.join(", ")}: ` : "";
    // Never the scene's title (see the header): a neutral label by position.
    const heading =
      scene.title === null ? RESTRICTED_ENTRY_LABEL : `Scene ${position}`;
    out.push(
      `${"#".repeat(level)} ${prefix}${heading}${revisited ? " (revisited)" : ""}`,
      "",
    );
    if (scene.title === null) continue;
    const line = directive(scene, input.storyId);
    if (line) out.push(line, "");
    const link = deepLink(input.storyId, scene.key);
    if (link) out.push(`[Open in Explore](${link})`, "");
  }
  return {
    kind: "draft",
    title,
    markdown: `${out.join("\n").trimEnd()}\n`,
    entries: entries.length,
  };
}

/**
 * The slice of the player's navigation state the adapter reads: the scene it is on, its route, how
 * many detour frames are open. (`Snapshot` and `NavState` of `src/story-player/navigation.ts`
 * satisfy it.) The caller must pass the covered scenes in coverage order, see `coveredFrom`.
 */
export interface CoveredVisit {
  readonly node: string;
  readonly route: string | null;
  readonly stack: { readonly length: number };
}

export interface CoveredSceneInfo {
  readonly sceneId: string;
  readonly sourceStoryId?: string;
  readonly title: string | null;
}

/**
 * Turns the player's visits into composition input. `describe` maps a runtime key to what the
 * caller knows of the scene (`title: null` for a restricted or unavailable one); `routeOf` names a
 * route. Nothing but those fields is read, so a visit that carries a capture, timings or anything
 * else adds nothing to the draft.
 */
export function coveredFrom(
  visits: readonly CoveredVisit[],
  describe: (key: string) => CoveredSceneInfo,
  routeOf: (id: string) => { id: string; title: string } | null,
): FollowUpScene[] {
  return visits.map((v) => {
    const info = describe(v.node);
    return {
      key: v.node,
      sceneId: info.sceneId,
      sourceStoryId: info.sourceStoryId,
      title: info.title,
      detourDepth: v.stack.length,
      route: v.route === null ? null : routeOf(v.route),
    };
  });
}
