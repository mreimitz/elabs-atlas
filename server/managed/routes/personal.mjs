import { randomUUID } from "node:crypto";
import { defineRoutes } from "./table.mjs";
import { StoreError } from "../store-errors.mjs";
import {
  domainError,
  invalid,
  paginate,
  protectedRead,
  queryValue,
  UUID,
} from "./domain.mjs";
import { AREA_COMPLETE } from "../read-services.mjs";
import {
  DESIGN_EXPORT_FILES,
  DESIGN_EXPORT_FORMATS,
} from "../design-export.mjs";
import { attachmentDisposition } from "./file-imports.mjs";
import { TransportError } from "./transport.mjs";

// The most areas the adapter remembers as complete before it starts over.
const COMPLETE_AREAS = 10000;

/**
 * Personal, Shared and Public areas (DG-75 step 2, DG-73, DG-126):
 * `GET /api/v1/personal`, `GET /api/v1/shared` and `GET /api/v1/public`,
 * contract operations `getPersonalArea`, `listSharedFolders` and
 * `getPublicArea` ("Personal and Shared areas" and "Public area" in
 * docs/managed-platform-contract.md).
 *
 * Mounted from `routes/index.mjs`; composition builds
 * `dependencies.personal = personalAdapter(...)` over the write adapter's
 * folder services and the shared read services.
 *
 * Nothing here evaluates policy. Every page goes through the read services,
 * which recheck the session and authorize each folder in their own
 * transaction; the cursor only carries a position bound to the policy epoch
 * that transaction evaluated.
 */

/**
 * Transport-facing adapter.
 *
 * - `folderServices`: `createFolderServices(...)`, for the actor's own
 *   Personal area and the Public area, provisioned idempotently on the
 *   first page (`ensurePersonalArea`, `ensurePublicArea`), and the Catalog
 *   area (DG-299, `ensureCatalogArea`).
 * - `readServices`: `createManagedReadServices(...)` (`personal`, `shared`,
 *   `public`, `catalogArea`, `designArea`). A composition without the
 *   Catalog's (or the Design area's, DG-320) two services answers its route
 *   503.
 * - `pagination`, `tenantId`: the read adapter's public cursor pagination.
 * - `convertCatalog(actor)`: the composition's one-time catalog conversion
 *   (DG-129), awaited on the first Public page; it never throws.
 * - `deliverStarters(actor)`: the composition's delivery of starters a later
 *   release added (owner decision 2026-10-19), awaited on the first Public
 *   page after the catalog conversion; it never throws.
 * - `publishUnpublishedPublic(actor)`: the composition's one-time publication
 *   of what owners left unpublished in Public (owner decision 2026-11-04),
 *   started on the first Public page after the starters; it resolves once
 *   the run is decided and publishes in the background (production
 *   incident 2026-11-07), and it never throws.
 * - `starterCheck()`: DG-337 (owner decision 2026-11-11), the composition's
 *   starter delivery in two steps, so the Public page reads the delivery's
 *   facts in its own read transaction. Resolves null when no delivery is
 *   left for this process (the page then runs `deliverStarters` as above),
 *   else `{read(tx), deliver(actor)}`: `read` reads the facts in the page's
 *   transaction, `deliver` delivers from them (or from facts it reads
 *   itself when `read` did not finish) and resolves whether the page must
 *   be read again: the delivery may have written, failed, or another
 *   delivery ran between the page's read and this one (the page may
 *   predate it). Neither throws (`publicStarterCheck`).
 *
 * DG-337: once a first page found an area complete (its read marked
 * `AREA_COMPLETE`: the root exists and, for Public and Design, every fixed
 * child, in the tree of that read's policy epoch), the next first page of
 * this process reads first and provisions only when that read finds the
 * area missing or incomplete, so a steady-state page costs no provisioning
 * transaction. What gets provisioned, and the order of the Public page's
 * one-time steps before its read, are unchanged.
 */
export function personalAdapter({
  folderServices,
  readServices,
  pagination,
  tenantId,
  convertCatalog = async () => {},
  deliverStarters = async () => {},
  publishUnpublishedPublic = async () => {},
  starterCheck = async () => null,
  arrangement = null,
} = {}) {
  if (arrangement !== null && typeof arrangement?.placeWithin !== "function")
    throw new Error("Invalid managed personal area adapter configuration.");
  if (
    typeof folderServices?.ensurePersonalArea !== "function" ||
    typeof folderServices?.ensurePublicArea !== "function" ||
    typeof readServices?.personal !== "function" ||
    typeof readServices?.shared !== "function" ||
    typeof readServices?.public !== "function" ||
    typeof pagination?.begin !== "function" ||
    typeof pagination?.page !== "function" ||
    typeof starterCheck !== "function" ||
    typeof tenantId !== "string" ||
    !tenantId
  )
    throw new Error("Invalid managed personal area adapter configuration.");
  const complete = new Set();
  // The first page of an area: provisioning (`ensure`), then the one-time
  // steps (`after`), then the read. While the area is known complete: the
  // steps and the read only. When that read finds the area incomplete (a
  // 404 of a missing root, marked `AREA_COMPLETE` false) or a page does not
  // show it complete (marked false, or unmarked: a tenant past the cached
  // tree): provisioning and the read again, without repeating the steps.
  // So for an area that turns out missing or incomplete, the one-time steps
  // (convert, starters, publish) ran before this re-provisioning; that is
  // safe because each is idempotent or runs once per process and never
  // throws (see composition). Any other
  // failure, a 404 of a reader who may not see the root among them, is
  // answered as is and leaves what is known untouched.
  const incomplete = (answer) => answer?.[AREA_COMPLETE] === false;
  async function firstPage(key, { ensure, after = async () => {}, read }) {
    let stepsRan = false;
    if (complete.has(key)) {
      await after();
      stepsRan = true;
      let page;
      try {
        page = await read();
      } catch (error) {
        if (!incomplete(error)) throw error;
      }
      if (page?.[AREA_COMPLETE] === true) return page;
      complete.delete(key);
    }
    await ensure();
    if (!stepsRan) await after();
    const page = await read();
    if (page?.[AREA_COMPLETE] === true) {
      if (complete.size >= COMPLETE_AREAS) complete.clear();
      complete.add(key);
    }
    return page;
  }
  const refusedSwallowed = (promise) =>
    promise.catch((error) => {
      if (error?.code !== "forbidden") throw error;
    });
  return Object.freeze({
    tenantId,
    pagination,
    /**
     * The first page provisions the actor's Personal root if it is missing
     * (an audited policy write, never repeated; the area has no fixed
     * children since DG-297);
     * a continuation needs the root to exist already. During read-only
     * directory-outage grace the provisioning write is refused (503
     * `session-read-only`) and nothing is written; an already provisioned
     * area still reads normally.
     */
    async personal({ actor, position, limit }) {
      const read = () => readServices.personal({ actor, position, limit });
      if (position !== null) return read();
      return firstPage(`personal\u0000${actor?.id}`, {
        ensure: () =>
          folderServices.ensurePersonalArea({
            actor,
            // Audit request IDs are server-generated, never client-supplied.
            requestId: randomUUID(),
          }),
        read,
      });
    },
    /**
     * DG-300: each item of an authorized page carries `sharedPlacement`,
     * where it sits in the caller's own Shared with me (read from the
     * caller's rows only), when the arrangement services are composed.
     */
    async listShared({ actor, position, limit }) {
      if (arrangement === null)
        return readServices.shared({ actor, position, limit });
      // DG-337: the page's folders are placed in the page's own read
      // transaction (one transaction, not two).
      let items;
      const page = await readServices.shared(
        { actor, position, limit },
        {
          withinRead: async (tx, _actor, _now, answer) => {
            items = await arrangement.placeWithin(tx, actor, answer.items);
          },
        },
      );
      return { ...page, items };
    },
    /**
     * The first page lets an administrator provision the Public area when it
     * is missing or incomplete (audited policy writes, never repeated).
     * Anyone else is refused there, which this page swallows: the read below
     * answers the existing area, or 404 while nobody has provisioned it.
     */
    async public({ actor, position, limit }) {
      const read = () => readServices.public({ actor, position, limit });
      if (position !== null) return read();
      // The starters and the catch-up publication run once per request,
      // whichever read of `firstPage` comes first.
      let stepsRan = false;
      async function page() {
        if (stepsRan) return read();
        stepsRan = true;
        const check = await starterCheck();
        if (!check) {
          // An administrator's first read adds the starters a later release
          // shipped to a completed starter content (once each).
          await deliverStarters(actor);
          // Owner decision 2026-11-04: then what owners left unpublished in
          // Public before their saves published themselves (once per start,
          // in the background: the read never waits for the publishing).
          await publishUnpublishedPublic(actor);
          return read();
        }
        // DG-337 (owner decision 2026-11-11): the delivery's facts are read
        // in the page's own read transaction, after its answer. The page is
        // read again, after the delivery and the catch-up publication, as
        // the read followed them before, when the delivery may have written
        // (an administrator's) or failed, or when another request's delivery
        // ran between the page's read and this one (before, the page waited
        // for it and showed what it added). The catch-up waits only for its
        // decision and publishes in the background, so no page read showed
        // its publications before either; starting it after the page's read
        // leaves what a page shows unchanged. Once the delivery is done
        // (`check` null), a Public first page is one read transaction.
        let answer;
        try {
          answer = await readServices.public(
            { actor, position, limit },
            { withinRead: (tx) => check.read(tx) },
          );
        } catch (error) {
          await check.deliver(actor);
          await publishUnpublishedPublic(actor);
          throw error;
        }
        const wrote = await check.deliver(actor);
        await publishUnpublishedPublic(actor);
        return wrote ? read() : answer;
      }
      return firstPage("public", {
        ensure: () =>
          refusedSwallowed(
            folderServices.ensurePublicArea({ actor, requestId: randomUUID() }),
          ),
        // DG-129: an administrator's first read converts today's catalog
        // into Public/Catalog documents (once; never fails the read).
        after: () => convertCatalog(actor),
        read: page,
      });
    },
    /**
     * The Catalog area (DG-299), as `public` reads Public: the first page
     * lets an administrator provision the Catalog root when a database never
     * had one (anyone else's refusal is swallowed; the read answers the
     * existing root or 404), then runs the one-time catalog conversion.
     */
    async catalogArea({ actor, position, limit }) {
      if (
        typeof folderServices.ensureCatalogArea !== "function" ||
        typeof readServices.catalogArea !== "function"
      )
        throw new StoreError("unavailable");
      const read = () => readServices.catalogArea({ actor, position, limit });
      if (position !== null) return read();
      return firstPage("catalog", {
        ensure: () =>
          refusedSwallowed(
            folderServices.ensureCatalogArea({
              actor,
              requestId: randomUUID(),
            }),
          ),
        after: () => convertCatalog(actor),
        read,
      });
    },
    /**
     * The Design area (DG-320), as `public` reads Public: the first page lets
     * an administrator provision the Design root and its three sections when
     * they are missing (anyone else's refusal is swallowed; the read answers
     * the existing area or 404). A composition without the Design area's two
     * services answers its route 503.
     */
    async designArea({ actor, position, limit, include }) {
      if (
        typeof folderServices.ensureDesignArea !== "function" ||
        typeof readServices.designArea !== "function"
      )
        throw new StoreError("unavailable");
      // DG-625: `include` only when asked for, so the read's closed input
      // stays as it was for every other caller (MCP `area` among them).
      const read = () =>
        readServices.designArea({
          actor,
          position,
          limit,
          ...(include === undefined ? {} : { include }),
        });
      if (position !== null) return read();
      return firstPage("design", {
        ensure: () =>
          refusedSwallowed(
            folderServices.ensureDesignArea({ actor, requestId: randomUUID() }),
          ),
        read,
      });
    },
    /**
     * DG-603: the design systems the actor may read; 503 without the read service. DG-619:
     * `view: "names"` answers only their names.
     */
    async designSystems({ actor, view }) {
      if (typeof readServices.designSystems !== "function")
        throw new StoreError("unavailable");
      return readServices.designSystems({
        actor,
        ...(view === undefined ? {} : { view }),
      });
    },
    /**
     * DG-603: one design system's overview; 503 without the read service. DG-625:
     * `view: "without-usage"` leaves its usage counts out.
     */
    async designSystem({ actor, system, view }) {
      if (typeof readServices.designSystem !== "function")
        throw new StoreError("unavailable");
      return readServices.designSystem({
        actor,
        system,
        ...(view === undefined ? {} : { view }),
      });
    },
    /**
     * DG-607: one design system as DESIGN.md; DG-628: or as `format` css, tokens-json or
     * brand-pack. 503 without the read service.
     */
    async designSystemExport({ actor, system, format }) {
      if (typeof readServices.designSystemExport !== "function")
        throw new StoreError("unavailable");
      return readServices.designSystemExport({
        actor,
        system,
        ...(format === undefined ? {} : { format }),
      });
    },
  });
}

// The personal adapter stands in for the read adapter the shared wrapper
// expects, so its ordered checks (cookie 401, services 503, identity
// recheck, query validation) apply unchanged and a missing adapter is 503.
const withPersonal = (wrapped) => (context) =>
  wrapped({
    ...context,
    dependencies: {
      ...context.dependencies,
      reads: context.dependencies?.personal,
    },
  });

/**
 * GET /api/v1/personal: `{root: Folder, children: FolderPage}` with the
 * root folder's ETag. `children` are the readable child folders of the
 * actor's Personal root, one opaque-cursor page; a continuation repeats the
 * current root. Documents in the area, including private copies, are listed
 * by the existing `GET /api/v1/documents?view=mine&folderId=...`.
 */
const getPersonalArea = protectedRead(
  { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
  async ({ actor, query, reads }) => {
    let root;
    const children = await paginate({
      actor,
      reads,
      purpose: "personal.children",
      filters: {},
      query,
      list: async ({ position, limit }) => {
        const { root: current, ...page } = await reads.personal({
          actor,
          position,
          limit,
        });
        root = current;
        return page;
      },
    });
    return { body: { root: root.value, children }, etag: root.etag };
  },
);

/**
 * GET /api/v1/shared: FolderPage of the top-most folders shared with the
 * actor (team roots and colleagues' shared Personal folders), excluding the
 * actor's own Personal tree. Hidden folders are never counted.
 */
const listSharedFolders = protectedRead(
  { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
  async ({ actor, query, reads }) => ({
    body: await paginate({
      actor,
      reads,
      purpose: "shared.list",
      filters: {},
      query,
      list: ({ position, limit }) =>
        reads.listShared({ actor, position, limit }),
    }),
  }),
);

/**
 * GET /api/v1/public: `{root: Folder, children: FolderPage}` with the Public
 * root's ETag (DG-126). `children` are the readable child folders of the
 * Public root, its fixed children first by id order of the scan; a
 * continuation repeats the current root.
 */
const getPublicArea = protectedRead(
  { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
  async ({ actor, query, reads }) => {
    let root;
    const children = await paginate({
      actor,
      reads,
      purpose: "public.children",
      filters: {},
      query,
      list: async ({ position, limit }) => {
        const { root: current, ...page } = await reads.public({
          actor,
          position,
          limit,
        });
        root = current;
        return page;
      },
    });
    return { body: { root: root.value, children }, etag: root.etag };
  },
);

/**
 * GET /api/v1/catalog-area: `{root: Folder, children: FolderPage}` with the
 * Catalog root's ETag (DG-299), exactly as GET /api/v1/public answers for
 * Public. Everyone signed in reads it through the root's grant.
 */
const getCatalogArea = protectedRead(
  { query: { cursor: queryValue.cursor, limit: queryValue.limit } },
  async ({ actor, query, reads }) => {
    let root;
    const children = await paginate({
      actor,
      reads,
      purpose: "catalog-area.children",
      filters: {},
      query,
      list: async ({ position, limit }) => {
        const { root: current, ...page } = await reads.catalogArea({
          actor,
          position,
          limit,
        });
        root = current;
        return page;
      },
    });
    return { body: { root: root.value, children }, etag: root.etag };
  },
);

/**
 * GET /api/v1/design-area: `{root: Folder, children: FolderPage}` with the
 * Design root's ETag (DG-320), exactly as GET /api/v1/public answers for
 * Public. Everyone signed in reads it through the root's grant. DG-325 adds
 * `viewer` (administrator, and per listed section whether the caller may
 * change it and its named design owners) and the tenant's `defaults`; DG-547
 * adds `packages`, the current theme packages the caller may read. DG-625:
 * `include=designs` adds `designs`, each listed section's published designs
 * the caller may read with their text, read in the same request, so the
 * overview waits on one request instead of three stages.
 */
const getDesignArea = protectedRead(
  {
    query: {
      cursor: queryValue.cursor,
      limit: queryValue.limit,
      include: queryValue.oneOf("designs"),
    },
  },
  async ({ actor, query, reads }) => {
    let root, viewer, defaults, packages, designs;
    const children = await paginate({
      actor,
      reads,
      purpose: "design-area.children",
      filters: {},
      query,
      list: async ({ position, limit }) => {
        const {
          root: current,
          viewer: who,
          defaults: chosen,
          packages: released,
          designs: listed,
          ...page
        } = await reads.designArea({
          actor,
          position,
          limit,
          ...(query.include === undefined ? {} : { include: query.include }),
        });
        root = current;
        viewer = who;
        defaults = chosen;
        packages = released;
        designs = listed;
        return page;
      },
    });
    return {
      body: {
        root: root.value,
        children,
        // DG-325: present whenever the read services serve them.
        ...(viewer ? { viewer } : {}),
        ...(defaults ? { defaults } : {}),
        ...(packages ? { packages } : {}),
        // DG-625: only when asked for (`include=designs`).
        ...(designs ? { designs } : {}),
      },
      etag: root.etag,
    };
  },
);

/**
 * GET /api/v1/design-systems: `DesignSystemList` (DG-603), every theme package
 * whose current publication the caller may read, and the built-in `base`.
 * DG-619: `view=names` answers `DesignSystemNames`, only their names, without
 * counting usage over all readable content (the sidebar's list).
 */
const listDesignSystems = protectedRead(
  { query: { view: queryValue.oneOf("names") } },
  async ({ actor, query, reads }) => ({
    body: await reads.designSystems({
      actor,
      ...(query.view === undefined ? {} : { view: query.view }),
    }),
  }),
);

/**
 * GET /api/v1/design-systems/{system}: one `DesignSystem` (DG-603). `system`
 * is a package document ID or `base`; anything else is 400 after the session
 * check, and an unknown or unreadable package is 404, never 403.
 * DG-625: `view=without-usage` answers `DesignSystemWithoutUsage`, the same
 * system without counting where it is used (the page draws from it first).
 */
const getDesignSystem = (context) =>
  protectedRead(
    { query: { view: queryValue.oneOf("without-usage") } },
    async ({ actor, query, reads }) => {
      const system = context.params?.system;
      if (system !== "base" && !UUID.test(system ?? "")) throw invalid();
      return {
        body: await reads.designSystem({
          actor,
          system,
          ...(query.view === undefined ? {} : { view: query.view }),
        }),
      };
    },
  )({ ...context, params: {} });

/**
 * DG-607, DG-628: the export formats this route answers (`DESIGN_EXPORT_FORMATS`: design-md,
 * css, tokens-json, brand-pack). A missing `format`, or any other value, is 400
 * `invalid-request` naming them, after the session check.
 */
const unsupportedFormat = () =>
  new TransportError(
    400,
    "invalid-request",
    `Unsupported export format; the accepted formats are ${DESIGN_EXPORT_FORMATS.join(", ")}.`,
  );

/**
 * DG-628: a brand pack past `MAX_BRAND_PACK_BYTES` (design-export.mjs `BrandPackTooLargeError`)
 * is 413 `request-too-large`, never a part of the archive; everything else maps as every
 * domain read does. The MCP design facade's read verb maps its errors through this too.
 */
export function designExportError(error) {
  if (error?.name === "BrandPackTooLargeError")
    return new TransportError(413, "request-too-large", error.message);
  return domainError(error);
}

/**
 * One export as an attachment the browser neither sniffs nor runs, never cached: `text` (DESIGN.md,
 * CSS, tokens JSON) or `archive` (the brand pack's zip bytes), with the format's media type and
 * file name (`DESIGN_EXPORT_FILES`). Every format carries the same security headers.
 */
function sendDesignExport(req, res, { format, text, archive }) {
  const { filename, mediaType } = DESIGN_EXPORT_FILES[format];
  const body = archive ?? Buffer.from(text, "utf8");
  res.writeHead(200, {
    "Content-Type": mediaType,
    "Content-Length": String(body.length),
    "Content-Disposition": attachmentDisposition(filename),
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Cache-Control": "no-store",
  });
  res.end(req.method === "HEAD" ? undefined : body);
}

/**
 * GET /api/v1/design-systems/{system}/export?format=<format>: one design system as DESIGN.md
 * (DG-607, `getDesignSystemExport`), or (DG-628) as CSS variables (`css`, design-system.css),
 * W3C design tokens JSON (`tokens-json`, design.tokens.json) or a brand pack (`brand-pack`,
 * brand-pack.zip), written from the same read as `getDesignSystem` with the same permissions:
 * `system` is a package document ID or `base` (else 400 after the session check), and an
 * unknown or unreadable package is 404, never 403. A brand pack past its bound is 413
 * `request-too-large`. Every answer is an attachment with `Cache-Control: no-store`.
 */
const getDesignSystemExport = (context) =>
  protectedRead(
    {
      query: { format: (value) => value },
      answer: sendDesignExport,
      mapError: designExportError,
    },
    async ({ actor, query, reads }) => {
      const system = context.params?.system;
      if (system !== "base" && !UUID.test(system ?? "")) throw invalid();
      const format = query.format;
      if (!DESIGN_EXPORT_FORMATS.includes(format)) throw unsupportedFormat();
      return {
        format,
        ...(await reads.designSystemExport({ actor, system, format })),
      };
    },
  )({ ...context, params: {} });

/** Personal, Shared, Public, Catalog and Design area reads (DG-75 step 2, DG-126, DG-299, DG-320). */
export const personalRoutes = defineRoutes([
  {
    name: "personal-get",
    method: "GET",
    path: "/api/v1/personal",
    handler: withPersonal(getPersonalArea),
  },
  {
    name: "shared-list",
    method: "GET",
    path: "/api/v1/shared",
    handler: withPersonal(listSharedFolders),
  },
  {
    name: "public-get",
    method: "GET",
    path: "/api/v1/public",
    handler: withPersonal(getPublicArea),
  },
  {
    name: "catalog-area-get",
    method: "GET",
    path: "/api/v1/catalog-area",
    handler: withPersonal(getCatalogArea),
  },
  {
    name: "design-area-get",
    method: "GET",
    path: "/api/v1/design-area",
    handler: withPersonal(getDesignArea),
  },
  {
    name: "design-systems-list",
    method: "GET",
    path: "/api/v1/design-systems",
    handler: withPersonal(listDesignSystems),
  },
  {
    name: "design-system-get",
    method: "GET",
    path: "/api/v1/design-systems/{system}",
    handler: withPersonal(getDesignSystem),
  },
  {
    name: "design-system-export",
    method: "GET",
    path: "/api/v1/design-systems/{system}/export",
    handler: withPersonal(getDesignSystemExport),
  },
]);
