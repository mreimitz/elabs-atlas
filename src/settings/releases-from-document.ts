/**
 * A project's releases document (kind `release-notes`, RS-23 contract §6) read as a release
 * timeline, and the one edit *Add release* makes to it. React-free and pure, so the grammar is
 * unit-tested against the contract's fixtures (`scripts/tests/fixtures/release-notes/`).
 *
 * Grammar: each `## <version> — <date>` heading opens a release (version
 * `^v?[0-9][0-9A-Za-z.\-]*$`, date `YYYY-MM-DD`, the dash `—`, `–` or `-`); the bullets below
 * it are its changes, typed by a leading `**New**`, `**Improved**` or `**Fixed**` (else
 * `improved`); other text in the section is the release's note. A heading that does not match
 * is still a release, without the parts it lacks, and keeps its text as `heading`. Releases stay
 * in document order: the document is written newest first, and nothing here sorts it.
 */
import type { ReleaseChange, ReleaseChangeType } from "./release-notes";

export interface DocumentRelease {
  /** The release's version as written (`v0.9.2`, `2.0`), or null when the heading has none. */
  version: string | null;
  /** The release day, `YYYY-MM-DD`, or null when the heading has none. */
  date: string | null;
  /** The text between the heading and the bullets, trimmed; empty when there is none. */
  note: string;
  changes: ReleaseChange[];
  /** The heading's text, present only when it is not a full `<version> — <date>` heading. */
  heading?: string;
}

const VERSION = /^v?[0-9][0-9A-Za-z.-]*$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SEPARATOR = /\s+[—–-]\s+/;
const RELEASE_HEADING = /^##[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const BULLET = /^[ \t]{0,3}[-*+][ \t]+(.*)$/;
const FENCE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const TYPED = /^\*\*(New|Improved|Fixed):?\*\*:?[ \t]*(.*)$/i;
const FRONT_MATTER = /^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

/** A real calendar day in `YYYY-MM-DD`. */
function isDay(text: string): boolean {
  const match = DATE.exec(text);
  if (!match) return false;
  const [y, m, d] = [match[1], match[2], match[3]].map(Number) as [
    number,
    number,
    number,
  ];
  const day = new Date(Date.UTC(y, m - 1, d));
  return (
    day.getUTCFullYear() === y &&
    day.getUTCMonth() === m - 1 &&
    day.getUTCDate() === d
  );
}

/** The version and date a heading names; either is null when it is missing or malformed. */
function headingParts(text: string): {
  version: string | null;
  date: string | null;
} {
  const at = SEPARATOR.exec(text);
  const left = (at ? text.slice(0, at.index) : text).trim();
  const right = at ? text.slice(at.index + at[0].length).trim() : "";
  return {
    version: VERSION.test(left) ? left : null,
    date: isDay(right) ? right : null,
  };
}

function change(text: string): ReleaseChange {
  const typed = TYPED.exec(text.trim());
  if (!typed) return { type: "improved", text: text.trim() };
  return {
    type: (typed[1] ?? "improved").toLowerCase() as ReleaseChangeType,
    text: (typed[2] ?? "").trim(),
  };
}

/** The Markdown without its front matter, if it has one. */
export function releaseDocumentBody(markdown: string): string {
  const match = FRONT_MATTER.exec(markdown);
  return match ? markdown.slice(match[0].length) : markdown;
}

interface Section {
  title: string;
  lines: string[];
}

function sections(markdown: string): Section[] {
  const found: Section[] = [];
  let fence: string | null = null;
  for (const line of releaseDocumentBody(markdown).split(/\r?\n/)) {
    const marker = FENCE.exec(line)?.[1];
    if (marker && (fence === null || marker.startsWith(fence))) {
      fence = fence === null ? marker : null;
      found.at(-1)?.lines.push(line);
      continue;
    }
    const heading = fence === null ? RELEASE_HEADING.exec(line) : null;
    if (heading) found.push({ title: (heading[1] ?? "").trim(), lines: [] });
    else found.at(-1)?.lines.push(line);
  }
  return found;
}

function release(section: Section): DocumentRelease {
  const changes: string[] = [];
  const note: string[] = [];
  // A non-blank line right after a bullet continues it (Markdown's lazy continuation).
  let inBullet = false;
  let fenced = false;
  for (const line of section.lines) {
    if (FENCE.test(line)) fenced = !fenced;
    const bullet = fenced ? null : BULLET.exec(line);
    if (bullet) {
      changes.push(bullet[1] ?? "");
      inBullet = true;
    } else if (line.trim() === "") {
      inBullet = false;
      note.push("");
    } else if (inBullet) {
      changes.push(`${changes.pop() ?? ""} ${line.trim()}`);
    } else note.push(line.trimEnd());
  }
  const { version, date } = headingParts(section.title);
  const entry: DocumentRelease = {
    version,
    date,
    note: note
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    changes: changes.map(change).filter((item) => item.text !== ""),
  };
  if (version === null || date === null) entry.heading = section.title;
  return entry;
}

/** The releases a `release-notes` document lists, in document order (newest first). */
export function releasesFromDocument(markdown: string): DocumentRelease[] {
  return sections(markdown).map(release);
}

/**
 * The version *Add release* proposes: the newest release's version with its final number
 * incremented (`v0.9.2` → `v0.9.3`, `2.0` → `2.1`), else `v0.1.0`. The newest release is the
 * first one with a version, since the document is written newest first.
 */
export function nextReleaseVersion(
  releases: readonly Pick<DocumentRelease, "version">[],
): string {
  const last = releases.find((entry) => entry.version !== null)?.version;
  const final = last ? /(\d+)(?!.*\d)/.exec(last) : null;
  const digits = final?.[1];
  if (!last || !final || !digits) return "v0.1.0";
  const next = String(Number(digits) + 1);
  return `${last.slice(0, final.index)}${next}${last.slice(final.index + digits.length)}`;
}

/** `YYYY-MM-DD` of a moment in the viewer's own time zone (the day they add the release). */
export function releaseDay(at: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export interface InsertedRelease {
  /** The whole document with the new release at the top of its timeline. */
  markdown: string;
  version: string;
  /** The heading line written, `## <version> — <day>`. */
  heading: string;
}

/**
 * *Add release*: `## <next version> — <today>` and one empty bullet, inserted at the top of
 * the body: before the first release heading, or at the end of an introduction when the
 * document has no release yet. Front matter and every other line stay as written.
 */
export function insertRelease(markdown: string, today: Date): InsertedRelease {
  const version = nextReleaseVersion(releasesFromDocument(markdown));
  const heading = `## ${version} — ${releaseDay(today)}`;
  const block = `${heading}\n\n- \n`;
  const body = releaseDocumentBody(markdown);
  const head = markdown.slice(0, markdown.length - body.length);
  const lines = body.split("\n");
  let fence: string | null = null;
  let at = -1;
  for (const [index, line] of lines.entries()) {
    const marker = FENCE.exec(line)?.[1];
    if (marker && (fence === null || marker.startsWith(fence)))
      fence = fence === null ? marker : null;
    else if (fence === null && RELEASE_HEADING.test(line)) {
      at = index;
      break;
    }
  }
  if (at >= 0) {
    const before = lines
      .slice(0, at)
      .map((line) => `${line}\n`)
      .join("");
    const after = lines.slice(at).join("\n");
    return {
      markdown: `${head}${before}${block}\n${after}`,
      version,
      heading,
    };
  }
  const intro = body.replace(/\s+$/, "");
  const lead = intro === "" ? (head === "" ? "" : "\n") : `${intro}\n\n`;
  return {
    markdown: `${head}${lead}${block}`,
    version,
    heading,
  };
}
