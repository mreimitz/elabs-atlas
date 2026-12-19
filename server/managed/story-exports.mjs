import { createHash, randomUUID } from "node:crypto";
import { logSafely } from "./http.mjs";
import { STORY_ID } from "./story-envelope.mjs";
import { documentPlacedAssets } from "./story-placed-assets.mjs";
import { StoreError } from "./store-errors.mjs";
import {
  DEFAULT_PNG_WIDTH,
  DEFAULT_RENDER_DEADLINE_MS,
  MAX_PNG_WIDTH,
  MAX_RENDER_PAGES,
  MIN_PNG_WIDTH,
  RenderJobError,
  checkedDiagnostics,
  createRequesterReader,
  planRenderPages,
  renderReadError,
  renderReadScope,
  renderSetupError,
} from "./render-jobs.mjs";
import {
  roleTypefaces,
  typefaceFaces,
  typefaceHashes,
} from "../../src/spec/theme-typefaces.mjs";

/**
 * DG-226 milestones 3 and 5: a story's PDF and its scene thumbnails, drawn by the private render
 * service (render-service-client.mjs) from the hosted print page, which reads AS THE PERSON WHO
 * ASKED through a render grant (render-grant.mjs). Nothing here reads content directly: the
 * manifest is read as the requester through the same manifest service the reader's route calls,
 * the pages are planned from it (`planRenderPages`, the print page's own plan), and the service's
 * answer is checked against that plan page by page.
 *
 * - `chart({ actor, documentId, revisionId | publicationId, width, theme })` →
 *   `{ png, width, height }` (DG-560): one chart from its own page (`chartPicturePageUrl`), under
 *   a grant that reads exactly that version; chart-render-images.mjs keeps and links it.
 * - `diagram({ actor, documentId, revisionId, width, theme })` → `{ png, width, height }`
 *   (DG-343): one diagram as the app draws it, from its own page (`diagramPicturePageUrl`), the
 *   same way; diagram-render-images.mjs keeps and links it.
 * - `designPicture({ actor, draftId, designId, sampleId, theme, kind, width?, signal? })` →
 *   PNG pages or a PDF (DG-552): one sample of a design draft drawn in that draft
 *   (`designPicturePageUrl`), for someone who may write the draft; see the method.
 * - `pdf({ actor, storyId, requestId, signal, route?, revisionId? })` →
 *   `{ pdf, pageCount, filename, record }` (owner decision 2026-11-20: any route, in the version
 *   the person is viewing): the route `route` names (a story id; the print page's `&route=`),
 *   else the default route, of the story's current publication (`publication-live`, the print
 *   page's view), or with `revisionId` of the story's head draft (`revision-live`, the print
 *   page's `&draft`), read as the head read reads it (the story's authors only, anyone else
 *   `not-found`). The head must still be `revisionId`, else 409 `conflict` (the draft moved:
 *   reload and export again); the job runs under a revision grant sealing it. A route the
 *   manifest does not list is 422 `unknown-route`, before any job. DG-64: once drawn, the
 *   manifest is read again as the person (a draft's pinned to the revision drawn, so an autosave
 *   while drawing changes nothing): a story they can no longer read is `not-found`, and a plan
 *   that no longer draws the same parts (root, publication, and per page its scene, kind,
 *   status and ids: a drawn part's access changed or the publication was replaced) is 409
 *   `export-parts-changed`, with no record and no file; the record's own transaction decides each
 *   drawn part's access once more (DG-440), so a change committed after this reread is refused
 *   the same way. One page per planned page, after the
 *   export record (`records.recordStoryPdf`, naming the route's id and, for a draft, the
 *   revision) is written. No record, no file. A personal API key is `not-found` (browser
 *   sessions only).
 * - `thumbnail({ actor, storyId, scene, width })` → `{ png, kind, width, height }`: one
 *   scene's page; a scene the requester may not read is its placeholder page. An unknown scene
 *   key (or a section's key off the route) is `not-found`. A scene off the default route
 *   (another route's, a detail scene, an off-route section's member, a scene on no route) is
 *   drawn alone by its own job (`&scene=` on the print page), kept under a key of that one page
 *   that the route's order never changes; its sheet takes its own slide's canvas ratio (16:9 for
 *   a native or placeholder page) where a route page takes the route's first slide's. A story
 *   without exactly one default route (a draft with none or several) has every scene drawn
 *   alone this way. A scene
 *   on the default route is one page of one PNG job that draws the whole route; its pages are
 *   kept for `cacheTtlMs` under a key that holds the requester and everything the requester's
 *   own manifest granted (story revision and publication, every read scope id, every page's key,
 *   kind and status) and the width, snapped up to `THUMBNAIL_WIDTHS`. The manifest is read before every lookup, so a person who
 *   may no longer read the story is 404 and never served a kept image. Concurrent misses share
 *   one job. With `revisionId` (owner decision 2026-11-07: the draft and any older revision, so
 *   the slide sorter, history and compare show the version they list) the route is that story
 *   revision's (view `revision-live`, the print page's `&draft`), read as the requester exactly
 *   as the revision read reads it (history.read and authoring of the story, story-resolution.mjs
 *   `revisionId`); a revision the requester may not read is `not-found` like an unknown story.
 *   Its job runs under a revision grant (render-grant.mjs `rev`) that can draw that revision
 *   only, and its pages are kept under a key that also holds the revision, apart from the
 *   publication's.
 *
 * - `measure({ actor, storyId, view, width })` → `{ manifest, plan, diagnostics, cache }`
 *   (DG-227 story (verb render)): the measured stage (L-201..L-203, checked by `checkedDiagnostics`) of
 *   the default route's slide pages as the requester reads them, `view` `publication-live` (the
 *   print page's default) or `revision-live` (the story's head, the print page's `&draft`: the
 *   server answers it to the story's authors only, anyone else `not-found`). A personal API key
 *   may ask (MCP acts as the key's person; the grant names that credential and rechecks it on
 *   every read). A route of more than `MAX_RENDER_PAGES` pages is `too-many-pages` before any
 *   job. Results are kept like thumbnails, under the same requester-and-grant key plus the view,
 *   kind and width, so a repeated call is a hit and concurrent misses share one job; an MCP
 *   call answered `timed-out` leaves its job running, and the next call joins it or hits.
 *
 * DG-575: the charts and diagrams placed on the drawn slides are resolved as the requester before
 * every job and every lookup (`manifest.placedAssets`, story-placed-assets.mjs over `references`),
 * so the grant holds exactly those this person may read, and each kept render's key holds what
 * each of them resolved to, "restricted" included. They are resolved again once drawn: a PDF
 * whose placed assets changed while drawing is `export-parts-changed`; a thumbnail, image or
 * measure render is answered once but neither kept nor linked.
 *
 * Without render grants or the service client every call is 503 `render-unavailable`, reason
 * `not-configured`, not retryable (DG-382).
 * Errors are `RenderJobError`; the routes (routes/story-exports.mjs) map them.
 */

/** The view the print page reads (src/story-player/print/: no view, the manifest default). */
export const STORY_PRINT_VIEW = "publication-live";
export const THUMBNAIL_MIN_WIDTH = 320;
export const THUMBNAIL_MAX_WIDTH = 960;
export const THUMBNAIL_DEFAULT_WIDTH = 480;
/**
 * The widths a thumbnail is drawn at. A requested width snaps up to the next one before the
 * cache key and the job, so one reader cannot keep the shared render service busy by asking
 * for every width from 320 to 960.
 */
export const THUMBNAIL_WIDTHS = Object.freeze([320, 480, 640, 960]);
export const THUMBNAIL_CACHE_TTL_MS = 5 * 60_000;
/** Kept route renders; each is at most 30 PNGs of at most 960 pixels wide. */
export const THUMBNAIL_CACHE_ENTRIES = 32;
export const THUMBNAIL_CACHE_BYTES = 64 * 1024 * 1024;
/**
 * DG-465 (owner deck report 2026-11-29): story (verb render) image links are answered from
 * renders linked apart from the kept renders above, so thumbnails and other renders filling the
 * kept places no longer drop a render a link still points at, and a link minted on a kept render
 * (a cache hit) lives its own `cacheTtlMs` instead of the rest of that render's. The linked
 * renders share their pages with the kept ones and are bounded the same way (by default
 * `THUMBNAIL_CACHE_ENTRIES` renders and `THUMBNAIL_CACHE_BYTES`), and one person holds at most
 * `LINKED_RENDERS_PER_PERSON` of them, so one person's renders cannot drop everyone else's
 * links; their oldest goes first.
 */
export const LINKED_RENDERS_PER_PERSON = 8;
/**
 * DG-226 F2 (docs/findings/2026-11-23-render-grant-security-review.md): the render service runs
 * only a few jobs at once (two by default) and answers `busy` beyond them, so one person runs at
 * most this many jobs at a time, whatever asks for them (the PDF, a thumbnail, story (verb
 * render)). Their next jobs wait for that slot in the order asked, at most
 * `RENDER_JOBS_WAITING_PER_PERSON` of them; one more is 429 `capacity-exceeded` (retryable).
 * The slot is taken before the grant is minted, so a waiting job's grant does not age. A job that
 * shares another's run (one kept route) takes no slot of its own.
 */
export const RENDER_JOBS_PER_PERSON = 1;
export const RENDER_JOBS_WAITING_PER_PERSON = 4;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A runtime scene key (render-jobs.mjs `SCENE_KEY`): URL-safe as it stands. */
const SCENE_KEY = /^[a-z][a-z0-9-]{0,63}(?:\/[a-z][a-z0-9-]{0,63}){0,8}$/;

/**
 * The print page the service loads: a story's default route, with `route` that route
 * (`&route=<id>`, before `&print-pdf` as the client writes it), or with `scene` that one scene's
 * page only (`&scene=<key>`, an off-route scene's thumbnail; src/routes/use-hash.ts). A `scene`
 * that is not a runtime scene key, or a `route` that is not a story id, throws, so nothing can
 * add a part (`&`) or a fragment (`#`).
 */
export const storyPrintPageUrl = (
  storyId,
  { draft = false, scene, route } = {},
) => {
  if (
    scene !== undefined &&
    (typeof scene !== "string" || !SCENE_KEY.test(scene))
  )
    throw new TypeError("A print page scene is a runtime scene key.");
  if (
    route !== undefined &&
    (typeof route !== "string" || !STORY_ID.test(route))
  )
    throw new TypeError("A print page route is a story id.");
  return `/#story/${storyId}${
    route === undefined ? "" : `&route=${route}`
  }&print-pdf&render${draft ? "&draft" : ""}${
    scene === undefined ? "" : `&scene=${scene}`
  }`;
};
/** The views `measure` draws: the print page's default and, with `&draft`, the story's head. */
export const MEASURE_VIEWS = Object.freeze([
  "publication-live",
  "revision-live",
]);
/** The view a revision thumbnail reads: the print page's `&draft` (render-grant.mjs pins it). */
export const STORY_REVISION_VIEW = "revision-live";

/** DG-382: no render path was composed; retrying never cures it. */
const unavailable = () => renderSetupError("not-configured");
const notFound = () => new RenderJobError("not-found", 404);
/** The draft asked for is no longer the story's head (createStoryPdf `revisionId`). */
const headMoved = () => new RenderJobError("revision-changed", 409);
/** A lowercase canonical UUID (a route's `revisionId`). */
const CANONICAL_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const mismatch = () => new RenderJobError("render-failed", 500);

/**
 * What a story PDF's record names of its plan: the manifest's root and publication, and per
 * page its scene, kind, status and the ids it drew. Two plans with the same value drew the same.
 */
const drawnParts = (manifest, plan) =>
  JSON.stringify([
    manifest?.revisionId ?? null,
    manifest?.publicationId ?? null,
    plan.map((page) => [
      page.key,
      page.page,
      page.status ?? null,
      page.entry?.documentId ?? null,
      page.entry?.revisionId ?? null,
      page.entry?.publicationId ?? null,
    ]),
    // DG-575: what the slides place, each asset's resolved ids and state.
    manifest?.placedAssets?.fingerprint ?? null,
  ]);

/** A chart picture's widths in px: the sheet's own (src/chart/chart-sheet-model.mjs SHEET_WIDTHS). */
export const CHART_PICTURE_WIDTHS = Object.freeze({
  full: 960,
  column: 620,
  phone: 390,
});
/** The colour schemes a chart's picture is drawn in. */
export const CHART_PICTURE_THEMES = Object.freeze(["light", "dark"]);
/** A chart's one page, as `checkedPages` compares it. */
const CHART_PLAN = Object.freeze([
  Object.freeze({ key: "chart", page: "slide" }),
]);

/** The page the render service draws one chart from (src/managed/charts/chart-picture-route.tsx). */
export function chartPicturePageUrl(
  documentId,
  { revisionId, publicationId, width, theme },
) {
  const version =
    revisionId === undefined
      ? `publication=${publicationId}`
      : `revision=${revisionId}`;
  return `/#chart/${documentId}&${version}&width=${width}&theme=${theme}`;
}

/** A diagram's one page, as `checkedPages` compares it. */
const DIAGRAM_PLAN = Object.freeze([
  Object.freeze({ key: "diagram", page: "slide" }),
]);

/**
 * DG-343: the page the render service draws one diagram from, as the app draws it
 * (src/managed/figures/diagram-picture-route.tsx). Only a revision; the same widths and themes as
 * a chart's picture.
 */
export function diagramPicturePageUrl(
  documentId,
  { revisionId, width, theme },
) {
  return `/#diagram-picture/${documentId}&revision=${revisionId}&width=${width}&theme=${theme}`;
}

/** The two kinds `onePicture` draws. */
const CHART_PICTURE = Object.freeze({
  event: "chart-render",
  plan: CHART_PLAN,
  pageUrl: chartPicturePageUrl,
  publications: true,
});
const DIAGRAM_PICTURE = Object.freeze({
  event: "diagram-render",
  plan: DIAGRAM_PLAN,
  pageUrl: diagramPicturePageUrl,
  publications: false,
});

/** DG-542: a whiteboard export's PNG, as `checkedPages` compares it (board-export-route.tsx). */
const BOARD_PLAN = Object.freeze([
  Object.freeze({ key: "board", page: "slide" }),
]);

/** DG-552: the colour schemes a design draft's sample is drawn in. */
export const DESIGN_PICTURE_THEMES = Object.freeze(["light", "dark"]);

/**
 * DG-552: the page the render service draws one sample from as a design draft would show it
 * (src/reviews/design-picture-route.tsx): the draft, the design of it, the sample and the scheme.
 */
export function designPicturePageUrl({ draftId, designId, sampleId, theme }) {
  return `/#design-picture/${draftId}&design=${designId}&sample=${sampleId}&theme=${theme}`;
}

/**
 * The grant's artwork of one effective theme: its pictures' unique hashes, and a fingerprint of
 * its authored mapping, which the pixel cache also needs. Null entries matter: retirement
 * suppresses a catalog fallback for that slug.
 */
function artworkOf(theme) {
  const artwork = theme?.artwork ?? {};
  const mapping = Object.keys(artwork)
    .sort()
    .map((slug) => {
      const image = artwork[slug]?.image;
      return [
        slug,
        typeof image === "string" && /^sha256:[a-f0-9]{64}$/.test(image)
          ? image.slice(7)
          : null,
      ];
    });
  const hashes = mapping.flatMap(([, hash]) => (hash ? [hash] : []));
  return {
    themeArtwork: [...new Set(hashes)].sort(),
    themeArtworkFingerprint: createHash("sha256")
      .update(JSON.stringify(mapping))
      .digest("hex"),
  };
}

/**
 * DG-549 part 2: the font files `theme` draws (`themeFonts`, the grant's hashes) and, when it has
 * any, a fingerprint of which role draws which face from which file (`themeTypefaceFingerprint`):
 * the same files under swapped roles draw other pixels, so the pixel cache keys on the mapping.
 */
function typefacesOf(theme) {
  const themeFonts = typefaceHashes(theme?.typefaces);
  if (!themeFonts.length) return { themeFonts };
  const faces = typefaceFaces(theme.typefaces)
    .map((face) => [face.name, face.hash, face.weight, face.style])
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {
    themeFonts,
    themeTypefaceFingerprint: createHash("sha256")
      .update(JSON.stringify([roleTypefaces(theme), faces]))
      .digest("hex"),
  };
}

/** DG-552: the kinds a draft's sample is drawn as, and its most pages (design-picture-route.tsx). */
export const DESIGN_PICTURE_KINDS = Object.freeze(["png", "pdf"]);
export const DESIGN_PICTURE_PAGES = 30;
/** A diagram sample's one page. */
const FIGURE_PLAN = Object.freeze([
  Object.freeze({ key: "figure", page: "slide" }),
]);

/** The service's page kind for a planned page. */
const SERVICE_KIND = Object.freeze({
  slide: "slide",
  native: "static-fallback",
  placeholder: "placeholder",
});

/** A download name from the story title: ASCII letters, digits and dashes, or `story`. */
export function storyPdfFilename(title) {
  const slug = (typeof title === "string" ? title : "")
    .normalize("NFKD")
    .replace(/[^\x20-\x7e]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return `${slug || "story"}.pdf`;
}

export function createStoryExports({
  manifests,
  references,
  presentationContracts,
  draftPreviews,
  renderGrants,
  renderService,
  records,
  logger,
  clock = Date.now,
  deadlineMs = DEFAULT_RENDER_DEADLINE_MS,
  cacheTtlMs = THUMBNAIL_CACHE_TTL_MS,
  cacheEntries = THUMBNAIL_CACHE_ENTRIES,
  cacheBytes = THUMBNAIL_CACHE_BYTES,
  linkEntries = cacheEntries,
  linkBytes = cacheBytes,
  linksPerPerson = LINKED_RENDERS_PER_PERSON,
  jobsPerPerson = RENDER_JOBS_PER_PERSON,
  waitingPerPerson = RENDER_JOBS_WAITING_PER_PERSON,
} = {}) {
  if (typeof manifests?.manifest !== "function")
    throw new Error("Story exports require the story manifest service.");
  const configured =
    typeof renderGrants?.mint === "function" &&
    typeof renderGrants?.end === "function" &&
    typeof renderGrants?.origin === "string" &&
    typeof renderService?.run === "function";
  const log = (entry) => logSafely(logger ?? (() => {}), entry);
  const stats = { hits: 0, misses: 0 };
  /** key → { pages, bytes, expiresAt } in least-recently-used order. */
  const kept = new Map();
  let keptBytes = 0;
  /**
   * key → { pages, bytes, expiresAt, person } of story (verb render) image links (DG-465), least
   * recently linked first. `pages` is the kept render's own array, not a copy.
   */
  const linked = new Map();
  let linkedBytes = 0;
  /** key → Promise of pages, while a job runs. */
  const running = new Map();
  /** key → { diagnostics, expiresAt } of measure jobs, least recently used first. */
  const measured = new Map();
  /** key → Promise of diagnostics, while a measure job runs. */
  const measuring = new Map();
  /** person id → { running, waiting: [{ start, cancel }] }, while they have a job (F2). */
  const people = new Map();

  /**
   * One of the person's job slots (`RENDER_JOBS_PER_PERSON`), waiting in turn for it; resolves to
   * its release. A full queue is 429 `capacity-exceeded`; an aborted wait `render-cancelled`.
   */
  function personSlot(actor, signal) {
    const id = actor?.id;
    if (typeof id !== "string" || id === "")
      throw new RenderJobError("invalid-request", 400);
    let entry = people.get(id);
    if (!entry) people.set(id, (entry = { running: 0, waiting: [] }));
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      // Hand the slot to the next waiting job, else give it back.
      const next = entry.waiting.shift();
      if (next) return next.start();
      entry.running -= 1;
      if (entry.running === 0) people.delete(id);
    };
    if (entry.running < jobsPerPerson) {
      entry.running += 1;
      return Promise.resolve(release);
    }
    if (entry.waiting.length >= waitingPerPerson)
      throw new RenderJobError("capacity-exceeded", 429, { retryable: true });
    if (signal?.aborted)
      throw new RenderJobError("render-cancelled", 503, {
        reason: "cancelled",
      });
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        const at = entry.waiting.indexOf(waiter);
        if (at !== -1) entry.waiting.splice(at, 1);
        reject(
          new RenderJobError("render-cancelled", 503, { reason: "cancelled" }),
        );
      };
      const waiter = {
        start() {
          signal?.removeEventListener("abort", onAbort);
          resolve(release);
        },
      };
      entry.waiting.push(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }

  function requireRender() {
    if (!configured) throw unavailable();
  }

  async function readPlan(
    actor,
    storyId,
    {
      view = STORY_PRINT_VIEW,
      apiKey = false,
      revisionId,
      routeOptional = false,
      route,
      head,
    } = {},
  ) {
    if (actor?.credential !== undefined && !apiKey) throw notFound();
    if (typeof storyId !== "string" || !UUID.test(storyId)) throw notFound();
    const reader = createRequesterReader({ requester: actor, manifests });
    let manifest;
    try {
      manifest = await reader.manifest({
        storyId: storyId.toLowerCase(),
        view,
        ...(revisionId === undefined ? {} : { revisionId }),
      });
    } catch (error) {
      throw renderReadError(error);
    }
    // The root is the revision asked for, or nothing is drawn.
    if (
      revisionId !== undefined &&
      String(manifest?.revisionId ?? "").toLowerCase() !== revisionId
    )
      throw notFound();
    // `head` (a draft's PDF): the head read must still be the revision the person is viewing.
    if (
      head !== undefined &&
      String(manifest?.revisionId ?? "").toLowerCase() !== head
    )
      throw headMoved();
    // Only artwork of the template publication this requester resolved enters the grant.
    // The grant needs unique hashes; the pixel cache also needs their authored mapping.
    if (
      manifest.template &&
      typeof presentationContracts?.contract === "function"
    ) {
      let answer;
      try {
        answer = await presentationContracts.contract({
          actor,
          template: manifest.template.name,
          version: manifest.template.version,
        });
      } catch (error) {
        throw renderReadError(error);
      }
      if (answer.publicationId !== manifest.template.publicationId)
        throw mismatch();
      manifest = {
        ...manifest,
        ...artworkOf(answer.theme?.effective),
        // DG-549 part 2: the font files the contract kept (the tenant holds them whole).
        ...typefacesOf(answer.theme?.effective),
      };
    }
    // `routeOptional` (thumbnails): a manifest without exactly one default route (a draft
    // with none or several) plans no route; each of its scenes is drawn alone.
    if (
      routeOptional &&
      (manifest?.routes ?? []).filter((route) => route?.default === true)
        .length !== 1
    )
      return { manifest, plan: [] };
    return {
      manifest,
      plan: planRenderPages(manifest, {
        scenes: null,
        ...(route === undefined ? {} : { route }),
      }),
    };
  }

  /**
   * DG-575: `manifest` with what the slides of `plan` place, resolved as the requester
   * (`placedAssets`), or as it is when they place nothing.
   */
  async function withPlacedAssets(actor, manifest, plan) {
    const reader = createRequesterReader({
      requester: actor,
      manifests,
      references,
    });
    let placedAssets;
    try {
      placedAssets = await reader.placedAssets(plan);
    } catch (error) {
      throw renderReadError(error);
    }
    return placedAssets ? { ...manifest, placedAssets } : manifest;
  }

  /**
   * Whether the placed assets still resolve for the requester as they did before the job, so its
   * render may be kept under a key that names them. A failed read is a no.
   */
  async function samePlacedAssets(actor, manifest, plan) {
    if (!manifest.placedAssets) return true;
    try {
      const now = await withPlacedAssets(actor, manifest, plan);
      return now.placedAssets.fingerprint === manifest.placedAssets.fingerprint;
    } catch {
      return false;
    }
  }

  /** One service job for `manifest`, under its own grant, ended when the answer is in. */
  async function runJob(job) {
    const release = await personSlot(job.actor, job.signal);
    try {
      return await drawJob(job);
    } finally {
      release();
    }
  }

  /** `pageUrl` (a chart's page, DG-560) instead of the story's print page. */
  async function drawJob({
    actor,
    manifest,
    kind,
    width,
    signal,
    view,
    revisionId,
    scene,
    route,
    pageUrl,
  }) {
    const jobId = randomUUID();
    const { grant } = renderGrants.mint({
      jobId,
      actor,
      manifest,
      deadlineMs,
      ...(revisionId === undefined ? {} : { revisionId }),
    });
    try {
      return await renderService.run(
        {
          jobId,
          kind,
          origin: renderGrants.origin,
          pageUrl:
            pageUrl ??
            storyPrintPageUrl(manifest.story, {
              draft: view === "revision-live",
              ...(scene === undefined ? {} : { scene }),
              ...(route === undefined ? {} : { route }),
            }),
          grant,
          ...(width ? { width } : {}),
          deadlineMs,
        },
        { signal },
      );
    } finally {
      renderGrants.end(jobId);
    }
  }

  function forget(key) {
    const entry = kept.get(key);
    if (!entry) return;
    kept.delete(key);
    keptBytes -= entry.bytes;
  }
  function keep(key, pages) {
    const bytes = pages.reduce((sum, page) => sum + page.png.length, 0);
    if (bytes > cacheBytes) return;
    forget(key);
    kept.set(key, { pages, bytes, expiresAt: clock() + cacheTtlMs });
    keptBytes += bytes;
    while (kept.size > cacheEntries || keptBytes > cacheBytes)
      forget(kept.keys().next().value);
  }
  function unlink(key) {
    const entry = linked.get(key);
    if (!entry) return;
    linked.delete(key);
    linkedBytes -= entry.bytes;
  }
  /**
   * Links `pages` (the person's route render under `key`) for `cacheTtlMs` from now, a cache
   * hit as much as a fresh draw; undefined when the render is too large to link. Drops the
   * expired links, then the person's oldest beyond `linksPerPerson`, then the oldest of anyone
   * while over the entry or byte bound.
   */
  function link(key, person, pages) {
    const bytes = pages.reduce((sum, page) => sum + page.png.length, 0);
    if (bytes > linkBytes) return undefined;
    unlink(key);
    const now = clock();
    const entry = { pages, bytes, expiresAt: now + cacheTtlMs, person };
    linked.set(key, entry);
    linkedBytes += bytes;
    let own = 0;
    for (const [other, item] of [...linked].reverse()) {
      if (item.expiresAt <= now) unlink(other);
      else if (item.person === person && ++own > linksPerPerson) unlink(other);
    }
    while (linked.size > linkEntries || linkedBytes > linkBytes)
      unlink(linked.keys().next().value);
    return entry;
  }
  /** The linked entry of `key` while it lives, or undefined. */
  function linkedEntry(key) {
    const entry = linked.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= clock()) {
      unlink(key);
      return undefined;
    }
    return entry;
  }
  /** The kept entry `{ pages, bytes, expiresAt }` of `key`, or undefined. */
  function lookup(key) {
    const entry = kept.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= clock()) {
      forget(key);
      return undefined;
    }
    kept.delete(key);
    kept.set(key, entry);
    return entry;
  }

  /**
   * A route's PNG pages at `width` from the kept renders, or from one PNG job that every
   * concurrent miss shares (one caller going away does not cut it). With `scene` the job's
   * print page draws that one scene only (an off-route thumbnail). `{ pages, hit, current }`:
   * not `current` when a placed asset changed while drawing (DG-575), and then not kept.
   */
  async function routePages({
    actor,
    manifest,
    plan,
    key,
    width,
    view,
    revisionId,
    scene,
  }) {
    const entry = lookup(key);
    if (entry) {
      stats.hits += 1;
      return { pages: entry.pages, hit: true, current: true };
    }
    stats.misses += 1;
    let pending = running.get(key);
    if (!pending) {
      pending = runJob({
        actor,
        manifest,
        kind: "png",
        width,
        view,
        revisionId,
        scene,
      })
        .then(async (result) => {
          const pages = checkedPages(result, plan);
          const current = await samePlacedAssets(actor, manifest, plan);
          if (current) keep(key, pages);
          return { pages, current };
        })
        .finally(() => running.delete(key));
      running.set(key, pending);
    }
    return { ...(await pending), hit: false };
  }

  /** verb render's PNG route render: checked arguments, the plan read as the requester. */
  async function imagePlan({ actor, storyId, view, width }) {
    if (
      !MEASURE_VIEWS.includes(view) ||
      !Number.isSafeInteger(width) ||
      width < MIN_PNG_WIDTH ||
      width > MAX_PNG_WIDTH
    )
      throw new RenderJobError("invalid-request", 400);
    const { manifest: read, plan } = await readPlan(actor, storyId, {
      view,
      apiKey: true,
    });
    if (plan.length > MAX_RENDER_PAGES)
      throw new RenderJobError("too-many-pages", 422);
    const manifest = await withPlacedAssets(actor, read, plan);
    // The print view's renders are the thumbnails' own; another view keys apart.
    const extra = view === STORY_PRINT_VIEW ? [] : ["png", view];
    return {
      manifest,
      plan,
      key: thumbnailKey(actor, manifest, plan, width, extra),
    };
  }

  /**
   * The cache key: the requester, everything their manifest granted, and the width (a measure
   * job's key adds its kind and view, so it never meets a thumbnail's).
   */
  function thumbnailKey(actor, manifest, plan, width, extra = []) {
    return createHash("sha256")
      .update(
        JSON.stringify([
          1,
          ...extra,
          actor.id ?? null,
          actor.objectId,
          manifest.story,
          manifest.revisionId ?? null,
          manifest.publicationId ?? null,
          renderReadScope(manifest),
          manifest.themeArtworkFingerprint ?? null,
          manifest.placedAssets?.fingerprint ?? null,
          // Only a theme with font files adds its mapping, so every other key stays as it was.
          ...(manifest.themeTypefaceFingerprint
            ? [manifest.themeTypefaceFingerprint]
            : []),
          plan.map((page) => [
            page.key,
            page.page,
            page.status ?? null,
            page.entry?.documentId ?? null,
            page.entry?.revisionId ?? null,
          ]),
          width,
        ]),
      )
      .digest("hex");
  }

  /** The service's PNG pages, checked one to one against the plan. */
  function checkedPages(result, plan) {
    const pages = result?.pages;
    if (!Array.isArray(pages) || pages.length !== plan.length) throw mismatch();
    pages.forEach((page, index) => {
      if (
        page.scene !== plan[index].key ||
        page.kind !== SERVICE_KIND[plan[index].page]
      )
        throw mismatch();
    });
    return pages;
  }

  /**
   * DG-552: what one sample of a design draft is drawn from, read as `actor`: the draft's preview
   * (design-impact-services.mjs `draftPreview`, so only someone who may write the draft), its
   * design and sample, and the grant's manifest: the sample (a story's plan and what its slides
   * place, a document's references, a diagram alone), the draft (`designDraft`) and the artwork
   * of the theme the draft draws it in. `key` names all of it and the person; two equal keys draw
   * the same picture.
   */
  async function pictureJob({ actor, draftId, designId, sampleId, apiKey }) {
    if (actor?.credential !== undefined && !apiKey) throw notFound();
    let preview;
    try {
      preview = await draftPreviews.draftPreview({
        actor,
        documentId: draftId,
      });
    } catch (error) {
      throw renderReadError(error);
    }
    const design = preview?.designs?.find(
      (entry) => entry.documentId === designId,
    );
    const sample = design?.samples?.find(
      (entry) => entry.documentId === sampleId,
    );
    const look = preview?.themes?.find((entry) => entry.id === design?.theme);
    if (!sample || !look || (sample.kind === "story" && !design.contract))
      throw notFound();
    const version = sample.publicationId
      ? { publicationId: sample.publicationId }
      : { revisionId: sample.revisionId };
    let manifest;
    let plan;
    let revisionId;
    if (sample.kind === "story") {
      const view = sample.publicationId
        ? STORY_PRINT_VIEW
        : STORY_REVISION_VIEW;
      const read = await readPlan(actor, sampleId, {
        view,
        apiKey,
        ...(sample.publicationId ? {} : { revisionId: sample.revisionId }),
      });
      if (
        sample.publicationId &&
        read.manifest.publicationId !== sample.publicationId
      )
        throw new StoreError("export-parts-changed");
      if (read.plan.length > DESIGN_PICTURE_PAGES)
        throw new RenderJobError("too-many-pages", 422);
      plan = read.plan;
      manifest = await withPlacedAssets(actor, read.manifest, plan);
      // The page reads the story's head pinned to the revision the preview named.
      if (!sample.publicationId) revisionId = sample.revisionId;
    } else {
      let placedAssets = null;
      if (sample.kind === "doc")
        try {
          placedAssets = await documentPlacedAssets({
            actor,
            documentId: sampleId,
            revisionId: sample.revisionId,
            publicationId: sample.publicationId,
            references,
          });
        } catch (error) {
          throw renderReadError(error);
        }
      plan = sample.kind === "diagram" ? FIGURE_PLAN : null;
      manifest = {
        story: sampleId,
        ...version,
        scenes: [],
        sections: [],
        ...(placedAssets ? { placedAssets } : {}),
      };
    }
    // The draft's theme draws the sample; a story's own design still draws what it pins.
    const drawn = artworkOf(look.theme);
    manifest = {
      ...manifest,
      designDraft: draftId,
      themeArtwork: [
        ...new Set([...(manifest.themeArtwork ?? []), ...drawn.themeArtwork]),
      ].sort(),
      themeFonts: [
        ...new Set([
          ...(manifest.themeFonts ?? []),
          ...typefaceHashes(look.theme?.typefaces),
        ]),
      ].sort(),
      themeArtworkFingerprint: createHash("sha256")
        .update(
          JSON.stringify([
            manifest.themeArtworkFingerprint ?? null,
            drawn.themeArtworkFingerprint,
          ]),
        )
        .digest("hex"),
    };
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          "design-picture",
          1,
          actor.id ?? null,
          actor.objectId,
          draftId,
          // The draft's content as the page draws it: its design and its theme.
          { manifest: design.manifest, contract: design.contract ?? null },
          look.theme,
          sampleId,
          sample.kind,
          version,
          renderReadScope(manifest),
          manifest.themeArtworkFingerprint,
          manifest.placedAssets?.fingerprint ?? null,
          (plan ?? []).map((page) => [
            page.key,
            page.page,
            page.status ?? null,
            page.entry?.documentId ?? null,
            page.entry?.revisionId ?? null,
          ]),
        ]),
      )
      .digest("hex");
    return { design, sample, manifest, plan, revisionId, key };
  }

  /** A document sample's PNG pages: one to `DESIGN_PICTURE_PAGES`, each a page of the text. */
  function documentPages(result) {
    const pages = result?.pages;
    if (
      !Array.isArray(pages) ||
      pages.length === 0 ||
      pages.length > DESIGN_PICTURE_PAGES ||
      pages.some((page) => page.scene !== "document" || page.kind !== "slide")
    )
      throw mismatch();
    return pages;
  }

  /**
   * One saved document's picture (`chart`, `diagram`): the version checked, one PNG job under a
   * grant whose root is the document with no scenes (so it reads exactly that version), the
   * service's one page checked against the kind's plan, and one log entry of the outcome.
   */
  async function onePicture(
    { event, plan, pageUrl, publications },
    { actor, documentId, revisionId, publicationId, width, theme },
  ) {
    requireRender();
    const started = clock();
    let outcome = "failed";
    try {
      const version = { revisionId, publicationId };
      if (
        !CANONICAL_UUID.test(documentId ?? "") ||
        (revisionId === undefined) === (publicationId === undefined) ||
        (!publications && publicationId !== undefined) ||
        !CANONICAL_UUID.test(revisionId ?? publicationId ?? "") ||
        !Object.hasOwn(CHART_PICTURE_WIDTHS, width ?? "") ||
        !CHART_PICTURE_THEMES.includes(theme)
      )
        throw new RenderJobError("invalid-request", 400);
      const result = await runJob({
        actor,
        manifest: { story: documentId, ...version, scenes: [], sections: [] },
        kind: "png",
        width: CHART_PICTURE_WIDTHS[width],
        pageUrl: pageUrl(documentId, { ...version, width, theme }),
      });
      const [page] = checkedPages(result, plan);
      outcome = "ok";
      return Object.freeze({
        png: page.png,
        width: page.width,
        height: page.height,
      });
    } catch (error) {
      if (error instanceof RenderJobError) outcome = error.code;
      throw error;
    } finally {
      log({ event, outcome, ms: Math.max(0, clock() - started) });
    }
  }

  return Object.freeze({
    configured,

    /**
     * DG-560: one chart as a PNG (chart-render-images.mjs), one job of the person's slots like a
     * story's. The grant reads exactly the revision or the publication named here, which the
     * caller has just read as the person. `{ png, width, height }`; nothing is kept here.
     */
    chart: (args) => onePicture(CHART_PICTURE, args),

    /**
     * DG-343: one diagram as the app draws it, a PNG (diagram-render-images.mjs), as `chart`
     * draws a chart, from the diagram's own page (`diagramPicturePageUrl`). Only a revision: the
     * caller has just read it as the person, and the grant reads exactly it and its snapshot.
     */
    diagram: (args) => onePicture(DIAGRAM_PICTURE, args),

    /**
     * DG-542: one whiteboard export drawn from `pageUrl` (whiteboard-exports.mjs
     * `boardExportPageUrl`), one job of the person's slots like a story's. The grant reads exactly
     * the revision or the publication named here, which the caller has just read as the person.
     * `kind` png → `{ png, width, height }` of the page's one picture; `kind` pdf →
     * `{ pdf, pageCount }`. `width` is the browser's viewport width (the PNG is the picture's own
     * size, whatever the viewport). Nothing is kept here.
     */
    async whiteboard({
      actor,
      documentId,
      revisionId,
      publicationId,
      kind,
      width = DEFAULT_PNG_WIDTH,
      pageUrl,
      signal,
    }) {
      requireRender();
      const started = clock();
      let outcome = "failed";
      try {
        const version =
          revisionId === undefined ? { publicationId } : { revisionId };
        if (
          !CANONICAL_UUID.test(documentId ?? "") ||
          (revisionId === undefined) === (publicationId === undefined) ||
          !CANONICAL_UUID.test(revisionId ?? publicationId ?? "") ||
          !["png", "pdf"].includes(kind) ||
          !Number.isSafeInteger(width) ||
          width < MIN_PNG_WIDTH ||
          width > MAX_PNG_WIDTH ||
          typeof pageUrl !== "string" ||
          !pageUrl.startsWith(`/#board-export/${documentId}&`)
        )
          throw new RenderJobError("invalid-request", 400);
        const result = await runJob({
          actor,
          manifest: { story: documentId, ...version, scenes: [], sections: [] },
          kind,
          width,
          pageUrl,
          ...(signal ? { signal } : {}),
        });
        if (kind === "pdf") {
          outcome = "ok";
          return Object.freeze({
            pdf: result.pdf,
            pageCount: result.pageCount,
          });
        }
        const [page] = checkedPages(result, BOARD_PLAN);
        outcome = "ok";
        return Object.freeze({
          png: page.png,
          width: page.width,
          height: page.height,
        });
      } catch (error) {
        if (error instanceof RenderJobError) outcome = error.code;
        throw error;
      } finally {
        log({
          event: "whiteboard-render",
          kind,
          outcome,
          ms: Math.max(0, clock() - started),
        });
      }
    },

    /**
     * DG-552: one sample of a design draft drawn in that draft, as it would look once the draft
     * is published: the page `designPicturePageUrl` names draws it (design-picture-route.tsx)
     * under a grant that reads exactly the draft's preview, the sample, what it places or
     * references, and the draft theme's artwork (`pictureJob`). Only someone who may write the
     * draft and read the sample; anyone else, a design or sample the preview does not list, or a
     * story design without a contract, is `not-found`. A personal API key is `not-found` unless
     * `apiKey` (the route's switch). Once drawn, everything is read again as the person: a draft,
     * sample or part that changed meanwhile, or access lost, sends nothing (409
     * `export-parts-changed`, or `not-found`).
     *
     * `kind` png → `{ pages: [{ png, width, height, … }], hit }` at `width`: a story's planned
     * pages, a document's first `DESIGN_PICTURE_PAGES` pages, a diagram's one; kept like a
     * route's thumbnails, and every concurrent ask shares one job. `kind` pdf →
     * `{ pdf, pageCount, filename }`, never kept, and no export record: it is a preview of a
     * design, not a copy of the sample.
     */
    async designPicture({
      actor,
      draftId,
      designId,
      sampleId,
      theme,
      kind = "png",
      width = DEFAULT_PNG_WIDTH,
      signal,
      apiKey = false,
    } = {}) {
      requireRender();
      if (typeof draftPreviews?.draftPreview !== "function")
        throw unavailable();
      const started = clock();
      let outcome = "failed";
      let pages = 0;
      try {
        if (
          ![draftId, designId, sampleId].every(
            (id) => typeof id === "string" && CANONICAL_UUID.test(id),
          ) ||
          !DESIGN_PICTURE_THEMES.includes(theme) ||
          !DESIGN_PICTURE_KINDS.includes(kind) ||
          (kind === "png" &&
            (!Number.isSafeInteger(width) ||
              width < MIN_PNG_WIDTH ||
              width > MAX_PNG_WIDTH))
        )
          throw new RenderJobError("invalid-request", 400);
        const ask = { actor, draftId, designId, sampleId, apiKey };
        const job = await pictureJob(ask);
        const key = createHash("sha256")
          .update(
            JSON.stringify([job.key, kind, theme, kind === "png" ? width : 0]),
          )
          .digest("hex");
        const draw = (jobSignal) =>
          runJob({
            actor,
            manifest: job.manifest,
            kind,
            ...(kind === "png" ? { width } : {}),
            ...(jobSignal ? { signal: jobSignal } : {}),
            ...(job.revisionId === undefined
              ? {}
              : { revisionId: job.revisionId }),
            pageUrl: designPicturePageUrl({
              draftId,
              designId,
              sampleId,
              theme,
            }),
          });
        // Access, the draft or the sample may have changed while drawing.
        const unchanged = async () => {
          const again = await pictureJob(ask);
          if (again.key !== job.key)
            throw new StoreError("export-parts-changed");
        };
        if (kind === "pdf") {
          const result = await draw(signal);
          if (
            !Number.isSafeInteger(result?.pageCount) ||
            result.pageCount < 1 ||
            (job.plan && result.pageCount !== job.plan.length)
          )
            throw mismatch();
          await unchanged();
          pages = result.pageCount;
          outcome = "ok";
          return Object.freeze({
            pdf: result.pdf,
            pageCount: result.pageCount,
            filename: storyPdfFilename(
              `${job.sample.title} ${job.design.name}`,
            ),
          });
        }
        const entry = lookup(key);
        if (entry) {
          stats.hits += 1;
          pages = entry.pages.length;
          outcome = "ok";
          return Object.freeze({ pages: entry.pages, hit: true });
        }
        stats.misses += 1;
        let pending = running.get(key);
        if (!pending) {
          // Shared: one asker going away does not cut it.
          pending = draw()
            .then(async (result) => {
              const drawn = job.plan
                ? checkedPages(result, job.plan)
                : documentPages(result);
              await unchanged();
              keep(key, drawn);
              return drawn;
            })
            .finally(() => running.delete(key));
          running.set(key, pending);
        }
        const drawn = await pending;
        pages = drawn.length;
        outcome = "ok";
        return Object.freeze({ pages: drawn, hit: false });
      } catch (error) {
        if (error instanceof RenderJobError) outcome = error.code;
        else if (error?.name === "StoreError") outcome = error.code;
        throw error;
      } finally {
        log({
          event: "design-picture",
          kind,
          outcome,
          pages,
          ms: Math.max(0, clock() - started),
        });
      }
    },

    async pdf({ actor, storyId, requestId, signal, route, revisionId } = {}) {
      requireRender();
      if (typeof records?.recordStoryPdf !== "function") throw unavailable();
      const started = clock();
      let outcome = "failed";
      let pages = 0;
      try {
        if (
          (route !== undefined &&
            (typeof route !== "string" || !STORY_ID.test(route))) ||
          (revisionId !== undefined &&
            (typeof revisionId !== "string" ||
              !CANONICAL_UUID.test(revisionId)))
        )
          throw new RenderJobError("invalid-request", 400);
        const view =
          revisionId === undefined ? STORY_PRINT_VIEW : STORY_REVISION_VIEW;
        // A draft is the head read (`revision-live`), which must still be `revisionId`; the job
        // then runs under a grant sealing that revision, so the page draws exactly it.
        const { manifest: read, plan } = await readPlan(actor, storyId, {
          view,
          route,
          head: revisionId,
        });
        pages = plan.length;
        const manifest = await withPlacedAssets(actor, read, plan);
        const routeId =
          route ?? manifest.routes.find((entry) => entry.default === true).id;
        const result = await runJob({
          actor,
          manifest,
          kind: "pdf",
          signal,
          view,
          revisionId,
          route,
        });
        // The print page draws exactly one page per planned page.
        if (result.pageCount !== plan.length) throw mismatch();
        // DG-64: access may have changed while drawing (a folder grant removed, a part
        // withdrawn). Read the plan again as the person: a story they can no longer read is
        // the same 404, and a plan that no longer draws the same parts sends no file. A draft
        // is read again pinned to the revision drawn (the one the grant sealed), so a head that
        // moved while drawing (an autosave) does not fail the export. This reread saves the
        // record's work; the authority is the record's own transaction (DG-440:
        // `recordStoryPdf` decides every drawn part's access again inside it).
        const now = await readPlan(actor, storyId, {
          view,
          route,
          ...(revisionId === undefined ? {} : { revisionId }),
        });
        const again = await withPlacedAssets(actor, now.manifest, now.plan);
        if (drawnParts(again, now.plan) !== drawnParts(manifest, plan))
          throw new StoreError("export-parts-changed");
        const record = await records.recordStoryPdf({
          actor,
          storyId: manifest.story,
          manifest,
          plan,
          requestId,
          route: routeId,
          ...(revisionId === undefined ? {} : { revisionId }),
        });
        outcome = "ok";
        return Object.freeze({
          pdf: result.pdf,
          pageCount: result.pageCount,
          filename: storyPdfFilename(manifest.title),
          record,
        });
      } catch (error) {
        if (error instanceof RenderJobError) outcome = error.code;
        else if (error?.name === "StoreError") outcome = error.code;
        throw error;
      } finally {
        log({
          event: "story-export",
          kind: "pdf",
          outcome,
          pages,
          ms: Math.max(0, clock() - started),
        });
      }
    },

    async measure({
      actor,
      storyId,
      view = STORY_PRINT_VIEW,
      width = DEFAULT_PNG_WIDTH,
    } = {}) {
      requireRender();
      const started = clock();
      let outcome = "failed";
      let hit = false;
      let slides = 0;
      try {
        if (
          !MEASURE_VIEWS.includes(view) ||
          !Number.isSafeInteger(width) ||
          width < MIN_PNG_WIDTH ||
          width > MAX_PNG_WIDTH
        )
          throw new RenderJobError("invalid-request", 400);
        const { manifest: read, plan } = await readPlan(actor, storyId, {
          view,
          apiKey: true,
        });
        if (plan.length > MAX_RENDER_PAGES)
          throw new RenderJobError("too-many-pages", 422);
        const manifest = await withPlacedAssets(actor, read, plan);
        slides = plan.filter((page) => page.page === "slide").length;
        const key = thumbnailKey(actor, manifest, plan, width, [
          "measure",
          view,
        ]);
        let diagnostics;
        const kept = measured.get(key);
        if (kept && kept.expiresAt > clock()) {
          measured.delete(key);
          measured.set(key, kept);
          diagnostics = kept.diagnostics;
          hit = true;
          stats.hits += 1;
        } else {
          measured.delete(key);
          stats.misses += 1;
          let pending = measuring.get(key);
          if (!pending) {
            // A plan without slide pages has nothing to measure: no job.
            const job =
              slides === 0
                ? Promise.resolve([])
                : runJob({
                    actor,
                    manifest,
                    kind: "measure",
                    width,
                    view,
                  }).then((result) => checkedDiagnostics(result?.diagnostics));
            // Shared by every concurrent miss: one caller going away does not cut it.
            pending = job
              .then(async (list) => {
                const frozen = Object.freeze(list);
                if (!(await samePlacedAssets(actor, manifest, plan)))
                  return frozen;
                measured.set(key, {
                  diagnostics: frozen,
                  expiresAt: clock() + cacheTtlMs,
                });
                while (measured.size > cacheEntries)
                  measured.delete(measured.keys().next().value);
                return frozen;
              })
              .finally(() => measuring.delete(key));
            measuring.set(key, pending);
          }
          diagnostics = await pending;
        }
        outcome = "ok";
        return Object.freeze({
          manifest,
          plan,
          diagnostics,
          cache: hit ? "hit" : "miss",
        });
      } catch (error) {
        if (error instanceof RenderJobError) outcome = error.code;
        throw error;
      } finally {
        log({
          event: "story-measure",
          outcome,
          cache: hit ? "hit" : "miss",
          slides,
          cacheHits: stats.hits,
          cacheMisses: stats.misses,
          ms: Math.max(0, clock() - started),
        });
      }
    },

    /**
     * DG-227 story (verb render) images: the PNG route render of `view` at `width` as the requester
     * reads it, through the same kept renders and shared jobs as thumbnails (one PNG job per
     * route). `{ manifest, plan, pages, expiresAt }`: the render is linked (DG-465) for
     * `cacheTtlMs` from this call, a kept render's hit as much as a fresh draw, and
     * `expiresAt` is when that link ends; `pages` and `expiresAt` are null when the render was
     * too large to keep or link, or a placed asset changed while drawing (DG-575), since an image
     * link is answered from the linked render only.
     */
    async renderImages({
      actor,
      storyId,
      view = "revision-live",
      width = DEFAULT_PNG_WIDTH,
    } = {}) {
      requireRender();
      const started = clock();
      let outcome = "failed";
      let hit = false;
      try {
        const { manifest, plan, key } = await imagePlan({
          actor,
          storyId,
          view,
          width,
        });
        const route = await routePages({
          actor,
          manifest,
          plan,
          key,
          width,
          view,
        });
        hit = route.hit;
        const entry = route.current
          ? link(key, actor.id, route.pages)
          : undefined;
        outcome = "ok";
        return Object.freeze({
          manifest,
          plan,
          pages: entry ? route.pages : null,
          expiresAt: entry ? entry.expiresAt : null,
        });
      } catch (error) {
        if (error instanceof RenderJobError) outcome = error.code;
        throw error;
      } finally {
        log({
          event: "story-render-images",
          outcome,
          cache: hit ? "hit" : "miss",
          cacheHits: stats.hits,
          cacheMisses: stats.misses,
          cacheEntries: kept.size,
          linkedRenders: linked.size,
          ms: Math.max(0, clock() - started),
        });
      }
    },

    /**
     * One slide's PNG of a story (verb render) image link: the plan is read again as the
     * requester (so a person who may no longer read the story is `not-found`), the head must
     * still be `revisionId`, and the page comes from the render linked under the requester's own
     * key only (DG-465: kept apart from thumbnails, for `cacheTtlMs` from the last verb render
     * call that linked it). Never runs a job: a dropped or expired render is `not-found`.
     * `{ png, width, height }`.
     */
    async keptImage({
      actor,
      storyId,
      revisionId,
      slideId,
      view = "revision-live",
      width = DEFAULT_PNG_WIDTH,
    } = {}) {
      requireRender();
      const { manifest, key } = await imagePlan({
        actor,
        storyId,
        view,
        width,
      });
      if (
        typeof revisionId !== "string" ||
        String(manifest.revisionId ?? "").toLowerCase() !==
          revisionId.toLowerCase()
      )
        throw notFound();
      const entry = linkedEntry(key);
      const page = entry?.pages.find(
        (item) => item.scene === slideId && item.kind === SERVICE_KIND.slide,
      );
      if (!page) throw notFound();
      return Object.freeze({
        png: page.png,
        width: page.width,
        height: page.height,
      });
    },

    async thumbnail({
      actor,
      storyId,
      scene,
      width = THUMBNAIL_DEFAULT_WIDTH,
      revisionId,
    } = {}) {
      requireRender();
      const started = clock();
      let outcome = "failed";
      let hit = false;
      try {
        if (
          !Number.isSafeInteger(width) ||
          width < THUMBNAIL_MIN_WIDTH ||
          width > THUMBNAIL_MAX_WIDTH ||
          (revisionId !== undefined &&
            (typeof revisionId !== "string" || !UUID.test(revisionId)))
        )
          throw new RenderJobError("invalid-request", 400);
        const drawn = THUMBNAIL_WIDTHS.find((bucket) => bucket >= width);
        const revision = revisionId?.toLowerCase();
        const view =
          revision === undefined ? STORY_PRINT_VIEW : STORY_REVISION_VIEW;
        const { manifest: read, plan: routePlan } = await readPlan(
          actor,
          storyId,
          { view, revisionId: revision, routeOptional: true },
        );
        let plan = routePlan;
        let index = plan.findIndex((page) => page.key === scene);
        // A scene off the default route (another route's, a detail scene reached by a link, a
        // member of an off-route section, a scene on no route): one job draws its page alone,
        // planned by the same planner as the route (`request.scenes`), so its kind, status and
        // fallback are what the route would give it. Only a scene the requester's manifest
        // lists; a section key or an unknown key is not-found.
        let only;
        if (index < 0) {
          if (
            typeof scene !== "string" ||
            !SCENE_KEY.test(scene) ||
            !read.scenes.some((entry) => entry?.id === scene)
          )
            throw notFound();
          only = scene;
          plan = planRenderPages(read, { scenes: [scene] });
          index = 0;
        }
        if (plan.length > MAX_RENDER_PAGES)
          throw new RenderJobError("too-many-pages", 422);
        const manifest = await withPlacedAssets(actor, read, plan);
        // A revision's pages key apart from the publication's and from verb render's head; an
        // off-route scene's page keys apart from every route render and does not depend on the
        // route's order.
        const key = thumbnailKey(actor, manifest, plan, drawn, [
          ...(revision === undefined ? [] : ["revision", view, revision]),
          ...(only === undefined ? [] : ["scene"]),
        ]);
        const route = await routePages({
          actor,
          manifest,
          plan,
          key,
          width: drawn,
          view,
          revisionId: revision,
          ...(only === undefined ? {} : { scene: only }),
        });
        hit = route.hit;
        const page = route.pages[index];
        outcome = "ok";
        return Object.freeze({
          png: page.png,
          kind: page.kind,
          width: page.width,
          height: page.height,
        });
      } catch (error) {
        if (error instanceof RenderJobError) outcome = error.code;
        throw error;
      } finally {
        // Ops log (acceptance: the cache hit rate is visible): counts only, never a key or id.
        log({
          event: "story-thumbnail",
          outcome,
          cache: hit ? "hit" : "miss",
          cacheHits: stats.hits,
          cacheMisses: stats.misses,
          cacheEntries: kept.size,
          ms: Math.max(0, clock() - started),
        });
      }
    },
  });
}
