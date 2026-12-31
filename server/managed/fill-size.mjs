/**
 * The most text, in UTF-8 bytes, ever handed to the content engine's
 * placeholder find or fill (DG-144 security review). Both parse the whole
 * Markdown in this process, so a larger text, or values that grow it fill by
 * fill, would hold the server for everyone. template_fields and a template
 * create refuse beyond it; document_validate skips only its placeholder check.
 */
export const PLACEHOLDER_TEXT_MAX_BYTES = 65_536;

const utf8Bytes = (text) => Buffer.byteLength(text, "utf8");

/**
 * Offset after the closing fence of a closed front matter, else 0: the rule
 * of the editor's document-front-matter.ts (a BOM, then a "---" line, closed
 * by the first "---" or "..." line), without parsing anything.
 */
export function frontMatterEnd(text) {
  const lineAt = (at) => {
    const nl = text.indexOf("\n", at);
    const line = text.slice(at, nl === -1 ? text.length : nl);
    return {
      line: line.endsWith("\r") ? line.slice(0, -1) : line,
      next: nl === -1 ? -1 : nl + 1,
    };
  };
  const open = lineAt(text.charCodeAt(0) === 0xfeff ? 1 : 0);
  if (open.line !== "---" || open.next === -1) return 0;
  for (let at = open.next; at !== -1;) {
    const current = lineAt(at);
    if (current.line === "---" || current.line === "...")
      return current.next === -1 ? text.length : current.next;
    at = current.next;
  }
  return 0;
}

/** UTF-8 bytes of `value` written as a YAML double-quoted scalar (worst escape). */
function quotedBytes(value) {
  let size = 2;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if ('\\"\n\r\t'.includes(ch)) size += 2;
    else if (code < 32 || code === 127) size += 4;
    else size += utf8Bytes(ch);
  }
  return size;
}

/**
 * An upper bound of the UTF-8 size of the content engine's
 * fillPlaceholder(text, name, value), with no Markdown parse. Every literal
 * {{name}} counts, also one in code that the fill leaves alone (an
 * over-estimate). In the body the value lands as written. In the front matter
 * it lands in a YAML scalar, counted as its double-quoted worst case, and a
 * rewritten scalar may re-escape what it already held (at most four bytes for
 * one), so the front matter counts four times. The YAML writer's line folding
 * of a long rewritten scalar can add a few bytes more; the filled text's real
 * size is checked again after every fill.
 */
export function fillSizeBound(text, name, value) {
  const token = `{{${name}}}`;
  const end = frontMatterEnd(text);
  const front = text.slice(0, end);
  const inFront = front.split(token).length - 1;
  const inBody = text.slice(end).split(token).length - 1;
  return (
    utf8Bytes(text) +
    inBody * (utf8Bytes(value) - utf8Bytes(token)) +
    (inFront ? 3 * utf8Bytes(front) + inFront * quotedBytes(value) : 0)
  );
}
