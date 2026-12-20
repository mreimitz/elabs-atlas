/**
 * DG-228 D4: a story source's own template pin (`template-version:` in its front matter), read
 * and written as text. Pure: no React, no DOM, no slide renderer, so Properties › Design can
 * use it without loading the compare and the slide player, which it loads only on Compare.
 *
 * DG-329: the same for the design a story or document names (`template:` and `design:`, with
 * their `-version:` pins, or DG-547 the `package-version:` pin of the theme package the design is
 * in) and the theme a diagram names (its root `theme:`). Each call changes
 * the fewest lines it can; every other byte, comment and line ending stays.
 */
import { storyFrontMatter } from "../../../server/managed/story-envelope.mjs";

const TOP_KEY = (key: string) => new RegExp(`^${key}\\s*:`);

/** DG-547: the pin of the theme package a design is in, the same key for both. */
const PACKAGE_PIN = "package-version";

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

/** DG-547: the theme package version the front matter pins (`package-version:`), or null. */
export function packagePin(text: string): string | null {
  return frontValue(text, PACKAGE_PIN);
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
 * `text` with one pin: `pin` set to `version`, or none at all (null). A story or document holds one
 * pin, its design's own version or its theme package's, so writing either takes the other's line
 * away in the same change. An existing pin's line is rewritten in place, its comment kept; a new
 * line goes right after the design's name. Without front matter or a named design the text stays.
 */
function writePin(
  text: string,
  key: DesignKey,
  pin: string,
  version: string | null,
): string {
  const front = storyFrontMatter(text);
  if (!front) return text;
  const lines = front.source.split("\n");
  const held = [pin, `${key}-version`, PACKAGE_PIN].filter(
    (name, index, all) => all.indexOf(name) === index,
  );
  const isPin = (line: string) => held.some((name) => TOP_KEY(name).test(line));
  // The line that stays: this pin's own before the other's.
  const kept =
    version === null
      ? undefined
      : held.find((name) => lines.some((line) => TOP_KEY(name).test(line)));
  const at = kept ? lines.findIndex((line) => TOP_KEY(kept).test(line)) : -1;
  if (version !== null) {
    if (kept)
      lines[at] = withValue(lines[at]!, kept, version).replace(kept, pin);
    else {
      const named = lines.findIndex((line) => TOP_KEY(key).test(line));
      if (named < 0) return text;
      const line = `${pin}: ${version}${lineEnd([lines[named]!])}`;
      lines.splice(named + 1, 0, line);
      return withFront(text, front, lines);
    }
  }
  return withFront(
    text,
    front,
    lines.filter((line, index) => index === at || !isPin(line)),
  );
}

/** `text` with its front matter's lines replaced by `lines`. */
function withFront(
  text: string,
  front: { start: number; source: string },
  lines: readonly string[],
): string {
  return (
    text.slice(0, front.start) +
    lines.join("\n") +
    text.slice(front.start + front.source.length)
  );
}

/**
 * `text` pinned to a version of the design itself (`<key>-version:`), or following the latest
 * (null): that takes either pin away.
 */
export function setDesignPin(
  text: string,
  key: DesignKey,
  version: string | null,
): string {
  return writePin(text, key, `${key}-version`, version);
}

/**
 * DG-547: `text` pinned to a version of the theme package its design is in (`package-version:`),
 * or following the latest (null).
 */
export function setPackagePin(
  text: string,
  key: DesignKey,
  version: string | null,
): string {
  return writePin(text, key, PACKAGE_PIN, version);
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
  const lines = front.source
    .split("\n")
    .filter(
      (line) =>
        !TOP_KEY(`${key}-version`).test(line) &&
        !TOP_KEY(PACKAGE_PIN).test(line),
    );
  const at = lines.findIndex((line) => TOP_KEY(key).test(line));
  if (name === null) {
    if (at >= 0) lines.splice(at, 1);
  } else if (at >= 0) {
    lines[at] = withValue(lines[at]!, key, scalar(name));
  } else {
    const kind = lines.findIndex((line) => TOP_KEY("kind").test(line));
    lines.splice(kind + 1, 0, `${key}: ${scalar(name)}${lineEnd(lines)}`);
  }
  return withFront(text, front, lines);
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

/**
 * DG-611: a diagram's or illustration's own design choice. A name sets `theme:`; null removes the
 * line so the asset follows its folder (the nearest folder's design system, else the default).
 */
export function setDiagramThemeChoice(
  text: string,
  name: string | null,
): string {
  if (name !== null) return setDiagramTheme(text, name);
  const lines = text.split("\n");
  const at = lines.findIndex((line) => TOP_KEY("theme").test(line));
  if (at < 0) return text;
  lines.splice(at, 1);
  return lines.join("\n");
}
