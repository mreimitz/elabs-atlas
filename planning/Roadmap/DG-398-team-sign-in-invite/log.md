# Team sign-in: invite anyone by email Update Log

## 2026-12-01

* **Deliverable A, rebase onto DG-401 slice B (supervisor numbering)**: the migration is 116 (114 and 115 belong to DG-487 and DG-401 slice B); the contract change keeps its reserved number 1.36.0 while the file's version stays DG-401's 1.41.0.

## 2026-11-30

* **Owner decisions recorded**: password reset is self-service from the system sender only (30-minute single-use links, rate-limited, no administrator reset, no mail to Google or single sign-on people); accepting an invitation verifies the address. Status set to active.
* **Deliverable A built on `wp/DG-398-a`**: the admission setting, migration 116 (the invitation token hash), the invitation accept route, invitation delivery (sent, copy-link, not-sent), password reset and the verification message through the mail port in the Atlas design, and contract 1.36.0. The browser step of acceptance 4 is a later deliverable.
* **Owner decision recorded (password reset sessions)**: a successful reset signs the person out of Atlas in every browser; personal API keys keep working. Built in the engine's reset callback with the forced sign-out's session revocation.

## 2026-11-21

* **Initialization**: Created roadmap item [item.md](item.md).
