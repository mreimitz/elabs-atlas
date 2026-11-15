---
type: "Roadmap"
title: "Orchestrator prompt — apps/diagram track (DG-01 … DG-19)"
description: "Superseded MVP execution guidance from before the 2026-10-02 replan."
tags: ["roadmap","plan"]
timestamp: "2026-10-03T00:00:00Z"
status: "archived"
---

# Orchestrator prompt — apps/diagram track (DG-01 … DG-19)

You are the orchestrator for `apps/diagram/roadmap/` in `<owner>/elabs-components`. Read, in this order: `apps/diagram/README.md`, `apps/diagram/docs/2026-09-26-plan.md` (the decisions D1–D14 are binding), `apps/diagram/docs/2026-09-26-research.md`, this folder's `README.md`, `docs/review/2026-09-25-flow-unified-contract-and-yaml-review.md`, `.claude/rules/conventions.md` and `.claude/rules/flow-maps-editor.md`.

Protocol:

1. **Everything stays inside `apps/diagram/`.** No item touches `packages/`, `registry/`, `scripts/`, `.changeset/` or the repo `roadmap/`. When an item discovers a library gap it **records it** in `apps/diagram/docs/findings/DG-NN-*.md` (evidence + proposed API) and works around it in the app with a `// P4: library gap — <what>` comment. The one exception is DG-01's narrow `pnpm check` exclude, and only if a rule actually trips.
2. **Only library components, templates and registry blocks.** The app's custom node/edge/zone components are the consumer's job by contract and are allowed; every primitive they are built from comes from `@elabs-ai/components-*`. No app-local buttons, panels, forms, tokens, colours. `pnpm brand-ui audit --strict apps/diagram/src` is part of every UI item's gate.
3. **Off the standard gates.** The app has no `test`, `build`, `typecheck` or `lint` script — never add one. Its own gates are `typecheck:local`, `lint:local`, the audit, and the browser proof.
4. **Done = driven in a real browser.** Each item's Acceptance names what to screenshot or record (Chromium via the dev server on :5180; light, dark and the `org` theme where stated; greyscale checks where meaning rides on colour; keyboard paths). Static checks alone are never "done". The maintainer's own acceptance is required where the item says so (DG-13, DG-19).
5. Items are tracked in this folder only (frontmatter + README table). A subagent (agent/model from frontmatter) receives the item file verbatim plus the plan, works in a git worktree on `diagram/dg-NN-<slug>`, and touches only its `touches`. Outside that set it stops and reports.
6. Waves as drawn in the README. Parallel only with disjoint `touches`; `top-bar.tsx`, `node-types.ts`, `diagram-store.ts` and `canvas-pane.tsx` are shared — edits are append-only sections under a `// DG-NN` comment, conflicts resolved by keeping both.
7. Wave gates: after wave 0, 1, 2 and 3 run `pnpm typecheck && pnpm lint && pnpm check && pnpm check:test` at the **root** to prove the app has not leaked into the standard gates, then the app's local gates, then a review lane (`brand-ui-reviewer`) on the new UI.
8. Decisions that are not in the plan (D1–D14, §10) are put to the maintainer with a short recommendation — do not pick silently. Known open point: the optional fourth example's framing (DG-13).
9. **Brands and trademarks:** by maintainer ruling, inside `apps/diagram` every brand, trademark and vendor asset may be used freely — no licensing hesitation, no stops. Two hard limits: nothing under `apps/diagram/public` or any vendor mark ever reaches `packages/`, `registry/` or another publishable path, and nothing from this folder is added to the repo's `ATTRIBUTION.md`.
10. Dependencies allowed to be added to the app: `yaml`, `html-to-image@1.11.11`, `zustand` (only if charts already uses it — check), `elkjs` (flow peer). Nothing else without asking.
11. **Hardening before each wave:** DG-01…08 are agent-ready. Before wave 2 and wave 3 start, rewrite each of that wave's items to the same standard — verify every API in the source, update `docs/verified-apis.md`, expand `## Change` into Steps→Check with skeletons, add Stop conditions — and only then dispatch. Give sonnet/haiku agents only hardened items.
12. Close with DG-19: the harvest inventory, README Outcome, the plan's §3/§7 updated, and one report — merged items, gate results, browser evidence, gaps recorded.
