import { parseDesignYaml, MAX_THEME_LENGTH } from "./theme.mjs";
import { requireUuid } from "./facts.mjs";
import { referenceDiagnostic } from "./document-pins.mjs";
import { commandAudit, createServiceContext } from "./service-context.mjs";
import { StoreError } from "./store-errors.mjs";
import { uploadRefusal } from "./theme-artwork-services.mjs";
import {
  checkFontBytes,
  fontHeaderProblem,
  MAX_THEME_FONT_BYTES,
  themeFontFormat,
} from "../../src/spec/theme-font-rules.mjs";
import { typefaceHashes } from "../../src/spec/theme-typefaces.mjs";
import { withUsableTypefaces } from "../../src/spec/theme-resolution.mjs";
import { emitThemeRoot } from "../../src/spec/theme-css.mjs";

/**
 * DG-549 (part 1): the font files a theme's `typefaces` name. A theme names a file as
 * `file: sha256:<hash>`; the bytes live in the tenant's theme font store (migration 147), one
 * immutable row per content hash. Mirrors the theme artwork (theme-artwork-services.mjs).
 *
 * - Upload (`POST /api/v1/documents/{documentId}/theme-fonts`): whoever may edit the theme
 *   draft, the `document.write` decision on that theme document. Anyone else, an unknown
 *   document and a document of another kind are 404. The file is checked before the
 *   transaction: its own first bytes must say WOFF2, TrueType or OpenType, it holds at most
 *   8 MiB and its header must fit the file (src/spec/theme-font-rules.mjs). Identical bytes are
 *   stored once; uploading them again answers the same hash with `created: false`, no audit.
 * - Read (`GET /api/v1/theme-fonts?font=sha256:<hash>`, and the drawing address
 *   `/api/catalog/design-font/<hash>.<ext>`): any signed-in person of the tenant, like theme
 *   artwork: everyone signed in reads the Design tree, and the hash is a content address.
 * - Save check (`themeFontDiagnostics`): warnings, never a refusal. A file the tenant does not
 *   hold (`font-unknown`), a stored file whose header is damaged (`font-broken`). A family with
 *   no usable file falls back to the base font when the theme resolves
 *   (src/spec/theme-resolution.mjs `usableTypefaces`). A typeface's `source` and `licence` are
 *   information only (owner decision 2026-12-18): nothing checks or requires them.
 */
export const THEME_FONT_UPLOAD_ACTION = "theme-font.upload";
const FONT = /^sha256:([a-f0-9]{64})$/;
/** The most hashes one `themeFonts.known` call takes (repositories/theme-fonts.mjs). */
const KNOWN_BATCH = 256;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * The font of an upload, checked: `{ mediaType, bytes }`. `body` is `{ data }` (base64 of the
 * file, or a `data:font/...;base64,` URL: the JSON route and the MCP verb) or `{ bytes }` (the
 * multipart route). 400 for another shape, 413 over 8 MiB, 422 for a file that is not a font or
 * is damaged.
 */
export function checkThemeFont(body) {
  let bytes = body?.bytes instanceof Uint8Array ? body.bytes : null;
  if (!bytes) {
    const data =
      body &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      Object.keys(body).every((key) => key === "data") &&
      typeof body.data === "string"
        ? body.data.replace(/^data:[a-z0-9/+.-]*;base64,/i, "")
        : null;
    if (data === null || !BASE64.test(data))
      throw uploadRefusal(
        400,
        "Send the font as { data } holding the file in base64 (a WOFF2, TrueType or OpenType file).",
      );
    if (Math.floor((data.length * 3) / 4) > MAX_THEME_FONT_BYTES + 2)
      throw uploadRefusal(413, "The font file is larger than 8 MiB.");
    bytes = Buffer.from(data, "base64");
  }
  if (bytes.length > MAX_THEME_FONT_BYTES)
    throw uploadRefusal(413, "The font file is larger than 8 MiB.");
  const checked = checkFontBytes(bytes);
  if (checked.problem) throw uploadRefusal(422, checked.problem);
  return { mediaType: checked.mediaType, bytes };
}

const isMap = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The typefaces a theme value names: `{ family, files: [{ hash, weight, style }] }`
 * per family with a value (a family set to null retires it and names nothing).
 */
export function namedTypefaces(value) {
  const typefaces = value?.typefaces;
  if (!isMap(typefaces)) return [];
  const out = [];
  for (const [family, face] of Object.entries(typefaces)) {
    if (!isMap(face)) continue;
    const files = Array.isArray(face.files)
      ? face.files.flatMap((file) => {
          const match =
            isMap(file) && typeof file.file === "string"
              ? FONT.exec(file.file)
              : null;
          return match
            ? [{ hash: match[1], weight: file.weight, style: file.style }]
            : [];
        })
      : [];
    out.push({ family, files });
  }
  return out;
}

const typefacesIn = (text) =>
  namedTypefaces(
    parseDesignYaml(text, {
      code: "theme-yaml",
      what: "theme",
      limit: MAX_THEME_LENGTH,
    }).value,
  );

/** The distinct bare hashes of the font files a theme's `text` names. */
export const themeFontHashes = (text) => [
  ...new Set(
    typefacesIn(text).flatMap((face) => face.files.map((file) => file.hash)),
  ),
];

/** The fonts of `hashes` the tenant holds: a Map of hash to `{ mediaType, byteLength, head }`. */
export async function heldFonts(tx, { tenantId, hashes }) {
  if (!tx.themeFonts) throw new StoreError("unavailable");
  const held = new Map();
  for (let at = 0; at < hashes.length; at += KNOWN_BATCH)
    for (const [hash, font] of await tx.themeFonts.known({
      tenantId,
      hashes: hashes.slice(at, at + KNOWN_BATCH),
    }))
      held.set(hash, font);
  return held;
}

/** True when a held font (`{ head, byteLength }`, from `themeFonts.known`) passes the check. */
const sound = (font) =>
  Boolean(font?.head) && !fontHeaderProblem(font.head, font.byteLength);

/**
 * The hashes of `hashes` the tenant holds whose file passes the structural check: the files a
 * theme may draw from. Reads each file's header only.
 */
export async function usableFontHashes(tx, { tenantId, hashes }) {
  const held = await heldFonts(tx, { tenantId, hashes });
  return new Set([...held].filter(([, font]) => sound(font)).map(([h]) => h));
}

/**
 * The save diagnostics of a theme's `text` about its typefaces, all warnings: the save goes
 * on and the family falls back to the base font where it has no usable file.
 * - `font-unknown`: a file the tenant does not hold;
 * - `font-broken`: a stored file whose header does not fit it.
 * Text that does not parse, or names no typeface, has none here. `available` holds the bare
 * hashes of the files the caller stores with the theme (a restore, DG-549): they count as held
 * and whole, because they pass the upload's check before they are stored.
 */
export async function themeFontDiagnostics(
  tx,
  { tenantId, text, available = [] },
) {
  const faces = typefacesIn(text);
  if (!faces.length) return [];
  const out = [];
  const hashes = [
    ...new Set(faces.flatMap((face) => face.files.map((file) => file.hash))),
  ];
  if (!hashes.length) return out;
  const held = await heldFonts(tx, { tenantId, hashes });
  const broken = new Set(
    [...held].filter(([, font]) => !sound(font)).map(([hash]) => hash),
  );
  const present = new Set([...held.keys(), ...available]);
  for (const face of faces)
    for (const file of face.files) {
      const where = `typefaces.${face.family} (weight ${file.weight}, ${file.style})`;
      if (!present.has(file.hash))
        out.push(
          referenceDiagnostic(
            "font-unknown",
            "warning",
            `${where} names a font file that is not stored in Atlas (sha256:${file.hash}). Upload the file to this theme; until then the family is drawn with the base font.`,
          ),
        );
      else if (broken.has(file.hash))
        out.push(
          referenceDiagnostic(
            "font-broken",
            "warning",
            `${where} names a font file that is damaged (sha256:${file.hash}). Upload a whole copy of the file; until then it is not used.`,
          ),
        );
    }
  return out;
}

export function createThemeFontServices(config) {
  const c = createServiceContext(config),
    { store, settings } = c,
    tenantId = settings.tenantId;

  /** Whoever may write this theme: the `document.write` decision, then the theme kind (404). */
  async function writableTheme(tx, actor, documentId) {
    const state = await c.authenticate(tx, actor);
    const resource = { kind: "document", id: documentId };
    const facts = await c.load(tx, actor, state, "document.write", resource);
    c.decide(facts, actor, state.now, "document.write", resource);
    if (facts.documents?.[documentId]?.kind !== "theme")
      throw new StoreError("not-found");
    if (!tx.themeFonts) throw new StoreError("unavailable");
  }

  return Object.freeze({
    /** The same decision as `upload`, before a multipart body is read. */
    async authorizeUpload({ actor, documentId }) {
      requireUuid(documentId);
      await store.read((tx) => writableTheme(tx, actor, documentId));
    },
    /**
     * `{ actor, documentId, body, requestId }` → `{ font, format, mediaType, byteLength,
     * created }`. The file is checked first, then in one transaction: the session, the
     * `document.write` decision on the document (404 otherwise), the theme kind (404 for
     * another kind), the bytes and, when they were new, the audit row.
     */
    async upload({ actor, documentId, body, requestId }) {
      requireUuid(documentId);
      const audit = commandAudit(actor, THEME_FONT_UPLOAD_ACTION, requestId);
      const font = checkThemeFont(body);
      return store.transaction(async (tx) => {
        await writableTheme(tx, actor, documentId);
        const stored = await tx.themeFonts.put({
          tenantId,
          mediaType: font.mediaType,
          bytes: font.bytes,
          actorId: actor.id,
          requestId,
        });
        if (stored.created)
          await tx.audit.append({
            ...audit,
            resourceId: documentId,
            details: {
              font: `sha256:${stored.hash}`,
              mediaType: stored.mediaType,
              byteLength: font.bytes.length,
            },
          });
        return {
          font: `sha256:${stored.hash}`,
          format: themeFontFormat(stored.mediaType),
          mediaType: stored.mediaType,
          byteLength: font.bytes.length,
          created: stored.created,
        };
      });
    },
    /** `{ actor, font }` (`sha256:<hash>`) → `{ mediaType, bytes, hash }`, or null. */
    read({ actor, font }) {
      const match = typeof font === "string" ? FONT.exec(font) : null;
      if (!match) throw new StoreError("invalid-input");
      return store.read(async (tx) => {
        await c.authenticate(tx, actor);
        if (!tx.themeFonts) throw new StoreError("unavailable");
        return tx.themeFonts.get({ tenantId, hash: match[1] });
      });
    },
    /**
     * `{ actor, hashes }` → a Map of the held hashes to `{ mediaType, byteLength, usable }`,
     * `usable` false for a file whose header is damaged.
     */
    known({ actor, hashes }) {
      return store.read(async (tx) => {
        await c.authenticate(tx, actor);
        const held = await heldFonts(tx, { tenantId, hashes });
        return new Map(
          [...held].map(([hash, font]) => [
            hash,
            {
              mediaType: font.mediaType,
              byteLength: font.byteLength,
              usable: sound(font),
            },
          ]),
        );
      });
    },
  });
}

/**
 * DG-549 part 2: a presented resolution (`presentResolution`) with only the typeface files the
 * tenant holds whole: a family left without one is dropped and its role takes the base font
 * (`withUsableTypefaces`), the root re-emitted, so a surface never asks for a file that cannot
 * load. The save diagnostics (`themeFontDiagnostics`) already say which file is missing or
 * damaged. Unchanged without typefaces.
 */
export async function withStoredTypefaces(tx, { tenantId, presented }) {
  const hashes = typefaceHashes(presented?.effective?.typefaces);
  if (!hashes.length) return presented;
  const usable = await usableFontHashes(tx, { tenantId, hashes });
  const { typefaces, ...rest } = withUsableTypefaces(
    presented.effective,
    usable,
  );
  const effective = Object.keys(typefaces ?? {}).length
    ? { ...rest, typefaces }
    : rest;
  return { ...presented, effective, root: emitThemeRoot(effective) };
}
