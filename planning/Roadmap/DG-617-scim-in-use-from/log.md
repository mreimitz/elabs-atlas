# SCIM in use from the first successful SCIM write, not the first token Update Log

## 2026-12-19

* **Initialization**: Created roadmap item [item.md](item.md).
* **Origin (lead decision 2026-12-19)**: DG-400 S4's walk showed that creating the first provisioning token signs out at once the platform administrator who signed in through single sign-on and created it (`directory-check` outcome `lost`, then 401). It follows the S3 contract. Lead decision 2026-12-19, option C: S4 keeps the S3 rule, warns in the create dialog and holds the sign-in screen until the secret's dialog closes; this item moves "in use" to the first successful SCIM write. Priority P1.
