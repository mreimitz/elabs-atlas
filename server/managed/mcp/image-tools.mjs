import { randomUUID } from "node:crypto";
import { IMAGE_CONTENT_TYPES } from "../asset-validation.mjs";
import { IMAGE_FETCH_LIMITS, ImageFetchError } from "../image-fetch.mjs";
import { MAX_LINK_URL_LENGTH as IMAGE_SOURCE_URL_MAX } from "../link-info.mjs";
import { writeError } from "../routes/domain.mjs";
import { TransportError } from "../routes/transport.mjs";
import { imageMarkdown, plainLabel } from "./document-tools.mjs";
import { ToolArgumentError } from "./errors.mjs";
import { contractField, uuid } from "./schemas.mjs";

/**
 * DG-313: `image_create`, the one MCP tool that adds a picture to Atlas. It
 * creates a new Image asset (kind `image`) in a folder from either the
 * picture's bytes (`data`, base64, with `mediaType`) or a public https
 * address the server downloads (`url`, image-fetch.mjs). It calls the image
 * asset adapter's `addImage` (routes/image-assets.mjs), which runs
 * `image-asset-services.mjs` `add`: the same upload check as the web upload
 * (`validateImageUpload`), the normal create policy on the folder, one
 * `image.add` audit row and an idempotency key. There is no HTTP twin.
 */

/** Largest picture sent as `data`, decoded (3 MiB). */
export const IMAGE_DATA_MAX_BYTES = 3 * 1024 * 1024;
/** Base64 characters of the largest `data` (padded). */
export const IMAGE_DATA_MAX_CHARS = 4 * Math.ceil(IMAGE_DATA_MAX_BYTES / 3);
/**
 * The other arguments, JSON-encoded at their worst (every character of
 * title, alt, caption, credit and sourceUrl, 6,048 in all, written as a
 * six-byte escape), rounded up.
 */
const FIELDS_BYTES = 40 * 1024;
/** The request body image_create takes, before the JSON-RPC envelope. */
export const IMAGE_CREATE_BODY_BYTES = IMAGE_DATA_MAX_CHARS + FIELDS_BYTES;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Advice for a refused download or picture; never the address's answer. */
const FETCH_HINTS = Object.freeze({
  unreachable:
    "Atlas could not download a picture from that address (it did not answer, answered with an error, redirected too often or is not public). Check the address in a browser, or send the picture as data.",
  "not-image":
    "That address did not answer with a PNG, JPEG, WebP or SVG picture. Use the address of the picture file itself, not of a page that shows it.",
  "too-large": `The picture is larger than ${IMAGE_FETCH_LIMITS.maxBytes.toLocaleString("en-US")} bytes. Use a smaller picture.`,
  "rate-limited":
    "Too many pictures were downloaded for this person. Wait retryAfterSeconds, or send the picture as data.",
  busy: "Several pictures are downloading at the moment. Retry after retryAfterSeconds.",
});

const UPLOAD_HINT =
  "The picture was refused by the same check as an upload in Atlas (see error). Send a well-formed PNG, JPEG, WebP or SVG whose mediaType matches its content.";

/** Decoded size of canonical, padded base64 text. */
function decodedLength(text) {
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  return (text.length / 4) * 3 - padding;
}

/**
 * The picture source of the arguments: exactly one of `data` with
 * `mediaType`, or `url`. Every refusal is a value-free argument issue.
 */
export function imageSource(args) {
  const hasData = Object.hasOwn(args, "data");
  const hasUrl = Object.hasOwn(args, "url");
  if (hasData === hasUrl)
    throw new ToolArgumentError([
      hasData
        ? "Pass either data (with mediaType) or url, not both."
        : "Pass the picture as data (base64, with mediaType) or as url (a public https address).",
    ]);
  if (hasUrl) {
    if (Object.hasOwn(args, "mediaType"))
      throw new ToolArgumentError([
        "mediaType: only with data; a downloaded picture's type is the one its address answers.",
      ]);
    return { kind: "url", url: args.url };
  }
  if (!Object.hasOwn(args, "mediaType"))
    throw new ToolArgumentError(["mediaType: required with data."]);
  const text = args.data;
  if (/^data:/i.test(text))
    throw new ToolArgumentError([
      "data: plain base64 of the file, without a data: URL prefix.",
    ]);
  if (!BASE64.test(text) || text.length % 4 !== 0)
    throw new ToolArgumentError([
      "data: must be standard base64 (A-Z, a-z, 0-9, + and /, padded with = to a multiple of 4 characters, no line breaks).",
    ]);
  if (decodedLength(text) > IMAGE_DATA_MAX_BYTES)
    throw new ToolArgumentError([
      `data: at most ${IMAGE_DATA_MAX_BYTES} bytes decoded; send a larger picture as url.`,
    ]);
  const bytes = Buffer.from(text, "base64");
  if (bytes.length === 0)
    throw new ToolArgumentError(["data: the picture is empty."]);
  return {
    kind: "data",
    bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length),
    mediaType: args.mediaType,
  };
}

/**
 * A refused picture or download, in the route vocabulary; else writeError.
 * DG-332: the download limits (the person's downloads per minute, the
 * process's downloads at once) are `image-download-limited` with
 * `retryAfterSeconds`, not the endpoint limiter's `capacity-exceeded`: only
 * a download by url waits, a picture sent as data does not.
 */
export function imageCreateError(error) {
  if (error instanceof ImageFetchError)
    switch (error.code) {
      case "too-large":
        return new TransportError(413, "request-too-large", error.message);
      case "rate-limited":
      case "busy":
        return new TransportError(429, "image-download-limited", error.message);
      default:
        // unreachable, not-image: the address gave no usable picture.
        return new TransportError(422, "validation-failed", error.message);
    }
  if (error?.name === "StoreError" && error.code === "invalid-upload") {
    const { status, code, message } = error.upload;
    return new TransportError(status, code, message);
  }
  return writeError(error);
}

/**
 * - `images`: the image asset adapter (routes/image-assets.mjs
 *   `imageAssetAdapter`) with `addImage`.
 * - `envelope(bytes)`: the request bound of tools.mjs.
 * - `addresses(documentId, kind)`: the web app addresses (tools.mjs).
 */
export function imageTools({ tool, envelope, images, addresses }) {
  return [
    tool({
      name: "image_create",
      whenNot: "a picture of one document's Media; use media.",
      errors: [
        "invalid-request",
        "not-found",
        "forbidden",
        "validation-failed",
        "conflict",
        "session-read-only",
        "image-download-limited",
        "request-too-large",
      ],
      result:
        "`{documentId, kind, folderId, title, etag, ref, markdown, idempotencyKey, viewUrl?}`",
      operation:
        "no HTTP twin: the image asset services' `add` (the upload check, `document.create`, `image.add` audit)",
      arguments:
        "**`folderId`**, **`title`**, `data` with `mediaType`, or `url` (exactly one), `alt`, `caption`, `credit`, `sourceUrl`, `idempotencyKey`, `editLive`",
      example: {
        folderId: "00000000-0000-4000-8000-000000000001",
        title: "Logo",
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        mediaType: "image/png",
      },
      title: "Add a picture",
      description: `Add a picture to Atlas as a new Image asset (kind "image") in folderId. Then use it: for a product's gallery or default image, create it in the product's own folder (product_get's folderId), then call product_gallery_set or product_set_default with its documentId; in a Markdown document, insert the returned markdown with document_write; in a story, write an image scene (ref ws/<documentId>, alt) with story verb write. To file a picture in one Markdown document's Media instead, use media verb upload. Send the picture as data (standard base64 of the file, no data: prefix, at most ${IMAGE_DATA_MAX_BYTES.toLocaleString("en-US")} bytes decoded) with mediaType, or as url: a public https address of the picture file on the default port, without user name or password, which Atlas downloads (at most ${IMAGE_FETCH_LIMITS.maxBytes.toLocaleString("en-US")} bytes, ${IMAGE_FETCH_LIMITS.maxRedirects} redirects and ${IMAGE_FETCH_LIMITS.timeoutMs / 1000} seconds; private, local and internal addresses are refused, and downloads per person are limited). Only PNG, JPEG, WebP and SVG are accepted, checked as an upload in Atlas is. title, alt, caption and credit go into the picture's descriptor; sourceUrl (where it came from) is kept in the audit record only. idempotencyKey (a UUID) makes a retry safe: the same key and arguments return the same picture; when omitted one is generated and returned, also with errors. diagram_trash deletes the picture. Returns {documentId, kind, folderId, title, etag, ref (ws/<documentId>), markdown (the Markdown image that shows it), idempotencyKey} and, when configured, viewUrl.`,
      kind: "write",
      // DG-343: with url, Atlas downloads from an address outside Atlas.
      annotations: { openWorldHint: true },
      maxBodyBytes: envelope(IMAGE_CREATE_BODY_BYTES),
      mapError: imageCreateError,
      limits: Object.freeze({
        dataBytes: IMAGE_DATA_MAX_BYTES,
        urlBytes: IMAGE_FETCH_LIMITS.maxBytes,
        urlTimeoutMs: IMAGE_FETCH_LIMITS.timeoutMs,
        urlRedirects: IMAGE_FETCH_LIMITS.maxRedirects,
        contentTypes: IMAGE_CONTENT_TYPES,
      }),
      properties: {
        folderId: uuid(
          "The folder the picture goes in; for a product's gallery, the product's own folderId.",
        ),
        title: contractField("PromoteImage", "title", {
          description: "The picture's title.",
        }),
        data: {
          type: "string",
          minLength: 4,
          maxLength: IMAGE_DATA_MAX_CHARS,
          description:
            "The picture file as standard base64 (no data: prefix, no line breaks). With mediaType; not with url.",
        },
        mediaType: {
          type: "string",
          enum: [...IMAGE_CONTENT_TYPES],
          description: "The type of the data's file.",
        },
        url: {
          type: "string",
          minLength: 1,
          maxLength: IMAGE_SOURCE_URL_MAX,
          description:
            "A public https address of the picture file for Atlas to download. Not with data.",
        },
        alt: contractField("PromoteImage", "alt", {
          description: "Alternative text: what the picture shows.",
        }),
        caption: contractField("PromoteImage", "caption", {
          description: "Caption shown with the picture.",
        }),
        credit: contractField("PromoteImage", "credit", {
          description: "Credit or source line of the picture.",
        }),
        sourceUrl: {
          type: "string",
          minLength: 1,
          maxLength: IMAGE_SOURCE_URL_MAX,
          description:
            "Where the picture came from (an http or https address), kept in the audit record.",
        },
        idempotencyKey: uuid(
          "A UUID that makes a retry safe; reuse the one returned with an error.",
        ),
      },
      required: ["folderId", "title"],
      errorExtra: (state) => ({
        ...(state.idempotencyKey
          ? { idempotencyKey: state.idempotencyKey }
          : {}),
        ...(state.hint ? { hint: state.hint } : {}),
        ...(state.retryAfterSeconds !== undefined
          ? { retryAfterSeconds: state.retryAfterSeconds }
          : {}),
      }),
      run: async ({ actor, args, requestId, state }) => {
        const idempotencyKey = args.idempotencyKey ?? randomUUID();
        state.idempotencyKey = idempotencyKey;
        const source = imageSource(args);
        const input = { title: args.title };
        for (const key of ["alt", "caption", "credit", "sourceUrl"])
          if (Object.hasOwn(args, key)) input[key] = args[key];
        let created;
        try {
          created = await images.addImage({
            actor,
            folderId: args.folderId,
            input,
            source,
            idempotencyKey,
            requestId,
          });
        } catch (error) {
          if (error instanceof ImageFetchError) {
            if (error.code === "disallowed")
              throw new ToolArgumentError([
                "url: use a public https address on the default port, without a user name or password.",
              ]);
            state.hint = FETCH_HINTS[error.code];
            if (error.retryAfterSeconds !== undefined)
              state.retryAfterSeconds = error.retryAfterSeconds;
          } else if (
            error?.name === "StoreError" &&
            error.code === "invalid-upload"
          )
            state.hint = UPLOAD_HINT;
          throw error;
        }
        const { value, etag } = created;
        const { viewUrl } = addresses(value.id, value.kind);
        return {
          documentId: value.id,
          kind: value.kind,
          folderId: value.folderId,
          title: value.title,
          etag,
          ref: `ws/${value.id}`,
          markdown: imageMarkdown(
            value.id,
            plainLabel(args.alt ?? value.title, "Picture"),
          ),
          idempotencyKey,
          // The picture's page in the web app; it has no drawing of its own.
          ...(viewUrl ? { viewUrl } : {}),
        };
      },
    }),
  ];
}
