# Start a design system from DESIGN.md, PowerPoint or PDF Update Log

## 2026-12-20

* **Progress**: started stacked on DG-608 (wp/DG-608 fad1a8ae0, which holds DG-607 and DG-611), orchestrator's go of 2026-12-20; owner decision 2026-12-06 allows stacked dependents. Contract numbers are placeholders (tool contract 5.999.0, API contract 1.999.0); real numbers are set at landing.
* **Decision**: how an import becomes a design system, lead decision 2026-12-20. An import starts a design system exactly as "Empty, from Base" does (the same start, in a folder or as a draft of an official one, the same name checks and refusals), with the imported values written into its texts. Nothing else is created on import. The imported file is not stored; only the texts and the pictures taken from it are.
* **Decision**: where the "check this" marks live, lead decision 2026-12-20. They are a list in the design system's own text (the package YAML), one entry per extracted value, naming the part, the value and where in the file it was found. The server refuses to propose or publish a system while the list has an entry, in the one review step both paths share, so a folder system that publishes without review still cannot publish an unchecked value. An entry is removed only by the person confirming it (a confirm request for people who may edit the system); an ordinary text save may neither add nor drop entries, through the app or MCP. Option B, a separate table, was not taken: it needs a migration and a second source of truth beside the YAML that already travels with the draft.
* **Decision**: which imports carry marks, lead decision 2026-12-20, from owner decision 2 of 2026-12-19. DESIGN.md maps directly to roles and carries no marks; what it cannot read is listed in the import report. Every value taken from a PowerPoint or a PDF carries a mark. A PDF is read through the convert service (DG-388); where that service is not set up, a PDF import is refused with its existing reason.
* **Decision**: MCP, lead decision 2026-12-20. The design tool gains an import verb (DESIGN.md text, or a PowerPoint or PDF file) with the same start, rules and marks, and its read answers the open marks. Confirming a mark stays a person's act in the app and is recorded as an MCP exclusion in the contract (owner decision 2026-12-05: an assistant stops at a proposal and a preview).

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
