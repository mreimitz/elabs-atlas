# Hosted UI features that only local mode had Update Log

## 2026-10-10

* **Reader fixes (2026-10-10)**: readers saw no documents in folders they can read (the browser listed only author views); folder listings now merge `listLibrary` (published, readable) and readers open published documents read-only in the same page. A transient library failure is retried once (root cause of an intermittent 500 under load still a hypothesis). Integration `hosted-parity-int` de36064d: hosted e2e **203/203 twice**. Remaining: step 6 (server full-text search).

* **Steps 2 and 4 landed; browser proof (2026-10-10)**: step 2 (e742a36b) shows local mode's Diagrams, Components, Templates and Catalog collection pages over hosted data; local Home golden markup unchanged; sidebar collection rows link to the same pages (c3948150). Step 4 (841b6ba8, 77916a59) promotes a lens to a new hosted marketecture whose tiles pin the source head revision (`ws/<document id>`). Hosted e2e proof `managed-e2e-browser.mjs` on `hosted-parity-int` 7997de34: **154/154 checks passed** (67 screenshots), including the new step-9 parity walk. Remaining: step 6 (server full-text search). Hosted listings load the first 50 documents of up to 100 folders; step 6 should cover large libraries.

* **Step 5 landed (2026-10-10)**: hosted command palette lists hosted documents by title (recents, then loaded listings; group "Documents") and never shows the internal `atlas:managed:` path; editor `ws/` completions and hover in a hosted document offer the components it already pins. Merge 6a7eb5ec plus f9c661ae. Focused tests 9/9; agent `pnpm check` exit 0 (2991 tests, 0 fail). Open: suggesting a component the document does not pin yet needs the browser save to send dependency selections (moved to DG-110). Not verified in a browser.

* **Step 3 landed (2026-10-10)**: Import YAML in the hosted File menu creates a new document, as local mode does: in the open document's folder when it is editable, otherwise Personal; offered when `document.create` is not refused; text byte for byte. Merge 952e918b (one refine round). Focused tests 26/26. Not verified in a browser.

* **Step 1 landed (2026-10-10)**: catalog documentation and open-in-catalog on hosted diagram nodes and protocol chips (gates lifted in `details-card.tsx`, `protocol-chip.tsx`; component-open stays gated for DG-110). Hosted catalog snapshot carries `documentation`. Merge 7c683fff. Focused tests 62/62. Not verified in a browser.

* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 5 milestone(s) ticked. (task board waived)
