import { createHash } from "node:crypto";
import { logSafely } from "./http.mjs";
import {
  RENDER_SETUP_REASONS,
  RENDER_UNAVAILABLE_REASONS,
} from "./render-reasons.mjs";
import { storyPlacedAssets } from "./story-placed-assets.mjs";

/**
 * DG-226 milestones 1 and 2: the render job contract and its runner, transport- and
 * browser-free. One job reads a story's manifest AS THE PERSON WHO ASKED (amendment S23: never
 * a service identity), plans the pages of its default route, and has a renderer draw and measure
 * each readable slide scene: PNGs (milestone 1) and the measured lint stage L-201..L-203
 * (milestone 2, `src/story-player/slide/slide-measure.ts` of DG-223c, which the renderer's page
 * runs and merges per scene with `mergeMeasured`). PDF and thumbnails (milestones 3 and 5) are
 * further `kind`s over the same plan, reader and cache.
 *
 * Authorization (managed-platform-contract.md, "same policy service"):
 * - The runner never sees an actor. It gets a reader bound to the requester
 *   (`createRequesterReader`), which always passes that person to the same manifest service the
 *   reader's route `GET /api/v1/stories/{id}/manifest` calls, so the resolution's placeholders
 *   are the requester's: a scene the person may not read is a three-key placeholder and is
 *   never drawn, cached, looked up or logged.
 * - Whatever the renderer's page fetches must pass `renderReadAllowlist(manifest)`: GET only,
 *   only the reader routes for the documents, revisions and publications that manifest names
 *   as readable, the template contract, and their asset content, and (DG-575) the charts and
 *   diagrams the drawn slides place, resolved as the requester first (story-placed-assets.mjs),
 *   with the references of exactly the stories whose slides place them. The server authorizes each
 *   read again as the requester; the allowlist only narrows it (no write, no view recording,
 *   no other document, no other origin).
 * - The render cache is keyed by content (scene source revision, what the slide places and how
 *   each of those resolved, template version, renderer, options), so a hit serves only bytes of a revision the requester's own manifest has just
 *   granted. The cache is consulted after the manifest read, never before.
 *
 * Errors are `RenderJobError` with a public `code`, an HTTP `status` and `retryable`; the job
 * route or MCP tool maps them like any domain error.
 */

/** Version of the job request and result shapes below; a breaking change bumps it. */
export const RENDER_JOB_CONTRACT_VERSION = 1;
/** Kinds this contract accepts now; `pdf` and `thumbnail` join with milestones 3 and 5. */
export const RENDER_JOB_KINDS = Object.freeze(["measure", "png"]);
/** At most this many slide pages per job (RS-18 MCP contract: at most 30 renders per call). */
export const MAX_RENDER_PAGES = 30;
export const DEFAULT_PNG_WIDTH = 960;
export const MIN_PNG_WIDTH = 320;
export const MAX_PNG_WIDTH = 1920;
/** Whole-job deadline; the renderer receives the job's AbortSignal. */
export const DEFAULT_RENDER_DEADLINE_MS = 60_000;
export const MEASURED_CODES = Object.freeze(["L-201", "L-202", "L-203"]);

const VIEWS = Object.freeze([
  "publication-live",
  "publication-approved",
  "revision-live",
  "revision-pinned",
]);
const STEPS = Object.freeze(["first", "last", "all"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A runtime key: instance path plus element id joined by `/` (manifest.ts, SceneKey). */
const SCENE_KEY = /^[a-z][a-z0-9-]{0,63}(?:\/[a-z][a-z0-9-]{0,63}){0,8}$/;
const REQUEST_KEYS = Object.freeze({
  measure: ["kind", "storyId", "view", "route", "scenes", "step"],
  png: ["kind", "storyId", "view", "route", "scenes", "step", "width"],
});

export class RenderJobError extends Error {
  /**
   * `reason` (DG-419): for `render-unavailable` and `render-cancelled`, which precondition
   * failed (render-reasons.mjs RENDER_UNAVAILABLE_REASONS); any other value is dropped.
   */
  constructor(code, status, { retryable = false, cause, reason } = {}) {
    super(code, cause ? { cause } : undefined);
    this.name = "RenderJobError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    if (RENDER_UNAVAILABLE_REASONS.includes(reason)) this.reason = reason;
  }
}

/**
 * DG-382: the refusal of a render feature on a deployment without a usable render service
 * (`reason` one of RENDER_SETUP_REASONS, else `not-configured`). Retrying never cures it, so it
 * is not retryable: the routes send no `Retry-After` and story (verb render) answers `retryable: false`.
 */
export const renderSetupError = (reason = "not-configured") =>
  new RenderJobError("render-unavailable", 503, {
    retryable: false,
    reason: RENDER_SETUP_REASONS.includes(reason) ? reason : "not-configured",
  });

const invalid = () => new RenderJobError("invalid-request", 400);
const isPlain = (value) =>
  value !== null &&
  typeof value === "object" &&
  Object.getPrototypeOf(value) === Object.prototype;

/**
 * Validates one job request (a closed union on `kind`; any other key or value is 400
 * `invalid-request`) and returns it with its defaults:
 * - `storyId` uuid; `view` one of the manifest route's four (default `publication-live`);
 * - `route` only `"default"` (S23: named routes are not exported in the first release);
 * - `scenes` optional, 1..30 unique runtime keys, in the order to draw; default: every stop of
 *   the default route;
 * - `step` `first`, `last` or `all` beats (default `all` to measure, `last` for a PNG);
 * - `width` (png only) integer 320..1920, default 960.
 */
export function parseRenderJobRequest(input) {
  if (!isPlain(input) || !RENDER_JOB_KINDS.includes(input.kind))
    throw invalid();
  const allowed = REQUEST_KEYS[input.kind];
  if (Object.keys(input).some((key) => !allowed.includes(key))) throw invalid();
  if (typeof input.storyId !== "string" || !UUID.test(input.storyId))
    throw invalid();
  const view = input.view ?? "publication-live";
  if (!VIEWS.includes(view)) throw invalid();
  if ((input.route ?? "default") !== "default") throw invalid();
  let scenes = null;
  if (input.scenes !== undefined) {
    if (
      !Array.isArray(input.scenes) ||
      input.scenes.length === 0 ||
      input.scenes.length > MAX_RENDER_PAGES ||
      input.scenes.some((k) => typeof k !== "string" || !SCENE_KEY.test(k)) ||
      new Set(input.scenes).size !== input.scenes.length
    )
      throw invalid();
    scenes = [...input.scenes];
  }
  const step = input.step ?? (input.kind === "png" ? "last" : "all");
  if (!STEPS.includes(step)) throw invalid();
  const request = {
    kind: input.kind,
    storyId: input.storyId.toLowerCase(),
    view,
    route: "default",
    scenes,
    step,
  };
  if (input.kind === "png") {
    const width = input.width ?? DEFAULT_PNG_WIDTH;
    if (
      !Number.isSafeInteger(width) ||
      width < MIN_PNG_WIDTH ||
      width > MAX_PNG_WIDTH
    )
      throw invalid();
    request.width = width;
  }
  return Object.freeze(request);
}

/**
 * The only reader a job gets: the manifest service bound to the requester. `manifests` is the
 * service the manifest route calls (`storyManifestAdapter`, `resolution.manifest`); every read
 * passes `requester` as the actor and nothing a caller passes can change it. A requester must be
 * an authenticated person (an Entra object id), never a service identity or nobody.
 * `placedAssets(plan)` (DG-575) resolves what the plan's slides place as that same person, over
 * `references` (document-resolution.mjs `slideReferences`); without it nothing is placed.
 */
export function createRequesterReader({
  requester,
  manifests,
  references,
} = {}) {
  if (
    !requester ||
    typeof requester !== "object" ||
    typeof requester.objectId !== "string" ||
    !UUID.test(requester.objectId)
  )
    throw new TypeError("A render job reads as an authenticated person.");
  if (typeof manifests?.manifest !== "function")
    throw new TypeError("A render job needs the story manifest service.");
  return Object.freeze({
    manifest: ({ storyId, view, revisionId }) =>
      manifests.manifest({
        actor: requester,
        documentId: storyId,
        view,
        ...(revisionId === undefined ? {} : { revisionId }),
      }),
    placedAssets: (plan) =>
      storyPlacedAssets({ actor: requester, plan, references }),
  });
}

const isReadable = (entry) => entry?.status === "ok";

/**
 * Whether the manifest lets the stage show a readable scene: the same test as the player's
 * `showableScene` (src/story-player/adapter.ts, DG-288): its capabilities hold `show` and it
 * names a document and a fixed revision. Fails closed.
 */
const isShowable = (entry) =>
  Array.isArray(entry.capabilities) &&
  entry.capabilities.includes("show") &&
  typeof entry.documentId === "string" &&
  entry.documentId !== "" &&
  typeof entry.revisionId === "string" &&
  entry.revisionId !== "";

/**
 * The pages a job draws, in order: the stops of the route `request.route` names, else of the
 * default route (linked-section instances expanded to their main continuation, depth first, each
 * key once), or the request's `scenes`. A named route the manifest does not list is 422
 * `unknown-route` (owner decision 2026-11-20: any route may be exported); without one, a manifest
 * without a default route is 422 `no-default-route`. Each page
 * is `{ key, page: "slide" | "native" | "placeholder" }`; a readable scene also carries the
 * entry. A placeholder carries only its key, status and the consuming author's fallback.
 *
 * The same pages as the print page's planner (`planPrintPages`, src/story-player/print/
 * print-plan.ts), so the service's pages line up with this plan one to one: a scene the reader
 * may not read is a placeholder with its status; a malformed scene (an entry without a `type`)
 * is a `missing` placeholder with no fallback; a readable scene the manifest does not let the
 * stage show (no `show` capability, document or revision) is a `restricted` placeholder with
 * the scene's fallback.
 */
export function planRenderPages(manifest, request) {
  const scenes = new Map(manifest.scenes.map((s) => [s.id, s]));
  const sections = new Map(manifest.sections.map((s) => [s.id, s]));
  const keys = [];
  if (request.scenes) {
    for (const key of request.scenes) {
      if (!scenes.has(key)) throw new RenderJobError("unknown-scene", 400);
      keys.push(key);
    }
  } else {
    const named = request.route;
    const route =
      named === undefined || named === null
        ? manifest.routes.find((r) => r.default === true)
        : manifest.routes.find((r) => r.id === named);
    if (!route)
      throw new RenderJobError(
        named === undefined || named === null
          ? "no-default-route"
          : "unknown-route",
        422,
      );
    const seen = new Set();
    const visit = (key) => {
      if (seen.has(key)) return;
      seen.add(key);
      const section = sections.get(key);
      if (section && isReadable(section)) section.scenes.forEach(visit);
      else keys.push(key);
    };
    route.stops.forEach(visit);
  }
  return keys.map((key) => {
    const entry = scenes.get(key) ?? sections.get(key);
    if (!entry || !isReadable(entry))
      return {
        key,
        page: "placeholder",
        status: entry?.status ?? "missing",
        fallback: typeof entry?.fallback === "string" ? entry.fallback : "",
      };
    if (!("type" in entry))
      return { key, page: "placeholder", status: "missing", fallback: "" };
    if (!isShowable(entry))
      return {
        key,
        page: "placeholder",
        status: "restricted",
        fallback: typeof entry.fallback === "string" ? entry.fallback : "",
      };
    return {
      key,
      page: entry.type === "slide" ? "slide" : "native",
      entry,
    };
  });
}

/** Beat positions to draw for `step` on a scene with `beats` positions (default 1). */
export function stepBeats(beats, step) {
  const count = Number.isSafeInteger(beats) && beats > 0 ? beats : 1;
  if (step === "first") return [0];
  if (step === "last") return [count - 1];
  return Array.from({ length: count }, (_, i) => i);
}

/**
 * Content-addressed cache key of one drawn slide: its source document and immutable revision,
 * its element id (the last segment of the runtime key, so a shared section's slide reused by
 * another story hits), the template and renderer versions, and the drawing options. `placed`
 * (DG-575) is the fingerprint of what the slide places: each asset's resolved ids and state, so
 * a person who may not read a placed chart never shares the picture of one who may, nor the
 * other way round. No person, story or instance path is part of it; authorization happens
 * before any lookup.
 */
export function renderCacheKey({
  scene,
  templateVersion,
  rendererVersion,
  kind,
  beats,
  width = null,
  placed = null,
}) {
  const canonical = JSON.stringify([
    RENDER_JOB_CONTRACT_VERSION,
    String(rendererVersion),
    String(templateVersion),
    kind,
    scene.documentId,
    scene.revisionId,
    scene.id.split("/").at(-1),
    beats,
    width,
    placed,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

const NOT_FOUND_CODES = new Set(["not-found"]);
const BUDGET_CODES = new Set(["read-budget-exceeded", "capacity-exceeded"]);

/** A manifest read failure as a job error: the reader's 404, 422 and 429, nothing else. */
export function renderReadError(error) {
  const code =
    error?.name === "StoreError" || error?.name === "ManagedReadError"
      ? error.code
      : (error?.publicCode ?? undefined);
  if (NOT_FOUND_CODES.has(code))
    return new RenderJobError("not-found", 404, { cause: error });
  if (code === "invalid-content")
    return new RenderJobError("validation-failed", 422, { cause: error });
  if (BUDGET_CODES.has(code))
    return new RenderJobError("capacity-exceeded", 429, {
      retryable: true,
      cause: error,
    });
  return error;
}

/**
 * The renderer's measured diagnostics, checked: only L-201..L-203 of stage `measured`. Exported
 * for the story exports' `measure` (the service's measure answer goes through the same check).
 */
export function checkedDiagnostics(list) {
  if (!Array.isArray(list)) throw new RenderJobError("render-failed", 500);
  return list.map((d) => {
    if (
      !isPlain(d) ||
      !MEASURED_CODES.includes(d.code) ||
      d.stage !== "measured" ||
      (d.severity !== "error" && d.severity !== "warn") ||
      typeof d.message !== "string"
    )
      throw new RenderJobError("render-failed", 500);
    return Object.freeze({
      code: d.code,
      severity: d.severity,
      stage: "measured",
      slide: typeof d.slide === "string" ? d.slide : null,
      region: typeof d.region === "string" ? d.region : null,
      element: typeof d.element === "string" ? d.element : null,
      range: null,
      message: d.message,
    });
  });
}

function checkedImages(beats, wanted, kind) {
  if (kind !== "png") return [];
  if (!Array.isArray(beats) || beats.length !== wanted.length)
    throw new RenderJobError("render-failed", 500);
  return beats.map((b, i) => {
    if (
      !isPlain(b) ||
      b.beat !== wanted[i] ||
      typeof b.imageKey !== "string" ||
      !Number.isSafeInteger(b.width) ||
      !Number.isSafeInteger(b.height)
    )
      throw new RenderJobError("render-failed", 500);
    return Object.freeze({
      beat: b.beat,
      imageKey: b.imageKey,
      width: b.width,
      height: b.height,
    });
  });
}

/**
 * Runs one job. `reader` is `createRequesterReader(...)` for the requester; `renderer` is the
 * browser side (where it runs is open, see the DG-226 render report):
 *
 * - `renderer.prepare({ manifest, allowlist, signal })` → `{ templateVersion, rendererVersion }`
 *   loads the story's template through the allowlisted reader routes, in the self-hosted font;
 * - `renderer.drawSlide({ scene, beats, kind, width, signal })` → `{ beats: [{ beat, imageKey,
 *   width, height }] (png only), diagnostics }`, where `scene` is the readable manifest entry's
 *   `{ id, documentId, revisionId, publicationId, beats }` only, and `diagnostics` the measured
 *   stage's output for that scene merged over the drawn beats (`measureSlide`, `mergeMeasured`).
 *
 * `cache` is optional `{ get(key), set(key, value) }` (sync or async). DG-575: placed assets are
 * resolved once, before drawing. A caller that keeps a picture in a cache of its own resolves them
 * again after drawing, as story-exports.mjs does (`samePlacedAssets`). Returns the job result:
 * `{ contractVersion, kind, storyId, view, route, revisionId, publicationId, resolvedAt, pages,
 * diagnostics, valid, cache: { hits, misses } }`. Native scenes are `static-fallback` pages,
 * measured by their fallback's fit with milestone 3, not by slide rules (S23).
 */
export async function runRenderJob({
  request,
  reader,
  renderer,
  cache = null,
  logger,
  clock = Date.now,
  deadlineMs = DEFAULT_RENDER_DEADLINE_MS,
  jobId = null,
}) {
  const startedAt = clock();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineMs);
  const signal = controller.signal;
  const stats = { hits: 0, misses: 0 };
  const counts = { slide: 0, native: 0, placeholder: 0 };
  let outcome = "failed";
  try {
    let manifest;
    try {
      manifest = await reader.manifest({
        storyId: request.storyId,
        view: request.view,
      });
    } catch (error) {
      throw renderReadError(error);
    }
    // The job contract draws the default route only (its `route` is always "default").
    const plan = planRenderPages(manifest, { scenes: request.scenes });
    const slidePages = plan.filter((p) => p.page === "slide").length;
    if (slidePages > MAX_RENDER_PAGES)
      throw new RenderJobError("too-many-pages", 400);
    if (typeof reader.placedAssets === "function")
      try {
        manifest = {
          ...manifest,
          placedAssets: await reader.placedAssets(plan),
        };
      } catch (error) {
        throw renderReadError(error);
      }
    const allowlist = renderReadAllowlist(manifest);
    const versions =
      slidePages > 0
        ? await renderer.prepare({ manifest, allowlist, signal })
        : null;
    const pages = [];
    const diagnostics = [];
    for (const page of plan) {
      if (signal.aborted)
        throw new RenderJobError("render-timeout", 503, { retryable: true });
      counts[page.page] += 1;
      if (page.page === "placeholder") {
        pages.push(
          Object.freeze({
            key: page.key,
            page: "placeholder",
            status: page.status,
            fallback: page.fallback,
          }),
        );
        continue;
      }
      if (page.page === "native") {
        pages.push(
          Object.freeze({
            key: page.key,
            page: "static-fallback",
            type: page.entry.type,
          }),
        );
        continue;
      }
      const beats = stepBeats(page.entry.beats, request.step);
      const scene = Object.freeze({
        id: page.entry.id,
        documentId: page.entry.documentId,
        revisionId: page.entry.revisionId,
        ...(page.entry.publicationId
          ? { publicationId: page.entry.publicationId }
          : {}),
        beats: page.entry.beats ?? 1,
      });
      const key = renderCacheKey({
        scene,
        templateVersion: versions.templateVersion,
        rendererVersion: versions.rendererVersion,
        kind: request.kind,
        beats,
        width: request.width ?? null,
        placed: manifest.placedAssets?.pages.get(page.key)?.fingerprint ?? null,
      });
      let drawn = cache ? await cache.get(key) : undefined;
      if (drawn) stats.hits += 1;
      else {
        stats.misses += 1;
        let raw;
        try {
          raw = await renderer.drawSlide({
            scene,
            beats,
            kind: request.kind,
            width: request.width ?? null,
            signal,
          });
        } catch (error) {
          if (signal.aborted)
            throw new RenderJobError("render-timeout", 503, {
              retryable: true,
              cause: error,
            });
          throw new RenderJobError("render-failed", 500, {
            retryable: true,
            cause: error,
          });
        }
        if (!isPlain(raw)) throw new RenderJobError("render-failed", 500);
        drawn = {
          images: checkedImages(raw.beats, beats, request.kind),
          diagnostics: checkedDiagnostics(raw.diagnostics),
        };
        if (cache) await cache.set(key, drawn);
      }
      const sceneDiagnostics = drawn.diagnostics.map((d) =>
        Object.freeze({ ...d, scene: page.key }),
      );
      diagnostics.push(...sceneDiagnostics);
      pages.push(
        Object.freeze({
          key: page.key,
          page: "slide",
          ...(request.kind === "png" ? { images: drawn.images } : {}),
          diagnostics: sceneDiagnostics,
        }),
      );
    }
    outcome = "ok";
    return Object.freeze({
      contractVersion: RENDER_JOB_CONTRACT_VERSION,
      kind: request.kind,
      storyId: manifest.story,
      view: request.view,
      route: "default",
      revisionId: manifest.revisionId ?? null,
      publicationId: manifest.publicationId ?? null,
      resolvedAt: manifest.resolvedAt,
      pages: Object.freeze(pages),
      diagnostics: Object.freeze(diagnostics),
      valid: !diagnostics.some((d) => d.severity === "error"),
      cache: Object.freeze({ ...stats }),
    });
  } catch (error) {
    if (error instanceof RenderJobError) outcome = error.code;
    throw error;
  } finally {
    clearTimeout(timer);
    // Ops log (acceptance: cache hit rate visible): counts only, never a key, title or id.
    logSafely(logger ?? (() => {}), {
      event: "render-job",
      ...(jobId ? { jobId } : {}),
      kind: request.kind,
      outcome,
      ms: Math.max(0, clock() - startedAt),
      slides: counts.slide,
      native: counts.native,
      placeholders: counts.placeholder,
      cacheHits: stats.hits,
      cacheMisses: stats.misses,
    });
  }
}

/**
 * The reads a render job's page may make, from the requester's manifest. Returns
 * `{ allows(method, url) }`, `url` a path with query (`/api/v1/...`) or an absolute URL on
 * `origin`. GET only; exact path shapes with lowercase ids, no `..`, no encoded slash, no other
 * origin. Allowed: the story's own manifest; for every readable scene and section, the
 * publication it was read through (and that publication's assets) or else its revision; the
 * template contract (`/api/v1/story-contract`) and the one template publication the manifest
 * names (`template.publicationId`, with its assets); a revision-pinned or live asset's content;
 * the theme's pictures by hash (`manifest.themeArtwork`), at both addresses that serve them.
 * With `manifest.placedAssets` (DG-575) also each placed chart or diagram's own publication or
 * revision, as a scene's, and the live references (`/references?view=live`, no other view) of
 * exactly the stories `placedAssets.references` names, never of a placed asset.
 * With `manifest.designDraft` (DG-552) also the preview of exactly that design draft.
 * Everything else, including view recording (`/visit`, `/views`), sessions and `/mcp`, is denied.
 */
export function renderReadAllowlist(manifest, { origin = null } = {}) {
  return renderScopeAllowlist(renderReadScope(manifest), { origin });
}

/**
 * The inputs of `renderReadAllowlist` (DG-226 render grant, render-grant.mjs carries them in
 * the grant): `{ story, publications, revisions, artwork?, fonts?, references?, designDraft? }`,
 * sorted,
 * where `revisions` are `<documentId>/<revisionId>` pairs, `references` the publications or pairs
 * among them whose references may be read (DG-575), and `designDraft` the design draft whose
 * preview the page draws the root in (DG-552).
 */
export function renderReadScope(manifest) {
  const publications = new Set();
  const revisions = new Set();
  if (manifest.publicationId) publications.add(manifest.publicationId);
  // The template publication the story's slides compile against (the manifest's own
  // `template` pointer: the one the reader may read, or the tenant's default design): the
  // print page reads its manifest and icons through that publication. Exactly that one.
  const template = manifest.template?.publicationId;
  if (typeof template === "string" && template) publications.add(template);
  if (manifest.revisionId)
    revisions.add(`${manifest.story}/${manifest.revisionId}`);
  for (const entry of [...manifest.scenes, ...manifest.sections]) {
    if (!isReadable(entry)) continue;
    if (entry.publicationId) publications.add(entry.publicationId);
    else if (entry.documentId && entry.revisionId)
      revisions.add(`${entry.documentId}/${entry.revisionId}`);
  }
  // DG-575: what the drawn slides place, each asset once.
  const placed = manifest.placedAssets;
  for (const publication of placed?.publications ?? [])
    publications.add(publication);
  for (const revision of placed?.revisions ?? []) revisions.add(revision);
  return Object.freeze({
    story: manifest.story,
    publications: Object.freeze([...publications].sort()),
    revisions: Object.freeze([...revisions].sort()),
    ...(manifest.themeArtwork?.length
      ? { artwork: Object.freeze([...new Set(manifest.themeArtwork)].sort()) }
      : {}),
    // DG-549 part 2: the font files the story's theme draws (only those the tenant holds whole).
    ...(manifest.themeFonts?.length
      ? { fonts: Object.freeze([...new Set(manifest.themeFonts)].sort()) }
      : {}),
    ...(placed?.references.length
      ? { references: Object.freeze([...new Set(placed.references)].sort()) }
      : {}),
    ...(manifest.designDraft ? { designDraft: manifest.designDraft } : {}),
  });
}

/** `renderReadAllowlist` over a `renderReadScope`. */
export function renderScopeAllowlist(scope, { origin = null } = {}) {
  const publications = new Set(scope.publications);
  const revisions = new Set(scope.revisions);
  const artwork = new Set(scope.artwork ?? []);
  const fonts = new Set(scope.fonts ?? []);
  const references = new Set(scope.references ?? []);
  const revisionIds = new Set(
    scope.revisions.map((pair) => pair.split("/")[1]),
  );
  const manifest = { story: scope.story };
  const id = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";
  const shapes = [
    [
      /^\/api\/v1\/theme-artwork\?image=sha256(?:%3A|:)([a-f0-9]{64})$/,
      ([hash]) => artwork.has(hash),
    ],
    [
      // DG-549 part 2: a font file of the story's theme, by its hash alone (the read answers
      // only bytes with that SHA-256).
      /^\/api\/v1\/theme-fonts\?font=sha256(?:%3A|:)([a-f0-9]{64})$/,
      ([hash]) => fonts.has(hash),
    ],
    [
      // DG-569: the same pictures at the address a diagram draws them from. The hash alone
      // decides, whatever the slug: `readDesignArt` answers only bytes with that SHA-256, so
      // another slug yields the same picture or nothing. The hashes are those of the story's
      // theme and the tenant's default theme (story-exports.mjs `readPlan`), which this person
      // sees on screen; never from the request or from a diagram's text.
      /^\/api\/catalog\/design-art\/[a-z0-9][a-z0-9-]{0,63}\/([a-f0-9]{64})\.(?:svg|png|jpg|webp)$/,
      ([hash]) => artwork.has(hash),
    ],
    [
      new RegExp(
        `^/api/v1/stories/${id}/manifest(?:\\?view=(?:${VIEWS.join("|")}))?$`,
      ),
      ([story]) => story === manifest.story,
    ],
    [
      new RegExp(`^/api/v1/documents/${id}/revisions/${id}$`),
      ([doc, rev]) => revisions.has(`${doc}/${rev}`),
    ],
    [
      // Images and diagram parts frozen with a scene's revision.
      new RegExp(`^/api/v1/documents/${id}/revisions/${id}/snapshot$`),
      ([doc, rev]) => revisions.has(`${doc}/${rev}`),
    ],
    [
      // DG-575: what the slides of one of the job's own stories place.
      new RegExp(
        `^/api/v1/documents/${id}/revisions/${id}/references\\?view=live$`,
      ),
      ([doc, rev]) => references.has(`${doc}/${rev}`),
    ],
    [
      new RegExp(`^/api/v1/publications/${id}/references\\?view=live$`),
      ([pub]) => references.has(pub),
    ],
    [
      // DG-552: the design the root is drawn in, read from the one draft this job is for.
      new RegExp(`^/api/v1/design-drafts/${id}/preview$`),
      ([draft]) => draft === scope.designDraft,
    ],
    [
      new RegExp(`^/api/v1/publications/${id}$`),
      ([pub]) => publications.has(pub),
    ],
    [
      new RegExp(`^/api/v1/publications/${id}/snapshot$`),
      ([pub]) => publications.has(pub),
    ],
    [
      new RegExp(`^/api/v1/publications/${id}/assets/${id}/content$`),
      ([pub]) => publications.has(pub),
    ],
    [
      // An asset's current content, or its content at one of the story's revisions only.
      new RegExp(`^/api/v1/assets/${id}/content(?:\\?revisionId=${id})?$`),
      ([, revision]) => revision === undefined || revisionIds.has(revision),
    ],
    [
      /^\/api\/v1\/story-contract\?template=[a-z][a-z0-9-]{0,63}(?:&version=[0-9A-Za-z.+-]{1,64})?$/,
      () => true,
    ],
  ];
  return Object.freeze({
    allows(method, url) {
      if (method !== "GET" || typeof url !== "string") return false;
      let target = url;
      if (!target.startsWith("/")) {
        if (!origin) return false;
        let parsed;
        try {
          parsed = new URL(target);
        } catch {
          return false;
        }
        if (parsed.origin !== origin) return false;
        target = parsed.pathname + parsed.search;
      }
      if (target.includes("..") || /%2f|%5c|\/\/|\\|#/i.test(target))
        return false;
      for (const [pattern, accept] of shapes) {
        const match = pattern.exec(target);
        if (match) return accept(match.slice(1));
      }
      return false;
    },
  });
}

/**
 * A bounded in-memory render cache (least recently used out), for one worker process. The
 * cache never stores who asked; see `renderCacheKey`.
 */
export function createMemoryRenderCache({ maxEntries = 500 } = {}) {
  const entries = new Map();
  return Object.freeze({
    get(key) {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key);
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, value);
      while (entries.size > maxEntries)
        entries.delete(entries.keys().next().value);
    },
    get size() {
      return entries.size;
    },
  });
}
