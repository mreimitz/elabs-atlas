---
type: "Agent Command"
title: "New Roadmap Item"
description: "Transactionally create a conformant DG roadmap item and synchronize the master plan."
tags: ["agent", "command", "roadmap", "okf"]
timestamp: "2026-07-24T00:00:00Z"
status: "active"
argument-hint: "[short name of the plan or initiative]"
---

Create a new roadmap item.

Clarify the title, goal, why it matters, milestones, related `RS-NN` tags, and the MCP disposition: does this item add or change a hosted capability, and if so does it reach MCP in the same item, in a named follow-up item, or is it excluded by an owner decision with a date? An item that adds no hosted capability says so. Then invoke:

```text
python3 .claude/okf/okf.py new-roadmap \
  --title "<title>" \
  --goal "<goal>" \
  --why-it-matters "<reason>" \
  --milestone "<first milestone>" \
  --research "RS-NN" \
  --mcp "<in-item | follow-up DG-NN | n/a: <reason> | excluded: <reason> (owner YYYY-MM-DD)>"
```

Repeat `--milestone` and `--research` as needed. `--mcp` is required; a follow-up must name an existing item. Do not allocate tags or edit the master roadmap
manually. Confirm the generated tag, path, and validation result.
