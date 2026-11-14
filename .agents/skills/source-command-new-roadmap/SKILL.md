---
name: "source-command-new-roadmap"
description: "Transactionally create a conformant DG roadmap item and synchronize the master plan."
---

# source-command-new-roadmap

Use this skill when the user asks to run the migrated source command `new-roadmap`.

## Command Template

Create a new roadmap item.

Clarify the title, goal, why it matters, milestones, and related `RS-NN` tags. Then invoke:

```text
python3 .Codex/okf/okf.py new-roadmap \
  --title "<title>" \
  --goal "<goal>" \
  --why-it-matters "<reason>" \
  --milestone "<first milestone>" \
  --research "RS-NN"
```

Repeat `--milestone` and `--research` as needed. Do not allocate tags or edit the master roadmap
manually. Confirm the generated tag, path, and validation result.
