---
type: "Research Output"
title: "Whiteboard deployed-build run sheet"
description: "The rerun of the Whiteboard journey, its MCP twin, live and approved routes and the render-backed outputs on the deployed release, with real accounts, for launch rows G5 to G8."
tags: ["research", "output", "RS-40"]
timestamp: "2026-12-20T09:52:04Z"
status: "review"
---

# Whiteboard deployed-build run sheet

Launch rows G5 to G8 are proven locally by the walk and the database suites on the integrated
build. This sheet repeats them once on the deployed release, where the walk cannot run: the
deployment has no test sign-in, and the walk's `--origin` mode suspends people and changes
roles, which is only allowed on a development database. A person does the rerun by hand with
real accounts.

## Who and what

- **Runner:** the owner, or an administrator the owner names.
- **Deployment:** the release that ships whiteboards. Use a test folder on it, never a folder
  real users work in.
- **Accounts:** three real accounts.
  - **Author:** can edit the test folder.
  - **Reader:** can read the test folder, but not the restricted source folder.
  - **Second reader:** can read both folders.
- **Restricted source:** one small document in a folder only the Author and the second reader can
  read. Its title holds a word that appears nowhere else, for example `Quartzline`. That word must
  never reach the Reader.
- **Keys:** a personal API key for the Author and one for the Reader, each with the Whiteboards
  group allowed.
- **Render service:** check that the deployment's render service is on. If it is off, thumbnails
  and PDFs cannot be checked: stop and record that.

## G5: the journey in the browser

As the Author:

1. Create a board in the test folder.
2. Add three stickies, a shape and a connector.
3. Place a diagram, a document, an image and the restricted source.
4. Put four objects in a grid layout.
5. Add three walkthrough steps.
6. Embed one frame of the board in a new Document.
7. Add the board to a new Story.
8. Copy a review link and add a comment on the board.
9. Export the board as a PDF.

Then open each stop as the Reader and as the second reader:

| Stop | Reader sees | Second reader sees |
| --- | --- | --- |
| Board editor or reader | a placeholder in place of the restricted source, with no name | the source |
| Document with the frame | the same placeholder | the source |
| Story scene | the same placeholder | the source |
| Review link | the comment, and the same placeholder | the comment and the source |
| Board PDF | placeholders only, for everyone, by design; no restricted word | the same |

Pass: every cell as written, and `Quartzline` absent from everything the Reader sees.

## G6: the same journey over MCP

Use an MCP client signed in with the Author's key. Repeat steps 1 to 8 as tool calls with the
Whiteboards group allowed, on a second board. Compare it with the browser's board:

- the same object counts by type, the same steps and the same embed scope;
- one new revision per saving call.

With the Reader's key:

- reading the board shows the placeholder;
- an edit call is refused.

Pass: equal counts and scopes, the Reader's write refused, and no restricted word in any
answer to the Reader's key.

## G7: live and approved

1. Approve the Document and the Story.
2. As the Author, change the placed diagram and save it without approving the change.

| Route | Reader | Second reader |
| --- | --- | --- |
| Live | the placeholder or the new revision, as their access allows | the new revision |
| Approved | the approved revision | the approved revision |

## G8: render-backed outputs

As the Reader, fetch:

- the board's card thumbnail in the folder view;
- the Story's thumbnail and its PDF;
- the Document's thumbnail;
- the board export (PNG of a frame, and the PDF).

Pass: no text and no pixels of the restricted source, with placeholders where it would be.
Search each PDF for `Quartzline`, and look at each image.

## Result sheet

| Row | Pass or fail | Note (what differed, with a screenshot name) |
| --- | --- | --- |
| G5 browser journey | | |
| G6 MCP journey | | |
| G7 live and approved | | |
| G8 thumbnails, Story PDF, board export | | |
| Deployment release name and date | | |

Every failed row becomes a fix in the item it belongs to, with a test that fails without the
fix. The row is then run again. When done, remove the test folder's content.

# Citations

- [Whiteboard launch acceptance item, rows G5 to G8](/Roadmap/completed/DG-544-whiteboard-launch-acceptance/item.md).
- [Render service in the deployment](/Roadmap/completed/DG-382-render-service-in-deployment/item.md).
- [Atlas Whiteboard MCP concept](2026-12-05-whiteboard-mcp.md).
- [Atlas testing workflow, running walk steps against a running server](../../../../docs/testing.md).
