import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { aggregateEtag } from "./preconditions.mjs";
import { StoreError } from "./store-errors.mjs";

/**
 * DG-263: the starter projects (the Atlas project), the starter content group `projects`.
 * `scripts/build-managed.mjs` stages each one as `starter-content/projects/<slug>/`:
 * `project.yaml` (the project's RS-23 contract §1 keys `name`, `slug`, `type`, `stage`,
 * `summary`, `links`, `tags`), `about.md`, `releases.md` (front matter `kind: release-notes`,
 * written from the release notes), `logo.<png|jpg|jpeg|webp|svg>` and, when the source has
 * pictures, `gallery/<picture>`. A staged project without `project.yaml` is not read; no
 * gallery folder means no gallery.
 *
 * `seedStarterProject` creates one in Public › Projects through the real services, acting as
 * the seeding administrator: the project folder and file (`createProject`), in that folder
 * the about and releases documents, the logo and gallery as Image documents (uploaded onto
 * the about document and promoted through the image asset services, as a person does). The
 * file then names them with its links and tags (`setProject`) and moves to its stage
 * (`setProjectStage`, before it is published, so the move publishes nothing). Every part is
 * then published through the person's own approval and the file last, so its first
 * publication is the finished project. Idempotent by Public slug and, inside the project folder, by title: a
 * published project with the slug is never changed; an unpublished one (an earlier run
 * died in between) is finished.
 */

/** The item key (`starter_deliveries.item_key`, migration 052) of a starter project. */
export const projectItemKey = (dir) => `projects/${dir}/project.yaml`;

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9 ._-]*$/;
const PICTURE_TYPES = Object.freeze({
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
});
/** `{ fileName, declaredType, path }` of a picture file name, or null. */
function picture(name, base) {
  if (!SEGMENT.test(name)) return null;
  const declaredType = PICTURE_TYPES[name.split(".").pop().toLowerCase()];
  return declaredType
    ? { fileName: name, declaredType, path: join(base, name) }
    : null;
}
/** A picture's title from its file stem: hyphens to spaces, first letter upper-case. */
export function pictureTitle(fileName) {
  const words = fileName
    .replace(/\.[^.]*$/, "")
    .replace(/[-_]+/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
const filesIn = async (dir) =>
  (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) =>
    e.isFile(),
  );
const textOrNull = (path) => readFile(path, "utf8").catch(() => null);

/**
 * The starter projects under `root/projects/`, each a starter item of the group `projects`:
 * `{ path, group, kind: "project", yaml, title, schemaVersion, wsRefs: [], project }`, where
 * `project` is `{ raw, about, releases, logo, gallery }` (texts, or null when absent; the
 * pictures as `{ fileName, declaredType, path }`, read when the seed uploads them).
 */
export async function readStarterProjects(root) {
  const base = join(root, "projects");
  const out = [];
  const dirs = (await readdir(base, { withFileTypes: true }).catch(() => []))
    .filter((e) => e.isDirectory() && SEGMENT.test(e.name))
    .map((e) => e.name)
    .sort();
  for (const dir of dirs) {
    const folder = join(base, dir);
    const yaml = await textOrNull(join(folder, "project.yaml"));
    if (yaml === null) continue;
    let raw = null;
    try {
      raw = parse(yaml);
    } catch {
      // Invalid YAML: the create refuses it and the item is logged invalid.
    }
    const logo =
      (await filesIn(folder))
        .filter((e) => /^logo\.[^.]+$/.test(e.name))
        .map((e) => picture(e.name, folder))
        .find(Boolean) ?? null;
    const gallery = (await filesIn(join(folder, "gallery")))
      .map((e) => picture(e.name, join(folder, "gallery")))
      .filter(Boolean)
      .sort((a, b) => a.fileName.localeCompare(b.fileName));
    out.push({
      path: projectItemKey(dir),
      group: "projects",
      kind: "project",
      yaml,
      title:
        (typeof raw?.name === "string" && raw.name.trim()) ||
        (typeof raw?.slug === "string" && raw.slug) ||
        dir,
      schemaVersion: "1",
      wsRefs: [],
      project: {
        raw: raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {},
        about: await textOrNull(join(folder, "about.md")),
        releases: await textOrNull(join(folder, "releases.md")),
        logo,
        gallery,
      },
    });
  }
  return out;
}

/** The project file keys a starter project sets after its create (contract §4 setProject). */
const SET_KEYS = Object.freeze(["links", "tags", "attributes"]);

async function* pages(list) {
  let position = null;
  do {
    const page = await list(position);
    yield* page.items;
    position = page.exhausted ? null : page.nextPosition;
  } while (position !== null);
}

/** The Public project with `slug` the actor sees (its card), or null. */
async function publicProject(projects, actor, slug) {
  for await (const card of pages((position) =>
    projects.listProjects({
      actor,
      filters: { scope: "all", archived: true },
      position,
      limit: 100,
    }),
  ))
    if (!card.draft && card.slug === slug) return card;
  return null;
}

/**
 * Seeds `file` (a `readStarterProjects` item) into the Public projects folder
 * `projectsFolderId` as `actor`. `services`: `{ tenantId, projects, content, review,
 * reads, assets, images }` (project, content, review, read, asset and image asset
 * services), `approve(doc, text)` publishes a document's head through the person's approval
 * (`text`: the part's shipped text, if it has one; answers `{ publicationId }` or
 * `{ waiting }`), `found(documentId)` (optional) names an unfinished
 * project an earlier attempt created, `onCreated(documentId)` (optional) is told the new
 * project before anything else is written into it, `pause()` (optional) is asked before
 * the first write. Returns `{ result, documentId }`: `existing` (a published project with
 * the slug; nothing changed), `published`, `invalid` (the file or one of its parts was
 * refused), `edited` or `decided` (a Markdown part waits, see `approveStarter`: this seed
 * publishes nothing more, and the project file it has finished stays unpublished until a
 * person publishes the part and a later start, or the Public catch-up, publishes it), or `paused`.
 */
export async function seedStarterProject({
  actor,
  file,
  projectsFolderId,
  services,
  approve,
  found = null,
  onCreated = null,
  pause = null,
}) {
  const { tenantId, projects, content, reads, assets, images } = services;
  const requestId = () => `starter-project-${randomUUID()}`;
  const { raw } = file.project;
  if (typeof raw.slug !== "string") return { result: "invalid" };
  let card = await publicProject(projects, actor, raw.slug);
  if (card?.publicationId)
    return { result: "existing", documentId: card.documentId };
  if (!card && found) {
    const resumed = await projects
      .getProject({ actor, documentId: found })
      .catch((error) => {
        if (error?.code === "not-found") return null;
        throw error;
      });
    if (resumed && !resumed.value.document.deletedAt)
      card = {
        documentId: found,
        folderId: resumed.value.document.folderId,
      };
  }
  if (pause && (await pause())) return { result: "paused" };
  const refused = (error) =>
    ["invalid-content", "invalid-input", "invalid-upload"].includes(
      error?.code,
    );
  try {
    if (!card) {
      const created = await projects.createProject({
        actor,
        input: {
          parentFolderId: projectsFolderId,
          name: raw.name,
          slug: raw.slug,
          type: raw.type,
          ...(typeof raw.summary === "string" ? { summary: raw.summary } : {}),
        },
        requestId: requestId(),
      });
      card = {
        documentId: created.value.document.id,
        folderId: created.value.folder.id,
      };
      await onCreated?.(card.documentId);
    }
    const { documentId, folderId } = card;
    const name = typeof raw.name === "string" ? raw.name : file.title;
    // The documents already in the project folder, by title.
    const inFolder = [];
    for await (const item of pages((position) =>
      reads.scan({
        actor,
        collection: "documents",
        filters: { visibility: "shared", folderId },
        position,
        limit: 50,
      }),
    ))
      inFolder.push(item);
    const byTitle = (title) =>
      inFolder.find((d) => d.title === title && d.id !== documentId) ?? null;
    const head = (id) => reads.authoringDocument({ actor, documentId: id });
    const etagOf = (d) =>
      aggregateEtag({
        tenantId,
        kind: "document",
        id: d.id,
        version: String(d.version),
      });
    /** The Markdown document `title` in the project folder, created from `text`. */
    const markdown = async (title, text) => {
      const existing = byTitle(title);
      if (existing) return existing;
      const made = await content.create({
        actor,
        input: {
          folderId,
          title,
          kind: "doc",
          yaml: text,
          schemaVersion: "1",
          dependencySelections: [],
        },
        requestId: requestId(),
      });
      inFolder.push(made.value);
      return made.value;
    };
    const about =
      file.project.about === null
        ? null
        : await markdown(`About ${name}`, file.project.about);
    const releases =
      file.project.releases === null
        ? null
        : await markdown(`${name} releases`, file.project.releases);
    /** The Image document `title` from the picture's bytes, uploaded onto `about`. */
    const image = async (title, pic) => {
      const existing = byTitle(title);
      if (existing) return existing;
      if (!about) throw new StoreError("invalid-input");
      const source = await head(about.id);
      const staged = await assets.upload({
        actor,
        documentId: source.id,
        expectedRevisionId: source.headRevisionId,
        declaredType: pic.declaredType,
        bytes: new Uint8Array(await readFile(pic.path)),
        ifMatch: etagOf(source),
        requestId: requestId(),
        fileName: pic.fileName,
      });
      const made = await images.promote({
        actor,
        documentId: source.id,
        input: {
          assetId: staged.value.id,
          folderId,
          title,
          alt: title,
        },
        idempotencyKey: randomUUID(),
        requestId: requestId(),
      });
      inFolder.push(made.value);
      return made.value;
    };
    const logo = file.project.logo
      ? await image(`${name} logo`, file.project.logo)
      : null;
    const gallery = [];
    for (const pic of file.project.gallery)
      gallery.push(await image(pictureTitle(pic.fileName), pic));
    // The file is finished before anything is published, so a project the Public
    // catch-up publishes during a part's wait is the whole project. It names its parts as
    // drafts until then; its own approval comes last and pins their publications.
    const patch = {};
    for (const key of SET_KEYS)
      if (raw[key] !== undefined) patch[key] = raw[key];
    if (about) patch.about = `ws/${about.id}`;
    if (releases) patch.releases = `ws/${releases.id}`;
    if (logo) patch.image = `ws/${logo.id}`;
    if (gallery.length) patch.gallery = gallery.map((g) => `ws/${g.id}`);
    let project = await projects.setProject({
      actor,
      documentId,
      input: patch,
      ifMatch: (await projects.getProject({ actor, documentId })).etag,
      requestId: requestId(),
    });
    if (
      typeof raw.stage === "string" &&
      raw.stage !== project.value.project.stage
    )
      project = await projects.setProjectStage({
        actor,
        documentId,
        input: { stage: raw.stage },
        ifMatch: project.etag,
        requestId: requestId(),
      });
    const shipped = new Map([
      [about?.id, file.project.about],
      [releases?.id, file.project.releases],
    ]);
    for (const part of [about, releases, logo, ...gallery].filter(Boolean)) {
      const current = await head(part.id);
      if (current.publicationId) continue;
      const { waiting } = await approve(current, shipped.get(part.id));
      if (waiting) return { result: waiting, documentId };
    }
    await approve(await head(documentId));
    return { result: "published", documentId };
  } catch (error) {
    if (refused(error))
      return { result: "invalid", documentId: card?.documentId };
    throw error;
  }
}
