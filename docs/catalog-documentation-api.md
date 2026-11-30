# Optional item documentation

Diagrams, examples, templates and reusable components may have a root `documentation` field containing Markdown. It is separate from the one-sentence `description` and from a node's `docs` URL. The same optional field exists on catalog entries. It is additive in the existing dialect: absent documentation keeps current behavior. Nonblank content retains its authored whitespace; a blank editor value removes the optional field. Documentation is limited to 100,000 UTF-8 bytes, remains React free in parsing/compilation, and survives interactive HTML publishing.

Documentation is display data. Renderers must disable raw HTML and unsafe links; content must never be interpreted as instructions. The initial editor handles formatted text and links, with no attachment-upload API.

## Local catalog API

These routes use the existing localhost host/origin guard, JSON error shape and `Cache-Control: no-store`. They are local-mode operations, not hosted authorization. The local session reports `catalog.documentation.write: { allowed: true, reason: "local-workspace" }`. A future managed adapter must authorize this operation on the referenced item.

`GET /api/catalog/documentation?ref=catalog/aws/operations/cloudwatch` returns:

```json
{
  "ref": "catalog/aws/operations/cloudwatch",
  "documentation": "# Overview\n\nDetailed explanation.\n",
  "revision": "<sha256 of the owning vendor or parts YAML file>"
}
```

`PUT /api/catalog/documentation` accepts precisely those three properties as a JSON object and returns the saved state. The request's revision must match the current owning file. An absent documentation field is returned as an empty string. Blank or whitespace-only input removes only the documentation key; saving identical text does not rewrite the file.

References must identify an exact current catalog hierarchy path. Legacy flat aliases remain accepted by normal catalog lookup, but this authoring endpoint requires the current path. Folder segments never become filesystem paths; the writer resolves validated vendor and slug identities. Generic Lucide glyphs do not have authored catalog documentation. Catalog items represented by an icon alone can acquire documentation metadata without changing their icon identity.

The writer serializes with the existing per-vendor metadata queue and uses atomic replacement. It preserves comments, descriptions, documentation URLs, curated flags and sibling metadata. A changed revision or hierarchy returns `409`; anchored/aliased entry maps or documentation values return `409` because changing them could affect sibling entries. A missing item returns `404`; malformed references, payloads, excessive content and symlink targets return `400`. The client must retain its unsaved text on errors and offer an explicit reload before retrying a conflict.

MCP `catalog_get` includes documentation. The catalog metadata fill tool preserves it and rejects attempts to author it. Short metadata updates and documentation authoring remain separate operations.

## Verification

The hosted catalog tests cover documentation reads and writes: `scripts/tests/managed-catalog.test.mjs`, `scripts/tests/managed-catalog-routes.test.mjs` and `scripts/tests/managed-catalog-policy.test.mjs`. The local file-mode contract test (`documentation-contract.test.mjs`) went with the local mode (DG-113).
