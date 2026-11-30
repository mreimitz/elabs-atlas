# DG-64 log

## 2026-11-30

* **Milestone added (moved from DG-78)**: the narrower deployer role, replacing Contributor on the resource group (`infra/azure/main.bicep:469`) with a custom role limited to the app, its revisions and traffic, the jobs, the environment join and the identity assignment. Lead decision 2026-11-30 (supervisor session): workflow privileges are this item's step 5, and a wrong action list breaks the next `/release`, so it needs a live proof (DG-456).

## 2026-11-24

* **Remaining-work check (base f7f366f4)**: Every acceptance line has local evidence: direct cross-boundary requests (route conformance test, DB suites), hostile Markdown, SVG and YAML (the D2/D3 corpora, DG-440, DG-441, DG-443), permission changes during export and import jobs (D5, DG-440 record transaction), no keyless `/mcp` (conformance test, DB suite `managed-mcp`), and a disposition per finding in `docs/managed-threat-model.md`. The browser CSP/XSS/CSRF step shipped in DG-440 (`securityHeadersWalk`); the threat model now cites it on the CSRF and script-injection rows, and its "Not verified here" line no longer says no browser check exists. What is left is not local work: ingress limits in front of `/mcp` and every check against a deployed environment (gate G-AZURE), log sink and retention (gate G-OPS), pinning the release workflow's actions by SHA (workflows disabled by the owner since 2026-11-06), and the owner's open decisions of 2026-11-23 (HSTS subdomain scope, icon allowlist, media cache lifetime, `/api/version` contents, prompt-injection stance under G-HOSTED-MCP). These belong with pilot acceptance (DG-123), which the project rules name but which has no item in this bundle. The item stays active until the supervisor's proof runs on merged main are green; then it can retire with those steps moved.

## 2026-11-23

* **Built, sent READY (branch wp/DG-64-land, squash of wp/DG-64 on main 7be5002a)**: Nine deliverables, each reviewed by an opus reviewer: HSTS and a JSON depth limit on the API and `/mcp`; hostile SVG upload refusals; YAML resource bounds at every write entry (a comment is held only by the size limit); a route conformance test over every protected route; export and import jobs that recheck access after drawing, pinned to the drawn revision; audit-failure rollback DB suites; the threat model with a disposition per finding (`docs/managed-threat-model.md`). `pnpm gate` green on f26f17d6 (599 s) and 8 DB suites green there. The item stays active: the browser CSP/XSS/CSRF walk step and the remaining gaps are in DG-440, and the supervisor's proof runs on merged main are still due. Run log: planning/runs/2026-11-23.md.

* **Started (branch wp/DG-64, base 2d282f25)**: Dependencies DG-72, DG-73, DG-75, DG-76 and DG-58 are retired. Assigned by the supervisor session. First step: a read-only evidence map of the existing defences and gaps per threat row, from which the work splits into bounded deliverables; findings that need an owner policy go to the open-decisions log.

## 2026-10-03

* **Migration**: Moved from `roadmap/DG-64-security-hardening.md` into the OKF planning bundle. The body is unchanged apart from rewritten relative links; the original metadata is preserved at the end of the item.
