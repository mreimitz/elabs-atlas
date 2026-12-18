/**
 * Document pins (DG-137): the pure rules a document's save applies to each
 * `ws/` reference in its Markdown once the server knows what the reference
 * names. source-selection.mjs does the reading (authority, revisions); this
 * module holds the decisions that need no I/O, so they are unit-tested on
 * their own:
 *
 * - which directive accepts which target kind (`directiveAccepts`), and
 *   which kind a Markdown image with a `ws/` destination takes
 *   (`imageAccepts`, DG-145: only an Image asset; no directive takes one);
 * - the fragment checks against the pinned revision (`stepProblem`,
 *   `sectionProblem`, `partProblem`, `nodeProblem`), each a warning, never
 *   an error;
 * - the fixed diagnostic messages, which never carry content of the target,
 *   so an unknown and an unreadable target read the same (DG-331: a refusal
 *   also names the use, its reference as written and the finder call,
 *   `referenceRefusal`; a trashed target the saver could read is told so).
 *
 * Element ids (`::element{node=…}`): an element is any YAML mapping below the
 * diagram's top level, outside its `story`, whose `id` is a string. A plain
 * `node` names such an element. A dotted `node` (`tenant.qca`) names an
 * element inside a referenced diagram: its first segment must be an element
 * whose `ref` is a `ws/` reference; the inner segments live in that other
 * diagram and are not checked here (the reader resolves them).
 */

/** The most distinct `ws/` targets one document revision pins. */
export const MAX_DOCUMENT_PINS = 99;

const DIAGRAM_KINDS = new Set(["diagram", "component"]);

export const REFERENCE_MESSAGES = Object.freeze({
  missing:
    "This reference names nothing you can read: check the ws/ reference, or ask for access to it.",
  self: "A document cannot reference itself.",
  wrongKind: {
    diagram:
      "::diagram, ::story and ::element take a diagram or a component, not this kind of item.",
    include:
      "::include takes a document, or a diagram, component or product with part=documentation.",
    image:
      "A Markdown image with a ws/ destination takes an Image asset, not this kind of item.",
    // DG-261 (RS-23 contract §8).
    project: "::project takes a project file, not this kind of item.",
    // DG-258 (RS-22 contract §10).
    product: "::product takes a product file, not this kind of item.",
    // DG-554: a saved chart (kind `chart`), pinned as `chart` (migration 134).
    chart: "::chart-asset takes a chart, not this kind of item.",
    // DG-540: a whiteboard (kind `whiteboard`), pinned as `whiteboard` (migration 144).
    whiteboard: "::whiteboard takes a whiteboard, not this kind of item.",
    // DG-224 (S23): story parts.
    story: "::scene and ::section take a story, not this kind of item.",
    // DG-165: a diagram view block's `ref`.
    diagramView:
      "A diagram view block takes a diagram or a component, not this kind of item.",
  },
  publishFirst:
    "This document is shared and the item it references is a private draft only you can read: publish the item (or move it to a shared folder) first.",
  tooMany: `A document references at most ${MAX_DOCUMENT_PINS} different items.`,
  stepIdless:
    "The referenced diagram's story steps have no ids yet: save the diagram once to give its steps ids.",
  stepMissing:
    "The referenced diagram's story has no step with this id in the pinned revision.",
  sectionMissing:
    "The referenced document has no heading with this id in the pinned revision.",
  partMissing:
    "The referenced document has no part with this path in the pinned revision.",
  nodeMissing:
    "The referenced diagram has no element with this id in the pinned revision.",
  nodeNotQualified:
    "This element id is qualified, but its first part is not an element that references another diagram.",
  // DG-331: a trashed target the saver could read were it not in the Trash (the resolver's
  // `withdrawn` rule), so naming its state tells them nothing they may not know.
  trashed:
    "This reference names an item that is in the Trash: restore it with deleted_restore if you may, or reference another item.",
  // DG-331: a ::catalog line naming no entry of the saver's catalog (a warning).
  catalogMissing:
    'No catalog entry you can see has this name, so readers see "[Part not available.]" in its place.',
});

/**
 * DG-331: the `find` kind (the finder's `kind` argument) that
 * lists what a use of a reference may name: the directive's own name for diagram, story,
 * element, project, product and catalog; `section` for an include of one heading, `include`
 * for one of a whole document; `image` for a Markdown image; `any` for everything else (a
 * story part, an include with part=).
 */
export function findKindOf(use) {
  if (use?.image === true) return "image";
  // DG-165: a diagram view block's `ref` names what `::diagram` does.
  if (typeof use?.view === "string") return "diagram";
  const name = use?.name;
  if (
    ["diagram", "story", "element", "project", "product", "catalog"].includes(
      name,
    )
  )
    return name;
  // DG-554: `find` lists charts under kind `chart`.
  if (name === "chart-asset") return "chart";
  // DG-540: `find` lists boards under kind `whiteboard`.
  if (name === "whiteboard") return "whiteboard";
  if (name === "include") {
    const attributes = use.attributes ?? {};
    if (Object.hasOwn(attributes, "part")) return "any";
    return Object.hasOwn(attributes, "section") ? "section" : "include";
  }
  return "any";
}

/**
 * DG-331: a reference refusal's message for one use: where it stands (a directive by its index
 * in the document's directives, counted from 0 as the references routes count them, and its
 * name; a Markdown image by its destination), the reference exactly as written, `message`
 * (one of REFERENCE_MESSAGES) and the finder call that lists what the use may name. The
 * reference is the author's own text, never anything of the target, so an unknown and an
 * unreadable target still read the same. `use`: `{ index, directive }` (a parsed directive),
 * `{ image: true, reference }`, or (DG-165) `{ index, directive, view }` for the `::block`
 * directive showing a diagram view block whose `ref` is `view` (`ws/<id>`, the block's own
 * text, written by the document's writers), which names the block and its `ref`.
 */
export function referenceRefusal(message, use) {
  const directive = use?.directive;
  const reference = JSON.stringify(
    String(use?.image ? use.reference : (directive?.attributes?.ref ?? "")),
  );
  const where = use?.image
    ? `The Markdown image ${reference}`
    : typeof use?.view === "string"
      ? `Directive ${use?.index} (::${directive?.name} ref=${reference}, a diagram view with ref=${JSON.stringify(use.view)})`
      : `Directive ${use?.index} (::${directive?.name} ref=${reference})`;
  const kind = findKindOf(
    use?.image || typeof use?.view === "string" ? use : directive,
  );
  return `${where}: ${message} ${findSentence(kind)}`;
}

/** DG-331: the closing sentence of every reference refusal: the finder call for `kind`. */
const findSentence = (kind) =>
  `To find one you may use, use find with kind=${kind}.`;

/** DG-331: how a story refusal names a use, by STORY_USE_KINDS key. */
const STORY_USE_LABEL = Object.freeze({
  section: "shared section",
  diagram: "diagram scene",
  illustration: "illustration scene",
  chart: "chart scene",
  whiteboard: "whiteboard scene",
  "document-excerpt": "document excerpt scene",
  image: "image scene",
});
/**
 * DG-331: the `find` kind that lists what a story use may name: a diagram or illustration
 * scene `diagram`, a chart scene `chart`, a whiteboard scene `whiteboard`, a document excerpt `include`, an image scene `image`; a shared section links
 * a story's section, which the finder lists only under `any` (its `parts` verb with kind any
 * lists a story's sections).
 */
export const STORY_FIND_KIND = Object.freeze({
  section: "any",
  diagram: "diagram",
  illustration: "diagram",
  chart: "chart",
  whiteboard: "whiteboard",
  "document-excerpt": "include",
  image: "image",
});

/**
 * DG-331: a story reference refusal for one use (story-references.mjs `storyReferenceTargets`:
 * `{ use, id, fragment, line }`): the scene or shared section by its own id (else its line), the
 * reference as written (`ws/<id>`, with `#<fragment>` for a section link), `message` and the
 * finder call. Like referenceRefusal it quotes only the author's own text.
 */
export function storyRefusal(message, use, documentId) {
  const label = STORY_USE_LABEL[use?.use] ?? "use";
  const reference = `ws/${documentId}${use?.fragment != null ? `#${use.fragment}` : ""}`;
  const who =
    typeof use?.id === "string" && use.id
      ? `The ${label} ${JSON.stringify(use.id)}`
      : Number.isInteger(use?.line)
        ? `The ${label} on line ${use.line}`
        : `The ${label}`;
  return `${who} (ref=${JSON.stringify(reference)}): ${message} ${findSentence(STORY_FIND_KIND[use?.use] ?? "any")}`;
}

/** DG-331: the `find` kind of a profile key whose rule takes `targets` (profile-kinds.mjs). */
export function profileFindKind(targets) {
  if (!Array.isArray(targets) || targets.length !== 1) return "any";
  return (
    {
      doc: "include",
      image: "image",
      product: "product",
      project: "project",
      diagram: "diagram",
    }[targets[0]] ?? "any"
  );
}

/**
 * DG-331: a profile file's reference refusal: `message` (profile-checks.mjs, which names the
 * key path), the reference as written and the finder call for the key's target kinds.
 */
export function profileRefusal(message, reference, targets) {
  return `${message} Reference: ${JSON.stringify(String(reference))}. ${findSentence(profileFindKind(targets))}`;
}

/** One reference diagnostic at a directive's head. Stage `dependency`. */
export function referenceDiagnostic(code, severity, message, range) {
  return {
    severity,
    stage: "dependency",
    code,
    message,
    ...(Array.isArray(range) && range.length === 2
      ? { range: [range[0], range[1]] }
      : {}),
  };
}

/**
 * Whether `directive` (from parseDocumentBody) may name a target of the
 * document kind `kind`. diagram, story and element take a diagram or a
 * component; include takes a document, or a diagram or component only with
 * `part=documentation`; project (DG-261) takes a project file (kind
 * `project`), pinned as one (migration 048's pin kind `project`); product
 * (DG-258) a product file, pinned as `product` (migration 057), which an
 * include with `part=documentation` also takes (its documentation document);
 * scene and section (DG-224, S23: story parts) a story (kind `story`), pinned
 * as `story` as a story's shared section is (DG-288); slide (DG-224: a story's
 * `::slide{ref= n=}`, resolved only within a story) a story too; chart-asset
 * (DG-554) a saved chart (kind `chart`), pinned as `chart` (migration 134);
 * whiteboard (DG-540) a board (kind `whiteboard`), pinned as `whiteboard`
 * (migration 144), whatever its `scope=` names.
 */
export function directiveAccepts(directive, kind) {
  if (["scene", "section", "slide"].includes(directive?.name))
    return kind === "story";
  if (directive?.name === "project") return kind === "project";
  if (directive?.name === "product") return kind === "product";
  if (directive?.name === "chart-asset") return kind === "chart";
  if (directive?.name === "whiteboard") return kind === "whiteboard";
  if (["diagram", "story", "element"].includes(directive?.name))
    return DIAGRAM_KINDS.has(kind);
  if (directive?.name === "include")
    return (
      kind === "doc" ||
      ((DIAGRAM_KINDS.has(kind) || kind === "product") &&
        directive.fragment?.part === "documentation")
    );
  return false;
}

/**
 * DG-145: whether a Markdown image whose destination is `ws/<id>` may name a
 * target of the document kind `kind`: only an Image asset (`image`). A
 * refused one carries `REFERENCE_MESSAGES.wrongKind.image`.
 */
export function imageAccepts(kind) {
  return kind === "image";
}

/**
 * DG-165: whether a diagram view block (block-kinds.mjs `diagram-view`) may draw a target of
 * the document kind `kind`: a diagram or a component, as `::diagram` takes. A refused one
 * carries `REFERENCE_MESSAGES.wrongKind.diagramView`.
 */
export function blockViewAccepts(kind) {
  return DIAGRAM_KINDS.has(kind);
}

/** The message a directive refusing its target's kind carries. */
export function wrongKindMessage(directive) {
  if (directive?.name === "project")
    return REFERENCE_MESSAGES.wrongKind.project;
  if (directive?.name === "product")
    return REFERENCE_MESSAGES.wrongKind.product;
  if (directive?.name === "chart-asset")
    return REFERENCE_MESSAGES.wrongKind.chart;
  if (directive?.name === "whiteboard")
    return REFERENCE_MESSAGES.wrongKind.whiteboard;
  if (directive?.name === "scene" || directive?.name === "section")
    return REFERENCE_MESSAGES.wrongKind.story;
  return directive?.name === "include"
    ? REFERENCE_MESSAGES.wrongKind.include
    : REFERENCE_MESSAGES.wrongKind.diagram;
}

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The element ids of a parsed diagram (the `value` of a successful safe YAML
 * read): a Map from id to the element's `ref` string, or null when it has
 * none. The top-level mapping and everything under `story` are not elements.
 */
export function elementIdsOf(value) {
  const ids = new Map();
  if (!isRecord(value)) return ids;
  const stack = Object.entries(value)
    .filter(([key]) => key !== "story")
    .map(([, child]) => child);
  while (stack.length) {
    const item = stack.pop();
    if (Array.isArray(item)) {
      stack.push(...item);
      continue;
    }
    if (!isRecord(item)) continue;
    if (typeof item.id === "string" && !ids.has(item.id))
      ids.set(item.id, typeof item.ref === "string" ? item.ref : null);
    for (const child of Object.values(item)) stack.push(child);
  }
  return ids;
}

/** The warning message for `node` against `elements`, or null when it names one. */
export function nodeProblem(elements, node) {
  const [head, ...inner] = String(node).split(".");
  if (!elements.has(head)) return REFERENCE_MESSAGES.nodeMissing;
  if (inner.length && !elements.get(head)?.startsWith("ws/"))
    return REFERENCE_MESSAGES.nodeNotQualified;
  return null;
}

/**
 * The warning message for `step` against `{ ids, idless }` (storyStepIdsOf),
 * or null when the step exists. A missing step in a story with id-less steps
 * gets the fix-it: saving the diagram gives its steps ids.
 */
export function stepProblem(steps, step) {
  if (steps?.ids?.includes(step)) return null;
  return steps?.idless > 0
    ? REFERENCE_MESSAGES.stepIdless
    : REFERENCE_MESSAGES.stepMissing;
}

/** The warning message for `section` against parsed headings, or null. */
export function sectionProblem(headings, section) {
  return headings.some((heading) => heading.id === section)
    ? null
    : REFERENCE_MESSAGES.sectionMissing;
}

/**
 * DG-146: the warning message for an include's `part` against the pinned
 * document's parsed part boundaries (`parseDocumentBody(...).parts`), or null
 * when one has exactly that path. A document that is not a research bundle
 * has none, and `documentation` is never a part path, so either is missing.
 */
export function partProblem(parts, part) {
  return Array.isArray(parts) && parts.some((entry) => entry.path === part)
    ? null
    : REFERENCE_MESSAGES.partMissing;
}
