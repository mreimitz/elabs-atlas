---
type: "Research Note"
title: "Brand enforcement on free-form content — patterns of 2026-10-24"
description: "How slide tools, page builders, block editors and AI deck generators keep human- and LLM-written content on brand, the trade-offs of sanitization, validation and fixed vocabularies, and the eight-layer enforcement stack the owner adopted (P25)."
tags: ["research", "RS-18", "enforcement"]
timestamp: "2026-10-24T15:50:00Z"
status: "final"
---

# Brand enforcement on free-form content (2026-10-24)

Question: how do products enforce brand rules (colours, fonts, icon set, shapes, spacing) on
free-form content — especially LLM-generated HTML — while still letting the author compose?
Web research only; where a vendor page did not state something, it is marked unverified.

## What the references do

| Reference | Governance unit | What authors keep | Enforcement |
| --- | --- | --- | --- |
| PowerPoint slide master / Google Slides theme | Master + layouts of placeholders; items on the master are not editable in Normal view | Content in placeholders | Structural; free shapes escape it (the known weakness) |
| Canva Brand Controls and template locks | Brand Kit; admin-only colour and font control; per-element locks | Text lock = formatting fixed, content editable; image lock = style fixed, image replaceable | Locks; design approval; Canva AI respects locks |
| Beautiful.ai | Locked brand kits, locked key slides, role-based guardrails | Content in Smart Slides | Locks + automatic spacing |
| Slidev | Theme package with layouts, `global-top/bottom` fixed chrome; UnoCSS `safelist`/`blocklist` | Any Markdown, HTML, Vue, utility class | None at authoring; `dragPos` stores positions as data in front matter |
| Marp Core | Theme CSS scoped to the container; slide size fixed by the theme | Markdown + allowlisted HTML | Per-tag attribute allowlist: `class` allowed, `style` never, URL schemes filtered |
| Presenton | Template = folder of layouts, each exporting a Zod schema with min/max and descriptions; layouts use CSS variables | Typed slot content and a speaker note | Schema validation; the LLM never writes HTML; visual check at `/layout-preview` |
| Vercel json-render, Puck | Catalog of 20–40 typed components; "the catalog is the prompt" | A component tree | Validator rejects unknown types and props before render |
| Tiptap, Portable Text, Editor.js, BlockNote | Strict schema; non-conforming content is dropped | Blocks of the schema | Drops silently unless `enableContentCheck` reports |
| rehype-sanitize / DOMPurify | Allowlist of tags, attributes and attribute values (regex per class), `clobberPrefix`, protocols | Surviving HTML | Default schema has no `style` and no `className`; DOMPurify needs `FORBID_ATTR: ['style']` |
| Tailwind v4 `@theme { --*: initial }`, UnoCSS fixed theme + safelist | Utilities exist only for declared tokens | Token-derived classes | Build-time |
| stylelint-declaration-strict-value, Mozilla `use-design-tokens/color` | Lint | `var(--token)`, `color-mix()` on tokens | Rejects literal colours and sizes |
| CSS `@layer`, Shadow DOM | Cascade order independent of specificity; style isolation | — | Later layer wins; `style` attribute and unlayered rules still win (so they must be sanitized away); Shadow DOM is leak prevention, not security |
| Figma Design Lint | Styles of the library | — | Flags layers not using a style |

## What AI deck generators report

- **PPTAgent (EMNLP 2025):** editing against reference layouts with executable validation and at
  most two self-correction rounds reached 97.8 % success (GPT-4o) versus 80 % for from-scratch
  generation; the paper calls manual styling "challenging for automated generation".
- **Design Arena (50 000 AI slides):** let the browser do geometry — models are good at flexbox
  and grid, bad at coordinates; the converter/renderer is the quality gate; text overflow is the
  dominant defect.
- **Anthropic's pptx skill:** template slots are not source items; render every slide and inspect,
  "text overflow — check this first".
- **Production generative-UI practice (2026):** catalogs converge on 20–40 primitives; 200 is too
  many (wrong picks, hallucinated props); validate every output at runtime; version the catalog as
  a typed contract.
- **Silent stripping is bad with LLMs:** Tiptap and Marp drop non-conforming content without an
  error; explicit diagnostics fed back are what makes the retry loop work.

## Trade-offs

| | Author freedom | LLM reliability | Review burden | Safety when the template changes |
| --- | --- | --- | --- | --- |
| Sanitization (allowlist, strip `style`) | High | Medium: silent drops hide intent | Medium | Medium |
| Validation (schema and lint reject with diagnostics) | High within rules | High when errors feed back | Low | High if rules target tokens and slots, not pixels |
| Vocabulary (fixed primitives with typed props) | Lowest | Highest | Lowest | Highest: primitives re-render under the new template |
| Isolation (`@layer`, Shadow DOM) | complements | — | lowers it | High |

Nobody serious uses one layer alone: Marp = vocabulary + allowlist + scoped theme; Presenton =
vocabulary + schema + CSS variables; PPTAgent = reference layouts + executable validation + retry;
Canva = locks + brand palette + approval.

## The adopted stack (P25), parse time to render time

1. **The brand template is the single contract** (slide-master model): layout catalog with named
   regions, fixed chrome, tokens, icon ids, primitives, slide size. Presentations reference it by
   name and version, never copy it. Keep layouts few (think-cell: many similar layouts push
   authors to build from scratch).
2. **Directive vocabulary validated, not sanitized:** per-slide `layout:` must exist in the
   template; positions are data attributes the renderer applies (`:::box{x= y= w= h=}`, P14),
   never CSS; fixed elements have no position attribute and no directive to hide them.
3. **20–40 named primitives with typed props** (card, stat, callout, icon, timeline, comparison,
   grid …); unknown primitive → diagnostic, not a drop; icons by catalog id only, never inline SVG.
4. **Custom HTML through a sanitizer allowlist:** semantic tags; `class` only from a
   template-issued regex; no `style`, `<style>`, `<script>`, `id` (or clobber-prefixed); URL
   schemes restricted; every removal reported as a diagnostic to the author or Claude.
5. **Utility classes generated only from tokens** (Tailwind v4 `@theme { --*: initial }` or an
   UnoCSS preset with a fixed theme, safelist of the whole issued vocabulary, blocklist of
   arbitrary values such as `bg-[#…]`).
6. **Cascade isolation:** `@layer tokens, base, content, layouts, fixed;` author content in
   `content`, template layouts later, fixed chrome last; optionally a shadow root per content region
   sharing one adopted token sheet.
7. **Visual gate:** after render, check each slide for region overflow, collisions with fixed
   elements and off-canvas positions; feed structured diagnostics back to Claude with at most two
   retries.
8. **Template versioning:** minor = tokens/CSS, presentations follow automatically; major =
   removed layout or primitive props, a migration re-validates every presentation and lists
   diagnostics. The owner's refinement (P26): always latest by default, manual pin and a compare of
   one presentation under two template versions.

# Citations

- Canva: https://www.canva.com/help/brand-control/ ; https://www.canva.com/help/brand-template-locks/
- Beautiful.ai: https://beautiful.ai/brand-controls-themes ; Pitch: https://pitch.com/blog/manage-your-brand-in-the-library ; Gamma: https://gamma.app/explore/content/guides/how-gammas-smart-layouts-keep-your-presentations-sites-and-docs-on-brand
- PowerPoint: https://support.microsoft.com/en-US/PowerPoint/training/what-is-a-slide-master-in-powerpoint ; think-cell: https://www.thinkcell.com/en/blog/how-to-use-and-edit-slide-masters-in-powerpoint-presentations ; Google Slides: https://www.brightcarbon.com/blog/editing-themes-and-layouts-in-google-slides/
- Slidev: https://sli.dev/guide/write-theme ; https://sli.dev/custom/config-unocss ; https://sli.dev/custom/directory-structure ; https://sli.dev/features/draggable ; UnoCSS: https://unocss.dev/config/safelist
- Marp: https://github.com/marp-team/marpit/blob/main/docs/theme-css.md ; https://marp.app/docs/guide/directives ; https://github.com/marp-team/marp-core/blob/main/docs/configuration.md ; https://raw.githubusercontent.com/marp-team/marp-core/main/src/html/allowlist.ts
- reveal.js themes: https://revealjs.com/themes/ ; Quarto reveal themes: https://quarto.org/docs/presentations/revealjs/themes
- Presenton: https://docs.presenton.ai/creating-custom-presentation-templates ; https://docs.presenton.ai/creating-custom-presentation-layouts ; https://docs.presenton.ai/cloud/guides/create-from-json
- Sanitizers: https://github.com/wooorm/hast-util-sanitize ; https://raw.githubusercontent.com/syntax-tree/hast-util-sanitize/main/lib/schema.js ; https://github.com/cure53/DOMPurify ; https://editorjs.io/sanitizer/
- Token-only styling: https://tailwindcss.com/docs/theme ; https://github.com/AndyOGo/stylelint-declaration-strict-value ; https://firefox-source-docs.mozilla.org/code-quality/lint/linters/stylelint-plugin-mozilla/rules/use-design-tokens/color.html
- Isolation: https://css.oddbird.net/layers/explainer/ ; https://developer.mozilla.org/en-US/docs/Web/API/Web_components/Using_shadow_DOM
- Vocabularies: https://mdxjs.com/docs/using-mdx/ ; https://tiptap.dev/docs/editor/core-concepts/schema ; https://www.sanity.io/docs/studio/portable-text-editor-configuration ; https://editorjs.io/configuration/ ; https://www.blocknotejs.org/docs/features/ai/reference
- Generative UI: https://github.com/vercel-labs/json-render ; https://pyshine.com/json-render-Generative-UI-Framework-Keeps-AI-on-a-Leash/ ; https://puckeditor.com/blog/ai-slop-vs-constrained-ui ; https://tianpan.co/blog/2026/04/27/generative-ui-production-discipline
- AI deck generators: PPTAgent https://arxiv.org/html/2501.03936v3 ; Design Arena https://notes.designarena.ai/what-weve-learned-from-50-000-ai-slides-generations-open-sourced-for-you-today-2/ ; Anthropic pptx skill https://github.com/anthropics/skills/blob/main/skills/pptx/SKILL.md
- Design lint: https://uxdesign.cc/how-to-set-up-custom-design-linting-in-figma-using-the-design-lint-plugin-c435e2f8851b
- Unverified: whether Gamma and Pitch let editors override theme fonts or colours per element.
