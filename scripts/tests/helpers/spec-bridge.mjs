/**
 * Test helper: runs the app's React-free spec code in Node, through a Vite dev server's own
 * module pipeline (`server.ssrLoadModule` transforms and evaluates `src/server-surface.ts` and
 * everything it imports, exactly as the browser build sees them), with the release catalog from
 * `server/catalog-fs.mjs`. The MCP parity and guidance tests compare the hosted tools against it.
 *
 * It was `server/spec-bridge.mjs`, the local mode's checker; DG-113 retired that mode, and only
 * these tests still use it. Without a workspace on disk, `ref: ws/…` and `ref: lib/…` resolve to
 * nothing (`null`): the tests that compare references load them through the hosted server.
 */
import { customIcons, readAll } from "../../../server/catalog-fs.mjs";

/** Served path of the surface module (root-relative, like a browser import). */
export const SURFACE = "/src/server-surface.ts";

/**
 * @param {import("vite").ViteDevServer} server
 */
export function createSpecBridge(server) {
  /**
   * DG-97: uploaded images join the surface's `ICON_NAMES` on every load, so every server check
   * (the MCP tools, components, the catalog routes) knows them.
   * @returns {Promise<Record<string, any>>} the surface's exports
   */
  async function load() {
    const surface = await server.ssrLoadModule(SURFACE, {
      fixStacktrace: true,
    });
    surface.setUploadedIconNames(Object.keys(await customIcons()));
    return surface;
  }

  /** DG-26 (1b.5) — the catalog as it is now (read fresh per call). */
  async function catalogEntries() {
    const surface = await load();
    return (await readAll(surface.ICON_NAMES)).entries;
  }

  /**
   * `checkDiagram`, with `ref: catalog/…` resolved against the current catalog (readAll's
   * entries) — the same result the browser gets once the catalog has loaded. Every MCP tool
   * that checks or writes the TEXT it was given goes through this, never `surface.checkDiagram`
   * directly. The one exception (review round 0 F10): `diagram_write`'s "leave a newer dialect
   * alone" guard reads the version of the file already ON DISK, before any catalog resolution
   * is relevant, so it calls `bridge.load()` then `surface.checkDiagram` itself.
   * @param {string} text
   */
  async function check(text) {
    const surface = await load();
    return surface.checkDiagramResolved(
      text,
      async () => null,
      await catalogEntries(),
    );
  }

  /**
   * DG-26 (1b.5) — a hint per node `ids` names whose `icon:` names a catalog item and has no
   * `ref:`; `[]` when the text has no AST (an unparseable diagram gets no hints).
   * @param {string} text
   * @param {readonly string[]} ids
   */
  async function refHints(text, ids) {
    const surface = await load();
    const entries = await catalogEntries();
    const { ast } = surface.checkDiagram(text, entries);
    return ast
      ? surface.refHints(ast, surface.catalogLookupOf(entries), new Set(ids))
      : [];
  }

  /**
   * Validate a YAML text: every issue with a 1-based line/col, `ok` when no error.
   * @param {string} text
   */
  async function validate(text) {
    const checked = await check(text);
    return {
      ok: checked.ok,
      issues: checked.issues.map((i) => ({
        severity: i.severity,
        code: i.code,
        path: i.path,
        message: i.message,
        ...(i.range
          ? { line: i.range.start.line, col: i.range.start.col }
          : {}),
        ...(i.suggestion ? { suggestion: i.suggestion } : {}),
      })),
    };
  }

  /**
   * The gate every write passes: throws (nothing is written) when the text has an error;
   * returns the other issues (warnings, info) for the tool's result.
   * @param {string} text
   */
  async function assertValid(text) {
    const checked = await validate(text);
    if (!checked.ok) {
      const lines = checked.issues
        .filter((i) => i.severity === "error")
        .map(
          (i) =>
            `- ${i.line ? `line ${i.line}: ` : ""}${i.message} (${i.code}${i.path ? ` at ${i.path}` : ""})`,
        );
      throw new Error(
        `Nothing was written: the YAML has errors.\n${lines.join("\n")}`,
      );
    }
    return checked.issues;
  }

  return { load, catalogEntries, check, refHints, validate, assertValid };
}
