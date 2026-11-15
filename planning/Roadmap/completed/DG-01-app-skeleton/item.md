---
type: "Roadmap Item"
title: "Vite app skeleton @elabs-ai/diagram, off-CI scripts, tokens + brand-theme wiring"
description: "Vite app skeleton @elabs-ai/diagram, off-CI scripts, tokens + brand-theme wiring"
tags: ["roadmap","DG-01","P0"]
timestamp: "2026-10-03T00:00:00Z"
status: "done"
priority: "P0"
effort: "S (½ day)"
source: "apps/diagram/planning/Roadmap/plans/2026-09-26-plan-v1.md §2 D14; apps/diagram/docs/verified-apis.md"
---


# DG-01 App skeleton

Read `docs/verified-apis.md` first. Every import below is verified there.

## Finding

- CI (`.github/workflows/ci.yml` L43–62) runs `pnpm typecheck`, `lint`, `test`, `build` through turbo across every workspace package (`pnpm-workspace.yaml` globs `apps/*`) that has a script of that name. This app must never have those four script names.
- `fixtures/consumer-smoke/vite.config.ts` + `src/index.css` are the reference Vite consumer. Inside the workspace, packages resolve to `src` (their `exports["."]` → `./src/index.ts`), so Tailwind `@source` lines must point at `../../packages/<pkg>/src`.
- Brand theme families are copied folders, not package subpaths (`themes/README.md`; verified-apis.md → tokens). `apps/home` copies them at postinstall via `scripts/gen-home-themes.mjs`.

## Steps

1. Create `apps/diagram/package.json`:
   ```json
   {
     "name": "@elabs-ai/diagram", "version": "0.0.0", "private": true, "type": "module",
     "description": "Test & demo app: architecture diagrams from YAML on the flow canvas. Not deployed; not in the standard gates.",
     "scripts": {
       "dev": "node scripts/copy-themes.mjs && vite --port 5180 --strictPort",
       "build:local": "node scripts/copy-themes.mjs && vite build",
       "preview:local": "vite preview --port 5181",
       "typecheck:local": "node scripts/copy-themes.mjs && tsc --noEmit",
       "lint:local": "eslint .",
       "clean": "rm -rf dist .turbo src/themes"
     },
     "dependencies": {
       "@elabs-ai/components-editor": "workspace:*", "@elabs-ai/components-flow": "workspace:*",
       "@elabs-ai/components-icons": "workspace:*", "@elabs-ai/components-tokens": "workspace:*",
       "@elabs-ai/components-ui": "workspace:*",
       "@xyflow/react": "^12.11.1", "elkjs": "^0.12.0", "lucide-react": "^0.577.0", "monaco-editor": "<copy the exact range from packages/editor/package.json peerDependencies>",
       "react": "^19.0.0", "react-dom": "^19.0.0"
     },
     "devDependencies": {
       "@elabs-ai/components-eslint-config": "workspace:*", "@elabs-ai/components-typescript-config": "workspace:*",
       "@tailwindcss/vite": "<copy from fixtures/consumer-smoke/package.json>", "@types/react": "^19.0.2", "@types/react-dom": "^19.0.2",
       "@vitejs/plugin-react": "^4.3.4", "eslint": "^9.17.0", "typescript": "^5.7.3", "vite": "<copy from fixtures/consumer-smoke/package.json>"
     }
   }
   ```
   **Check:** `grep -E '"(test|build|typecheck|lint)"' apps/diagram/package.json` prints nothing.
2. `vite.config.ts`: `defineConfig({ plugins: [react(), tailwindcss()] })` — copy the imports from `fixtures/consumer-smoke/vite.config.ts`, drop the fatal-warning block. `index.html`: `<div id="root">`, `<script type="module" src="/src/main.tsx">`. `tsconfig.json`: extend the same base `apps/home/tsconfig.json` extends, `"include": ["src", "scripts"]`, `jsx: react-jsx`. `eslint.config.js`: copy `apps/home/eslint.config.js` and adjust ignores to `dist`, `src/themes`.
   **Check:** files exist; `cat apps/home/tsconfig.json` was read (quote the `extends` you used).
3. `scripts/copy-themes.mjs`: copy `../../themes/{org,clickhouse,salesforce,snowflake}/` (everything except `README.md`) into `src/themes/<slug>/`, overwriting; print the four slugs. `.gitignore`: `dist`, `node_modules`, `.turbo`, `src/themes/`.
   **Check:** `node apps/diagram/scripts/copy-themes.mjs && ls apps/diagram/src/themes/org` shows `org-fonts.css org-light.css org-dark.css fonts theme.ts`.
4. `src/index.css`, in this exact order:
   ```css
   @import "tailwindcss";
   @import "@elabs-ai/components-tokens/styles.css";
   @import "@elabs-ai/components-tokens/themes/light.css";
   @import "@elabs-ai/components-tokens/themes/dark.css";
   @import "./themes/org/org-fonts.css";      @import "./themes/org/org-light.css";      @import "./themes/org/org-dark.css";
   @import "./themes/clickhouse/clickhouse-fonts.css"; @import "./themes/clickhouse/clickhouse-light.css"; @import "./themes/clickhouse/clickhouse-dark.css";
   @import "./themes/salesforce/salesforce-fonts.css"; @import "./themes/salesforce/salesforce-light.css"; @import "./themes/salesforce/salesforce-dark.css";
   @import "./themes/snowflake/snowflake-fonts.css"; @import "./themes/snowflake/snowflake-light.css"; @import "./themes/snowflake/snowflake-dark.css";
   @import "@xyflow/react/dist/style.css";
   @source "../../../packages/ui/src"; @source "../../../packages/icons/src"; @source "../../../packages/flow/src"; @source "../../../packages/editor/src";
   @custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *, [data-theme="org-dark"], [data-theme="org-dark"] *, [data-theme="clickhouse-dark"], [data-theme="clickhouse-dark"] *, [data-theme="salesforce-dark"], [data-theme="salesforce-dark"] *, [data-theme="snowflake-dark"], [data-theme="snowflake-dark"] *));
   ```
   If a family lacks a `-fonts.css`, drop that one line (check `ls`). **Check:** `ls apps/diagram/src/themes/*/*.css` matches every `@import "./themes/…"` line.
5. `src/main.tsx`:
   ```tsx
   import { StrictMode } from "react"; import { createRoot } from "react-dom/client";
   import { ThemeProvider, BUILT_IN_THEME_DEFINITIONS } from "@elabs-ai/components-tokens";
   import { orgThemes } from "./themes/org/theme"; import { clickhouseThemes } from "./themes/clickhouse/theme";
   import { salesforceThemes } from "./themes/salesforce/theme"; import { snowflakeThemes } from "./themes/snowflake/theme";
   import "./index.css"; import { App } from "./app";
   createRoot(document.getElementById("root")!).render(<StrictMode><ThemeProvider themes={[...BUILT_IN_THEME_DEFINITIONS, ...orgThemes, ...clickhouseThemes, ...salesforceThemes, ...snowflakeThemes]} defaultTheme="light"><App /></ThemeProvider></StrictMode>);
   ```
   (Confirm each family's export name in its `theme.ts`; it is `<slug>Themes`.)
6. `src/app.tsx`: a `<main className="min-h-dvh bg-background p-8 text-foreground">` with `<Heading>Diagram</Heading>`, a `<Text>` line, a `<Button>` and a theme `<select>` built from `useTheme().themes` calling `setTheme` (plain `<select>` is fine for this smoke screen; DG-02 replaces it).
7. Root: `pnpm install`. **Check:** exit 0; `pnpm-lock.yaml` gained the app.
8. `pnpm --filter @elabs-ai/diagram dev` → open http://localhost:5180. **Check:** button is token-styled (not browser default); switching the select to `dark` and `org-light` visibly changes colours and font. Screenshot all three.
9. Root gates: `pnpm typecheck 2>&1 | grep -i diagram`, same for `pnpm lint`. **Check:** both print nothing. Then `pnpm check` and `pnpm check:test`. **Check:** green. If a `check` rule fails on `apps/diagram/**`, stop and report the rule id and message — do not patch the rule in this item.
10. `pnpm --filter @elabs-ai/diagram typecheck:local && pnpm --filter @elabs-ai/diagram lint:local`. **Check:** both green.

## Acceptance

- Screenshots from step 8 (light, dark, org-light) attached; the three look different and use tokens.
- Step 9 output quoted: the app is absent from root `typecheck`/`lint`; `check`/`check:test` green.
- No file under `packages/`, `registry/`, `scripts/` changed (`git status` quoted).

## Test / gate

Steps 8–10 are the gate. No unit tests (off-CI by rule).

## Stop conditions

A verified import in `docs/verified-apis.md` does not exist · `pnpm check` fails on the app · a theme family folder lacks `theme.ts`.

## Original roadmap metadata

Preserved verbatim from `roadmap/to_delete/DG-01-app-skeleton.md` when the roadmap moved into this bundle on 2026-10-03. Paths inside it are historical.

```yaml
id: DG-01
title: "Vite app skeleton @elabs-ai/diagram, off-CI scripts, tokens + brand-theme wiring"
status: done
priority: P0
effort: S (½ day)
wave: 0
depends_on: []
blocks: [DG-02, DG-04, DG-09]
agent: brand-ui-component-builder
model: sonnet
touches:
  - apps/diagram/package.json (new)
  - apps/diagram/vite.config.ts (new)
  - apps/diagram/index.html (new)
  - apps/diagram/tsconfig.json (new)
  - apps/diagram/eslint.config.js (new)
  - apps/diagram/scripts/copy-themes.mjs (new)
  - apps/diagram/src/main.tsx (new)
  - apps/diagram/src/index.css (new)
  - apps/diagram/src/app.tsx (new)
  - apps/diagram/src/themes/ (generated, git-ignored)
  - apps/diagram/.gitignore (new)
  - pnpm-lock.yaml (by `pnpm install`)
source: apps/diagram/docs/2026-09-26-plan.md §2 D14; apps/diagram/docs/verified-apis.md
```
