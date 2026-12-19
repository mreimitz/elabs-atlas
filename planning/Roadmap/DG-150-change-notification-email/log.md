# Change notification email, daily digest and inbox fan-out limit Update Log

## 2026-12-19

* **S1 built (inbox after commit, capped)**: an approval or trash of a part now writes one row of the new queue table `part_change_notices` (migration built as 158, the number after main's, renumbered at landing if main moves) inside its transaction; the inbox entries are written right after the commit in a transaction of their own that deletes the row, for at most 200 people per change (`NOTIFICATION_RECIPIENT_CAP`, reused), with one `notification-fanout-truncated` log line when more people use the part. A row whose drain did not run is drained by the new daily job `part-change-drain`; a second drain writes nothing. Behaviour change: recipients are counted at drain time, so a using document trashed in the same folder trash gets no entry. Evidence: `node scripts/test-managed-db.mjs --suite managed-part-change-notices` (250 owners: 1 queue row and 0 entries after the commit, 200 after the drain, the leftover trash row drained by the daily job's call).
* **Plan approved (lead decision under the owner's repo delegation)**: three slices, each landed on its own: S1 inbox after commit with the cap, S2 email per change and the daily digest, S3 the setting in Settings › Personal › Notifications.
* **Decision: one three-way choice**: the email setting is one choice, off, each change or once a day, off by default. This deviates from the research's two-switch wording (RS-10 D23 to D25): with both switches on a person would get each change twice.
* **Decision: counts only**: an email carries counts and a link to the inbox, never a part or document name. Titles may come later behind a read-time check of each entry; that follow-up has no roadmap number yet and is named here only.
* **Decision: system sender only**: change mail goes out only through the system mail sender; without one no change mail is sent and the setting reports email as unavailable.
* **Decision: cap 200 recipients per event**, reusing `NOTIFICATION_RECIPIENT_CAP`.
* **Decision: MCP in this item**: the inbox settings tool gains the email choice in S2; the `mcp:` field is now `in-item`.

## 2026-10-16

* **Initialization**: Created roadmap item [item.md](item.md).
