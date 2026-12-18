---
type: "Research Output"
title: "User tables: forms and polls as a door to a table"
description: "How a form or poll is published while the table or workbook behind it stays closed: two separate lists of people, who writes the row, what a form may give away, and what happens to answers later."
tags: ["research", "output", "RS-45"]
timestamp: "2026-12-17T23:30:00Z"
status: "review"
---

# User tables: forms and polls as a door to a table

The owner asked on 2026-12-17 whether a form can be published so that only the form is open to those who may see it, while the workbook stays with its owner and the people the owner lets in. The earlier concept did not allow it: the table went along with the form. This paper changes that. Everything described as "built" exists in the prototype only.

## 1. The rule

**A form is a door to a table, not a part of it.**

1. The form is an asset with its own address, its own people and its own review.
2. The table, or the workbook it lies in, stays where it is, with its own people.
3. Atlas writes the answer into the table on behalf of the form. The person who answers has no right to the table before, during or after.
4. An answer was given to certain readers. Rows with answers never go to Public. Totals may.

A poll is a form with one question that shows the totals afterwards. There is no second mechanism.

## 2. Who can do what

| | May fill in the form | Let into the table | Owner of the table |
| --- | --- | --- | --- |
| See the questions | Yes | Only if also invited to the form | Yes |
| See and change the own answer | Yes, until the form closes | Yes | Yes |
| See totals | If the form shows them, after answering | Yes | Yes |
| See other answers | No | Yes | Yes |
| Find the table in folders, search, lookups, history, export, assistants | No | Yes | Yes |
| Change questions, close the form, let people in | No | No | Yes |

## 3. Publishing a form

One window, "Publish form", answers four things:

- **Who can fill it in:** everyone signed in (goes to Public, after a review) or chosen people (they find it under "Shared with me", at once, without a review).
- **What it gives away:** a question that offers names from another private table is asked about, and nothing is preselected. Either the names as of today go along, only the names, or people type the name and Atlas connects what it recognizes.
- **What people see afterwards:** their own answer, or their own answer and the totals.
- **One answer per person,** or several.

The window says in one line that the table stays and who reads the answers. The form tells the same to the person who answers, before they send.

**The published form is a fixed version.** Changing the questions in the table does not change it. "Publish changes" sends the new version through the same way. A renamed choice carries through, a deleted column takes its question out.

## 4. Afterwards

- **An answer is an ordinary row.** Views, charts, totals and connections work with it. The opened row says who sent it and when.
- **Columns nobody was asked** stay for the owner. "Status" starts with its first choice.
- **Closing** keeps everything and lets people still read their own answer. **Taking the form back** removes the form; the answers stay in the table.
- **Publishing the table** is refused as long as it holds such answers, also when the answer arrives while a request waits. Atlas says how many there are and that totals can go. Their rows never enter a fixed copy of another table either.
- **Letting someone into the table** shows them the answers. Therefore the form says "Bea Novak, and people she lets in", from the first day.
- If a table is already public, the form says before sending that everyone who can open the table reads the answer there.

## 5. Letting people into a table or a workbook

A new button, "Who can open it": no access, can see it, can change rows. For a workbook it applies to all its tables. Being let in opens no other table: a column that comes from a table this person cannot open is left out, the owner reads which ones, and only names already in use can be chosen.

## 6. What this changes in the concept

| Earlier ([one concept](2026-12-17-one-concept.md), section 5) | Now |
| --- | --- |
| A poll or form in a published document is live and takes its table along | The form goes with the document; its table stays. Lists still go along |
| A published form starts empty, earlier answers are put aside | Not needed: the table does not move |
| "Respond" is a right on the table | It is a right on the form. The table knows nothing of the people who answer |

Numbers from a closed table in a public document follow the existing rule: a chart as it is today, after one question.

## 7. Backend, as a sketch for the contract

- **Form:** an asset with revisions and publication like any other. It stores the questions, the fixed names and the id of its table.
- **Answer:** one action, `form.answer`, decided by the rights on the form. It runs in one transaction with a narrow insert: only the columns in the published version, only a new row or the person's own row. It returns the person's own answer, never the table.
- **No read path:** every way to read a row, search and assistants included, asks for rights on the table. The answer action adds none.
- **Row:** carries form, person, time and version of the form. "One per person" is a unique key on form and person, so two clicks at once cannot create two answers.
- **Totals for people who answered** are calculated by the server and returned as numbers.
- **Assistants:** describe a form, send an answer, read the own answer, with the rights of the person. The owner's assistant reads the table as before.
- **Load:** 500 answers from 20 people at once were measured for plain inserts (study 2). The same with the rights decision of a form is not measured.

## 8. Limits

- Only people who are signed in can answer. A form for people outside the organization is not possible with Atlas's rules today.
- **Names.** Every answer carries a name. Atlas can hide it from the owner but must know it to allow one answer each, so it may say "names are not shown", never "anonymous". With few answers, totals show who said what; hidden names therefore show totals only from five answers on or after closing.
- One form writes into one table.

## 9. Checked, and not

**Built and checked:** twelve steps in Chromium, among them that the table stays closed to the person who answers, that only names go out, that an answer arriving during a request stops the publication, and that a shared workbook hides what comes from a private list. Looked at in the light and dark themes and on a phone.

**Not built:** hidden names, a closing date, a form inside the text of a document, a person who answers for someone else, and everything that needs a server. The separation in the prototype is shown, not proven: one page holds all data. The proof belongs to the server.

## 10. Decisions

Taken by the owner on 2026-12-17, each as recommended.

| # | Question | Decision |
| --- | --- | --- |
| 21 | Publish the form alone | Yes, the owner's request |
| 22 | May rows with answers go to Public later? | Never, only totals |
| 23 | Do forms get their own place in the Create window? | Yes, as the seventh type |
| 24 | Can names of those who answer be hidden? | Yes, chosen before publishing; names are shown by default |
| 25 | Are forms and polls part of version one? | Yes |

# Citations

- [One concept](2026-12-17-one-concept.md)
- [Create window, templates and workbooks](2026-12-17-create-templates-workbooks.md)
- [Governance](../notes/2026-12-17-study-3-governance.md)
- [Scale, consistency and operations](../notes/2026-12-17-study-2-scale.md)
