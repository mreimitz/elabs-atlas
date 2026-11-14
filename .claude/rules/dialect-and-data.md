---
paths:
  - "src/spec/**/*"
  - "src/editor/**/*"
  - "src/state/**/*"
  - "schema/**/*"
  - "workspace/**/*"
  - "catalog/**/*"
  - "scripts/build-schema.mjs"
  - "scripts/upgrade-workspace.mjs"
---

# Dialect and document data

- Read `docs/dialect-v0.md` and `docs/dialect-v1.md` before changing YAML behavior. v1 extends v0; do not silently change the meaning of a valid file. Current version constants live in `src/spec/dialect/types.ts`.
- Keep parse, normalize, validate, schema generation, compiler, and editor completions aligned. The definitions in `src/spec/dialect/definitions.ts` are a central seam; regenerate `schema/arch-diagram.v1.schema.json` with `pnpm schema:build` after a schema change.
- Preserve authored text when applying structured edits. Keep comments, line endings, aliases, explicit empty values, and unaffected fields. Reject invalid writes atomically; a failed operation must not partially change a document.
- `ref: catalog/<vendor>/<entry>` and `ref: ws/<path>` have different resolution and provenance. Keep bounded depth/cycle handling, source locations, and read-only imported component behavior. Keep custom nodes valid when no catalog part exists.
- `workspace/` stores diagrams and thumbnails; `workspace/_trash/` holds recoverable deletions. Do not delete or rewrite real diagrams as test fixtures. `catalog/*.yaml` may have human-curated entries; never overwrite `curated: true` through a fill path.
- Add focused regression coverage for changed dialect behavior and compatibility. Check a real editor/composition flow when syntax, completions, or rendered references change.
