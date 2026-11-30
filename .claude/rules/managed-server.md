---
paths:
  - "server/managed/**/*"
  - "scripts/build-managed*.mjs"
  - "scripts/migrate-managed.mjs"
  - "scripts/smoke-managed-image.mjs"
  - "scripts/test-managed-db.mjs"
  - "scripts/integration/**/*"
  - "scripts/tests/managed-*.mjs"
  - "Dockerfile"
  - ".dockerignore"
---

# Managed server runtime

- `server/managed/` is the production runtime. It must never import the localhost Vite middleware, local MCP, or local filesystem services (`viewer-plugin`, `catalog-fs`, `pack-catalog-files`, and the test helpers under `scripts/tests/`; DG-113 removed `server/mcp/`, `local-guard`, `session`, `workspace-plugin`, `workspace-fs`, `components-fs`, `component-lifecycle` and `spec-bridge`). `scripts/tests/managed-boundary.test.mjs` enforces this; extend its list when a new local-only module appears rather than weakening it. Shared pure code comes from `src/spec/`, `schema/` and the pure catalog hierarchy helper.
- The image carries no user data. `.dockerignore` is deny-by-default. DG-103 ships the repository catalog sources (`catalog/*.yaml`, `catalog/parts/*.yaml`, `catalog/.folders.yaml`) and the starters (`workspace/starters/<kind>/*.yaml`) as release content, bundled into the frontend and the private content engine. DG-109 (owner decision 2026-10-10) ships the YAML of `workspace/examples/`, `workspace/templates/` and `workspace/components/` (and, for templates, the Markdown document templates, DG-140) as `/app/starter-content/` for the idempotent starter seed (`server/managed/starter-seed.mjs`), never bundled into the frontend; every other workspace file stays out. DG-323 adds the generated `designs/` group there (the corporate theme, the document designs and their first defaults, from `src/themes/corporate/`). `pnpm build:managed` replaces the rest of the workspace data with empty adapters and writes the exact build marker that `pnpm start:managed` requires. Never reuse ordinary `pnpm build` output, add an environment bypass, or copy secrets, env files, docs, tests or fixtures into the image.
- Readiness stays HTTP 503 until real identity, policy and store probes all report ready. Liveness is not readiness. `/api/v1/*` domain routes and `/mcp` stay protected or disabled until their slice is reviewed and enabled.
- Database changes go through versioned migrations in `server/managed/migrations/` and `scripts/migrate-managed.mjs`; revisions are immutable and every content change appends. Application rollback must never require a destructive database restore. A new migration's first line is its rollback mark, `-- rollback: add-only` (older code keeps working on the migrated database) or `-- rollback: no-rollback`; `scripts/tests/migration-rollback-marks.test.mjs` requires it (DG-457).
- Unit tests run in `pnpm test`; database integration tests in `scripts/integration/` need a disposable PostgreSQL, which `node scripts/test-managed-db.mjs` starts in Docker. Image changes need `pnpm build:managed`, `pnpm image:managed` and `pnpm smoke:managed` (and `pnpm image:ops` plus `pnpm smoke:ops` when the operations image or its scripts change); state which of these you ran. Never push or deploy an image.
- The DG-178 design change tables are frozen (migration 082, DG-323): never write them again; design changes are theme revisions through the content and review services. The `/api/catalog/design` writes answer 409 `design-moved`.
- A new hosted capability reaches MCP in the same item (tool or argument, documented row in `docs/managed-mcp.md`, skill reference, contract version bump), names its follow-up item, or records an owner exclusion in the contract (`x-managed-mcp.exclusions`), mirroring `.claude/rules/one-hosted-ui.md`. The roadmap item's `mcp:` field records the choice.
- Details: `docs/managed-server.md`, `docs/managed-storage.md`, `docs/managed-identity.md`, `docs/managed-policy.md`, `docs/managed-platform-contract.md`.
