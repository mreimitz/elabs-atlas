-- rollback: add-only
-- DG-586: "Don't ask again" on the offer to connect a column to the table its
-- names are in: one entry a column and table, for everyone who can change the
-- table. Kept here, not in the definition, so declining makes no revision.
CREATE TABLE public.table_offer_dismissals (
  store_id uuid NOT NULL REFERENCES public.table_stores(id),
  column_key text NOT NULL CHECK (length(column_key) BETWEEN 1 AND 64),
  target_store_id uuid NOT NULL REFERENCES public.table_stores(id),
  actor uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (store_id, column_key, target_store_id)
);
CREATE INDEX table_offer_dismissals_target ON public.table_offer_dismissals(target_store_id);
REVOKE ALL ON public.table_offer_dismissals FROM PUBLIC;
