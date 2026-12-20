# SCIM failed-authentication limiter Update Log

## 2026-12-20

* **Milestone 3 met**: the DB suite managed-scim passed on the DG-617 tree, which holds this item's change (2a053b9d78) unchanged: managed-scim 20 of 20, managed-better-auth 22 of 22, managed-identity passed, under 1 min, 2026-12-20 on the DG-617 tree rebased onto main fb501e216, the code that landed as ddda0dcc6 (evidence .local/evidence/DG-617/db-scim-identity.log in that worktree); managed-scim also passed in the night --db all on e31b44365e. The unit fail-without-fix proof is in the 2026-12-19 entry (26 pass, 1 fail with the peer check disabled; 27 pass restored). The proxy caveat stays with DG-456's trusted-proxy decision.
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 1 milestone(s) ticked. (task board waived)

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
* **Origin (lead decision 2026-12-19)**: found at DG-400's retirement. The threat model of 2026-12-01 named a failed-authentication limiter (an injectable key, by default the TCP peer, per replica) that was never built and is not in the contract. Missing or malformed bearers are already refused before any lookup; a well-formed wrong token costs one hash and one indexed lookup and is not limited. P2; mcp n/a (SCIM is excluded). The shared bucket behind a proxy waits on the trusted-proxy decision already listed in DG-456.
* **Built (wp/DG-621; no migration; API and MCP contracts unchanged)**: the SCIM adapter refuses a peer with 20 failed token checks (a well-formed secret that is unknown, revoked or expired) in any sliding minute with 429, `Retry-After` and the SCIM error body, after the bearer-shape check and before any lookup, its valid token included; a missing or malformed bearer is still 401 and not counted; peers are counted apart; at most 10000 peers are remembered per replica, oldest forgotten first. The key is the TCP peer address (`scimPeerKey`, never a forwarded header), injectable through `createScimMount({ peerKey })`. Numbers are a lead recommendation, pending owner (`SCIM_FAILED_AUTH_LIMIT`). Contract SCIM Limits line and the threat model's flooding row updated.
  * Checks (unit, one file at a time): managed-scim-adapter (27, three new), managed-better-auth-scim, managed-scim-admission, managed-scim-deactivation, dev-sso-fake, managed-boundary, managed-packaging, managed-revocation-window; ESLint, Prettier, words, planning check. No DB run (orchestrator: nothing heavy tonight), so milestone 3 stays open until `node scripts/test-managed-db.mjs --suite managed-scim` passes.
  * Fail-without-fix: with the adapter's peer check disabled, or with the failure not recorded, the new adapter test fails (26 pass, 1 fail); restored, 27 pass.
  * Gap: behind a proxy every client shares the proxy's bucket, so a guesser can hold back the identity provider's requests for a minute at a time; the trusted-proxy decision is in DG-456.
