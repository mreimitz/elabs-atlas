/**
 * DG-159: the one place the Atlas grammar and the editor's Markdown library disagree. Atlas
 * nests block directives with three colons everywhere, a closing `:::` closing the innermost
 * open block (`server/managed/document-references.mjs`); the library (remark-directive) needs
 * an outer block to carry more colons than the blocks inside it, as code fences do, or the
 * first `:::` closes the outer block. So the engine is fed a text whose outer blocks carry
 * the colons the library needs (`toEngineFences`), and what it writes is brought back to the
 * grammar's three colons (`fromEngineFences`). Both are line edits on directive lines only;
 * nothing inside a code fence is touched, and a text without nested blocks is unchanged.
 */
import { parseDocumentBody } from "../../../server/managed/document-references.mjs";

interface ParsedDirective {
  container: boolean;
  parent?: number;
  headRange: [number, number];
  bodyRange?: [number, number];
}

/** The body with every nested block's outer fences widened to what the library needs. */
export function toEngineFences(body: string): string {
  const { directives } = parseDocumentBody(body) as {
    directives: ParsedDirective[];
  };
  const containers = directives
    .map((d, index) => ({ ...d, index }))
    .filter((d) => d.container && d.bodyRange);
  if (!containers.some((d) => d.parent !== undefined)) return body;
  // A block's fence count is 3 plus the longest chain of blocks nested in it.
  const height = new Map<number, number>();
  for (const d of [...containers].reverse()) {
    const own = height.get(d.index) ?? 0;
    if (d.parent !== undefined)
      height.set(d.parent, Math.max(height.get(d.parent) ?? 0, own + 1));
  }
  const edits: { at: number; count: number }[] = [];
  for (const d of containers) {
    const extra = height.get(d.index) ?? 0;
    if (extra === 0) continue;
    edits.push({ at: d.headRange[0], count: 3 + extra });
    const closer = closerStart(body, d.bodyRange![1]);
    if (closer !== null) edits.push({ at: closer, count: 3 + extra });
  }
  edits.sort((a, b) => b.at - a.at);
  let out = body;
  for (const { at, count } of edits)
    out = out.slice(0, at) + ":".repeat(count) + out.slice(at + 3);
  return out;
}

/** The offset of the `:::` on the closing line that starts at `lineStart`, or null. */
function closerStart(text: string, lineStart: number): number | null {
  let i = lineStart;
  let spaces = 0;
  while (text[i] === " " && spaces < 3) {
    i++;
    spaces++;
  }
  return text.startsWith(":::", i) ? i : null;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const WIDE_DIRECTIVE =
  /^( {0,3}):{4,}([A-Za-z][A-Za-z0-9_-]*(?:\{[^\n]*\})?)?[ \t]*$/;

/** The library's text with every directive fence of 4 or more colons back to the grammar's 3. */
export function fromEngineFences(text: string): string {
  if (!/^ {0,3}:{4,}/m.test(text)) return text;
  const lines = text.split("\n");
  let fence: { char: string; length: number } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const body = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(body);
      if (
        close &&
        close[1]![0] === fence.char &&
        close[1]!.length >= fence.length
      )
        fence = null;
      continue;
    }
    const open = FENCE_OPEN.exec(body);
    if (open) {
      fence = { char: open[1]![0]!, length: open[1]!.length };
      continue;
    }
    const wide = WIDE_DIRECTIVE.exec(body);
    if (wide) lines[i] = line.replace(/:{4,}/, ":::");
  }
  return lines.join("\n");
}
