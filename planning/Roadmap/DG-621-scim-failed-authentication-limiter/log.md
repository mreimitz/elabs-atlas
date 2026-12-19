# SCIM failed-authentication limiter Update Log

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
* **Origin (lead decision 2026-12-19)**: found at DG-400's retirement. The threat model of 2026-12-01 named a failed-authentication limiter (an injectable key, by default the TCP peer, per replica) that was never built and is not in the contract. Missing or malformed bearers are already refused before any lookup; a well-formed wrong token costs one hash and one indexed lookup and is not limited. P2; mcp n/a (SCIM is excluded). The shared bucket behind a proxy waits on the trusted-proxy decision already listed in DG-456.
