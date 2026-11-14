/** A waiting screen is one static slide body, never a route stop or presenter notes. */
import { stringify } from "yaml";
import {
  parsePresentation,
  EMBED_LEAVES,
  EMBED_CONTAINERS,
} from "./story-source.mjs";

export const MAX_WAITING_SCREEN_LENGTH = 64 * 1024;
const object = (value) =>
  value && typeof value === "object" && !Array.isArray(value);

/** Shape and static-content checks independent of any particular Story design. */
export function validateWaitingScreen(value) {
  if (
    !object(value) ||
    Object.keys(value).some((key) => key !== "source") ||
    typeof value.source !== "string"
  )
    return "The waiting screen must contain one slide source.";
  const source = value.source;
  if (
    !source.trim() ||
    new TextEncoder().encode(source).length > MAX_WAITING_SCREEN_LENGTH
  )
    return "The waiting screen must contain between 1 and 65536 bytes.";
  if (/^\s*---\s*(?:\r?\n|$)/.test(source))
    return "The waiting screen is a slide body, without front matter.";
  const parsed = parsePresentation(`---\nkind: waiting\n---\n${source}`);
  if (parsed.slides.length !== 1)
    return "The waiting screen must contain exactly one slide.";
  const slide = parsed.slides[0];
  if (slide.notes) return "Waiting screens cannot contain presenter notes.";
  if (
    slide.attributes?.attributes?.some(
      (a) => a.key === "hidden" && a.value !== "false",
    )
  )
    return "The waiting screen cannot be hidden.";
  const forbidden = new Set([
    ...EMBED_LEAVES,
    ...EMBED_CONTAINERS,
    "story",
    "scene",
    "section",
    "route",
    "connection",
    "video",
    "demo",
    "notes",
  ]);
  const nodes = (slide.regions ?? []).flatMap((region) => region.nodes ?? []);
  while (nodes.length) {
    const node = nodes.pop();
    if (node.type === "directive" && forbidden.has(node.name))
      return "Waiting screens use static text and design artwork, without media or linked content.";
    if (Array.isArray(node.children)) nodes.push(...node.children);
  }
  return null;
}

export function waitingScreenSource(value) {
  return validateWaitingScreen(value) === null ? value.source : null;
}

/** Supply only compiler-required metadata; never copy a story's notes or private fields. */
export function waitingScreenDocument(source, template = {}) {
  const name =
    typeof template.template === "string"
      ? template.template
      : template.template?.name;
  const version = template.version ?? template.template?.version;
  const kinds = template.kinds ?? {};
  const kind = Array.isArray(kinds)
    ? kinds[0]
    : Object.entries(kinds).map(([id, value]) => ({ id, ...value }))[0];
  const meta = { kind: kind?.id ?? "waiting", title: "Waiting screen" };
  for (const field of kind?.fields ?? []) meta[field] = "";
  if (name) meta.template = name;
  if (version) meta["template-version"] = version;
  return `---\n${stringify(meta)}---\n${source}`;
}

/** Extract the source edited by an ordinary single-slide editor. */
export function waitingScreenBody(text) {
  if (typeof text !== "string") return null;
  const header = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  const body = header ? text.slice(header[0].length) : text;
  return validateWaitingScreen({ source: body }) === null ? body : null;
}
