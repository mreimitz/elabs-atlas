---
type: "Research Note"
title: "Owner interview 2026-10-31: element edit modal and references"
description: "The owner's answers, as given, to the questions about the right-click edit modal, references, links, type icons, scope and delivery of diagram element editing."
tags: ["research", "note"]
timestamp: "2026-10-31T13:10:00Z"
status: "final"
---

# Owner interview 2026-10-31: element edit modal and references

The owner asked for "a proper UI option for a user in edit mode to edit a node in a diagram, right click edit", with "a nice looking UI to change the properties" and "a well designed additional modal to change or select a reference to another asset". The roadmap was checked first: no item covered it (see the concept's section 2). The answers below are the owner's, in the order asked.

## Shape of the editor

- "No side panel, this must be a modal."
- Layout: **form plus live preview** (wide modal, fields left, the element as it will look on the right).
- Saving: **on Save; Cancel undoes**. Nothing changes until Save; Cancel or Escape drops all changes; one undo step per save.
- The existing docked inspector: **keep it for now**, removed in a later step once the modal is proven.
- First version edits **nodes, zones, connections and the diagram itself**.
- **All diagram kinds** in the first version.
- Fields arranged in **tabs**.
- Preview shows the **node alone**.
- Internal name (id): **shown, read-only**.
- Several elements at once: **not in the first version**.
- Opened by **right-click › Edit** only.
- Delete: **yes, in the modal footer**, and also in the right-click menu.
- Connections: **From and To can be changed** by picking from a list.
- A node inside an expanded reusable component: the modal **offers to open the component** (read-only there).

## References and links

- A node points to: catalog entry, reusable component, another diagram, a document, "everything"; additionally images, illustrations, projects, products (later), web addresses and **stories**.
- Asked whether "everything" means one reference of any kind or one identity plus links, the owner first answered "we need a dedicated icon per type", then chose **one identity plus any number of links** (the Engine API node is the catalog entry and also links to a runbook, a story and a web page).
- Chooser: **reuse the existing document reference picker**.
- Changing the identity: **ask and show the differences**; the person ticks which of their own values to keep.
- A reader clicking a story link: **open it in present mode**.
- A link the reader may not open: **locked link**, shown with a lock, title visible.

## Type icons

- One dedicated icon per type, shown **in the chooser, in the edit modal, as a badge on the node, on the reader's node card, in the Catalog, in the Explorer and in the sidebar tree**.

## New nodes

- Adding a node uses the same flow: **the chooser first**, then the edit modal.
- Adding starts from **right-click on the empty canvas** ("Add node here…").

## Delivery

- Priority: **next, before the rest**.
- Cut: **one roadmap item** with milestones.
- The owner confirmed the playback summary of everything above as correct.

# Citations

- [Research topic](../topic.md).
