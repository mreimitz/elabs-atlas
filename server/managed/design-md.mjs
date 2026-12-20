/**
 * DG-607: a design system as DESIGN.md, the Markdown file design tools read (RS-50, owner
 * decision 3 of 2026-12-19: DESIGN.md is the first export). Pure: no I/O, no clock, no network.
 *
 * - `designMdData(system)` reads the parts of one `DesignSystem` body (`systemDetail`,
 *   design-systems.mjs) into `DesignMdData`, the data the file carries.
 * - `designMdOf(system)` writes that data as DESIGN.md text.
 * - `parseDesignMd(text)` reads DESIGN.md text back into `DesignMdData` plus `problems`. It is
 *   the parser DG-609 (start a design system from DESIGN.md) reuses, so it reads any file of
 *   this layout, not only this writer's exact bytes: CRLF or CR line ends, a byte order mark,
 *   trailing spaces, extra blank lines, columns in another order, `Colors` for `Colours`, and a
 *   missing optional section are all read. It never throws: whatever it cannot read becomes a
 *   problem and the rest is still answered.
 *
 * The layout (the community DESIGN.md layout: a title, then Brand, Colours, Typography, Logos,
 * Artwork and Rules):
 *
 *   # <name> (version <version>)          the version part only when the system has one
 *   <one line saying where the file came from>
 *   ## Brand                               - Name: / - Package name: / - Version: / - Description:
 *   ## Colours                             | Role | Name | Light | Dark |   (HEX per mode)
 *   ## Typography                          | Use | Family | Weights | Embedding | Licence |
 *   ### Type scale                         | Step | Surface | Size | Leading | Weight | Family |
 *   ## Logos                               | Ground | Name | Slug | Format |  (light, dark, other)
 *   ## Artwork                             | Slug | Name | Kind | Format | Description |
 *   ## Rules                               - one rule per item
 *
 * An empty table is written as "None."; the type scale subsection is left out when the system
 * has no steps. An empty cell is null. The output is deterministic (the read's own order, no
 * dates), uses LF line ends and ends in exactly one newline.
 *
 * Text from people (labels, descriptions, family names, licences) is data, never Markdown: every
 * character that could change the structure (`\` `` ` `` `*` `_` `[` `]` `<` `>` `|` `&` `~`
 * `#`, and `-` `+` `=` or `1.` at the start of a value) is backslash-escaped, runs of whitespace
 * (line breaks too) become one space, and lengths are capped as the read caps them (labels
 * 2000, descriptions 4000 code points).
 *
 * Rules are only what the read holds, never invented: the contrast thresholds of the pairs it
 * measured and each pair below its threshold, the logo clear space, sizes and minimum width,
 * and each named typeface that is neither embedded nor a system font.
 *
 * DesignMdData = {
 *   name: string | null,              // the system's label
 *   packageName: string | null,       // the package's name (`harbour`), `base` for base
 *   version: string | null,
 *   description: string | null,
 *   colours: [{ role, label, light, dark }],           // light, dark: "#rrggbb" or null
 *   type: [{ use, family, weights: [{ weight, style }], embedding, licence }],
 *                                     // use: "Headings" | "Text" | …, style "normal" | "italic",
 *                                     // embedding "embedded" | "system" | "missing"
 *   scale: [{ label, surface, size, leading, unit, weight, family }],   // unit "px" | "pt"
 *   logos: { light: Logo | null, dark: Logo | null, others: Logo[] },
 *   artwork: [{ slug, label, kind, format, description }],
 *   rules: string[],
 * }
 * Logo = { slug, label, format }; format is "svg" | "png" | "jpeg" | "webp" | null.
 * `parseDesignMd` adds `problems: [{ line, message }]` (line 1-based, null for the whole text).
 */
import { roleLabel } from "./design-system-roles.mjs";

/** The one export format this item builds (owner decision 3); the others are later items. */
export const DESIGN_MD_FORMAT = "design-md";
export const DESIGN_MD_FILENAME = "DESIGN.md";
export const DESIGN_MD_MEDIA_TYPE = "text/markdown; charset=utf-8";
/** The most characters `parseDesignMd` reads; the rest is a problem, never read. */
export const MAX_DESIGN_MD_CHARS = 1_000_000;
/** The most rows one table, and the most items the rules, carry (each way). */
export const MAX_DESIGN_MD_ROWS = 1000;
/** The most problems one parse lists. */
export const MAX_DESIGN_MD_PROBLEMS = 100;

const MAX_LABEL = 2000;
const MAX_DESCRIPTION = 4000;
const MAX_NAME = 200;
const MAX_VERSION = 64;
const MAX_SLUG = 64;
const MAX_WORD = 40;
const FORMATS = Object.freeze(["svg", "png", "jpeg", "webp"]);
const EMBEDDING_WORDS = Object.freeze({
  embedded: "embedded",
  system: "system font",
  missing: "not embedded",
});
const KIND_ORDER = Object.freeze(["text", "large", "graphic"]);
const KIND_NOUN = Object.freeze({
  text: "text",
  large: "large text",
  graphic: "graphics",
});
const SCHEMES = Object.freeze(["light", "dark"]);
const INTRO =
  "Design system exported from Atlas. Colours are HEX, for light mode and dark mode.";

// ---------------------------------------------------------------------------------------------
// Shared text handling

/** At most `max` code points (the contract counts code points). */
const clip = (value, max) => [...value].slice(0, max).join("");

/**
 * One line of text: whitespace runs (line breaks too) as one space, trimmed, capped; null when
 * nothing is left. The writer and the parser both read text through it, so a round trip is exact.
 */
function text(value, max = MAX_LABEL) {
  if (typeof value !== "string") return null;
  const one = clip(value.replace(/\s+/gu, " ").trim(), max).trim();
  return one === "" ? null : one;
}

const SPECIAL = /[\\`*_[\]<>|&~#]/g;
/** Text as Markdown that reads back as the same characters and never as structure. */
function escape(value) {
  return value
    .replace(SPECIAL, (c) => `\\${c}`)
    .replace(/^([-+=])/, "\\$1")
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2");
}
/** CommonMark backslash escapes (any ASCII punctuation) back to the character. */
const unescape = (value) => value.replace(/\\([!-/:-@[-`{-~])/g, "$1");

const hexOf = (value) => {
  if (typeof value !== "string") return null;
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  const digits = match[1].toLowerCase();
  return `#${digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits}`;
};
const formatOf = (value) => {
  const word = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (word === "jpg") return "jpeg";
  return FORMATS.includes(word) ? word : null;
};
const isCount = (value, max) =>
  Number.isFinite(value) && value >= 0 && value <= max;
/** A size the parser reads back exactly: plain decimal digits, at most 10000. */
const isMeasure = (value) =>
  isCount(value, 10000) && /^\d+(?:\.\d+)?$/.test(String(value));
const ratioText = (n) => `${Math.round(n * 10) / 10}:1`;
const list = (value) => (Array.isArray(value) ? value : []);

// ---------------------------------------------------------------------------------------------
// The writer

/** The `DesignMdData` of one `DesignSystem` body. Missing or malformed parts read as empty. */
export function designMdData(system) {
  const body = system && typeof system === "object" ? system : {};
  const colours = colourData(body.colours);
  const type = typeData(body.type);
  const logos = logoData(body.logos);
  return {
    name: text(body.label) ?? text(body.name),
    packageName: text(body.name, MAX_SLUG),
    version: text(body.version, MAX_VERSION),
    // The body's description is already the readable one (the package's, else its theme's).
    description: text(body.description, MAX_DESCRIPTION),
    colours,
    type,
    scale: scaleData(body.type),
    logos,
    artwork: artworkData(body.artwork),
    rules: rulesOf(body, colours, type),
  };
}

function colourData(part) {
  const rows = [];
  const seen = new Set();
  for (const family of list(part?.families))
    for (const group of list(family?.groups))
      for (const row of list(group?.rows)) {
        const role = text(row?.role, MAX_NAME);
        if (!role || seen.has(role) || rows.length >= MAX_DESIGN_MD_ROWS)
          continue;
        seen.add(role);
        rows.push({
          role,
          label: text(row.label) ?? text(roleLabel(role)) ?? role,
          light: hexOf(row.light?.hex),
          dark: hexOf(row.dark?.hex),
        });
      }
  return rows;
}

function weightsOf(weights) {
  const out = [];
  const seen = new Set();
  for (const w of list(weights)) {
    if (!Number.isInteger(w?.weight) || w.weight < 1 || w.weight > 1000)
      continue;
    const style = w.style === "italic" ? "italic" : "normal";
    const id = `${w.weight}:${style}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ weight: w.weight, style });
  }
  return out;
}

function typeData(part) {
  const rows = [];
  for (const family of list(part?.families)) {
    const name = text(family?.family, MAX_NAME);
    if (!name || rows.length >= MAX_DESIGN_MD_ROWS) continue;
    rows.push({
      use: text(family.label, MAX_NAME) ?? text(family.role, MAX_NAME),
      family: name,
      weights: weightsOf(family.weights),
      embedding:
        family.embedded === true
          ? "embedded"
          : family.system === true
            ? "system"
            : "missing",
      licence: text(family.licence),
    });
  }
  return rows;
}

function scaleData(part) {
  const rows = [];
  for (const step of list(part?.scale)) {
    const label = text(step?.label, MAX_NAME);
    const unit = step?.unit === "pt" ? "pt" : step?.unit === "px" ? "px" : null;
    if (!label || !unit || !isMeasure(step.size)) continue;
    if (rows.length >= MAX_DESIGN_MD_ROWS) break;
    rows.push({
      label,
      surface: text(step.surface, MAX_WORD),
      size: step.size,
      leading: isMeasure(step.leading) ? step.leading : null,
      unit,
      weight:
        Number.isInteger(step.weight) && step.weight >= 1 && step.weight <= 1000
          ? step.weight
          : null,
      family: text(step.family, MAX_NAME),
    });
  }
  return rows;
}

function logoOf(variant) {
  const slug = text(variant?.id, MAX_SLUG);
  if (!slug) return null;
  return {
    slug,
    label: text(variant.label) ?? slug,
    format: formatOf(variant.format),
  };
}

function logoData(part) {
  return {
    light: logoOf(part?.light),
    dark: logoOf(part?.dark),
    others: list(part?.others)
      .map(logoOf)
      .filter(Boolean)
      .slice(0, MAX_DESIGN_MD_ROWS),
  };
}

function artworkData(part) {
  const rows = [];
  for (const kind of list(part?.kinds))
    for (const piece of list(kind?.pieces)) {
      const slug = text(piece?.id, MAX_SLUG);
      if (!slug || rows.length >= MAX_DESIGN_MD_ROWS) continue;
      rows.push({
        slug,
        label: text(piece.label) ?? slug,
        kind: text(piece.kind, MAX_WORD) ?? text(kind.kind, MAX_WORD),
        format: formatOf(piece.format),
        description: text(piece.description, MAX_DESCRIPTION),
      });
    }
  return rows;
}

/** The rules the read holds: contrast, logo clear space and sizes, typeface embedding. */
function rulesOf(body, colours, type) {
  const rules = [];
  const labels = new Map(colours.map((row) => [row.role, row.label]));
  const labelOf = (role) => labels.get(role) ?? roleLabel(role);
  const contrast = list(body.contrast).filter(
    (row) =>
      typeof row?.role === "string" &&
      typeof row.on === "string" &&
      KIND_ORDER.includes(row.kind) &&
      Number.isFinite(row.threshold) &&
      row.threshold > 0,
  );
  const thresholds = KIND_ORDER.flatMap((kind) => {
    const row = contrast.find((r) => r.kind === kind);
    return row ? [`${KIND_NOUN[kind]} ${ratioText(row.threshold)}`] : [];
  });
  if (thresholds.length)
    rules.push(
      `Minimum contrast against the colour drawn behind: ${thresholds.join(", ")}.`,
    );
  for (const row of contrast)
    if (
      row.passes === false &&
      Number.isFinite(row.ratio) &&
      SCHEMES.includes(row.scheme)
    )
      rules.push(
        `Below threshold: ${labelOf(row.role)} on ${labelOf(row.on)} is ${ratioText(row.ratio)} in ${row.scheme} mode (needs ${ratioText(row.threshold)}).`,
      );
  const logos = body.logos && typeof body.logos === "object" ? body.logos : {};
  const clear = text(logos.clearSpace?.text);
  if (clear) rules.push(`Logo clear space: ${clear}`);
  const sizes = list(logos.sizes).filter(
    (size) => text(size?.label, MAX_WORD) && Number.isInteger(size.width),
  );
  if (sizes.length)
    rules.push(
      `Logo sizes: ${sizes.map((size) => `${text(size.label, MAX_WORD)} ${size.width} px`).join(", ")}.`,
    );
  if (Number.isInteger(logos.minWidth) && logos.minWidth > 0)
    rules.push(`Logo minimum width: ${logos.minWidth} px.`);
  for (const row of type)
    if (row.embedding === "missing")
      rules.push(
        `Typeface embedding: ${row.family} is named but not embedded; readers without it see a fallback.`,
      );
  return rules
    .map((rule) => text(rule, MAX_DESCRIPTION))
    .filter(Boolean)
    .slice(0, MAX_DESIGN_MD_ROWS);
}

const cell = (value) =>
  value === null || value === undefined ? "" : escape(String(value));
function table(headers, rows) {
  if (!rows.length) return ["None."];
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((cells) => `| ${cells.map(cell).join(" | ")} |`),
  ];
}
const weightsText = (weights) =>
  weights
    .map((w) => (w.style === "italic" ? `${w.weight} italic` : `${w.weight}`))
    .join(", ");
const measureText = (value, unit) =>
  value === null ? null : `${value} ${unit}`;

/** DESIGN.md text of `DesignMdData` (`designMdData`). */
export function renderDesignMd(data) {
  const name = data.name ?? "Design system";
  const lines = [
    `# ${escape(name)}${data.version ? ` (version ${escape(data.version)})` : ""}`,
    "",
    INTRO,
    "",
    "## Brand",
    "",
    `- Name: ${escape(name)}`,
  ];
  if (data.packageName)
    lines.push(`- Package name: ${escape(data.packageName)}`);
  if (data.version) lines.push(`- Version: ${escape(data.version)}`);
  if (data.description)
    lines.push(`- Description: ${escape(data.description)}`);
  lines.push(
    "",
    "## Colours",
    "",
    ...table(
      ["Role", "Name", "Light", "Dark"],
      data.colours.map((c) => [c.role, c.label, c.light, c.dark]),
    ),
    "",
    "## Typography",
    "",
    ...table(
      ["Use", "Family", "Weights", "Embedding", "Licence"],
      data.type.map((t) => [
        t.use,
        t.family,
        weightsText(t.weights),
        EMBEDDING_WORDS[t.embedding],
        t.licence,
      ]),
    ),
  );
  if (data.scale.length)
    lines.push(
      "",
      "### Type scale",
      "",
      ...table(
        ["Step", "Surface", "Size", "Leading", "Weight", "Family"],
        data.scale.map((s) => [
          s.label,
          s.surface,
          measureText(s.size, s.unit),
          measureText(s.leading, s.unit),
          s.weight,
          s.family,
        ]),
      ),
    );
  const logoRows = [
    ...(data.logos.light ? [["light", data.logos.light]] : []),
    ...(data.logos.dark ? [["dark", data.logos.dark]] : []),
    ...data.logos.others.map((logo) => ["other", logo]),
  ];
  lines.push(
    "",
    "## Logos",
    "",
    ...table(
      ["Ground", "Name", "Slug", "Format"],
      logoRows.map(([ground, logo]) => [
        ground,
        logo.label,
        logo.slug,
        logo.format,
      ]),
    ),
    "",
    "## Artwork",
    "",
    ...table(
      ["Slug", "Name", "Kind", "Format", "Description"],
      data.artwork.map((a) => [
        a.slug,
        a.label,
        a.kind,
        a.format,
        a.description,
      ]),
    ),
    "",
    "## Rules",
    "",
    ...(data.rules.length
      ? data.rules.map((rule) => `- ${escape(rule)}`)
      : ["None."]),
  );
  return `${lines.join("\n")}\n`;
}

/** One design system's DESIGN.md text (`designMdData`, then `renderDesignMd`). */
export function designMdOf(system) {
  return renderDesignMd(designMdData(system));
}

// ---------------------------------------------------------------------------------------------
// The parser

/** The section a level-two heading names, or null for one this layout does not read. */
function sectionOf(words) {
  const key = words.toLowerCase().replace(/[^a-z]/g, "");
  if (["brand", "brandidentity", "identity", "overview"].includes(key))
    return "brand";
  if (
    /^(colours|colors|colour|color|palette|colourpalette|colorpalette)$/.test(
      key,
    )
  )
    return "colours";
  if (["typography", "type", "fonts", "typefaces"].includes(key))
    return "typography";
  if (["logos", "logo"].includes(key)) return "logos";
  if (["artwork", "artworks", "imagery", "assets"].includes(key))
    return "artwork";
  if (["rules", "guidelines", "usagerules", "dosanddonts"].includes(key))
    return "rules";
  return null;
}

/** A table line's cells, split on unescaped pipes, trimmed and unescaped. */
function cellsOf(line) {
  let rest = line.trim();
  if (rest.startsWith("|")) rest = rest.slice(1);
  const cells = [];
  let current = "";
  for (let i = 0; i < rest.length; i += 1) {
    const c = rest[i];
    if (c === "\\" && i + 1 < rest.length) {
      current += c + rest[i + 1];
      i += 1;
    } else if (c === "|") {
      cells.push(current);
      current = "";
    } else current += c;
  }
  if (current.trim() !== "") cells.push(current);
  return cells.map((value) => unescape(value.trim()));
}

const isDelimiterRow = (cells) =>
  cells.length > 0 && cells.every((value) => /^:?-+:?$/.test(value));
const headerKey = (value) => value.toLowerCase().replace(/[^a-z]/g, "");

// The line readers below scan by hand rather than with a backtracking pattern. The former heading
// pattern /^(#+)\s+(.*?)(?:\s+#+)?$/ and title pattern /^(.*?)\s*\(version ([^()]+)\)$/ were
// quadratic on a long run of inner spaces, and DG-609 feeds this parser uploaded files. The bullet
// and Brand pair readers were already linear; they are written the same way for one style. Each
// reader is linear in the line's length.

const isSpace = (c) => c === " " || c === "\t" || /\s/.test(c);

/**
 * An ATX heading of a trimmed line, `{ level, words }`, or null: one to six `#`, then whitespace
 * or the end of the line. A closing run of `#` is dropped when whitespace stands before it, or
 * when the heading is nothing but `#` (`# Title #` is Title, `# C#` stays C#, `# #` is empty).
 */
function headingOf(line) {
  let level = 0;
  while (level < line.length && level < 7 && line[level] === "#") level += 1;
  if (level < 1 || level > 6) return null;
  if (level < line.length && !isSpace(line[level])) return null;
  const words = line.slice(level).trim();
  let end = words.length;
  while (end > 0 && words[end - 1] === "#") end -= 1;
  if (end < words.length && (end === 0 || isSpace(words[end - 1])))
    return { level, words: words.slice(0, end).trimEnd() };
  return { level, words };
}

/** A list item's text of a trimmed line (`-`, `*`, `+`, `1.` or `1)` and whitespace), or null. */
function bulletOf(line) {
  let at = 0;
  if ("-*+".includes(line[0] ?? "x")) at = 1;
  else {
    while (at < line.length && line[at] >= "0" && line[at] <= "9") at += 1;
    if (at === 0 || (line[at] !== "." && line[at] !== ")")) return null;
    at += 1;
  }
  if (at >= line.length || !isSpace(line[at])) return null;
  return line.slice(at).trimStart();
}

/** `key: value` split at the first colon (at least one character before it), or null. */
function pairOf(item) {
  const colon = item.indexOf(":");
  if (colon <= 0) return null;
  return [item.slice(0, colon), item.slice(colon + 1).trimStart()];
}

/** A title's name and version when it ends in `(version <v>)`, `<v>` without parentheses. */
function titleOf(title) {
  const marker = "(version ";
  if (!title.endsWith(")")) return null;
  const at = title.lastIndexOf(marker);
  if (at < 0) return null;
  const version = title.slice(at + marker.length, -1);
  if (version === "" || version.includes("(") || version.includes(")"))
    return null;
  return [title.slice(0, at).trimEnd(), version];
}

/** A measure such as `40 px` or `12pt`, or null. */
function measureOf(value) {
  const match = /^(\d+(?:\.\d+)?)\s*(px|pt)$/i.exec(value);
  return match
    ? { value: Number(match[1]), unit: match[2].toLowerCase() }
    : null;
}

/**
 * DESIGN.md text as `DesignMdData` plus `problems` (see the module comment). Never throws; a
 * value it cannot read is left out or null and named in `problems`.
 */
export function parseDesignMd(source) {
  const data = {
    name: null,
    packageName: null,
    version: null,
    description: null,
    colours: [],
    type: [],
    scale: [],
    logos: { light: null, dark: null, others: [] },
    artwork: [],
    rules: [],
  };
  const problems = [];
  const problem = (line, message) => {
    if (problems.length < MAX_DESIGN_MD_PROBLEMS)
      problems.push({ line, message });
  };
  if (typeof source !== "string") {
    problem(null, "DESIGN.md must be text.");
    return { ...data, problems };
  }
  let body = source;
  if (body.length > MAX_DESIGN_MD_CHARS) {
    problem(
      null,
      `DESIGN.md is longer than ${MAX_DESIGN_MD_CHARS} characters; only the first ${MAX_DESIGN_MD_CHARS} were read.`,
    );
    body = body.slice(0, MAX_DESIGN_MD_CHARS);
  }
  const lines = body.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);

  let title = null;
  let section = null;
  let subsection = null;
  // The list item a following indented line continues: { target, key } or null.
  let item = null;
  const brand = {};
  const full = new Set();
  const room = (key, line) => {
    if (full.has(key)) return false;
    const size =
      key === "logos"
        ? (data.logos.light ? 1 : 0) +
          (data.logos.dark ? 1 : 0) +
          data.logos.others.length
        : data[key].length;
    if (size < MAX_DESIGN_MD_ROWS) return true;
    full.add(key);
    problem(
      line,
      `More than ${MAX_DESIGN_MD_ROWS} ${key}; the rest were not read.`,
    );
    return false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const line = raw.trim();
    const number = i + 1;
    if (line === "") {
      item = null;
      continue;
    }
    const heading = headingOf(line);
    if (heading) {
      item = null;
      const words = unescape(heading.words).trim();
      if (heading.level === 1) {
        if (title === null) title = words;
        section = null;
      } else if (heading.level === 2) section = sectionOf(words);
      subsection = heading.level >= 3 ? headerKey(words) : null;
      continue;
    }
    if (line.startsWith("|")) {
      item = null;
      const block = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        block.push({ cells: cellsOf(lines[i]), line: i + 1 });
        i += 1;
      }
      i -= 1;
      readTable(block, number);
      continue;
    }
    const bullet = bulletOf(line);
    if (bullet !== null) {
      item = null;
      if (section === "brand") {
        const pair = pairOf(bullet);
        if (!pair) continue;
        const key = headerKey(unescape(pair[0]));
        if (Object.hasOwn(brand, key)) {
          problem(
            number,
            `Brand names ${clip(pair[0].trim(), 40)} twice; the first was kept.`,
          );
          continue;
        }
        brand[key] = unescape(pair[1]);
        item = { target: brand, key };
      } else if (section === "rules") {
        if (data.rules.length >= MAX_DESIGN_MD_ROWS) {
          if (!full.has("rules")) {
            full.add("rules");
            problem(
              number,
              `More than ${MAX_DESIGN_MD_ROWS} rules; the rest were not read.`,
            );
          }
          continue;
        }
        data.rules.push(unescape(bullet));
        item = { target: data.rules, key: data.rules.length - 1 };
      }
      continue;
    }
    // A wrapped list item: an indented line right after it continues it.
    if (item && /^\s/.test(raw)) {
      item.target[item.key] += ` ${unescape(line)}`;
      continue;
    }
    item = null;
  }

  for (const [index, rule] of data.rules.entries())
    data.rules[index] = text(rule, MAX_DESCRIPTION);
  data.rules = data.rules.filter(Boolean);

  const titleMatch = title === null ? null : titleOf(title);
  data.name =
    text(brand.name) ?? text(titleMatch ? titleMatch[0] : (title ?? undefined));
  data.packageName = text(
    brand.packagename ?? brand.package ?? brand.key ?? brand.slug,
    MAX_SLUG,
  );
  data.version =
    text(brand.version, MAX_VERSION) ?? text(titleMatch?.[1], MAX_VERSION);
  data.description = text(brand.description, MAX_DESCRIPTION);
  if (data.name === null)
    problem(null, "No name: give the file a title or a Name line under Brand.");
  return { ...data, problems };

  /** One table: a header row, a delimiter row, then rows, read by the section it sits in. */
  function readTable(block, start) {
    if (block.length < 2 || !isDelimiterRow(block[1].cells)) {
      problem(
        start,
        "A table needs a header row and a --- row under it; it was not read.",
      );
      return;
    }
    const headers = block[0].cells.map(headerKey);
    const column = (...names) =>
      headers.findIndex((h) =>
        names.some((name) => h === name || h.startsWith(name)),
      );
    const rows = block.slice(2);
    const at = (row, index) => (index < 0 ? "" : (row.cells[index] ?? ""));
    if (section === "colours") return readColours(rows, column, at, start);
    if (section === "typography") {
      if (
        column("size") >= 0 ||
        subsection === "typescale" ||
        subsection === "scale"
      )
        return readScale(rows, column, at, start);
      return readType(rows, column, at, start);
    }
    if (section === "logos") return readLogos(rows, column, at, start);
    if (section === "artwork") return readArtwork(rows, column, at, start);
  }

  function readColours(rows, column, at, start) {
    const role = column("role", "token", "variable");
    const label = column("name", "label");
    let light = column("light");
    let dark = column("dark");
    if (light < 0 && dark < 0)
      light = dark = column("hex", "value", "colour", "color");
    if (role < 0) {
      problem(start, "The colours table has no Role column; it was not read.");
      return;
    }
    const seen = new Set(data.colours.map((c) => c.role));
    for (const row of rows) {
      const name = text(at(row, role), MAX_NAME);
      if (!name) {
        problem(row.line, "A colour row has no role; it was not read.");
        continue;
      }
      if (seen.has(name)) {
        problem(
          row.line,
          `Colour ${name} is listed twice; the first was kept.`,
        );
        continue;
      }
      if (!room("colours", row.line)) return;
      seen.add(name);
      const hex = (index, mode) => {
        const value = at(row, index).trim();
        if (value === "") return null;
        const read = hexOf(value);
        if (read === null)
          problem(
            row.line,
            `Colour ${name} has no HEX value for ${mode} mode (${clip(value, 40)}).`,
          );
        return read;
      };
      data.colours.push({
        role: name,
        label: text(at(row, label)) ?? name,
        light: hex(light, "light"),
        dark: hex(dark, "dark"),
      });
    }
  }

  function readType(rows, column, at, start) {
    const use = column("use", "role", "usage");
    const family = column("family", "font", "typeface");
    const weights = column("weight");
    const embedding = column("embedding", "embedded", "source");
    const licence = column("licence", "license");
    if (family < 0) {
      problem(
        start,
        "The typography table has no Family column; it was not read.",
      );
      return;
    }
    for (const row of rows) {
      const name = text(at(row, family), MAX_NAME);
      if (!name) {
        problem(row.line, "A typography row has no family; it was not read.");
        continue;
      }
      if (!room("type", row.line)) return;
      const read = [];
      for (const part of at(row, weights).split(",")) {
        const value = part.trim();
        if (value === "") continue;
        const match = /^(\d{1,4})(?:\s+(italic|normal))?$/i.exec(value);
        const weight = match ? Number(match[1]) : NaN;
        if (!match || weight < 1 || weight > 1000) {
          problem(
            row.line,
            `${name}: weight ${clip(value, 40)} is not a number from 1 to 1000.`,
          );
          continue;
        }
        const style =
          match[2]?.toLowerCase() === "italic" ? "italic" : "normal";
        if (!read.some((w) => w.weight === weight && w.style === style))
          read.push({ weight, style });
      }
      const word = at(row, embedding).trim().toLowerCase();
      data.type.push({
        use: text(at(row, use), MAX_NAME),
        family: name,
        weights: read,
        embedding: ["embedded", "yes"].includes(word)
          ? "embedded"
          : ["system font", "system"].includes(word)
            ? "system"
            : "missing",
        licence: text(at(row, licence)),
      });
    }
  }

  function readScale(rows, column, at, start) {
    const label = column("step", "name", "label");
    const surface = column("surface");
    const size = column("size");
    const leading = column("leading", "lineheight");
    const weight = column("weight");
    const family = column("family", "font");
    if (label < 0 || size < 0) {
      problem(
        start,
        "The type scale table needs Step and Size columns; it was not read.",
      );
      return;
    }
    for (const row of rows) {
      const name = text(at(row, label), MAX_NAME);
      const measured = measureOf(at(row, size).trim());
      if (!name || !measured || measured.value > 10000) {
        problem(
          row.line,
          "A type scale row needs a step and a size such as 16 px; it was not read.",
        );
        continue;
      }
      if (!room("scale", row.line)) return;
      const lead = at(row, leading).trim();
      const leadMeasure = lead === "" ? null : measureOf(lead);
      if (lead !== "" && !leadMeasure)
        problem(
          row.line,
          `${name}: leading ${clip(lead, 40)} is not a size such as 20 px.`,
        );
      const weightText = at(row, weight).trim();
      const weightValue = /^\d{1,4}$/.test(weightText)
        ? Number(weightText)
        : null;
      if (
        weightText !== "" &&
        (weightValue === null || weightValue < 1 || weightValue > 1000)
      )
        problem(
          row.line,
          `${name}: weight ${clip(weightText, 40)} is not a number from 1 to 1000.`,
        );
      data.scale.push({
        label: name,
        surface: text(at(row, surface), MAX_WORD),
        size: measured.value,
        leading:
          leadMeasure && leadMeasure.value <= 10000 ? leadMeasure.value : null,
        unit: measured.unit,
        weight:
          weightValue !== null && weightValue >= 1 && weightValue <= 1000
            ? weightValue
            : null,
        family: text(at(row, family), MAX_NAME),
      });
    }
  }

  function readPiece(row, at, columns, what) {
    const slug = text(at(row, columns.slug), MAX_SLUG);
    if (!slug) {
      problem(row.line, `A ${what} row has no slug; it was not read.`);
      return null;
    }
    const format = at(row, columns.format).trim();
    if (format !== "" && formatOf(format) === null)
      problem(
        row.line,
        `${slug}: format ${clip(format, 40)} is not svg, png, jpeg or webp.`,
      );
    return {
      slug,
      label: text(at(row, columns.label)) ?? slug,
      format: formatOf(format),
    };
  }

  function readLogos(rows, column, at, start) {
    const columns = {
      ground: column("ground", "background", "use"),
      label: column("name", "label"),
      slug: column("slug", "id", "key"),
      format: column("format"),
    };
    if (columns.slug < 0) {
      problem(start, "The logos table has no Slug column; it was not read.");
      return;
    }
    for (const row of rows) {
      const logo = readPiece(row, at, columns, "logo");
      if (!logo) continue;
      if (!room("logos", row.line)) return;
      const ground = headerKey(at(row, columns.ground));
      const slot = ground.startsWith("light")
        ? "light"
        : ground.startsWith("dark")
          ? "dark"
          : null;
      if (slot && data.logos[slot]) {
        problem(
          row.line,
          `More than one logo for ${slot} grounds; ${logo.slug} was listed as another logo.`,
        );
        data.logos.others.push(logo);
      } else if (slot) data.logos[slot] = logo;
      else data.logos.others.push(logo);
    }
  }

  function readArtwork(rows, column, at, start) {
    const columns = {
      slug: column("slug", "id", "key"),
      label: column("name", "label"),
      kind: column("kind", "type"),
      format: column("format"),
      description: column("description"),
    };
    if (columns.slug < 0) {
      problem(start, "The artwork table has no Slug column; it was not read.");
      return;
    }
    for (const row of rows) {
      const piece = readPiece(row, at, columns, "artwork");
      if (!piece) continue;
      if (!room("artwork", row.line)) return;
      data.artwork.push({
        slug: piece.slug,
        label: piece.label,
        kind: text(at(row, columns.kind), MAX_WORD),
        format: piece.format,
        description: text(at(row, columns.description), MAX_DESCRIPTION),
      });
    }
  }
}
