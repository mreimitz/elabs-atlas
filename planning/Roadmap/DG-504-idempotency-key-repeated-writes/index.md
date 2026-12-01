# Optional Idempotency-Key on repeated HTTP writes, emails first

## Concepts

* [Optional Idempotency-Key on repeated HTTP writes, emails first](item.md) - Writes that today do their work twice when repeated accept an optional Idempotency-Key, starting with the ones that email people (sendShareEmail, sendDocumentShareEmail, sendInvitationEmail), then the records others see (comment threads and replies, documents, stories, folders), as recorded in docs/managed-repeated-requests.md (DG-81 step 4 review, 2026-12-01).
