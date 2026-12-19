-- rollback: add-only
-- Email about part changes (DG-150). Each person chooses whether Atlas also
-- emails them when a part their documents use is updated or withdrawn:
-- `off` (the default, no email), `each` (one email right after each change
-- reaches their inbox) or `daily` (one summary a day of the changes since the
-- last one). The email gives counts and a link to Atlas only, never a part or
-- document name, and goes only from the deployment's system sender.
--
-- email_mode: the choice. digest_through: the end of the window the last
-- daily summary covered (set when the person chooses `daily`, moved forward by
-- the daily job `change-digest` when it claims the next summary), so a summary
-- is claimed once even when several processes run the job.
--
-- Nothing existing changes: every person keeps no email, and older code never
-- reads or writes the new columns (its upsert leaves them as they are).
ALTER TABLE public.notification_settings
  ADD COLUMN email_mode text NOT NULL DEFAULT 'off'
    CHECK (email_mode IN ('off', 'each', 'daily')),
  ADD COLUMN digest_through timestamptz;
CREATE INDEX notification_settings_email ON public.notification_settings(subject_id)
  WHERE email_mode <> 'off';
