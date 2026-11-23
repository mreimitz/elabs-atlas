# Bound the stored-YAML readers DG-441 left

## Concepts

* [Bound the stored-YAML readers DG-441 left](item.md) - Every remaining server read of stored YAML checks the YAML write bounds of its kind before any parser runs, not only the safeYaml read budget, so no stored text past a bound is parsed on any path.
