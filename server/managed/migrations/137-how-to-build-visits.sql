-- rollback: add-only
-- DG-579: a browser's first workspace visit is claimed once per account.
-- Signed-in accounts from before the upgrade have already started using Atlas.
CREATE TABLE public.how_to_build_visits (
  subject_id uuid PRIMARY KEY REFERENCES public.subjects(id)
);

INSERT INTO public.how_to_build_visits (subject_id)
SELECT id FROM public.subjects WHERE last_sign_in_at IS NOT NULL;
