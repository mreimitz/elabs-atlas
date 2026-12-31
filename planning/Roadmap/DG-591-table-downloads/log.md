# Downloads of tables and workbooks Update Log

## 2026-12-31

* **Route approved**: The supervisor approved `POST /tables/{id}/download-rows` on this day as an addition to contract section 6.6, so that internal columns and private answers never reach the browser for a customer file. It takes its decision from the same function as the plan, and checks the download switch and the reader's rights on every page.
* **Where the switch stands**: `download_allowed` is a column of `asset_access`, not of `documents` as the draft contract says. It is a sharing setting, so it stands with the document's other sharing settings and moves the same version: one `If-Match` covers both, and changing it never makes an editor's save stale. The parent walk that finds the topmost document is proven only by the database suite.
* **CSV and Excel**: A CSV is a comma file. In an Excel set to ";" a last field ending in ";" can merge with the next line; this is accepted. The check in a real Excel stays open.
* **The switch goes along**: A table entering a workbook, a table or a chart leaving the document that held it, a chart's table coming back from the Trash as a table of the library, and a draft getting its document in Public take the topmost document's switch with them. Before, an "off" was lost there. Leaving and coming back carry it inside the repository command itself, so no caller can forget it.
* **Internal in either definition**: A column marked internal in the draft or in the publication is internal, for the downloaded table as for the tables it links to. A column that cannot be checked because a definition cannot be read stays out with the reason `unreadable`.
* **Left open, names through a second table**: In an internal file, a second table's link cells reached through a shown value may carry the name of a private answer. Customer files leave such columns out. The change belongs in the table graph (`server/managed/table-links.mjs`).
* **Left open, names of deleted rows**: The text kept in a link to a deleted row may come from an older name column that was marked internal later. The store does not keep which column a text came from.
* **Left open, redefined worked-out columns in a fixed copy**: A published copy keeps worked-out and added-up values as plain cells, without the formula they came from. If a column was worked out from an internal one at publishing and is redefined later, a customer file of that publication can still carry the old values until the next publication. The fix is to record at publishing which copied columns came from internal ones. Found by reading, not reproduced.
* **Restore from a content backup**: The switch is part of a document's sharing, which stays out of the content backup (owner decision 2026-11-24). A restored document therefore allows downloads again until an owner switches them off.
* **Copy rule** (supervisor decision 2026-12-31): Whoever may read a table but not download it copies it only without its rows. The server asks the download's own rule in the same transaction as the copy, after the right to read the rows, and refuses with a reason (`rows-copy-not-allowed`); it never makes an empty copy in silence. Owners and everyone who may download copy as before, and copies made earlier stay.
* **Templates with example rows**: "Save as template" takes up to 50 rows of each table, so it follows the same rule and the same code. A template without rows stays open to everyone who may make one today.
* **The switch in folder publications**: A document new in Public with a folder now starts with the switch of its source, as in a single request. Where a switch goes along, the audit row of that command names its value.
* **What stays possible**: The switch stops the direct ways: download, copy with rows, template with example rows. Reading the rows and copying them by hand stay possible.
* **Values through links and assistants** (supervisor decision 2026-12-31: accepted, no code): A reader can link a table of their own to the rows and show their values there, or have an assistant read and write them again. The switch does not stop that, and the contract says so. The switch's help text says it too when its window is built.
* **Publishing again to a table already in Public**: That table keeps its own switch, also when the draft sent has downloads switched off. A reviewer approves every such request. This way stays.
* **Restore report**: A restore that makes a table says that its sharing and the download switch are not part of the backup, and that the owner must check both before sharing it again. Backup and restore themselves are unchanged.

## 2026-12-18

* **Initialization**: Created roadmap item [item.md](item.md).
