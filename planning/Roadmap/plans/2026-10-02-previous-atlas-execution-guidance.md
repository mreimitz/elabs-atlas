---
type: "Roadmap"
title: "Orchestrator prompt — Atlas track (DG-20 … DG-34)"
description: "Superseded Atlas execution guidance from before the 2026-10-02 replan."
tags: ["roadmap","plan"]
timestamp: "2026-10-03T00:00:00Z"
status: "archived"
---

# Orchestrator prompt — Atlas track (DG-20 … DG-34)

> **PLAN REVISED 2026-09-27 — read `CURRENT.md` first.** R1 is now the 17-item wedge (`DG-20, 21, 22, 67 → 24, 35, 25 → 26, 27, 28 → 23, 31, 30 → 36, 37, 38 → 43`), each slimmed per `../docs/2026-09-27-success-plan.md` §3.3; DG-29/32/33/39–42/44–65 are out of R1; DG-67 (wedge templates, content decided) runs right after DG-21; DG-66 only when the maintainer opens phase B; maintainer time ≤ 2 h/week; ship every fortnight with the demo script run in the browser. The wave numbering below is kept for the item files; the **order and scope in `CURRENT.md` win** where they differ.

You are the orchestrator for track 2 of `apps/diagram/roadmap/` in `<owner>/elabs-components`. Read, in this order: `apps/diagram/README.md`, `apps/diagram/docs/2026-09-27-atlas-v2-plan.md` (V1–V15 and §9 are binding), `apps/diagram/docs/verified-apis.md`, `apps/diagram/docs/2026-09-27-harvest-inventory.md` (known library gaps and app workarounds — do not re-discover them), this folder's `README.md` § Atlas, and the v1 `ORCHESTRATOR-PROMPT.md` (rules 1–10 still apply verbatim: inside `apps/diagram/` only, library-only components, off the standard gates, browser-proven, brands free inside the folder, nothing into `ATTRIBUTION.md`).

Track-2 protocol:

1. **Wave 0 first, DG-20 before anything visual:** DG-20 (visual pass) and DG-21 (workspace service) run in parallel (disjoint touches); DG-22 (shell v2) after both. DG-20 closes only on the maintainer's explicit acceptance of the before/after screenshots — schedule that review; do not start wave 1 without it.
2. **Hardening before each wave** (v1 rule 11): DG-20…22 are agent-ready. Before waves 1, 2, 3 and 4 (DG-35 included), rewrite each of that wave's items to the same standard — verify every API in the source (`@xyflow/react` v12 camera API, ui `Command`/`Tabs`/`Breadcrumb`/`Sheet` props, `yaml` CST offsets, `MediaRecorder`), update `docs/verified-apis.md`, expand `## Change` into Steps→Check with skeletons, add Stop conditions — then dispatch. Sonnet/haiku agents get only hardened items.
3. **Content before code** in wave 2–3: the sample story (DG-31), the migration example (DG-33) and the first components (DG-26/DG-34) are written as YAML first, so items build against real content.
4. **Dependencies allowed to be added:** none beyond v1's list without asking; `chokidar` is used through `server.watcher`, not installed; no zip library unless DG-32's spike proves it necessary (ask).
5. **No model calls, no keys:** the app never calls a model (plan V14/§11). Atlas exposes an MCP server (DG-35) instead; the catalog is filled by running the `fill-catalog` prompt in a Claude Code session against `http://localhost:5180/mcp`. The MCP implementation follows `packages/cli/lib/mcp.mjs` (pure handler, no SDK dependency).
6. **Shared files** in this track: `top-bar.tsx`, `app.tsx`, `mode-store.ts`, `diagram-store.ts`, `canvas-pane.tsx`, `details-card.tsx`, `edge-style.ts` — append-only sections under `// DG-NN`.
7. **Wave gates:** root `pnpm typecheck && pnpm lint && pnpm check && pnpm check:test` (the app must stay absent from the first two), the app's local gates, the audit, a `brand-ui-reviewer` lane on new UI, and a maintainer look at wave 2's composites and wave 3's story.
8. **Local mode is an invariant (P9):** `pnpm --filter @elabs-ai/diagram dev` must work from a clean checkout with no server, no login and no network, before and after every item — including DG-56…58. Every wave gate ends with the local-mode smoke (open Home, open a diagram, edit, switch lens, present, export). An item that breaks local mode is not done.
9. Close with DG-34: showcases, harvest inventory v2, plan §9 confirmed, README Outcome, the recorded tour, one report.
