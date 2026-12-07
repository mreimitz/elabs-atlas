# Whiteboard images, clipboard and quick actions Update Log

## 2026-12-07

* **First part ready to land**: Lands in one commit with the first part of DG-537; its log holds the test results. Open: Paste as stickies, import from an image link in the browser, crop, and a higher total for the images of one board.
* **Known limit**: An upload checks the right to write the board, not who holds its edit lock. When the lock passes to someone else while an upload runs, the picture can be stored in the board's Media without appearing on the board.
* **Release scope (owner)**: rc.5 needs image file drop and paste with a retry that never doubles an image, and images over MCP. Paste as stickies, import from an image link and crop follow later; the item stays open for them.
* **Limits (product call)**: One image is at most 12 MB, and all images of a board with its text are at most 12 MB, the server's existing limit for one document. M15 asks for 50 images, so the total needs a follow-up; raising it also changes documents. The message says "12 MB" as fixed text while the server's limit is a setting with that default.
* **Sizes (product call)**: The browser places an image at its natural size, capped at 480×360 and never enlarged. Over MCP an image placed at a point is 480×360, because no pixel size is stored; the caller may give a box instead.
* **MCP (product call)**: Upload by `url` uses the documents' guarded fetch. Uploading the same bytes again stores nothing new. A refused total keeps the code `policy-unavailable` with `capacity-exceeded` as its cause.
* **Deleted picture during a save (product call)**: The save is refused with 412, for whiteboards and for documents. Not covered: sending the same save again when no earlier revision links the picture.
* **Controls (product call)**: The tool row gets no Image button for now; the quick menu has "Image from file…".
* **Correction**: M14's assertion is in `managed-mcp-comment-proposal-access.test.mjs`, not in `managed-contract.test.mjs`.
* **Product call (Whiteboards product owner)**: The tablet has no bottom dock; DG-534 keeps the tools in the bar with 44 px targets, so Image and Paste go there.

## 2026-12-05

* **Hardening**: Recorded that the media pipeline is tied to documents (`media-services.mjs` `requireKind`, staging rule in `asset-services.mjs`) and added a first milestone to let a board own media; recorded that no link-import screen exists in the browser and that link previews stay an owner exclusion while image import by link is the existing media facade. Corrected the quick-menu entries to the mock, added the interaction specification with exact failure wording, MCP detail and an executable acceptance table. `depends_on` unchanged (DG-534).
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
