# Brand restrictions per design system Update Log

## 2026-12-31

* **Settings access, as built**: a non-administrator gets 404 from the brand settings routes, as the administration convention says. The 403 in the 2026-12-20 plan is superseded.

## 2026-12-20 (slice A, stopped at wind-down)

* **Progress (slice A, contract and settings)**: built on `wp/DG-610-A`, stacked on batch 3 (f5f8bb76a); nothing has been run but Prettier. Built:
  * the `brand_settings` table, migration 170 (base plus one, renamed at landing);
  * `GET` and `PUT /api/v1/admin/brand-settings`: If-Match, administrators only (404 for anyone else, the existing administration convention), audited as `admin.brand-settings.update`;
  * `brand` on the document read;
  * `document.brand-off` and `document.brand-on` audit rows in a switching save's transaction;
  * the Public check at proposal submit and again at approval (rules `off-brand-public` and `folder-design-system-public`, each following its setting);
  * `folderSystemsPublic` replacing the interim refusal of a design system started in a Public folder;
  * the `design` verb `brand-settings`, read only, with the update an MCP exclusion by owner decision 2026-12-20;
  * the contract section "Brand mode and Public", including which kinds have a brand mode, and a pure unit test file for the brand-mode helpers.
  Placeholders are API 1.980.0 and tool contract 5.980.0.
* **Remaining (slice A, lead decisions accepted by the orchestrator 2026-12-20)**:
  * redraw: a proposal column in migration 170, `redraw` on the proposal input, and approval publishing the redrawn text while the private copy stays unchanged;
  * the refusal details in the HTTP and MCP error bodies;
  * a design package allowed in Public when `folderSystemsPublic` is on (three placement refusals still ignore the setting);
  * an asset's own choice of a folder system counting as drawn with one;
  * the check on every other path to Public (publish head, unpublished Public, folder publications);
  * an audit row when a document is created off brand;
  * confirming that the document read has the head text and that the story parser reads `brand: off`;
  * the server image lists for the new imports;
  * the service unit tests and the DB tests for every case.
  The handoff names the line anchors for each.
* **Checks owed before landing**:
  * Unit tests:
    * brand and contract: brand-mode, managed-contract, managed-route-conformance, managed-administration;
    * database access: managed-lock-access, managed-db-roles, managed-revocation-window;
    * packaging and boundaries: managed-boundary, managed-packaging, managed-shared-spec-staging;
    * migrations and backup: migration rollback marks and content coverage;
    * MCP: managed-authoring-capabilities (its input-schema hash), managed-mcp-design-area, managed-mcp-guide-size, and the MCP reference check.
  * Static checks: the words guard, typecheck and ESLint.
  * DB suites: managed-better-auth, the admin settings suite, managed-design-starts, managed-mcp-design-area, the folder design-system suite, and the older-schema suites (folder-publications-migration, search-index, search-part-index, reference-edges).

## 2026-12-20 (orchestrator decisions)

* **Decision (orchestrator, 2026-12-20)**: owner question 1 is answered (a). Off brand covers colours only in this item: a colour value wherever a colour role is accepted. Fonts outside the design system become their own later item, allocated after batch 3 lands. Reason: no asset sets its own font today, so fonts per asset would be new authoring in every kind and would double this item, while colours only widen what each kind already validates.
* **Decision (owner, 2026-12-20)**: question 2 is answered (a). The two Public settings are readable over MCP and changed in the browser only; the update is recorded in the contract's MCP exclusions as the owner's decision of 2026-12-20, like the feedback and sign-in settings.
* **Build go (orchestrator, 2026-12-20)**: slice A (contract and settings) starts on `wp/DG-610-A`, stacked on batch 3 (`wp/batch3` f5f8bb76a). The migration is built as the base number plus one (170) and renamed at landing. The API and tool contract numbers stay placeholders (1.98x and 5.98x) until landing. Slices B, C and D start once A is READY. A lands only after DG-608 and DG-611 retire.

## 2026-12-20 (plan, before building)

* **Plan (c32883, 2026-12-20)**: written before any build, at the orchestrator's request. DG-604 is retired; DG-608 retires once batch 2 lands and DG-611 once batch 3 lands, so building starts stacked on batch 3 only when the orchestrator says go. Read for this plan: item.md, RS-50 output 2026-12-19-design-system-asset-and-scope (sections 4 to 9) with its scope-picker and scope-public prototypes, RS-41's theme package build plan, and the DG-604, DG-607, DG-608 and DG-611 code at the batch 2 tree 60a816e2a.
* **Finding (what is already on brand)**: every asset kind already refuses a typed-in colour. Diagrams take fill names only (DG-415), whiteboards refuse literal colours with the issue `literal-color`, whiteboard ink has a fixed set of roles, charts use the palette's series colours, story designs refuse literal colours in `story` `validate`, documents take colour roles only (DG-571), and story stage gradients use colour roles. No asset sets its own font: fonts belong to the theme (DG-549). So "on brand by default" is mostly shipped; what DG-610 adds is the switch that lets one asset leave it, the record of who did, the Public check, and the places that show it.
* **Finding (DG-611's placeholder)**: `server/managed/content-services.mjs` refuses a design system started in a Public folder with the rule `folder-design-system-public` until this item decides (DG-611, lead answer Q5). Public publishing goes through a proposal and its approval, in one transaction with the publication and the audit entry, so the Public check belongs at proposal submit (early, for the dialog) and again at approval (the one that counts).
* **Product call 1 (where the mode lives)**: an asset's brand mode is one front matter key beside DG-611's `design:`, `brand: off`; no key means on brand. Reason: YAML is the source of truth, so the mode travels with copy, export, history and undo like the design choice does, and an assistant sees it in the text it reads. The server reads it from the revision it writes; no document column.
* **Product call 2 (what off brand allows, pending the owner's answer to question 1)**: off brand accepts a colour value (hex or rgb) wherever that kind accepts a colour role today; everything else stays as on brand. The asset keeps its design system for every role it still uses. A colour value does not change in dark mode; the Properties text says so. Fonts outside the system are not built in this item (see question 1).
* **Product call 3 (who switches)**: anyone who may edit the asset may switch it off or on brand. Switching off is a revision with an audit entry (`document.brand-off`, and `document.brand-on` back), written in the same transaction, naming the actor; switching back on is refused while the text still holds colour values, and the refusal lists them. Reason: the switch is the asset author's call (RS-50 section 6), and the record is what lets the design system's owner see it.
* **Product call 4 (administrator settings)**: two workspace settings, both off by default: "Off-brand assets may go to Public" and "Folder design systems may be used in Public". The second covers both a design system started in a Public folder (it replaces DG-611's interim refusal) and an asset drawn with a folder design system going to Public. Only an administrator changes them; each change is audited (`admin.brand-settings.update`). Reason: RS-50 section 6 sets both defaults to no; one setting for folder systems keeps the rule a person can understand.
* **Product call 5 (the Public refusal)**: refused at submit and again at approval, with the rule (`off-brand-public` or `folder-design-system-public`), the asset, its design system and what the administrator setting is. The dialog follows the scope-public prototype: "Share instead" and the lime "Redraw with Corporate" (the workspace's official default by name). Redraw changes only the copy that goes to Public: `design:` names the official system and `brand:` goes; the person's own copy stays as it is. For an off-brand asset that still holds colour values, Redraw is not offered and the dialog lists the values; "Share instead" stays. Sharing with people is never checked (RS-50: "It can still be shared").
* **Product call 6 (not in this item)**: the prototype's "Request an exception" link is not built. An administrator can change the setting; a per-asset exception queue would be its own item. Recorded here as not built.
* **Product call 7 (one chip)**: "off brand" joins DG-611's design chip on cards, list rows and the document header as "<system> · off brand", instead of a second chip. Reason: never show a status twice.
* **Milestone 1, contract (acceptance)**: the API contract names the brand mode in document reads (`brand: "on" | "off"`, beside DG-611's resolution source), the settings read and update (`GET` and `PUT /api/v1/admin/brand-settings`, administrators only, 403 otherwise, with an etag), the two Public refusal rules with their payload, the brand-off value refusal with the allowed roles, and the three audit actions; `docs/managed-platform-contract.md` gains a "Brand mode and Public" section; API minor bump. Checked by the managed-contract and route-conformance tests and a permission test that a non-administrator cannot read the update route's effect or write it.
* **Milestone 2, pickers and server validation (acceptance)**: on brand, every colour picker lists only the system's roles (unchanged); off brand, each adds "Custom colour". Server validation per kind: a colour value in an on-brand asset is refused with a message that names the roles allowed there and says how to switch off brand; the same value in an off-brand asset is accepted, by the browser and by MCP alike. Properties › Design (DG-611's tab) gains the switch "Allow colours outside <system>", with the prototype's text. Unit tests per kind (diagram, whiteboard and ink, chart, story design, document) for both modes, each with fail-without-fix proof; the published HTML draws a colour value the same as the editor (viewer parity test).
* **Milestone 3, Public check (acceptance)**: with both settings off, an off-brand asset and an asset drawn with a folder system are refused at submit and at approval; with each setting on, the matching case passes; an official-system asset passes as today. Redraw writes a Public copy that names the official system and leaves the person's copy byte for byte unchanged. Shares are not checked. DB tests for each case, including a setting switched off between submit and approval (approval refuses).
* **Milestone 4, Usage and chip (acceptance)**: the design system's Usage page (DG-607) shows how many assets drawn with it are off brand and lists them, with DG-607's "at least" wording for assets the reader cannot open; the chip reads "<system> · off brand" on cards, list rows and the header, once.
* **Milestone 5, MCP (acceptance)**: `document_read` and the `design` reads return `brand`; `design` gains verb `brand-set` (`documentId`, `brand` on or off, `expectedRevision`), refused with the colour values when switching on would leave them; `document_write` and `document_validate` refusals name the allowed roles and the switch; the settings are readable over `design` verb `brand-settings`. Row in `docs/managed-mcp.md`, skill reference regenerated with `pnpm mcp:reference`, tool contract minor bump, inputSchemaHash fixture updated. The settings update is browser only, pending question 2.
* **Migration**: one, the settings table (one row, two booleans, who changed it and when). It takes the next free number at landing: 170 if batch 3 lands first with 169. The brand mode needs none (front matter).
* **Slices (stacked on batch 3, in order)**: A, contract and settings: schema, migration, settings service and admin route, audit actions, Public rules (opus, solo: it holds the shared seams). B, validation per kind in `src/spec/` and the server: both modes, refusal messages naming the roles (opus). C, browser: Properties switch, Custom colour in pickers, the chip, the admin settings card, the Public refusal dialog with Redraw (sonnet; B and C touch disjoint files and run side by side after A). D, Usage count and list (sonnet, beside C). E, MCP verbs, docs row, skill reference and contract bump (opus, solo and last).
* **Walk steps (screen changes only)**: Properties switch and its text; Custom colour in one picker; the "· off brand" chip; the administrator's two settings; the Public refusal dialog with Share instead and Redraw; the Usage page's off-brand count. Server-only parts (approval re-check, audit, MCP) close on DB and unit proof.
* **Owner questions (sent to the orchestrator, not asked in a dialog)**: 1. Off brand allows colours only now, with fonts outside the system as a later item, or colours and fonts now (the prototype says "colours and fonts")? Planned as colours only. 2. May an administrator's assistant change the two Public settings over MCP, or do they stay in the browser like the other administrator settings (an exclusion recorded with this decision)? Planned as browser only.

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
