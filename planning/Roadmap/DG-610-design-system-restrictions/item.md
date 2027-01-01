---
type: "Roadmap Item"
title: "On brand by default, off brand per asset"
description: "On brand is the default: every asset stays on its design system's colours and fonts. An author can switch one asset to off brand; such an asset can still be shared with people, and administrators decide whether off-brand assets may be published to Public."
tags: ["roadmap", "DG-610"]
timestamp: "2026-12-19T12:15:00Z"
status: "planned"
milestone: "Alongside"
depends_on: ["DG-604", "DG-608", "DG-611"]
mcp: "in-item"
---

# On brand by default, off brand per asset

## Goal

Every asset stays on its design system's colours and fonts by default. An author can switch a single asset to off brand. An off-brand asset can be shared with other people as usual. Whether it may be published to Public is an administrator setting, and the proposed default is "not allowed".

## Why it matters

Owner decisions of 2026-12-19:

- **Decision 4:** restrict per design system.
- **Refined at 13:11:**
  - Restriction is the default.
  - A user can switch it off at asset level.
  - Admins decide whether off-brand assets are allowed in Public.
  - Off-brand assets can be shared with other users, but publishing them to Public might not be possible.

Customer-facing Public content stays on brand, and authors keep freedom for drafts and private work.

## Rules (proposal for the contract)

- **On brand (default).**
  - Pickers offer only the design system's colours and fonts.
  - A value outside it cannot be entered. The control explains why in a tooltip and offers *Switch this asset to off brand*.
- **Off brand (per asset).**
  - The asset's owner or an editor switches it in the asset's properties. The switch is recorded in history and the audit log.
  - The asset shows an *Off brand* chip, once, next to the state chip.
  - Switching back to on brand lists the off-system values to replace. It does not change them silently.
- **Sharing.** Off-brand assets can be shared with people and groups like any other asset.
- **Public.**
  - An administrator setting, *Allow off-brand assets in Public*, defaults to off.
  - When it is off, proposing or publishing an off-brand asset to Public is refused. The message names the off-system values and offers to switch the asset back to on brand.
  - When it is on, the published asset keeps its *Off brand* chip.
- **Folder design systems (DG-611).** "On brand" means inside the asset's own design system, whichever it is. Publishing an asset drawn with a folder design system to Public follows a second administrator setting, *Allow folder design systems in Public* (default: off). The refusal dialog offers *Redraw with Corporate and propose*, which changes only the Public copy.
- **Health.** The design system's Usage page counts off-brand assets and lists them.
- **MCP.**
  - Writes to an on-brand asset with off-system values are refused with a message naming the allowed values.
  - Switching an asset to off brand is its own explicit call.
  - Publishing to Public follows the same administrator setting.

## Milestones

- [ ] Contract: brand mode per asset (on or off brand), the administrator setting for Public, audit entries, and refusal messages for the browser and MCP
- [ ] On-brand pickers and server validation for people and assistants; an *Off brand* switch in asset properties
- [ ] Public publishing check against both administrator settings (off-brand assets, folder design systems), with the redraw option; sharing unchanged
- [ ] Off-brand count and list on the design system's Usage page; *Off brand* chip on assets
- [ ] MCP: brand mode readable and settable, `docs/managed-mcp.md` row, contract bump

## Linked research

- [RS-50](/Research/RS-50-design-system-first-class/topic.md)
