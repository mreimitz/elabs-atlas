/**
 * Inspection of a Markdown document's exact text (DG-136, the `markdown`
 * format of asset-kinds.mjs). Pure: no I/O, no content engine, no catalog
 * (DG-168: only the release's fixed list of design piece slugs,
 * design-catalog.mjs `DESIGN_SLUGS`, for `::decoration`).
 *
 * The text is kept byte for byte (BOM, CRLF, trailing spaces); inspection only
 * reports. A revision is valid when:
 * - it is a string that round-trips through UTF-8 and holds at most the
 *   kind's `maxBytes`;
 * - it holds no C0 control character other than tab, LF and CR, and no DEL;
 * - its optional YAML front matter is a YAML mapping. Front matter opens with
 *   a first line that is exactly `---` (after one optional leading BOM) and
 *   closes at the next line that is exactly `---` or `...`; a line may end in
 *   LF or CRLF. An opening line without a closing one is invalid. Empty front
 *   matter (nothing, blank lines or comments) is an empty mapping. The front
 *   matter is read with the server's bounded YAML read (safe-yaml.mjs);
 *   nothing after it is ever parsed as YAML (the body's directives and
 *   heading ids are read by document-references.mjs, DG-137).
 * - DG-443: its front matter, each chart's design head and each research
 *   part's front matter hold the YAML write bounds (safe-yaml.mjs
 *   `yamlWriteProblem` with `YAML_WRITE_LIMITS`, as a story's front matter
 *   does) before any parser reads them (`boundedYaml`). Past one, each is
 *   unreadable YAML, never parsed; a front matter's one `yaml-syntax` error
 *   also names the bound. A revision stored before this check, or a save,
 *   gets the same answer.
 *
 * Document kinds (DG-140): when the front matter is a mapping that names a
 * `kind:`, document-kinds.mjs checks it and the kind's required fields; each
 * problem is one more diagnostic over the whole front-matter block. Without
 * front matter or without `kind:`, nothing more is checked.
 *
 * Research bundles (DG-146): in a research document (`kind: research`) the
 * parts' front matter and bodies are checked by research-bundle.mjs
 * (`researchBundleDiagnostics`, reading each part's YAML with the same
 * bounded read), over the one parse of the body. Whether a document has
 * parts at all is the body parser's one rule (document-references.mjs,
 * "Parts": a front-matter line `kind: research`); in any other document the
 * parser gives each `::part` line one `wrong-type` warning (parts belong to
 * research documents) and reads the text after it as any other body text.
 *
 * The result is `{ valid, diagnostics }`; each diagnostic has the dialect
 * inspection's shape (`stage`, `code`, `severity`, `path`, `message`, and a
 * `range` of string offsets), with stage and code from the contract's
 * Diagnostic enums so the stored, mapped diagnostic keeps them. At most one
 * diagnostic per problem keeps the list bounded for any input.
 */
import { assetKind } from "./asset-kinds.mjs";
import { decorationDiagnostics } from "./design-catalog.mjs";
import { chartHeadDiagnostics } from "./chart-head.mjs";
import { frontMatterDiagnostics } from "./document-kinds.mjs";
import { parseDocumentBody } from "./document-references.mjs";
import { researchBundleDiagnostics } from "./research-bundle.mjs";
import { safeYaml, yamlWriteProblem } from "./safe-yaml.mjs";

const LIMIT = assetKind("doc").maxBytes;
const issue = (code, message, range) => ({
  stage: "dialect",
  code,
  severity: "error",
  path: "",
  message,
  ...(range ? { range } : {}),
});
const lineAt = (text, start) => {
  const end = text.indexOf("\n", start);
  const stop = end === -1 ? text.length : end;
  const line = text.slice(start, stop);
  return {
    line: line.endsWith("\r") ? line.slice(0, -1) : line,
    next: end === -1 ? -1 : end + 1,
    end: stop,
  };
};

/** The first C0 control character other than tab/LF/CR, or DEL; -1 if none. */
export function firstControlCharacter(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127)
      return i;
  }
  return -1;
}

/**
 * DG-443: the server's bounded YAML read (`safeYaml`) of a Markdown document's
 * YAML (its front matter, a chart's design head, a research part's front
 * matter), held to the YAML write bounds (`yamlWriteProblem` with
 * `YAML_WRITE_LIMITS`) before any parser runs: past one it is
 * `{ ok: false, bound }`, `bound` the problem `yamlWriteProblem` found (its
 * `message` names the bound), and nothing parses the text. Else `safeYaml`'s
 * result; like it, it throws `read-budget-exceeded` past its read budget.
 */
export function boundedYaml(yaml) {
  const bound = yamlWriteProblem(yaml);
  if (bound !== null) return { ok: false, bound };
  return safeYaml(yaml);
}

/**
 * The front matter of `text`: null when there is none, else
 * `{ yaml, start, end, closed }` where `yaml` is the text between the fences
 * and `[start, end)` the offsets of the whole block.
 */
export function frontMatterOf(text) {
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const open = lineAt(text, start);
  if (open.line !== "---" || open.next === -1) return null;
  for (let at = open.next; at !== -1;) {
    const current = lineAt(text, at);
    if (current.line === "---" || current.line === "...")
      return {
        yaml: text.slice(open.next, at),
        start,
        end: current.next === -1 ? text.length : current.next,
        closed: true,
      };
    at = current.next;
  }
  return { yaml: null, start, end: text.length, closed: false };
}

/**
 * `designSlugs` (DG-178): the tenant's current design pieces (`currentDesignSlugs`) a
 * `::decoration` is checked against; without it, the release's. `designNames` (DG-323): the
 * tenant's published document design names the front matter's `design` is checked against
 * (document-kinds.mjs `frontMatterDiagnostics`); without it, the release's.
 */
export function inspectDocument(text, { designSlugs, designNames } = {}) {
  if (typeof text !== "string")
    throw new TypeError("A document must be a string.");
  if (
    text.length > LIMIT ||
    Buffer.byteLength(text, "utf8") > LIMIT ||
    Buffer.from(text, "utf8").toString("utf8") !== text
  )
    return {
      valid: false,
      diagnostics: [
        issue(
          "content-unreadable",
          `A document is UTF-8 text of at most ${LIMIT} bytes.`,
        ),
      ],
    };
  const diagnostics = [];
  const control = firstControlCharacter(text);
  if (control !== -1)
    diagnostics.push(
      issue(
        "content-unreadable",
        "A document may not contain control characters other than tab, line feed and carriage return.",
        [control, control + 1],
      ),
    );
  const front = frontMatterOf(text);
  let research = false;
  if (front && !front.closed)
    diagnostics.push(
      issue(
        "yaml-syntax",
        "The front matter opened by the first line `---` is not closed by a line `---` or `...`.",
        [front.start, front.start + 3],
      ),
    );
  else if (front) {
    let read;
    try {
      read = boundedYaml(front.yaml);
    } catch (error) {
      if (error?.code !== "read-budget-exceeded") throw error;
      read = { ok: false };
    }
    const value = read.ok ? read.value : undefined;
    if (!read.ok)
      diagnostics.push(
        issue(
          "yaml-syntax",
          `The front matter is not readable YAML.${read.bound ? ` ${read.bound.message}` : ""}`,
          [front.start, front.end],
        ),
      );
    else if (
      value !== null &&
      (typeof value !== "object" || Array.isArray(value))
    )
      diagnostics.push(
        issue(
          "wrong-type",
          "The front matter must be a YAML mapping of fields.",
          [front.start, front.end],
        ),
      );
    else {
      for (const kindIssue of frontMatterDiagnostics(value, {
        published: designNames,
      }))
        diagnostics.push({ ...kindIssue, range: [front.start, front.end] });
      research =
        value !== null &&
        Object.hasOwn(value, "kind") &&
        value.kind === "research";
    }
  }
  // DG-137: directives, references and heading ids of the body; only errors
  // make the document invalid.
  const parsed = parseDocumentBody(text, front ? front.end : 0);
  diagnostics.push(...parsed.diagnostics);
  // DG-168: a decoration naming no design piece is drawn as nothing. DG-178: the tenant's
  // current pieces when the caller read them, else the release's.
  diagnostics.push(...decorationDiagnostics(parsed, designSlugs));
  // DG-176: a chart's design head (YAML above the --- line) is checked by chart-head.mjs.
  diagnostics.push(
    ...chartHeadDiagnostics(text, parsed, { readYaml: boundedYaml }),
  );
  // DG-146: the OKF rules of a research bundle's parts. The parser found
  // parts only if the front matter names the research kind; outside one it
  // gave each `::part` line its warning.
  if (research)
    diagnostics.push(
      ...researchBundleDiagnostics(text, { readYaml: boundedYaml, parsed }),
    );
  return {
    valid: !diagnostics.some((d) => d.severity === "error"),
    diagnostics,
  };
}
