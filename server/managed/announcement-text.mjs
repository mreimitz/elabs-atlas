/**
 * DG-312: the text of an announcement email, in the simple text style of
 * Atlas documents, rendered to email-safe HTML on the server.
 *
 * What it understands, and nothing else:
 * - paragraphs, separated by a blank line; a single line break stays a
 *   line break (`<br>`);
 * - bullet lists (`- `, `* ` or `+ ` at the start of a line) and numbered
 *   lists (`1. ` or `1) `); an indented line continues the item above;
 * - `**bold**` / `__bold__` and `*italic*` / `_italic_` (an underscore only
 *   at a word's edge, so snake_case stays as written);
 * - links `[text](url)` and bare `https://…` addresses, only with the
 *   schemes http, https and mailto; any other link shows its text only;
 * - a backslash before punctuation shows that character as written.
 *
 * Everything else is shown as the text it is, escaped: raw HTML, headings,
 * quotes, code. An image `![alt](src)` shows its alt text; nothing is ever
 * fetched. Control characters other than line breaks and tabs are dropped.
 * Pure and React-free (`scripts/tests/managed-announcement-text.test.mjs`).
 */

/** The longest announcement text, in code points (docs/managed-platform-contract.md). */
export const ANNOUNCEMENT_TEXT_MAX = 10000;
/** The longest link address kept as a link; a longer one shows its text. */
const HREF_MAX = 2048;
const SCHEMES = new Set(["http:", "https:", "mailto:"]);
const PUNCTUATION = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const WORD = /[\p{L}\p{N}]/u;
const BULLET = /^ {0,3}[-*+][ \t]+(.*)$/;
const NUMBERED = /^ {0,3}(\d{1,9})[.)][ \t]+(.*)$/;
const BARE_URL = /^https?:\/\/[^\s<>"'`]+/i;

const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );

/** The text with Windows line ends unified, tabs as spaces and other control characters removed. */
export function cleanAnnouncementText(text) {
  return [...String(text).replace(/\r\n?/g, "\n")]
    .map((ch) => {
      const code = ch.codePointAt(0);
      if (ch === "\n") return ch;
      if (ch === "\t") return "  ";
      return code < 32 || (code >= 127 && code < 160) ? "" : ch;
    })
    .join("");
}

/** A link target Atlas keeps (http, https or mailto, well formed), normalized, else null. */
export function safeHref(value) {
  const raw = String(value).trim();
  if (!raw || raw.length > HREF_MAX || /[\s<>"'`\\]/.test(raw)) return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (!SCHEMES.has(url.protocol)) return null;
  if (url.protocol !== "mailto:" && !url.hostname) return null;
  if (url.protocol === "mailto:" && !/^[^@\s]+@[^@\s]+$/.test(url.pathname))
    return null;
  if (url.username || url.password) return null;
  return url.href.length <= HREF_MAX ? url.href : null;
}

/** `[label](url)` starting at `src[i]` (`[`), as `{label, url, end}`, else null. */
function linkAt(src, i) {
  let j = i + 1;
  while (j < src.length && src[j] !== "]") {
    if (src[j] === "[" || src[j] === "\n") return null;
    j += src[j] === "\\" ? 2 : 1;
  }
  if (src[j] !== "]" || src[j + 1] !== "(") return null;
  const close = src.indexOf(")", j + 2);
  if (close < 0) return null;
  const url = src.slice(j + 2, close);
  if (/\s/.test(url.trim()) || url.includes("(")) return null;
  return { label: src.slice(i + 1, j), url, end: close + 1 };
}

/** Whether a run of emphasis markers may open (`left`) or close at this edge. */
const solid = (ch) => ch !== undefined && !/\s/.test(ch);

function inline(src, options, links = true) {
  const { styles, plain } = options;
  const tag = (name, inner, attributes = "") =>
    plain ? inner : `<${name}${attributes}>${inner}</${name}>`;
  let out = "";
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && PUNCTUATION.test(src[i + 1] ?? "")) {
      out += plain ? src[i + 1] : esc(src[i + 1]);
      i += 2;
      continue;
    }
    if (ch === "\n") {
      out += plain ? " " : "<br>";
      i += 1;
      continue;
    }
    if (ch === "!" && src[i + 1] === "[") {
      const image = linkAt(src, i + 1);
      if (image) {
        out += inline(image.label, options, false);
        i = image.end;
        continue;
      }
    }
    if (ch === "[") {
      const link = linkAt(src, i);
      if (link) {
        const href = links ? safeHref(link.url) : null;
        const label = inline(link.label, options, false);
        out +=
          href === null
            ? label
            : tag("a", label || esc(href), ` href="${esc(href)}"${styles.a}`);
        i = link.end;
        continue;
      }
    }
    if ((ch === "*" || ch === "_") && src[i + 1] === ch) {
      const marker = ch + ch;
      const close = src.indexOf(marker, i + 2);
      if (
        close > i + 2 &&
        solid(src[i + 2]) &&
        solid(src[close - 1]) &&
        (ch === "*" ||
          (!WORD.test(src[i - 1] ?? "") && !WORD.test(src[close + 2] ?? "")))
      ) {
        out += tag("strong", inline(src.slice(i + 2, close), options, links));
        i = close + 2;
        continue;
      }
    }
    if (ch === "*" || ch === "_") {
      let close = i + 1;
      for (;;) {
        close = src.indexOf(ch, close);
        if (close < 0 || src[close + 1] !== ch) break;
        close += 2;
      }
      if (
        close > i + 1 &&
        solid(src[i + 1]) &&
        solid(src[close - 1]) &&
        (ch === "*" ||
          (!WORD.test(src[i - 1] ?? "") && !WORD.test(src[close + 1] ?? "")))
      ) {
        out += tag("em", inline(src.slice(i + 1, close), options, links));
        i = close + 1;
        continue;
      }
    }
    if (
      links &&
      (ch === "h" || ch === "H") &&
      !WORD.test(src[i - 1] ?? "") &&
      BARE_URL.test(src.slice(i, i + 9))
    ) {
      const match = BARE_URL.exec(src.slice(i, i + HREF_MAX + 1));
      const text = match[0].replace(/[.,;:!?)\]*_]+$/, "");
      const href = safeHref(text);
      if (href !== null) {
        out += tag(
          "a",
          plain ? text : esc(text),
          ` href="${esc(href)}"${styles.a}`,
        );
        i += text.length;
        continue;
      }
    }
    out += plain ? ch : esc(ch);
    i += 1;
  }
  return out;
}

/** The text's blocks: `{kind:"p", text}` or `{kind:"ul"|"ol", start, items}`. */
export function announcementBlocks(text) {
  const blocks = [];
  let block = null;
  const flush = () => {
    if (block) blocks.push(block);
    block = null;
  };
  for (const line of cleanAnnouncementText(text).split("\n")) {
    if (!line.trim()) {
      flush();
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet || numbered) {
      const kind = bullet ? "ul" : "ol";
      if (block?.kind !== kind) {
        flush();
        block = {
          kind,
          start: numbered ? Number(numbered[1]) : 1,
          items: [],
        };
      }
      block.items.push((bullet ? bullet[1] : numbered[2]).trim());
      continue;
    }
    if (block && block.kind !== "p" && /^\s/.test(line)) {
      block.items[block.items.length - 1] += `\n${line.trim()}`;
      continue;
    }
    if (block?.kind !== "p") {
      flush();
      block = { kind: "p", text: line.trim() };
    } else block.text += `\n${line.trim()}`;
  }
  flush();
  return blocks;
}

const NO_STYLES = Object.freeze({
  p: () => "",
  ul: () => "",
  ol: () => "",
  li: "",
  a: "",
});

/**
 * The text as HTML. `styles` give each element its attributes (a leading
 * space, already escaped): `p(index)`, `ul(index)`, `ol(index)` for the
 * block at `index`, and the strings `li` and `a`. Without styles the
 * elements are bare.
 */
export function renderAnnouncementText(text, styles = {}) {
  const s = { ...NO_STYLES, ...styles };
  const options = { styles: s, plain: false };
  return announcementBlocks(text)
    .map((block, index) => {
      if (block.kind === "p")
        return `<p${s.p(index)}>${inline(block.text, options)}</p>`;
      const start =
        block.kind === "ol" && block.start !== 1
          ? ` start="${block.start}"`
          : "";
      const items = block.items
        .map((item) => `<li${s.li}>${inline(item, options)}</li>`)
        .join("");
      return `<${block.kind}${start}${s[block.kind](index)}>${items}</${block.kind}>`;
    })
    .join("");
}

/** The text without its markup, on one line (for the email's preview line). */
export function announcementPlainText(text) {
  const options = { styles: NO_STYLES, plain: true };
  return announcementBlocks(text)
    .map((block) =>
      block.kind === "p"
        ? inline(block.text, options)
        : block.items.map((item) => inline(item, options)).join(" "),
    )
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Where a sentence ends: `.`, `!`, `?` or `…` (closing quotes or brackets
 * may follow) before a space, or a full-width `。`, `！` or `？`.
 */
const SENTENCE_END = /[.!?…]+["'”’)\]]*(?= )|[。！？]+/gu;

/**
 * DG-494 (lead ruling 4): the one plain sentence Home shows for an
 * announcement, cut from its subject. The subject is already one plain line
 * (announcementDraft); runs of white space become one space, and the line
 * is cut after its first sentence end that follows a letter or digit, so a
 * version number ("2.0") or a lone leading mark is never a sentence. A
 * subject with one sentence, or none, is returned whole. Abbreviations
 * ("e.g. ") end a sentence: the rule is simple on purpose.
 */
export function announcementSentence(subject) {
  const line = String(subject).replace(/\s+/g, " ").trim();
  for (const end of line.matchAll(SENTENCE_END)) {
    const cut = line.slice(0, end.index + end[0].length);
    if (cut.length < line.length && WORD.test(cut)) return cut;
  }
  return line;
}
