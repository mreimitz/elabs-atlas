# Edition compose rollout hardening: a rollout lock, a candidate check without a loopback port, and the edition's own version

## Concepts

* [Edition compose rollout hardening: a rollout lock, a candidate check without a loopback port, and the edition's own version](item.md) - The edition deploy kit's compose rollout refuses a second rollout while one runs, checks the candidate without publishing a port on the host's loopback address, and reports the edition's own version beside the Atlas release in /api/version.
