---
type: "Roadmap"
title: "apps/diagram — roadmap"
description: "Superseded roadmap index from before the 2026-10-02 replan."
tags: ["roadmap", "plan"]
timestamp: "2026-12-07T09:37:12Z"
status: "archived"
---

# apps/diagram — roadmap

> **Plan revised 2026-09-27:** what runs, in which order and how slim is decided by [`CURRENT.md`](2026-10-02-previous-current.md) and `../PRODUCT.md` §3 (see § Release view below). Orchestrators read `CURRENT.md` before dispatching.

Work packages for phases P0–P3 of `../docs/2026-09-26-plan.md`. Numbered `DG-NN` (diagram) so they never collide with the repo's `RM-NNN` tracks. P4 (the harvest into the library) is **not** here — it becomes a normal repo roadmap track under `roadmap/` because it changes published packages.

Status values: `planned`, `in-progress`, `done`, `dropped`. Definition of done for every item: **driven in a real browser** (`pnpm --filter @elabs-ai/diagram dev`), not only typechecked.

## Items

| ID                                                | Phase | Title                                                                                                                                                                                                                                                         | Depends on      | Library touch                                               | Status                                                |
| ------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ----------------------------------------------------------- | ----------------------------------------------------- |
| [DG-01](../completed/DG-01-app-skeleton/item.md)                    | P0    | Vite app skeleton `@elabs-ai/diagram`, off-CI scripts, tokens/theme wiring, `pnpm check` verified not tripping                                                                                                                                                | —               | —                                                           | done                                                  |
| [DG-02](../completed/DG-02-dashboard-shell-and-split/item.md)       | P0    | Dashboard app shell frame (`Templates/Dashboard` composition: `SidebarProvider`/`Sidebar`/`SidebarInset`) with editor/canvas split (`CodeEditor` + `CanvasShell`)                                                                                             | DG-01           | —                                                           | done                                                  |
| [DG-03](../completed/DG-03-hardcoded-diagram-elk/item.md)           | P0    | One hard-coded diagram on existing `FlowNode`/`FlowGroupNode`/`FlowEdge` laid out by `layoutFlowElk` (nested groups)                                                                                                                                          | DG-02           | fixes only                                                  | done                                                  |
| [DG-04](../completed/DG-04-icon-scheme-and-packs/item.md)           | P1    | Icon-name scheme `vendor/name`, `resolveIconName`, `registerServiceLogos` wiring, vendored packs + `public/icons/index.json` + `THIRD_PARTY_ICONS.md` (AWS, Azure, GCP, the organization, Snowflake, Databricks, ClickHouse, Salesforce, SAP, Oracle, Kubernetes, Lucide) | DG-01           | scheme + fallback candidate for `icons`                     | done                                                  |
| [DG-05](../completed/DG-05-service-and-actor-nodes/item.md)         | P1    | `ServiceNode` (`icon` + `card` variants), `ActorNode`, `DatastoreNode`, `QueueNode`, `ExternalNode`, `NoteNode` on `FlowNodeCard`/`FlowPort`/`flowToneVariants`                                                                                               | DG-04           | missing primitives → library items                          | done                                                  |
| [DG-06](../completed/DG-06-zone-node/item.md)                       | P1    | `ZoneNode`: `kind` × `owner` × `provider` boundary styles (`cva`), header with icon/owner tag, collapse, **auto-fit to children**                                                                                                                             | DG-03           | auto-fit hook + boundary `cva` → `FlowGroupNode` candidates | done                                                  |
| [DG-07](../completed/DG-07-data-flow-edge/item.md)                  | P1    | `DataFlowEdge`: kind/style/animated/secure/direction/step/protocol/schedule through `FlowEdgePath`; floating variant for zone endpoints                                                                                                                       | DG-03           | edge badge slot candidate                                   | done                                                  |
| [DG-08](../completed/DG-08-legend-and-title-block/item.md)          | P1    | Spec-driven legend (owners / providers / edge kinds) + title block                                                                                                                                                                                            | DG-06, DG-07    | `Legend` builder candidate                                  | done                                                  |
| [DG-09](../completed/DG-09-dialect-parser-validator-schema/item.md) | P2    | Dialect v0 parser (`yaml`, positions kept) + validator (issues `{path, code, message}` → line/col) + JSON Schema                                                                                                                                              | DG-01, DG-04    | —                                                           | done                                                  |
| [DG-10](../completed/DG-10-compiler-to-flowspec/item.md)            | P2    | Compiler: dialect → FlowSpec v1 (minimal in-app core) → React Flow; `children:`/`parent:` normalization; `a -> b: label` sugar; styles/classes                                                                                                                | DG-09, DG-05–07 | —                                                           | done                                                  |
| [DG-11](../completed/DG-11-layout-from-spec/item.md)                | P2    | Layout: nested ELK from spec, per-diagram and per-zone `direction`, `pinBackbone` where useful                                                                                                                                                                | DG-10           | per-zone direction → `layoutFlowElk` candidate              | done                                                  |
| [DG-12](../completed/DG-12-editor-integration/item.md)              | P2    | Editor integration: debounced parse → diff → patch nodes; issues panel; Monaco line markers                                                                                                                                                                   | DG-10           | —                                                           | done                                                  |
| [DG-13](../completed/DG-13-examples/item.md)                        | P2    | Examples: Snowflake + Databricks lakehouse on AWS · On-prem Analytics Server with DMZ · ClickHouse Cloud analytics stack; examples switcher in the sidebar                                                                                               | DG-11, DG-12    | —                                                           | done (accepted 2026-09-26)                            |
| [DG-14](../completed/DG-14-inspector-and-write-back/item.md)        | P3    | Inspector via `SchemaForm` from the node/edge definitions; edits write back to YAML (comments and key order preserved)                                                                                                                                        | DG-12           | `FlowNodeInspector` precedent                               | done (on main 2026-09-27, `c51e36d7`) |
| [DG-15](../completed/DG-15-manual-layout-and-reparenting/item.md)   | P3    | `layout: manual`: first-drag prompt, positions written back, drag re-parenting between zones                                                                                                                                                                  | DG-14           | —                                                           | done (on main 2026-09-27, `c51e36d7`) |
| [DG-16](../completed/DG-16-undo-share-files/item.md)                | P3    | Undo/redo (from `flow-builder` block), share URL (compressed YAML in hash), load/save `.yaml`                                                                                                                                                                 | DG-14           | —                                                           | done (on main 2026-09-27, `c51e36d7`) |
| [DG-17](../completed/DG-17-export/item.md)                          | P3    | Export: PNG 1×/2×/3×, SVG (`foreignObject`), copy as PNG — in-app `io/export.ts`; `html-to-image` measured and not added                                                                                                                                      | DG-13, DG-14    | export util → `CanvasShell` candidate                       | done (on main 2026-09-27, `c51e36d7`) |
| [DG-18](../completed/DG-18-interactive-layer/item.md)               | P3    | Interactive layer: hover details, zone collapse, step-through of numbered flows, presentation view                                                                                                                                                            | DG-13, DG-14    | —                                                           | done (on main 2026-09-27, `c51e36d7`) |
| [DG-19](../completed/DG-19-harvest-inventory/item.md)               | P3    | Harvest inventory: list every library gap found in DG-01…18 with evidence, as the input for the P4 track                                                                                                                                                      | DG-18           | becomes the repo roadmap track                              | done, accepted by the maintainer 2026-09-27 (on main, `c51e36d7`) |

## Waves

```
wave 0  DG-01 → DG-02 → DG-03                                   (sequential, one agent)
wave 1  DG-04 ─┬ DG-05        DG-06        DG-07                (parallel after DG-03/04)
               └──────────────────► DG-08
wave 2  DG-09 → DG-10 → DG-11 → DG-12 → DG-13
wave 3  DG-14 ─┬ DG-15   DG-16   DG-17   DG-18  → DG-19
```

**Agent-readiness:** DG-01 … DG-13 are written for any model tier — verified imports (`../docs/verified-apis.md`), file skeletons, numbered Steps with a Check after each, stop conditions. DG-14 … DG-18 were hardened to the same standard on 2026-09-26 against `62aa5f55` (reference code on the `diagram/harden3-w3-*` branches); DG-19 was briefed at dispatch (orchestrator prompt) and is done.

Each item file carries Finding / Change / Acceptance / Test-gate in the house format; acceptance always ends with the browser check. Orchestration protocol: `ORCHESTRATOR-PROMPT.md`. Findings per item go to `../docs/findings/`.

## Outcome

What the track delivered, per wave (all on main at `c51e36d7`, 2026-09-27):

- **Wave 0 (DG-01…DG-03).** The off-CI Vite app, the dashboard shell with the editor and canvas split, and one hard-coded diagram laid out by nested ELK. It surfaced the first library gaps: `ui` reading `process.env`, shell accessibility, canvas states and ELK on nested groups.
- **Wave 1 (DG-04…DG-08).** The icon-name scheme with vendored packs, the six node kinds, the zone (kind × owner × provider, auto-fit, collapse), the data-flow edge with all D12 axes, the spec-driven legend and the title block.
- **Wave 2 (DG-09…DG-13).** The dialect v0 parser, validator and JSON Schema; the compiler to FlowSpec v1 with a minimal in-app core; nested ELK layout with per-zone direction, routed edges and zone minimum sizes; editor integration with patching, an issues panel and Monaco markers; four reviewed examples.
- **Wave 3 (DG-14…DG-18, then DG-19).** Inspector with write-back into the text, manual layout and re-parenting, undo and redo, share link, file open and save, PNG and SVG export with copy as PNG, the hover details card, zone folds that stay exact in any order, the step walk-through and presentation mode. DG-19 closes the track with the harvest inventory.

Gate results on the main merge `c51e36d7` (run by the orchestrator before the push): root `pnpm typecheck`, `pnpm lint`, `pnpm check` (98/98) and `pnpm check:test` (470/470) exit 0; the app’s `typecheck:local` reports 0 errors; `lint:local` reports 12 warnings, all `conventions/i18n-strings`, the accepted baseline; `pnpm brand-ui audit --strict apps/diagram/src` exits 0.

Library gaps, by class: 120 inventory rows. **110 class (a)**, a library primitive missing; **4 class (b)**, app-local by design (vendored packs and licence notes, pack assets, icon-index labels, `cva` as an app dependency); **6 class (c)**, dialect changes for v0.1. The app’s 93 `// P4: library gap` comments map to 77 of those rows.

The inventory is [`../docs/2026-09-27-harvest-inventory.md`](../../Research/RS-02-library-harvest-inventory/outputs/2026-09-27-harvest-inventory.md) (on main since `c51e36d7`). It is the input for P4, which opens as a repo roadmap track on the maintainer’s decision.

---

## Release view (rethought 2026-09-27 — `../docs/2026-09-27-success-plan.md`; spec = `../docs/demo-script.md`)

| Release | Items | Gate |
| --- | --- | --- |
| **R1 — the wedge** (8 weeks, phase A = the maintainer alone) | DG-20, 21, 22, **67**, 24, 35 (done) → **DG-68, 69, 70, 26, 23** → DG-25, 27, 28 → DG-31, **30** → DG-36, 37, 38 → DG-43 (each slimmed per success plan §3.3); **DG-66** when phase B (C1) is decided | week 4: a real deal drawn in Atlas · week 8: ≥ 3 real diagrams, ≥ 3 stories sent, used unforced in weeks 7–8 |
| **R2 — platform** (gated by R1's metric) | DG-57, 56, 58, DG-61, 64, 59, 32, 41, 60 — ordered by what C1 asked for | second user via Entra; protected write refused server-side |
| **R3 — pulled** | everything else, filed only on a real user's pull | — |

Items **moved out of R1**: DG-29, DG-32, DG-33, DG-39…42, DG-44…65. They stay specified.

## Atlas — track 2 (v2 product plan, `../docs/2026-09-27-atlas-v2-plan.md`)

v1 (DG-01 … DG-19) is done. Track 2 turns the MVP into **Atlas**. Same rules: everything inside `apps/diagram/`, library-only components, off the standard gates, browser-proven. Items are hardened (verified imports, Steps→Check, skeletons, stop conditions) before their wave starts; DG-20…22 are hardened. **No model calls, no API keys anywhere: Atlas exposes an MCP server (DG-35) for LLM sessions instead.** Protocol: `ORCHESTRATOR-PROMPT-ATLAS.md`. The two-lens style track (DG-36 … DG-42) is specified in `../docs/2026-09-27-visual-lens-concept.md` and `../docs/2026-09-27-style-system-concept.md` (decisions S1–S10). The platform track (DG-56 … DG-58) follows `../docs/2026-09-27-platform-and-security-concept.md` (decisions P1–P8): Atlas is centrally deployed per vendor; DG-21 freezes the API contract the server implements.

| ID    | Wave | Title                                                                                                                                                       | Depends on          | Plan §     | Status  |
| ----- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ---------- | ------- |
| [DG-20](../completed/DG-20-visual-pass/item.md) | 0    | Visual pass to the Atlas bar: zone frames/rulers, provider tints, elevation + typography rungs, edge chips, title block, empty/loading states, motion tokens; maintainer review on 3 examples + 1 composite mock | —          | §8, V15    | done — on `main` (e4bf3803, pushed 2026-09-27) |
| [DG-21](../completed/DG-21-workspace-service/item.md) | 0    | Workspace service: Vite dev middleware `/api/workspace/*` (list/read/write/move/trash/thumbnail), `workspace/` folder with `components/` root, autosave, Versions from `git log`, file watcher → live reload | —   | §3, V5, V6 | done — on `main` (e4bf3803, pushed 2026-09-27; conflict-discard fix dfa2c091) |
| [DG-22](../completed/DG-22-shell-v2/item.md) | 0    | App shell v2: Home / Workspace tree / Catalog / Settings rail; diagram **tabs**; view ⇄ edit mode (`E`); rename to Atlas; keyboard map                       | DG-21               | §3.1, V7   | done — on `main` (e4bf3803, pushed 2026-09-27, with both review rounds' fixes) |
| [DG-23](../completed/DG-23-home/item.md) | 1    | Home: recents with saved PNG thumbnails, folder tree + components (used-in), health tiles, start-from (blank/template/connect-an-LLM), global search       | DG-21, DG-22        | §3.2, V8, V14 | done (R1, recovery c847a47f) |
| [DG-35](../completed/DG-35-mcp-server/item.md) | 1    | Atlas MCP server: `/mcp` on the dev server (dependency-free JSON-RPC like the CLI) — workspace, spec, compose, catalog, render/open/present tools; resources; `author-diagram` / `fill-catalog` / `write-story` prompts; a skill for the brand-ui plugin | DG-21 | §11, V14 | done (R1 cut) — on `main` (e4bf3803): 16 tools, 2 prompts, empty resources |
| [DG-24](../completed/DG-24-catalog-service/item.md) | 1    | Catalog service + metadata: `catalog/<vendor>.yaml` filled by an LLM session through the MCP server (curated), parts, merge with the icon index; validator + hover card read it; in-app edit with write-back | DG-21, DG-35 | §4.1, V9 | done — service/pages plus reviewed Org8/Azure186/AWS246 fill (b9412487) |
| [DG-25](../completed/DG-25-details-card-v2/item.md) | 1    | Details card v2: name, description (markdown), docs ↗, status/metrics row, composite peek; catalog pages with used-in and inline edit                        | DG-24               | §3.3, §3.6 | done (R1) |
| [DG-26](../completed/DG-26-dialect-v1-composition/item.md) | 2    | Dialect v1 reference-first syntax (`ref:`), bounded workspace resolver, dotted endpoints, read-only inline expansion and v0 migration | DG-21, DG-24 | §4, V1–V4, V13 | done (R1 scope) |
| [DG-27](../completed/DG-27-composite-rendering/item.md) | 2    | Composite rendering: collapsed composite node with inner-port edges, expanded inline zone with prefixed ids, switch with transition, drill-down (zoom-in + breadcrumb + Esc), "Open diagram" tab | DG-26 | §3.3, V3 | done (R1 scope) |
| [DG-28](../completed/DG-28-language-service/item.md) | 2    | Language service: schema completions/hover, id completions, icon + component completions with previews, snippets, quick-fixes; wired through `CodeEditor.onMount` | DG-24, DG-26 | §5 | done (R1, 8505d65b) |
| [DG-29](../DG-29-catalog-panel-palette/item.md) | 2    | Catalog panel with drag-to-canvas (writes YAML into the drop zone) + ⌘K command palette insert                                                                | DG-24, DG-26        | V10        | planned |
| [DG-30](../completed/DG-30-flow-particles/item.md) | 3    | Flow particles: canvas overlay, cadence/sprite/density profiles, zoom-scaled speed, off-screen skip, reduced-motion off, export-excluded, story dimming      | DG-26               | §7, V12    | done (R1, 4f0139ad) |
| [DG-31](../completed/DG-31-story-engine-v2/item.md) | 3 | Authored stories, fit/follow camera, dimming, safe captions/callouts, story bar and IntelliSense; R1 hardened slice | DG-26, DG-27 | §6, V11 | done (8505d65b) |
| [DG-32](../DG-32-present-mode-v2/item.md) | 3    | Present mode v2: full-screen, presenter window with speaker notes (BroadcastChannel), story link `#present&step=n`, per-step PNG/SVG export, WebM recording  | DG-31               | §3.5, V11  | planned |
| [DG-33](../DG-33-live-ops-layer/item.md) | 3    | Live-ops layer: `status` dots/ghosting, `phase` slider, metrics in the card, story glow; legend entries for status/phase                                     | DG-26, DG-25        | V13        | planned |
| [DG-36](../completed/DG-36-visual-layer/item.md) | 3    | Visual layer in the dialect: `visual:` block (boxes, lanes, pills, hides, flow overrides), zone roles, derivation rules, materialize, catalog `capability` field | DG-26, DG-24 | visual-lens §3, §6 | done (R1, 753a4dd5) |
| [DG-37](../completed/DG-37-style-system/item.md) | 3    | Style system: profile schema + loader + cascade (theme → workspace → folder → diagram), four box anatomies, lens renderers, profile linter; `atlas-clean` / `atlas-visual` / `org-marketecture` | DG-36, DG-20, DG-21 | style-system §2, §4 | done (R1, ac5033de) |
| [DG-38](../completed/DG-38-lens-switch/item.md) | 3    | Lens switch: Technical \| Visual, profile chip (view-only swap, Apply to…), lane layout, **the smooth animated lens transition (S10, choreography §7)**, box hover/⌥-click, export/present honour the lens | DG-37, DG-27, DG-31 | visual-lens §5, style-system §7 | done (R1, ac5033de) |
| [DG-41](../completed/DG-41-styles-page/item.md) | 3    | Styles page + profile editor with live preview; folder settings; inspector Diagram section; MCP `style.*`; completions | DG-37, DG-22 | style-system §3 | planned |
| [DG-42](../completed/DG-42-theme-bindings/item.md) | 3    | Theme bindings: hero + default profiles per theme family (S1); AWS/Azure/GCP families app-side (S2); neutral owner colouring (S3) | DG-37 | style-system §6 | planned |
| [DG-39](../DG-39-vendor-profiles/item.md) | 4    | Vendor profiles from public material (SAP repo first, AWS, Azure, GCP; Databricks pill set); the organization deck's 11 diagrams reproduced side by side (on-brand acceptance) | DG-38, DG-42 | style-system §1, §4, S6, S7 | planned |
| [DG-40](../DG-40-pptx-export/item.md) | 4    | PPTX export with editable shapes (pptxgenjs), one slide per diagram or story step, both lenses | DG-38 | S9 | planned |
| [DG-56](../completed/DG-56-sharing-permissions-ui/item.md) | 4    | Sharing & permissions UI: spaces, share dialog, visibility chips, permission-aware actions, owner component page (protection `locked` default, extension points, releases), request-change | DG-21, DG-26, DG-27, DG-23 | platform §3, §6; P4–P6 | planned |
| [DG-57](../completed/DG-57-atlas-server/item.md) | 5    | **Atlas server** (`apps/atlas-server`): the frozen API contract with OIDC (Entra first), permissions, Git-backed store, releases, audit, MCP OAuth 2.1, container image — starts after wave 2 (P7) | DG-21, DG-26, DG-35, DG-56 | platform §4–§5; P1–P3, P7 | planned |
| [DG-58](../completed/DG-58-hosted-publishing/item.md) | 5    | Hosted publishing, phase 1 org-wide: share links, view pages, viewer bundle; phase-2 hooks (public links, guest review) | DG-57, DG-43 | platform §3.5; P6 | planned |
| [DG-43](../completed/DG-43-publish-interactive-html/item.md) | 3    | **Publish**: self-contained interactive HTML (viewer bundle) + folder → static site + embed — R1's closing item | DG-38, DG-31 | gap review G1; N12 | done (R1 single-file scope, fbcb4df5) |
| DG-59 (in the source repository) | 4 | Brand & third-party terms review with the deployment lens; served notices; font policy; product-name check | DG-24 | N1, N6 | planned |
| [DG-60](../completed/DG-60-dialect-compatibility/item.md) | 4 | Dialect compatibility: additive-only within a major, deprecations, upgraders, corpus tests | DG-26 | N3 | planned |
| [DG-61](../completed/DG-61-product-ci/item.md) | 4 | Product CI: separate workflow for the app (later server) — contract, corpus, local-mode smoke, browser tests; library gates untouched | DG-21, DG-60 | N9, N2 | planned |
| [DG-62](../DG-62-performance-harness/item.md) | 4 | Performance budgets + harness (N4) in the app's CI | DG-30, DG-38, DG-23 | N4 | planned |
| [DG-63](../DG-63-first-library-harvest/item.md) | 4 | First library harvest track (P4) proposed from the inventory; app re-pointed at library versions as they land | DG-27, DG-28, DG-19 | N10 | planned |
| [DG-64](../completed/DG-64-security-hardening/item.md) | 4 | Security hardening: markdown without raw HTML, SVG sanitising, limits, CSP, MCP 'text is data' | DG-25, DG-35, DG-43 | N5 | planned |
| [DG-65](../completed/DG-65-data-classification-retention/item.md) | 5 | Data classification & retention; DPA-ready data-handling doc | DG-57, DG-56 | N8 | planned |
| [DG-34](../completed/DG-34-closure/item.md) | 4    | Closure: examples rebuilt as Atlas showcases (one composite landscape, one story with 6 steps, one phased migration), harvest inventory v2, plan §9 assumptions confirmed, maintainer acceptance | all incl. DG-36…42 | — | planned |

### Waves

```
wave 0  DG-20 visual pass ─┐  DG-21 workspace service ─┐
                            │                            ├─▶ DG-22 shell v2
wave 1  DG-35 mcp server ─▶ DG-24 catalog ─▶ DG-25 details card │ DG-23 home
wave 2  DG-26 dialect v1 + composition ─▶ DG-27 composites │ DG-28 language service │ DG-29 catalog panel + ⌘K
wave 3  DG-30 particles ─▶ DG-31 story ─▶ DG-32 present │ DG-33 live-ops
wave 3b DG-36 visual layer ─▶ DG-37 style system ─▶ DG-38 lens switch (after DG-27, DG-31) │ DG-41 styles page │ DG-42 theme bindings
wave 3c DG-43 publish interactive HTML (R1 closes here)
wave 4  DG-39 vendor profiles + the organization reproduction │ DG-40 pptx │ DG-56 sharing UI │ DG-59…64 product hygiene ─▶ DG-34 closure
wave 5  DG-57 atlas-server ─▶ DG-58 hosted publishing │ DG-65 data classification   (platform track; candidates DG-43…55 from the persona gap review are unfiled)
```

| DG-66 (in the source repository) | 3    | C1 onboarding: shared Git workspace repo, the wedge template + `analytics-cloud-tenant` component, 10-minute video, feedback loop, office hour, metric script | DG-43, DG-31, DG-38 | success plan §3.2, §4 | planned |
| DG-67 (in the source repository) | 0    | Wedge templates: *Analytics Cloud + customer landscape*, *Data Integration Cloud pipeline* (deck slide 4), `analytics-cloud-tenant` component — content from the maintainer's 30-minute session | DG-21 | success plan §3.3 | done (content) — on `main` (e4bf3803); renders once DG-26 reads dialect v1 |
| [DG-68](../completed/DG-68-shell-polish-title/item.md) | 1    | Shell polish: breadcrumb = path, tab = title, title block at `title` rung with description; examples get `description:` — maintainer review 2026-09-27 | DG-22 | maintainer review | done (main 05038b03) |
| [DG-69](../completed/DG-69-catalog-update-new-entries/item.md) | 1    | `catalog_update` creates entries without an icon (generic glyph by `kind`) and new vendors (`create_vendor`); the dialect resolves such slugs — maintainer 2026-09-27 | DG-24, DG-35 | maintainer | done |
| [DG-70](../completed/DG-70-live-view-url/item.md) | 1    | Live view `#v/<path>`: chrome-less, read-only, redraws on every write; every writing MCP tool returns `view` — maintainer 2026-09-27 | DG-21, DG-35 | maintainer | done |
