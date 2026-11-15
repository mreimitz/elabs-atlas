---
type: "Research Note"
title: "Reference study — docs-as-code slide dialects"
description: "Slidev, Marp, Quarto/Pandoc, Presenterm, reveal-md, remark, Deckset, iA Presenter, Beamer, Typst Touying: slide separators, layouts and slots, positioning, builds, notes, visibility, identity; recommended Atlas grammar."
tags: ["research", "RS-18", "reference-study"]
timestamp: "2026-10-24T19:00:00Z"
status: "final"
---

# Docs-as-code presentation dialects (Markdown/text slide formats) — survey and grammar recommendations for Atlas

Scope: official docs of Slidev, Marp/Marpit, Quarto revealjs, Pandoc, reveal.js, reveal-md, remark, Presenterm, Deckset, iA Presenter, Obsidian Advanced Slides, mdx-deck, Typst (Touying/Polylux), Beamer, md2googleslides. Research date: 2026-10-24. All syntax quoted from the cited pages; where a page could not be fetched this is recorded under Gaps rather than reconstructed from memory.

## KQ1. How do the major dialects express slides, layouts, slots, fragments/builds, notes, transitions, embeds and per-slide metadata?

### Takeaway
Three design families exist: (a) **YAML-frontmatter-per-slide + HTML/Vue** (Slidev), (b) **HTML-comment directives** (Marp/Marpit, Presenterm, reveal-md, md2gslides), and (c) **Pandoc attribute/fenced-div grammar** (`::: {.class key=val}` on divs, `{...}` on headings — Quarto, Pandoc). Quarto/Pandoc is the only family with a *uniform* attribute grammar (`{#id .class key=value}`) usable on slides, divs, images and code alike, which is why it maps most directly onto Atlas's planned `::`/`:::`/`{...}` directives.

### Cited Findings

**Slidev (Vue/Vite; Markdown + frontmatter + HTML components)**
- Slides are separated with `---` padded by blank lines; the first frontmatter block is the "headmatter" for the whole deck, later blocks configure individual slides, e.g. `--- / layout: center / background: /background-1.png / class: text-white / ---`; a slide can consist only of frontmatter with `src: ./pages/4.md` to import another file — [Slidev Syntax Guide](https://sli.dev/guide/syntax)
- Presenter notes: "Put a comment block at the end of a slide" (`<!-- This is a **note** -->`); a comment in the middle of a slide is not a note; basic Markdown/HTML renders in notes — [Slidev Syntax Guide](https://sli.dev/guide/syntax)
- Click markers in notes: `[click]` at the start of a line syncs the notes segment with the next click; `[click:{n+1}]` skips n clicks (example `[click:3] Last click (skip two clicks)`); "Slidev divides the content between the click markers and highlights it in presenter notes" — [Slidev Click Marker](https://sli.dev/features/click-marker)
- Layouts are Vue components set via `layout:` frontmatter; "By default, the layout of the first slide is `cover`, and the rest are `default`"; load order is default → theme → addons → local `layouts/` dir, last wins — [Slidev Layout guide](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/guide/layout.md)
- Built-in layouts: center, cover, default, end, fact, full, image-left/right (`image`, `class` props), image (`image`, `backgroundSize`), iframe-left/right/iframe (`url`), intro, none, quote, section, statement, two-cols (named slot `::right::`), two-cols-header (`::left::`, `::right::` plus default slot for the header). Example: `---\nlayout: two-cols\n---\n\n# Left\n\nThis shows on the left\n\n::right::\n\n# Right\n\nThis shows on the right` — [Slidev Built-in Layouts](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/builtin/layouts.md)
- Per-slide frontmatter options: `clicks`, `clicksStart`, `background`, `disabled` ("completely disable and hide the slide"), `hide` (same as disabled), `hideInToc`, `layout`, `class`, `level`/`title` (TOC overrides), `preload`, `routeAlias` ("create a route alias that can be used in the URL or with the <Link> component"), `src`, `transition`, `clickAnimation`, `zoom`, `dragPos` (`Record<string,string>`) — [Slidev Customization](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/custom/index.md)
- Headmatter options include `theme`, `addons`, `aspectRatio`, `canvasWidth`, `transition`, `clickAnimation`, `defaults`, `drawings`, `fonts`, `plantUmlServer`, `monaco`, `routerMode`, `colorSchema`, `seoMeta`, etc. — [Slidev Customization](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/custom/index.md)
- Fragments: `<v-click>`, directive `v-click` on any element; `v-after` shows with previous click (`<img v-after />` ≡ `v-click="'+0'"`); `<v-clicks>` applies to all children, with `depth="2"` for nested lists and `every="2"`; `v-click.hide`; enter/leave range `v-click.hide="[2, 4]"` (end exclusive); absolute (`v-click="3"`, `at="2"`) vs relative (`at="+2"`, `'-1'` — "don't forget the single quotes for the relative values"); code-highlight steps ```` ```js {none|1|2}{at:'+5'} ````; `clicks: 10` frontmatter overrides total; presets `fade`, `up`, `scale`, `none`… via `clickAnimation:` — [Slidev Animations](https://sli.dev/guide/animations)
- `v-motion` with `:initial`, `:enter`, `:leave`, `:click-1`, `:click-2-4` variants; transitions via `transition: slide-left` (built-ins fade, fade-out, slide-left/right/up/down, view-transition) and `transition: go-forward | go-backward` for direction-specific — [Slidev Animations](https://sli.dev/guide/animations)
- Free placement: `v-drag`; each position is five values "Left, Top, Width, Height, Rotate"; stored either inline `<img v-drag="[Left,Top,Width,Height,Rotate]">` or named in frontmatter `dragPos:\n  square: Left,Top,Width,Height,Rotate` referenced by `v-drag="'square'"`; "Slidev use regex to update the position value in the slide content" so the frontmatter approach is recommended; Height `NaN`/`_` = auto height; `<v-drag-arrow />` — [Slidev Draggable](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/features/draggable.md)
- Embeds listed: Shiki code, Monaco editor/runner, Shiki Magic Move, TwoSlash, Mermaid, PlantUML, LaTeX (KaTeX), MDC/Comark syntax, scoped `<style>` — [Slidev Syntax Guide](https://sli.dev/guide/syntax)

**Marp / Marpit**
- Directives are either in front-matter ("It must be the first thing of Markdown, and between the dash rulers", YAML) or HTML comments `<!-- theme: default -->`; **global** directives (`theme`, `headingDivider`, `lang`, `style`) apply to the deck, last one wins; **local** directives (`paginate`, `header`, `footer`, `class`, `backgroundColor`, `backgroundImage`, `color`) "apply to defined page and following pages"; **spot** directives use `_` prefix to apply to one page only: `<!-- _backgroundColor: aqua -->`, `<!-- _class: lead -->` — [Marpit Directives](https://raw.githubusercontent.com/marp-team/marpit/main/docs/directives.md)
- `paginate` values: `true` (show, increment), `false` (hide, increment), `hold` (show, no increment), `skip` (hide, no increment) — [Marpit Directives](https://raw.githubusercontent.com/marp-team/marpit/main/docs/directives.md)
- Image syntax via alt-text keywords: `![w:32 h:32] (image.jpg)`; filters `![brightness:.8 sepia:50%] (...)`; `![bg] (...)` backgrounds with `cover`/`contain`/`fit`/`auto`/`x%`; split backgrounds `![bg left] (...)`, `![bg left:33%] (...)`; multiple bgs tile horizontally, `![bg vertical] (...)` stacks; advanced backgrounds are "experimental" and "work only in an inline SVG slide"; viewport-relative units are forbidden "to ensure immutable render result" — [Marpit Image Syntax] (https://raw.githubusercontent.com/marp-team/marpit/main/docs/image-syntax.md)
- `![bg]()` cannot be used inside `header`/`footer` directives — [Marpit Directives](https://raw.githubusercontent.com/marp-team/marpit/main/docs/directives.md)

**Quarto revealjs**
- Slides from `##` (level-1 `#` = section title slides); `---` also separates untitled slides; `slide-level` configurable; omit `title`/`author` to skip auto title slide — [Quarto Reveal basics](https://quarto.org/docs/presentations/revealjs/index.html)
- Incremental: `incremental: true` globally; `::: {.incremental}` / `::: {.nonincremental}`; pause line `. . .` — [Quarto Reveal basics](https://quarto.org/docs/presentations/revealjs/index.html)
- Columns: `:::: {.columns}\n\n::: {.column width="40%"}\nLeft column\n:::\n\n::::` — [Quarto Reveal basics](https://quarto.org/docs/presentations/revealjs/index.html)
- Per-slide heading attributes: `## Slide Title {.smaller}`, `{.scrollable}`, `{footer=false}`, `{transition="fade" transition-speed="fast"}`, `{transition="fade-in slide-out"}`; per-slide footer via `::: footer` div; `::: aside`; tabsets `::: {.panel-tabset}`; code `{.python code-line-numbers="|6|9"}` progressive highlight — [Quarto Reveal basics](https://quarto.org/docs/presentations/revealjs/index.html), [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Speaker notes: `::: {.notes}\nSpeaker notes go here.\n:::`, press `S` — [Quarto Reveal basics](https://quarto.org/docs/presentations/revealjs/index.html)
- Absolute position: `.absolute` with `top/left/bottom/right/width/height`, "Unitless values are treated as pixels. The default slide size is 1050 x 700", e.g. `{.absolute top=200 left=0 width="350" height="300"}` — [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Layout helpers `.r-stack`, `.r-fit-text`, `.r-stretch` (single top-level image gets it automatically; disable via `auto-stretch: false` or `.nostretch`) — [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Fragments: `.fragment` plus `.fade-out`, `.fade-up`, `.grow`, `.shrink`, `.highlight-red`, `.semi-fade-out`, `.fade-in-then-out`; nested fragment divs apply effects in sequence; `fragment-index=3` for explicit order (shared indices allowed); custom `.custom` effects — [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Auto-animate: `auto-animate=true` on two adjacent slides; matching by text+node type, media `src`, DOM order; `data-id="box1"` explicit match "takes priority"; settings `auto-animate-easing`, `-unmatched`, `-duration`, `-delay` (element only), `auto-animate-id`/`auto-animate-restart` — [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Transitions: `none, fade, slide, convex, concave, zoom`; global `transition`, `background-transition`, `transition-speed` — [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Title-slide background via `title-slide-attributes:` map with `data-background-image`, `data-background-size`, `data-background-opacity` — [Quarto Reveal basics](https://quarto.org/docs/presentations/revealjs/index.html)
- Slide numbers: `slide-number` accepts `true/false` or formats `c/t` (default), `c`, `h/v`, `h.v`; `show-slide-number: all|print|speaker`; jump-to-slide accepts a number or id ("will try to locate a slide with a matching id"); `hash-type` defaults to `title`, can be `number`; `chalkboard: true`; multiplex produces `presentation.html` + `presentation-speaker.html` — [Quarto Presenting](https://quarto.org/docs/presentations/revealjs/presenting.html)

**Pandoc (base grammar for Quarto; beamer/pptx/reveal targets)**
- Slide level rule: "the slide level is the highest heading level in the hierarchy that is followed immediately by content, and not another heading"; override via `--slide-level`; `--slide-level=0` makes reveal.js "only interpret horizontal rules as slide boundaries"; headings above slide level become "title slides"; with slide level 2 reveal.js produces 2-D layout (level-1 horizontal, level-2 vertical) — [Pandoc 10.1](https://pandoc.org/chunkedhtml-demo/10.1-structuring-the-slide-show.html)
- Incremental: `::: incremental` / `::: nonincremental` fenced divs (recommended) or the older block-quote trick `> - Eat spaghetti`; wrap in `::: wrapper` to avoid the trick — [Pandoc 10.2](https://pandoc.org/chunkedhtml-demo/10.2-incremental-lists.html)
- Notes: `::: notes ... :::`, supported in reveal.js, pptx and beamer, not other HTML formats — [Pandoc 10.5](https://pandoc.org/chunkedhtml-demo/10.5-speaker-notes.html)
- Columns: `:::::::::::::: {.columns}` / `::: {.column width="40%"}`; beamer-only `align` (top, top-baseline, center, bottom), `totalwidth`, `.onlytextwidth` — [Pandoc 10.6](https://pandoc.org/chunkedhtml-demo/10.6-columns.html)
- Per-slide backgrounds: attribute on the first slide-level heading, heading may be empty: `## {background-image="/path/to/special_image.jpg"}`; reveal attributes `background-size`, `background-repeat`, `background-color`, `transition`, `transition-speed` pass through, "The `data-` prefix is added automatically"; global `background-image` YAML becomes `parallaxBackgroundImage` on reveal — [Pandoc 10.8](https://pandoc.org/chunkedhtml-demo/10.8-background-in-reveal.js-beamer-and-pptx.html)

**reveal.js core (target of Quarto/Pandoc/reveal-md/Obsidian)**
- `data-visibility="hidden"` removes a slide from the DOM at init (v4.1.0+); `data-visibility="uncounted"` hides from numbering/progress but "only works for slides at the end of the presentation" — [reveal.js Slide Visibility](https://revealjs.com/slide-visibility/)
- Auto-animate matching: text matches when "both the text contents and node type are identical"; media by `src`; `data-id` "prioritize[d] above our automatic matching"; `data-auto-animate-id` groups, `data-auto-animate-restart` breaks; code blocks animate when `data-line-numbers` enabled and `data-id` matches — [reveal.js Auto-Animate](https://revealjs.com/auto-animate/)

**reveal-md**
- Separators `\n---\n` (horizontal) and `\n----\n` (vertical), both overridable via `--separator`/`--vertical-separator` or front matter `separator: <!--s-->`; notes by a line starting `Note:`; slide attributes `<!-- .slide: data-background="./image1.png" -->`; front matter `title`, `theme`, `revealOptions:` — [reveal-md README](https://raw.githubusercontent.com/webpro/reveal-md/main/README.md)

**remark**
- `---` separates slides ("not a horizontal rule"); `--` creates an incremental slide that "inherit[s] the content of the previous one"; `???` separates notes (each increment gets its own notes); slide properties are key-value lines at the top of a slide: `name: agenda` (link target `#agenda`), `class: center, middle`, `background-image: url(image.jpg)`, `count: false`, `template: other-slide`, `layout: true` (hidden template slide for subsequent slides), `exclude: true`; content classes `.class[content]` → span, multi-line → div; `{{content}}` placeholder in templates; `name`/`layout` are not inherited, `class` merges — [remark Markdown wiki](https://github.com/gnab/remark/wiki/Markdown)

**Presenterm (terminal)**
- Slides end with `<!-- end_slide -->` ("uses a special `end_slide` HTML comment") rather than thematic breaks; YAML front matter `title`, `sub_title`, `author`/`authors` builds an intro slide; setext headings become slide titles — [Presenterm Introduction](https://mfontanini.github.io/presenterm/features/introduction.html)
- Commands are HTML comments: `<!-- pause -->`, `<!-- new_lines: 10 -->`, `<!-- jump_to_middle -->`, `<!-- incremental_lists: true -->` (applies until end of slide), `<!-- speaker_note: Your note here -->`, `<!-- skip_slide -->`, `<!-- alignment: center -->`, `<!-- font_size: 2 -->` (1–7, kitty only), `<!-- no_footer -->`, `<!-- include: foo.md -->` (paths resolve relative to included file), `<!-- list_item_newlines: 2 -->`, `<!-- snippet_output: identifier -->` — [Presenterm Commands](https://mfontanini.github.io/presenterm/features/commands.html)
- Columns: `<!-- column_layout: [3, 2] -->` (relative units → 60/40), `<!-- column: 0 -->`, `<!-- reset_layout -->` (content after spans full width); `[1, 3, 1]` with content only in the middle column centres it — [Presenterm Layout](https://mfontanini.github.io/presenterm/features/layout.html)

**Deckset (macOS)**
- Commands "can either be applied *globally* — if put at the top of your Markdown file — or *per slide*"; per-slide form is bracketed: `[.autoscale: true]`, `[.build-lists: true]`, `[.slidenumbers: false]`, `[.slidecount: true]`, `[.footer: A different footer]`, `[.hide-footer]`, `[.slide-transition: fade(0.3)]`, `[.background-color: #F7F4ED]`, `[.header: #202020]`, `[.text: #202020]`, `[.column]` / `[.end-columns]`, `[.code-background: window(github-dark)]`; some commands are global-only (`slide-dividers`, `paragraphs-as-presenter-notes`, `theme`, `fit-header`) — [Deckset Configuration Commands](https://docs.deckset.com/English.lproj/Customization/01-configuration-commands.html)
- Presenter notes: "every paragraph that starts with a `^`" (`^ This is a presenter note.`); `paragraphs-as-presenter-notes: true` flips the default — [Deckset Presenter Notes](https://docs.deckset.com/English.lproj/Presenting/presenter-notes.html)
- Image placement via alt keywords: `![fit decorative] (image1.jpg)`, `![left alt(...)] (image1.jpg)`, `![right fit ...]`, `![original 250% ...]`, `![left filtered ...]`, `![right alpha(0.6) ...]`, filters `sepia(0.7) vignette(0.5)`, accessibility `decorative`/`informative`/`alt(...)`; global `background-image: image2.jpg` — [Deckset Background Images] (https://docs.deckset.com/English.lproj/Media/01-background-images.html)
- Doc TOC lists Mermaid ("Markdown Graphs"), Pikchr, Mentimeter/Obsidian embeds, Build Steps, Transitions, Hide Slides, and an "AI Slide Builder Skill" page — [Deckset docs index](https://docs.deckset.com/)

**iA Presenter**
- `---` splits slides; "By default, iA Presenter keeps normal paragraphs as spoken text"; indented (tab-prefixed) paragraphs/lists/quotes appear on the slide; `//` lines are private comments; KaTeX math, footnotes, tables supported — [iA Presenter Markdown](https://ia.net/presenter/support/basics/markdown)

**Obsidian Advanced Slides**
- README lists embeds `![[Note.md#FirstChapter]]`, images `![[image.png|100x100]]`, `::: block`, element annotations `<!-- element class="red" -->`, `<style>` blocks, and "convention over configuration" — [Advanced Slides docs](https://mszturc.github.io/obsidian-advanced-slides/)
- Forum thread is titled "[Discontinued] Advanced Slides" — [Obsidian forum](https://forum.obsidian.md/t/discontinued-advanced-slides-create-markdown-based-reveal-js-presentations-in-obsidian/28243?page=5)

**MDX decks (mdx-deck)**
- `---` separates slides; `Notes` component for speaker notes; `Steps` component "for adding multiple intermediate steps in a single slide"; layouts are JSX wrappers per slide (`<Layout>` example); ES `import` lines with blank lines around them — [mdx-deck README](https://raw.githubusercontent.com/jxnblk/mdx-deck/master/packages/mdx-deck/README.md)

**Typst — Touying / Polylux; LaTeX Beamer**
- Touying: `#pause` "starts the subsequent content on a new subslide", inline or block; `#meanwhile` shows content concurrently — [Touying simple](https://touying-typ.github.io/docs/dynamic/simple)
- Touying: `#uncover("2-")[...]` reserves space ("either body or cover(body)"), `#only("2-")[...]` takes none; `#alternatives[...][...]` with `start:`, `repeat-last:`, `position:`; index is int or string "2-"/"2-3"; callback style `#slide(repeat: 3, self => [ ... ])` with `utils.methods(self)` and `self.subslide`; "#pause actually uses the cover function" — [Touying complex](https://touying-typ.github.io/docs/dynamic/complex)
- Polylux: `#slide[ ... ]`, `#uncover(2)[But this appears later!]`, `#only`; pdfpc integration for speaker notes, hidden slides, timer — [Polylux README](https://raw.githubusercontent.com/polylux-typ/polylux/main/README.md)
- Beamer: one `frame` yields several PDF slides; overlay specs in angle brackets `\item<1->`, `\item<-2,4-5,7>`; `\onslide<1->{}` keeps space (like `\uncover`), `\only<1>{}` takes none; `\setbeamercovered{transparent}`; formatting commands take overlays `\alert<2>{}`, `\textbf<2>{}`; environment spec after braces `\begin{theorem}<1->[Pythagoras]` — [Overleaf Beamer Part 4](https://www.overleaf.com/learn/latex/Beamer_Presentations%3A_A_Tutorial_for_Beginners_(Part_4)%E2%80%94Overlay_Specifications)

**Google md2googleslides**
- `---` starts a slide; layouts are *inferred* from structure (lone `#` = section title; `#`+`##` = title slide; `#`+body = title+body); notes via HTML comments; `{.column}` on its own line splits columns; `{.background}` after an image URL sets background; `{.big}` on a title; `@[youtube] (ID)`; `{style="..."}` attributes after elements; described as an example project that "does not yet produce stunningly beautiful decks" — [md2googleslides README] (https://raw.githubusercontent.com/googleworkspace/md2googleslides/main/README.md)

### Inferences
- The three families trade off differently: HTML-comment directives (Marp, Presenterm) are invisible to any Markdown renderer and so degrade gracefully, but are unparseable as structure (no nesting, no scoping beyond "until end of slide"). YAML-per-slide (Slidev) is structured but puts *content* (slot markers `::right::`, drag positions) outside the YAML, creating two grammars. Pandoc/Quarto's attribute grammar is the only one that scopes cleanly (fenced div = scope) and nests (`::::` outer / `:::` inner), which is why Atlas's planned `:::columns` / `::slot{}` / `:::box{}` is on the right track.
- Every dialect that attempts "layout" without CSS ends up with one of three primitives: (1) named slots into a layout template (Slidev `::right::`, remark `{{content}}`, Deckset `[.column]`), (2) proportional columns (Presenterm `[3,2]`, Pandoc `width="40%"`), (3) absolute boxes (Quarto `.absolute`, Slidev `v-drag`). Atlas needs all three, and they compose: slot ⊃ columns ⊃ box.
- Beamer/Typst show the most expressive build model: overlay *index ranges* (`<2-4>`, `"2-"`) with explicit "reserve space" (`uncover`) vs "no space" (`only`) semantics. Reveal/Slidev's `fragment-index` / `at=` are the Markdown-world equivalents; Slidev additionally distinguishes absolute vs relative (`'+1'`), and ranges `[2,4]` with exclusive end.
- Marp's `_`-prefix "spot directive" convention is a compact, widely copied way to say "this slide only" vs "this slide and following" — a useful idea for Atlas per-slide theme overrides (sticky vs spot).

### Gaps
- Marpit docs could not be fetched as rendered pages (SPA); raw GitHub markdown was used instead and is authoritative.
- Deckset "Build Steps", "Hide Slides", "Columns" and "Transitions" pages were not fetched; only the index and three pages were. Deckset's `[.column]` semantics beyond the token were not verified.
- iA Presenter layout keywords, YAML front matter, builds and hidden slides were not on the fetched page; no reliable source captured.
- Obsidian Advanced Slides `<grid drag="w h" drop="x y">` / `<split>` / `<!-- slide bg= -->` syntax: the docs site returned errors for feature pages and the forum thread body was not returned; I could not verify the exact grid syntax from a primary source. The plugin is marked discontinued on the Obsidian forum.
- Slidev MDC/Comark page and slide-notes page did not fetch; the syntax-guide page confirms notes-as-trailing-comment and names "Comark Syntax" but gives no examples.
- Polylux book (dynamic overview) returned an error; only README was captured.
- Notion / Craft "present" modes and Hugo/Docusaurus-based decks: not researched within the call budget; no sources captured.
- Pandoc section 10.3 (pauses `. . .`), 10.4 (styling) and 10.7 (beamer frame attributes `allowframebreaks`, `fragile`, etc.) were not fetched; Quarto's page confirms `. . .` as the pause syntax.

## KQ2. How do dialects represent absolute positioning and free placement?

### Takeaway
Only two Markdown dialects have first-class free placement: Quarto's `.absolute` attribute (declarative, pixel coordinates in a fixed 1050×700 canvas) and Slidev's `v-drag` (WYSIWYG-driven, five-tuple `Left,Top,Width,Height,Rotate` persisted back into source). Marp has no positioning primitive at all beyond split backgrounds; everything else relies on raw CSS/HTML or layout templates.

### Cited Findings
- Quarto: `.absolute` uses CSS `position: absolute` relative to the slide; `top/left/bottom/right/width/height`; "Unitless values are treated as pixels. The default slide size is 1050 x 700"; example `{.absolute top=200 left=0 width="350" height="300" fig-alt="Grey kitten"}` — [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Quarto layout helpers for non-absolute composition: `.r-stack` (overlay elements, "usually with fragments"), `.r-fit-text`, `.r-stretch` — [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Slidev: position = "Left, Top, Width, Height, Rotate"; inline `v-drag="[Left,Top,Width,Height,Rotate]"` or frontmatter `dragPos:` map referenced by name; new elements need no initial values ("Slidev generates the initial value automatically"); "Slidev use regex to update the position value in the slide content" (hence recommend frontmatter); auto height via `NaN`/`_`; editing: double-click to drag, arrow keys, Shift keeps aspect — [Slidev Draggable](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/features/draggable.md)
- Slidev deck canvas is configured by headmatter `aspectRatio` and `canvasWidth` — [Slidev Customization](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/custom/index.md)
- Marpit: only `![bg left:33%]` split backgrounds and `w:`/`h:` sizes; viewport units are banned "to ensure immutable render result"; multiple backgrounds tile in a row or `vertical` — [Marpit Image Syntax](https://raw.githubusercontent.com/marp-team/marpit/main/docs/image-syntax.md)
- Presenterm: proportional `column_layout: [3, 2]`, and centring via `[1, 3, 1]` with content only in the middle column — [Presenterm Layout](https://mfontanini.github.io/presenterm/features/layout.html)
- Deckset: placement is keyword-driven relative to the slide (`left`, `right`, `fit`, `original 250%`) rather than coordinates — [Deckset Background Images](https://docs.deckset.com/English.lproj/Media/01-background-images.html)
- md2googleslides: images are "scaled and centered to fit the slide template"; multiple images in one paragraph form columns, paragraphs form rows; `{style="..."}` for arbitrary styles — [md2googleslides README](https://raw.githubusercontent.com/googleworkspace/md2googleslides/main/README.md)
- Beamer: `\only` takes no space, `\uncover`/`\onslide` reserve it — the "space reservation" question is central to positioning builds — [Overleaf Beamer Part 4](https://www.overleaf.com/learn/latex/Beamer_Presentations%3A_A_Tutorial_for_Beginners_(Part_4)%E2%80%94Overlay_Specifications)

### Inferences
- A fixed logical canvas (Quarto's 1050×700 px; Slidev's `canvasWidth` + `aspectRatio`) is a precondition for any coordinate syntax; Marpit's ban on viewport units exists for the same reason (immutable rendering). Atlas's `:::box{x= y= w= h=}` should declare the canvas in headmatter (e.g. `canvas: 1920x1080` or `aspect: 16/9`, `units: px|%|grid`) and accept unitless = px plus `%`.
- Slidev's regex-rewrite warning is the key lesson: a visual editor that writes positions back into Markdown needs a *stable, machine-addressable* location. Putting positions in frontmatter keyed by name (`dragPos.square`) rather than inline is Slidev's own recommendation; Atlas can do the same with `:::box{id=hero}` plus optional `positions:` override map in slide frontmatter, letting a WYSIWYG editor rewrite only the map.
- Rotation (Slidev's fifth tuple value) and z-order (Quarto `.r-stack` DOM order) are the two free-placement attributes most dialects omit; Atlas should include `rotate=` and `z=`.

### Gaps
- No GitHub issue or design discussion on Marp's lack of positioning was found via search (search results were off-topic CSS threads); the statement "Marp has none" rests on the Marpit image-syntax and directives docs listing no such feature.
- Obsidian Advanced Slides' `<grid drag drop>` percent-based positioning could not be verified from a primary source.

## KQ3. How do dialects give slides stable identities for deep links and auto-animate?

### Takeaway
Identity is mostly *derived* (heading text → id, index number) and only optionally *declared* (remark `name:`, Slidev `routeAlias`, Pandoc `{#id}`, reveal `data-id` for elements). Auto-animate in reveal/Quarto matches on content first and `data-id` second, so explicit ids are the only robust way to keep animations stable when text changes.

### Cited Findings
- reveal.js auto-animate matches "both the text contents and node type", media by `src`, and DOM order; `data-id` is prioritised; `data-auto-animate-id` pairs slides, `data-auto-animate-restart` breaks the pair; code needs `data-line-numbers` + matching `data-id` — [reveal.js Auto-Animate](https://revealjs.com/auto-animate/)
- Quarto exposes the same via `auto-animate=true` on headings and `data-id="box1"` on elements, plus `auto-animate-id`/`auto-animate-restart` — [Quarto Advanced](https://quarto.org/docs/presentations/revealjs/advanced.html)
- Quarto deep links: `hash-type` defaults to `title` (slug from heading), optional `number`; jump-to-slide accepts an id string — [Quarto Presenting](https://quarto.org/docs/presentations/revealjs/presenting.html)
- remark: `name: agenda` property "identifies the slide for links like `#agenda` and for the API" — [remark Markdown wiki](https://github.com/gnab/remark/wiki/Markdown)
- Slidev: `routeAlias` frontmatter → "create a route alias that can be used in the URL or with the <Link> component"; `title`/`level` for TOC — [Slidev Customization](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/custom/index.md)
- Pandoc per-slide attributes go on the first slide-level heading, which "may be empty" (`## {background-image=...}`) — the same heading attribute block carries `#id` in Pandoc attribute syntax — [Pandoc 10.8](https://pandoc.org/chunkedhtml-demo/10.8-background-in-reveal.js-beamer-and-pptx.html)
- Beamer: frames keep one frame number across their overlay slides — [Overleaf Beamer Part 4](https://www.overleaf.com/learn/latex/Beamer_Presentations%3A_A_Tutorial_for_Beginners_(Part_4)%E2%80%94Overlay_Specifications)

### Inferences
- Content-derived ids (title slug, text match) break on edit; index-derived ids break on reorder. Atlas already keeps `{#id}` in documents ("keep every {#id}" is an Atlas MCP rule), so slide ids should be mandatory-by-tooling (auto-assigned on save, like Slidev auto-generating drag positions) and used for URL hash, auto-animate matching, notes/comments anchoring and history diffing.
- Element-level `data-id` for auto-animate should reuse the same `{#id}` attribute grammar on blocks (`:::box{#hero}`, `::chart{#rev}`) so one identity scheme covers both deep-link and morph targets.

### Gaps
- No source captured on how Slidev implements auto-animate equivalents beyond `v-motion`/view-transition classes (`{.inline-block.view-transition-title}` mentioned as experimental in the animations page).

## KQ4. Speaker notes, hidden/skipped slides, slide numbers, sections/parts, per-slide theme overrides

### Takeaway
Notes are expressed five different ways (trailing HTML comment, `::: notes` div, `Note:`/`^`/`???` line prefixes, inverted default in iA Presenter); hiding is a per-slide flag everywhere (`hide/disabled`, `skip_slide`, `exclude`, `data-visibility="hidden"`); only reveal/Marp distinguish *hidden* from *uncounted/skip-numbering*. Per-slide overrides use either YAML keys or a "spot" convention.

### Cited Findings
- Notes: Slidev trailing `<!-- -->` comment with `[click]` markers — [Slidev Syntax](https://sli.dev/guide/syntax), [Click Marker](https://sli.dev/features/click-marker); Quarto/Pandoc `::: {.notes}` / `::: notes` — [Quarto basics](https://quarto.org/docs/presentations/revealjs/index.html), [Pandoc 10.5](https://pandoc.org/chunkedhtml-demo/10.5-speaker-notes.html); reveal-md `Note:` line — [reveal-md](https://raw.githubusercontent.com/webpro/reveal-md/main/README.md); remark `???` — [remark wiki](https://github.com/gnab/remark/wiki/Markdown); Deckset `^ paragraph` — [Deckset Notes](https://docs.deckset.com/English.lproj/Presenting/presenter-notes.html); Presenterm `<!-- speaker_note: ... -->` — [Presenterm Commands](https://mfontanini.github.io/presenterm/features/commands.html); iA Presenter: body paragraphs are notes by default, indented text goes on slide — [iA Markdown](https://ia.net/presenter/support/basics/markdown); mdx-deck `<Notes>` — [mdx-deck](https://raw.githubusercontent.com/jxnblk/mdx-deck/master/packages/mdx-deck/README.md); md2gslides HTML comments — [md2googleslides](https://raw.githubusercontent.com/googleworkspace/md2googleslides/main/README.md)
- Hidden: Slidev `hide: true` / `disabled: true` ("completely disable and hide the slide"), `hideInToc` — [Slidev Customization](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/custom/index.md); Presenterm `<!-- skip_slide -->` — [Presenterm Commands](https://mfontanini.github.io/presenterm/features/commands.html); remark `exclude: true` and `count: false` — [remark wiki](https://github.com/gnab/remark/wiki/Markdown); reveal `data-visibility="hidden"` vs `"uncounted"` (uncounted only at the end of the deck) — [reveal.js Visibility](https://revealjs.com/slide-visibility/); Marp `paginate: skip` (hide number, no increment) / `hold` (show, no increment) — [Marpit Directives](https://raw.githubusercontent.com/marp-team/marpit/main/docs/directives.md)
- Slide numbers: Marp `paginate` + `_paginate: false` spot — [Marpit Directives](https://raw.githubusercontent.com/marp-team/marpit/main/docs/directives.md); Quarto `slide-number: c/t|c|h/v|h.v`, `show-slide-number` — [Quarto Presenting](https://quarto.org/docs/presentations/revealjs/presenting.html); Deckset `[.slidenumbers: false]`, `[.slidecount: true]` — [Deckset Config](https://docs.deckset.com/English.lproj/Customization/01-configuration-commands.html)
- Sections: Pandoc headings above slide level = "title slides"; reveal 2-D layout from level-1/level-2 — [Pandoc 10.1](https://pandoc.org/chunkedhtml-demo/10.1-structuring-the-slide-show.html); Slidev `layout: section` + `level`/`title` for `<Toc>` — [Slidev Layouts](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/builtin/layouts.md); reveal-md vertical `----` separator — [reveal-md](https://raw.githubusercontent.com/webpro/reveal-md/main/README.md); Presenterm `jump_to_middle` for separator slides — [Presenterm Commands](https://mfontanini.github.io/presenterm/features/commands.html)
- Per-slide theme overrides: Marp local (sticky) vs `_` spot directives for `class`, `backgroundColor`, `color`, `header`, `footer` — [Marpit Directives](https://raw.githubusercontent.com/marp-team/marpit/main/docs/directives.md); Slidev `class`, `background`, `zoom`, `transition`, `clickAnimation`, scoped `<style>` — [Slidev Customization](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/custom/index.md); Quarto heading attrs `{.smaller footer=false transition="fade"}`, `::: footer` — [Quarto basics](https://quarto.org/docs/presentations/revealjs/index.html); Deckset `[.background-color:]`, `[.header:]`, `[.text:]`, `[.footer:]`, `[.hide-footer]` — [Deckset Config](https://docs.deckset.com/English.lproj/Customization/01-configuration-commands.html); Presenterm `alignment`, `font_size`, `no_footer` "for the remainder of the slide" — [Presenterm Commands](https://mfontanini.github.io/presenterm/features/commands.html)
- Includes/composition: Slidev `src:` — [Slidev Syntax](https://sli.dev/guide/syntax); Presenterm `<!-- include: foo.md -->` — [Presenterm Commands](https://mfontanini.github.io/presenterm/features/commands.html); remark `template:`/`layout: true` — [remark wiki](https://github.com/gnab/remark/wiki/Markdown); Obsidian `![[Note.md#FirstChapter]]` — [Advanced Slides](https://mszturc.github.io/obsidian-advanced-slides/)

### Inferences
- "Trailing HTML comment = notes" (Slidev) is fragile: Slidev has to special-case "a comment in the middle of a slide is not a note", and md2gslides swallows all comments as notes. A fenced block (`::: notes` or `::notes`) is unambiguous, nests, and allows Markdown and click markers inside. Atlas should use a block directive, and additionally support Slidev-style `[click]` markers inside notes because that is the only dialect feature that ties notes to build steps.
- Three visibility states are needed, not two: `hidden` (not rendered), `skip`/`uncounted` (rendered but not numbered — appendix/backup slides), and `draft` (rendered only in editor/preview). Marp's four-valued `paginate` and reveal's `uncounted` show that numbering and visibility are independent axes.
- remark's `layout: true` template slide and Marp's sticky local directives both solve "set once, apply to following slides". YAML `defaults:` in headmatter (Slidev) plus a per-slide override is simpler and more explicit than sticky directives; Atlas should avoid sticky semantics (hard to reason about after reordering) and prefer `defaults` + `section`-scoped overrides.

### Gaps
- Deckset "Hide Slides" page content not captured, so Deckset's hide syntax is unverified.
- iA Presenter hidden slides / per-slide layout keywords not captured.

## KQ5. Which tools have visual editors or WYSIWYG side-by-side?

### Takeaway
True bidirectional WYSIWYG is rare: Slidev's draggable editing writes positions back into Markdown (with a documented regex-rewrite caveat); Deckset, iA Presenter and Marp VS Code are preview-beside-source; reveal-based tools and Presenterm rely on hot reload.

### Cited Findings
- Slidev: draggable elements are edited visually ("Double-click the element to start dragging", arrow keys, Shift to keep aspect) and the result is persisted into source; "Slidev use regex to update the position value in the slide content" — [Slidev Draggable](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/features/draggable.md); headmatter options `drawings`, `contextMenu`, `record`, `overviewSnapshots` indicate built-in presenter tooling — [Slidev Customization](https://raw.githubusercontent.com/slidevjs/slidev/main/docs/custom/index.md)
- Presenterm: "Saving the file reloads the presentation and jumps to the modified slide"; slide index modal `control+p`; grid toggle `T` — [Presenterm Introduction](https://mfontanini.github.io/presenterm/features/introduction.html)
- Deckset: "Toggle Presenter Notes" from the View menu previews notes; rehearsal mode, presenter display, AppleScript automation and HTML export (beta) exist — [Deckset Notes](https://docs.deckset.com/English.lproj/Presenting/presenter-notes.html), [Deckset docs index](https://docs.deckset.com/)
- iA Presenter: editor-driven (indentation in "the Editor" decides slide vs notes; Media Manager for local images) — [iA Markdown](https://ia.net/presenter/support/basics/markdown)
- Quarto: speaker view `S`, chalkboard `chalkboard: true` (draw on slides, save with `D`), multiplex audience/speaker HTML pair — [Quarto Presenting](https://quarto.org/docs/presentations/revealjs/presenting.html)

### Inferences
- The only "visual → source" round trip in the Markdown world (Slidev v-drag) works because positions live in a small, regular, named structure. Atlas's editor should likewise only ever write to attribute values on directives that carry an id, never regenerate prose.

### Gaps
- Marp VS Code extension, Slidev's VS Code extension and Obsidian's side-by-side preview were not fetched; no primary-source claims about their editing features are included.

## KQ6. Recommended grammar for Atlas (synthesis)

### Takeaway
Keep Atlas's existing Pandoc/MDC-style directive family (`::leaf{}`, `:::container{}`, `{#id .class key=val}`) as the *single* attribute grammar for everything, add YAML slide headers for deck/slide metadata, and borrow specific semantics: Quarto's `.absolute`/fixed canvas, Beamer/Touying's index ranges for builds, reveal's `data-id` for auto-animate, Marp's spot-vs-sticky distinction (expressed as `defaults` instead of stickiness), Slidev's `[click]` note markers and named-position map.

### Cited Findings
(All syntax precedents above; this section is synthesis and carries no new citations. Design constraints from Atlas's own rules: documents are Markdown and "keep every {#id}" — Atlas MCP server instructions in this session.)

### Inferences — proposed grammar (illustrative, not sourced)

```markdown
---                                  # headmatter (deck)
title: Q3 Review
canvas: { width: 1920, height: 1080 }   # fixed logical canvas, like Quarto 1050x700 / Slidev canvasWidth
theme: atlas-dark
defaults: { layout: default, transition: fade, numbered: true }
---

--- {#intro layout: cover, transition: zoom}      # slide header: --- + inline YAML flow map; #id mandatory (auto-assigned on save)

# Title

--- {#two layout: two-cols, notes-visible: false}

::slot{name=left}
Left content
::

::slot{name=right}
::chart{#rev src=revenue.csv kind=bar}
::

--- {#free layout: canvas}

:::box{#hero x=120 y=80 w=600 h=400 z=2 rotate=0}     # unitless = px on canvas; also accept "50%"
Free-placed block; nested directives allowed
::diagram{#arch ref=atlas/diagram/123}
:::

:::box{#callout x=70% y=10% w=25% reveal="2-"}       # build range à la Beamer/Touying: "2-", "1-3", "3"
Appears from step 2, keeps its space (uncover semantics)
:::

:::box{#only x=.. y=.. only="3"}                     # only= → no space reserved (Beamer \only)
:::

- item one
- item two {.fragment}            # per-item attribute (Pandoc attribute on list item)
- item three {.fragment index=1}  # explicit index, shared indices allowed (reveal fragment-index)

:::incremental                    # whole-list builds (Pandoc/Quarto); depth=2 for nested (Slidev v-clicks depth)
- a
- b
:::

::notes
Say this first.
[click] Now the chart.           # Slidev click markers inside notes
[click:3] Skip to the end.
::

--- {#appendix hidden: true}            # visibility axis: hidden | uncounted | draft (reveal + Marp paginate lessons)
--- {#morph-a auto-animate: true}
:::box{#k x=0 y=0 w=200 h=200}
:::
--- {#morph-b auto-animate: true}
:::box{#k x=400 y=100 w=300 h=300}      # same {#id} → morph target (reveal data-id)
:::
```

Edge-case rules the precedents justify:
- **Nested directives**: use the Pandoc convention that outer fences may be longer (`::::` outside `:::`) *and* require closing fences to match opener length, so a parser can disambiguate without lookahead; `::leaf{}` never contains blocks (unlike slot). Precedent: Pandoc columns example uses 14-colon outer fence.
- **Notes**: block directive, one per slide, anywhere in the slide; disallow trailing-comment notes to avoid Slidev's "comment in the middle is not a note" special case.
- **Hidden slides**: `hidden: true` removes from render (reveal `data-visibility=hidden`), `uncounted: true` keeps render but skips numbering (reveal `uncounted`, Marp `paginate: skip`), and do not restrict `uncounted` to the deck end.
- **Per-slide overrides**: YAML keys on the slide header override `defaults:`; no sticky directives (avoid Marp's local-directive propagation surprises after reordering); allow `section:` scoped defaults by giving section slides (`layout: section`) a `defaults:` block.
- **Stable ids**: mandatory `{#id}` on slides and on every positioned/embed directive; id doubles as URL hash (Quarto `hash-type`), auto-animate match key (reveal `data-id`), and editor write-back key (Slidev `dragPos` name). Editor writes only attribute values, never prose.
- **Fragments on list items**: attribute on the item `{.fragment}` / `{reveal="2"}`; block-level `:::incremental{depth=2}` for whole lists; relative steps via `+1` strings as Slidev does if needed; reserve-space semantic is the default (`reveal=`), `only=` for no-space (Beamer/Touying).
- **Auto-animate**: `auto-animate: true` on both adjacent slide headers; match by `{#id}` first, then text+node type (reveal); `auto-animate-id`/`-restart` for grouping.
- **Positioning**: `x y w h` with px default and `%` allowed; `z=` for stacking (Quarto `.r-stack` has only DOM order); `rotate=` (Slidev tuple); headmatter `canvas` is required for any `:::box` to be valid (Marpit's "immutable render" rationale).
- **Embeds**: keep `::diagram`, `::chart`, add `::code{lang= lines="|6|9"}` progressive highlighting (Quarto `code-line-numbers`), `::mermaid`, `::iframe{url=}` (Slidev iframe layouts), `::image{src= fit=cover|contain}` with Marp-style `bg` option for background images.
- **Transitions**: slide-level key `transition: fade | slide-left | ...` plus `transition: "fade-in slide-out"` split form (Quarto) and `go-forward | go-backward` directional form (Slidev).

### Gaps
- The recommendation is a synthesis; no source evaluates these dialects head-to-head. Specific unverified items: Obsidian grid syntax, Deckset build/hide pages, iA Presenter layouts, Notion/Craft present modes, Hugo/Docusaurus decks, Slidev MDC page, Polylux book.


_Syntax examples above write `] (` with a space so the bundle validator does not read them as links._

# Citations

- Every finding above carries its source URL inline; the notes were produced by the reference study of 2026-10-24 and are synthesised in [the reference-study output](../outputs/2026-10-24-reference-study.md).
