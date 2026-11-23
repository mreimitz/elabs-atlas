/**
 * The Image asset descriptor (DG-145): the exact source text of a document of
 * kind `image`. It is a small YAML mapping with exactly these keys:
 *
 * - `asset` (required): the content hash of the one image object the Image
 *   asset links, exactly as asset_objects records it (`sha256:` followed by
 *   64 lowercase hexadecimal digits);
 * - `title`, `alt`, `caption`, `credit` (optional): strings of at most 500,
 *   1,000, 2,000 and 500 characters (Unicode code points).
 *
 * The whole text is UTF-8 of at most the registry's 8,000 bytes. It is read
 * with the server's bounded, alias-free YAML reader (safe-yaml.mjs), so the
 * time spent on any input is bounded; input beyond its bounds is a YAML
 * diagnostic, never an exception. DG-443: before that read, the text holds the
 * YAML write bounds of its kind (`yamlWriteProblem` with `YAML_WRITE_LIMITS`,
 * which a save already requires); a descriptor stored before them that is past
 * one is never parsed: it is unreadable YAML, its one diagnostic naming the
 * bound. Pure: no I/O.
 *
 * `inspectImageDescriptor(text)` returns `{ valid, diagnostics, asset, fields }`:
 * each diagnostic has the dialect inspection's shape (`stage`, `code`,
 * `severity`, `path`, `message`), with stage and code from the contract's
 * Diagnostic enums, at most one per problem; `asset` is the well-formed
 * `asset` hash, or null when it is missing or malformed. Whether that hash is
 * the one the revision links is the save's check (`imageLinkDiagnostics`),
 * because only the server knows the linked object. `fields` holds each
 * optional text field (`title`, `alt`, `caption`, `credit`) that is a string
 * within its limit, so readers show only well-formed text (DG-314).
 */
import { assetKind } from "./asset-kinds.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";

/** The most UTF-8 bytes a descriptor holds (the registry's image maxBytes). */
export const IMAGE_DESCRIPTOR_MAX_BYTES = assetKind("image").maxBytes;

/** The optional text fields and their limits in characters (code points). */
export const IMAGE_DESCRIPTOR_TEXT_LIMITS = Object.freeze({
  title: 500,
  alt: 1000,
  caption: 2000,
  credit: 500,
});

const KEYS = new Set(["asset", ...Object.keys(IMAGE_DESCRIPTOR_TEXT_LIMITS)]);
const HASH = /^sha256:[a-f0-9]{64}$/;

const issue = (code, message) => ({
  stage: "dialect",
  code,
  severity: "error",
  path: "",
  message,
});

const fail = (diagnostic) => ({
  valid: false,
  diagnostics: [diagnostic],
  asset: null,
  fields: {},
});

/** Code points of well-formed text: UTF-16 units less one per surrogate pair. */
const characters = (text) =>
  text.length - (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g)?.length ?? 0);

export function inspectImageDescriptor(text) {
  if (
    typeof text !== "string" ||
    text.length > IMAGE_DESCRIPTOR_MAX_BYTES ||
    Buffer.byteLength(text, "utf8") > IMAGE_DESCRIPTOR_MAX_BYTES ||
    Buffer.from(text, "utf8").toString("utf8") !== text
  )
    return fail(
      issue(
        "content-unreadable",
        `An image descriptor is UTF-8 text of at most ${IMAGE_DESCRIPTOR_MAX_BYTES} bytes.`,
      ),
    );
  const bound = yamlWriteProblem(text);
  let read = { ok: false };
  if (bound === null)
    try {
      read = safeYaml(text);
    } catch (error) {
      if (error?.code !== "read-budget-exceeded") throw error;
    }
  if (!read.ok)
    return fail(
      issue(
        "yaml-syntax",
        `The image descriptor is not readable YAML (no aliases, no duplicate keys, within the read limits).${
          bound === null ? "" : ` ${bound.message}`
        }`,
      ),
    );
  const value = read.value;
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return fail(
      issue(
        "wrong-type",
        "The image descriptor is a YAML mapping of asset, title, alt, caption and credit.",
      ),
    );
  const diagnostics = [];
  if (Object.keys(value).some((key) => !KEYS.has(key)))
    diagnostics.push(
      issue(
        "unknown-prop",
        "The image descriptor has a key other than asset, title, alt, caption and credit.",
      ),
    );
  let asset = null;
  if (!Object.hasOwn(value, "asset"))
    diagnostics.push(
      issue(
        "missing-field",
        "The image descriptor names its image object under asset.",
      ),
    );
  else if (typeof value.asset !== "string")
    diagnostics.push(
      issue(
        "wrong-field-type",
        "The image descriptor's asset is the image object's content hash, a string.",
      ),
    );
  else if (!HASH.test(value.asset))
    diagnostics.push(
      issue(
        "bad-ref",
        "The image descriptor's asset is sha256: followed by 64 lowercase hexadecimal digits.",
      ),
    );
  else asset = value.asset;
  const fields = {};
  for (const [key, limit] of Object.entries(IMAGE_DESCRIPTOR_TEXT_LIMITS)) {
    if (!Object.hasOwn(value, key)) continue;
    if (typeof value[key] !== "string")
      diagnostics.push(
        issue("wrong-field-type", `The image descriptor's ${key} is a string.`),
      );
    else if (characters(value[key]) > limit)
      diagnostics.push(
        issue(
          "out-of-range",
          `The image descriptor's ${key} has at most ${limit} characters.`,
        ),
      );
    else fields[key] = value[key];
  }
  return { valid: diagnostics.length === 0, diagnostics, asset, fields };
}

/**
 * The save's check that an Image asset's revision names the object it links
 * (DG-145): one error when the revision does not link exactly one object, or
 * when the descriptor's well-formed `asset` hash (from
 * `inspectImageDescriptor`) is not that object's content hash. A missing or
 * malformed hash is already the descriptor's own diagnostic. The diagnostics
 * have the contract's Diagnostic shape (no `path`), as the capture's
 * reference diagnostics do, so a revision with one is stored invalid.
 */
export function imageLinkDiagnostics(asset, linkedHashes) {
  const error = (message) => [
    { severity: "error", stage: "dependency", code: "ref-invalid", message },
  ];
  if (!Array.isArray(linkedHashes) || linkedHashes.length !== 1)
    return error("An Image asset links exactly one image object.");
  if (asset !== null && asset !== linkedHashes[0])
    return error(
      "The image descriptor's asset is not the content hash of the image object this Image asset links.",
    );
  return [];
}
