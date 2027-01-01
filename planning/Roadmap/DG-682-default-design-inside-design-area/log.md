# Default design stays inside the Design area Update Log

## 2027-01-01

* **Initialization**: Created roadmap item [item.md](item.md).
* **Finding**: on 2027-01-01 the last assertion of `hosted-design-defaults` (branch `wp/default-design-restore`, e68d29a02) failed on a real database: a default design deleted, moved out of the Design area with its folder and restored there was the default again. Everything before that assertion passed.
* **Decision** (supervisor): a default counts only while its design is live and inside the Design area, else the newest earlier default inside it. Nothing in `design_defaults` is rewritten.
