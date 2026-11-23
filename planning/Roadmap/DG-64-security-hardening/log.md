# DG-64 log

## 2026-11-23

* **Built, sent READY (branch wp/DG-64-land, squash of wp/DG-64 on main 7be5002a)**: Nine deliverables, each reviewed by an opus reviewer: HSTS and a JSON depth limit on the API and `/mcp`; hostile SVG upload refusals; YAML resource bounds at every write entry (a comment is held only by the size limit); a route conformance test over every protected route; export and import jobs that recheck access after drawing, pinned to the drawn revision; audit-failure rollback DB suites; the threat model with a disposition per finding (`docs/managed-threat-model.md`). `pnpm gate` green on f26f17d6 (599 s) and 8 DB suites green there. The item stays active: the browser CSP/XSS/CSRF walk step and the remaining gaps are in DG-440, and the supervisor's proof runs on merged main are still due. Run log: planning/runs/2026-11-23.md.

* **Started (branch wp/DG-64, base 2d282f25)**: Dependencies DG-72, DG-73, DG-75, DG-76 and DG-58 are retired. Assigned by the supervisor session. First step: a read-only evidence map of the existing defences and gaps per threat row, from which the work splits into bounded deliverables; findings that need an owner policy go to the open-decisions log.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-64-security-hardening.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
