---
type: "Research Output"
title: "User tables: several links, formulas and colour"
description: "The three additions decided for version one: several links in one cell, formulas with conditions, dates and text in the charts' language, and colour by condition from the theme."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-18T18:46:52Z"
status: "review"
---

# User tables: several links, formulas and colour

Decision 12 put these into version one. This paper says how they work. All three are built in the prototype.

## 1. Several links in one cell

- A connected column gets the switch **"Several in one cell"**. The picker then stays open and ticks every chosen row.
- Values shown from there become **lists**: "1,450, 1,100". A calculation adds them up with `sum()`, or takes `max()`, `min()`, `count()`.
- "Add up" in the other table counts a row once for each link, so the totals of all suppliers can exceed the total of the list. The column says so.
- Typing or pasting "Alder & Co; Delta Works" connects both.
- Storage: the cell holds a list of row ids, each with its text as typed. Search, rights and publishing treat each link like a single one.

## 2. Formulas

**One language in Atlas.** Charts already have formulas ([chart format](../../../../docs/chart-format.md), "Computed columns"). Tables use the same numbers, operators, `round`, `abs`, `min`, `max`, `sum`, `average`, and add:

| Kind | Written as |
| --- | --- |
| Conditions | `if(...)`, `and(...)`, `or(...)`, `not(...)`, `= <> < > <= >=`, `blank(...)` |
| Dates | `today()`, `days(from, to)`, `add_days(date, n)`, `year(...)`, `month(...)` |
| Text | `&` to put text together, `upper`, `lower`, `left`, `contains` |
| Lists | `sum`, `count`, `min`, `max`, `average` over several links |

- People write **column names**, as in "Days × Risk". Atlas stores ids, so renaming a column never breaks a formula.
- The result can be a number, text, date or yes and no; Atlas sees which.
- An empty cell gives an empty result; a division by 0 too. A formula that cannot be read cannot be saved; the card says "Not complete yet" and shows the first row's result while typing.
- **Left out on purpose:** the charts' `running()`, `previous()` and `first()`. A table has no fixed row order; they belong to a view or a chart.
- Formulas never run code and never reach outside the table, except through its connections.

## 3. Colour by condition

- **"Colour rows that need it"**: up to five rules, each "When [column] [condition] [value], colour [the row / the cell] [meaning]". The first rule that matches counts.
- Four meanings, not colours: Needs attention, Watch, Good, Note. The theme decides how they look, in light and dark, so a brand cannot break them.
- Dates offer "today" and "in 7 days".
- Rules belong to the table: everyone sees the same colours in every view, in a document, in the interactive page and in the PDF.
- Colour is never the only sign: a rule can also be a view filter, and the interactive page names the rule.

## 4. Built and checked

Four steps in Chromium: a text result from a condition, days between dates, text put together, a formula that cannot be read is refused, several suppliers in one cell with a list of day rates and their sum, counting in the other table, overdue rows coloured and the colour in the download.

## 5. Not yet

Speed with several links over large tables (not measured), formulas across tables other than through connections (decided out of version one), and screen reader wording for coloured rows.

## 6. Decisions for the owner

| # | Question | Decision |
| --- | --- | --- |
| 34 | Formula language | Decided 2026-12-18, then revised the same day: Excel syntax and functions, one language and engine for all Atlas assets ([DG-596](/Roadmap/completed/DG-596-formula-language/item.md)) |
| 35 | Row-order functions in tables | Decided 2026-12-18: Not in tables |
| 36 | Colours | Decided 2026-12-18: Four meanings from the theme plus a palette of the theme's chart colours; no free colours |

# Citations

- [Chart format](../../../../docs/chart-format.md)
- [One concept](2026-12-17-one-concept.md), decision 12
