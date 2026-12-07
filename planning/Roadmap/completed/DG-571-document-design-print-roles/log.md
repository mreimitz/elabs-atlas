# Document design print roles Update Log

## 2026-12-07

* **Built**: the four print roles for the Basic document design family, in the schema, the shared print CSS, the design editor and the MCP design tools. A design without them gets the same CSS and variables as before.
* **Wording**: W1 said "server PDF". A document's PDF is made by the reader's browser from the same print pages (`docs/managed-platform-contract.md`, "PDF"); the server makes PDFs of stories only. W1 now names the exported PDF.
* **Proof, W1 and W3**: walk step `documentPrintRolesWalk` with `designReviewWalk`, 100 of 100 checks (paged view on desktop and phone, light and dark, and the PDF export); 1260 unit tests in 73 files.
* **Proof, W4**: DB suites `managed-mcp-design-area`, `managed-mcp` and `hosted-design-review`, 65 of 65.
* **Proof, W2**: the same four documents drawn by the commit before and by this one, compared pixel by pixel: the Basic family with and without the native print settings, and the shipped Plain and Whitepaper designs. All 16 PDF pages are identical, and so are 38 of 40 screenshots of the paged view (desktop light and dark; phone light and dark for the first). The other two differ by 2 and 3 faint pixels at the corner of the zoom toolbar that floats over the page, not in the document. The app's bars cover part of some screenshots; the PDF pages show those parts. A Basic design without a manifest cannot exist: a document may name only a published design.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-06. 0 milestone(s) ticked. (task board waived)

## 2026-12-06

* **Initialization**: Created roadmap item [item.md](item.md).
