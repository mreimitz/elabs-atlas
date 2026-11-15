---
type: "Roadmap Item"
title: "Crosscut bar spans all content beside a support zone"
description: "A zone written layoutRole: crosscut spans its parent's whole content along the flow at every detail level, also when a sibling layoutRole: support zone sits in the same parent, and its lifted flows count content that a support tier wraps."
tags: ["roadmap", "DG-266"]
timestamp: "2026-10-27T03:05:22Z"
status: "done"
---

# Crosscut bar spans all content beside a support zone

## Goal

A zone written layoutRole: crosscut spans its parent's whole content along the flow at every detail level, also when a sibling layoutRole: support zone sits in the same parent, and its lifted flows count content that a support tier wraps.

## Why it matters

Found closing DG-234 (2026-10-27): at Faithful, beside a support zone, the bar starts at the second service, because the bar's content list holds the support tier's layout-only group instead of the authored children. A visible drawing bug in a feature that ships in this release; the supervisor ruled it holds the release.

## Milestones

- [x] The bar's content is authored ids only; a unit test with a sibling support zone at Faithful fails without the fix
- [x] Walk evidence: the detail-level support diagram's crosscut bar spans API to Store at Faithful

## Linked research

- [RS-19](/Research/RS-19-editorial-layout-archetypes-for/topic.md)
