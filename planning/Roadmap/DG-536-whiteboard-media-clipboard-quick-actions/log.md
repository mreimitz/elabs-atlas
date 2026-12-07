# Whiteboard images, clipboard and quick actions Update Log

## 2026-12-07

* **Product call (Whiteboards product owner)**: The tablet has no bottom dock; DG-534 keeps the tools in the bar with 44 px targets, so Image and Paste go there.

## 2026-12-05

* **Hardening**: Recorded that the media pipeline is tied to documents (`media-services.mjs` `requireKind`, staging rule in `asset-services.mjs`) and added a first milestone to let a board own media; recorded that no link-import screen exists in the browser and that link previews stay an owner exclusion while image import by link is the existing media facade. Corrected the quick-menu entries to the mock, added the interaction specification with exact failure wording, MCP detail and an executable acceptance table. `depends_on` unchanged (DG-534).
* **Planning**: Added scope, dependencies, interfaces, ownership, decisions, pass/fail acceptance, visual states and gate from RS-40 and the owner's Whiteboard decisions; see the [delivery plan](/Roadmap/plans/2026-12-05-whiteboards-plan.md).

## 2026-12-04

* **Initialization**: Created roadmap item [item.md](item.md).
