---
name: "source-command-validate-okf"
description: "Validate official OKF v0.1 and the strict Research Scaffold profile."
---

# source-command-validate-okf

Use this skill when the user asks to run the migrated source command `validate-okf`.

## Command Template

# Validate OKF

Run:

```text
python3 .Codex/okf/okf.py validate
```

Report both conformance layers and every diagnostic. Do not claim success unless both pass.
