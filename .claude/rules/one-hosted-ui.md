---
paths:
  - "src/**/*"
  - "scripts/tests/managed-e2e-browser.mjs"
---

# One hosted UI

- Owner decision 2026-10-10: the file-based local mode is being retired (DG-113); hosted is the one product. Build and check every user-visible change in hosted mode (`pnpm dev`, also `pnpm dev:managed`, the default debug run). Never add a feature that works only in local mode.
- One component per screen (owner rule 2026-10-07). Hosted renders the same component as local mode with a hosted data source. Never build a hosted look-alike page, dialog or menu.
- In shared UI, a mode check (`version === 2`, `useManagedSession`, `isManagedPath`) may choose a data source or follow a server capability. It must never hide a feature. If the server cannot support something yet, say so in the item's log and track it; do not gate it silently.
- Every new user-visible hosted feature adds a check to `scripts/tests/managed-e2e-browser.mjs`. A failing check there is a product bug: fix the product, never weaken or skip the check.
- A change to UI runs, before merge, the walk steps it reaches by name: `pnpm gate --walk -- --only <step>[,<step>]`, or the walk script with `--origin` against its own `pnpm dev:managed`. A failed walk prints the `--only` command for its failed steps. The full walk runs once per batch, on merged main, not per branch (`docs/testing.md`, "Running walk steps alone").
