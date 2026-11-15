---
type: "Roadmap Item"
title: "Icon-name scheme vendor/name, ServiceLogo wiring, vendored packs + index"
description: "Icon-name scheme vendor/name, ServiceLogo wiring, vendored packs + index"
tags: ["roadmap","DG-04","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "M (2 days)"
depends_on: ["DG-01"]
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D4; apps/diagram/docs/verified-apis.md → icons"
---


# DG-04 Icon scheme and packs

Read `docs/verified-apis.md` → icons. **Maintainer ruling (2026-09-26): inside `apps/diagram`, and only there, all brands, trademarks and vendor assets may be used freely.** No licensing stops. Two hard limits: nothing under `apps/diagram/public` ever reaches `packages/`, `registry/` or another publishable path, and nothing from this folder is added to the repo's `ATTRIBUTION.md`.

## Finding

- `ServiceLogo` (`packages/icons/src/service-logo.tsx`): `registerServiceLogos({ [name]: { src, label } })`, `<ServiceLogo name size variant decorative />`, monogram fallback for unknown names, `src` must be same-origin (Vite `public/` → `/icons/...`), `variant="mono"` greys a `src` image via CSS.
- The dialect refers to icons as `vendor/name`; the validator (DG-09) needs an index to warn on unknown names.
- Lucide is imported by name only (conventions: no barrel). A reserved `lucide/<name>` vendor needs an explicit map.

## Steps

1. `src/icons/icon-name.ts`:
   ```ts
   export interface IconRef { vendor: string; name: string }
   export function parseIconName(s: string): IconRef | null  // "aws/lambda" → {vendor:"aws", name:"lambda"}; no slash or empty part → null
   export function iconKey(ref: IconRef): string             // "aws/lambda"
   ```
   **Check:** `parseIconName("aws/lambda")`, `("lucide/database")`, `("bad")` → expected values (dev console).
2. `src/icons/lucide-map.ts`: `export const LUCIDE_ICONS = { server: Server, database: Database, "hard-drive": HardDrive, cloud: Cloud, users: Users, user: User, globe: Globe, lock: Lock, shield: Shield, key: Key, network: Network, router: Router, mail: Mail, "message-square": MessageSquare, file: File, folder: Folder, cpu: Cpu, layers: Layers, box: Box, workflow: Workflow, "git-branch": GitBranch, terminal: Terminal, monitor: Monitor, smartphone: Smartphone, building: Building, factory: Factory, warehouse: Warehouse, plug: Plug, cable: Cable, radio: Radio, activity: Activity, "bar-chart": BarChart3, table: Table, brain: Brain, bot: Bot, webhook: Webhook, timer: Timer, calendar: Calendar, "alert-triangle": AlertTriangle, check: Check } as const;` with one named import line per icon from `lucide-react`. `export function LucideByName({ name, size, className })` renders the mapped component or `null`.
   **Check:** `lint:local` green (no barrel import).
3. Vendored packs into `public/icons/<vendor>/`: `aws` (AWS Architecture Icons, the SVG "Architecture-Service-Icons" set, one file per service), `azure` (Azure Architecture Icons SVG), `gcp` (Google Cloud icons), `k8s` (kubernetes/community icons, `svg/resources`), `org`, `snowflake`, `databricks`, `clickhouse`, `salesforce`, `sap`, `oracle` — for the last seven: official brand marks and, where they exist, product-level marks (the organization: Cloud Analytics, Data Integration/Data Integration, Data Gateway, Answers, Automate, AutoML, Sense Enterprise; Snowflake: logo, warehouse/database glyphs from their icon set; Databricks: logo, workspace, Unity Catalog, Delta; ClickHouse: logo, ClickPipes; Salesforce: cloud logo, Data Cloud, MuleSoft; SAP: logo, S/4HANA, BTP; Oracle: logo, DB). File names lowercase-hyphen without vendor prefixes (`aws/lambda.svg`, not `aws/Arch_AWS-Lambda_64.svg`).
   **Check:** `find apps/diagram/public/icons -name '*.svg' | wc -l` ≥ 600; each vendor folder non-empty; no `.png`.
4. `scripts/build-icon-index.mjs`: walk `public/icons`, write `public/icons/index.json` as `{ "aws/lambda": { "path": "/icons/aws/lambda.svg", "label": "Lambda", "pack": "aws" }, … }` (label = filename → Title Case, `-` → space; keep a `labels.json` override per vendor folder if present). Add `"icons:index": "node scripts/build-icon-index.mjs"` to `package.json` scripts (turbo has no such task, so it stays off CI).
   **Check:** `pnpm --filter @elabs-ai/diagram icons:index` prints the total; `index.json` parses; spot-check five keys.
5. `src/icons/register-packs.ts`: `import index from "../../public/icons/index.json"` (Vite JSON import) → `registerServiceLogos(Object.fromEntries(Object.entries(index).map(([k, v]) => [k, { src: v.path, label: v.label }])))`; export `ICON_PACKS: { pack, count }[]`. Call once in `main.tsx` before render.
   **Check:** `<ServiceLogo name="aws/lambda" />` renders the mark; `name="nope/x"` renders the monogram.
6. `src/icons/icon-sheet.tsx` + hash route `#icons` in `app.tsx`: a grid of every index entry (`ServiceLogo size={32}` + key), a vendor filter (`Combobox` or `Badge` buttons), a `brand | mono` toggle, and a section for `lucide/*`.
   **Check:** screenshots per vendor, brand and mono, light and dark.
7. `sidebar-nav.tsx` "Icon packs": one `SidebarMenuItem` per pack with `SidebarMenuBadge` count; clicking navigates to `#icons` filtered.
8. `THIRD_PARTY_ICONS.md`: per pack — source URL + download date (so the pack can be refreshed) — and the two standing rules from the header. Not a licence file; not an input to `ATTRIBUTION.md`.
9. `typecheck:local`, `lint:local`, audit; `git status` shows nothing under `packages/`, `registry/`, and `ATTRIBUTION.md` unchanged. **Check:** quote.

## Acceptance

- Steps 5–6 screenshots; `#icons` shows all packs with counts matching `index.json`.
- Unknown name → monogram with accessible label (screenshot + DOM `aria-label`).
- `ATTRIBUTION.md` and `packages/**` untouched.

## Test / gate

Steps 6 and 9.

## Stop conditions

`registerServiceLogos` signature differs from verified-apis.md → read `service-logo.tsx` and adapt, quoting it · `index.json` exceeds 2 MB → split per vendor and lazy-import; note it.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-04-icon-scheme-and-packs.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-04
title: "Icon-name scheme vendor/name, ServiceLogo wiring, vendored packs + index"
status: done
priority: P0
effort: M (2 days)
wave: 1
depends_on: [DG-01]
blocks: [DG-05, DG-09]
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/src/icons/icon-name.ts (new)
  - apps/diagram/src/icons/lucide-map.ts (new)
  - apps/diagram/src/icons/register-packs.ts (new)
  - apps/diagram/src/icons/icon-sheet.tsx (new — dev route)
  - apps/diagram/src/app.tsx (hash route `#icons`)
  - apps/diagram/src/shell/sidebar-nav.tsx (Icon packs group)
  - apps/diagram/public/icons/<vendor>/**/*.svg (new)
  - apps/diagram/public/icons/index.json (new, generated)
  - apps/diagram/scripts/build-icon-index.mjs (new)
  - apps/diagram/THIRD_PARTY_ICONS.md (new)
  - apps/diagram/package.json (script `icons:index`)
source: apps/diagram/docs/2026-09-26-plan.md §2 D4; apps/diagram/docs/verified-apis.md → icons
```
