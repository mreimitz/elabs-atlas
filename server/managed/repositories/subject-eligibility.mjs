/**
 * "Last known eligibility" of a subject `s` from stored evidence only (no
 * directory call), shared by every repository that asks it. The recorded
 * positive loss (`subjects.eligibility_revoked_at`) only moves forward, so a
 * restored person is recognised by a later successful eligibility check
 * persisted with one of their sessions (`sessions.eligibility_checked_at`):
 * the person is `ineligible` only while the revocation is at or after the
 * latest check (or there is none). Both times come from the identity layer's
 * clock, so they compare consistently. A person with neither is `unknown`.
 */

// Latest successful check of a subject `s`, as a lateral join `e(checked)`.
export const LAST_CHECK =
  "LEFT JOIN LATERAL (SELECT max(x.eligibility_checked_at) AS checked FROM sessions x WHERE x.subject_id=s.id) e ON true";
// `eligible`, `ineligible` or `unknown`; needs `LAST_CHECK` in the FROM list.
export const ELIGIBILITY =
  "CASE WHEN s.eligibility_revoked_at IS NOT NULL AND (e.checked IS NULL OR s.eligibility_revoked_at>=e.checked) THEN 'ineligible' WHEN e.checked IS NOT NULL THEN 'eligible' ELSE 'unknown' END";
// A boolean predicate: `s` has not lost eligibility by stored evidence.
export const NOT_INELIGIBLE = `(${ELIGIBILITY})<>'ineligible'`;
