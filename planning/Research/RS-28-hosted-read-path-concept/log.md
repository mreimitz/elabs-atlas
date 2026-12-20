# Hosted read path: authorization, read budgets, freshness and page loading, validated against best practice Update Log

## 2026-11-09

* **Scheduling against the story track**: The story track (branch wp/story, 1195 commits ahead of main on 2026-11-09) changes the same read files stage 1 rewrites. Owner decision 2026-11-09: stage 0 ([DG-336](../../Roadmap/completed/DG-336-hosted-read-cost-counters/item.md)) starts now; stages 1 to 3 ([DG-337](../../Roadmap/completed/DG-337-hosted-reads-access-once-per-request/item.md) onward) start only once the story track has landed on main.

## 2026-11-08

* **Initialization**: Created research topic [topic.md](topic.md).
* **Concept, evidence and builder check**: Wrote the [concept output](outputs/2026-11-08-hosted-read-path-concept.md), the [measurement note](notes/2026-11-08-measurements-and-code-map.md) and the [external references](sources/2026-11-08-external-references.md). A fresh builder check returned three questions (event types the stream needs, the 304 precondition for document reads, ordering against DG-332 and DG-113); all settled as author's calls in the output's section 8. The option choice (A, B or C) goes to the owner.
* **Owner decision**: Option C (full rethink, staged: measure, server reads, freshness and pages, then events for the rest) chosen by the owner on 2026-11-08. Nothing is built until the stages exist as roadmap items.
* **Roadmap items**: The four stages became [DG-336](../../Roadmap/completed/DG-336-hosted-read-cost-counters/item.md), [DG-337](../../Roadmap/completed/DG-337-hosted-reads-access-once-per-request/item.md), [DG-338](../../Roadmap/completed/DG-338-hosted-freshness-and-page-loading/item.md) and [DG-339](../../Roadmap/completed/DG-339-hosted-events-and-safety-nets/item.md), each depending on the previous one; DG-62's facts-loader batching moved into DG-337.
