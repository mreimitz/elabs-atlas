---
type: "Roadmap Item"
title: "Product page fits the shared layout; icon and asset pickers fixed"
description: "The product page follows the same toolbar layout as documents and projects, the icon is changed by clicking it (catalog reference or upload), duplicate buttons are gone, product icons in the tree are tree-sized, and documentation, illustration and presentation can be created from the page."
tags: ["roadmap", "DG-311"]
timestamp: "2026-11-02T12:10:33Z"
status: "done"
---

# Product page fits the shared layout; icon and asset pickers fixed

## Goal

The product page follows the same toolbar layout as documents and projects, the icon is changed by clicking it (catalog reference or upload), duplicate buttons are gone, product icons in the tree are tree-sized, and documentation, illustration and presentation can be created from the page.

## Why it matters

Owner review on 2026-11-02 found the shipped product page breaks the layout every other page uses and lacks the catalog-reference icon and create-new paths the owner asked for; the release is held until it is fixed.

## Milestones

- [x] Breadcrumb in the shared toolbar (left) and the Form/Source switch in the toolbar centre, exactly where document pages put them; no page-level breadcrumb or switch
- [x] Edit product and Copy reference buttons removed (toolbar Edit and the more-menu copy link cover them)
- [x] Clicking the header icon in edit mode opens a menu: Choose from catalog (stores a catalog reference, follows catalog updates), Upload image, Remove icon; the separate Icon box is gone; defaults.icon accepts a catalog reference in the contract, server checks and MCP
- [x] Product icons in the explorer tree, tabs and lists drawn at the same size as every other row icon
- [x] New next to Choose for documentation, illustration and presentation: creates the file in the product folder, sets it as the default, opens it in a new tab
- [x] Every link on the product and project pages drawn through the shared link layer (leading icon, hover card with Preview and Open, the same click behaviour as documents); owner review 2026-11-02
- [x] Every finding of an independent design review against document and project pages (light, dark, phone) fixed; screenshots reviewed before landing

## Linked research

- [RS-22](/Research/RS-22-products-area/topic.md)
