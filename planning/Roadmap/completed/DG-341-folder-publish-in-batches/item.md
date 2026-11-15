---
type: "Roadmap Item"
title: "Publish big folders to Public in batches"
description: "A person can publish a Personal folder of any size to Public with one click. Atlas splits a folder publication that exceeds one transaction's budget into ordered batches, each committed in its own transaction; finished batches stay published, and Publish again resumes from the first unfinished batch. The 50-document and 25-folder caps of the DG-181 folder publication no longer refuse a folder."
tags: ["roadmap", "DG-341"]
timestamp: "2026-11-10T20:48:14Z"
status: "done"
---

# Publish big folders to Public in batches

## Goal

A person can publish a Personal folder of any size to Public with one click. Atlas splits a folder publication that exceeds one transaction's budget into ordered batches, each committed in its own transaction; finished batches stay published, and Publish again resumes from the first unfinished batch. The 50-document and 25-folder caps of the DG-181 folder publication no longer refuse a folder.

## Why it matters

Owner decision 2026-11-10: the owner could not publish a real customer project folder (over 50 documents) to Public. The cap was a builder-chosen safety limit in DG-181 to keep one all-or-nothing transaction from timing out on the production database (about 2.2 ms per statement, many statements per document), never an owner decision. Splitting the folder into numbered subfolders by hand defeats the point of publishing the folder as one unit.

## Milestones

- [x] Design recorded: batch size and ordering (dependency order, folders before documents), how cross-batch ws/ references resolve to pre-allocated Public ids, what a partly published folder shows in Public and in the dialog, and how request/approve works for a batched publication; compared against raising the cap after DG-336 measurements
- [x] Server: folder publication preview and approve run in ordered batches, each its own transaction within the DG-336 per-request statement ceiling; a failed batch leaves earlier batches published and the publication resumable; the 50/25 caps no longer refuse; DB suite covers a folder above the old caps, a mid-run failure and a resume
- [x] UI: the Publish folder dialog shows batch progress, a partial failure and a Publish again that resumes; no 'more than 50 documents' blocker; hosted browser walk publishes a folder above the old caps
- [x] Moved to DG-123 (pilot acceptance) on 2026-11-10. Live: the owner's real customer folder (over 50 documents) publishes to Public on production (moves to DG-123 pilot acceptance if only the owner can do it)

## Linked research

- [RS-28](/Research/RS-28-hosted-read-path-concept/topic.md)
