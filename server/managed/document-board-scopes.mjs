import {
  documentBodyStart,
  parseDocumentBody,
} from "./document-references.mjs";
import { boardScopeParts } from "../../src/spec/whiteboard-embed-scope.mjs";

/**
 * DG-540: the most board parts one revision stores for the reference index
 * (`revisions.board_scopes`, migration 146). A document holds at most 2000
 * directives and a step excerpt names at most 100 steps; past this bound the
 * rest is left out of the index (the figures still show), so one save never
 * writes more index rows than a busy board's placements do.
 */
export const BOARD_SCOPES_MAX = 2000;

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * DG-540: what a Markdown document's revision stores for the reference index
 * (`revisions.board_scopes`, migration 146): each part of a board a
 * `::whiteboard{ref=ws/<id> scope=…}` shows, as `{asset, scope, ref}` (the
 * board's document ID, lower case; `boardScopeParts`' `frame`, `area`,
 * `rect` or `step` and its reference), once each, in document order, at most
 * `BOARD_SCOPES_MAX`. A whole-board `::whiteboard` stores nothing: its pin is
 * its edge. A directive whose scope or reference the grammar refuses stores
 * nothing either. The database writes rows only for a document of kind
 * `whiteboard` that exists (`board_scope_edges_of`); the used-in read shows
 * each source only to a reader who may read it. Pure.
 *
 * @param {string} text
 * @returns {{ asset: string; scope: "frame" | "area" | "rect" | "step"; ref: string }[]}
 */
export function documentBoardScopes(text) {
  if (typeof text !== "string" || !text.includes("::whiteboard")) return [];
  const { directives } = parseDocumentBody(text, documentBodyStart(text));
  const seen = new Set();
  const out = [];
  for (const directive of directives) {
    if (directive.name !== "whiteboard" || directive.ref?.form !== "ws")
      continue;
    const asset = directive.ref.documentId;
    if (typeof asset !== "string" || !UUID.test(asset)) continue;
    for (const part of boardScopeParts(directive.fragment?.scope)) {
      const row = { asset: asset.toLowerCase(), ...part };
      const key = `${row.asset}\u0000${row.scope}\u0000${row.ref}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(row);
      if (out.length >= BOARD_SCOPES_MAX) return out;
    }
  }
  return out;
}
