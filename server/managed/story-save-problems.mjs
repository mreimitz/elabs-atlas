import { compileStory } from "./story-envelope.mjs";
import { slideShownName } from "./story-slide-name.mjs";
import { parsePresentation } from "./story-source.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * Why a story's save was refused, in plain words and naming the slide. The save's 422 stays
 * `validation-failed`; its `error` text grows these sentences (as a product file's does,
 * `routes/products.mjs`), so a client that reads only the code behaves as before.
 *
 * What may be said: the saver sent this text, so a slide's place and title and the structure and
 * brand findings about it are their own. A finding of the `references` stage depends on what a
 * reference resolves to, so it keeps a fixed sentence, as the stored diagnostics do
 * (`mapScopedDiagnostic`): it never tells a part that does not exist from one they may not read.
 * A section finding keeps its message, which the server built to be safe (`sectionFinding`).
 */
export const REFUSED_SAVE_PREFIX = "Content failed validation";

const SHOWN_PROBLEMS = 3;
const MAX_TITLE = 40;
const MAX_LABEL = 80;
const MAX_PROBLEM = 400;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g;

function plain(value, max) {
  const text = String(value ?? "")
    .replace(CONTROL, " ")
    .replace(/==/g, "")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

const REQUIRED_REGION = /^Region (.+) of layout (.+) is required\.$/;

const words = (name) => plain(String(name).replace(/[-_]+/g, " "), MAX_LABEL);
const area = (name) => `the ${words(name)} area`;
/** A region's text in a sentence: its title and subtitle are what a person calls them. */
const textOf = (name) =>
  name === "title" || name === "subtitle"
    ? `the ${name}`
    : `the ${words(name)} text`;
const steps = (n) => `${n} step${n === "1" ? "" : "s"}`;

/**
 * The compiler's sentences about a slide, each as a person who never saw the source reads it. The
 * compiler's own messages stay as they are: MCP clients read them. A sentence not listed here is
 * said as the compiler says it.
 */
const SLIDE_SENTENCES = [
  [REQUIRED_REGION, (m) => `${area(m[1])} is empty.`],
  [
    /^Region (.+) has (\d+) characters; the budget is (\d+)\.$/,
    (m) =>
      `${textOf(m[1])} is ${m[2]} characters long; this layout allows ${m[3]}.`,
  ],
  [
    /^Region (.+) has (\d+) characters, over 90 % of its budget of (\d+)\.$/,
    (m) =>
      `${textOf(m[1])} is ${m[2]} characters long; this layout allows ${m[3]}.`,
  ],
  [
    /^A line of (.+) has (\d+) characters; the budget is (\d+)\.$/,
    (m) =>
      `a line of ${area(m[1])} is ${m[2]} characters long; this layout allows ${m[3]}.`,
  ],
  [
    /^A line of (.+) has (\d+) characters, over 90 % of its budget of (\d+)\.$/,
    (m) =>
      `a line of ${area(m[1])} is ${m[2]} characters long; this layout allows ${m[3]}.`,
  ],
  [
    /^:::?(\S+) has (\d+) characters(?:; the budget is|, over 90 % of its budget of) (\d+)\.$/,
    (m) =>
      `the ${words(m[1])} is ${m[2]} characters long; this layout allows ${m[3]}.`,
  ],
  [
    /^Region (.+) has (\d+) lines; the layout allows (\d+)\.$/,
    (m) => `${area(m[1])} has ${m[2]} lines; this layout allows ${m[3]}.`,
  ],
  [
    /^Region (.+) has (\d+) items; at most (\d+)\.$/,
    (m) => `${area(m[1])} has ${m[2]} items; this layout allows ${m[3]}.`,
  ],
  [
    /^Region (.+) has (\d+) items; at least (\d+)\.$/,
    (m) =>
      `${area(m[1])} has ${m[2]} items; this layout needs at least ${m[3]}.`,
  ],
  [
    /^Region (.+) has (\d+) boxes; the layout allows (\d+)\.$/,
    (m) => `${area(m[1])} has ${m[2]} boxes; this layout allows ${m[3]}.`,
  ],
  [
    /^Region (.+) is not positionable; a :::box cannot sit in it\.$/,
    (m) => `${area(m[1])} cannot hold a placed box.`,
  ],
  [
    /^The slide has (\d+) stats; at most (\d+)\.$/,
    (m) => `it has ${m[1]} stats; this layout allows ${m[2]}.`,
  ],
  [
    /^::story step=(\S+) names story step \S+; the story has (\d+) steps?\.$/,
    (m) => `it shows step ${m[1]} of a story that has ${steps(m[2])}.`,
  ],
];

const INSTANCE_PATH = /^Section (?:instance )?([^\s:]+)/;
const FIELD = /^(\S+?)(?: \(“(.+)”\))?$/;

/** An input as the source's author named it. */
function fieldName(field) {
  const m = FIELD.exec(field);
  const name = plain(m?.[2] ?? words(m?.[1] ?? field), MAX_LABEL);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The compiler's sentences about a section; `name` says the section as a person reads it. */
const SECTION_SENTENCES = [
  [
    /^Section instance \S+ is incomplete: input (.+) is required and empty\.$/,
    (m, name) => `${name} needs a value for ${fieldName(m[1])}.`,
  ],
  [
    /^Section instance \S+: input (.+) must be text\.$/,
    (m, name) => `${name} needs text for ${fieldName(m[1])}.`,
  ],
  [
    /^Section instance \S+: input (.+) must be an asset reference \(ws\/…\)\.$/,
    (m, name) =>
      `${name} needs something from the workspace for ${fieldName(m[1])}.`,
  ],
  [
    /^Section instance \S+ sets input (\S+), which .+ does not declare\.$/,
    (m, name) =>
      `${name} sets ${fieldName(m[1])}, which its source no longer asks for.`,
  ],
  [
    /^Section instance \S+ links .+, which is already on its link path/,
    (_, name) => `${name} links back to itself through another shared section.`,
  ],
  [
    /^Section instance \S+ forms a cycle through a part you cannot read\.$/,
    (_, name) => `${name} links back to itself through a part you cannot read.`,
  ],
  [
    /^Section instance \S+ is nested \d+ levels deep; shared sections nest at most (\d+) levels\.$/,
    (m, name) =>
      `${name} is nested too deep; shared sections nest at most ${m[1]} levels.`,
  ],
  [
    /^Section \S+ is not one connected set: /,
    (_, name) => `${name} has scenes that connect to none of the rest.`,
  ],
];

/** The story's parts a sentence names: its slides, its default route, its sections' titles. */
function placesOf(text) {
  if (text === remembered.text) return remembered.places;
  const places = readPlaces(text);
  remembered = { text, places };
  return places;
}

/** The one text last read: a list of findings about one story reads its slides once. */
let remembered = { text: null, places: null };

function readPlaces(text) {
  let slides = [];
  try {
    slides = parsePresentation(text).slides ?? [];
  } catch {
    // Unreadable text has no slides to name; its finding still says what is wrong.
    return { slides, stops: [], sections: [] };
  }
  let story = null;
  try {
    story = compileStory(text, slides).story;
  } catch {
    // A story without a readable envelope has slides but no route to number them on.
  }
  return {
    slides,
    stops:
      story?.routes.find((route) => route.id === story.defaultRoute)?.stops ??
      [],
    sections: story?.sections ?? [],
  };
}

/** The section a finding is about, as a person reads it: its title, in the sentence's quotes. */
function sectionName(sections, id, titleOf) {
  const title = plain(
    titleOf?.(id) ?? sections.find((section) => section.id === id)?.title ?? "",
    MAX_TITLE + 1,
  );
  return title ? quotedTitle(title) : "A shared section";
}

function topOfPath(message) {
  return (
    INSTANCE_PATH.exec(message)?.[1]?.split("/")[0] ??
    /^Section (\S+) is not one/.exec(message)?.[1] ??
    null
  );
}

/**
 * The one place a compiler sentence becomes plain words, for a refused save, readiness and an
 * approval's refusal. A finding of the `references` stage keeps its fixed sentence. `places`
 * (`placesOf`) names a section by title; `titleOf` gives a title the text does not hold. The
 * result about a slide starts in lower case: it follows the slide's name.
 */
function plainWords(issue, places, titleOf) {
  if (issue.stage === "references")
    return "it shows something that does not exist or cannot be read.";
  const message = String(issue.message ?? "");
  for (const [pattern, say] of SECTION_SENTENCES) {
    const m = pattern.exec(message);
    if (m)
      return say(m, sectionName(places.sections, topOfPath(message), titleOf));
  }
  for (const [pattern, say] of SLIDE_SENTENCES) {
    const m = pattern.exec(message);
    if (m) return say(m);
  }
  return message;
}

const capitalised = (text) => text[0].toUpperCase() + text.slice(1);

/**
 * A compiler finding as one whole plain sentence, for what has no slide to lead it. `text`: the
 * story. An approval's refusal and the readiness list say section findings with this.
 */
export function plainFinding(issue, text, titleOf) {
  return capitalised(
    plain(plainWords(issue, placesOf(text), titleOf), MAX_PROBLEM),
  );
}

/** The slide a source offset lies in; null before the first slide (the front matter). */
function slideAt(slides, text, offset) {
  let line = 1;
  for (
    let i = text.indexOf("\n");
    i !== -1 && i < offset;
    i = text.indexOf("\n", i + 1)
  )
    line++;
  let found = null;
  for (const slide of slides) if (slide.line <= line) found = slide;
  return found;
}

/** A title in a sentence, shortened as the studio's own sentences do (`quoted`). */
function quotedTitle(title) {
  const text = plain(title, Infinity);
  return `“${
    text.length > MAX_TITLE
      ? `${text.slice(0, MAX_TITLE - 1).trimEnd()}…`
      : text
  }”`;
}

/**
 * A slide as the sentences say it: the map's own stop number on the default route, led by its
 * name, or its name alone off that route. The studio's number is the one a person can find.
 */
function slideName(slide, { stops }) {
  const name = quotedTitle(slideShownName(slide));
  const at = slide.attributes?.id ? stops.indexOf(slide.attributes.id) : -1;
  return at === -1 ? name : `Stop ${at + 1}, ${name}`;
}

/**
 * The refused story's problems (`inspection`: what `inspect` returned), each `{ message, sceneId,
 * line }`: one sentence naming its slide where it has one, that slide's or section's id for the
 * client to open and the slide's first line (null when it has none). A compile's errors only;
 * warnings do not refuse a save.
 */
export function storySaveProblems(inspection) {
  const text = inspection?.yamlText;
  const issues = [
    ...(inspection?.issues ?? []),
    ...(inspection?.sectionIssues ?? []),
  ].filter((issue) => issue?.severity === "error");
  if (!issues.length || typeof text !== "string") return [];
  const places = placesOf(text);
  const seen = new Set();
  const out = [];
  for (const issue of issues) {
    const start = Array.isArray(issue.range) ? issue.range[0] : null;
    const said = String(issue.message ?? "");
    const section = /^Section /.test(said) ? topOfPath(said) : null;
    const where =
      start === null || section ? null : slideAt(places.slides, text, start);
    const found = plain(plainWords(issue, places), MAX_PROBLEM);
    if (!found) continue;
    const message = where
      ? `${slideName(where, places)}: ${found}`
      : capitalised(found);
    if (seen.has(message)) continue;
    seen.add(message);
    out.push({
      message,
      sceneId: where?.attributes?.id ?? section ?? null,
      line: where?.line ?? null,
    });
  }
  return out;
}

/**
 * The 422's `error` text: the first problems, each sentence once, and how many
 * more there are.
 */
export function storyRefusalMessage(problems) {
  if (!problems?.length) return `${REFUSED_SAVE_PREFIX}.`;
  const messages = [...new Set(problems.map((p) => p.message))];
  const shown = messages.slice(0, SHOWN_PROBLEMS);
  const more = messages.length - shown.length;
  return `${REFUSED_SAVE_PREFIX}: ${shown.join(" ")}${
    more
      ? ` And ${more} more problem${more === 1 ? "" : "s"}; the first ones may hide them.`
      : ""
  }`;
}

/** The shape of a problem's `code` (the contract's `Error.problems` item). */
const PROBLEM_CODE = /^[a-z][a-z0-9-]{0,63}$/;

/** What the 422 says beside its text, for a client to open the slide (`storySaveProblems`). */
export function storyRefusalProblems(problems) {
  return (problems ?? [])
    .slice(0, SHOWN_PROBLEMS)
    .map(({ message, sceneId, line, code }) => ({
      message: message.slice(0, 2000),
      sceneId: sceneId ?? null,
      line: line ?? null,
      // DG-533: a whiteboard problem keeps the dialect's diagnostic code.
      ...(typeof code === "string" && PROBLEM_CODE.test(code) ? { code } : {}),
    }));
}

/**
 * A slide that saved unfinished (owner ruling 2026-11-09): an empty required region is the one
 * L-003 that is a warning (a save's; the same finding at an approval, and every other L-003, is
 * an error). A save stores it with the revision, so what decides an approval and a publication is
 * what the server itself found in that text, never a client's word.
 */
export function isUnfinishedFinding(diagnostic) {
  return (
    diagnostic?.code === "L-003" &&
    (diagnostic.severity === "warning" || diagnostic.severity === "warn")
  );
}

/**
 * The sentence that names an unfinished slide: the map's number and the saver's own title, and the
 * region's name from the template the save compiled against. `issue` has the compiler's message
 * and either its slide's id or, once the save mapped it, a source offset range.
 */
export function unfinishedSentence(text, issue) {
  if (issue?.message?.startsWith("Waiting screen: ")) {
    const region = REQUIRED_REGION.exec(
      issue.message.slice("Waiting screen: ".length),
    )?.[1];
    return `Waiting screen: ${region ? area(region) : "a required area"} is empty.`;
  }
  const places = placesOf(text);
  const region = REQUIRED_REGION.exec(issue?.message ?? "")?.[1];
  const empty = region
    ? `${area(region)} is empty.`
    : "a required area is empty.";
  const start = Array.isArray(issue?.range) ? issue.range[0] : null;
  const where =
    start !== null
      ? slideAt(places.slides, text, start)
      : issue?.slide
        ? places.slides.find((slide) => slide.attributes?.id === issue.slide)
        : null;
  return where ? `${slideName(where, places)}: ${empty}` : `A stop: ${empty}`;
}

/**
 * What is missing, from a slide's sentence, without saying which slide: the presenter already
 * stands on it, and has scenes rather than the studio's stops. `The content area is empty.`
 */
export function unfinishedArea(sentence) {
  const text = String(sentence ?? "");
  return capitalised(text.slice(text.lastIndexOf(": ") + 2));
}

/**
 * A section's empty input without the section's name, for a row whose header already names the
 * stop ("“Customer brief” needs a value for Customer name." -> "Customer name needs a value.",
 * critic round 3, POLISH 5). A sentence of another shape stays whole.
 */
export function unfinishedInput(sentence) {
  const text = String(sentence ?? "");
  const m =
    /^(?:“[^”]*”|A shared section) (needs (?:a value|text|something from the workspace)) for (.+)\.$/.exec(
      text,
    );
  return m ? `${capitalised(m[2])} ${m[1]}.` : text;
}

/** The sentences of a stored revision's unfinished slides, in source order. */
export function unfinishedSlides(revision) {
  const out = [];
  for (const d of revision?.diagnostics ?? [])
    if (isUnfinishedFinding(d) && !out.includes(d.message)) out.push(d.message);
  return out;
}

/**
 * The refusal of an approval or publication of a revision with an unfinished slide, as the other
 * refusals of a story's approval are (`story-sections-refused`, 422 `validation-failed`,
 * "This story cannot be published. Stop 2, “New slide”: the content area is empty."). Null when it has none.
 */
export function unfinishedRefusal(revision) {
  const sentences = unfinishedSlides(revision);
  if (!sentences.length) return null;
  return Object.assign(new StoreError("story-sections-refused"), {
    diagnostics: sentences.map((message) => ({
      stage: "structure",
      code: "L-003",
      severity: "error",
      path: "",
      message,
    })),
  });
}

/**
 * What a stored revision saved without, by the key a readiness row names: `Map` slide id or
 * top-level section id -> sentences. A slide without an id, whose row names no scene, is listed
 * under null. A shared section with an empty required input (L-502) keeps its save as an unfinished
 * slide does and is refused at approval just the same. `titleOf`: a section's title as this reader
 * reads it, which the story's own text may not hold (an instance that takes its source's).
 */
export function unfinishedScenes({ text, diagnostics, titleOf }) {
  const found = new Map();
  const unfinished = (diagnostics ?? []).filter(
    (d) => isUnfinishedFinding(d) || d?.code === "L-502",
  );
  if (!unfinished.length) return found;
  const places = placesOf(text);
  if (!places.slides.length && !places.sections.length) return found;
  const add = (key, sentence) => {
    const list = found.get(key) ?? [];
    if (!list.includes(sentence)) list.push(sentence);
    found.set(key, list);
  };
  for (const d of unfinished) {
    if (d.code === "L-502") {
      const sentence = capitalised(
        plain(plainWords(d, places, titleOf), MAX_PROBLEM),
      );
      add(topOfPath(String(d.message ?? "")), sentence);
      continue;
    }
    const start = Array.isArray(d.range) ? d.range[0] : null;
    add(
      start === null
        ? null
        : (slideAt(places.slides, text, start)?.attributes?.id ?? null),
      d.message,
    );
  }
  return found;
}
