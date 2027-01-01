# Default design stays inside the Design area Update Log

## 2027-01-01

* **Initialization**: Created roadmap item [item.md](item.md).
* **Finding**: on 2027-01-01 the last assertion of `hosted-design-defaults` (branch `wp/default-design-restore`, e68d29a02) failed on a real database: a default design deleted, moved out of the Design area with its folder and restored there was the default again. Everything before that assertion passed.
* **Decision** (supervisor): a default counts only while its design is live and inside the Design area, else the newest earlier default inside it. Nothing in `design_defaults` is rewritten.
* **Finding**: the `managed-design-seed` database suite went red on batch 18. The release seed took the oldest published design of the shipped name from anywhere, so a story design `corporate` that a person published in Public › Templates, or that the starter found there (delivery `existing`), was recorded as the first default although it does not count outside the Design area.
* **Fix**: the seed records a first default only for a design that lies where a default counts, decided in the same statement as the insert. Otherwise the kind is reported `waiting` and a later start tries again. Two database cases, and two fixtures now put the story design where the starter run puts it.
* **Known limit** (supervisor, for the release notes): an installation whose only recorded default of a kind is a design outside the Design area, other than the starter's own story design, has no default of that kind after the upgrade, and a story naming no design is refused when saved until an administrator chooses a default in Design or moves the design there; the server logs `design-default-without-effect` once at start.
* **Note** (review): a design moved into the area whose kind has no `design_defaults` row at all becomes the default at the next start, or at once when an administrator chooses it. A kind that stays `waiting` also has its shipped files looked for at each start, so a shipped document design deleted meanwhile would be added again.
