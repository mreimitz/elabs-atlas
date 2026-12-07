import { inflateSync } from "node:zlib";

/**
 * The words in a Chromium PDF, for a check that a page says something or that a file says nothing
 * of it. Answers `{ pages, rest }`: `pages` holds one text per page object in file order (what its
 * content and the forms it paints show, read through each font's `/ToUnicode` map), `rest` the
 * text strings of every object outside the content: the title, the alternative text of a figure,
 * a link's address.
 *
 * Chromium shows most letters on their own and a line's end is no letter, so compare with
 * `pdfSays`, which leaves white space out on both sides. Only what Chromium's PDF writer emits is
 * read: FlateDecode or plain streams with a direct `/Length`, fonts and forms named after their
 * object (`/F15 15 0 R`), hexadecimal show strings. A letter whose font has no map reads as U+FFFD,
 * so a check that a text is absent first shows that the same reading finds it where it belongs.
 */
export function pdfText(buffer) {
  const file = buffer.toString("latin1");
  const objects = new Map();
  const start = /(?<!\d)(\d+) 0 obj\b/g;
  for (let match; (match = start.exec(file));) {
    const from = start.lastIndex;
    const end = file.indexOf("endobj", from);
    const stop = end < 0 ? file.length : end;
    const marker = /stream(?:\r\n|\n)/g;
    marker.lastIndex = from;
    const found = marker.exec(file);
    if (!found || found.index > stop) {
      objects.set(match[1], { head: file.slice(from, stop), stream: "" });
      start.lastIndex = stop;
      continue;
    }
    const head = file.slice(from, found.index);
    const length = Number(/\/Length (\d+)(?! \d+ R)/.exec(head)?.[1]);
    if (!Number.isFinite(length))
      throw new Error(`PDF object ${match[1]} has no direct /Length`);
    const raw = buffer.subarray(marker.lastIndex, marker.lastIndex + length);
    objects.set(match[1], { head, raw });
    // Compressed bytes can hold anything, also what reads as the start of an object.
    start.lastIndex = marker.lastIndex + length;
  }
  const streamOf = (id) => {
    const object = objects.get(id);
    if (!object) return "";
    object.stream ??= (
      object.head.includes("/FlateDecode")
        ? inflateSync(object.raw)
        : object.raw
    ).toString("latin1");
    return object.stream;
  };

  const maps = new Map();
  const mapOf = (font) => {
    if (!maps.has(font)) {
      const id = /\/ToUnicode (\d+) 0 R/.exec(
        objects.get(font)?.head ?? "",
      )?.[1];
      maps.set(font, unicodeMap(id ? streamOf(id) : ""));
    }
    return maps.get(font);
  };
  const shown = (content, inside = new Set()) => {
    let font = "";
    let text = "";
    for (const [, name, form, hex] of content.matchAll(
      /\/F(\d+) [-\d.]+ Tf|\/X(\d+) Do|<([0-9A-Fa-f]+)>(?=[^<>()]*?T[jJ])/g,
    )) {
      if (name) font = name;
      else if (form) {
        if (!inside.has(form))
          text += shown(streamOf(form), new Set([...inside, form]));
      } else {
        const { digits, letters } = mapOf(font);
        for (let at = 0; at < hex.length; at += digits)
          text += letters.get(hex.slice(at, at + digits).toUpperCase()) ?? "�";
      }
    }
    return text;
  };

  const pages = [];
  const rest = [];
  for (const { head } of objects.values()) {
    if (/\/Type \/Page(?![A-Za-z])/.test(head))
      pages.push(
        [
          .../\/Contents (\[[^\]]*\]|\d+ 0 R)/
            .exec(head)[1]
            .matchAll(/(\d+) 0 R/g),
        ]
          .map(([, id]) => shown(streamOf(id)))
          .join("\n"),
      );
    for (const [string] of head.matchAll(
      /\((?:\\[\s\S]|[^\\()])*\)|<(?:FEFF|feff)[0-9A-Fa-f]*>/g,
    ))
      rest.push(textString(string));
  }
  return { pages, rest: rest.join("\n") };
}

/** Whether `text` holds `words`, white space aside. */
export function pdfSays(text, words) {
  const bare = (value) => value.replace(/\s+/g, "");
  return bare(text).includes(bare(words));
}

/** UTF-16 code units in hexadecimal, as text. */
const utf16 = (hex) =>
  String.fromCharCode(
    ...(hex.match(/.{4}/g) ?? []).map((unit) => parseInt(unit, 16)),
  );

/** A font's `/ToUnicode` map: letters by upper-case code, and how many digits one code has. */
function unicodeMap(cmap) {
  const letters = new Map();
  const digits =
    /begincodespacerange\s*<([0-9A-Fa-f]+)>/.exec(cmap)?.[1].length ?? 4;
  for (const [, block] of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const [, code, value] of block.matchAll(
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g,
    ))
      letters.set(code.toUpperCase(), utf16(value));
  for (const [, block] of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const [, first, last, value] of block.matchAll(
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g,
    )) {
      const from = parseInt(first, 16);
      const base = parseInt(value, 16);
      for (let code = from; code <= parseInt(last, 16); code += 1)
        letters.set(
          code.toString(16).toUpperCase().padStart(digits, "0"),
          utf16((base + code - from).toString(16).padStart(value.length, "0")),
        );
    }
  return { digits, letters };
}

/** A PDF text string, `(plain)` or `<FEFF…>`, as text. */
function textString(string) {
  if (string.startsWith("<")) return utf16(string.slice(5, -1));
  const plain = string
    .slice(1, -1)
    .replace(/\\([0-7]{1,3}|[\s\S])/g, (_, mark) =>
      /^[0-7]/.test(mark)
        ? String.fromCharCode(parseInt(mark, 8))
        : ({ n: "\n", r: "\r", t: "\t" }[mark] ?? mark),
    );
  return plain.startsWith("\xfe\xff")
    ? Buffer.from(plain.slice(2), "latin1").swap16().toString("utf16le")
    : plain;
}
