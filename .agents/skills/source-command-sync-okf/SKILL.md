---
name: "source-command-sync-okf"
description: "Regenerate managed indexes and the master roadmap, then validate the bundle."
---

# source-command-sync-okf

Use this skill when the user asks to run the migrated source command `sync-okf`.

## Command Template

# Synchronize OKF

Run:

```text
python3 .Codex/okf/okf.py sync-indexes
```

Review the changed-file count and report both validation layers.
