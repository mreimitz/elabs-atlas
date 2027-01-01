import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { createAssetServices } from "./asset-services.mjs";
import { createDatabaseByteStore } from "./byte-store.mjs";
import {
  createContentServices,
  storedHeadingIds,
} from "./content-services.mjs";
import {
  createFolderServices,
  STARTER_GROUP_SLOTS,
} from "./folder-services.mjs";
import { logSafely } from "./http.mjs";
import { createImageAssetServices } from "./image-asset-services.mjs";
import { isPresentationTemplateManifest } from "./story-template-shape.mjs";
import { compareVersions } from "./story-template.mjs";
import { templateOf } from "./story-templates.mjs";
import { aggregateEtag } from "./preconditions.mjs";
import { createProjectServices } from "./project-services.mjs";
import { createManagedReadServices } from "./read-services.mjs";
import { createReviewServices } from "./review-services.mjs";
import { DESIGN_DEFAULT_SEED_AUDIT_ACTION } from "./design-default-seed-action.mjs";
import { isStarterStoryDesign } from "./starter-story-design.mjs";
import { readStarterProjects, seedStarterProject } from "./starter-project.mjs";
import { readStarterProducts, seedStarterProduct } from "./starter-product.mjs";
import { StoreError } from "./store-errors.mjs";
import { createAdministratorAuthority } from "./facts.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { DESIGN_NAME, designNameOf } from "./design-names.mjs";
import { DOCUMENT_DESIGN_IDS } from "./document-kinds.mjs";
import { firstReleaseStarters } from "./organization.mjs";

/**
 * DG-104/DG-109: the starter Examples, Templates and Components. The release content is
 * the YAML of `workspace/examples/`, `workspace/templates/` and `workspace/components/`,
 * plus the Markdown document templates (`*.md`) of `workspace/templates/` (DG-140), which
 * `scripts/build-managed.mjs` stages as `starter-content/<group>/` in the runtime image
 * (no thumbnails or other workspace files). A Markdown file becomes a `doc` whose title
 * comes from its file name; it is never parsed as YAML. A YAML file shaped like a
 * story-template manifest (DG-222, `isPresentationTemplateManifest`) becomes a brand
 * template (kind `story-template`) titled by its `template:` name, created through
 * the content services' template create and published through the same approval: the
 * version it is published as is the manifest's own `version:`.
 *
 * DG-228: a Markdown file named `*.story.md` in the templates group is a starter story (kind
 * `story`, titled from its file stem without `.story`), created through the content services'
 * story create (`createStory`, the same validation a story save runs) and published through the
 * same approval. It depends on the brand template its front matter's `template:` names (the
 * starter template file with that `template:` name) and on every starter its `story:` envelope
 * names by path (`ref: ws/examples/<name>`), so it is seeded after them and skipped while one
 * of them is not published; at create time each such path reference is rewritten to the seeded
 * document's own reference (`ws/<document id>`), which is the only form a story pins. Nothing
 * else in the text changes.
 *
 * `seedStarterContent` runs as one signed-in person, through the real services: it creates
 * the top-level folders Examples, Templates and Components (root bootstrap, so the person
 * needs administrator evidence) owned by that person, then every component (dependency
 * first), template and example as a document, published through the person's own
 * approval. A component link (`ws/components/...`) is pinned to the seeded component's
 * publication; catalog parts are completed by the server as built-in selections.
 * Idempotent by folder name and document title: an existing document is never changed,
 * except that one created but never published (an earlier run died in between) is
 * published now. One JSON log line per item, without content.
 *
 * Who that person is, is the caller's decision (DG-109 owner decisions 2026-10-10, second
 * round): the local stack passes its single local owner at start, a hosted server the
 * administrator who adds the starter content (`starter-content-services.mjs`). Every
 * signed-in person reads the three folders through the built-in grant "everyone signed in
 * to Atlas" (reader), which each new folder carries from its creation.
 *
 * `run` (from `starter-content-services.mjs`) binds the seed to the tenant's starter
 * content marker: `folders()` are the folders earlier runs created and recorded, the only
 * ones reused (never a folder found by name, so a colleague's folder of the same name, or
 * one without the everyone grant, is never filled, and documents are looked up only in
 * those folders); `recordFolder(group, id)` records a new one (null when the marker is
 * complete: a missing folder then waits); `heartbeat()` renews the run's lease before
 * every folder and every starter it writes, and throws when the run lost it. `pause()` (optional, a hosted request's
 * batch budget) is asked before every starter the run is about to publish: when it
 * answers true the run stops there with `summary.paused` and records no completion, and
 * a later run continues where it stopped (a published starter is found as existing).
 * `delivered(key, outcome, documentId)` (optional) records each starter that ended
 * published or existing as delivered to the tenant (migration 034), so a later release's
 * delivery (`deliverNewStarters`) never creates it again.
 *
 * DG-263: the starter projects (`starter-content/projects/<slug>/`, the group `projects`,
 * `starter-project.mjs`) come last: each one is created in Public › Projects with its parts
 * and published through the same approval, or found there by its Public slug. The marker
 * records no folder for that group (Public › Projects is found through the Public area).
 *
 * `completion`: an optional marker `{ done(): Promise<boolean>, record(summary) }`. When
 * `done()` is true the run creates nothing, so a document the owner deleted or renamed
 * does not come back; `record` is called only when every item ended published, existing
 * or invalid (never after a skipped dependency), and answers false when the run did not
 * complete after all (it lost its lease). DG-323: the completed run then records the first
 * design defaults (`finishStarterRun`).
 */
export const STARTER_FOLDERS = Object.freeze({
  components: "Components",
  templates: "Templates",
  examples: "Examples",
});
export const STARTER_GROUPS = Object.freeze([
  "components",
  "templates",
  "examples",
]);
/**
 * DG-323 (RS-27 concept §10): the Design area section a release story design (a `story-template`
 * starter of the templates group) is seeded into, instead of its group's Public › Templates. Its
 * delivery key stays its file (`templates/corporate.story-template.yaml`), so a tenant seeded
 * before keeps its record; `moveStarterStoryDesigns` (design-story-move.mjs) moves that
 * tenant's document here, history kept.
 */
export const STARTER_STORY_DESIGN_SLOT = "design-stories";
export { isStarterStoryDesign };

/**
 * DG-323: where the starter's delivery of a release story design (`file`) is recorded: its own
 * key, or the key the same manifest had before the story rename (DG-287,
 * `*.presentation-template.yaml`), when that one published it. An upgraded tenant holds its copy
 * under the former key and records the current key as `existing`. Only a `published` delivery
 * counts, so a person's document of the same title is never taken for the starter's. Returns
 * `{ key, documentId }` or null. Reads inside `tx`; checks no permission.
 */
export async function starterStoryDesignDelivery(tx, { tenantId, file }) {
  const keys = [
    file.path,
    file.path.replace(/\.story-template\.yaml$/, ".presentation-template.yaml"),
  ];
  for (const key of keys) {
    const documentId = await tx.starterDeliveries.publishedDocument({
      tenantId,
      key,
    });
    if (documentId) return { key, documentId };
  }
  return null;
}
const stripExtension = (value) => value.replace(/\.ya?ml$/, "");
// A staged path segment: no dot files, no traversal, no separators.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/;

/** The release copy in the runtime image: `<app>/starter-content/`. */
export function starterContentRoot() {
  return fileURLToPath(new URL("../../starter-content/", import.meta.url));
}

async function yamlFiles(dir, base, markdown) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(
    () => [],
  )) {
    if (!SEGMENT.test(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      out.push(...(await yamlFiles(path, base, markdown)));
    // `.yaml` (and `.md` in the templates group), exactly what
    // scripts/build-managed.mjs stages.
    else if (
      entry.isFile() &&
      (entry.name.endsWith(".yaml") || (markdown && entry.name.endsWith(".md")))
    )
      out.push(relative(base, path).split("\\").join("/"));
  }
  return out.sort();
}

/** Every `ref:` value starting with `ws/`, anywhere in the document. */
function wsRefsOf(value, out = new Set()) {
  if (Array.isArray(value)) for (const item of value) wsRefsOf(item, out);
  else if (value && typeof value === "object")
    for (const [key, item] of Object.entries(value))
      if (key === "ref" && typeof item === "string" && item.startsWith("ws/"))
        out.add(stripExtension(item));
      else wsRefsOf(item, out);
  return out;
}

/**
 * Components in dependency order, then templates, then examples, then the starter projects
 * (DG-263; each group by path), then the starter products (DG-259; parents first).
 */
export function seedOrder(items) {
  const byRef = new Map(items.map((i) => [`ws/${stripExtension(i.path)}`, i]));
  const done = new Set();
  const out = [];
  const visit = (item, trail = new Set()) => {
    if (done.has(item) || trail.has(item)) return;
    trail.add(item);
    for (const ref of item.wsRefs) {
      const dep = byRef.get(ref);
      if (dep) visit(dep, trail);
    }
    done.add(item);
    out.push(item);
  };
  // A starter product's parent lies one folder above it: shallower first.
  const depth = (item) =>
    item.group === "products" ? item.path.split("/").length : 0;
  for (const group of [...STARTER_GROUPS, "projects", "products"])
    for (const item of items
      .filter((i) => i.path.startsWith(`${group}/`))
      .sort((a, b) => depth(a) - depth(b) || a.path.localeCompare(b.path)))
      visit(item);
  return out;
}

/**
 * The starter files under `root` (`<group>/**\/*.yaml`, and `*.md` in templates; no dot files or links), parsed
 * for title and links, then the starter projects (`readStarterProjects`, DG-263).
 */
export async function readStarterContent(root) {
  const files = [];
  for (const group of STARTER_GROUPS)
    for (const path of await yamlFiles(
      join(root, group),
      root,
      group === "templates",
    )) {
      const yaml = await readFile(join(root, path), "utf8");
      if (path.endsWith(STORY_SUFFIX)) {
        files.push(starterStory(path, group, yaml));
        continue;
      }
      if (path.endsWith(".md")) {
        // A document template: the exact text, titled from the file stem
        // (hyphens to spaces, first letter upper-case). Its front matter
        // title is a placeholder, so nothing here is parsed.
        const stem = path.split("/").pop().replace(/\.md$/, "");
        const words = stem.replace(/-/g, " ").trim();
        files.push({
          path,
          group,
          kind: "doc",
          yaml,
          title: words.charAt(0).toUpperCase() + words.slice(1),
          schemaVersion: "1",
          wsRefs: [],
        });
        continue;
      }
      let raw = null;
      try {
        raw = parse(yaml);
      } catch {
        // Invalid YAML: the create rejects it and the item is logged invalid.
      }
      if (isPresentationTemplateManifest(raw)) {
        // A brand template (DG-222): its name is its title, it links nothing,
        // and the version it publishes is the manifest's own.
        files.push({
          path,
          group,
          kind: "story-template",
          yaml,
          title: raw.template.trim() || stripExtension(path.split("/").pop()),
          schemaVersion: "1",
          wsRefs: [],
        });
        continue;
      }
      files.push({
        path,
        group,
        kind: group === "components" ? "component" : "diagram",
        yaml,
        title:
          (typeof raw?.title === "string" && raw.title.trim()) ||
          path
            .split("/")
            .pop()
            .replace(/\.ya?ml$/, ""),
        schemaVersion:
          raw && raw.diagram !== undefined ? String(raw.diagram) : "1",
        wsRefs: [...wsRefsOf(raw)],
      });
    }
  linkStarterStories(files);
  files.push(...(await readStarterProjects(root)));
  files.push(...(await readStarterProducts(root)));
  return files;
}

/** DG-228: the file name ending of a starter story. */
const STORY_SUFFIX = ".story.md";
const UUID_REF =
  /^ws\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:#|$)/;

/** The front matter mapping of a Markdown text, or null. */
function frontMatterOf(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  if (!match) return null;
  try {
    const value = parse(match[1]);
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : null;
  } catch {
    return null;
  }
}

/**
 * DG-228: a starter story, titled from its file stem. `storyTemplate` is the brand template
 * name its front matter names; `wsRefs` holds the path references of its envelope's scenes
 * (never a `ws/<uuid>`), and gets the template's reference in `linkStarterStories`.
 */
function starterStory(path, group, yaml) {
  const stem = path.split("/").pop().slice(0, -STORY_SUFFIX.length);
  const words = stem.replace(/-/g, " ").trim();
  const front = frontMatterOf(yaml);
  const scenes = Array.isArray(front?.story?.scenes) ? front.story.scenes : [];
  const refs = new Set();
  for (const scene of scenes) {
    const ref = scene && typeof scene === "object" ? scene.ref : null;
    if (typeof ref === "string" && ref.startsWith("ws/") && !UUID_REF.test(ref))
      refs.add(stripExtension(ref));
  }
  return {
    path,
    group,
    kind: "story",
    yaml,
    title: words.charAt(0).toUpperCase() + words.slice(1),
    schemaVersion: "1",
    storyTemplate:
      typeof front?.template === "string" ? front.template.trim() : null,
    wsRefs: [...refs],
  };
}

/** Each starter story depends on the starter brand template its front matter names. */
function linkStarterStories(files) {
  const templates = new Map(
    files
      .filter((f) => f.kind === "story-template")
      .map((f) => [f.title, `ws/${stripExtension(f.path)}`]),
  );
  for (const file of files)
    if (file.kind === "story" && templates.has(file.storyTemplate))
      file.wsRefs.unshift(templates.get(file.storyTemplate));
}

/**
 * DG-228: a starter story's text with each scene `ref:` of its front matter that names a path
 * it depends on rewritten to the seeded document's `ws/<id>` (`documents`: reference ->
 * document id). Only a front matter `ref:` value changes, and only an exact one (with or
 * without `.yaml`): `ws/examples/a` inside `ws/examples/ab` or `ws/examples/a/b`, and the
 * same words in a slide, are left alone.
 */
export function storyText(file, documents) {
  const front = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(file.yaml);
  if (!front) return file.yaml;
  let head = front[0];
  for (const ref of file.wsRefs) {
    const id = documents.get(ref);
    if (!id) continue;
    const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    head = head.replace(
      new RegExp(
        `(\\bref:[ \\t]*["']?)${escaped}(?:\\.ya?ml)?(?![A-Za-z0-9_./-])`,
        "g",
      ),
      `$1ws/${id}`,
    );
  }
  return head + file.yaml.slice(front[0].length);
}

/**
 * DG-263: the services a starter project is created through, as `actor` would use them
 * from the browser: the projects, the image uploads (bytes in the database) and the
 * image promotion, over the run's own content, review, read and folder services.
 * DG-259: also the folders (a starter product's groups) and the image services' store
 * for server-held bytes (a starter product's icon).
 */
function projectServices({
  settings,
  administratorEvidence,
  content,
  review,
  reads,
  folders,
}) {
  const byteStore = createDatabaseByteStore({ store: settings.store });
  return {
    tenantId: settings.tenantId,
    content,
    reads,
    folders,
    projects: createProjectServices({
      ...settings,
      administratorEvidence,
      content,
      folders,
      reviewServices: review,
    }),
    assets: createAssetServices({
      ...settings,
      administratorEvidence,
      byteStore,
    }),
    images: createImageAssetServices({
      ...settings,
      administratorEvidence,
      contentServices: content,
      readServices: reads,
      byteStore,
    }),
  };
}

/**
 * The starter items of the first hosted release (DG-109, 2026-10-10), by key
 * (release path). A server seeded before deliveries were recorded (migration
 * 034) received exactly these; one of them it no longer holds was deleted or
 * renamed by its owner and is recorded `baseline`, never created again. Fixed
 * history: a starter a later release adds never goes here. The list is the active
 * organization pack's `starters.firstRelease` (DG-352; docs/organization-pack.md, Starters).
 */
export const FIRST_RELEASE_STARTERS = firstReleaseStarters;

/**
 * The starter groups seeded through their own services into a fixed Public
 * child rather than as documents (DG-263 projects, DG-259 products): the
 * slot, the folder's name in log lines and the seed, called with the
 * folder's id as `folderId`.
 */
const PROFILE_STARTERS = Object.freeze({
  projects: Object.freeze({
    slot: "public-projects",
    folder: "Projects",
    seed: ({ folderId, ...args }) =>
      seedStarterProject({ ...args, projectsFolderId: folderId }),
  }),
  products: Object.freeze({
    slot: "public-products",
    folder: "Products",
    // DG-259: a product skipped for a missing dependency (its parent product,
    // or a pack catalog file another writer changed meanwhile) does not hold
    // the seed open; the later-release delivery retries it on the next
    // administrator's Public read.
    retried: true,
    seed: ({ folderId, ...args }) =>
      seedStarterProduct({ ...args, productsFolderId: folderId }),
  }),
});

/**
 * DG-259: whether a starter file's `skipped-dependency` is retried by the
 * later-release delivery (`deliverNewStarters`) rather than by the seed run.
 */
export function retriedLater(path) {
  return PROFILE_STARTERS[String(path).split("/", 1)[0]]?.retried === true;
}

/**
 * DG-323: whether starter `file` is a story design whose `theme:` names a theme the release
 * ships (`designs`, `readStarterDesigns`). While the shipped themes are not all published
 * (`seedStarterDesigns`' `themesPublished`), such a story design is left out (`held`): a
 * publication's theme record is sealed at its approval and can never be added later, so it
 * waits for a start after the theme is published.
 */
export function namesShippedTheme(file, designs) {
  if (file?.kind !== "story-template" || typeof file.yaml !== "string")
    return false;
  let raw = null;
  try {
    raw = parse(file.yaml);
  } catch {
    return false;
  }
  const theme = raw && typeof raw === "object" ? raw.theme : null;
  return (
    typeof theme === "string" &&
    (designs?.files ?? []).some(
      (design) => design.kind === "theme" && design.name === theme,
    )
  );
}

/** Creates `file` as a document in `folderId`, its component links pinned from `published`. */
async function createStarter({
  content,
  actor,
  file,
  folderId,
  published,
  documents,
  requestId,
}) {
  // DG-228: a starter story only through the story create, its path references rewritten.
  if (file.kind === "story")
    return (
      await content.createStory({
        actor,
        input: {
          folderId,
          title: file.title,
          yaml: storyText(file, documents),
        },
        requestId: requestId(),
      })
    ).value;
  // A brand template is created only through the template create (the kind
  // the ordinary create refuses), with the same folder and audit rules.
  if (file.kind === "story-template")
    return (
      await content.createTemplate({
        actor,
        folderId,
        title: file.title,
        manifest: file.yaml,
        requestId: requestId(),
      })
    ).value;
  return (
    await content.create({
      actor,
      input: {
        folderId,
        title: file.title,
        kind: file.kind,
        yaml: file.yaml,
        schemaVersion: file.schemaVersion,
        dependencySelections: starterSelections(file, published),
      },
      requestId: requestId(),
    })
  ).value;
}

/** A starter's component links, each pinned to its starter's publication in `published`. */
const starterSelections = (file, published) =>
  file.wsRefs.map((ref) => ({
    kind: "diagram",
    reference: ref,
    source: { type: "publication", publicationId: published.get(ref) },
  }));

/**
 * DG-259: how a starter product adds a catalog entry it binds and the tenant's published
 * catalog lacks (`addCatalogEntry`), published as the seeding administrator `actor`.
 */
const starterEntryAdder =
  ({ review, actor, requestId }) =>
  ({ vendor, key, text }) =>
    review.addCatalogEntry({
      actor,
      vendor,
      key,
      entryText: text,
      details: { from: "starter-products", onBehalfOf: actor.id },
      requestId: requestId(),
    });

/** The summary of the starter seed's revisions and proposals. */
const STARTER_SUMMARY = "Atlas starter content.";

/**
 * Submits and approves `doc`'s head as `actor`; answers `{ publicationId }`. An earlier run that
 * stopped between its submit and approval left its proposal of this very head open: that one is
 * approved, by whichever administrator resumes, so no second one stays open beside it. The words
 * of a proposal are a filter, not proof of origin, so where the starter's `text` is known
 * (optional, with `ownDraft`: see `starterDraft`) a head with other text is a person's, whoever
 * resumes and whatever proposal it has: it is left as it is, and the answer is
 * `{ waiting: "edited" }`. A reviewer's decision
 * against the starter is honoured the same way, by the fold's rule (`foldProposalDecided`): nothing
 * is proposed again, and the answer is `{ waiting: "decided" }`. A person who publishes the document
 * ends the wait. Otherwise `ownDraft` answers the revision `actor` may propose.
 */
/**
 * DG-317: whether `headText` is the shipped `text` as the seed stored it: the same text, or for
 * a Markdown document the text with its headings' ids added (a create and a save store every
 * heading with an id; given the head, `storedHeadingIds` gives its ids back, so an unedited
 * starter compares equal and an edited one never does).
 */
export function storedAsShipped(doc, text, headText) {
  if (headText === text) return true;
  return (
    doc?.kind === "doc" &&
    typeof headText === "string" &&
    storedHeadingIds("doc", text, headText).text === headText
  );
}

/**
 * DG-317: which of `rows` (`findInFolder`, oldest first) is the starter titled `title` with
 * shipped text `source`: the first one titled `title`, or whose first revision is `source` as
 * the seed stored it (`storedAsShipped`: a renamed starter, its Markdown headings given ids by
 * the create). Its id, or null.
 */
export function findStarterInFolder(rows, { title, source }) {
  return (
    rows.find(
      (row) =>
        row.title === title ||
        storedAsShipped({ kind: row.kind }, source, row.firstText),
    )?.id ?? null
  );
}

async function approveStarter({
  store,
  review,
  actor,
  doc,
  requestId,
  text = null,
  ownDraft,
}) {
  const { decided, open, headText } = await store.read(async (tx) => ({
    decided:
      text !== null &&
      (await tx.designChanges.foldProposalDecided({
        documentId: doc.id,
        revisionId: doc.headRevisionId,
        summary: STARTER_SUMMARY,
      })),
    open: await tx.starterDeliveries.openStarterProposal({
      documentId: doc.id,
      revisionId: doc.headRevisionId,
      summary: STARTER_SUMMARY,
    }),
    headText:
      text === null
        ? null
        : (await tx.designRecords.revisionTexts([doc.headRevisionId])).get(
            doc.headRevisionId,
          ),
  }));
  if (decided) return { waiting: "decided" };
  if (text !== null && !storedAsShipped(doc, text, headText))
    return { waiting: "edited" };
  const revisionId = open || !ownDraft ? doc.headRevisionId : await ownDraft();
  const proposalId =
    open ??
    (
      await review.submit({
        actor,
        input: {
          targetDocumentId: doc.id,
          submittedDocumentId: doc.id,
          submittedRevisionId: revisionId,
          expectedPublicationId: null,
          summary: STARTER_SUMMARY,
        },
        requestId: requestId(),
      })
    ).id;
  const current = await review.proposal({ actor, proposalId });
  const approved = await review.approve({
    actor,
    proposalId,
    input: {
      expectedPublicationId: null,
      submittedRevisionId: revisionId,
      comment: "Approved by the starter content owner.",
    },
    ifMatch: current.etag,
    idempotencyKey: randomUUID(),
    requestId: requestId(),
  });
  return { publicationId: approved.value.id };
}

/**
 * A proposal's revision must be its proposer's own (`submitFacts`), so an administrator finishing
 * a starter whose unpublished head another administrator wrote saves the same text again and
 * proposes that revision. `approveStarter` has left a head with any other text alone before this
 * runs. Answers the revision to propose.
 *
 * With `selections` (the starter's own component links), the same text is saved again, too,
 * when the head pins a catalog file directly that has a publication now: a starter saved while
 * that file's conversion was registered but not yet approved pins its unpublished revision,
 * which the submit refuses (`dependency-unpublished`, DG-129) for as long as that head stays,
 * so every later batch answered 409. A save keeps its parent's catalog pins unless it gives its
 * selections explicitly, so this one does: its catalog references resolve against the current
 * Public/Catalog, the file's publication.
 */
async function ownStarterDraft({
  store,
  content,
  tenantId,
  actor,
  doc,
  text,
  schemaVersion,
  requestId,
  selections,
}) {
  const found = await store.read(async (tx) => {
    const head = await tx.revisions.get(doc.headRevisionId);
    return {
      doc: await tx.documents.get(doc.id),
      headActorId: head.actorId,
      repin:
        selections !== undefined && (await catalogPublishedSince(tx, head)),
    };
  });
  if (found.headActorId === actor.id && !found.repin) return doc.headRevisionId;
  await content.save({
    actor,
    documentId: doc.id,
    input: {
      expectedRevisionId: doc.headRevisionId,
      yaml: text,
      schemaVersion,
      summary: STARTER_SUMMARY,
      ...(found.repin ? { dependencySelections: selections } : {}),
    },
    ifMatch: aggregateEtag({
      tenantId,
      kind: "document",
      id: doc.id,
      version: found.doc.version,
    }),
    requestId: requestId(),
  });
  return store.read(
    async (tx) => (await tx.documents.get(doc.id)).headRevisionId,
  );
}

/** Whether `revision` pins a catalog file directly whose document is published now. */
async function catalogPublishedSince(tx, revision) {
  for (const snapshot of revision.catalogSnapshots ?? [])
    for (const source of snapshot.sources ?? [])
      if (
        (source.authority?.type ?? "direct") === "direct" &&
        source.documentId &&
        (await tx.documents.get(source.documentId)).publicationId
      )
        return true;
  return false;
}

/**
 * What `approveStarter` needs of a run's starter `file` (`doc`, maybe from an earlier run): the
 * text the starter writes, and how the run makes that text its own.
 */
const starterDraft = ({
  store,
  content,
  tenantId,
  actor,
  doc,
  file,
  documents,
  published,
  requestId,
}) => {
  const text = file.kind === "story" ? storyText(file, documents) : file.yaml;
  return {
    text,
    ownDraft: () =>
      ownStarterDraft({
        store,
        content,
        tenantId,
        actor,
        doc,
        text,
        schemaVersion: file.schemaVersion,
        requestId,
        // A story's links live in its text (`storyText`); a template has none.
        selections: ["story", "story-template"].includes(file.kind)
          ? undefined
          : starterSelections(file, published),
      }),
  };
};

async function* everyItem(list) {
  let position = null;
  do {
    const page = await list(position);
    yield* page.items;
    position = page.exhausted ? null : page.nextPosition;
  } while (position !== null);
}

/**
 * `signIn()` returns the acting person's session `{ actor(), signOut() }`; the actor is
 * re-read for every item so a long run keeps current identity evidence.
 */
export async function seedStarterContent({
  store,
  tenantId,
  directory,
  administratorEvidence,
  signIn,
  root,
  logger = () => {},
  clock = Date.now,
  completion = null,
  run,
  shippedIcon = null,
  designSeed = seedStarterDesigns,
}) {
  if (completion && (await completion.done())) {
    logSafely(logger, { event: "starter-seed-skipped", reason: "complete" });
    return { folders: {}, items: [] };
  }
  if (
    typeof run?.folders !== "function" ||
    typeof run.heartbeat !== "function" ||
    (run.pause !== undefined && typeof run.pause !== "function") ||
    (run.delivered !== undefined && typeof run.delivered !== "function") ||
    (run.recordFolder !== null && typeof run.recordFolder !== "function")
  )
    throw new Error(
      "The starter seed needs its run (starter-content-services).",
    );
  const settings = { store, clock, tenantId };
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  // The starter folders are fixed Public children (DG-126): an administrator
  // who is not their explicit owner (a takeover) acts there through the
  // evidence seam, so the content and review services get it too.
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    shippedIcon,
  });
  const requestId = () => `starter-seed-${randomUUID()}`;
  const session = await signIn();
  const summary = { folders: {}, items: [] };
  try {
    const folderIds = {};
    const recorded = await run.folders();
    // The starter folders are the fixed Public children Templates and
    // Examples (DG-126), and for the components Assets (DG-298; a deployment
    // seeded before keeps its recorded folder, now Public › Assets ›
    // Components). The administrator running the seed provisions
    // the Public area when it is missing; a deployment's recorded top-level
    // starter folders are adopted into it there, keeping their ids.
    const area = await folders.ensurePublicArea({
      actor: await session.actor(),
      requestId: requestId(),
    });
    for (const group of STARTER_GROUPS) {
      const name = STARTER_FOLDERS[group];
      await run.heartbeat();
      const actor = await session.actor();
      // Only a folder an earlier run created and recorded, or the fixed Public
      // child of this group: never one found by name elsewhere, so a
      // colleague's folder of the same name is never filled.
      let folder = null;
      if (recorded[group])
        folder = await reads
          .folder({ actor, folderId: recorded[group] })
          .then(() => ({ id: recorded[group] }))
          .catch((error) => {
            if (error?.code === "not-found") return null;
            throw error;
          });
      summary.folders[name] = folder ? "existing" : "created";
      if (!folder && !run.recordFolder) {
        // The run may not record folders (a complete marker): that group waits.
        summary.folders[name] = "missing";
        continue;
      }
      if (!folder) {
        folder = { id: area.children[STARTER_GROUP_SLOTS[group]].id };
        // A run that lost its lease records nothing and stops here.
        if (!(await run.recordFolder(group, folder.id)))
          throw new StoreError("conflict");
      }
      folderIds[group] = folder.id;
    }
    // DG-323: the shipped theme and document designs are published before the templates
    // group, so the shipped story design that names the theme records that theme at its
    // approval (a publication's theme record is sealed with it and can never be added later).
    // The first defaults need that published story design, so they wait for the end of the run.
    const designs = await readStarterDesigns(root);
    // A story design naming a shipped theme waits while that theme is not published.
    let themesPublished = true;
    if (designs.files.length) {
      await run.heartbeat();
      ({ themesPublished } = await designSeed({
        store,
        tenantId,
        directory,
        administratorEvidence,
        actor: await session.actor(),
        designs,
        logger,
        clock,
        shippedIcon,
        defaults: false,
      }));
    }
    const files = await readStarterContent(root);
    // DG-323: a release story design goes into Design › Story designs (found by its slot, the
    // area provisioned when missing), every other starter into its group's folder.
    let storiesFolderId = null;
    if (files.some(isStarterStoryDesign)) {
      await run.heartbeat();
      const design = await folders.ensureDesignArea({
        actor: await session.actor(),
        requestId: requestId(),
      });
      storiesFolderId = design.children[STARTER_STORY_DESIGN_SLOT]?.id ?? null;
    }
    const homeOf = (file) =>
      isStarterStoryDesign(file) ? storiesFolderId : folderIds[file.group];
    const published = new Map(); // ws reference -> publication id
    const documents = new Map(); // ws reference -> document id (DG-228)
    const inFolder = (actor, folderId) => (position) =>
      reads.scan({
        actor,
        collection: "documents",
        filters: { visibility: "shared", folderId },
        position,
        limit: 50,
      });
    // Each run folder is listed once per run (a hosted batch repeats the
    // existing starters, so a scan per item would grow with every batch);
    // documents this run creates are added as it goes.
    const listings = new Map();
    const listing = async (actor, folderId) => {
      if (!listings.has(folderId)) {
        const items = [];
        for await (const item of everyItem(inFolder(actor, folderId)))
          items.push(item);
        listings.set(folderId, items);
      }
      return listings.get(folderId);
    };
    let starterProjects = null;
    for (const file of seedOrder(files)) {
      const reference = `ws/${stripExtension(file.path)}`;
      const log = (result) => {
        summary.items.push({ path: file.path, result });
        logSafely(logger, {
          event: "starter-seed-item",
          path: file.path,
          result,
        });
      };
      const profile = PROFILE_STARTERS[file.group];
      if (profile) {
        // DG-263: a starter project, in Public › Projects; DG-259: a starter
        // product, below Public › Products.
        const folderId = area.children[profile.slot]?.id;
        if (!folderId) {
          log("skipped-dependency");
          continue;
        }
        starterProjects ??= projectServices({
          settings,
          administratorEvidence,
          content,
          review,
          reads,
          folders,
        });
        const actor = await session.actor();
        const outcome = await profile.seed({
          actor,
          file,
          folderId,
          services: starterProjects,
          approve: (doc, text) =>
            approveStarter({ store, review, actor, doc, requestId, text }),
          addEntry: starterEntryAdder({ review, actor, requestId }),
          // The batch budget, then the lease, before the project's first write.
          pause: async () => {
            if (run.pause && (await run.pause())) return true;
            await run.heartbeat();
            return false;
          },
        });
        if (outcome.result === "paused") {
          summary.paused = true;
          logSafely(logger, {
            event: "starter-seed-paused",
            items: summary.items.length,
          });
          return summary;
        }
        if (
          !["invalid", "skipped-dependency", "edited", "decided"].includes(
            outcome.result,
          )
        )
          await run.delivered?.(file.path, outcome.result, outcome.documentId);
        log(outcome.result);
        continue;
      }
      // Documents only inside this run's folders; a group without one waits.
      const homeId = homeOf(file);
      if (!homeId) {
        log("skipped-dependency");
        continue;
      }
      const actor = await session.actor();
      const inGroup = await listing(actor, homeId);
      let doc = inGroup.find((d) => d.title === file.title) ?? null;
      // DG-323: a story design an earlier run published in Public › Templates is that
      // starter (the delivery moves it into Design › Story designs), never a second one.
      if (!doc && isStarterStoryDesign(file) && folderIds[file.group])
        doc =
          (await listing(actor, folderIds[file.group])).find(
            (d) => d.title === file.title && d.publicationId,
          ) ?? null;
      if (doc?.publicationId) {
        published.set(reference, doc.publicationId);
        documents.set(reference, doc.id);
        await run.delivered?.(file.path, "existing", doc.id);
        log("existing");
        continue;
      }
      if (file.wsRefs.some((ref) => !published.has(ref))) {
        log("skipped-dependency");
        continue;
      }
      // DG-323: not delivered, so a later start's delivery adds it once the theme is published.
      if (!themesPublished && namesShippedTheme(file, designs)) {
        log("held");
        continue;
      }
      // The batch budget: this starter and the rest wait for the next run.
      if (run.pause && (await run.pause())) {
        summary.paused = true;
        logSafely(logger, {
          event: "starter-seed-paused",
          items: summary.items.length,
        });
        return summary;
      }
      // The lease is renewed before every starter the run writes, so a live
      // run keeps it and one that lost it stops before writing.
      await run.heartbeat();
      try {
        // An existing document without a publication is finished below.
        doc ??= await createStarter({
          content,
          actor,
          file,
          folderId: homeId,
          published,
          documents,
          requestId,
        });
        inGroup.push(doc);
      } catch (error) {
        if (["invalid-content", "invalid-input"].includes(error?.code)) {
          log("invalid");
          continue;
        }
        throw error;
      }
      const { publicationId, waiting } = await approveStarter({
        store,
        review,
        actor,
        doc,
        requestId,
        ...starterDraft({
          store,
          content,
          tenantId,
          actor,
          doc,
          file,
          documents,
          published,
          requestId,
        }),
      });
      if (waiting) {
        log(waiting);
        continue;
      }
      // The approval's publication is the document's current one now.
      published.set(reference, publicationId);
      documents.set(reference, doc.id);
      const at = inGroup.indexOf(doc);
      if (at >= 0) inGroup[at] = { ...doc, publicationId };
      await run.delivered?.(file.path, "published", doc.id);
      log("published");
    }
    logSafely(logger, {
      event: "starter-seed-complete",
      items: summary.items.length,
    });
    await finishStarterRun({
      completion,
      summary,
      designs,
      logger,
      seedDefaults: async () =>
        designSeed({
          store,
          tenantId,
          directory,
          administratorEvidence,
          actor: await session.actor(),
          designs,
          logger,
          clock,
          shippedIcon,
        }),
    });
    return summary;
  } finally {
    await session.signOut().catch(() => {});
  }
}

/**
 * The end of a starter run that was not paused: records its completion when every item ended
 * published, existing or invalid (or is retried by a later delivery). DG-323: a run that did
 * complete then records the release's first design defaults (`seedDefaults`, the design seed
 * as the run's actor, which replaces nothing already recorded), so an administrator who adds
 * the starter content and goes straight to Design finds them. A failure there is logged and
 * leaves the run complete; the starter delivery on a Public read writes what is still missing,
 * also for an upgraded tenant and after a restart.
 */
export async function finishStarterRun({
  completion,
  summary,
  designs,
  logger = () => {},
  seedDefaults,
}) {
  if (
    !completion ||
    !summary.items.every(
      (i) => i.result !== "skipped-dependency" || retriedLater(i.path),
    )
  )
    return;
  const recorded = await completion.record(summary);
  if (recorded === false || !designs?.files?.length) return;
  try {
    await seedDefaults();
  } catch (error) {
    logSafely(logger, {
      event: "starter-designs-failed",
      code: error?.code ?? "internal",
    });
  }
}

/**
 * Owner decision 2026-10-19, "add missing ones on update": the starters a
 * release added after a tenant's starter content completed, delivered once.
 * `pending` are the release's files whose key (`file.path`) has no delivered
 * row, `folderIds` the marker's recorded folders by group. Acting as `actor`
 * (an administrator, through the same services as the seed), for each one in
 * seed order:
 *
 * - `deliveries.claim(key)` claims it (null: another server holds it, skip);
 * - a document the claim's earlier, interrupted attempt created is finished;
 * - else a document already in the group's folder, live or deleted, with its
 *   title or with the file as its first revision (`deliveries.find`) records
 *   it `existing`, and a first-release starter (`FIRST_RELEASE_STARTERS`) the
 *   folder no longer holds records `baseline`: both create nothing;
 * - else it is created (`deliveries.attach` names the document), submitted
 *   and approved as `actor`, and recorded `published`, with one
 *   `starter-item-added` log line.
 *
 * A starter project (DG-263, the group `projects`) has no recorded folder: it
 * goes into Public › Projects (the Public area through the folder services,
 * which get `directory`). Its claim names the project once it is created; a
 * published Public project with its slug records it `existing`; otherwise it
 * is created or finished with its parts (`seedStarterProject`) and recorded
 * `published`. A starter product (DG-259, the group `products`) goes the same
 * way below Public › Products (`seedStarterProduct`): its groups found by name
 * or created, its parent product found by slug (else `skipped-dependency`).
 *
 * A file whose folder is missing, whose component link has no publication,
 * or whose content is invalid is released (`invalid`, `skipped-dependency`,
 * `no-folder`) and stays pending. DG-323: while `themesPublished` is false, a
 * story design naming a theme `designs` ships (`namesShippedTheme`) is not
 * claimed (`held`) and stays pending. `pause()` (optional) is asked before every
 * starter it is about to create; true stops the delivery (`paused`). Returns
 * `{ items: [{path, result}], paused? }`.
 */
export async function deliverNewStarters({
  store,
  tenantId,
  administratorEvidence,
  directory,
  actor,
  files,
  pending,
  folderIds,
  deliveries,
  pause = null,
  logger = () => {},
  clock = Date.now,
  shippedIcon = null,
  designs = null,
  themesPublished = true,
}) {
  const settings = { store, clock, tenantId };
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    shippedIcon,
  });
  const requestId = () => `starter-delivery-${randomUUID()}`;
  const summary = { items: [] };
  let starterProjects = null;
  /** DG-263: one starter project (DG-259: or product), claimed by `token` (see above). */
  const deliverProject = async (file, claim, result) => {
    const profile = PROFILE_STARTERS[file.group];
    const folders = createFolderServices({
      ...settings,
      directory,
      administratorEvidence,
    });
    const area = await folders.ensurePublicArea({
      actor,
      requestId: requestId(),
    });
    const folderId = area.children[profile.slot]?.id;
    if (!folderId) {
      await deliveries.release(file.path, claim.token);
      result("no-folder");
      return;
    }
    starterProjects ??= projectServices({
      settings,
      administratorEvidence,
      content,
      review,
      reads,
      folders,
    });
    const outcome = await profile.seed({
      actor,
      file,
      folderId,
      services: starterProjects,
      approve: (doc, text) =>
        approveStarter({ store, review, actor, doc, requestId, text }),
      addEntry: starterEntryAdder({ review, actor, requestId }),
      found: claim.documentId ?? null,
      onCreated: async (documentId) => {
        if (!(await deliveries.attach(file.path, claim.token, documentId)))
          throw new StoreError("conflict");
      },
      pause,
    });
    if (
      ["paused", "invalid", "skipped-dependency", "edited", "decided"].includes(
        outcome.result,
      )
    ) {
      await deliveries.release(file.path, claim.token);
      if (outcome.result === "paused") summary.paused = true;
      else result(outcome.result);
      return;
    }
    if (
      !(await deliveries.finish(
        file.path,
        claim.token,
        outcome.result,
        outcome.documentId,
      ))
    )
      throw new StoreError("conflict");
    result(outcome.result);
    if (outcome.result === "published")
      logSafely(logger, {
        event: "starter-item-added",
        path: file.path,
        folder: profile.folder,
      });
  };
  const listings = new Map();
  const listing = async (folderId) => {
    if (!listings.has(folderId)) {
      const items = [];
      for await (const item of everyItem((position) =>
        reads.scan({
          actor,
          collection: "documents",
          filters: { visibility: "shared", folderId },
          position,
          limit: 50,
        }),
      ))
        items.push(item);
      listings.set(folderId, items);
    }
    return listings.get(folderId);
  };
  // DG-323: a release story design's home is Design › Story designs (provisioned when
  // missing, read once); every other starter's is its group's recorded folder.
  let storiesFolderId;
  const homeOf = async (file) => {
    if (!isStarterStoryDesign(file)) return folderIds[file.group] ?? null;
    if (storiesFolderId === undefined) {
      const area = await createFolderServices({
        ...settings,
        directory,
        administratorEvidence,
      }).ensureDesignArea({ actor, requestId: requestId() });
      storiesFolderId = area.children[STARTER_STORY_DESIGN_SLOT]?.id ?? null;
    }
    return storiesFolderId;
  };
  // The folders a starter's published document is looked up in: its home, and for a story
  // design also Public › Templates, where a tenant seeded before DG-323 has it until it moves.
  const placesOf = async (file) =>
    [
      await homeOf(file),
      isStarterStoryDesign(file) ? folderIds[file.group] : null,
    ].filter((id, at, all) => id && all.indexOf(id) === at);
  // A component link's publication: the published document of that release
  // file in its group's folder, by title (as the seed finds it).
  const byRef = new Map(files.map((f) => [`ws/${stripExtension(f.path)}`, f]));
  const publishedStarter = async (ref) => {
    const file = byRef.get(ref);
    if (!file) return null;
    for (const folderId of await placesOf(file)) {
      const found = (await listing(folderId)).find(
        (d) => d.title === file.title && d.publicationId,
      );
      if (found) return found;
    }
    return null;
  };
  const keys = new Set(pending.map((f) => f.path));
  for (const file of seedOrder(files).filter((f) => keys.has(f.path))) {
    const result = (value) =>
      summary.items.push({ path: file.path, result: value });
    if (PROFILE_STARTERS[file.group]) {
      const claim = await deliveries.claim(file.path);
      if (!claim) {
        result("claimed-elsewhere");
        continue;
      }
      try {
        await deliverProject(file, claim, result);
      } catch (error) {
        await deliveries.release(file.path, claim.token).catch(() => {});
        throw error;
      }
      if (summary.paused) break;
      continue;
    }
    // A story design's home (Design › Story designs) is read once it is claimed.
    if (!isStarterStoryDesign(file) && !folderIds[file.group]) {
      result("no-folder");
      continue;
    }
    // DG-323: a story design naming a shipped theme that is not published is not claimed.
    if (!themesPublished && namesShippedTheme(file, designs)) {
      result("held");
      continue;
    }
    const claim = await deliveries.claim(file.path);
    if (!claim) {
      result("claimed-elsewhere");
      continue;
    }
    const { token } = claim;
    try {
      const folderId = await homeOf(file);
      if (!folderId) {
        await deliveries.release(file.path, token);
        result("no-folder");
        continue;
      }
      const inGroup = await listing(folderId);
      let doc = claim.documentId
        ? (inGroup.find((d) => d.id === claim.documentId) ?? null)
        : null;
      if (!doc) {
        // A story starter's created text has its `ref:` values rewritten (`storyText`), so
        // the source match finds it only by title; without a delivery record and with a
        // renamed copy it is created again. DG-323: a story design is looked for in Public ›
        // Templates too.
        let found = null;
        for (const place of await placesOf(file)) {
          found = await deliveries.find({
            folderId: place,
            title: file.title,
            source: file.yaml,
          });
          if (found) break;
        }
        if (found || FIRST_RELEASE_STARTERS.includes(file.path)) {
          const outcome = found ? "existing" : "baseline";
          if (!(await deliveries.finish(file.path, token, outcome, found)))
            throw new StoreError("conflict");
          result(outcome);
          continue;
        }
      } else if (doc.publicationId) {
        if (!(await deliveries.finish(file.path, token, "published", doc.id)))
          throw new StoreError("conflict");
        result("published");
        continue;
      }
      const published = new Map();
      const documents = new Map();
      for (const ref of file.wsRefs) {
        const found = await publishedStarter(ref);
        if (found) {
          published.set(ref, found.publicationId);
          documents.set(ref, found.id);
        }
      }
      if (file.wsRefs.some((ref) => !published.has(ref))) {
        await deliveries.release(file.path, token);
        result("skipped-dependency");
        continue;
      }
      if (pause && (await pause())) {
        await deliveries.release(file.path, token);
        summary.paused = true;
        break;
      }
      if (!doc) {
        try {
          doc = await createStarter({
            content,
            actor,
            file,
            folderId,
            published,
            documents,
            requestId,
          });
        } catch (error) {
          if (["invalid-content", "invalid-input"].includes(error?.code)) {
            await deliveries.release(file.path, token);
            result("invalid");
            continue;
          }
          throw error;
        }
        inGroup.push(doc);
        if (!(await deliveries.attach(file.path, token, doc.id)))
          throw new StoreError("conflict");
      }
      const { publicationId, waiting } = await approveStarter({
        store,
        review,
        actor,
        doc,
        requestId,
        ...starterDraft({
          store,
          content,
          tenantId,
          actor,
          doc,
          file,
          documents,
          published,
          requestId,
        }),
      });
      if (waiting) {
        await deliveries.release(file.path, token);
        result(waiting);
        continue;
      }
      const at = inGroup.indexOf(doc);
      if (at >= 0) inGroup[at] = { ...doc, publicationId };
      if (!(await deliveries.finish(file.path, token, "published", doc.id)))
        throw new StoreError("conflict");
      result("published");
      logSafely(logger, {
        event: "starter-item-added",
        path: file.path,
        folder: isStarterStoryDesign(file)
          ? "Story designs"
          : STARTER_FOLDERS[file.group],
      });
    } catch (error) {
      await deliveries.release(file.path, token).catch(() => {});
      throw error;
    }
  }
  return summary;
}

/**
 * DG-228 D3: a shipped brand template newer than the tenant's published one is published again
 * (owner rule "revisions are immutable and every content change appends"). For each
 * `story-template` starter of the release (`files`), acting as `actor` (an administrator,
 * through the same content and review services as the seed):
 *
 * - the document titled by the template's name in Design › Story designs (DG-323), else in the
 *   Templates folder (`folderIds.templates`, where a tenant seeded before has it until it moves),
 *   with a current publication is looked up; none (not delivered yet, renamed or deleted)
 *   changes nothing (`absent`);
 * - when the shipped manifest's version is not greater than that publication's, nothing
 *   happens (`current`): a second run, or a tenant seeded with this release, adds nothing;
 * - a document the starter did not write alone (`starterTemplateState` is `edited`: an
 *   administrator's own publication, such as a customized 1.0.1, or a draft someone is editing
 *   over the starter's publication) is left alone (`edited`), so the starter never writes over
 *   a person's work, published or not;
 * - else the shipped text is saved as the document's next revision, submitted and approved
 *   (`republished`, one `starter-template-republished` log line): the earlier publication and
 *   its revision stay as they were. A republish whose save went through but whose submit or
 *   approval failed for another reason than a concurrent one logs
 *   `starter-template-republish-incomplete` and rethrows; its draft (`resumable`) is submitted
 *   (or its open proposal approved) by the next run instead of reporting `edited` for ever.
 *
 * Exactly once: two servers republishing at once meet the save's revision precondition or the
 * approval's template version rule (a version that is not greater is refused); the loser's
 * conflict is reported `concurrent`. Returns `{ items: [{ path, result }] }`.
 */
/** DG-228 D3: the summary of the starter's republished brand template revision (its marker). */
export const republishSummary = (version) =>
  `Atlas starter template ${version}.`;

/**
 * DG-228 D3: whether the starter alone wrote the brand template document `documentId` up to its
 * head (`chain`: the head and its ancestors, newest first, from `templateLineage`), for the
 * republish. A revision is the starter's when it is the first revision of a document the starter
 * delivered (`delivery` outcome `published`, this document) or a republish (its summary is
 * `republishSummary` of its own template version, `versions.get(id)`) whose parent is the
 * starter's. Answers:
 *
 * - `starter`: the head is the current publication (`publicationRevisionId`) and the starter's;
 * - `resumable`: the head is an unpublished republish draft of the shipped version (`shipped`;
 *   its text is the shipped text, `headIsShipped`) whose parent is the current publication, and
 *   that publication is the starter's, and no one decided a proposal of it (`decided`: a reviewer
 *   rejected it or asked for changes, or it was withdrawn; the republish never overrides that);
 * - `edited`: anything else, such as an administrator's own publication or draft, a document the
 *   starter found rather than created, or an ancestry longer than the lineage read.
 */
export function starterTemplateState({
  delivery,
  chain,
  documentId,
  publicationRevisionId,
  versions,
  shipped,
  headIsShipped,
  decided = false,
}) {
  const starterOwned = (revisions) =>
    delivery?.outcome === "published" &&
    delivery.documentId === documentId &&
    revisions.length > 0 &&
    revisions.at(-1).parentRevisionId === null &&
    revisions.every((r) => r.documentId === documentId) &&
    revisions
      .slice(0, -1)
      .every(
        (r) =>
          typeof versions.get(r.id) === "string" &&
          r.summary === republishSummary(versions.get(r.id)),
      );
  if (chain[0]?.id === publicationRevisionId)
    return starterOwned(chain) ? "starter" : "edited";
  if (
    chain[1]?.id === publicationRevisionId &&
    headIsShipped === true &&
    decided === false &&
    chain[0].summary === republishSummary(shipped) &&
    starterOwned(chain.slice(1))
  )
    return "resumable";
  return "edited";
}

/**
 * DG-228 D3: whether a republish may be due (`republishStarterTemplates`): some brand template
 * of the release (`files`) is newer than the current publication of the document the starter
 * published for it. False when every one is current or was never published by the starter, so a
 * process needs no administrator for the check (`starter-content-services` then stops looking).
 * Reads inside `tx`; checks no permission (it answers only whether to look).
 */
export async function starterTemplatesWaiting(tx, { tenantId, files }) {
  for (const file of files) {
    if (!isStarterStoryDesign(file)) continue;
    const shipped = parse(file.yaml)?.version;
    if (typeof shipped !== "string") continue;
    const delivery = await starterStoryDesignDelivery(tx, { tenantId, file });
    const record =
      delivery &&
      (await tx.readModels.documents.getProjectionRecord({
        tenantId,
        id: delivery.documentId,
      }));
    if (!record?.publicationId) continue;
    const publication = await tx.presentationTemplates.templatePublication(
      record.publicationId,
    );
    const template =
      publication && (await templateOf(tx, publication.revisionId));
    if (template && compareVersions(shipped, template.version) === 1)
      return true;
  }
  return false;
}

export async function republishStarterTemplates({
  store,
  tenantId,
  administratorEvidence,
  directory = null,
  actor,
  files,
  folderIds,
  logger = () => {},
  clock = Date.now,
  shippedIcon = null,
}) {
  const summary = { items: [] };
  const templates = files.filter(isStarterStoryDesign);
  if (!templates.length) return summary;
  const settings = { store, clock, tenantId };
  const reads = createManagedReadServices({
    ...settings,
    administratorEvidence,
  });
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    shippedIcon,
  });
  const requestId = () => `starter-template-${randomUUID()}`;
  // DG-323: the release story design lives in Design › Story designs; a tenant seeded before
  // has it in Public › Templates until `moveStarterStoryDesigns` moves it (the delivery runs
  // the move first), so both are read, Story designs first.
  const storiesId = (
    await createFolderServices({
      ...settings,
      directory,
      administratorEvidence,
    }).ensureDesignArea({ actor, requestId: requestId() })
  ).children[STARTER_STORY_DESIGN_SLOT]?.id;
  const inFolder = [];
  for (const folderId of [storiesId, folderIds?.templates]) {
    if (!folderId) continue;
    try {
      for await (const item of everyItem((position) =>
        reads.scan({
          actor,
          collection: "documents",
          filters: { visibility: "shared", folderId },
          position,
          limit: 50,
        }),
      ))
        inFolder.push(item);
    } catch (error) {
      // A folder that is gone or closed to this administrator holds nothing to republish.
      if (!["not-found", "forbidden"].includes(error?.code)) throw error;
    }
  }
  for (const file of templates) {
    const result = (value) =>
      summary.items.push({ path: file.path, result: value });
    const shipped = parse(file.yaml)?.version;
    // The kind is checked below: only a story-template publication has a template.
    const found = inFolder.find(
      (d) => d.title === file.title && d.publicationId,
    );
    if (!found || typeof shipped !== "string") {
      result("absent");
      continue;
    }
    const state = await store.read(async (tx) => {
      const record = await tx.readModels.documents.getProjectionRecord({
        tenantId,
        id: found.id,
      });
      if (!record?.publicationId) return null;
      const publication = await tx.presentationTemplates.templatePublication(
        record.publicationId,
      );
      const template =
        publication && (await templateOf(tx, publication.revisionId));
      if (!template) return null;
      // DG-323: a copy delivered under the former key is the starter's too.
      const delivered = await starterStoryDesignDelivery(tx, {
        tenantId,
        file,
      });
      const lineage = await tx.starterDeliveries.templateLineage({
        tenantId,
        key: delivered?.key ?? file.path,
        revisionId: record.headRevisionId,
      });
      // Only a revision whose summary is the marker can be a republish; its version is read.
      const versions = new Map();
      for (const r of lineage.chain)
        if (r.summary.startsWith(republishSummary("").slice(0, -1)))
          versions.set(r.id, (await templateOf(tx, r.id))?.version);
      const headIsShipped =
        record.headRevisionId !== publication.revisionId &&
        (await tx.presentationTemplates.revisionText(record.headRevisionId))
          ?.text === file.yaml;
      const standing = starterTemplateState({
        delivery: lineage.delivery,
        chain: lineage.chain,
        documentId: record.id,
        publicationRevisionId: publication.revisionId,
        versions,
        shipped,
        headIsShipped,
        decided: lineage.decided,
      });
      return {
        record,
        publication,
        template,
        standing,
        openProposalId: lineage.openProposalId,
      };
    });
    if (!state || state.template.name !== file.title) {
      result("absent");
      continue;
    }
    if (compareVersions(shipped, state.template.version) !== 1) {
      result("current");
      continue;
    }
    const { record, standing } = state;
    if (standing === "edited") {
      result("edited");
      continue;
    }
    // The resumed draft is the head; a fresh republish saves the shipped text first.
    let revisionId = standing === "resumable" ? record.headRevisionId : null;
    try {
      if (!revisionId) {
        await content.save({
          actor,
          documentId: record.id,
          input: {
            expectedRevisionId: record.headRevisionId,
            yaml: file.yaml,
            schemaVersion: file.schemaVersion,
            summary: republishSummary(shipped),
            reviewBasePublicationId: record.publicationId,
          },
          ifMatch: aggregateEtag({
            tenantId,
            kind: "document",
            id: record.id,
            version: record.version,
          }),
          requestId: requestId(),
        });
        revisionId = (
          await store.read((tx) =>
            tx.readModels.documents.getProjectionRecord({
              tenantId,
              id: record.id,
            }),
          )
        ).headRevisionId;
      }
      const proposalId =
        (standing === "resumable" && state.openProposalId) ||
        (
          await review.submit({
            actor,
            input: {
              targetDocumentId: record.id,
              submittedDocumentId: record.id,
              submittedRevisionId: revisionId,
              expectedPublicationId: record.publicationId,
              summary: republishSummary(shipped),
            },
            requestId: requestId(),
            // DG-547: a packaged story design too; the package backfill that follows the
            // republish (starter-content-services.mjs) gives its package a version.
            serverRelease: true,
          })
        ).id;
      const current = await review.proposal({ actor, proposalId });
      await review.approve({
        actor,
        proposalId,
        input: {
          expectedPublicationId: record.publicationId,
          submittedRevisionId: revisionId,
          comment: "Approved by the starter content owner.",
        },
        ifMatch: current.etag,
        idempotencyKey: randomUUID(),
        requestId: requestId(),
        serverRelease: true,
      });
    } catch (error) {
      if (
        ["conflict", "precondition-failed", "stale-base"].includes(
          error?.code,
        ) ||
        error?.code === "template-version-refused"
      ) {
        result("concurrent");
        continue;
      }
      // The shipped draft stays the head; the next run resumes it (`resumable`).
      if (revisionId)
        logSafely(logger, {
          event: "starter-template-republish-incomplete",
          path: file.path,
          version: shipped,
          code: typeof error?.code === "string" ? error.code : "unknown",
        });
      throw error;
    }
    result("republished");
    logSafely(logger, {
      event: "starter-template-republished",
      path: file.path,
      version: shipped,
    });
  }
  return summary;
}

/**
 * DG-323: the shipped designs' release groups (`designs/<group>/*.yaml`, staged by
 * scripts/build-managed.mjs `starterDesignContent`), each with its kind, the manifest key that
 * names it and the Design area section it is seeded into, in seed order: the theme before the
 * document designs that name it.
 */
export const STARTER_DESIGN_GROUPS = Object.freeze([
  Object.freeze({
    group: "themes",
    kind: "theme",
    nameKey: "theme",
    slot: "design-themes",
  }),
  Object.freeze({
    group: "document-designs",
    kind: "document-design",
    nameKey: "design",
    slot: "design-documents",
  }),
]);
/** The design_defaults kinds the seed writes once, in order. */
export const STARTER_DEFAULT_KINDS = Object.freeze([
  "theme",
  "document-design",
  "story-template",
]);
export { DESIGN_DEFAULT_SEED_AUDIT_ACTION };
/**
 * DG-323: the shipped designs below `root/designs/`: `{ files, defaults }`, `files` the
 * manifests in seed order (`{ path, kind, slot, name, title, yaml }`, `name` null when the
 * manifest names none) and `defaults` the names `designs/defaults.yaml` makes the tenant's
 * first defaults (`{ theme?, "document-design"?, "story-template"? }`). A root without
 * designs (an older release, a test root) gives `{ files: [], defaults: {} }`.
 */
export async function readStarterDesigns(root) {
  const files = [];
  for (const { group, kind, slot } of STARTER_DESIGN_GROUPS)
    for (const path of await yamlFiles(
      join(root, "designs", group),
      root,
      false,
    )) {
      const yaml = await readFile(join(root, path), "utf8");
      const name = designNameOf(kind, yaml);
      let label = null;
      try {
        label = parse(yaml)?.label;
      } catch {
        // Invalid YAML: the create refuses it and the item is logged invalid.
      }
      files.push({
        path,
        kind,
        slot,
        name,
        title:
          typeof label === "string" && label.trim()
            ? label.trim()
            : (name ?? stripExtension(path.split("/").pop())),
        yaml,
      });
    }
  const defaults = {};
  if (files.length) {
    const text = await readFile(
      join(root, "designs/defaults.yaml"),
      "utf8",
    ).catch((error) => {
      if (error?.code === "ENOENT") return null;
      throw error;
    });
    let raw = null;
    try {
      raw = text === null ? null : parse(text);
    } catch {
      raw = null;
    }
    for (const kind of STARTER_DEFAULT_KINDS)
      if (typeof raw?.[kind] === "string" && DESIGN_NAME.test(raw[kind]))
        defaults[kind] = raw[kind];
  }
  return { files, defaults };
}

/**
 * DG-323: whether the release designs still need an administrator's seed: the release ships
 * designs and some default kind has no design_defaults row yet. One statement, inside the
 * delivery's first read (starter-content-services.mjs), so a non-administrator's check costs
 * no further read; once every default is there, a second statement asks whether the tenant's
 * DG-178 changes are folded yet (design_artwork_folds).
 */
export async function starterDesignsWaiting(tx, { tenantId, designs }) {
  if (!designs?.files?.length) return false;
  const kinds = await tx.designRecords.defaultKinds(tenantId);
  if (STARTER_DEFAULT_KINDS.some((kind) => !kinds.has(kind))) return true;
  // DG-323 deliverable B: the DG-178 fold (design-fold.mjs) also waits for an administrator,
  // and so does DG-328 F's layout fold of a document design with frozen layout rows.
  if (!(await tx.designChanges.fold({ tenantId }))) return true;
  return tx.designChanges.layoutFoldPending({
    tenantId,
    designIds: DOCUMENT_DESIGN_IDS,
  });
}

/**
 * DG-323: the ids of the live documents of the current design publications, by
 * `${kind}:${name}`, wherever they lie (the oldest document first when several carry a name: a
 * document design or theme name has one publishing document, a story design name may have more).
 */
async function publishedDesigns(tx) {
  // The cap counts every design publication read (the read returns one more than its limit),
  // before the current ones are kept, so a tenant past it is refused, never cut short.
  const all = await tx.designRecords.designPublications({
    limit: MAX_SEED_DESIGNS,
  });
  if (all.length > MAX_SEED_DESIGNS) throw new StoreError("capacity-exceeded");
  const rows = all.filter((row) => row.current);
  const texts = await tx.designRecords.revisionTexts(
    rows.map((row) => row.revisionId),
  );
  const out = new Map();
  for (const row of rows) {
    const name = designNameOf(row.kind, texts.get(row.revisionId) ?? "");
    const key = `${row.kind}:${name}`;
    if (!name) continue;
    if (out.has(key)) out.get(key).push(row.documentId);
    else out.set(key, [row.documentId]);
  }
  return out;
}
const MAX_SEED_DESIGNS = 2000;

/**
 * DG-323: seeds the release's designs (`readStarterDesigns`) as administrator `actor`, once:
 * the Design area is provisioned when missing (folder-services.mjs `ensureDesignArea`), each
 * shipped theme and document design whose kind has no default yet is created in its section
 * and published (submitted and approved by `actor`, like every starter); a name the tenant
 * already publishes is reused, and a draft an interrupted seed left in the section is
 * published instead of a second one created, but only while its text is exactly the shipped
 * file's (`resumableDesignDraft`; an edited one is logged `edited` and nothing is added), saved
 * again first when another administrator's revision is its head. Then,
 * unless `defaults` is false (the initial starter run's first call, `seedStarterContent`, which
 * publishes the designs before the templates group and calls again once the run is complete),
 * each default kind without a design_defaults row gets one: the shipped theme, the shipped default document design, and the published story
 * design `defaults["story-template"]` names. Only a design that lies where a default counts is
 * recorded (`insertFirstDefault`, DG-682): while the name is published nowhere, or only outside
 * the Design area (a person's design, or one the starter found there), the kind is `waiting` and
 * a later start's delivery tries again. A default an administrator chose, or any earlier row of the kind, is never
 * replaced. Returns `{ items: [{ path, result }], defaults: { [kind]: result },
 * themesPublished }`, `themesPublished` whether every shipped theme ends up published (a
 * shipped story design that names one is republished only then); a design that could not be
 * added is logged and does not stop the rest.
 */
export async function seedStarterDesigns({
  store,
  tenantId,
  directory,
  administratorEvidence,
  actor,
  designs,
  logger = () => {},
  clock = Date.now,
  shippedIcon = null,
  defaults: writeDefaults = true,
}) {
  const summary = { items: [], defaults: {}, themesPublished: true };
  if (!designs?.files?.length) return summary;
  const themesIn = (published) =>
    designs.files
      .filter((file) => file.kind === "theme")
      .every((file) => file.name && published.has(`theme:${file.name}`));
  const settings = { store, clock, tenantId };
  const c = createServiceContext({ ...settings, administratorEvidence });
  const administrators = createAdministratorAuthority({
    tenantId,
    groupEvidence: administratorEvidence,
  });
  const content = createContentServices({ ...settings, administratorEvidence });
  const review = createReviewServices({
    ...settings,
    administratorEvidence,
    shippedIcon,
  });
  const folders = createFolderServices({
    ...settings,
    directory,
    administratorEvidence,
  });
  const requestId = () => `starter-designs-${randomUUID()}`;
  const facts = await store.read(async (tx) => {
    await c.authenticate(tx, actor);
    return {
      kinds: await tx.designRecords.defaultKinds(tenantId),
      published: await publishedDesigns(tx),
    };
  });
  if (STARTER_DEFAULT_KINDS.every((kind) => facts.kinds.has(kind))) {
    summary.themesPublished = themesIn(facts.published);
    return summary;
  }
  const area = await folders.ensureDesignArea({
    actor,
    requestId: requestId(),
  });
  const documents = new Map(facts.published);
  for (const file of designs.files) {
    if (facts.kinds.has(file.kind)) continue;
    const key = `${file.kind}:${file.name}`;
    if (file.name && documents.has(key)) {
      summary.items.push({ path: file.path, result: "existing" });
      continue;
    }
    const folderId = area.children[file.slot]?.id;
    try {
      if (!file.name || !folderId) throw new StoreError("invalid-input");
      const drafts = await store.read(async (tx) => {
        await c.authenticate(tx, actor);
        return tx.designRecords.unpublishedIn({ folderId, kind: file.kind });
      });
      const { draft, edited } = resumableDesignDraft(drafts, file);
      if (edited) {
        summary.items.push({ path: file.path, result: "edited" });
        logSafely(logger, {
          event: "starter-design-not-added",
          path: file.path,
          result: "edited",
          code: null,
        });
        continue;
      }
      const doc = draft
        ? { id: draft.documentId, headRevisionId: draft.headRevisionId }
        : (
            await content.createDesign({
              actor,
              folderId,
              kind: file.kind,
              title: file.title,
              manifest: file.yaml,
              requestId: requestId(),
            })
          ).value;
      const { waiting } = await approveStarter({
        store,
        review,
        actor,
        doc,
        requestId,
        text: file.yaml,
        ownDraft: () =>
          ownStarterDraft({
            store,
            content,
            tenantId,
            actor,
            doc,
            text: file.yaml,
            schemaVersion: "1",
            requestId,
          }),
      });
      if (waiting) {
        summary.items.push({ path: file.path, result: waiting });
        logSafely(logger, {
          event: "starter-design-not-added",
          path: file.path,
          result: waiting,
          code: null,
        });
        continue;
      }
      documents.set(key, [doc.id]);
      summary.items.push({ path: file.path, result: "published" });
    } catch (error) {
      const result =
        error?.code === "invalid-content" || error?.code === "invalid-input"
          ? "invalid"
          : "failed";
      if (
        result === "failed" &&
        !["conflict", "precondition-failed", "forbidden"].includes(error?.code)
      )
        throw error;
      summary.items.push({ path: file.path, result });
      logSafely(logger, {
        event: "starter-design-not-added",
        path: file.path,
        result,
        code: error?.code ?? null,
      });
    }
  }
  summary.themesPublished = themesIn(documents);
  for (const kind of STARTER_DEFAULT_KINDS) {
    if (!writeDefaults) break;
    if (facts.kinds.has(kind)) continue;
    const name = designs.defaults?.[kind];
    const documentIds = name ? documents.get(`${kind}:${name}`) : undefined;
    if (!documentIds) {
      summary.defaults[kind] = "waiting";
      continue;
    }
    const id = requestId();
    const audit = commandAudit(actor, DESIGN_DEFAULT_SEED_AUDIT_ACTION, id);
    const written = await store.transaction(async (tx) => {
      const state = await c.authenticate(tx, actor);
      if (!(await administrators.evidence(tx, { actor, now: state.now })))
        throw new StoreError("forbidden");
      const documentId = await tx.designRecords.insertFirstDefault({
        tenantId,
        kind,
        documentIds,
        actorId: actor.id,
        requestId: id,
      });
      if (!documentId)
        return (await tx.designRecords.defaultKinds(tenantId)).has(kind)
          ? "existing"
          : "waiting";
      await tx.audit.append({
        ...audit,
        resourceId: tenantId,
        details: { kind, documentId, name },
      });
      return "recorded";
    });
    summary.defaults[kind] = written;
  }
  logSafely(logger, {
    event: "starter-designs-seeded",
    items: summary.items,
    defaults: summary.defaults,
  });
  return summary;
}

/**
 * DG-323: the unpublished draft of the shipped design `file` an interrupted seed left in its
 * section (`drafts`, oldest first, `{ documentId, headRevisionId, text }`): `{ draft }` for the
 * first whose text is exactly the shipped file's, `{ edited: true }` when only drafts carrying
 * its name with other text are there (someone edited it: it is never published for them), and
 * `{}` when none carries its name (the seed creates the design).
 */
export function resumableDesignDraft(drafts, file) {
  const named = (drafts ?? []).filter(
    (d) => designNameOf(file.kind, d.text) === file.name,
  );
  const draft = named.find((d) => d.text === file.yaml);
  if (draft) return { draft };
  return named.length ? { edited: true } : {};
}
