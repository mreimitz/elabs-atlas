# Retire local file mode and guard hosted parity Update Log

## 2026-10-11

* **Steps 4 and 5 landed (switch-over)**: the owner used the hosted version ("works!") and decided that Docker is always required and that the local code removal (steps 2 and 3) follows after DG-127. `pnpm dev` now starts hosted Atlas (`scripts/dev-managed.mjs`, port 5181); the file-based local mode moved to `pnpm dev:local`. `.mcp.json` and the `atlas-diagram` skill use the hosted endpoint with `ATLAS_API_KEY`. PRODUCT.md N2 and gate 8, `.claude/CLAUDE.md`, the rules, AGENTS.md, README.md and the docs describe one runtime. Branch `wp/DG-113` (commit `69c2dfcf` and this entry). Gates: `pnpm check` 3311 pass, 0 fail; `pnpm format:check`; `pnpm lint:claude`; OKF validate PASS; hosted e2e 368/368 with 15 MCP checks against a throwaway `pnpm dev:managed` (one reported skip: the starter Examples sidebar row, until DG-127). Still open: steps 2 and 3, and the third milestone.

## 2026-10-10

* **Owner decision (2026-10-10)**: retirement of local file mode (steps 2-5) starts only after the owner has used the hosted version in the default debug run; nothing local is removed before then. The hosted-parity work lands through a pull request from `hosted-parity-int`.

* **Dependencies met (2026-10-10)**: DG-109, DG-110, DG-111 and DG-112 are delivered and retired into DC-08; DG-112 step 4 (MCP config and diagram skill to the hosted endpoint) moved here. Step 1 (CI hosted e2e job and the checked-in one-hosted-ui rule) landed earlier. Integration branch `hosted-parity-int`: `pnpm check` 3195/3195, DB suites green, image and smoke pass, hosted e2e 229/229 twice.

* **Initialization**: Created roadmap item [item.md](item.md).
