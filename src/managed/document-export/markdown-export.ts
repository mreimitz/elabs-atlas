/**
 * DG-141 step 4: a document exported as "Markdown (zip)": one zip holding
 * the flattened `.md` and, beside it, a file per figure and per attached
 * image, so it reads well in any Markdown viewer and can go to a customer.
 * Built in the browser; nothing is sent anywhere.
 *
 *   buildMarkdownExport(input) -> Promise<{ blob, fileName, notes, markdown, entries, plan, truncated }>
 *
 * Input (`MarkdownExportInput`):
 * - `plan`: `planFlatten`'s plan of the document (includes expanded) as the
 *   person reads it; `audience`: `"internal"` or `"customer"` (the caller
 *   turns a missing front-matter `audience` into `"internal"`). Anything but
 *   exactly `"internal"` is a customer export, for the text, the figures and
 *   the images alike (the figures' own drawer would draw an unknown audience
 *   as internal).
 * - `read` (and optional `readCatalog`): the part readers `exportFlatten`
 *   takes (a part's source text as the person reads it, or undefined).
 * - `drawFigure`: the figure drawer (`figure-files.ts`; default
 *   `drawFigureFiles`, the reading page's figures as SVG and PNG).
 * - `fetchImage` and `imageSource`: the attached-image fetcher (default
 *   `fetchAssetImage`) and where the root's own images come from (the
 *   reading page's `AssetSource`, `assetSourceOf(references)`), see
 *   `attached-images.ts`.
 * - `cover`: `{ title, customer?, author?, version?, date }`, computed by the
 *   caller; `exportedAt`: the export time, written as every entry's time.
 * - `budget`: the flattening's output budget in bytes (default
 *   `exportFlatten`'s).
 * - `signal`: aborts the drawing and fetching (rejects with its reason).
 *
 * What is written:
 * - The text is `exportFlatten`'s (customer-flatten.ts): includes inlined,
 *   guidance gone, and for a customer every internal part gone (or the
 *   export refused with `CustomerExportError`, passed on unchanged).
 * - A diagram slot that can be drawn becomes its heading, the figure link
 *   `![caption or title](figures/<n>-<slug>.png)` and the override body (if
 *   any); a story step slot its heading, the figure and the step's text; a
 *   whole story its heading, the diagram's figure and its steps. Each figure
 *   is drawn at the embed's lens (`lens=`, else technical; a story's is
 *   technical) for the export's audience, in the light theme, and written
 *   as `figures/<n>-<slug>.png` and `.svg` (the SVG through `staticSvg`: no
 *   reference to another document, no canvas-only attribute). Only a figure
 *   the finished text links is written: the budget can replace a drawn slot
 *   by its note afterwards. A figure that cannot be drawn
 *   (any error, `FigureUnsupportedError` included) keeps the default text and
 *   writes no file; a customer export never falls back to another audience.
 *   Element and catalog cards keep their default card text. `exportFlatten`
 *   asks for no figure of anything the customer text left out.
 * - The stored front matter is dropped; the file starts with a front-matter
 *   block of the cover fields that are present (title, customer, author,
 *   version, date) and nothing else.
 * - Each attached image (`asset:<id>`) the person can read is written once as
 *   `images/<n>-<alt>.<ext>` (one of the four types the server stores) and
 *   every link to it points there; one that cannot be fetched is replaced by
 *   `FLATTEN_NOTES.unavailable`.
 * - DG-155: each Image asset picture (`![alt](ws/<id>)`, DG-145) is written
 *   through `resolveImage` (the picture of that Image asset document as the
 *   person reads it), once per asset document, as `images/<n>-<alt>.<ext>`,
 *   and every link to it points there; one that `resolveImage` does not find
 *   (the person may not read it) or that cannot be fetched is replaced by
 *   `FLATTEN_NOTES.unavailable`. Any `ws/` Image asset follows this one rule,
 *   whatever links it.
 * - DG-261: a `::project` slot is flatten's line `**<name>** (<type>, <stage>)
 *   — <summary>`; when the project file names a logo (`image: ws/<id>`) and
 *   `resolveImage` finds the Image asset's picture as the person reads it,
 *   the logo is written as the Image asset's file (the same one, DG-155) and
 *   linked as its own block just above that line. A logo that cannot be
 *   resolved or fetched leaves the line alone (a project's logo is
 *   decoration: no note). As for figures, only a logo the finished text
 *   links is written.
 * - DG-258: a `::product` slot (every `show` form) is flatten's line
 *   `**<name>** — <summary>`; its default icon (`defaults.icon: ws/<id>`)
 *   is written and linked above that line exactly as a project's logo is.
 * - DG-252: a gallery is a list of its figures (`galleryFigures`,
 *   customer-plan.ts): its caption a bold line, then each item as its own
 *   block, a diagram, story or element item as above and an `::image` item
 *   as a picture (an `asset:` one written as an image file, as below).
 * - `notes`: one per restricted or unavailable part, include, budget cut or
 *   image left out, in document order (the menu warns with them); the text
 *   holds flatten's one-line note in each place.
 * - Every name comes from a title through `safeStem` (safe-names.ts); the
 *   zip's name is the `.md`'s with `.zip`.
 */
import {
  FLATTEN_NOTES,
  digestProduct,
  digestProject,
  inlineText,
  partKey,
  quotedText,
} from "../../../server/managed/document-flatten.mjs";
import { documentBodyStart } from "../../../server/managed/document-references.mjs";
import type {
  CatalogLookupFn,
  FlattenNoteKey,
  FlattenPlan,
  FlattenSlot,
  FlattenTarget,
} from "../../../server/managed/document-flatten.mjs";
import type { FigureLens, FigureRequest } from "../figures/figure-renderer";
import type { AssetSource } from "../document-assets";
import { lookOf } from "../document-embeds";
import { zipBlob, type ZipEntry } from "../../io/zip";
import { exportFlatten } from "./customer-flatten";
import type { ExportAudience } from "./customer-plan";
import {
  clearFigureFiles,
  drawFigureFiles,
  staticSvg,
  type FigureDrawer,
} from "./figure-files";
import {
  IMAGE_EXTENSIONS,
  attachedImages,
  checkedImage,
  workspaceImages,
  fetchAssetImage,
  imageSources,
  type ImageFetcher,
  type ImageRequest,
} from "./attached-images";
import { entryNamer, markdownPath, safeStem } from "./safe-names";

/** What a refused customer export rejects with (`exportFlatten`'s, unchanged). */
export { CustomerExportError } from "./customer-plan";

export interface CoverFields {
  title: string;
  customer?: string | null;
  author?: string | null;
  version?: string | null;
  /** A string as written, or a date written as its local `YYYY-MM-DD`. */
  date: string | Date;
}

export interface MarkdownExportInput {
  plan: FlattenPlan;
  audience: ExportAudience;
  read: (target: FlattenTarget) => Promise<string | undefined>;
  readCatalog?: () => Promise<CatalogLookupFn | null>;
  drawFigure?: FigureDrawer;
  fetchImage?: ImageFetcher;
  /** Where the root's own attached images come from; null: the document route. */
  imageSource?: AssetSource | null;
  /**
   * DG-261, DG-155: the picture of an Image asset document (a project's logo, a `ws/<id>` image
   * of the text) as the person reads it, or null; without it no logo is written and every `ws/`
   * image of the text is the unavailable note.
   */
  resolveImage?: (
    documentId: string,
    signal?: AbortSignal,
  ) => Promise<ImageRequest | null>;
  cover: CoverFields;
  exportedAt: Date;
  budget?: number;
  signal?: AbortSignal;
}

export interface ExportNote {
  kind: FlattenNoteKey;
  /** The note as the text holds it. */
  text: string;
  /** A part (figure, card, include) or an attached image. */
  what: "part" | "image";
}

export interface MarkdownExport {
  blob: Blob;
  /** `<title>.zip`. */
  fileName: string;
  notes: ExportNote[];
  /** The `.md` as written. */
  markdown: string;
  /** The archive's entry names, the `.md` first. */
  entries: string[];
  /** The plan written out (`exportPlan`'s): the parts the export holds. */
  plan: FlattenPlan;
  truncated: boolean;
}

const COVER_KEYS = ["title", "customer", "author", "version", "date"] as const;
const COVER_MAX_CHARS = 500;
const LONE_SURROGATE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
/** What a YAML double-quoted scalar must not hold raw (YAML 1.1 line breaks, C1, BOM, noncharacters). */
const YAML_UNSAFE = new RegExp(
  "[\\u007f-\\u009f\\u2028\\u2029\\ufeff\\ufffe\\uffff]",
  "g",
);

function yamlString(value: string): string {
  const clean = [...value.replace(LONE_SURROGATE, "�").trim()]
    .slice(0, COVER_MAX_CHARS)
    .join("");
  return JSON.stringify(clean).replace(
    YAML_UNSAFE,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function localDate(date: Date): string {
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The front-matter block of the cover fields present. */
export function coverFrontMatter(cover: CoverFields): string {
  const lines = ["---"];
  for (const key of COVER_KEYS) {
    const raw = cover[key];
    const value = raw instanceof Date ? localDate(raw) : raw;
    if (typeof value === "string" && value.trim() !== "")
      lines.push(`${key}: ${yamlString(value)}`);
  }
  lines.push("---");
  return lines.length > 2 ? `${lines.join("\n")}\n` : "";
}

/** The text after the stored front matter, without the blank lines that lead it. */
function bodyOf(markdown: string): string {
  return markdown
    .slice(documentBodyStart(markdown))
    .replace(/^(?:[ \t]*\r?\n)+/, "");
}

const blocks = (...parts: string[]) =>
  parts.filter((part) => part !== "").join("\n\n");

function figureRequest(
  slot: FlattenSlot,
  target: FlattenTarget,
  audience: ExportAudience,
): FigureRequest {
  const story = slot.directive.name === "story";
  const lens: FigureLens =
    !story && slot.directive.attributes.lens === "visual"
      ? "visual"
      : "technical";
  const step = slot.directive.fragment.step;
  return {
    part: {
      documentId: target.documentId,
      revisionId: target.revisionId,
      publicationId: target.publicationId ?? null,
    },
    lens,
    ...(step !== undefined ? { step } : {}),
    audience,
    theme: "light",
    // DG-177: the picture the page shows, with the reference's own look.
    look: lookOf(slot.directive.attributes),
  };
}

function abortReason(signal: AbortSignal): unknown {
  return (
    signal.reason ?? new DOMException("The export was cancelled.", "AbortError")
  );
}

/** The document as a Markdown zip. See the module comment. */
export async function buildMarkdownExport(
  input: MarkdownExportInput,
): Promise<MarkdownExport> {
  const { signal } = input;
  // Fail closed: one audience for the text, the figures and the images.
  const audience: ExportAudience =
    input.audience === "internal" ? "internal" : "customer";
  const aborted = () => {
    if (signal?.aborted) throw abortReason(signal);
  };
  aborted();
  const draw = input.drawFigure ?? drawFigureFiles;
  const fetchImage = input.fetchImage ?? fetchAssetImage;
  const name = entryNamer();
  const figureFiles: { link: string; files: ZipEntry[] }[] = [];
  const imageFiles: ZipEntry[] = [];
  const assetFiles: { link: string; file: ZipEntry }[] = [];
  const refused = new Set<string>();
  /** DG-261, DG-258: each project or product file's text by part key, for its logo or icon. */
  const profileTexts = new Map<string, string>();
  const profileKeys = new Set(
    input.plan.slots.flatMap((slot) =>
      slot.state === "part" &&
      (slot.directive.name === "project" ||
        slot.directive.name === "product") &&
      slot.key
        ? [slot.key]
        : [],
    ),
  );
  let images = 0;
  let catalog: CatalogLookupFn | null | undefined;

  // Figures: one pair of files per distinct request, numbered in order.
  const drawn = new Map<string, string | null>();
  let figures = 0;
  const figure = async (
    request: FigureRequest,
    title: string | undefined,
  ): Promise<string | null> => {
    const key = JSON.stringify(request);
    if (drawn.has(key)) return drawn.get(key)!;
    let result: unknown;
    try {
      result = await draw(request, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      result = null;
    }
    aborted();
    const svg = (result as { svg?: unknown } | null)?.svg;
    const png = (result as { png?: unknown } | null)?.png;
    if (typeof svg !== "string" || !(png instanceof Uint8Array)) {
      drawn.set(key, null);
      return null;
    }
    figures += 1;
    const stem = `${figures}-${safeStem(title, "figure")}`;
    const pngName = name("figures", stem, "png");
    figureFiles.push({
      link: `](${markdownPath(pngName)})`,
      files: [
        { name: pngName, data: png },
        { name: name("figures", stem, "svg"), data: staticSvg(svg) },
      ],
    });
    drawn.set(key, pngName);
    return pngName;
  };

  // DG-261, DG-155: Image asset pictures (a project's logo, a `ws/` image of the text), one file
  // per Image asset document, numbered with the images; the first use names it.
  const assets = new Map<string, string | null>();
  const imageAsset = async (
    documentId: string,
    title: string,
    fallbackStem: string,
  ): Promise<string | null> => {
    if (assets.has(documentId)) return assets.get(documentId)!;
    let request: ImageRequest | null = null;
    try {
      request = input.resolveImage
        ? await input.resolveImage(documentId, signal)
        : null;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    aborted();
    const image = request
      ? checkedImage(await fetchImage(request, signal))
      : null;
    aborted();
    let path: string | null = null;
    if (image) {
      images += 1;
      path = name(
        "images",
        `${images}-${safeStem(title, fallbackStem)}`,
        IMAGE_EXTENSIONS[image.contentType],
      );
      assetFiles.push({
        link: `](${markdownPath(path)})`,
        file: { name: path, data: image.bytes },
      });
    }
    assets.set(documentId, path);
    return path;
  };

  const renderSlot = async (
    slot: FlattenSlot,
    fallback: () => string,
  ): Promise<string | null> => {
    const kind = slot.directive.name;
    if (slot.state !== "part" || !slot.target) return null;
    if (kind === "project") {
      const text = slot.key ? profileTexts.get(slot.key) : undefined;
      const digest = text === undefined ? null : digestProject(text);
      if (!digest?.ok || !digest.image) return null;
      const title = digest.name || slot.target.title || "Project";
      const path = await imageAsset(digest.image.slice(3), title, "logo");
      if (path === null) return null;
      return blocks(
        `![${inlineText(title)}](${markdownPath(path)})`,
        fallback(),
      );
    }
    if (kind === "product") {
      const text = slot.key ? profileTexts.get(slot.key) : undefined;
      const digest = text === undefined ? null : digestProduct(text);
      if (!digest?.ok || !digest.icon) return null;
      const title = digest.name || slot.target.title || "Product";
      const path = await imageAsset(digest.icon.slice(3), title, "icon");
      if (path === null) return null;
      return blocks(
        `![${inlineText(title)}](${markdownPath(path)})`,
        fallback(),
      );
    }
    if (kind !== "diagram" && kind !== "story") return null;
    const request = figureRequest(slot, slot.target, audience);
    const path = await figure(request, slot.target.title);
    if (path === null) return null;
    const text = fallback();
    const cut = text.indexOf("\n\n");
    const heading = cut === -1 ? text : text.slice(0, cut);
    const rest = cut === -1 ? "" : text.slice(cut + 2);
    if (kind === "diagram") {
      const alt = inlineText(
        slot.directive.attributes.caption || slot.target.title || "Diagram",
      );
      const body = slot.body !== undefined ? quotedText(slot.body) : "";
      return blocks(heading, `![${alt}](${markdownPath(path)})`, body);
    }
    const alt = heading.replace(/^#+ /, "") || inlineText("Story step");
    return blocks(heading, `![${alt}](${markdownPath(path)})`, rest);
  };

  const read = async (target: FlattenTarget) => {
    const text = await input.read(target);
    if (typeof text !== "string") refused.add(partKey(target));
    else if (profileKeys.has(partKey(target)))
      profileTexts.set(partKey(target), text);
    return text;
  };
  const readCatalog = input.readCatalog
    ? async () => (catalog = (await input.readCatalog!()) ?? null)
    : undefined;

  let flattened;
  try {
    flattened = await exportFlatten({
      plan: input.plan,
      audience,
      read,
      ...(readCatalog ? { readCatalog } : {}),
      ...(input.budget !== undefined ? { budget: input.budget } : {}),
      renderSlot,
    });
  } finally {
    if (!input.drawFigure) clearFigureFiles();
  }
  aborted();

  // Notes, in document order.
  const notes: ExportNote[] = [];
  const note = (kind: FlattenNoteKey, what: ExportNote["what"]) =>
    notes.push({ kind, text: FLATTEN_NOTES[kind], what });
  for (const slot of flattened.plan.slots) {
    if (slot.state === "note" && slot.note) note(slot.note, "part");
    else if (slot.state === "part" && slot.key && refused.has(slot.key))
      note("unavailable", "part");
    else if (
      slot.state === "catalog" &&
      (!catalog || !slot.name || !catalog(slot.name))
    )
      note("unavailable", "part");
  }
  if (flattened.truncated && !notes.some((n) => n.kind === "over-budget"))
    note("over-budget", "part");

  // Attached images: fetched once each, links rewritten to the files.
  const body = bodyOf(flattened.markdown);
  // The plan written out: a gallery's `::image` items are pictures there (DG-252).
  const sources = imageSources(flattened.plan, input.imageSource ?? null);
  const written = new Map<string, string | null>();
  // DG-155: an Image asset picture (`ws/<id>`) is written as its file, or the note.
  const uses = [
    ...attachedImages(body).map((use) => ({ ...use, workspace: false })),
    ...workspaceImages(body).map((use) => ({ ...use, workspace: true })),
  ].sort((a, b) => a.span[0] - b.span[0]);
  let out = "";
  let at = 0;
  for (const use of uses) {
    if (use.workspace) {
      const path = await imageAsset(use.assetId, use.alt, "image");
      out += body.slice(at, use.span[0]);
      if (path === null) {
        out += FLATTEN_NOTES.unavailable;
        note("unavailable", "image");
      } else
        out += `![${inlineText(use.alt || "Image")}](${markdownPath(path)})`;
      at = use.span[1];
      continue;
    }
    if (!written.has(use.assetId)) {
      let path: string | null = null;
      for (const source of sources.get(use.assetId) ?? [
        input.imageSource ?? { kind: "document" as const },
      ]) {
        const image = checkedImage(
          await fetchImage({ assetId: use.assetId, source }, signal),
        );
        aborted();
        if (!image) continue;
        images += 1;
        path = name(
          "images",
          `${images}-${safeStem(use.alt, "image")}`,
          IMAGE_EXTENSIONS[image.contentType],
        );
        imageFiles.push({ name: path, data: image.bytes });
        break;
      }
      written.set(use.assetId, path);
    }
    const path = written.get(use.assetId)!;
    out += body.slice(at, use.span[0]);
    if (path === null) {
      out += FLATTEN_NOTES.unavailable;
      note("unavailable", "image");
    } else out += `![${inlineText(use.alt || "Image")}](${markdownPath(path)})`;
    at = use.span[1];
  }
  out += body.slice(at);

  const stem = safeStem(input.cover.title, "document");
  const markdown = `${blocks(coverFrontMatter(input.cover).trimEnd(), out.trimEnd())}\n`;
  const entries: ZipEntry[] = [
    { name: name(null, stem, "md"), data: markdown },
    ...figureFiles
      .filter((figure) => markdown.includes(figure.link))
      .flatMap((figure) => figure.files),
    ...assetFiles
      .filter((asset) => markdown.includes(asset.link))
      .map((asset) => asset.file),
    ...imageFiles,
  ];
  return {
    blob: zipBlob(entries, { date: input.exportedAt }),
    fileName: `${stem}.zip`,
    notes,
    markdown,
    entries: entries.map((entry) => entry.name),
    plan: flattened.plan,
    truncated: flattened.truncated,
  };
}
