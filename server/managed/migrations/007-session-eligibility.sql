-- G-REVOCATION: persist the last SUCCESSFUL directory eligibility check with the
-- shared session so every server slot computes the same fresh/read-only/refused
-- state during a directory outage. Group IDs and the identity version are the
-- evidence that check returned; they authorize reads only while the decided
-- window lasts. Existing sessions keep NULL, which fails closed on an outage.
ALTER TABLE public.sessions
  ADD COLUMN eligibility_checked_at timestamptz,
  ADD COLUMN eligibility_identity_version text CHECK (eligibility_identity_version IS NULL OR length(eligibility_identity_version) BETWEEN 1 AND 128),
  ADD COLUMN eligibility_group_ids jsonb CHECK (eligibility_group_ids IS NULL OR jsonb_typeof(eligibility_group_ids) = 'array'),
  ADD CONSTRAINT sessions_eligibility_complete CHECK ((eligibility_checked_at IS NULL) = (eligibility_identity_version IS NULL) AND (eligibility_checked_at IS NULL) = (eligibility_group_ids IS NULL));
-- Time of the latest positive loss of eligibility. Evidence checked at or
-- before it can neither create nor refresh a session (sign-in racing a
-- revocation). It only ever advances; a later successful sign-in is allowed.
ALTER TABLE public.subjects ADD COLUMN eligibility_revoked_at timestamptz;
-- Positive loss of eligibility revokes every active session of the subject.
CREATE INDEX sessions_active_subject ON public.sessions(subject_id) WHERE revoked_at IS NULL;
