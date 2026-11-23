# Bound the remaining stored-YAML readers Update Log

## 2026-11-23

* **Deliverables merged on wp/DG-441 (all opus reviewer PASS, round 1)**: the story readers hold front matter, the envelope, id writing and template manifests to the YAML write bounds before parsing (front matter past one is L-001, also at save); the revision digest, component reads and catalog links (422), catalog entry text, block definitions (on save and read), product text (not editable), project text (422) and the design folds check before parsing; approving a proposal whose submitted text is past a bound is 422 before anything is read or written, also when stale (lead decision). Contract, threat model and story envelope updated. About 30 further stored-text readers and the other publish paths go to DG-443. Gate on the final squash: see the READY entry.

* **Started (branch wp/DG-441, base 539fb121)**: Four bounded deliverables run in parallel on disjoint files: the story readers (story-source, story-envelope, story-ids, story-template), the stored-text readers in two halves (revision-digest, component-services, catalog-entry-text, block-kinds; product-text, project-text, design-fold), and the approval refusal in the review services. No active branch or worktree touches these files (checked 2026-11-23). The lead removed the stale Buffer claims in the document export actions and the browser front-matter reader (safe-yaml uses TextEncoder).

* **Initialization**: Created roadmap item [item.md](item.md).
* **Completion**: Marked done, moved to Roadmap/completed/, documented in DC-08. 0 milestone(s) ticked. (task board waived)
