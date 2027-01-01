/**
 * DG-609: a design system started from an imported file (DESIGN.md, and through deliverable D2 a
 * PowerPoint or a PDF). No store, no clock: the one call out is a PDF's, to the convert service
 * the caller hands in (`context.convert`).
 *
 * `importedPackageTexts({ name, label, extendsTheme?, imported })` answers the texts "Empty, from
 * Base" starts with (design-start.mjs `newPackageTexts`), with the imported values written in
 * through the existing text helpers, so every line the start wrote stays as written:
 *
 * - colours by role, light and dark, into the theme (mcp/design-role-colours.mjs `colourEdits`
 *   and `applyColours`, the theme editor's splice);
 * - the heading and text families into the theme's `fonts.display` and `fonts.body`
 *   (theme-edit.mjs `editThemeFont`);
 * - the slide type scale and its bold and regular weights into the story design's `scale` and
 *   `fonts.weights` (design-splice.mjs `setScalar`, `setStoryFont`); the document and diagram
 *   steps are Atlas's own layouts, so a value there that differs is reported, never written;
 * - the description into the package (at most 2000 characters) and the theme (at most 500);
 * - the rules as comment lines at the end of the theme text, for reading (Atlas applies none);
 * - pictures the import stored (`imported.pictures`, deliverable D2's seam) as artwork pieces
 *   (artwork-splice.mjs `addArtworkPiece`), and the light and dark logo as the theme's primary
 *   and inverse logo;
 * - a PowerPoint's slide layouts, slide colours, footers and logo place (`imported.slides`) into
 *   the story design (design-import-slide-layouts.mjs `withSlideLayouts`);
 * - the extractor's "check this" marks as the package's `checks` list.
 *
 * `imported` = `{ data, checks, problems, pictures?, slides? }`: `data` is `DesignMdData` (design-md.mjs),
 * `checks` `[{ part, key, from }]`, `problems` `[{ line, message }]`, `pictures`
 * `[{ slug, label, image, format, kind? }]` (`image` a stored picture's `sha256:` key).
 *
 * The answer adds `report`: what was brought in (counts by part), what was not (`notImported`,
 * `[{ part, key, reason }]`: a logo or artwork piece naming a slug no stored picture holds, a
 * role a theme has no colour of its own for, a family name a theme cannot hold, a type step Atlas
 * fixes, a slide layout not used), the parser's problems and the number of open marks. Beside the
 * report, `slideLayouts` lists the slide layouts taken, `[{ layout, name, index }]`; the import's
 * HTTP answer carries only how many (`report.brought.layouts`).
 */
import { applyColours, colourEdits } from "./mcp/design-role-colours.mjs";
import { editThemeFont, editThemeLogo } from "../../src/design/theme-edit.mjs";
import {
  readAt,
  setScalar,
  setStoryFont,
} from "../../src/spec/design-splice.mjs";
import { addArtworkPiece } from "../../src/spec/artwork-splice.mjs";
import { newPackageTexts } from "./design-start.mjs";
import { MAX_DESIGN_MD_CHARS, parseDesignMd } from "./design-md.mjs";
import { parseDesignTokens } from "./design-export.mjs";
import { createHash } from "node:crypto";
import { StoreError } from "./store-errors.mjs";
import { extractPresentation } from "./design-import-pptx.mjs";
import { withSlideLayouts } from "./design-import-slide-layouts.mjs";
import { extractBrandGuide } from "./design-import-pdf.mjs";
import {
  DesignImportError,
  MAX_IMPORT_PICTURE_BYTES,
  MAX_IMPORT_PICTURES,
  formatOfMediaType,
} from "./design-import-common.mjs";
import {
  CONVERT_SERVICE_TRANSFER_MARGIN_MS,
  convertSetupError,
} from "./convert-service-client.mjs";
import { checkThemeArtwork } from "./theme-artwork-services.mjs";
import {
  DEFAULT_THEME_ARTWORK_KIND,
  THEME_ARTWORK_KINDS,
  THEME_ARTWORK_MEDIA_TYPES,
  themeArtworkFormat,
  themeArtworkLimit,
} from "../../src/spec/theme-artwork-rules.mjs";
import {
  CHECK_PARTS,
  MAX_CHECK_TEXT,
  MAX_PACKAGE_CHECKS,
  checkId,
  checksProblems,
  packageText,
  parsePackage,
} from "./design-packages.mjs";
import {
  DIAGRAM_TYPE_STEPS,
  DOCUMENT_TYPE_STEPS,
  SLIDE_STEPS,
  SLIDE_WEIGHT,
  coloursPart,
} from "./design-system-colours-type.mjs";
import { parse as parseYaml } from "yaml";
import {
  designLayer,
  mergeThemeLayers,
} from "../../src/spec/theme-resolution.mjs";

/**
 * The import formats; `pptx` and `pdf` read through deliverable D2's extractors; `tokens-json`
 * (DG-628) reads design tokens JSON, as design-export.mjs writes it.
 */
export const IMPORT_FORMATS = Object.freeze([
  "design-md",
  "pptx",
  "pdf",
  "tokens-json",
]);
/** The formats whose file is a text (`text`), not base64 bytes (`file`). */
const TEXT_IMPORT_FORMATS = new Set(["design-md", "tokens-json"]);
/** The report's list bounds. */
export const IMPORT_REPORT_LIMITS = Object.freeze({
  notImported: 1000,
  problems: 100,
});
/** The most rule lines the theme text carries as comments, and each one's length. */
export const MAX_IMPORTED_RULES = 50;
const MAX_RULE = 300;
const MAX_PACKAGE_DESCRIPTION = 2000;
const MAX_THEME_DESCRIPTION = 500;
const FONT = /^[A-Za-z0-9 -]{1,80}$/;
const HEADING_USES = new Set(["headings", "heading", "display", "titles"]);
const TEXT_USES = new Set(["text", "body", "body text", "copy"]);

const withoutControls = (value) =>
  [...value]
    .map((ch) =>
      ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127 ? " " : ch,
    )
    .join("");
const list = (value) => (Array.isArray(value) ? value : []);
const clip = (value, max) => [...value].slice(0, max).join("");
const hex = (value) => {
  const match =
    typeof value === "string"
      ? /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())
      : null;
  if (!match) return null;
  const digits = match[1].toLowerCase();
  return `#${digits.length === 3 ? [...digits].map((d) => d + d).join("") : digits}`;
};

/**
 * DG-609 (owner decision 2026-12-20): the colours the start's theme `text` draws, by role, as the
 * DESIGN.md export writes them (`coloursPart` rows: `{ light, dark }`, each "#rrggbb" or null for
 * a colour that is no plain hex), so a colour the file gives that the start already draws is left
 * as written: an export followed by an import changes nothing, while a file that sets a new
 * accent still moves what follows it (a role that follows the accent, extension-defaults.mjs
 * `ROLE_FOLLOWS`). Null when the start extends another theme, whose colours this pure module does
 * not have: every colour given is then written, as before.
 */
function startColours(text, extendsTheme) {
  if (extendsTheme) return null;
  let manifest;
  try {
    manifest = parseYaml(text);
  } catch {
    return null;
  }
  const effective = mergeThemeLayers([
    { origin: "theme:start", layer: designLayer("theme", manifest) },
  ]);
  const colours = new Map();
  for (const family of coloursPart({ effective }).families)
    for (const group of family.groups)
      for (const row of group.rows)
        colours.set(row.role, {
          light: hex(row.light?.hex),
          dark: hex(row.dark?.hex),
        });
  return colours;
}

/** The checked colour `edits` less what `start` (`startColours`) already draws. */
function changedColours(edits, start) {
  if (!start) return edits;
  const out = [];
  for (const edit of edits) {
    const was = start.get(edit.role);
    const now = hex(edit.value);
    const same = (scheme) => now !== null && was?.[scheme] === now;
    if (edit.scheme !== "both") {
      if (!same(edit.scheme)) out.push(edit);
      continue;
    }
    const light = same("light"),
      dark = same("dark");
    if (light && dark) continue;
    if (light) out.push({ ...edit, scheme: "dark" });
    else if (dark) out.push({ ...edit, scheme: "light" });
    else out.push(edit);
  }
  return out;
}
const oneLine = (value) =>
  typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";

/** The texts of a design system started from `imported`, and the report of the import. */
export function importedPackageTexts({ name, label, extendsTheme, imported }) {
  const start = newPackageTexts({ name, label, extendsTheme });
  const data =
    imported?.data && typeof imported.data === "object" ? imported.data : {};
  const notImported = [];
  const skip = (part, key, reason) =>
    notImported.push({ part, key: clip(String(key ?? ""), 200), reason });
  const brought = {
    colours: 0,
    type: 0,
    scale: 0,
    logos: 0,
    artwork: 0,
    rules: 0,
    description: false,
  };
  const texts = new Map(start.members.map((m) => [m.kind, m.text]));
  let theme = texts.get("theme");
  let story = texts.get("story-template");
  const drawn = startColours(theme, extendsTheme);

  // Colours: each role checked on its own, so one unknown role leaves the others. A role whose
  // colours the start already draws counts as brought in and writes nothing (`changedColours`).
  const edits = [];
  const roles = new Set();
  for (const row of list(data.colours)) {
    const role = typeof row?.role === "string" ? row.role : "";
    const given = Object.fromEntries(
      ["light", "dark"]
        .filter((scheme) => typeof row?.[scheme] === "string")
        .map((scheme) => [scheme, row[scheme]]),
    );
    if (!Object.keys(given).length) {
      skip("colours", role, "No colour is given for this role.");
      continue;
    }
    const checked = colourEdits({ [role]: given });
    if (!checked.ok) {
      skip(
        "colours",
        role,
        "A theme has no colour of its own for this role, or the colour is not one a theme stores.",
      );
      continue;
    }
    roles.add(role);
    edits.push(...changedColours(checked.edits, drawn));
  }
  brought.colours = roles.size;
  if (edits.length) {
    const applied = applyColours(theme, edits);
    if (applied.ok) theme = applied.text;
    else {
      const refused = new Set(edits.map((e) => e.role));
      brought.colours = roles.size - refused.size;
      for (const role of refused)
        skip("colours", role, "The theme text could not take this colour.");
    }
  }

  // Families: headings into fonts.display, text into fonts.body.
  const families = {};
  for (const row of list(data.type)) {
    const use = oneLine(row?.use).toLowerCase();
    const family = oneLine(row?.family);
    const slot = HEADING_USES.has(use)
      ? "display"
      : TEXT_USES.has(use)
        ? "body"
        : null;
    if (!slot) {
      skip(
        "type",
        row?.use ?? family,
        "Atlas sets a heading and a text family only.",
      );
      continue;
    }
    if (families[slot]) {
      skip(
        "type",
        family,
        `The ${row.use} family is already set by an earlier row.`,
      );
      continue;
    }
    if (!FONT.test(family)) {
      skip(
        "type",
        family,
        "A theme names a family in letters, digits, spaces and hyphens, at most 80.",
      );
      continue;
    }
    const read = readAt(theme, ["fonts", slot]);
    const result = read.ok ? editThemeFont(theme, theme, slot, family) : read;
    if (!result.ok) {
      skip("type", family, "The theme text could not take this family.");
      continue;
    }
    theme = result.text;
    families[slot] = family;
    brought.type += 1;
    if (row.embedding === "embedded")
      skip(
        "type",
        family,
        "The font files are not in the import; add them to the theme to embed the family.",
      );
  }

  // The slide scale and its weights; Atlas's document and diagram steps are fixed.
  const slideSteps = new Map(SLIDE_STEPS.map((s) => [s[1].toLowerCase(), s]));
  const fixedSteps = new Map(
    [...DOCUMENT_TYPE_STEPS, ...DIAGRAM_TYPE_STEPS].map((s) => [
      s.label.toLowerCase(),
      s,
    ]),
  );
  const weights = {};
  for (const row of list(data.scale)) {
    const label = oneLine(row?.label);
    const key = label.toLowerCase();
    const slide = slideSteps.get(key);
    if (slide) {
      const [id, , ratio, weightName, role] = slide;
      if (
        row.unit !== "px" ||
        !Number.isInteger(row.size) ||
        row.size < 8 ||
        row.size > 400
      ) {
        skip(
          "scale",
          label,
          "A slide step is a whole number of pixels from 8 to 400.",
        );
        continue;
      }
      const read = readAt(story, ["scale", id]);
      const result = read.ok
        ? setScalar(story, {
            path: ["scale", id],
            value: row.size,
            read: read.value,
          })
        : read;
      if (!result.ok) {
        skip("scale", label, "The story design text could not take this step.");
        continue;
      }
      story = result.text;
      brought.scale += 1;
      if (
        Number.isFinite(row.leading) &&
        row.leading !== Math.round(row.size * ratio)
      )
        skip(
          "scale",
          label,
          "Atlas sets a slide step's leading from its size.",
        );
      if (
        Number.isInteger(row.weight) &&
        row.weight >= 100 &&
        row.weight <= 900
      ) {
        if (weights[weightName] === undefined) weights[weightName] = row.weight;
        else if (weights[weightName] !== row.weight)
          skip(
            "scale",
            label,
            `Slide steps share one ${weightName} weight; the first one given is kept.`,
          );
      }
      const drawn = families[role === "heading" ? "display" : "body"];
      if (row.family && drawn && oneLine(row.family) !== drawn)
        skip(
          "scale",
          label,
          "A slide step is drawn in the heading or text family.",
        );
      continue;
    }
    const fixed = fixedSteps.get(key);
    if (!fixed) {
      skip("scale", label, "Atlas has no type step of this name.");
      continue;
    }
    if (
      row.size !== fixed.size ||
      (Number.isInteger(row.weight) && row.weight !== fixed.weight)
    )
      skip(
        "scale",
        label,
        "Atlas's document and diagram layouts fix this step.",
      );
  }
  for (const [weightName, weight] of Object.entries(weights)) {
    if (
      weight === SLIDE_WEIGHT[weightName] &&
      readAt(story, ["fonts", "weights", weightName]).value === weight
    )
      continue;
    const read = readAt(story, ["fonts", "weights", weightName]);
    const result = read.ok
      ? setStoryFont(story, {
          key: weightName,
          value: weight,
          read: read.value,
        })
      : read;
    if (result.ok) story = result.text;
    else
      skip(
        "scale",
        weightName,
        "The story design text could not take this weight.",
      );
  }

  // Pictures: only what the import stored (D2's seam) becomes a piece; the rest is reported.
  const stored = new Map();
  for (const picture of list(imported?.pictures)) {
    if (typeof picture?.slug !== "string" || stored.has(picture.slug)) continue;
    const read = readAt(theme, ["artwork", picture.slug]);
    const added = read.ok
      ? addArtworkPiece(theme, {
          name: oneLine(picture.label) || picture.slug,
          image: picture.image,
          format: picture.format,
          ...(picture.kind === undefined ? {} : { kind: picture.kind }),
          read: null,
        })
      : read;
    if (!added.ok) {
      skip(
        picture.kind === "logo" ? "logos" : "artwork",
        picture.slug,
        "The picture could not be added to the theme.",
      );
      continue;
    }
    theme = added.text;
    stored.set(picture.slug, added.slug);
  }
  const logos = data.logos && typeof data.logos === "object" ? data.logos : {};
  for (const [ground, slot] of [
    ["light", "primary"],
    ["dark", "inverse"],
  ]) {
    const logo = logos[ground];
    if (!logo?.slug) continue;
    const piece = stored.get(logo.slug);
    if (!piece) {
      skip(
        "logos",
        logo.slug,
        "No picture with this slug came with the import.",
      );
      continue;
    }
    const result = editThemeLogo(theme, theme, slot, piece);
    if (result.ok) {
      theme = result.text;
      brought.logos += 1;
    } else skip("logos", logo.slug, "The theme text could not take this logo.");
  }
  for (const logo of list(logos.others))
    if (logo?.slug && !stored.has(logo.slug))
      skip(
        "logos",
        logo.slug,
        "No picture with this slug came with the import.",
      );
    else if (logo?.slug) brought.logos += 1;
  for (const piece of list(data.artwork))
    if (piece?.slug && !stored.has(piece.slug))
      skip(
        "artwork",
        piece.slug,
        "No picture with this slug came with the import.",
      );
    else if (piece?.slug) brought.artwork += 1;

  // The description: the package's, and the theme's as far as a theme holds.
  const description = oneLine(data.description);
  if (description) {
    const read = readAt(theme, ["description"]);
    const result = read.ok
      ? setScalar(theme, {
          path: ["description"],
          value: clip(description, MAX_THEME_DESCRIPTION),
          read: read.value,
        })
      : read;
    if (result.ok) theme = result.text;
    brought.description = true;
    if ([...description].length > MAX_PACKAGE_DESCRIPTION)
      skip(
        "brand",
        "description",
        `The description is cut at ${MAX_PACKAGE_DESCRIPTION} characters.`,
      );
  }

  // The rules, as comments a person reads; nothing applies them.
  const rules = list(data.rules).map(oneLine).filter(Boolean);
  if (rules.length) {
    const kept = rules.slice(0, MAX_IMPORTED_RULES);
    theme = `${theme.replace(/\n*$/, "\n")}\n# Rules brought in with the import (for reading; Atlas does not apply them):\n${kept
      .map((rule) => `# - ${clip(withoutControls(rule), MAX_RULE)}\n`)
      .join("")}`;
    brought.rules = kept.length;
    for (const rule of rules.slice(MAX_IMPORTED_RULES))
      skip(
        "brand",
        clip(rule, 80),
        `At most ${MAX_IMPORTED_RULES} rules are brought in.`,
      );
  }

  // The slide layouts, last of the story design's changes: they need the stored logos' names.
  const slides = withSlideLayouts(story, imported?.slides, {
    logos: Object.fromEntries(
      ["light", "dark"].map((g) => [g, stored.get(logos[g]?.slug)]),
    ),
  });
  story = slides.text;
  for (const row of slides.leftOut) skip("layouts", row.key, row.reason);
  const filled = new Set(slides.taken.map((t) => t.layout));

  // The marks: well-formed and distinct ones only, at most 500.
  const checks = [];
  const seen = new Set();
  for (const entry of list(imported?.checks)) {
    const check = {
      part: entry?.part,
      key: clip(oneLine(entry?.key), MAX_CHECK_TEXT),
      from: clip(oneLine(entry?.from), MAX_CHECK_TEXT),
    };
    // An artwork mark is keyed by the picture's slug; the theme's row is named by the slug the
    // theme gave the piece. A picture left out has no row, and its skip is already reported.
    if (check.part === "artwork") {
      if (!stored.has(check.key)) continue;
      check.key = stored.get(check.key);
    }
    // A layout mark is keyed by the slide layout it filled; one not filled has nothing to check.
    if (check.part === "layouts" && !filled.has(check.key)) continue;
    if (
      checksProblems([check]).length ||
      seen.has(checkId(check)) ||
      checks.length >= MAX_PACKAGE_CHECKS
    )
      continue;
    seen.add(checkId(check));
    checks.push(check);
  }

  const manifest = parsePackage(start.text).manifest;
  const text = packageText({
    ...manifest,
    ...(description
      ? { description: clip(description, MAX_PACKAGE_DESCRIPTION) }
      : {}),
    ...(checks.length ? { checks } : {}),
  });
  texts.set("theme", theme);
  texts.set("story-template", story);
  const problems = list(imported?.problems)
    .slice(0, IMPORT_REPORT_LIMITS.problems)
    .map((p) => ({
      line: Number.isInteger(p?.line) ? p.line : null,
      message: clip(oneLine(p?.message), 500),
    }));
  return {
    text,
    members: start.members.map((m) => ({ ...m, text: texts.get(m.kind) })),
    slideLayouts: slides.taken,
    report: {
      brought: { ...brought, layouts: slides.taken.length },
      notImported: notImported.slice(0, IMPORT_REPORT_LIMITS.notImported),
      notImportedOmitted: Math.max(
        0,
        notImported.length - IMPORT_REPORT_LIMITS.notImported,
      ),
      problems,
      checks: checks.length,
    },
  };
}

export { CHECK_PARTS };

/**
 * The largest PowerPoint or PDF an import takes, decoded (5 MiB). The request carries it as
 * base64 in a JSON body, and a JSON route takes at most 8 MiB (routes/table.mjs), so the encoded
 * file (a third larger) and the fields around it fit.
 */
export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
/**
 * Whether `file` is canonical base64: whole quads of the base64 alphabet, padded with at most
 * two `=` at its end. Checked in one linear pass: a quantified group over a file of megabytes
 * overflowed the regular expression engine's stack (RangeError) instead of answering.
 */
const NOT_BASE64 = /[^A-Za-z0-9+/]/;
const isBase64 = (file) => {
  if (file.length % 4) return false;
  const pad = file.endsWith("==") ? 2 : file.endsWith("=") ? 1 : 0;
  return !NOT_BASE64.test(file.slice(0, file.length - pad));
};

/**
 * The file of import request `input` for its `format`: the DESIGN.md or design tokens JSON text
 * as it is (DG-628: tokens-json too, under the same `MAX_DESIGN_MD_CHARS`), or the
 * PowerPoint or PDF bytes decoded from `file`. The wrong field for the format, an empty file, a
 * text past `MAX_DESIGN_MD_CHARS` and a file that is not canonical base64 are `invalid-input`; a
 * file past `MAX_IMPORT_FILE_BYTES` decoded is 413 `request-too-large`.
 */
export function importFile(input) {
  if (TEXT_IMPORT_FORMATS.has(input?.format)) {
    if (
      typeof input.text !== "string" ||
      !input.text.length ||
      input.text.length > MAX_DESIGN_MD_CHARS ||
      input.file !== undefined
    )
      throw new StoreError("invalid-input");
    return input.text;
  }
  if (!IMPORT_FORMATS.includes(input?.format))
    throw new StoreError("invalid-input");
  const file = input.file;
  if (
    typeof file !== "string" ||
    !file.length ||
    input.text !== undefined ||
    !isBase64(file)
  )
    throw new StoreError("invalid-input");
  if (file.length > Math.ceil(MAX_IMPORT_FILE_BYTES / 3) * 4) throw tooLarge();
  const bytes = Buffer.from(file, "base64");
  if (!bytes.length) throw new StoreError("invalid-input");
  if (bytes.length > MAX_IMPORT_FILE_BYTES) throw tooLarge();
  return bytes;
}

/**
 * An import refusal with its own HTTP answer (routes/copies.mjs `designImportError`): `upload`
 * `{ status, code, message }`, as template imports refuse a file (`invalid-upload`).
 */
function uploadRefusal(status, code, message) {
  return Object.assign(new StoreError("invalid-upload"), {
    upload: { status, code, message },
  });
}
const tooLarge = () =>
  uploadRefusal(
    413,
    "request-too-large",
    `The file is larger than ${MAX_IMPORT_FILE_BYTES / (1024 * 1024)} MiB. Make it smaller (fewer or smaller pictures) and import it again.`,
  );

/**
 * An extractor's failure as the import's refusal: a store refusal as it is; a file past a reader's
 * bound (`status` 413, or a `code` that ends in `too-large` or `limit`) 413; anything else the
 * reader names (a damaged deck, a PackageError) 422 validation-failed with a plain message. A
 * plain programming error stays itself, so it is a 500 and logged, never dressed as the file's.
 * A convert service failure (`ConvertError`) stays itself too, for the route to answer as the
 * file import does.
 */
export function extractorRefusal(error) {
  if (error instanceof StoreError) return error;
  // DG-609 D5: the convert service's refusal (a PDF) keeps its own answer, as every other
  // import feature gives it (routes/file-imports.mjs `fileImportError`): no usable service is
  // 503 convert-unavailable, a timeout 503, a busy service 429 and so on. Only a request the
  // client refused before sending it (the bytes are not a PDF) is the file's: 422, as the file
  // import answers it.
  if (error?.name === "ConvertError")
    return error.code === "invalid-request" ? unreadable() : error;
  // A reader's own refusal keeps its status and its words, which name the bound or the cause
  // (too many layouts, too many pictures, not a PowerPoint file); only a raw file past
  // MAX_IMPORT_FILE_BYTES (importFile) has the "larger than 5 MiB" sentence.
  if (error instanceof DesignImportError)
    return uploadRefusal(error.status, error.code, error.message);
  const code = typeof error?.code === "string" ? error.code : "";
  if (error?.status === 413 || /(?:too-large|limit)$/.test(code))
    return tooLarge();
  if (
    error instanceof TypeError ||
    error instanceof ReferenceError ||
    error instanceof RangeError
  )
    return error;
  return unreadable();
}
const unreadable = () =>
  uploadRefusal(
    422,
    "validation-failed",
    "Atlas could not read this file. Check that it opens, then import it again.",
  );

/**
 * DG-609 picture seam, one shape: an extractor's picture `{ slug, name, mediaType, bytes, use,
 * kind? }` (design-import-common.mjs) as the picture store takes it, `{ slug, label, format,
 * mediaType, kind, bytes, safe? }`: `format` the theme's word (`png`, not `image/png`), `kind` a
 * theme artwork kind (a logo-light or logo-dark picture is a `logo`; an artwork picture keeps
 * the kind its reader bounded it as, else the default). A picture already in the store's shape
 * passes as it is.
 */
export function storablePicture(picture) {
  const mediaType =
    typeof picture?.mediaType === "string" ? picture.mediaType : undefined;
  const use = typeof picture?.use === "string" ? picture.use : "";
  const kind = THEME_ARTWORK_KINDS.includes(picture?.kind)
    ? picture.kind
    : use.startsWith("logo")
      ? "logo"
      : DEFAULT_THEME_ARTWORK_KIND;
  return {
    slug: picture?.slug,
    label: picture?.label ?? picture?.name,
    format:
      picture?.format ??
      (mediaType === undefined ? undefined : formatOfMediaType(mediaType)),
    ...(mediaType === undefined ? {} : { mediaType }),
    kind,
    bytes: picture?.bytes,
    ...(picture?.safe === false ? { safe: false } : {}),
  };
}

/**
 * DG-609 D5: the pictures of an import made ready to store, before anything is written. Each
 * picture (`storablePicture`'s shape) passes the theme artwork upload's own checks
 * (theme-artwork-services.mjs `checkThemeArtwork`: an SVG inert and at most 512 KiB, a raster
 * picture a real PNG, JPEG or WebP) and the size its kind allows (`themeArtworkLimit`, which the
 * theme's save check applies too), at most `MAX_IMPORT_PICTURES` pictures and
 * `MAX_IMPORT_PICTURE_BYTES` in all. A picture marked unsafe, without bytes, of another type or
 * refused by a check is left out, so `importedPackageTexts` reports its logo or artwork row as
 * not imported; an error that is not a refusal propagates.
 *
 * Answers `[{ slug, label, image, format, kind, mediaType, bytes }]`: `image` the bytes'
 * `sha256:` content address (what the theme artwork store keys them under), the place
 * `importedPackageTexts` writes; `mediaType` and `bytes` what the start's transaction puts
 * (content-services.mjs `startPackage`). Nothing is stored here.
 */
export function preparedImportPictures(pictures) {
  const out = [];
  let total = 0;
  for (const picture of Array.isArray(pictures) ? pictures : []) {
    if (out.length >= MAX_IMPORT_PICTURES) break;
    if (
      picture?.safe === false ||
      typeof picture?.slug !== "string" ||
      !(picture.bytes instanceof Uint8Array) ||
      !picture.bytes.length
    )
      continue;
    const mediaType =
      picture.mediaType ??
      (Object.hasOwn(THEME_ARTWORK_MEDIA_TYPES, picture.format ?? "")
        ? THEME_ARTWORK_MEDIA_TYPES[picture.format]
        : undefined);
    const format = themeArtworkFormat(mediaType);
    if (!format) continue;
    const kind = THEME_ARTWORK_KINDS.includes(picture.kind)
      ? picture.kind
      : DEFAULT_THEME_ARTWORK_KIND;
    if (picture.bytes.length > themeArtworkLimit(format, kind)) continue;
    if (total + picture.bytes.length > MAX_IMPORT_PICTURE_BYTES) continue;
    let checked;
    try {
      checked = checkThemeArtwork({
        contentType: mediaType,
        bytes: picture.bytes,
      });
    } catch (error) {
      if (error instanceof StoreError && error.code === "invalid-upload")
        continue;
      throw error;
    }
    const checkedFormat = themeArtworkFormat(checked.mediaType);
    if (!checkedFormat) continue;
    const bytes = Buffer.from(checked.bytes);
    total += bytes.length;
    out.push({
      slug: picture.slug,
      label: picture.label,
      image: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
      format: checkedFormat,
      kind,
      mediaType: checked.mediaType,
      bytes,
    });
  }
  return out;
}

/**
 * DG-609 D5: a PDF brand guide, read through the convert service (DG-388) the caller hands in as
 * `context.convert` (convert-service-client.mjs `createConvertService().convert`, its own
 * deadline: `DEFAULT_CONVERT_DEADLINE_MS` and the transfer margin), then
 * design-import-pdf.mjs `extractBrandGuide`. Without a convert service it is the setup refusal
 * every import feature answers (503 convert-unavailable, not retryable). `context.signal`, when
 * a caller has one, cuts the call.
 */
async function pdfExtractor(bytes, context) {
  if (typeof context?.convert !== "function") throw convertSetupError();
  const answer = await context.convert(
    {
      fileName: "brand-guide.pdf",
      mediaType: "application/pdf",
      bytes,
      deadlineMs: DESIGN_IMPORT_CONVERT_DEADLINE_MS,
    },
    context.signal ? { signal: context.signal } : undefined,
  );
  // The protocol carries no page limit, so the cap is checked on the answer: a longer guide
  // is refused by name rather than read in part.
  const pages = answer?.report?.pages;
  if (Number.isSafeInteger(pages) && pages > MAX_BRAND_GUIDE_PAGES)
    throw new DesignImportError("too-many-pages", {
      bound: true,
      what: `brand guide (at most ${MAX_BRAND_GUIDE_PAGES} pages)`,
    });
  return extractBrandGuide(answer);
}

/**
 * DG-609 D5: the convert deadline of a brand guide PDF, far below the client's 120 s default
 * (the file import's) and 300 s ceiling. The call is cut at this plus the client's 15 s transfer
 * margin (40 s), inside the MCP long call budget (45 s, protocol.mjs MCP_LONG_CALL_BUDGET_MS)
 * that the import verb declares, so an assistant gets the service's own answer rather than
 * timed-out. A guide the service cannot read in time is 503 convert-timeout.
 */
export const DESIGN_IMPORT_CONVERT_DEADLINE_MS = 25_000;
/** DG-609 D5: the most pages a brand guide PDF may have (the client allows 10 000). */
export const MAX_BRAND_GUIDE_PAGES = 120;
/**
 * How long an import request may wait, sending nothing, once its body is read: the convert
 * call's cut (`DESIGN_IMPORT_CONVERT_DEADLINE_MS` plus the 15 s transfer margin) and 15 s to
 * store the pictures and start the system (routes/copies.mjs `holdForService`).
 */
export const DESIGN_IMPORT_WAIT_MS =
  DESIGN_IMPORT_CONVERT_DEADLINE_MS +
  CONVERT_SERVICE_TRANSFER_MARGIN_MS +
  15_000;

/** DESIGN.md through design-md.mjs `parseDesignMd`; a DESIGN.md value carries no mark. */
function designMdExtractor(text) {
  const { problems, ...data } = parseDesignMd(text);
  return { data, checks: [], problems, pictures: [] };
}

/**
 * DG-628: design tokens JSON through design-export.mjs `parseDesignTokens`; like DESIGN.md its
 * values map directly and carry no mark. Text that is not JSON, or whose top is not a group, is
 * refused (422 validation-failed, `DesignImportError`); anything else unread is a problem.
 */
function tokensJsonExtractor(text) {
  const { problems, ...data } = parseDesignTokens(text);
  return { data, checks: [], problems, pictures: [] };
}

/**
 * DG-609 format table: `format` -> `(file, context) => { data, checks, problems, pictures, slides? }`
 * (sync or async), `file` the text or bytes `importFile` answers: DESIGN.md (design-md.mjs),
 * PowerPoint (design-import-pptx.mjs `extractPresentation`, in process) and PDF (`pdfExtractor`,
 * through `context.convert`), and DG-628 design tokens JSON (design-export.mjs). A format mapped to `null` (a caller's own table) is refused,
 * `import-format-unavailable`.
 */
export const IMPORT_EXTRACTORS = Object.freeze({
  "design-md": designMdExtractor,
  // The context is the PDF's, never the PowerPoint reader's options.
  pptx: (bytes) => extractPresentation(bytes),
  pdf: pdfExtractor,
  "tokens-json": tokensJsonExtractor,
});

/**
 * The extracted `{ data, checks, problems, pictures, slides? }` of import request `input`, through
 * `extractors` (the format table above unless a caller gives its own). A format without an
 * extractor is `invalid-content` with rule `import-format-unavailable` (422), before anything is
 * written.
 */
export async function extractImport(
  input,
  { extractors = IMPORT_EXTRACTORS, context = {} } = {},
) {
  const file = importFile(input);
  const extract = Object.hasOwn(extractors, input.format)
    ? extractors[input.format]
    : null;
  if (typeof extract !== "function")
    throw Object.assign(new StoreError("invalid-content"), {
      rule: IMPORT_FORMAT_UNAVAILABLE_RULE,
    });
  let out;
  try {
    out = await extract(file, context);
  } catch (error) {
    throw extractorRefusal(error);
  }
  return {
    data: out?.data ?? {},
    checks: Array.isArray(out?.checks) ? out.checks : [],
    problems: Array.isArray(out?.problems) ? out.problems : [],
    pictures: Array.isArray(out?.pictures)
      ? out.pictures.map(storablePicture)
      : [],
    ...(out?.slides ? { slides: out.slides } : {}),
  };
}

/** The refusal rule of an import whose format has no extractor yet. */
export const IMPORT_FORMAT_UNAVAILABLE_RULE = "import-format-unavailable";
