/**
 * DG-58: what a downloaded diagram carries about where it came from, hidden in the file's own
 * metadata (owner decision 2026-10-27: the picture is unchanged, and no notice is shown). An SVG
 * gets a `<metadata>` block, the interactive page `<meta>` elements in its head, a PNG text
 * chunks after its header. React-free and DOM-free.
 */
import { crc32 } from "./zip";

/** The hosted document a download came from. */
export interface DownloadStamp {
  title: string;
  /** The page address: the document, or the one publication shown. */
  source: string;
  /** The revision drawn: the publication's, or the last saved one. */
  revisionId: string;
  /** "Published version 3", or "Latest saved version". */
  version: string;
  /** ISO 8601. */
  exportedAt: string;
}

/** The words every stamp carries. */
export const UNCONTROLLED_COPY =
  "Uncontrolled copy: downloaded from Atlas, which cannot update or withdraw it.";

/** The stamp as named fields, in file order. */
export function stampFields(
  stamp: DownloadStamp,
): readonly (readonly [string, string])[] {
  return [
    ["title", stamp.title],
    ["source", stamp.source],
    ["revision", stamp.revisionId],
    ["version", stamp.version],
    ["exported", stamp.exportedAt],
    ["notice", UNCONTROLLED_COPY],
  ];
}

const xmlText = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** The SVG with a Dublin Core `<metadata>` block as its root's first child. */
export function stampSvg(svg: string, stamp: DownloadStamp): string {
  const open = svg.indexOf("<svg");
  const end = open < 0 ? -1 : svg.indexOf(">", open);
  if (end < 0 || svg[end - 1] === "/") return svg;
  const dc = (name: string, value: string) =>
    `<dc:${name}>${xmlText(value)}</dc:${name}>`;
  const metadata =
    `<metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/"><rdf:Description>` +
    dc("title", stamp.title) +
    dc("source", stamp.source) +
    dc("identifier", stamp.revisionId) +
    dc("description", stamp.version) +
    dc("date", stamp.exportedAt) +
    dc("rights", UNCONTROLLED_COPY) +
    `</rdf:Description></rdf:RDF></metadata>`;
  return svg.slice(0, end + 1) + metadata + svg.slice(end + 1);
}

/** The interactive page with one `<meta name="atlas:…">` per field at the start of its head. */
export function stampHtml(html: string, stamp: DownloadStamp): string {
  const head = html.indexOf("<head>");
  if (head < 0) return html;
  const metas = stampFields(stamp)
    .map(
      ([name, value]) =>
        `<meta name="atlas:${name}" content="${xmlText(value)}">`,
    )
    .join("");
  const at = head + "<head>".length;
  return html.slice(0, at) + metas + html.slice(at);
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
/** The registered PNG keywords each field is written under. */
const PNG_KEYWORDS: Record<string, string> = {
  title: "Title",
  source: "Source",
  revision: "Atlas revision",
  version: "Atlas version",
  exported: "Creation Time",
  notice: "Disclaimer",
};

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  const typed = out.subarray(4, 8 + data.length);
  for (let i = 0; i < 4; i++) typed[i] = type.charCodeAt(i);
  typed.set(data, 4);
  view.setUint32(8 + data.length, crc32(typed));
  return out;
}

/**
 * One text chunk: `tEXt` when the value is printable Latin-1, otherwise `iTXt` (UTF-8, not
 * compressed, no language).
 */
function textChunk(keyword: string, value: string): Uint8Array {
  const latin = [...value].every((c) => {
    const code = c.codePointAt(0)!;
    return (
      code === 10 || (code >= 32 && code <= 126) || (code >= 160 && code <= 255)
    );
  });
  const key = [...keyword].map((c) => c.charCodeAt(0));
  if (latin)
    return chunk(
      "tEXt",
      Uint8Array.from([...key, 0, ...[...value].map((c) => c.charCodeAt(0))]),
    );
  return chunk(
    "iTXt",
    Uint8Array.from([
      ...key,
      0,
      0,
      0,
      0,
      0,
      ...new TextEncoder().encode(value),
    ]),
  );
}

/** The PNG with one text chunk per field right after its `IHDR`; anything else is unchanged. */
export function stampPng(
  png: Uint8Array<ArrayBuffer>,
  stamp: DownloadStamp,
): Uint8Array<ArrayBuffer> {
  if (
    png.length < 33 ||
    PNG_SIGNATURE.some((byte, i) => png[i] !== byte) ||
    String.fromCharCode(...png.subarray(12, 16)) !== "IHDR"
  )
    return png;
  const headerEnd =
    8 + 12 + new DataView(png.buffer, png.byteOffset).getUint32(8);
  const chunks = stampFields(stamp).map(([name, value]) =>
    textChunk(PNG_KEYWORDS[name]!, value),
  );
  const size = chunks.reduce((sum, c) => sum + c.length, png.length);
  const out = new Uint8Array(size);
  out.set(png.subarray(0, headerEnd));
  let at = headerEnd;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  out.set(png.subarray(headerEnd), at);
  return out;
}

/** `stampPng` on a PNG blob. */
export async function stampPngBlob(
  blob: Blob,
  stamp: DownloadStamp,
): Promise<Blob> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return new Blob([stampPng(bytes, stamp)], { type: "image/png" });
}
