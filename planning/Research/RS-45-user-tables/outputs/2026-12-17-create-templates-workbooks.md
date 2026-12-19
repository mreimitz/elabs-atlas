---
type: "Research Output"
title: "User tables: the Create window, templates and workbooks"
description: "How a table starts in the Create window, why a few templates are enough, and how several tables become one package that is opened, connected, published and copied together."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-17T21:30:00Z"
status: "review"
---

# User tables: the Create window, templates and workbooks

The owner decided the four questions in section 9 on 2026-12-17. Everything described as "built" exists in the prototype only, not in Atlas.

## 1. Three answers

1. **Create window:** Table becomes the sixth type in the window Atlas already has ([RS-43](/Research/RS-43-create-dialog-live-sheet/topic.md)). Same layout, same title block, same Create button.
2. **Templates:** yes, but few. Six from Atlas, and "Save as a template" for your own.
3. **Several tables:** yes, a workbook. It holds tables and nothing else. Nobody has to plan one: a single table becomes a workbook when a second is added.

## 2. Which package

| | Folder | Workbook (recommended) | Document only |
| --- | --- | --- | --- |
| What it is | Tables beside each other | One asset, tables as tabs | Text with tables in it |
| Good | Nothing new | Switch, connect, publish, copy and save as a template in one go; one picture of the connections | Numbers beside the explanation |
| Bad | Published and copied one by one; a link breaks when one is forgotten | One more asset kind | Clumsy for daily work in lists; a list always needs a document |

A workbook does not replace tables in documents. A document is the package for readers, a workbook the package for people who work in the data. Any asset that holds two or more tables gets the same tabs and the same connection page, so there is one thing to learn.

**The wall other products have is avoided.** In Airtable, linking across bases goes through a synced copy. In Notion, a database has been a container for one or more sources since September 2025, which is close to this proposal. In Atlas a workbook is a place and never a border: each table keeps its own identity and address, charts and documents read it directly, and a column can connect to a table in another workbook under the rules of [the concept](2026-12-17-one-concept.md), section 4.

## 3. The Create window

| Group | What it offers |
| --- | --- |
| Blank table | One empty table. Add a second one later and it is a workbook |
| From a spreadsheet | An Excel file, a CSV file, or copied rows |
| One table | Task list, Risk register, Decision log |
| Several that work together | Suppliers and orders, Project plan, Application landscape |
| Your templates | What you or your organization saved |

- The preview is the real result. With several tables it shows how they connect; tabs show each table, and a table can be left out.
- "Rows" in the title block has two choices: empty or examples. Empty is chosen (owner decision). The preview still shows example rows until then, because an empty grid explains nothing, and says that they will not be created.
- **From a spreadsheet:** Atlas says which sheets are lists and which are not, offers the connections it found with the count ("7 of 8 names"), and creates nothing before the person agrees. What does not fit stays as typed and is marked. No name is corrected.

## 4. The workbook

1. **Tabs at the bottom**, as in Excel. Plus adds a table. A tab can be renamed, can leave the workbook and stand alone, or goes to the Trash.
2. **The first tab shows how the tables connect:** one sentence on what the workbook is for, the connections as a picture and as sentences, and the names that were not found. A column dragged onto a table connects them. Atlas also offers a connection it recognizes.
3. **A choice list used in several tables is one list.** Renaming "Open" renames it everywhere.
4. **Publish as one.** All tables move together and stay connected. The window names each table, its rows and its columns. Only what comes from outside the workbook is asked about, and nothing is preselected. Take back works as one.
5. **Copy as one.** A copy connects to its own tables, never to the originals.

## 5. Templates

- A template is a copy of the structure: columns, choices, views, connections. What is made from it gets new ids and is never linked back, so a later change to a template changes nothing that exists.
- Saving leaves the rows out unless the person turns them on. Values from outside the workbook never go along.
- "For everyone" goes through the same review as any publication.
- Atlas's own six are kept few on purpose. Each must show connections, totals and a calculation that are right: a first draft counted cancelled orders as spending, which is the kind of mistake a template spreads.

**Not proposed:** a gallery with dozens of templates. It is a lot of upkeep, and people of other products describe deleting sample rows by hand as a nuisance, which is why a template starts empty.

## 6. What an assistant gains

A workbook is the natural unit for an assistant: one `describe` call returns the purpose, all tables, what a row is in each, the connections and their gaps. It can create a workbook from a template or from a file with a trial run first. The rules of [the concept](2026-12-17-one-concept.md), section 7, apply unchanged. This part is a proposal and was not simulated.

## 7. What this needs in Atlas

| Area | Change |
| --- | --- |
| Assets | One new kind that holds tables. A table's home may be a folder, a document, story or board, or a workbook; still never deeper than one level |
| Create window | A sixth type, a tab strip between the preview and the title block for more than one table, and a "Rows" choice |
| Publishing | A group of tables moves in one transaction, on the rules for documents with tables |
| Import | The Excel reading that charts use today, extended to several sheets and to recognizing lists |
| Templates | A store for table structures, with the existing review |

## 8. Checked, and not

**Checked:** 124 interaction steps in Chromium over six runs, 14 of them new for this part, without page errors. Light, dark and phone were looked at.

**Not covered by the prototype**

- The other five types in the Create window are not active there.
- A chosen Excel file is simulated with one example; pasting and CSV are real.
- Leaving a single table out of a publication.
- One right to change rows per table; today it is one for the workbook.
- A shared choice list made by hand; today it comes with a template.
- On a phone the preview in the Create window is slightly cut.
- No person and no outside tester has tried this part yet.

## 9. Decisions

Taken by the owner on 2026-12-17. 17, 18 and 20 follow the recommendation; 19 does not.

| # | Question | Decision |
| --- | --- | --- |
| 17 | What packs several tables? | A workbook, beside tables in documents |
| 18 | Which templates? | Six from Atlas, and your own |
| 19 | Does a new table start with examples or empty? | Empty, with examples one click away |
| 20 | Are workbooks part of version one? | Yes |

# Citations

- [One concept](2026-12-17-one-concept.md)
- [RS-43, the Create window](/Research/RS-43-create-dialog-live-sheet/topic.md)
- [Notion, databases as containers of data sources](https://developers.notion.com/docs/upgrade-faqs-2025-09-03)
- [Airtable, linked records across synced bases](https://support.airtable.com/articles/3175509073-Linking-records-across-synced-bases-in-Airtable)
- [Airtable community, deleting template data](https://community.airtable.com/t/template-data-deletion/34397)
