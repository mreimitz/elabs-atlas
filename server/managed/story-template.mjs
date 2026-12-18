/**
 * The brand template manifest of a `story-template` document (DG-222; RS-18 template
 * contract §1-§6, concept §3 and §5). Shared by the server and the client bundle like
 * story-compile.mjs: no Node APIs, no I/O, and it never throws on user input.
 *
 * Exports
 * - `TEMPLATE_SCHEMA` the published contract (story-template-schema.mjs, which
 *   `pnpm schema:build` writes to schema/story-template.v1.json).
 * - `SCHEMA_KEYWORDS` the JSON Schema keywords the built-in validator implements; the schema
 *   uses no other (a test holds both to this list, and to ajv on the same manifests).
 * - `parseTemplate(text)` `{ manifest, diagnostics }`: YAML text to the validated manifest
 *   (null when any error is reported).
 * - `validateTemplate(value)` the diagnostics of a parsed manifest: the schema, then the cross
 *   references the schema cannot state (a layout's artwork, a primitive's parents, …).
 * - `contractFromManifest(manifest, { icons })` the compiler contract (the shape
 *   story-compile.mjs reads), or null for an invalid manifest. `icons` is the catalog's
 *   icon inventory by set id (`{ [set]: string[] }`); the manifest names sets, never icons.
 * - `templateVocabulary(manifest)` the generated class vocabulary: `{ pattern, issued, ink,
 *   fill, css }`, `css` one text whose every rule sits inside `@layer content`.
 * - `compareVersions(a, b)`, `requiredBump(previous, next)` and `checkPublication(previous,
 *   next)`: the semver rules of a template publication (concept §5). Removing or narrowing
 *   anything requires a major release, every other change at least a patch.
 *
 * Diagnostic: `{ code, severity: "error", path, message, keyword? }`, `path` a JSON pointer into
 * the manifest. Codes: `template-yaml` (not readable YAML), `template-schema` (with the failing
 * schema `keyword`), `template-reference` (a name that does not exist or collides),
 * `template-literal` (a colour literal in a part: parts use role tokens only).
 */
import { parseDocument } from "yaml";
import { yamlWriteProblem } from "./safe-yaml.mjs";
import {
  validateWaitingScreen,
  waitingScreenDocument,
} from "./story-waiting.mjs";
import {
  MOTION_DEFAULTS,
  compilePresentation,
  nearestOf,
} from "./story-compile.mjs";
import schema from "./story-template-schema.mjs";
import {
  createSchemaCheck,
  describeValue,
  isObject,
  pointer,
  same,
} from "./schema-check.mjs";
import { colourLiteralIn } from "./story-html.mjs";
import { compareVersions, parseVersion } from "../../src/spec/semver.mjs";

export const TEMPLATE_SCHEMA = schema;
export const MAX_TEMPLATE_LENGTH = 512 * 1024;
const MAX_DIAGNOSTICS = 200;
export const CLASS_PATTERN = "^(t-|u-|ic-|pr-)[a-z0-9-]+$";
// Utilities every template issues; they set layout, never colour or size from the brand.
const FIXED_UTILITIES = [
  ["u-row", "display: flex; flex-direction: row;"],
  ["u-col", "display: flex; flex-direction: column;"],
];
const ALIGN_UTILITIES = [
  ["u-center", "text-align: center;"],
  ["u-left", "text-align: left;"],
  ["u-right", "text-align: right;"],
  ["u-nowrap", "white-space: nowrap;"],
];
// DG-430 (RS-37 P2): layout utilities every design issues after the arrows.
const LAYOUT_UTILITIES = [
  ["u-fill", "flex: 1 1 0; min-width: 0; min-height: 0;"],
  ["u-stretch", "align-self: stretch; align-items: stretch;"],
  ["u-middle", "align-items: center;"],
  ["u-span-2", "grid-column: span 2;"],
  ["u-span-3", "grid-column: span 3;"],
  ["u-span-4", "grid-column: span 4;"],
];
/** DG-430 (RS-37 P3): the step an arrow label and a legend use: `caption`, else the smallest. */
/** DG-431 (RS-37 L): the look keys that name a token (`border` may also be `none`). */
const LOOK_TOKENS = [
  "fill",
  "ink",
  "border",
  "titleInk",
  "marker",
  "kickerInk",
  "headerFill",
  "headerInk",
  "lastFill",
  "bodyFill",
  "bodyInk",
];
/** DG-431 (RS-37 L): the look keys that only a chevron header uses. */
const CHEVRON_KEYS = [
  "headerFill",
  "headerInk",
  "lastFill",
  "bodyFill",
  "bodyInk",
];

function labelStep(scale) {
  if (Number.isFinite(scale.caption)) return scale.caption;
  return Math.min(...Object.values(scale));
}
// Panel names that would collide with the generated `pr-` families or address fixed chrome.
const RESERVED_PANEL = /^(?:fill|surface|fixed)(?:-|$)/;
// DG-418 (RS-36 B1): names a design may not give an added token. `--pr-icon-*` and `--pr-r-*`
// are custom properties the engine sets; a `dashed-…` token would make `pr-outline-dashed-<t>`
// ambiguous.
const RESERVED_TOKEN = /^(?:icon|r|dashed)(?:-|$)/;
// The fixed role names of the template contract §2 (the schema's `$defs/role`).
const ROLE_NAMES = new Set(schema.$defs.role.enum);
// DG-418 (RS-36 B3): the arrow utilities every design issues. CSS only: a 2px line in the
// element's background (the text colour), heads drawn with borders on pseudo-elements, the
// element filling its box along its axis and never shorter than 32px there.
const ARROW_LINE = "linear-gradient(currentColor, currentColor)";
const ARROW_HEAD = 10;
const ARROW_HALF = 6;
const ARROW_MIN = 32;
const arrowHead = (side, cross) =>
  `content: ""; position: absolute; width: 0; height: 0; border-style: solid; border-color: transparent; ${cross};` +
  ` border-${side}: ${ARROW_HEAD}px solid currentColor;`;
const ARROWS = (() => {
  const box = (horizontal) =>
    `display: block; position: relative; box-sizing: border-box; flex: 1 1 ${ARROW_MIN}px; align-self: stretch; ` +
    (horizontal
      ? `min-width: ${ARROW_MIN}px; min-height: ${ARROW_HALF * 2}px;`
      : `min-height: ${ARROW_MIN}px; min-width: ${ARROW_HALF * 2}px;`) +
    ` background-image: ${ARROW_LINE}; background-repeat: no-repeat;`;
  const line = (horizontal, heads, at) =>
    ` background-size: ${horizontal ? `calc(100% - ${heads * (ARROW_HEAD - 1)}px) 2px` : `2px calc(100% - ${heads * (ARROW_HEAD - 1)}px)`}; background-position: ${at};`;
  // A head at an end of the horizontal axis points along it: `border-left` draws a head pointing
  // right, `border-right` one pointing left; the same for the vertical axis with top and bottom.
  const across = (horizontal) =>
    horizontal
      ? `top: 50%; margin-top: -${ARROW_HALF}px; border-width: ${ARROW_HALF}px 0`
      : `left: 50%; margin-left: -${ARROW_HALF}px; border-width: 0 ${ARROW_HALF}px`;
  const head = (horizontal, end, pointing) =>
    arrowHead(pointing, `${across(horizontal)}; ${end}: 0`);
  return [
    ["right", true, [["after", "right", "left"]], "left center"],
    ["left", true, [["before", "left", "right"]], "right center"],
    ["down", false, [["after", "bottom", "top"]], "center top"],
    ["up", false, [["before", "top", "bottom"]], "center bottom"],
    [
      "both",
      true,
      [
        ["before", "left", "right"],
        ["after", "right", "left"],
      ],
      "center center",
    ],
    [
      "both-v",
      false,
      [
        ["before", "top", "bottom"],
        ["after", "bottom", "top"],
      ],
      "center center",
    ],
  ].map(([direction, horizontal, heads, at]) => ({
    name: `u-arrow-${direction}`,
    body: box(horizontal) + line(horizontal, heads.length, at),
    pseudo: heads.map(([element, end, pointing]) => [
      `.u-arrow-${direction}::${element}`,
      head(horizontal, end, pointing),
    ]),
  }));
})();

export const SCHEMA_KEYWORDS = Object.freeze([
  "$schema",
  "$defs",
  "$ref",
  "title",
  "description",
  "type",
  "const",
  "enum",
  "anyOf",
  "oneOf",
  "properties",
  "required",
  "additionalProperties",
  "propertyNames",
  "minProperties",
  "maxProperties",
  "items",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
]);

// ---------------------------------------------------------------------------------------------
// Schema validation: a small interpreter of the keywords above over the published schema, so
// the schema file is the single source of the manifest's shape.

/** Appends the schema problems of `value` at `path` to `out` (schema-check.mjs). */
const checkNode = createSchemaCheck(schema, "template-schema");

// ---------------------------------------------------------------------------------------------
// Cross references.

function referenceProblems(manifest) {
  const out = [];
  const fail = (path, message) =>
    out.push({ code: "template-reference", severity: "error", path, message });
  // DG-320: the schema lets a story design that names a theme leave its fonts, tokens and
  // artwork to the theme. Until theme resolution lands (DG-321) nothing fills them in, so a
  // manifest still carries its own; this check goes when the resolver does.
  // DG-581: `on: closing` decorates a document's closing band; a story has no such band.
  for (const [name, zone] of Object.entries(manifest.zones ?? {}))
    if (zone?.on === "closing")
      fail(
        `/zones/${name}/on`,
        `Zone ${name}: on: closing is not for a story design; a closing band is a document rule.`,
      );
  const unresolved = ["fonts", "tokens", "artwork"].filter(
    (key) => !Object.hasOwn(manifest, key),
  );
  if (unresolved.length) {
    for (const key of unresolved)
      fail(
        `/${key}`,
        `${key} is required for now: a story design that names a theme still carries its own fonts, tokens and artwork until themes resolve (DG-321).`,
      );
    return out;
  }
  for (const [name, zone] of Object.entries(manifest.zones ?? {})) {
    const layout = zone.on.startsWith("layout:") ? zone.on.slice(7) : null;
    if (layout && !Object.hasOwn(manifest.layouts, layout))
      fail(
        `/zones/${name}/on`,
        `Zone ${name}: layout ${layout} is not defined.`,
      );
    if (zone.content.art && !Object.hasOwn(manifest.artwork, zone.content.art))
      fail(
        `/zones/${name}/content/art`,
        `Zone ${name}: artwork ${zone.content.art} is not defined.`,
      );
  }
  // DG-418 (RS-36 B1): every colour the vocabulary, the surfaces and the contrast pairs name is
  // a token the design defines (a fixed role or one it adds).
  const tokens = new Set(Object.keys(manifest.tokens));
  const token = (path, name) => {
    if (tokens.has(name)) return;
    // DG-429 (RS-37 F2): the error names the nearest defined token when one is close.
    const nearest = typeof name === "string" ? nearestOf(name, tokens) : null;
    fail(
      path,
      `Token ${name} is not defined.${nearest ? ` Did you mean ${nearest}?` : ""}`,
    );
  };
  // DG-431 (RS-37 L, T): a named weight is one the fonts define; a scale step one the scale has.
  const weightName = (path, weight) => {
    if (
      typeof weight === "string" &&
      manifest.fonts.weights[weight] === undefined
    )
      fail(path, `Weight ${weight} is not in fonts.weights.`);
  };
  const scaleStep = (path, step) => {
    if (step === undefined || Object.hasOwn(manifest.scale, step)) return;
    const nearest = nearestOf(step, Object.keys(manifest.scale));
    fail(
      path,
      `Scale step ${step} is not defined.${nearest ? ` Did you mean ${nearest}?` : ""}`,
    );
  };
  // DG-431 (RS-37 T): the table styling names tokens, weights and a scale step.
  const table = manifest.vocabulary.table;
  if (table) {
    for (const [path, name] of [
      ["header/fill", table.header?.fill],
      ["header/ink", table.header?.ink],
      ["stripe", table.stripe],
      ["firstColumn/ink", table.firstColumn?.ink],
      ["rule", table.rule],
    ])
      if (name !== undefined) token(`/vocabulary/table/${path}`, name);
    for (const [path, weight] of [
      ["header/weight", table.header?.weight],
      ["firstColumn/weight", table.firstColumn?.weight],
      ["body/weight", table.body?.weight],
    ])
      weightName(`/vocabulary/table/${path}`, weight);
    scaleStep("/vocabulary/table/scale", table.scale);
    scaleStep("/vocabulary/table/note", table.note);
  }
  for (const name of tokens)
    if (!ROLE_NAMES.has(name) && RESERVED_TOKEN.test(name))
      fail(
        pointer("/tokens", name),
        `Token ${name} collides with a name the engine uses (icon-, r- and dashed- are reserved).`,
      );
  for (const [id, surface] of Object.entries(manifest.surfaces))
    for (const key of [
      "background",
      "ink",
      "title",
      "subtitle",
      "iconBase",
      "iconAccent",
      "keyPhrase",
    ])
      if (surface[key] !== undefined)
        token(`${pointer("/surfaces", id)}/${key}`, surface[key]);
  manifest.vocabulary.ink.forEach((name, index) =>
    token(`/vocabulary/ink/${index}`, name),
  );
  for (const [fill, implied] of Object.entries(manifest.vocabulary.fills)) {
    const at = pointer("/vocabulary/fills", fill);
    if (!tokens.has(fill)) fail(at, `Token ${fill} is not defined.`);
    else token(at, implied);
  }
  (manifest.vocabulary.outlines ?? []).forEach((name, index) =>
    token(`/vocabulary/outlines/${index}`, name),
  );
  for (const list of ["allowed", "forbidden"])
    manifest.contrast[list].forEach((pair, index) => {
      for (const side of ["ink", "on"])
        pair[side].forEach((name, at) =>
          token(`/contrast/${list}/${index}/${side}/${at}`, name),
        );
      // A size or weight only qualifies an allowance; a forbidden pair is forbidden for all text.
      for (const key of ["minPx", "weight"])
        if (list === "forbidden" && pair[key] !== undefined)
          fail(
            `/contrast/${list}/${index}/${key}`,
            `A forbidden pair takes no ${key}: only an allowed pair is qualified by size or weight.`,
          );
    });
  const surfaces = new Set(Object.keys(manifest.surfaces));
  const artwork = new Set(Object.keys(manifest.artwork));
  if (
    manifest.stage?.background?.kind === "image" &&
    !artwork.has(manifest.stage.background.artwork)
  )
    fail(
      "/stage/background/artwork",
      `Artwork ${manifest.stage.background.artwork} is not defined.`,
    );
  const layouts = new Set(Object.keys(manifest.layouts));
  const primitives = new Set(Object.keys(manifest.primitives));
  const spacing = new Set(Object.keys(manifest.vocabulary.spacing));
  if (!surfaces.has(manifest.defaultSurface))
    fail(
      "/defaultSurface",
      `Surface ${manifest.defaultSurface} is not defined.`,
    );
  for (const [zone, spec] of Object.entries(manifest.fixed)) {
    const at = pointer("/fixed", zone);
    if (spec.artwork !== undefined && !artwork.has(spec.artwork))
      fail(`${at}/artwork`, `Artwork ${spec.artwork} is not defined.`);
    for (const [surface, piece] of Object.entries(spec.logo ?? {})) {
      if (!surfaces.has(surface))
        fail(
          pointer(`${at}/logo`, surface),
          `Surface ${surface} is not defined.`,
        );
      if (!artwork.has(piece))
        fail(
          pointer(`${at}/logo`, surface),
          `Artwork ${piece} is not defined.`,
        );
    }
  }
  for (const [id, piece] of Object.entries(manifest.artwork)) {
    if (piece.width === undefined) continue;
    const at = pointer("/artwork", id);
    if (piece.anchor === "full")
      fail(`${at}/width`, `Artwork ${id} is full bleed and takes no width.`);
    if (piece.width > manifest.canvas.width)
      fail(`${at}/width`, `Artwork ${id} is wider than the canvas.`);
  }
  for (const [id, layout] of Object.entries(manifest.layouts)) {
    const at = pointer("/layouts", id);
    for (const [zone, change] of Object.entries(layout.fixed ?? {})) {
      // `false` leaves the zone out on this layout; only a zone that exists can be left out.
      const here = pointer(`${at}/fixed`, zone);
      if (!Object.hasOwn(manifest.fixed, zone))
        fail(here, `Fixed zone ${zone} is not defined.`);
      else if (change && change.logo && !manifest.fixed[zone].logo)
        fail(`${here}/logo`, `Fixed zone ${zone} draws no logo.`);
      for (const [surface, piece] of Object.entries(change?.logo ?? {})) {
        if (!layout.surfaces.includes(surface))
          fail(
            pointer(`${here}/logo`, surface),
            `Surface ${surface} is not in surfaces.`,
          );
        if (!artwork.has(piece))
          fail(
            pointer(`${here}/logo`, surface),
            `Artwork ${piece} is not defined.`,
          );
      }
    }
    layout.surfaces.forEach((surface, index) => {
      if (!surfaces.has(surface))
        fail(`${at}/surfaces/${index}`, `Surface ${surface} is not defined.`);
    });
    if (!layout.surfaces.includes(layout.surface))
      fail(`${at}/surface`, `Surface ${layout.surface} is not in surfaces.`);
    (layout.artwork ?? []).forEach((piece, index) => {
      if (!artwork.has(piece))
        fail(`${at}/artwork/${index}`, `Artwork ${piece} is not defined.`);
    });
    (layout.retiredArtwork ?? []).forEach((piece, index) => {
      if (!artwork.has(piece))
        fail(
          `${at}/retiredArtwork/${index}`,
          `Artwork ${piece} is not defined.`,
        );
      else if ((layout.artwork ?? []).includes(piece))
        fail(
          `${at}/retiredArtwork/${index}`,
          `Artwork ${piece} is both offered and retired.`,
        );
    });
    if (
      layout.main !== undefined &&
      layout.main !== null &&
      !Object.hasOwn(layout.regions, layout.main)
    )
      fail(`${at}/main`, `Region ${layout.main} is not defined.`);
    // DG-429 (RS-37 F2): a region's ink is a token, its scale a step; a named weight is one the fonts define.
    for (const [name, region] of Object.entries(layout.regions)) {
      const here = pointer(`${at}/regions`, name);
      if (region.ink !== undefined) token(`${here}/ink`, region.ink);
      if (
        region.scale !== undefined &&
        !Object.hasOwn(manifest.scale, region.scale)
      ) {
        const nearest = nearestOf(region.scale, Object.keys(manifest.scale));
        fail(
          `${here}/scale`,
          `Scale step ${region.scale} is not defined.${nearest ? ` Did you mean ${nearest}?` : ""}`,
        );
      }
      if (
        typeof region.weight === "string" &&
        manifest.fonts.weights[region.weight] === undefined
      )
        fail(
          `${here}/weight`,
          `Weight ${region.weight} is not in fonts.weights.`,
        );
    }
  }
  for (const [id, primitive] of Object.entries(manifest.primitives)) {
    const at = pointer("/primitives", id);
    (primitive.children?.of ?? []).forEach((child, index) => {
      if (!primitives.has(child))
        fail(
          `${at}/children/of/${index}`,
          `Primitive ${child} is not defined.`,
        );
    });
    primitive.parents.forEach((parent, index) => {
      if (parent !== "@region" && parent !== "box" && !primitives.has(parent))
        fail(`${at}/parents/${index}`, `Primitive ${parent} is not defined.`);
    });
    if (primitive.countsAs !== undefined && !primitives.has(primitive.countsAs))
      fail(`${at}/countsAs`, `Primitive ${primitive.countsAs} is not defined.`);
    // DG-431 (RS-37 L): a look names tokens, a scale step, weights and an icon size the design
    // defines; `look` is the attribute the contract adds, so the design cannot declare its own.
    if (primitive.looks) {
      if (Object.hasOwn(primitive.attributes, "look"))
        fail(
          `${at}/attributes/look`,
          "Attribute look is reserved for the primitive's looks.",
        );
      for (const [name, look] of Object.entries(primitive.looks)) {
        const here = pointer(`${at}/looks`, name);
        for (const key of LOOK_TOKENS)
          if (
            look[key] !== undefined &&
            !(key === "border" && look[key] === "none")
          )
            token(`${here}/${key}`, look[key]);
        for (const key of ["titleWeight", "bodyWeight"])
          weightName(`${here}/${key}`, look[key]);
        scaleStep(`${here}/titleScale`, look.titleScale);
        scaleStep(`${here}/bodyScale`, look.bodyScale);
        if (
          look.iconSize !== undefined &&
          !Object.hasOwn(manifest.icons.sizes, look.iconSize)
        ) {
          const nearest = nearestOf(
            look.iconSize,
            Object.keys(manifest.icons.sizes),
          );
          fail(
            `${here}/iconSize`,
            `Icon size ${look.iconSize} is not defined.${nearest ? ` Did you mean ${nearest}?` : ""}`,
          );
        }
        if (look.header === "chevron" && !primitive.children)
          fail(
            `${here}/header`,
            `A chevron header draws the children's titles; primitive ${id} has no children.`,
          );
        for (const key of CHEVRON_KEYS)
          if (look[key] !== undefined && look.header !== "chevron")
            fail(`${here}/${key}`, `${key} needs header: chevron.`);
      }
    }
  }
  manifest.vocabulary.surfaces.forEach((surface, index) => {
    if (!surfaces.has(surface))
      fail(
        `/vocabulary/surfaces/${index}`,
        `Surface ${surface} is not defined.`,
      );
  });
  const outlineClasses = new Set(
    (manifest.vocabulary.outlines ?? []).flatMap((name) => [
      `outline-${name}`,
      `outline-dashed-${name}`,
    ]),
  );
  for (const [panel, spec] of Object.entries(manifest.vocabulary.panels)) {
    const at = pointer("/vocabulary/panels", panel);
    if (RESERVED_PANEL.test(panel) || outlineClasses.has(panel))
      fail(at, `Panel ${panel} collides with a generated class family.`);
    for (const key of ["padding", "gap"])
      if (!spacing.has(String(spec[key])))
        fail(`${at}/${key}`, `Spacing step ${spec[key]} is not defined.`);
    // DG-430 (RS-37 P1): a panel's appearance names tokens; its label a scale step and a weight.
    for (const key of ["fill", "ink", "border"])
      if (spec[key] !== undefined) token(`${at}/${key}`, spec[key]);
    if (spec.borderWidth !== undefined && spec.border === undefined)
      fail(`${at}/borderWidth`, "A border width needs a border token.");
    if (spec.label) {
      const label = spec.label;
      if (!Object.hasOwn(manifest.scale, label.scale)) {
        const nearest = nearestOf(label.scale, Object.keys(manifest.scale));
        fail(
          `${at}/label/scale`,
          `Scale step ${label.scale} is not defined.${nearest ? ` Did you mean ${nearest}?` : ""}`,
        );
      }
      if (label.ink !== undefined) token(`${at}/label/ink`, label.ink);
      if (
        typeof label.weight === "string" &&
        manifest.fonts.weights[label.weight] === undefined
      )
        fail(
          `${at}/label/weight`,
          `Weight ${label.weight} is not in fonts.weights.`,
        );
      if (Object.hasOwn(manifest.vocabulary.panels, `${panel}-label`))
        fail(
          `${at}/label`,
          `Panel ${panel}-label collides with the label class of panel ${panel}.`,
        );
    }
  }
  for (const [id, kind] of Object.entries(manifest.kinds)) {
    const at = pointer("/kinds", id);
    if (!layouts.has(kind.defaultLayout))
      fail(
        `${at}/defaultLayout`,
        `Layout ${kind.defaultLayout} is not defined.`,
      );
    (kind.outline ?? []).forEach((layout, index) => {
      if (!layouts.has(layout))
        fail(`${at}/outline/${index}`, `Layout ${layout} is not defined.`);
    });
  }
  for (const [part, files] of Object.entries(manifest.parts ?? {})) {
    const at = pointer("/parts", part);
    if (part !== "master" && !layouts.has(part))
      fail(
        at,
        `Layout ${part} is not defined (a part belongs to a layout or the master).`,
      );
    for (const [file, text] of Object.entries(files)) {
      const literal = colourLiteralIn(text);
      if (literal)
        out.push({
          code: "template-literal",
          severity: "error",
          path: `${at}/${file}`,
          message: `Colour literal ${literal}: a part uses role tokens (var(--pr-<role>)) only.`,
        });
    }
  }
  // RS-32 motion contract section 1: a meaning plays one of the design's own transitions.
  const transitions = new Set(manifest.motion.transitions);
  for (const [meaning, transition] of Object.entries(
    manifest.motion.meaning ?? {},
  ))
    if (!transitions.has(transition))
      fail(
        pointer("/motion/meaning", meaning),
        `Meaning ${meaning}: transition ${transition} is not in motion.transitions.`,
      );
  return out;
}

/**
 * The motion block of the compiler contract: the manifest's, with the section 1 defaults for
 * the keys it leaves out, so `story` (verb contract) always answers all six.
 */
function motionOf(motion) {
  return {
    transitions: [...motion.transitions],
    animations: [...motion.animations],
    exits: [...(motion.exits ?? MOTION_DEFAULTS.exits)],
    speeds: { ...(motion.speeds ?? MOTION_DEFAULTS.speeds) },
    easings: [...(motion.easings ?? MOTION_DEFAULTS.easings)],
    meaning: { ...(motion.meaning ?? {}) },
  };
}

/** The diagnostics of a parsed manifest; an empty list means valid. */
export function validateTemplate(value) {
  const out = [];
  try {
    checkNode(value, schema, "", out);
    // A generated class cannot repeat: each family has its own prefix and takes its names from
    // mapping keys or uniqueItems lists, and panel names avoid the reserved prefixes (above).
    if (!out.length) out.push(...referenceProblems(value));
    if (
      !out.length &&
      value.printSize &&
      Math.abs(
        value.printSize.width / value.printSize.height -
          value.canvas.width / value.canvas.height,
      ) > 0.000001
    )
      out.push({
        code: "template-reference",
        severity: "error",
        path: "/printSize",
        message:
          "The print sheet must have the same aspect ratio as the slide canvas.",
      });
    if (!out.length && value.waitingScreen !== undefined) {
      const problem = validateWaitingScreen(value.waitingScreen);
      // The recursive contract validation sees a manifest without a waiting screen.
      const { waitingScreen, ...plain } = value;
      const contract = problem ? null : contractFromManifest(plain);
      const errors = contract
        ? compilePresentation(
            waitingScreenDocument(waitingScreen.source, plain),
            contract,
            null,
            { purpose: "approve", iconNamesAvailable: false },
          ).diagnostics.filter((d) => d.severity === "error")
        : [];
      if (problem || errors.length)
        out.push({
          code: "template-reference",
          severity: "error",
          path: "/waitingScreen/source",
          message: problem ?? `Waiting screen: ${errors[0].message}`,
        });
    }
  } catch (error) {
    // A defensive net: user input must never throw out of this module.
    out.push({
      code: "template-schema",
      severity: "error",
      keyword: "internal",
      path: "",
      message: `The manifest could not be checked: ${error?.message ?? error}`,
    });
  }
  return out.slice(0, MAX_DIAGNOSTICS);
}

/**
 * Parses and validates a manifest's YAML text. Text past a YAML write bound (safe-yaml.mjs
 * `yamlWriteProblem`, DG-441) is not parsed: one `template-yaml` error naming the bound.
 */
export function parseTemplate(text) {
  const yamlProblem = (message, path = "") => ({
    manifest: null,
    diagnostics: [{ code: "template-yaml", severity: "error", path, message }],
  });
  if (typeof text !== "string") return yamlProblem("The manifest is not text.");
  if (text.length > MAX_TEMPLATE_LENGTH)
    return yamlProblem(
      `The manifest is longer than ${MAX_TEMPLATE_LENGTH} characters.`,
    );
  // DG-441: the YAML write bounds every `story-template` save holds (safe-yaml.mjs) hold before
  // the parser runs, so a manifest stored before them is unreadable YAML, never parsed.
  const bound = yamlWriteProblem(text);
  if (bound !== null) return yamlProblem(bound.message);
  let value;
  try {
    const document = parseDocument(text, {
      uniqueKeys: true,
      prettyErrors: true,
    });
    if (document.errors.length)
      return yamlProblem(document.errors[0].message.split("\n")[0]);
    value = document.toJS({ maxAliasCount: 100 });
  } catch (error) {
    return yamlProblem(String(error?.message ?? error).split("\n")[0]);
  }
  const diagnostics = validateTemplate(value);
  return { manifest: diagnostics.length ? null : value, diagnostics };
}

// ---------------------------------------------------------------------------------------------
// Class vocabulary (contract §4 layer 5, §6 custom HTML).

/** The icon stroke roles a surface declares, as the custom properties its icons read (contract §2). */
function iconVariables(surface) {
  let css = "";
  if (surface.iconBase)
    css += ` --pr-icon-base: var(--pr-${surface.iconBase});`;
  if (surface.iconAccent)
    css += ` --pr-icon-accent: var(--pr-${surface.iconAccent});`;
  return css;
}

function buildVocabulary(manifest) {
  const { scale, surfaces, vocabulary, icons, fonts } = manifest;
  const rules = [];
  const ink = {};
  const fill = {};
  const add = (name, body) => rules.push([name, body]);
  for (const [step, px] of Object.entries(scale))
    add(`t-${step}`, `font-size: ${px}px;`);
  for (const role of vocabulary.ink) {
    add(`u-ink-${role}`, `color: var(--pr-${role});`);
    ink[`u-ink-${role}`] = role;
  }
  for (const [role, implied] of Object.entries(vocabulary.fills)) {
    add(
      `pr-fill-${role}`,
      `background-color: var(--pr-${role}); color: var(--pr-${implied});`,
    );
    fill[`pr-fill-${role}`] = { background: role, ink: implied };
  }
  for (const id of vocabulary.surfaces) {
    const surface = surfaces[id];
    add(
      `pr-surface-${id}`,
      `background-color: var(--pr-${surface.background}); color: var(--pr-${surface.ink});${iconVariables(surface)}`,
    );
    fill[`pr-surface-${id}`] = {
      background: surface.background,
      ink: surface.ink,
    };
  }
  // DG-430 (RS-37 P1): a panel's fill, ink and border are rules of their own, printed before every
  // other rule, so a pr-fill-*, pr-outline-* or u-ink-* written on the panel wins. The panel's own
  // rule stays as before; a panel without the keys prints no appearance rule.
  const appearance = [];
  const labels = [];
  for (const [panel, spec] of Object.entries(vocabulary.panels)) {
    add(
      `pr-${panel}`,
      `display: flex; flex-direction: column; gap: ${vocabulary.spacing[spec.gap]}px; padding: ${vocabulary.spacing[spec.padding]}px; border-radius: ${spec.radius}px;`,
    );
    const look = [
      spec.fill !== undefined
        ? `background-color: var(--pr-${spec.fill});`
        : null,
      spec.ink !== undefined ? `color: var(--pr-${spec.ink});` : null,
      spec.border !== undefined
        ? `box-sizing: border-box; border: ${spec.borderWidth ?? 1}px solid var(--pr-${spec.border});`
        : null,
    ].filter(Boolean);
    if (look.length) appearance.push([`pr-${panel}`, look.join(" ")]);
    if (spec.fill !== undefined)
      fill[`pr-${panel}`] = {
        background: spec.fill,
        ...(spec.ink !== undefined ? { ink: spec.ink } : {}),
      };
    else if (spec.ink !== undefined) ink[`pr-${panel}`] = spec.ink;
    if (spec.label) labels.push([panel, spec.label]);
  }
  for (const [name, body] of FIXED_UTILITIES) add(name, body);
  for (const count of vocabulary.grid)
    add(
      `u-grid-${count}`,
      `display: grid; grid-template-columns: repeat(${count}, minmax(0, 1fr));`,
    );
  for (const [step, px] of Object.entries(vocabulary.spacing))
    add(`u-gap-${step}`, `gap: ${px}px;`);
  for (const [name, body] of ALIGN_UTILITIES) add(name, body);
  add("u-bold", `font-weight: ${fonts.weights.bold};`);
  for (const [size, px] of Object.entries(icons.sizes))
    add(`ic-${size}`, `width: ${px}px; height: ${px}px;`);
  // DG-418: the classes below come after every class issued before, so a design without
  // outlines issues the same list as before with the arrows at its end.
  const outline = {};
  for (const name of vocabulary.outlines ?? [])
    for (const style of ["solid", "dashed"]) {
      const className =
        style === "solid" ? `pr-outline-${name}` : `pr-outline-dashed-${name}`;
      add(
        className,
        `box-sizing: border-box; border: 2px ${style} var(--pr-${name});`,
      );
      outline[className] = { token: name, style };
    }
  const pseudo = [];
  for (const arrow of ARROWS) {
    add(arrow.name, arrow.body);
    pseudo.push(...arrow.pseudo);
  }
  // DG-430 (RS-37 P3): text inside an arrow is a label the renderer wraps; it sits at the middle
  // of the line, above a horizontal one and right of a vertical one, at the smallest step.
  const caption = labelStep(scale);
  for (const arrow of ARROWS) {
    const horizontal =
      !arrow.name.endsWith("-down") &&
      !arrow.name.endsWith("-up") &&
      !arrow.name.endsWith("-both-v");
    pseudo.push([
      `.${arrow.name} > [data-arrow-label]`,
      `position: absolute; font-size: ${caption}px; line-height: 1.2; white-space: nowrap; ` +
        (horizontal
          ? "left: 50%; bottom: calc(50% + 4px); transform: translateX(-50%); text-align: center;"
          : `top: 50%; left: calc(50% + ${ARROW_HALF + 4}px); transform: translateY(-50%);`),
    ]);
    pseudo.push([
      `.${arrow.name}:has(> [data-arrow-label])`,
      horizontal
        ? `min-height: ${Math.ceil(caption * 1.2 + 4) * 2}px;`
        : `min-width: ${Math.ceil(caption * 1.2 + ARROW_HALF + 4) * 2}px;`,
    ]);
  }
  // DG-430 (RS-37 P2): layout and weight utilities, after the arrows so the issued list before
  // them is unchanged. `u-middle` centres across a row and along a column.
  for (const [name, body] of LAYOUT_UTILITIES) add(name, body);
  pseudo.push(
    [".u-stretch > *", "align-self: stretch;"],
    [".u-col.u-middle", "justify-content: center; align-items: stretch;"],
  );
  add("u-regular", `font-weight: ${fonts.weights.regular};`);
  if (fonts.weights.light !== undefined)
    add("u-light", `font-weight: ${fonts.weights.light};`);
  // DG-430 (RS-37 P4): the legend the renderer fills from the slide's data-legend elements.
  add(
    "u-legend",
    `display: flex; flex-wrap: wrap; align-items: center; gap: 8px 24px; font-size: ${caption}px;`,
  );
  pseudo.push(
    [
      ".u-legend > [data-legend-entry]",
      "display: inline-flex; align-items: center; gap: 8px;",
    ],
    [
      ".u-legend [data-legend-swatch]",
      "display: inline-block; box-sizing: border-box; width: 1.2em; height: 0.8em; border-radius: 2px;",
    ],
  );
  // DG-464: two rules after every rule before, so the list above keeps its text and order.
  // A stretched column shares its height between its children as a grid's rows do: each grows
  // from nothing and never below its content (a child's own `u-fill` lets it shrink further).
  pseudo.push([".u-col.u-stretch > *", "flex: 1 1 0;"]);
  // A panel is a column, so `u-middle` on it centres along the column as `.u-col.u-middle`
  // does; a panel set out as a row or a grid keeps centring across it.
  const across = [
    ".u-row",
    ...vocabulary.grid.map((count) => `.u-grid-${count}`),
  ].join(", ");
  for (const panel of Object.keys(vocabulary.panels))
    pseudo.push([
      `.pr-${panel}.u-middle:not(${across})`,
      "justify-content: center; align-items: stretch;",
    ]);
  // DG-430 (RS-37 P1): the label class of a panel with a label.
  for (const [panel, label] of labels) {
    const weight =
      typeof label.weight === "string"
        ? fonts.weights[label.weight]
        : label.weight;
    appearance.push([
      `pr-${panel}-label`,
      [
        `font-size: ${scale[label.scale]}px;`,
        weight !== undefined ? `font-weight: ${weight};` : null,
        label.ink !== undefined ? `color: var(--pr-${label.ink});` : null,
        label.caps
          ? "text-transform: uppercase; letter-spacing: 0.04em;"
          : null,
        "align-self: flex-start;",
      ]
        .filter(Boolean)
        .join(" "),
    ]);
    rules.push([`pr-${panel}-label`, null]);
    if (label.ink !== undefined) ink[`pr-${panel}-label`] = label.ink;
  }
  // DG-419 (RS-36 B6): every rule here is one class in one layer, so the later rule wins. A fill
  // and a surface set the ink they imply; an ink class written beside them (or below them) must
  // win, so the ink rules are written last. `issued` keeps its order.
  const isInk = ([name]) => name.startsWith("u-ink-");
  const ordered = [
    ...rules.filter((rule) => !isInk(rule)),
    ...rules.filter(isInk),
  ];
  const css = `@layer content {\n${[
    ...appearance.map(([name, body]) => `  .${name} { ${body} }`),
    ...ordered
      .filter(([, body]) => body !== null)
      .map(([name, body]) => `  .${name} { ${body} }`),
    ...pseudo.map(([selector, body]) => `  ${selector} { ${body} }`),
  ].join("\n")}\n}\n`;
  return {
    pattern: CLASS_PATTERN,
    issued: rules.map(([name]) => name),
    ink,
    fill,
    outline,
    weight: {
      regular: fonts.weights.regular,
      bold: fonts.weights.bold,
      ...(fonts.weights.light !== undefined
        ? { light: fonts.weights.light }
        : {}),
    },
    css,
  };
}

/** The class vocabulary a manifest issues, or null for an invalid manifest. */
export function templateVocabulary(manifest) {
  if (validateTemplate(manifest).length) return null;
  const { pattern, issued, ink, fill, outline, css } =
    buildVocabulary(manifest);
  return { pattern, issued, ink, fill, outline, css };
}

// ---------------------------------------------------------------------------------------------
// The compiler contract.

const clone = (value) => JSON.parse(JSON.stringify(value));
const dropFalse = (object, keys) => {
  const copy = clone(object);
  for (const key of keys) if (copy[key] === false) delete copy[key];
  return copy;
};

/**
 * The compiled contract of a manifest (what story-compile.mjs and, later,
 * `story` (verb contract) read), or null when the manifest is invalid.
 */
export function contractFromManifest(manifest, { icons = {} } = {}) {
  if (validateTemplate(manifest).length) return null;
  const vocabulary = buildVocabulary(manifest);
  return {
    template: { name: manifest.template, version: manifest.version },
    canvas: { ...manifest.canvas },
    tokens: { ...manifest.tokens },
    scale: { ...manifest.scale },
    surfaces: Object.fromEntries(
      Object.entries(manifest.surfaces).map(([id, s]) => [
        id,
        { background: s.background, ink: s.ink },
      ]),
    ),
    defaultSurface: manifest.defaultSurface,
    contrast: clone(manifest.contrast),
    fixed: Object.entries(manifest.fixed).map(([zone, spec]) => {
      const entry = { zone, x: spec.x, y: spec.y, w: spec.w, h: spec.h };
      if (spec.artwork !== undefined) {
        const piece = manifest.artwork[spec.artwork];
        entry.anchor = piece.anchor;
        entry.flip = piece.flip;
      }
      return entry;
    }),
    layouts: Object.entries(manifest.layouts).map(([id, layout]) => ({
      id,
      surfaces: [...layout.surfaces],
      surface: layout.surface,
      ...(layout.artwork ? { artwork: [...layout.artwork] } : {}),
      ...(layout.retiredArtwork
        ? { retiredArtwork: [...layout.retiredArtwork] }
        : {}),
      main: layout.main ?? null,
      regions: Object.entries(layout.regions).map(([name, spec]) => {
        const { at: _at, ...slot } = dropFalse(spec, [
          "required",
          "positionable",
        ]);
        return { name, ...slot };
      }),
    })),
    primitives: Object.entries(manifest.primitives).map(([id, primitive]) => {
      const { description: _description, ...rest } = clone(primitive);
      rest.attributes = Object.fromEntries(
        Object.entries(rest.attributes).map(([name, attribute]) => [
          name,
          dropFalse(attribute, ["required"]),
        ]),
      );
      // DG-431 (RS-37 L): a primitive with looks takes `look=<name>`; the looks stay the design's.
      if (rest.looks) {
        rest.attributes.look = {
          type: "enum",
          values: Object.keys(rest.looks),
        };
        delete rest.looks;
      }
      return { id, ...rest };
    }),
    classes: {
      pattern: vocabulary.pattern,
      issued: vocabulary.issued,
      ink: vocabulary.ink,
      fill: vocabulary.fill,
      outline: vocabulary.outline,
      weight: vocabulary.weight,
    },
    icons: {
      sets: Object.keys(manifest.icons.sets).map((id) => ({
        id,
        icons: Array.isArray(icons[id]) ? [...icons[id]] : [],
      })),
    },
    ...(manifest.stage ? { stage: clone(manifest.stage) } : {}),
    ...(manifest.waitingScreen
      ? { waitingScreen: clone(manifest.waitingScreen) }
      : {}),
    motion: motionOf(manifest.motion),
    tones: clone(manifest.tones),
    kinds: Object.entries(manifest.kinds).map(([id, kind]) => ({
      id,
      fields: [...kind.fields],
      defaultLayout: kind.defaultLayout,
      ...(kind.outline ? { outline: [...kind.outline] } : {}),
    })),
  };
}

// ---------------------------------------------------------------------------------------------
// Version rules (concept §5).

const RANK = { patch: 1, minor: 2, major: 3 };

// DG-321: the semver parsing and precedence live in src/spec/semver.mjs, shared with the theme
// resolver; `compareVersions` stays exported here for its callers.
export { compareVersions };

/** The release level a version step declares, or null when `next` is not greater. */
function declaredBump(previous, next) {
  if (compareVersions(next, previous) !== 1) return null;
  const x = parseVersion(previous).numbers;
  const y = parseVersion(next).numbers;
  if (y[0] !== x[0]) return "major";
  if (y[1] !== x[1]) return "minor";
  return "patch";
}

/**
 * The minimum release level `next` needs after `previous` (both valid manifests) and why:
 * `{ bump, suggested, reasons: [{ bump, path, message }] }`. Removing or narrowing anything
 * (a layout, region, region budget, primitive, attribute, enum value, token role, fixed zone,
 * issued class, …) needs a major release; anything else needs at least a patch, so `bump` is
 * `major` or `patch`. Each reason names the level its change suggests (additions `minor`,
 * value, geometry and CSS changes `patch`); `suggested` is the highest of them.
 */
export function requiredBump(previous, next) {
  const reasons = [];
  const need = (bump, path, message) => reasons.push({ bump, path, message });
  const keysOf = (value) => (isObject(value) ? Object.keys(value) : []);
  /** Removed keys → major, added → minor, kept ones handed to `each`. */
  const diffMap = (a, b, path, label, each) => {
    for (const key of keysOf(a))
      if (!Object.hasOwn(b ?? {}, key))
        need("major", pointer(path, key), `${label} ${key} was removed.`);
      else each?.(a[key], b[key], pointer(path, key), key);
    for (const key of keysOf(b))
      if (!Object.hasOwn(a ?? {}, key))
        need("minor", pointer(path, key), `${label} ${key} was added.`);
  };
  const diffList = (a = [], b = [], path, label) => {
    for (const item of a)
      if (!b.includes(item))
        need("major", path, `${label} ${item} was removed.`);
    for (const item of b)
      if (!a.includes(item)) need("minor", path, `${label} ${item} was added.`);
  };
  const changed = (a, b, path, message) => {
    if (!same(a, b)) need("patch", path, message);
  };
  /** An upper bound: lowered or newly set narrows; raised or dropped widens. */
  const upper = (a, b, path, label) => {
    if (a === b) return;
    if (b !== undefined && (a === undefined || b < a))
      need(
        "major",
        path,
        `${label} was lowered from ${a ?? "unbounded"} to ${b}.`,
      );
    else
      need(
        "minor",
        path,
        `${label} was raised from ${a} to ${b ?? "unbounded"}.`,
      );
  };
  /** A lower bound: raised or newly set narrows. */
  const lower = (a, b, path, label) => {
    if ((a ?? 0) === (b ?? 0)) return;
    if ((b ?? 0) > (a ?? 0))
      need("major", path, `${label} was raised from ${a ?? 0} to ${b}.`);
    else need("minor", path, `${label} was lowered from ${a} to ${b ?? 0}.`);
  };
  const flag = (a, b, path, label, narrowWhen) => {
    if (Boolean(a) === Boolean(b)) return;
    need(
      Boolean(b) === narrowWhen ? "major" : "minor",
      path,
      `${label} changed from ${Boolean(a)} to ${Boolean(b)}.`,
    );
  };
  const value = (a, b, path, label) => {
    if (!same(a, b))
      need(
        "minor",
        path,
        `${label} changed from ${describeValue(a)} to ${describeValue(b)}.`,
      );
  };

  if (previous.template !== next.template)
    need(
      "major",
      "/template",
      `The template was renamed from ${previous.template} to ${next.template}.`,
    );
  diffMap(
    previous.tokens,
    next.tokens,
    "/tokens",
    "Token role",
    (a, b, path, key) => changed(a, b, path, `Token ${key} changed value.`),
  );
  diffMap(
    previous.scale,
    next.scale,
    "/scale",
    "Scale step",
    (a, b, path, key) => changed(a, b, path, `Scale step ${key} changed size.`),
  );
  diffMap(
    previous.surfaces,
    next.surfaces,
    "/surfaces",
    "Surface",
    (a, b, path, key) => changed(a, b, path, `Surface ${key} changed roles.`),
  );
  value(
    previous.defaultSurface,
    next.defaultSurface,
    "/defaultSurface",
    "The default surface",
  );
  changed(previous.fonts, next.fonts, "/fonts", "Fonts changed.");
  changed(
    previous.waitingScreen,
    next.waitingScreen,
    "/waitingScreen",
    "The Atlas waiting screen changed.",
  );
  changed(
    previous.stage,
    next.stage,
    "/stage",
    "The audience background or slide transition changed.",
  );
  changed(
    previous.title,
    next.title,
    "/title",
    "The title convention changed.",
  );
  changed(
    previous.description,
    next.description,
    "/description",
    "The description changed.",
  );

  // Contrast: a stricter minimum, a pair no longer allowed or a newly forbidden pair narrows.
  const pairs = (list) =>
    new Set(
      list.flatMap((p) =>
        p.ink.flatMap((ink) => p.on.map((on) => `${ink} on ${on}`)),
      ),
    );
  if (next.contrast.minimum > previous.contrast.minimum)
    need(
      "major",
      "/contrast/minimum",
      `The contrast minimum was raised to ${next.contrast.minimum}.`,
    );
  else if (next.contrast.minimum < previous.contrast.minimum)
    need(
      "minor",
      "/contrast/minimum",
      `The contrast minimum was lowered to ${next.contrast.minimum}.`,
    );
  // DG-418 (RS-36 B5): an allowed pair may hold only from a text size and weight. Per pair, the
  // conditions under which it holds; a condition no longer covered narrows, a new one widens.
  const allowances = (manifest) => {
    const bold = manifest.fonts?.weights?.bold ?? 700;
    const map = new Map();
    for (const p of manifest.contrast.allowed)
      for (const ink of p.ink)
        for (const on of p.on) {
          const key = `${ink} on ${on}`;
          if (!map.has(key)) map.set(key, []);
          map.get(key).push({
            px: p.minPx ?? 0,
            weight: p.weight === "bold" ? bold : (p.weight ?? 0),
          });
        }
    return map;
  };
  const covers = (list, c) =>
    list.some((b) => b.px <= c.px && b.weight <= c.weight);
  const [allowedA, allowedB] = [allowances(previous), allowances(next)];
  const [forbiddenA, forbiddenB] = [
    pairs(previous.contrast.forbidden),
    pairs(next.contrast.forbidden),
  ];
  for (const [pair, conditions] of allowedA) {
    const kept = allowedB.get(pair);
    if (!kept)
      need("major", "/contrast/allowed", `${pair} is no longer allowed.`);
    else if (conditions.some((c) => !covers(kept, c)))
      need(
        "major",
        "/contrast/allowed",
        `${pair} is allowed for less text (a larger size or a heavier weight).`,
      );
  }
  for (const [pair, conditions] of allowedB) {
    const had = allowedA.get(pair);
    if (!had) need("minor", "/contrast/allowed", `${pair} is now allowed.`);
    else if (conditions.some((c) => !covers(had, c)))
      need(
        "minor",
        "/contrast/allowed",
        `${pair} is allowed for more text (a smaller size or a lighter weight).`,
      );
  }
  for (const pair of forbiddenB)
    if (!forbiddenA.has(pair))
      need("major", "/contrast/forbidden", `${pair} is now forbidden.`);
  for (const pair of forbiddenA)
    if (!forbiddenB.has(pair))
      need("minor", "/contrast/forbidden", `${pair} is no longer forbidden.`);

  diffMap(
    previous.fixed,
    next.fixed,
    "/fixed",
    "Fixed zone",
    (a, b, path, key) => changed(a, b, path, `Fixed zone ${key} changed.`),
  );
  diffMap(
    previous.artwork,
    next.artwork,
    "/artwork",
    "Artwork",
    (a, b, path, key) => changed(a, b, path, `Artwork ${key} changed.`),
  );

  diffMap(
    previous.layouts,
    next.layouts,
    "/layouts",
    "Layout",
    (a, b, path, id) => {
      diffList(
        a.surfaces,
        b.surfaces,
        `${path}/surfaces`,
        `Layout ${id}: surface`,
      );
      value(
        a.surface,
        b.surface,
        `${path}/surface`,
        `Layout ${id}: the default surface`,
      );
      // A piece moved to `retiredArtwork` still draws for the stories that name it: it is no
      // removal. A changed order is a changed default variant.
      diffList(
        [...(a.artwork ?? []), ...(a.retiredArtwork ?? [])],
        [...(b.artwork ?? []), ...(b.retiredArtwork ?? [])],
        `${path}/artwork`,
        `Layout ${id}: artwork`,
      );
      changed(
        a.artwork ?? [],
        b.artwork ?? [],
        `${path}/artwork`,
        `Layout ${id}: the artwork offered changed.`,
      );
      if ((a.main ?? null) !== (b.main ?? null))
        need(
          "major",
          `${path}/main`,
          `Layout ${id}: the main region changed from ${a.main ?? "none"} to ${b.main ?? "none"}.`,
        );
      changed(
        a.description,
        b.description,
        `${path}/description`,
        `Layout ${id}: the description changed.`,
      );
      changed(
        a.density,
        b.density,
        `${path}/density`,
        `Layout ${id}: the density changed.`,
      );
      changed(
        a.fixed,
        b.fixed,
        `${path}/fixed`,
        `Layout ${id}: its fixed zones changed.`,
      );
      for (const name of keysOf(a.regions))
        if (!Object.hasOwn(b.regions, name))
          need(
            "major",
            pointer(`${path}/regions`, name),
            `Layout ${id}: region ${name} was removed.`,
          );
      for (const name of keysOf(b.regions)) {
        const at = pointer(`${path}/regions`, name);
        const label = `Layout ${id}, region ${name}:`;
        const y = b.regions[name];
        if (!Object.hasOwn(a.regions, name)) {
          need(
            y.required ? "major" : "minor",
            at,
            `Layout ${id}: ${y.required ? "required " : ""}region ${name} was added.`,
          );
          continue;
        }
        const x = a.regions[name];
        if (x.type !== y.type)
          need(
            "major",
            `${at}/type`,
            `${label} the type changed from ${x.type} to ${y.type}.`,
          );
        flag(
          x.required,
          y.required,
          `${at}/required`,
          `${label} required`,
          true,
        );
        flag(
          x.positionable,
          y.positionable,
          `${at}/positionable`,
          `${label} positionable`,
          false,
        );
        upper(x.max, y.max, `${at}/max`, `${label} the budget`);
        upper(x.lines, y.lines, `${at}/lines`, `${label} the line budget`);
        upper(x.each, y.each, `${at}/each`, `${label} the per-line budget`);
        upper(
          x.maxBoxes,
          y.maxBoxes,
          `${at}/maxBoxes`,
          `${label} the box budget`,
        );
        lower(x.min, y.min, `${at}/min`, `${label} the minimum`);
        diffList(x.allow, y.allow, `${at}/allow`, `${label} allowed content`);
        if (x.mark !== y.mark)
          need(
            y.mark === undefined ? "major" : "minor",
            `${at}/mark`,
            `${label} the mark changed from ${x.mark ?? "none"} to ${y.mark ?? "none"}.`,
          );
        changed(x.at, y.at, `${at}/at`, `${label} the geometry changed.`);
      }
    },
  );

  diffMap(
    previous.primitives,
    next.primitives,
    "/primitives",
    "Primitive",
    (a, b, path, id) => {
      if (a.form !== b.form)
        need(
          "major",
          `${path}/form`,
          `Primitive ${id}: the form changed from ${a.form} to ${b.form}.`,
        );
      changed(
        a.description,
        b.description,
        `${path}/description`,
        `Primitive ${id}: the description changed.`,
      );
      // DG-431 (RS-37 L): a removed look breaks a story that selects it; a changed one restyles.
      diffMap(
        a.looks,
        b.looks,
        `${path}/looks`,
        `Primitive ${id}: look`,
        (x, y, at, name) =>
          changed(x, y, at, `Primitive ${id}: look ${name} changed.`),
      );
      for (const name of keysOf(a.attributes))
        if (!Object.hasOwn(b.attributes, name))
          need(
            "major",
            pointer(`${path}/attributes`, name),
            `Primitive ${id}: attribute ${name} was removed.`,
          );
      for (const name of keysOf(b.attributes)) {
        const at = pointer(`${path}/attributes`, name);
        const label = `Primitive ${id}, attribute ${name}:`;
        const y = b.attributes[name];
        if (!Object.hasOwn(a.attributes, name)) {
          need(
            y.required ? "major" : "minor",
            at,
            `Primitive ${id}: ${y.required ? "required " : ""}attribute ${name} was added.`,
          );
          continue;
        }
        const x = a.attributes[name];
        if (x.type !== y.type) {
          need(
            "major",
            `${at}/type`,
            `${label} the type changed from ${x.type} to ${y.type}.`,
          );
          continue;
        }
        flag(
          x.required,
          y.required,
          `${at}/required`,
          `${label} required`,
          true,
        );
        if (x.type === "enum")
          diffList(x.values, y.values, `${at}/values`, `${label} value`);
        if (x.type === "int") {
          lower(x.min, y.min, `${at}/min`, `${label} the minimum`);
          upper(x.max, y.max, `${at}/max`, `${label} the maximum`);
        } else upper(x.max, y.max, `${at}/max`, `${label} the budget`);
        value(x.default, y.default, `${at}/default`, `${label} the default`);
      }
      upper(
        a.body?.max,
        b.body?.max,
        `${path}/body/max`,
        `Primitive ${id}: the body budget`,
      );
      upper(
        a.body?.bullets,
        b.body?.bullets,
        `${path}/body/bullets`,
        `Primitive ${id}: the bullet budget`,
      );
      diffList(
        a.children?.of,
        b.children?.of,
        `${path}/children/of`,
        `Primitive ${id}: child`,
      );
      lower(
        a.children?.min,
        b.children?.min,
        `${path}/children/min`,
        `Primitive ${id}: the minimum children`,
      );
      upper(
        a.children?.max,
        b.children?.max,
        `${path}/children/max`,
        `Primitive ${id}: the maximum children`,
      );
      upper(
        a.perSlide,
        b.perSlide,
        `${path}/perSlide`,
        `Primitive ${id}: the per-slide budget`,
      );
      value(
        a.crowd,
        b.crowd,
        `${path}/crowd`,
        `Primitive ${id}: the crowding warning`,
      );
      value(
        a.countsAs,
        b.countsAs,
        `${path}/countsAs`,
        `Primitive ${id}: counts as`,
      );
      diffList(
        a.parents,
        b.parents,
        `${path}/parents`,
        `Primitive ${id}: parent`,
      );
    },
  );

  diffMap(
    previous.icons.sets,
    next.icons.sets,
    "/icons/sets",
    "Icon set",
    (a, b, path, key) =>
      changed(a, b, path, `Icon set ${key} changed its stroke colours.`),
  );
  changed(
    previous.icons.sizes,
    next.icons.sizes,
    "/icons/sizes",
    "Icon sizes changed.",
  );
  diffList(
    previous.motion.transitions,
    next.motion.transitions,
    "/motion/transitions",
    "Transition",
  );
  diffList(
    previous.motion.animations,
    next.motion.animations,
    "/motion/animations",
    "Animation",
  );
  // The section 1 keys compare by their effective value: writing out a default changes nothing.
  const motionBefore = motionOf(previous.motion);
  const motionAfter = motionOf(next.motion);
  diffList(
    motionBefore.exits,
    motionAfter.exits,
    "/motion/exits",
    "Exit effect",
  );
  diffList(
    motionBefore.easings,
    motionAfter.easings,
    "/motion/easings",
    "Easing",
  );
  for (const name of Object.keys(MOTION_DEFAULTS.speeds))
    changed(
      motionBefore.speeds[name],
      motionAfter.speeds[name],
      `/motion/speeds/${name}`,
      `Speed ${name} changed from ${motionBefore.speeds[name]} to ${motionAfter.speeds[name]} ms.`,
    );
  for (const meaning of ["continue", "explore", "goto"])
    changed(
      motionBefore.meaning[meaning],
      motionAfter.meaning[meaning],
      `/motion/meaning/${meaning}`,
      `The transition for ${meaning} changed from ${motionBefore.meaning[meaning] ?? "none"} to ${motionAfter.meaning[meaning] ?? "none"}.`,
    );
  diffList(
    previous.tones.accents,
    next.tones.accents,
    "/tones/accents",
    "Accent tone",
  );

  const before = buildVocabulary(previous);
  const after = buildVocabulary(next);
  diffList(before.issued, after.issued, "/vocabulary", "Class");
  for (const name of before.issued)
    if (after.issued.includes(name)) {
      const kind = (vocabulary, map) => JSON.stringify(vocabulary[map][name]);
      if (
        kind(before, "ink") !== kind(after, "ink") ||
        kind(before, "fill") !== kind(after, "fill")
      )
        need("minor", "/vocabulary", `Class ${name} sets other roles.`);
    }
  if (before.css !== after.css)
    need("patch", "/vocabulary", "The generated class CSS changed.");
  // DG-431 (RS-37 T): the table styling only restyles.
  changed(
    previous.vocabulary?.table,
    next.vocabulary?.table,
    "/vocabulary/table",
    "The table styling changed.",
  );

  diffMap(previous.kinds, next.kinds, "/kinds", "Kind", (a, b, path, id) => {
    for (const field of b.fields)
      if (!a.fields.includes(field))
        need(
          "major",
          `${path}/fields`,
          `Kind ${id}: field ${field} is now required.`,
        );
    for (const field of a.fields)
      if (!b.fields.includes(field))
        need(
          "minor",
          `${path}/fields`,
          `Kind ${id}: field ${field} is no longer required.`,
        );
    value(
      a.defaultLayout,
      b.defaultLayout,
      `${path}/defaultLayout`,
      `Kind ${id}: the default layout`,
    );
    value(a.outline, b.outline, `${path}/outline`, `Kind ${id}: the outline`);
    changed(
      a.description,
      b.description,
      `${path}/description`,
      `Kind ${id}: the description changed.`,
    );
  });
  for (const part of new Set([
    ...keysOf(previous.parts),
    ...keysOf(next.parts),
  ]))
    changed(
      previous.parts?.[part],
      next.parts?.[part],
      pointer("/parts", part),
      `Part ${part} changed.`,
    );

  if (!reasons.length && !same(previous, next))
    need("patch", "", "The manifest changed.");
  const suggested = reasons.reduce(
    (top, reason) => (RANK[reason.bump] > RANK[top] ? reason.bump : top),
    "patch",
  );
  // Only a major change constrains the step; additions may ship as minor or patch.
  return {
    bump: suggested === "major" ? "major" : "patch",
    suggested,
    reasons,
  };
}

/**
 * Whether `next` may be published after `previous` (null for a first publication):
 * `{ ok, declared, required, reasons, problems: [{ code, message }] }`. The version must be
 * greater (`version-not-greater`) and its step at least the required one
 * (`version-bump-too-small`, naming the reasons that need the larger step).
 */
export function checkPublication(previous, next) {
  if (!previous)
    return {
      ok: true,
      declared: null,
      required: null,
      reasons: [],
      problems: [],
    };
  return checkPublicationStep(
    previous.version,
    next.version,
    requiredBump(previous, next),
  );
}

/**
 * DG-321: the version-step half of `checkPublication`, for any design kind: whether `version`
 * may follow `previousVersion` given the `{ bump, reasons }` its change requires
 * (server/managed/design-versions.mjs passes the bump of effective manifests). Same result shape
 * and problem codes as `checkPublication`.
 */
export function checkPublicationStep(
  previousVersion,
  version,
  { bump: required, reasons },
) {
  const previous = { version: previousVersion };
  const next = { version };
  const declared = declaredBump(previous.version, next.version);
  const problems = [];
  if (!declared)
    problems.push({
      code: "version-not-greater",
      message: `Version ${next.version} is not greater than the published ${previous.version}.`,
    });
  else if (RANK[declared] < RANK[required]) {
    const why = reasons
      .filter((reason) => RANK[reason.bump] > RANK[declared])
      .map((reason) => reason.message);
    problems.push({
      code: "version-bump-too-small",
      message: `Version ${next.version} is a ${declared} release after ${previous.version}, but the change needs a ${required} release: ${why.join(" ")}`,
    });
  }
  return { ok: problems.length === 0, declared, required, reasons, problems };
}
