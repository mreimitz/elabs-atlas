/**
 * DG-228 D4: a story source's own template pin (`template-version:` in its front matter), read
 * and written as text. Pure: no React, no DOM, no slide renderer, so Properties › Design can
 * use it without loading the compare and the slide player, which it loads only on Compare.
 *
 * DG-329: the same for the design a story or document names (`template:` and `design:`, with
 * their `-version:` pins) and the theme a diagram names (its root `theme:`). Each call changes
 * the fewest lines it can; every other byte, comment and line ending stays.
 */
import { storyFrontMatter } from "../../../server/managed/story-envelope.mjs";

const TOP_KEY = (key: string) => new RegExp(`^${key}\\s*:`);

/** The front matter key that names a design: a story's, or a document's. */
export type DesignKey = "template" | "design";

function frontValue(text: string, key: string): string | null {
  try {
    const data = storyFrontMatter(text)?.document.toJS() as
      Record<string, unknown> | null | undefined;
    const value = data?.[key];
    return typeof value === "string" || typeof value === "number"
      ? String(value).trim() || null
      : null;
  } catch {
    return null;
  }
}

/** The version the story's own front matter pins (`template-version:`), or null. */
export function pinnedVersion(text: string): string | null {
  return frontValue(text, "template-version");
}

/** The design the front matter names, or null: then the tenant's default draws it. */
export function namedDesign(text: string, key: DesignKey): string | null {
  return frontValue(text, key);
}

/** The version the front matter pins its design to (`template-version:`, `design-version:`). */
export function designPin(text: string, key: DesignKey): string | null {
  return frontValue(text, `${key}-version`);
}

/** A value as one YAML scalar: a design's name is plain, anything else stays one scalar. */
const scalar = (value: string) =>
  /^[A-Za-z0-9][\w.-]*$/.test(value) ? value : JSON.stringify(value);

/** `line` with its value replaced: the key's spacing, a trailing comment and a CR kept. */
function withValue(line: string, key: string, value: string): string {
  const match = new RegExp(`^(${key}\\s*:\\s*)(.*?)(\\s+#.*)?(\\r?)$`).exec(
    line,
  );
  return match
    ? `${match[1]}${value}${match[3] ?? ""}${match[4]}`
    : `${key}: ${value}`;
}

const lineEnd = (lines: readonly string[]) =>
  lines.some((line) => line.endsWith("\r")) ? "\r" : "";

/**
 * `text` with its front matter's `<key>-version:` set to `version` (null removes the line). Only
 * that line changes: an existing value is replaced in place, a new line goes right after the
 * name. Without front matter or a named design the text stays.
 */
export function setDesignPin(
  text: string,
  key: DesignKey,
  version: string | null,
): string {
  const front = storyFrontMatter(text);
  if (!front) return text;
  const pin = `${key}-version`;
  const lines = front.source.split("\n");
  const at = lines.findIndex((line) => TOP_KEY(pin).test(line));
  if (version === null) {
    if (at < 0) return text;
    lines.splice(at, 1);
  } else if (at >= 0) {
    lines[at] = withValue(lines[at]!, pin, version);
  } else {
    const named = lines.findIndex((line) => TOP_KEY(key).test(line));
    if (named < 0) return text;
    lines.splice(named + 1, 0, `${pin}: ${version}${lineEnd([lines[named]!])}`);
  }
  return (
    text.slice(0, front.start) +
    lines.join("\n") +
    text.slice(front.start + front.source.length)
  );
}

/** The story's own `template-version:` set to `version` (null removes the line). */
export function setTemplateVersion(
  text: string,
  version: string | null,
): string {
  return setDesignPin(text, "template", version);
}

/**
 * `text` naming the design `name` (null: names none, so the default draws it). One line changes:
 * the name's own in place, a new one after `kind:` or at the top of the front matter. A pin
 * belongs to the design it was set on, so naming another removes it. A document without front
 * matter gets one; a story always has one (it is refused without).
 */
export function setDesignName(
  text: string,
  key: DesignKey,
  name: string | null,
): string {
  const front = storyFrontMatter(text);
  if (!front) {
    if (name === null || key !== "design") return text;
    return `---\ndesign: ${scalar(name)}\n---\n${text.replace(/^\r?\n/, "")}`;
  }
  if (frontValue(text, key) === name) return text;
  const lines = front.source.split("\n");
  const pinAt = lines.findIndex((line) => TOP_KEY(`${key}-version`).test(line));
  if (pinAt >= 0) lines.splice(pinAt, 1);
  const at = lines.findIndex((line) => TOP_KEY(key).test(line));
  if (name === null) {
    if (at >= 0) lines.splice(at, 1);
  } else if (at >= 0) {
    lines[at] = withValue(lines[at]!, key, scalar(name));
  } else {
    const kind = lines.findIndex((line) => TOP_KEY("kind").test(line));
    lines.splice(kind + 1, 0, `${key}: ${scalar(name)}${lineEnd(lines)}`);
  }
  return (
    text.slice(0, front.start) +
    lines.join("\n") +
    text.slice(front.start + front.source.length)
  );
}

/** The theme a diagram's text names at its root, or null: then the default theme draws it. */
export function diagramTheme(text: string): string | null {
  for (const line of text.split("\n")) {
    const match = /^theme\s*:\s*(.*?)(\s+#.*)?\r?$/.exec(line);
    if (match) return match[1]!.replace(/^["']|["']$/g, "").trim() || null;
  }
  return null;
}

/**
 * `text` naming the theme `name` at its root. One line changes: its own in place, else a new one
 * after the leading comments and the first root key (`version:`, `dialect:`, `title:`).
 */
export function setDiagramTheme(text: string, name: string): string {
  if (diagramTheme(text) === name) return text;
  const lines = text.split("\n");
  const at = lines.findIndex((line) => TOP_KEY("theme").test(line));
  if (at >= 0) {
    lines[at] = withValue(lines[at]!, "theme", scalar(name));
    return lines.join("\n");
  }
  const first = lines.findIndex((line) => /^[A-Za-z_][\w-]*\s*:/.test(line));
  lines.splice(first + 1, 0, `theme: ${scalar(name)}${lineEnd(lines)}`);
  return lines.join("\n");
}
