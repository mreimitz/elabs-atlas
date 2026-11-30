-- DG-397 (the DG-396 reviewer carry-overs 2 and 3, contract D2): the subject
-- key a person's row records cannot carry hidden characters and cannot
-- change once written. Every row written so far has a NULL external
-- subject, so the check holds for all of them. One relabel runs before the
-- key becomes immutable (below); no other row changes.
--
-- subjects_external_subject_text: an external subject is the provider's own
-- identifier for a person; it never holds whitespace or a control
-- character (ASCII and C1 controls, and the Unicode spaces JavaScript's \s
-- matches), so two spellings of one identifier that differ only in such a
-- character cannot become two people. server/managed/repositories/
-- identity.mjs refuses the same characters before SQL.
ALTER TABLE public.subjects
  ADD CONSTRAINT subjects_external_subject_text
  CHECK (external_subject IS NULL OR external_subject !~ '[[:space:][:cntrl:]\u0080-\u009f   -     　﻿]');

-- Development relabel (DG-397 fix round 1, the DG-396 carry-over 1): a
-- development database's rows created before this release read 'entra',
-- migration 103's default, although the development sign-in issues them as
-- 'development'; the sign-in refuses a row whose provider differs, and the
-- trigger below would block any later repair. So the rows of the
-- development tenant still recorded 'entra' are relabelled first.
-- de000000-0000-4000-8000-000000000000 is DEVELOPMENT_TENANT_ID of
-- server/managed/dev-identity.mjs, fixed so development data survives
-- restarts: an Atlas-reserved value that no real Entra tenant holds (Entra
-- tenant IDs are random version 4 GUIDs, and this one has every random bit
-- but eight set to zero), so no Entra row of a production database matches.
-- The development sign-in passes no external subject, so the key it
-- compares against is (development, NULL) after the relabel.
UPDATE public.subjects SET identity_provider = 'development'
  WHERE tenant_id = 'de000000-0000-4000-8000-000000000000'
    AND identity_provider = 'entra';

-- subjects_key_immutable: identity_provider and external_subject are
-- written once, when the row is created; any UPDATE that would change
-- either is refused (23514), whichever role or statement runs it. The
-- other columns of the row stay updatable as before.
CREATE FUNCTION public.guard_subject_key() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  IF NEW.identity_provider IS DISTINCT FROM OLD.identity_provider OR NEW.external_subject IS DISTINCT FROM OLD.external_subject THEN
    RAISE EXCEPTION 'subject key is immutable' USING ERRCODE='23514', CONSTRAINT='subjects_key_immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER subjects_key_immutable BEFORE UPDATE ON public.subjects
  FOR EACH ROW EXECUTE FUNCTION public.guard_subject_key();
