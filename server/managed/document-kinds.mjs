/**
 * The document kinds (DG-140): one frozen registry of the kinds of Markdown
 * document Atlas ships with, and the pure check of a document's front matter
 * against them. A document kind is the optional `kind:` field of a `doc`
 * revision's front matter, not a stored asset kind (asset-kinds.mjs). Pure
 * data and pure functions: no I/O, and its only import is the research
 * bundle's OKF rules table (research-bundle.mjs, itself pure and
 * browser-safe), so the server's document inspection and the browser client
 * read the same table.
 *
 * Fields of each kind:
 * - `id`: the value of `kind:` in the front matter.
 * - `label` and `description`: how the interface names and explains the kind.
 * - `exportStyle`: the export style the kind names; a later export item
 *   applies it.
 * - `fields`: the required front-matter fields, in order. `text` is a string
 *   that is not empty after trimming; `one-of` is a string equal to one of
 *   `values`; `text-list` is a list of one or more such strings. A `one-of`
 *   field may carry `outside`, the severity of a text outside its `values`
 *   (then a value that is not text is `wrong-field-type`, an error); without
 *   it every value outside is an error.
 * - `sections`: the suggested sections, each with a title and guidance for
 *   the author. A missing section never produces a diagnostic.
 * - `heroDefault` (DG-249, RS-20 contract §1): how the Web view draws the
 *   document's main hero when neither the body writes one nor the front
 *   matter's `hero` names a variant (`heroVariantOf`).
 * - `offered` (DG-260, optional): `false` for a kind the Document step does
 *   not offer, because its own flow creates it (a project's release notes,
 *   RS-23 contract §6); its front matter is checked like any other kind's.
 *
 * `frontMatterDiagnostics(value)` reads an already-parsed front-matter
 * mapping (null for empty front matter). Without `kind:` it reports nothing.
 * It reports at most one diagnostic for `kind` and one per required field,
 * in that order, each of stage `dialect` whose `path` is the front-matter
 * field name (the dialect's path for a top-level key). Each is an `error`
 * except a research topic's `type` or `status` outside its choices, whose
 * severity is RESEARCH_TOPIC_CHOICE_SEVERITY. Fields a
 * kind does not require are never checked, and a placeholder such as
 * "{{customer}}" is an ordinary string.
 *
 * DG-166: the document designs. A design is how a document prints (the PDF
 * and the paged view): `plain`, the one layout every document printed with
 * before, and `whitepaper`, the organization's branded look. The optional front-matter
 * field `design:` names one; without it (or blank) the kind's export style
 * chooses (`EXPORT_STYLE_DESIGNS`), and a document without a kind prints
 * plain (`documentDesignOf`). The design's look itself lives in the browser
 * (`src/managed/document-export/designs/`); this registry holds only the ids,
 * so the server's inspection and the browser read the same list. A `design`
 * that is not text is `wrong-field-type`, one that names no design is
 * `not-in-enum`, each an `error` with path `design`, reported after the
 * kind's diagnostics and with or without a kind. The optional cover fields
 * `type` (the cover's label, "Whitepaper"), `category` (the eyebrow above
 * the title) and `subtitle` are read by the designs that show them and are
 * never checked here (a research topic's required `type` keeps its rule).
 *
 * DG-249: the optional front-matter field `hero:` names the main hero's
 * variant (`MAIN_HERO_VARIANTS`); outside them it is `not-in-enum`, an `error`
 * with path `hero`, reported after the design's. `heroVariantOf(value,
 * written)` is the variant the Web view draws.
 *
 * DG-248: the optional `menu-title` names the document in its section menu
 * (the menu's first entry) in place of its `title`. Any other value than text
 * of 1 to 60 characters is `bad-value`, an `error` with path `menu-title`,
 * reported after `design`'s, with or without a kind.
 *
 * DG-377 (RS-33 contract 4 section 1): the optional `reader` chooses how the
 * Web view draws the document (`READER_ARCHETYPES`: an article, a reference
 * or a hub) in place of the choice from its kind and content. Any other value
 * is ignored, and reported as `not-in-enum`, a `warning` with path `reader`
 * (it blocks no save: the document is drawn as if it were absent), after
 * `menu-title`'s, with or without a kind.
 */
import { RESEARCH_BUNDLE_RULES } from "./research-bundle.mjs";

/**
 * Owner decision of 2026-10-16 (DG-146): a research topic's `type` or
 * `status` outside its fixed choices is a warning, never an error, for every
 * research document, so a research document that saved before still saves,
 * shares and publishes; a missing or non-text value stays an error. This
 * constant is the single place that decides whether such a value blocks a
 * shared save: the server's inspection and the browser's live diagnostics
 * both read it through `frontMatterDiagnostics`.
 */
export const RESEARCH_TOPIC_CHOICE_SEVERITY = "warning";

const deepFreeze = (value) => {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    Object.freeze(value);
  }
  return value;
};

const text = (name) => ({ name, type: "text" });
const AUDIENCE = {
  name: "audience",
  type: "one-of",
  values: ["customer", "internal"],
};

export const DOCUMENT_KINDS = deepFreeze([
  {
    id: "solution-design",
    label: "Solution design",
    description:
      "A customer-facing solution proposal for a presales engagement.",
    exportStyle: "customer-cover",
    heroDefault: "editorial",
    fields: [text("title"), text("customer"), AUDIENCE],
    sections: [
      {
        title: "Executive summary",
        guidance:
          "State the customer's goal, the proposed solution and the outcome it delivers, in three to five sentences. Write this section last, for a reader who reads nothing else.",
      },
      {
        title: "Current landscape",
        guidance:
          "Describe the customer's systems, data sources and pain points today. Embed the current-state diagram if there is one.",
      },
      {
        title: "Target architecture",
        guidance:
          "Show the proposed architecture and explain why it fits. Embed the target diagram and name the main components.",
      },
      {
        title: "Data flows",
        guidance:
          "Explain how data moves from the sources to the people who use it: ingestion, transformation, storage and consumption. One story step per flow works well.",
      },
      {
        title: "Security and governance",
        guidance:
          "Cover identity, access, network boundaries, data residency and the compliance points the customer will ask about.",
      },
      {
        title: "Delivery approach",
        guidance:
          "Set out the phases, milestones and roles, and what the customer provides.",
      },
      {
        title: "Next steps",
        guidance: "List concrete actions, each with an owner and a date.",
      },
    ],
  },
  {
    id: "reference-architecture",
    label: "Reference architecture",
    description: "An internal reference design for a product or pattern.",
    exportStyle: "internal-reference",
    heroDefault: "editorial",
    fields: [text("title"), text("product")],
    sections: [
      {
        title: "Overview",
        guidance:
          "Say what this reference architecture is for, the problem it solves and when to use it.",
      },
      {
        title: "Components",
        guidance:
          "Describe each building block and its role. Embed the reference diagram and element cards.",
      },
      {
        title: "Deployment options",
        guidance: "List the supported ways to deploy it and how they differ.",
      },
      {
        title: "Data flows",
        guidance:
          "Explain how data moves through the components, step by step.",
      },
      {
        title: "Security",
        guidance:
          "Cover authentication, authorisation, network and data protection in this design.",
      },
      {
        title: "Limits",
        guidance:
          "Name known limits, sizing boundaries and what this architecture does not cover.",
      },
      {
        title: "Related",
        guidance:
          "Link related reference architectures, product documentation and diagrams.",
      },
    ],
  },
  {
    id: "product-description",
    label: "Product description",
    description: "A customer-facing description of one product.",
    exportStyle: "customer-brochure",
    heroDefault: "split",
    fields: [text("title"), text("product"), AUDIENCE],
    sections: [
      {
        title: "What it is",
        guidance:
          "Describe the product in one paragraph, in the customer's words rather than ours.",
      },
      {
        title: "Who it is for",
        guidance: "Name the roles and situations that benefit most.",
      },
      {
        title: "Capabilities",
        guidance: "List the main capabilities, each with the value it brings.",
      },
      {
        title: "How it fits",
        guidance:
          "Show where the product sits in the customer's landscape. Embed a diagram.",
      },
      {
        title: "Requirements",
        guidance:
          "List the licences, platforms, connectivity and skills it needs.",
      },
    ],
  },
  {
    id: "research",
    label: "Research",
    description:
      "An internal research topic with the planning bundle's fields.",
    exportStyle: "internal-report",
    heroDefault: "editorial",
    // DG-146: `type` and `status` are the bundle topic's fixed choices.
    fields: [
      {
        name: "type",
        type: "one-of",
        values: [RESEARCH_BUNDLE_RULES.topic.type],
        outside: RESEARCH_TOPIC_CHOICE_SEVERITY,
      },
      text("title"),
      text("description"),
      { name: "tags", type: "text-list" },
      {
        name: "status",
        type: "one-of",
        values: [...RESEARCH_BUNDLE_RULES.topic.statuses],
        outside: RESEARCH_TOPIC_CHOICE_SEVERITY,
      },
    ],
    sections: [
      {
        title: "Objective",
        guidance: "State the question this research answers.",
      },
      {
        title: "Why now",
        guidance: "Say what the research feeds and why it matters now.",
      },
      { title: "Scope", guidance: "Say what is in scope and what is out." },
      {
        title: "Deliverable",
        guidance: "Describe what the research produces.",
      },
      {
        title: "Success criteria",
        guidance: "Say how to tell the research is done and useful.",
      },
    ],
  },
  {
    // DG-255 (RS-20 contract §1): a customer's story, drawn like the organization's
    // customer stories: a split main hero with the kind and the customer as
    // its eyebrow, then the sections below.
    id: "customer-story",
    label: "Customer story",
    description:
      "A customer's story for readers outside the team: the challenge, the approach and the results.",
    exportStyle: "customer-cover",
    heroDefault: "split",
    fields: [text("title"), text("customer"), text("industry"), AUDIENCE],
    sections: [
      {
        title: "Summary",
        guidance:
          "Say who the customer is, what they set out to do and what they achieved, in three or four sentences, for a reader who reads nothing else. A metrics block of up to four confirmed figures right under it shows the results at a glance.",
      },
      {
        title: "Challenge",
        guidance:
          "Describe the situation before: what the customer needed, what stood in the way and what it cost them. Use their own words where you have them.",
      },
      {
        title: "Approach",
        guidance:
          "Explain what was built and how: the products, the data sources and the people involved. Embed the architecture diagram, or a gallery of the screens people use every day.",
      },
      {
        title: "Results",
        guidance:
          "Name the outcomes the customer has confirmed, each with what it means for them, and give the source of every figure. A quote from a named person carries the story.",
      },
      {
        title: "What this means",
        guidance:
          "Say what the results make possible next for the customer, and what other organisations in the same situation can take from them.",
      },
      {
        title: "Questions",
        guidance:
          "Answer the questions readers ask in a faq block: each question a heading, its answer the text under it.",
      },
    ],
  },
  {
    // DG-260 (RS-23 contract §6): a project's release notes, the document a
    // project file's `releases` names. Each `## <version> — <date>` heading
    // of its body opens a release. Only `title` is required.
    id: "release-notes",
    label: "Release notes",
    description:
      "A project's releases, newest first: one heading per version and date, its changes as bullets.",
    exportStyle: "internal-report",
    heroDefault: "editorial",
    fields: [text("title")],
    sections: [],
    offered: false,
  },
]);

/** DG-166: the designs a document can name in `design:`, in menu order. */
export const DOCUMENT_DESIGN_IDS = Object.freeze(["plain", "whitepaper"]);

/** DG-249: the variants of a document's main hero, the values of the front matter's `hero`. */
export const MAIN_HERO_VARIANTS = Object.freeze([
  "editorial",
  "split",
  "cover",
]);

/** DG-377: the archetypes the front matter's `reader` names (RS-33 contract 4 section 1). */
export const READER_ARCHETYPES = Object.freeze(["article", "reference", "hub"]);

/** DG-166: the design each export style prints with when `design:` names none. */
export const EXPORT_STYLE_DESIGNS = deepFreeze({
  "customer-cover": "plain",
  "customer-brochure": "whitepaper",
  "internal-reference": "plain",
  "internal-report": "plain",
});

export const DOCUMENT_KIND_IDS = Object.freeze(
  DOCUMENT_KINDS.map((kind) => kind.id),
);

const BY_ID = new Map(DOCUMENT_KINDS.map((kind) => [kind.id, kind]));

/** The kind with this id, or undefined for anything else. */
export function documentKind(id) {
  return typeof id === "string" ? BY_ID.get(id) : undefined;
}

const KIND_NAMES = `${DOCUMENT_KIND_IDS.slice(0, -1)
  .map((id) => `\`${id}\``)
  .join(", ")} or \`${DOCUMENT_KIND_IDS.at(-1)}\``;
const issue = (code, path, message, severity = "error") => ({
  stage: "dialect",
  code,
  severity,
  path,
  message,
});
const named = (values) =>
  values.length === 1
    ? `\`${values[0]}\``
    : `${values
        .slice(0, -1)
        .map((v) => `\`${v}\``)
        .join(", ")} or \`${values.at(-1)}\``;
const filled = (value) => typeof value === "string" && value.trim() !== "";
const empty = (value) =>
  value === undefined ||
  value === null ||
  (typeof value === "string" && value.trim() === "");
/**
 * DG-611: `design: follow` names no design: the document follows its folder's design system,
 * as with no key (src/spec/theme-resolution.mjs `FOLLOW`; this module imports nothing else).
 */
const FOLLOW = "follow";
const namesNone = (value) =>
  empty(value) || (typeof value === "string" && value.trim() === FOLLOW);

/**
 * The diagnostic for one required field of `kind`, or null when it is fine.
 * Exported so a test can show a field's `outside` severity is the one used.
 */
export function fieldDiagnostic(kind, field, value) {
  const subject = `A ${kind.label.toLowerCase()} document`;
  const name = `\`${field.name}\``;
  if (field.type === "text-list") {
    if (
      value === undefined ||
      value === null ||
      (Array.isArray(value) && !value.length)
    )
      return issue(
        "missing-field",
        field.name,
        `${subject} needs ${name} in its front matter, as a list of one or more texts.`,
      );
    return Array.isArray(value) && value.every(filled)
      ? null
      : issue(
          "wrong-field-type",
          field.name,
          `${subject} needs ${name} to be a list of one or more texts.`,
        );
  }
  if (empty(value))
    return issue(
      "missing-field",
      field.name,
      `${subject} needs ${name} in its front matter.`,
    );
  if (field.type === "one-of") {
    if (field.values.includes(value)) return null;
    if (field.outside !== undefined && typeof value !== "string")
      return issue(
        "wrong-field-type",
        field.name,
        `${subject} needs ${name} to be text: ${named(field.values)}.`,
      );
    return issue(
      "not-in-enum",
      field.name,
      `${subject} needs ${name} to be ${named(field.values)}.`,
      field.outside ?? "error",
    );
  }
  return typeof value === "string"
    ? null
    : issue(
        "wrong-field-type",
        field.name,
        `${subject} needs ${name} to be text.`,
      );
}

const isMapping = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * DG-323 (RS-27 concept §7): the document design names a front matter may name. A document
 * design is data published in Design › Document designs; the server passes the names its
 * reader can resolve (`published`), so a name nobody published is refused even when it is one
 * of the code families. Without a list (no store: the local preview, the editor before the
 * tenant's names arrive) the shipped designs `DOCUMENT_DESIGN_IDS` are the published names.
 */
function publishedNames(published) {
  if (!Array.isArray(published)) return DOCUMENT_DESIGN_IDS;
  return [
    ...new Set(
      published.filter(
        (name) =>
          typeof name === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(name),
      ),
    ),
  ];
}

/**
 * DG-166: the diagnostic of a front matter's `design` value, or null when it
 * is absent, null, blank, `follow` (DG-611) or names a design. DG-323: a design
 * is named only when it is published (`published`, see `publishedNames`).
 */
export function designDiagnostic(value, { published } = {}) {
  if (namesNone(value)) return null;
  const names = publishedNames(published);
  const listed = names.length ? named(names) : "(none is published yet)";
  if (typeof value !== "string")
    return issue(
      "wrong-field-type",
      "design",
      `The front matter's \`design\` must be text naming a document design: ${listed}.`,
    );
  return names.includes(value.trim())
    ? null
    : issue(
        "not-in-enum",
        "design",
        `The front matter's \`design\` must be one of the document designs ${listed}.`,
      );
}

/**
 * DG-166: the design a parsed front matter prints with: its `design` when
 * that names one, else its kind's export style's (`EXPORT_STYLE_DESIGNS`),
 * else (DG-329) the tenant's default `tenantDefault` when it is a design, else
 * `plain`. A `design` that names none (a diagnostic) falls back the same way,
 * so a print never fails on it.
 */
export function documentDesignOf(value, tenantDefault = null) {
  const fallback =
    typeof tenantDefault === "string" &&
    /^[a-z][a-z0-9-]{0,63}$/.test(tenantDefault)
      ? tenantDefault
      : "plain";
  return documentChosenDesign(value) ?? fallback;
}

/**
 * DG-329: the design a parsed front matter itself chooses, by its `design` or
 * by its kind's export style; null when it chooses none, so the tenant's
 * default draws it and the author is told.
 */
export function documentChosenDesign(value) {
  if (!isMapping(value)) return null;
  const own = (name) => (Object.hasOwn(value, name) ? value[name] : undefined);
  const chosen = own("design");
  if (
    typeof chosen === "string" &&
    !namesNone(chosen) &&
    /^[a-z][a-z0-9-]{0,63}$/.test(chosen.trim())
  )
    return chosen.trim();
  const style = documentKind(own("kind"))?.exportStyle;
  return (style && EXPORT_STYLE_DESIGNS[style]) || null;
}

/**
 * The diagnostics of a parsed front-matter mapping: without `kind:` none of
 * a kind's, else the kind's own and one per required field that is missing,
 * empty, of the wrong type or not one of its values; then (DG-166) the
 * `design` field's, with or without a kind. Anything other than a plain
 * mapping (null is empty front matter) reports nothing; the inspection
 * reports such front matter itself.
 */
export function frontMatterDiagnostics(value, { published } = {}) {
  if (!isMapping(value)) return [];
  const own = (name) => (Object.hasOwn(value, name) ? value[name] : undefined);
  const diagnostics = kindDiagnostics(own);
  const design = designDiagnostic(own("design"), { published });
  if (design) diagnostics.push(design);
  const hero = own("hero");
  if (!empty(hero) && !MAIN_HERO_VARIANTS.includes(hero))
    diagnostics.push(
      issue(
        "not-in-enum",
        "hero",
        `The front matter's \`hero\` must be ${named(MAIN_HERO_VARIANTS)}.`,
      ),
    );
  const menu = menuTitleDiagnostic(own("menu-title"));
  if (menu) diagnostics.push(menu);
  const reader = readerDiagnostic(own("reader"));
  if (reader) diagnostics.push(reader);
  return diagnostics;
}

/**
 * DG-249 (RS-20 contract §1-2): the variant the Web view draws a document's main hero with: the
 * body's own hero's `written` variant when it is a main one, else the front matter's `hero`, else
 * the kind's `heroDefault`, else editorial.
 */
export function heroVariantOf(value, written) {
  if (MAIN_HERO_VARIANTS.includes(written)) return written;
  if (!isMapping(value)) return "editorial";
  const own = (name) => (Object.hasOwn(value, name) ? value[name] : undefined);
  const chosen = own("hero");
  if (MAIN_HERO_VARIANTS.includes(chosen)) return chosen;
  return documentKind(own("kind"))?.heroDefault ?? "editorial";
}

/** DG-248: the longest `menu-title` (and `::menu` title) the menu shows. */
export const MENU_TITLE_LIMIT = 60;

/** DG-248: the diagnostic of a front matter's `menu-title`, or null when it is absent or fine. */
export function menuTitleDiagnostic(value) {
  if (value === undefined || value === null) return null;
  return typeof value === "string" &&
    value.trim() !== "" &&
    value.trim().length <= MENU_TITLE_LIMIT
    ? null
    : issue(
        "bad-value",
        "menu-title",
        `The front matter's \`menu-title\` must be text of 1 to ${MENU_TITLE_LIMIT} characters.`,
      );
}

/**
 * DG-377: the diagnostic of a front matter's `reader`, or null when it is absent, blank or one
 * of `READER_ARCHETYPES`. A warning: the value is ignored (RS-33 contract 4 section 1).
 */
export function readerDiagnostic(value) {
  if (empty(value) || READER_ARCHETYPES.includes(value)) return null;
  return issue(
    "not-in-enum",
    "reader",
    `The front matter's \`reader\` must be ${named(READER_ARCHETYPES)}; another value is ignored.`,
    "warning",
  );
}

/** The kind's part of `frontMatterDiagnostics`. */
function kindDiagnostics(own) {
  const id = own("kind");
  if (id === undefined || id === null) return [];
  if (typeof id !== "string")
    return [
      issue(
        "wrong-field-type",
        "kind",
        `The front matter's \`kind\` must be text naming a document kind: ${KIND_NAMES}.`,
      ),
    ];
  const kind = documentKind(id);
  if (!kind)
    return [
      issue(
        "not-in-enum",
        "kind",
        `The front matter's \`kind\` must be one of the document kinds ${KIND_NAMES}.`,
      ),
    ];
  const diagnostics = [];
  for (const field of kind.fields) {
    const diagnostic = fieldDiagnostic(kind, field, own(field.name));
    if (diagnostic) diagnostics.push(diagnostic);
  }
  return diagnostics;
}
