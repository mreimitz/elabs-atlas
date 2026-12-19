---
type: "Research Output"
title: "Design system as an asset kind, and the nearest design system"
description: "Concept for design systems that live in folders like any asset, the resolution order asset choice, nearest folder, area default, workspace default, and the rules for moving, sharing and publishing to Public."
tags: ["research", "output", "RS-50"]
timestamp: "2026-12-19T12:45:00Z"
status: "review"
---

# Design system as an asset kind, and the nearest design system

**Status: a proposal.** It builds on [the design system concept](2026-12-19-design-system-concept.md) and changes DG-603 and DG-610 once the owner confirms the open points (section 8). The prototypes are on the Design canvas `https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC`, section "Design systems in folders". They are exported in `prototypes/scope-*.jpg`.

## 1. The idea

The owner's idea, 2026-12-19, 13:15 and 13:16:

- Create a customer folder in the Personal space and a new design system in it.
- Everything created in that folder then uses the *nearest* design system by default.
- An author can override it for one asset. For example, the offer to that customer uses the official Corporate design, not the customer's.
- This makes the design system a first-class asset kind in Atlas.

## 2. Design system as an asset kind

The design package of DG-547 is already a document kind (`design-package`, registered in `server/managed/asset-kinds.mjs`). It reuses drafts, revisions, proposals, reviews, publications, history, permissions, audit and MCP. Today, though, it lives only in the Design area. The change is to let it live in any folder, like a diagram or a document:

| Property | Official design system | Design system in a folder |
| --- | --- | --- |
| Lives in | Design area | Any folder in Personal, Shared or Public |
| Who sees it | Everyone in the workspace | The folder's readers, plus readers of any asset that uses it (read of the resolved design only) |
| Versions | Proposal and review by design owners | Owner and editors publish versions directly, without review (owner, 2026-12-19) |
| Goes to Public content | Yes | Only if administrators allow it (default: no) |
| Card, trash, comments, history, share, move, copy | Yes | Yes, like every asset |
| MCP | `design` facade | Same facade; `folderId` on create; listed by `find` and `workspace_tree` |

A folder design system can start **based on** an official one, and then follows its updates (owner, 2026-12-19):

- It keeps the official system's layouts, page designs, artwork and diagram look.
- It overrides only what the author changes (colours, logo, fonts).
- It follows the official system's updates.
- This reuses the theme model, where every theme keeps only what it changes from the theme it starts from.

## 3. The nearest design system

An asset is drawn with the first of these that applies:

1. **The asset's own choice,** set at creation or in Properties › Design. It wins everywhere and stays when the asset moves.
2. **The nearest folder with a design system,** found by walking up from the asset's folder. A folder names one design system: any design system it can read, whether it lives in the folder or elsewhere (owner, 2026-12-19).
3. **The workspace default,** Corporate today. It is always set, so every asset resolves.

There is no area default for Personal, Shared or Public (owner, 2026-12-19). A top folder that names a design system covers the same need.

In front matter, an asset that follows says so: `design: follow`, or no key at all. An own choice names the package and its version rule, as today. Resolution gains one step before the tenant default (`src/spec/theme-resolution.mjs`, `server/managed/design-resolution.mjs`). The `package` chain entry reports which folder supplied the design system, so the UI and MCP can say "from Personal › Fabrikam".

Content approved for Public keeps its as-approved record. A later change of folder or design system never changes approved content silently.

## 4. What the author sees

- **On the folder page:**
  - a banner names the folder's design system and counts who follows it and who has their own choice;
  - every card carries a small design badge (*Fabrikam*, or *Corporate · chosen*);
  - subfolders say *from parent*.
- **In the asset header:** the same badge, once.
- **In Properties › Design:**
  - three choices: follow the folder (named), an official design system, or another one;
  - the off-brand switch (DG-610) sits below;
  - switching redraws the asset, text and structure stay, and Undo brings it back.
- **At creation:** "New design system" inside a folder offers four starts: based on Corporate, import, copy or empty. The option *Use it for this folder* is checked, and the dialog counts what will switch.
- **Design home:**
  - *Official* design systems on top;
  - *In folders* below: the ones the reader can see, with where they live, usage and owner avatars.

## 5. Moving, copying, sharing

| When | Asset follows the folder | Asset has its own choice |
| --- | --- | --- |
| Moved to another folder | Takes the new nearest design system; a toast names it and offers Undo | Keeps its choice |
| Folder gets or changes its design system | Switches; the dialog counts the assets first | Keeps its choice |
| Copied | The copy follows its new folder | The copy keeps the choice |
| Shared with a person | Drawn with the same design system; the recipient can read that design system's resolved values | Same |
| Design system moved to Trash | Followers fall back to the next step of section 3 (the next folder up, then the workspace default); the trash dialog counts them first | Assets that chose it fall back the same way and show a Health item |

## 6. Brand status and Public

This combines DG-610 (on brand by default, off brand per asset, administrators decide about Public) with this concept:

| Asset is drawn with | Share with people | Publish to Public |
| --- | --- | --- |
| An official design system | Yes | Yes, through review |
| A design system in a folder | Yes | Only if an administrator allows folder design systems in Public (default: no); otherwise *Redraw with Corporate and propose* |
| Off brand (own colours and fonts) | Yes | Only if an administrator allows off-brand assets in Public (default: no) |

- "On brand" means staying inside the asset's own design system, whichever it is. A Fabrikam deck that uses only Fabrikam's colours is on brand for Fabrikam.
- *Redraw with Corporate* changes only the Public copy. The author's Fabrikam copy stays as it is.

## 7. Prototypes

| Board | Picture |
| --- | --- |
| The rules | ![](prototypes/scope-rules.jpg) |
| A folder with its own design system | ![](prototypes/scope-folder.jpg) |
| New design system in a folder | ![](prototypes/scope-new.jpg) |
| Choosing the design system for one asset | ![](prototypes/scope-picker.jpg) |
| Publishing a customer-branded asset to Public | ![](prototypes/scope-public.jpg) |
| Design home: official and folder design systems | ![](prototypes/scope-home.jpg) |

## 8. Owner decisions (2026-12-19)

1. **Versions of a folder design system:** the owner and editors publish them directly. Review stays for official design systems and for Public.
2. **"Based on" follows the official system's updates.** Only overrides (colours, logo, fonts) stay. The official system's impact report must therefore count the assets drawn through design systems based on it.
3. **A folder may name any design system its owner can read.** For example, Public › Partners can use an official Partner design system without a copy.
4. **No area default.** Resolution has three steps: own choice, nearest folder, workspace default.

## 9. Effect on the roadmap

- **DG-603** (overview and read model): the read model returns where a design system lives and whether it is official.
- **DG-611, "Design system as an asset kind in folders":**
  - the asset kind in folders, with cards, trash, sharing and MCP `folderId`;
  - the folder setting;
  - the resolution step with its chain entry;
  - the badges, the banner and Properties › Design;
  - the move, copy and trash behaviour.
  - It depends on DG-603.
- **DG-610:** Public gating covers folder design systems as well as off-brand assets.

# Citations

- [Design system concept](2026-12-19-design-system-concept.md)
- `planning/Research/RS-41-complete-theme-ai-operable/outputs/2026-12-06-theme-package-build-plan.md` (this repository), sections 1 and 5
- `planning/Roadmap/DG-610-design-system-restrictions/item.md` (this repository)
- Design canvas: https://claude.ai/artifact/UqTrtGcwHgrK5eS8ah5WRC (export of 2026-12-19)
