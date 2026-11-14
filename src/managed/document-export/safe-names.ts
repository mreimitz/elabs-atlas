/**
 * DG-141 step 4: the file names of the Markdown export, all made from titles
 * through `safeStem`, so a title can never pick where a file lands when the
 * zip is opened, on any system.
 *
 * - `safeStem(title, fallback)`: the title in NFKC, lower case, with every
 *   run of characters that is not a letter, digit, combining mark or `_`
 *   (spaces, `.`, `/`, `\`, `:`, quotes, control, format and bidi
 *   characters, emoji, ...) turned into one `-`, and `-` and `_` trimmed at
 *   both ends. So it holds no path separator, no `..`, no leading dot and
 *   nothing Windows reserves (`<>:"/\|?*`). At most `STEM_MAX_CHARS` code
 *   points and `STEM_MAX_BYTES` UTF-8 bytes. A stem that is a Windows device
 *   name (`con`, `nul`, `com1`, `lpt9`, ...) gets `-file` added. An empty one
 *   is the fallback (`document`, `figure`, `image`).
 * - `entryNamer()`: the names inside one archive, `folder/stem.ext`, unique
 *   ignoring case (macOS and Windows file systems ignore it): a repeat gets
 *   `-2`, `-3`, ... before its extension.
 * - `markdownPath(name)`: an entry name as a Markdown link destination
 *   (`encodeURI`: no space, no bracket, non-ASCII percent-encoded).
 */

export const STEM_MAX_CHARS = 80;
export const STEM_MAX_BYTES = 160;

const WINDOWS_DEVICE =
  /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)$/;
const ENCODER = new TextEncoder();
const FALLBACK = /^[a-z][a-z0-9-]{0,30}$/;

function bounded(stem: string): string {
  let out = "";
  let size = 0;
  let count = 0;
  for (const char of stem) {
    const bytes = ENCODER.encode(char).length;
    if (count + 1 > STEM_MAX_CHARS || size + bytes > STEM_MAX_BYTES) break;
    out += char;
    size += bytes;
    count += 1;
  }
  return out.replace(/[-_]+$/u, "");
}

/** A file name stem made from `title`; `fallback` when nothing of it is left. */
export function safeStem(title: unknown, fallback: string): string {
  if (!FALLBACK.test(fallback))
    throw new Error(
      `The fallback name ${JSON.stringify(fallback)} is not safe.`,
    );
  const text = typeof title === "string" ? title : "";
  const stem = bounded(
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\p{M}_]+/gu, "-")
      .replace(/^[-_\p{M}]+|[-_]+$/gu, ""),
  );
  if (!stem) return fallback;
  return WINDOWS_DEVICE.test(stem) ? `${stem}-file` : stem;
}

/** Names of one archive's entries, unique ignoring case. */
export function entryNamer() {
  const used = new Set<string>();
  return (folder: string | null, stem: string, extension: string): string => {
    if (folder !== null && !/^[a-z]+$/.test(folder))
      throw new Error(`The folder ${JSON.stringify(folder)} is not safe.`);
    if (!/^[a-z0-9]{1,8}$/.test(extension))
      throw new Error(
        `The extension ${JSON.stringify(extension)} is not safe.`,
      );
    const at = folder === null ? "" : `${folder}/`;
    for (let n = 1; ; n++) {
      const name = `${at}${n === 1 ? stem : `${stem}-${n}`}.${extension}`;
      const key = name.toLowerCase();
      if (!used.has(key)) {
        used.add(key);
        return name;
      }
    }
  };
}

/** An entry name as a relative Markdown link destination. */
export function markdownPath(name: string): string {
  return encodeURI(name).replace(/[()]/g, (c) => (c === "(" ? "%28" : "%29"));
}
