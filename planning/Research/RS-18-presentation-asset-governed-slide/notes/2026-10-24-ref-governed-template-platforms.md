---
type: "Research Note"
title: "Reference study — governed brand-template platforms"
description: "Templafy, think-cell, Copilot Brand Kit, Canva, Figma Slides, Frontify, Pitch, Beautiful.ai, Seismic/Highspot: template curation, locks, update propagation, off-brand detection, designer UX, complaints."
tags: ["research", "RS-18", "reference-study"]
timestamp: "2026-10-24T19:00:00Z"
status: "final"
---

# Governed presentation-template platforms: central curation, locks, propagation, compliance (state as of 2026-10)

Scope note: Products researched from vendor help centres, product pages, Microsoft/Google/Apple/Figma docs, and Capterra/G2 review pages. Several vendor pages (Templafy Check, Beautiful.ai, Seismic, Highspot) are marketing-level and do not document propagation semantics; those are flagged as gaps rather than inferred. Tome (AI presentation app) was sunset on 2025-04-30 and is not covered as a live product — see Q1.

## Q1. Which products are relevant, and what exactly does each do for central template curation and distribution?

### Takeaway
Three design families exist: (a) **Office-add-in governors** (Templafy, think-cell, Microsoft org-asset library/Brand Kit, empower/Frontify integration) that keep PowerPoint as the editor and inject a governed template/asset layer; (b) **closed web editors with brand kits and element locks** (Canva, Beautiful.ai, Pitch, Prezi, Storydoc, Figma Slides, Plus AI); (c) **sales-enablement content hubs** (Seismic, Highspot) where "template" means marketing-approved, data-filled documents rather than a slide master. Only Canva, Frontify and Figma document per-element locks; only Templafy, Figma and Google document anything explicit about what happens to already-created documents after a template change.

### Cited Findings

**Templafy (enterprise, Office add-in)**
- Templafy's "Update Document" feature lets users fix mistakes in an existing Templafy-created document or repurpose it for a different recipient in Word, PowerPoint and Excel, without copy-pasting — [Templafy user videos](https://uservideos.templafy.com/update-document)
- "Check for PowerPoint" (the former SlideProof product; Templafy still hosts a /slideproof/ page) is documented in a dedicated help-centre section with articles on checking a presentation, the Check overview/quick edits, fixing warnings, Check settings and Check rules — [Templafy support section](https://support.templafy.com/hc/en-us/sections/360003589738-Check-for-PowerPoint); [Templafy SlideProof page](https://www.templafy.com/slideproof/)
- Check for PowerPoint ships ~40 pre-defined rules (the article actually names ~51 checks) in six categories: Content (double spaces, repeated words, punctuation, slide numbers, "avoid term"), Formatting (colour-scheme mismatch, master font, placeholder font name/size/colour/fill/outline, line spacing, bullet formats), Layout (placeholder position/size/alignment vs layout, placeholders outside the slide, overlapping text/images, distorted images, margins), Master (number of slide masters), Style (number of font sizes/fonts used), Tools (font colour, fill colour, outline weight/dash/arrow). The checks run locally and do not send user data to Templafy — [Check for PowerPoint rules](https://support.templafy.com/hc/en-us/articles/360011493578-Check-for-PowerPoint-rules)
- In March 2026 Templafy launched a free browser-based AI PowerPoint generator and a "universal PowerPoint agent" that creates whole decks and single slides from prompts; the release claims outputs are "compliant and on-brand" but does not document how templates/rules are enforced — [Templafy news, 2026-03-19](https://www.templafy.com/news/templafy-gives-everyone-instant-access-to-professional-ai-powerpoint-creation/)
- Templafy integrates with Bynder DAM so DAM assets are available inside Office documents — [Bynder video](https://video.bynder.com/bynder-integrates-with-templafy)
- G2 lists Templafy pricing as Individual free (1 seat), Team USD 40/seat/month, Enterprise "contact us" (vendor-supplied) — [G2 Templafy](https://g2.com/products/templafy/reviews)

**think-cell (Office add-in, style files)**
- think-cell "style files" are XML files that define fill lists (theme colours, RGB, patterns, transparency), line lists (weights, dash types), marker lists, shape-style lists, per-chart-type colour/line/marker schemes, default text style (`defPPr`/`defRPr`), gridline and background defaults — [think-cell manual: style files](https://www.thinkcell.com/en/resources/manual/style-files)
- Style files are loaded per deck via Insert > think-cell > Tools > Change Style, or via API (`LoadStyle`, `LoadStyleForRegion`) into a slide master or layout (max two style files per layout); think-cell requires a style file in every slide master and loads its default if none exists; a style file can be embedded in the PowerPoint template so it deploys with the template — [think-cell manual: style files](https://www.thinkcell.com/en/resources/manual/style-files)
- A style file loaded into the master overrides layout-level files; "changing the style affects only elements inserted afterward" — existing charts must be re-styled via the mini toolbar or reinserted — [think-cell manual: style files](https://www.thinkcell.com/en/resources/manual/style-files)
- Authoring is XML in a text editor; think-cell recommends VS Code with the Red Hat XML extension validating against shipped schemas; style files written for older versions remain valid after namespace/schema-location updates — [think-cell manual: style files](https://www.thinkcell.com/en/resources/manual/style-files)

**Microsoft 365 (org asset library, org fonts, Copilot Brand Kit)**
- Admins designate up to 30 SharePoint document libraries (all on one site) as organization assets via `Add-SPOOrgAssetsLibrary`, with `-OrgAssetType ImageDocumentLibrary` (logos/photos for web parts, default) or `OfficeTemplateLibrary` (.potx/.dotx/.xltx). Templates appear on an "organization" tab in the desktop apps (Microsoft 365 Apps 2002+) and, for PowerPoint on the web, via an "Office Template Library" entry on the start page (E3/E5 licence). Allow up to 24 hours for templates to appear; only libraries (not folders) can be designated; "Everyone except external users" must be a site visitor; requires SharePoint Administrator role — [Microsoft Learn: organization assets library](https://learn.microsoft.com/sharepoint/organization-assets-library)
- Organization fonts: a third `-OrgAssetType OfficeFontLibrary` (CDN type must be Public), fonts uploaded with `Set-SPOCustomFontCatalog`; TTF/OTF only; currently PowerPoint for the web only (Windows/Mac/mobile "planned"); fonts work only inside the tenant, must be embedded to share externally; font catalog files are publicly accessible by URL, so Microsoft advises against using it for licence-restricted fonts — [Microsoft 365 Insider blog](https://insider.microsoft365.com/en-us/blog/make-your-organizations-fonts-available-in-powerpoint-for-the-web)
- Brand Kit for Copilot in PowerPoint stores logos, templates, fonts, colours. Brand managers upload templates that appear in a Templates gallery; a Brand-Kit-wide "Strict brand adherence" toggle makes Copilot use only the template's slide-master layouts and prohibits adding/removing placeholders; off, Copilot may "reuse some layouts or be more creative" but still applies brand colours/fonts/assets. Per-slide plain-language "note instructions" in speaker notes (e.g. keep this slide fixed, slide order, text density) steer Copilot; changing behaviour requires editing notes and re-uploading. Only the Brand Kit owner/brand manager can change settings; end users can't override — [Microsoft Support: Brand Kit template settings](https://support.microsoft.com/en-gb/powerpoint/copilot/manage-brand-kit-template-settings-in-powerpoint)

**Google Workspace (default templates & themes, template gallery)**
- Admins publish "default templates & themes" per OU/group that appear directly in Slides, Vids, Forms and Sites (Business Plus, Enterprise Standard/Plus, Education Plus). The published version is a separate copy of the source file: "The source document and the published versions are different documents"; editing the source does not update the published one until the admin re-syncs in the Admin console. Users in nested OUs see only the template at the lowest OU level. Slides limits: native Slides files only, ≤150 slides, ≤5 themes, ≤100 layouts per theme, ≤35 images per slide/theme, no video/audio, no linked slides/charts/tables — [Google Workspace Admin Help](https://knowledge.workspace.google.com/admin/drive/what-are-default-templates-and-themes?hl=en&rd=1)
- The separate custom Template Gallery (Business Standard+, Enterprise, Education) has three submission modes: Open (anyone adds/removes without approval), Moderated (admins with the Docs Templates privilege get an email request per submission; rejected templates can be resubmitted), Restricted (only those admins can submit). Admins define categories; templates can be paired with recommended add-ons — [Google Workspace Admin Help: custom Drive templates](https://knowledge.workspace.google.com/admin/drive/turn-custom-drive-templates-on-or-off-for-users)

**Canva (Brand Kit, Brand Templates, Brand Controls)**
- Brand Template locks: elements (text boxes, images/frames, backgrounds, whole pages) can be fully locked or partially locked ("Lock position and appearance"). Partial lock on text freezes formatting/styles and blocks duplicate/delete but allows editing the text content; partial lock on an image freezes effects/filters but allows replace/crop/resize within the original space; full page lock blocks all edits including deletion. Only admins and brand designers can set locks, and only before publishing — adding locks later requires edit → relock → republish. Canva AI respects locks at initial generation but treats all locks as full locks when editing an existing design — [Canva Help: Apply locks to Brand Templates](https://www.canva.com/help/brand-template-locks/)
- Brand Controls (Canva Teams/Business admins only): Color control limits members to the Brand Kit palette (only that palette appears in the editor); Font control limits members to Brand Kit fonts; Design approval blocks publishing until an admin/brand designer reviews; folder-level Brand Controls pin a Brand Kit so it cannot be changed in the editor. Group approvers and member-specific approval rules are Enterprise-only — [Canva Help: Brand Controls](https://www.canva.com/help/brand-control/)
- Updating a Brand Template: Brand tab → Edit original → Republish with changes. "Once updated, your previous Brand Template design will be replaced"; only brand designers/admins can publish; comment history is deleted on publish; organization brand designers can edit templates owned by other teams. The page does not say whether existing designs update — [Canva Help: Update Brand Templates](https://www.canva.com/help/update-brand-templates/)
- A third-party integrator notes that "each Canva design is treated as a separate Brand Template", duplicates do not inherit later edits, each size variation must be republished individually, and saving without "Republish with changes" leaves consumers on the previous published version — [Properti support](https://support.properti.ai/en/articles/15813687-canva-brand-templates-not-updating-or-reverting-in-properti)

**Beautiful.ai (web editor, Smart Slides)**
- Brand kits ("themes") hold colours (backgrounds, text, charts, accents; palettes/gradients), fonts (uploadable), icon styles, footers (logo, slide numbers) auto-applied across the deck; master brand kits can be assigned by team/region/use case (Enterprise). "Key slides can be locked for layout and styling" and teams "remix approved slides"; admins control access to brand kits, assets and slides, with a shared asset library and global find-and-replace across slides. The page claims PowerPoint masters, Google Slides themes and Canva brand kits "can be overridden" while Beautiful.ai enforces via locked kits — [Beautiful.ai brand controls page](https://beautiful.ai/brand-controls-themes)
- PowerPoint import: Add Slide → Import From PPT → select slides; Beautiful.ai detects the deck font and offers to keep the Theme font (default) or the imported font. The article does not say what formatting/animations survive — [Beautiful.ai support: import PowerPoint](https://support.beautiful.ai/hc/en-us/articles/360059654532)

**Pitch**
- Pitch's library is a central place for templates, fonts, videos, images, icons and logos; brand guidelines (colours, messaging, fonts, iconography) are defined in Pitch; "any updates you make are immediately available to your team"; Starter can publish unlimited templates, Pro can upload approved logos/videos/icons. Element locking and PPTX import are not covered — [Pitch blog](https://pitch.com/blog/manage-your-brand-in-the-library)

**Figma Slides**
- Slide-deck templates publish to a team (Professional: ≤5 per team) or organization (Organization/Enterprise). Anyone with "can edit" on the deck can publish; the deck must live in a team folder. Updates are made in the original file and pushed with "Publish updates" — "Published changes only apply to new slide decks that are made with the template." Unpublishing leaves existing decks intact; org admins can switch custom template publishing off — [Figma Help: publish slide deck templates](https://help.figma.com/hc/en-us/articles/24290529512471)
- Figma design libraries (styles, components, variables) publish updates to consuming files; a badge on the Libraries icon signals updates; "Review library updates" lets editors update per asset or "Update all", with side-by-side or overlay diff and per-instance stepping — [Figma Help: Review and accept library updates](https://help.figma.com/hc/en-us/articles/360039234193)
- Figma's customer stories: Merkle's core slide templates "inherit components from its global design system"; decks use "connected brand libraries"; components keep brand assets and customer logos consistent — [Figma blog](https://www.figma.com/blog/how-teams-tap-into-the-power-of-design-with-figma-slides/)

**Frontify**
- Frontify Digital & Print Templates are built by importing designs from Figma, Sketch or InDesign into a Template Library; creators set per-element permissions — text, fonts, colours and images each lockable via a lock icon; users "change only what the template owner has left unlocked"; outputs are PDF/PNG/JPEG (print/digital) or GIF/MP4/HTML5 (motion). No PowerPoint export is documented — [Frontify Help: Digital & Print Templates](https://help.frontify.com/en/articles/2388448-getting-started-with-frontify-digital-and-print-templates)
- PowerPoint coverage comes via the empower Suite integration (Enterprise plan): users embed Frontify DAM assets (icons, logos, images) in PowerPoint/Word, and can "switch a document or presentation to a different template and convert older files to a new template in one click" — [Frontify integrations: empower](https://www.frontify.com/en/integrations/empower-suite)

**Prezi**
- Brand kit (Teams licence): upload logo and fonts, pick colours (or generate a palette from the logo); the kit "automatically creates templates and themes"; multiple kits per team; kits are published to the team. No locking or existing-presentation behaviour documented — [Prezi brand kit](https://prezi.com/features/brand-kit/)

**Storydoc**
- Brand editor/brand book (fonts, colours), auto-extraction of brand visuals from uploaded slides/PDF/URL; bespoke "master templates" built by Storydoc's studio on Premium/Enterprise; role-based "limited editing capabilities"; "changes to a personal version don't affect the master template"; templates can be unpublished/archived; no element locking or internal approval documented — [Storydoc team pricing](https://www.storydoc.com/pricing-teams)

**Plus AI**
- Custom branding (Team plan): colours (primary background, primary text, accent), title/body fonts, logo PNG/JPEG/GIF (no SVG); branding is shared org-wide and "any team member can edit it at any time". Uploading an existing PPTX/Slides template is **not** supported on Team: "A normal Google Slides or PowerPoint template doesn't work with our AI designer out-of-the box"; custom templates are Enterprise-only and take 1–2 weeks of vendor setup — [Plus AI guide: custom branding](https://guide.plusai.com/ai-for-presentations/custom-branding)

**Seismic / Highspot (sales enablement)**
- Seismic LiveDocs: marketing builds a base template; sellers select slides or tailor text; content can be bound to CRM and "Seismic lists"; advisor bios kept "compliance approved" via lists; no documentation of locked vs editable sections or propagation — [Seismic: what is LiveDocs](https://seismic.com/what-is-livedocs-technology)
- A Seismic community thread asks how to lock required slides in Presentation Builder so users can't delete them; the only answer is a workaround using Excel Model dependency rules that force slide Y whenever slide X is included; no official Seismic reply — [Seismic Community](https://community.seismic.com/sales-enablement-59/lock-slides-in-presentation-builder-244)
- Highspot: reps get "marketing-approved templates preloaded with on-brand messaging", personalise "without sacrificing brand or compliance standards"; Digital Room templates; no governance/approval/version model documented — [Highspot Pitches](https://www.highspot.com/product/pitches)

**Apple Keynote**
- Custom themes save only slide-layout changes (File > Save Theme), either into the Theme Chooser ("My Themes", synced via iCloud with the same Apple Account) or as a `.kth` file to email; recipients double-click to "Add to Theme Chooser"; Keynote can be set to always start from a specific theme. No organisation-wide distribution exists and the page doesn't say whether theme edits reach existing presentations — [Apple Support: Keynote custom themes](https://support.apple.com/guide/keynote/tanb343cb739/mac)

**Tome (discontinued)**
- Tome sunset its presentation product on 2025-04-30 (~25M users) and redirected the team to Lightfield (AI CRM); tome.app returned 404 by Sept 2026; un-exported decks are unrecoverable. Source is a competitor blog (ChatSlide) citing Semafor, Contrary Research and a LinkedIn post; no first-party Tome shutdown notice was found — [ChatSlide article](https://www.chatslide.ai/articles/tome-ai-shut-down-what-happened)

### Inferences
- "Template" means three different things across the market: a slide master/layout set (Office, Google, Figma Slides, Keynote), a locked design with editable fields (Canva, Frontify), or an approved content document with data bindings (Seismic, Highspot). Atlas's "one template with master, layouts, primitives, tokens, icons" is closest to the Figma-Slides + think-cell-style-file model (design-system tokens feeding a layout set).
- The add-in family (Templafy, think-cell, empower) is the only one that documents machine-checkable brand rules against a master; the web editors rely on prevention (locks, restricted palettes) rather than detection.

### Gaps
- Highspot and Seismic: no public docs on locks, versioning or propagation; sales-enablement docs are gated.
- Slidebean: no governance documentation surfaced in searches; not covered.
- Beautiful.ai: "locked slides" is marketing copy; no help-centre article found specifying lock granularity.
- Templafy's core template-distribution mechanics (library, versioning) are in the gated help centre; only Check rules and the Update Document video were readable.

## Q2. How do products handle "template changed after decks were made": re-apply, auto-update, notify, version pin?

### Takeaway
No surveyed product auto-rewrites existing decks. The documented models are: (1) copy-on-create with no propagation (Figma Slides templates, Google default templates, Office .potx, Keynote); (2) explicit "update/convert document to current template" actions (Templafy Update Document, empower one-click convert); (3) a review-and-accept pull model at component level (Figma libraries); (4) live-reference assets that update everywhere (Pitch library, Beautiful.ai shared asset library claim). Several vendors simply leave the question undocumented (Canva, Beautiful.ai, Prezi).

### Cited Findings
- Figma Slides: "Published changes only apply to new slide decks that are made with the template"; unpublishing leaves existing slides intact — [Figma Help](https://help.figma.com/hc/en-us/articles/24290529512471)
- Figma design libraries: consuming files get a badge, then "Review library updates" with per-asset Update / Update all, side-by-side and overlay diff, per-instance stepping; anyone with can-edit on a paid plan can accept — [Figma Help](https://help.figma.com/hc/en-us/articles/360039234193)
- Google default templates: the published copy is a separate document; source edits require an admin "sync" in the Admin console; deleting one doesn't delete the other — [Google Workspace Admin Help](https://knowledge.workspace.google.com/admin/drive/what-are-default-templates-and-themes?hl=en&rd=1)
- Microsoft org asset library docs do not state copy semantics; the template article covers only distribution (.potx appearing in the "organization" tab within 24h) — [Microsoft Learn](https://learn.microsoft.com/sharepoint/organization-assets-library)
- Templafy "Update Document" re-applies/fixes an existing Templafy document (Word/PowerPoint/Excel) and repurposes it for another recipient — [Templafy user videos](https://uservideos.templafy.com/update-document); a Capterra reviewer (Management Consulting, 2017) said "templates and logos were updated daily and rolled out easily across the company" — [Capterra Templafy reviews](https://capterra.com/p/154533/Templafy/reviews/)
- Frontify + empower: users can "switch a document or presentation to a different template and convert older files to a new template in one click" — [Frontify integrations](https://www.frontify.com/en/integrations/empower-suite)
- think-cell: a changed style file "affects only elements inserted afterward"; existing elements must be re-styled or reinserted — [think-cell manual](https://www.thinkcell.com/en/resources/manual/style-files)
- Canva: republishing replaces the previous Brand Template; the help article is silent on existing designs — [Canva Help](https://www.canva.com/help/update-brand-templates/); an integrator reports duplicates don't inherit edits and each variation must be republished separately — [Properti support](https://support.properti.ai/en/articles/15813687-canva-brand-templates-not-updating-or-reverting-in-properti)
- Pitch: "any updates you make are immediately available to your team" (library assets) — [Pitch blog](https://pitch.com/blog/manage-your-brand-in-the-library)
- Beautiful.ai: shared asset library "so teams use the current version"; global find-and-replace across slides; slides "adapt instantly" when brand settings are applied — propagation to existing decks not explained — [Beautiful.ai](https://beautiful.ai/brand-controls-themes)
- Storydoc: "changes to a personal version don't affect the master template"; story links can be edited/expired after sending — [Storydoc](https://www.storydoc.com/pricing-teams)
- Microsoft Copilot Brand Kit: to change Copilot behaviour "you must edit the notes in the template and upload it again" (manual re-upload, no versioning described) — [Microsoft Support](https://support.microsoft.com/en-gb/powerpoint/copilot/manage-brand-kit-template-settings-in-powerpoint)
- Keynote: saving a theme edit "is saved as a new version" of the theme; existing presentations not addressed — [Apple Support](https://support.apple.com/guide/keynote/tanb343cb739/mac)

### Inferences
- The market default is "snapshot at creation + explicit re-apply tool"; the only review-diff UX for updates is Figma's library model, which is component-level, not deck-level.
- Products that claim live propagation (Pitch, Beautiful.ai) do so for *assets* (logos, fonts) referenced by ID, not for layout geometry.

### Gaps
- No vendor documents a version-pin or "deck is on template v3 of v5" indicator; Atlas would be differentiating here.
- Canva's actual behaviour for designs created from a republished Brand Template is not documented on Canva's help pages found; only a third-party note exists.

## Q3. How do they detect or prevent off-brand content (colour/font checks, element locking, approval)?

### Takeaway
Prevention dominates: restricted palettes/fonts and per-element locks (Canva, Frontify, Beautiful.ai), strict-template mode for AI generation (Microsoft Copilot Brand Kit), and approval gates (Canva Design approval, Google moderated gallery). Detection exists only in the Office add-in world: Templafy Check for PowerPoint runs ~40–51 rules locally against placeholder/master/colour-scheme expectations.

### Cited Findings
- Templafy Check for PowerPoint rules include "color scheme mismatch", "master font", placeholder font name/size/colour, placeholder fill/outline, placeholder layout (position, size, alignment vs layout), placeholders outside the slide area, overlapping text/images, distorted images, number of slide masters, number of fonts/font sizes used, and an "avoid term" content rule; checks run locally — [Templafy rules](https://support.templafy.com/hc/en-us/articles/360011493578-Check-for-PowerPoint-rules)
- Canva Brand Controls: Color control shows only the Brand Kit palette in the editor; Font control limits to Brand Kit fonts; Design approval requires admin/brand-designer review before publishing; folder-level controls pin the Brand Kit — [Canva Help](https://www.canva.com/help/brand-control/)
- Canva lock granularity: full vs partial per text/image/background/page; partial text lock = content editable, style frozen; partial image lock = replace/crop/resize allowed, effects frozen — [Canva Help](https://www.canva.com/help/brand-template-locks/)
- Frontify templates: per-element lock on text, fonts, colours, images — [Frontify Help](https://help.frontify.com/en/articles/2388448-getting-started-with-frontify-digital-and-print-templates)
- Microsoft Copilot Brand Kit: "Strict brand adherence" restricts Copilot to slide-master layouts and forbids placeholder add/remove; "note instructions" (keep slide fixed, order, density) are checked for appropriate content on upload; users are told to review output — [Microsoft Support](https://support.microsoft.com/en-gb/powerpoint/copilot/manage-brand-kit-template-settings-in-powerpoint)
- Google Template Gallery "Moderated" mode routes every submission to admins with the Docs Templates privilege by email — [Google Admin Help](https://knowledge.workspace.google.com/admin/drive/turn-custom-drive-templates-on-or-off-for-users)
- Beautiful.ai: locked key slides, configurable guardrails, role-based access and asset controls (Enterprise) — [Beautiful.ai](https://beautiful.ai/brand-controls-themes)
- think-cell constrains chart styling by only offering the style file's fill/line/marker lists in its menus — [think-cell manual](https://www.thinkcell.com/en/resources/manual/style-files)
- Seismic: locking required slides is only achievable via Excel-model dependency workaround per community thread — [Seismic Community](https://community.seismic.com/sales-enablement-59/lock-slides-in-presentation-builder-244)

### Inferences
- Detection rules that are easy to specify from a token/master definition (font ∈ theme fonts, colour ∈ theme palette, placeholder geometry == layout geometry, slide-master count == 1) are the ones Templafy chose; an Atlas linter could reuse this list nearly verbatim.
- Canva's two-level lock (content vs appearance) is the most-cited granularity and maps cleanly to "primitive = editable text, style = locked token".

### Gaps
- No product documents a *score* or report of off-brand percentage per deck; Templafy's warning-level mapping was unreadable (garbled table).
- No evidence found of colour-distance tolerance (near-brand colours) in any product.

## Q4. Template designer UX: how a brand team builds a template (visual designer, PPTX upload, code)?

### Takeaway
Three authoring paths: upload a native template file (.potx to Microsoft org library/Copilot Brand Kit; native Slides file to Google; Figma/Sketch/InDesign to Frontify); design in the product's own editor then lock and publish (Canva, Figma Slides, Beautiful.ai, Pitch); or author code/XML (think-cell style files). PPTX-as-source is poorly supported by AI editors (Plus AI Enterprise-only, Beautiful.ai imports slides not masters).

### Cited Findings
- Microsoft: upload .potx to a designated SharePoint library; designate with PowerShell; appears in the "organization" tab — [Microsoft Learn](https://learn.microsoft.com/sharepoint/organization-assets-library); Copilot Brand Kit: brand manager uploads a template plus speaker-note instructions — [Microsoft Support](https://support.microsoft.com/en-gb/powerpoint/copilot/manage-brand-kit-template-settings-in-powerpoint)
- Google: native Slides files only (no Office/encrypted/third-party files), with hard limits (150 slides, 5 themes, 100 layouts/theme) — [Google Admin Help](https://knowledge.workspace.google.com/admin/drive/what-are-default-templates-and-themes?hl=en&rd=1)
- Canva: admins/brand designers design in the editor, apply locks before publishing, "Republish with changes" for updates; Canva recommends testing locks before publishing — [Canva locks](https://www.canva.com/help/brand-template-locks/); [Canva update](https://www.canva.com/help/update-brand-templates/)
- Figma Slides: deck in a team folder → Publish as template; templates visible only to members with folder access — [Figma Help](https://help.figma.com/hc/en-us/articles/24290529512471)
- Frontify: import from Figma/Sketch/InDesign into a Template Library; InDesign → print → optionally convert to digital (loses CMYK/bleed) — [Frontify Help](https://help.frontify.com/en/articles/2388448-getting-started-with-frontify-digital-and-print-templates)
- think-cell: hand-edited XML validated against schemas, with a shipped "Customization Possibilities Showcase" example; deployed by embedding in the PowerPoint template — [think-cell manual](https://www.thinkcell.com/en/resources/manual/style-files)
- Plus AI: brand = colours + fonts + logo form; existing PPTX templates only on Enterprise with 1–2 weeks vendor setup — [Plus AI guide](https://guide.plusai.com/ai-for-presentations/custom-branding)
- Beautiful.ai: PPT import brings in slides (font detection, keep theme font or imported font) — not a master import — [Beautiful.ai support](https://support.beautiful.ai/hc/en-us/articles/360059654532)
- Storydoc: bespoke master templates are built by Storydoc's studio from a brief (Premium/Enterprise) — [Storydoc](https://www.storydoc.com/pricing-teams)
- Prezi: brand kit auto-generates templates/themes from logo/fonts/colours — [Prezi](https://prezi.com/features/brand-kit/)
- Templafy complaints indicate template authoring is a pain point: "Word and PowerPoint template creation is very inflexible" (Team Lead, Oct 2023), "hard to design complex document structures" (Product Designer, Oct 2024), "interface rigid, with mandatory fields that weren't useful" (Scientist, May 2025), "restricted fields are frustrating for users" (CRM Admin, Sept 2025) — [Capterra Templafy reviews](https://capterra.com/p/154533/Templafy/reviews/)

### Inferences
- Enterprise vs SMB split: enterprise products (Templafy, Seismic, Storydoc Premium, Plus AI Enterprise) tend toward vendor-built/service-built templates; SMB products (Canva, Pitch, Prezi) make the brand team self-serve in a visual editor.
- No surveyed product offers a declarative, diffable template format a brand team can review in version control except think-cell's XML (chart styling only).

### Gaps
- Templafy's actual template-authoring UI (gated help centre) could not be read; only review sentiment is available.

## Q5. What do users/reviewers complain about?

### Takeaway
Recurring complaints: rigid/inflexible template authoring and mandatory fields (Templafy), add-in instability and connectivity dependence (Templafy), stale/unpropagated template versions when republish steps are missed (Canva via integrator), restrictiveness vs free-form control (Beautiful.ai), vendor-gated custom templates (Plus AI), and price for small orgs (Templafy).

### Cited Findings
- Templafy Capterra (21 reviews): loading delays "when in a hurry" (2017); cloud dependence restricts use on poor connectivity (2022); Outlook/Teams add-in breakages forcing manual removal or deactivation (2022, 2023); "requires consistent use across the whole organisation to be effective" (2019); clumsy in Word, good in PowerPoint (2019); high price for small orgs (2019, 2021, 2023) — [Capterra Templafy reviews](https://capterra.com/p/154533/Templafy/reviews/)
- Templafy G2 aggregate 4.4/5 from 61 reviews (review text gated) — [G2](https://g2.com/products/templafy/reviews)
- Beautiful.ai G2: open question "Why does Beautiful.ai feel more restrictive than Slaide for complex PowerPoint decks?" (≈2 months old, unanswered); G2 shows perceived cost "$$$$$" and 2-month implementation time — [G2 Beautiful.ai](https://www.g2.com/products/beautiful-ai-beautiful-ai/reviews?page=2)
- Canva: locks cannot be added after publishing; Canva AI cannot edit inside partially locked elements when editing existing designs ("Canva says this will improve") — [Canva Help](https://www.canva.com/help/brand-template-locks/); integrator reports "reverting" templates when republish is skipped — [Properti](https://support.properti.ai/en/articles/15813687-canva-brand-templates-not-updating-or-reverting-in-properti)
- Figma community threads: "library updates does not trigger review update dialog box" and a feature request to "accept library updates per page" — [Figma forum](https://forum.figma.com/t/library-updates-does-not-trigger-review-update-dialogog-box/60009); [Figma forum](https://forum.figma.com/t/accept-library-updates-per-page/66856/); Figma Slides users report "can't turn slide deck into a team template" and "publish template error" — [Figma forum](https://forum.figma.com/ask-the-community-7/can-t-turn-slide-deck-into-a-team-template-27890); [Figma forum](https://forum.figma.com/t/figma-slides-publish-template-error/77818)
- Microsoft org assets: a known gotcha is the library missing read permissions for "Everyone except external users", which hides templates — [c7solutions](https://c7solutions.com/2023/08/sharepoint-org-assets-library-missing-read-permissions-for-everyone-except-external-users); org fonts are public-CDN-hosted, unsuitable for licensed fonts, and web-only — [Microsoft 365 Insider](https://insider.microsoft365.com/en-us/blog/make-your-organizations-fonts-available-in-powerpoint-for-the-web)
- Plus AI: custom fonts in PowerPoint "may not render correctly if you share the file or open it in Microsoft 365 on the web"; Google Slides lacks custom fonts — [Plus AI guide](https://guide.plusai.com/ai-for-presentations/custom-branding)
- Seismic: no native way to lock required slides; users resort to Excel-model dependency rules — [Seismic Community](https://community.seismic.com/sales-enablement-59/lock-slides-in-presentation-builder-244)
- Tome shutdown left un-exported decks unrecoverable (vendor lock-in risk cited by competitor) — [ChatSlide](https://www.chatslide.ai/articles/tome-ai-shut-down-what-happened)

### Inferences
- The two strongest complaint clusters — "too rigid to author" and "silently stale after update" — are exactly the tension Atlas must balance: a strict single template with a transparent, visible versioning/propagation model.

### Gaps
- G2 review text for Templafy, Beautiful.ai, Seismic and Highspot is behind login; only Capterra Templafy text was readable. No Pitch, Prezi, Storydoc or Canva review complaints specific to template governance were found via search.

## Q6. Patterns worth copying and anti-patterns to avoid (synthesis for Atlas)

### Takeaway
Copy: two-level locks (content vs appearance), a restricted palette/font picker instead of a validator-only approach, a local rule-based linter with Templafy's rule list, a Figma-style review-diff for template updates, explicit template versions with a one-click "convert to current template", moderated submission for new layouts, and strict-mode flags for AI generation. Avoid: silent copy-on-create with no version indicator, locks that cannot be changed after publish, vendor-built templates, public-CDN fonts, and masters that can be multiplied or overridden.

### Cited Findings (patterns, each traced to a product)
- **Two-level lock per primitive** (full vs "position and appearance", with text content still editable; image replace/crop allowed but effects frozen) — [Canva](https://www.canva.com/help/brand-template-locks/); per-element lock on text/font/colour/image — [Frontify](https://help.frontify.com/en/articles/2388448-getting-started-with-frontify-digital-and-print-templates)
- **Page/slide-level lock that blocks deletion and reordering** (partial page lock) — [Canva](https://www.canva.com/help/brand-template-locks/); required-slide dependency rules as a workaround in Seismic — [Seismic Community](https://community.seismic.com/sales-enablement-59/lock-slides-in-presentation-builder-244)
- **Prevent rather than detect: palette-only and font-only pickers** in the editor — [Canva Brand Controls](https://www.canva.com/help/brand-control/); menus populated solely from the style file's fill/line/marker lists — [think-cell](https://www.thinkcell.com/en/resources/manual/style-files)
- **Local, rule-based lint against master/layout/theme** (colour-scheme mismatch, master font, placeholder geometry vs layout, off-slide objects, overlapping elements, single slide master, font-count caps, avoid-term) — [Templafy rules](https://support.templafy.com/hc/en-us/articles/360011493578-Check-for-PowerPoint-rules)
- **Review-and-accept update flow with visual diff** (badge → review modal → per-asset/all, side-by-side or overlay) — [Figma](https://help.figma.com/hc/en-us/articles/360039234193)
- **Explicit "update/convert this document to the current template" action** rather than silent rewrite — [Templafy Update Document](https://uservideos.templafy.com/update-document); [Frontify/empower one-click convert](https://www.frontify.com/en/integrations/empower-suite)
- **Published copy separate from source, with explicit sync** (makes the published state auditable) — [Google](https://knowledge.workspace.google.com/admin/drive/what-are-default-templates-and-themes?hl=en&rd=1)
- **Moderated submission queue for new templates** with resubmission on rejection — [Google Template Gallery](https://knowledge.workspace.google.com/admin/drive/turn-custom-drive-templates-on-or-off-for-users); Design approval gate before publishing — [Canva](https://www.canva.com/help/brand-control/)
- **Scope by org unit/team, lowest level wins** — [Google](https://knowledge.workspace.google.com/admin/drive/what-are-default-templates-and-themes?hl=en&rd=1); master brand kits per team/region — [Beautiful.ai](https://beautiful.ai/brand-controls-themes)
- **Strict-mode flag for AI generation** (use only master layouts, no placeholder add/remove) plus per-layout natural-language authoring notes — [Microsoft Copilot Brand Kit](https://support.microsoft.com/en-gb/powerpoint/copilot/manage-brand-kit-template-settings-in-powerpoint)
- **Style as declarative, schema-validated file embedded in the template** (think-cell XML with `basedOn` inheritance and name) — [think-cell](https://www.thinkcell.com/en/resources/manual/style-files)
- **Assets referenced by ID so logos/fonts update everywhere** — [Pitch](https://pitch.com/blog/manage-your-brand-in-the-library); shared asset library — [Beautiful.ai](https://beautiful.ai/brand-controls-themes)
- **Separate roles: owner/brand manager vs member; org-level brand designer can edit team-owned templates** — [Canva update](https://www.canva.com/help/update-brand-templates/); Brand Kit owner/brand manager only — [Microsoft](https://support.microsoft.com/en-gb/powerpoint/copilot/manage-brand-kit-template-settings-in-powerpoint)
- **Global find-and-replace across all decks** for product names/terms — [Beautiful.ai](https://beautiful.ai/brand-controls-themes)

### Cited Findings (anti-patterns)
- **Silent copy-on-create without version indicator**: Figma Slides and Google make new decks only; existing decks drift with no notice — [Figma](https://help.figma.com/hc/en-us/articles/24290529512471); [Google](https://knowledge.workspace.google.com/admin/drive/what-are-default-templates-and-themes?hl=en&rd=1)
- **Locks immutable after publish** (must edit → relock → republish) — [Canva](https://www.canva.com/help/brand-template-locks/)
- **Per-variation republish and duplicate-breaks-link** — [Properti on Canva](https://support.properti.ai/en/articles/15813687-canva-brand-templates-not-updating-or-reverting-in-properti)
- **Vendor-built templates with weeks of lead time** — [Plus AI](https://guide.plusai.com/ai-for-presentations/custom-branding); [Storydoc](https://www.storydoc.com/pricing-teams)
- **Rigid mandatory fields and inflexible authoring** driving reviewer dissatisfaction — [Capterra Templafy](https://capterra.com/p/154533/Templafy/reviews/)
- **Public-CDN-hosted fonts and web-only font support** — [Microsoft 365 Insider](https://insider.microsoft365.com/en-us/blog/make-your-organizations-fonts-available-in-powerpoint-for-the-web)
- **Style change applies only to future elements** with manual re-style of existing ones — [think-cell](https://www.thinkcell.com/en/resources/manual/style-files)
- **Behaviour configured by re-uploading the whole template** (Copilot note instructions) — [Microsoft](https://support.microsoft.com/en-gb/powerpoint/copilot/manage-brand-kit-template-settings-in-powerpoint)
- **No org-wide distribution path at all** (Keynote `.kth` by email/iCloud) — [Apple](https://support.apple.com/guide/keynote/tanb343cb739/mac)
- **AI editing that collapses lock granularity** (partial locks treated as full) — [Canva](https://www.canva.com/help/brand-template-locks/)
- **Proprietary store with no export guarantee** (Tome decks lost at sunset) — [ChatSlide](https://www.chatslide.ai/articles/tome-ai-shut-down-what-happened)

### Inferences
- Atlas's differentiator: a single declarative template (tokens → primitives → layouts → master) with (a) explicit template version stamped on every deck, (b) a diff-based "update to vX" flow modelled on Figma's review modal but at deck level, (c) Templafy-style lint rules derived automatically from the token/layout definitions, and (d) Canva-style content/appearance locks that can be changed on the template without republishing from scratch.

### Gaps
- No product was found that combines all four; this is inference from absence, not a documented market claim.


# Citations

- Every finding above carries its source URL inline; the notes were produced by the reference study of 2026-10-24 and are synthesised in [the reference-study output](../outputs/2026-10-24-reference-study.md).
