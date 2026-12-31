-- rollback: add-only
-- DG-590: which answer of a form is whose (RS-45 contract, section 4.2).
--
-- form_answers: one entry an answer, written in the same statement as its row
--   (server/managed/table-rows.mjs addRows). No foreign keys: the Trash purge
--   removes rows by key and refuses a schema where anything else points at
--   them.
-- respondent: whose answer it is, and with hidden names the only place that
--   says so: such a row has the form's id in created_by and updated_by, and so
--   has the actor of its changes. "Hidden" is created_by = via_form. Those
--   columns have no foreign key. Code from before this migration shows no name
--   then, and finds such a row for nobody: it allows less, never more.
-- gone_at: null while the answer's row lives. A deleted answer keeps its entry,
--   marked, exactly as long as the row's changes keep its text (90 days by
--   default), so that the erase of a person's answers still finds that text
--   and an undelete still knows whose answer it was. Only those two and the
--   clean-up below read a marked entry.
-- once: what the form said when the answer was sent. The partial unique index
--   lets such a form take one living answer a person, also when two are sent
--   at the same moment.
--
-- An existing entry is changed only by the SECURITY DEFINER functions; an entry
-- may be inserted already marked, by the restore
-- (scripts/restore-table-rows.mjs, as the runtime), or by keep_form_answers for
-- a deleted answer that has none. So the runtime holds INSERT, gone_at included,
-- but neither UPDATE nor DELETE on form_answers. The functions, each run by a
-- trigger:
--   keep_form_answers: rows are deleted. Changes of a row are left: its entry is
--     marked. None are left (an erase, the purge): its entry goes. An answer
--     without an entry (restored from a dump from before this migration) gets a
--     marked one from its created_by; it cannot be a hidden name. A mark is
--     never earlier than "at", also where a restore brought an "at" that this
--     server's clock has not reached: the delete must not fail on the check.
--   revive_form_answer: an answer's row is added again under its id (undelete,
--     table restore): the mark is cleared, and once becomes false, since the
--     person may have answered again meanwhile. Both answers then stay.
--   forget_form_answers: changes are deleted (pruning, an erase, the purge, a
--     dropped copy): marked entries whose rows have neither the row nor a change
--     left go in the same transaction. Where the row lives, the mark is cleared
--     as revive_form_answer does it.
-- A release from before this migration undeletes an answer without its form
-- (via_form null), so revive_form_answer does not see it and its entry stays
-- marked. An erase takes marked entries too; forget_form_answers clears the
-- mark, and keep_form_answers looks at every deleted row, whatever its
-- via_form, so that such an entry goes with its row as any other does.
-- Whoever changes an entry holds the lock of its table_stores row, except the
-- Trash purge: it locks only documents and folders before it deletes, so it and
-- a clean-up can meet in a deadlock, which PostgreSQL ends by aborting one. So
-- that pruning holds the lock, prune_table_row_changes (160) is replaced, same
-- signature, limits and grants: it also takes the store's row, until its
-- transaction ends, and passes over a store another transaction holds. A store
-- passed over does not use up the batch; the next daily run takes it.
--
-- Older code never reads or writes form_answers: add-only.
CREATE TABLE public.form_answers (
  store_id uuid NOT NULL,
  row_id uuid NOT NULL,
  form_id uuid NOT NULL,
  respondent uuid NOT NULL,
  once boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  gone_at timestamptz,
  PRIMARY KEY (store_id, row_id),
  CONSTRAINT form_answers_gone_after_sent CHECK (gone_at IS NULL OR gone_at >= at)
);
CREATE UNIQUE INDEX form_answers_once ON public.form_answers (form_id, respondent)
  WHERE once AND gone_at IS NULL;
CREATE INDEX form_answers_person ON public.form_answers (form_id, respondent);
-- One person's answers in every form: "My answers" and the erase of them.
CREATE INDEX form_answers_respondent ON public.form_answers (respondent, store_id);
REVOKE ALL ON TABLE public.form_answers FROM PUBLIC;

-- One firing a statement, after the whole of it: it sees the change that
-- statement wrote (deleteRows) or the changes it removed (an erase). One join
-- by key for all its rows, not a lookup for each.
CREATE FUNCTION public.keep_form_answers() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ BEGIN
 DELETE FROM public.form_answers a USING removed r
  WHERE a.store_id=r.store_id AND a.row_id=r.id
    AND NOT EXISTS (SELECT 1 FROM public.table_row_changes c
                    WHERE c.store_id=a.store_id AND c.row_id=a.row_id);
 UPDATE public.form_answers a SET gone_at=greatest(clock_timestamp(), a.at) FROM removed r
  WHERE a.store_id=r.store_id AND a.row_id=r.id AND a.gone_at IS NULL;
 INSERT INTO public.form_answers(store_id, row_id, form_id, respondent, once, at, gone_at)
  SELECT r.store_id, r.id, r.via_form, r.created_by, false, r.created_at,
         greatest(clock_timestamp(), r.created_at)
  FROM removed r
  WHERE r.via_form IS NOT NULL AND r.created_by <> r.via_form
    AND EXISTS (SELECT 1 FROM public.table_row_changes c
                WHERE c.store_id=r.store_id AND c.row_id=r.id)
  ON CONFLICT (store_id, row_id) DO NOTHING;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.keep_form_answers() FROM PUBLIC;
CREATE TRIGGER keep_form_answers AFTER DELETE ON public.table_rows
  REFERENCING OLD TABLE AS removed
  FOR EACH STATEMENT EXECUTE FUNCTION public.keep_form_answers();

CREATE FUNCTION public.revive_form_answer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ BEGIN
 UPDATE public.form_answers a SET gone_at=NULL, once=false
  WHERE a.store_id=NEW.store_id AND a.row_id=NEW.id AND a.gone_at IS NOT NULL;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.revive_form_answer() FROM PUBLIC;
CREATE TRIGGER revive_form_answer AFTER INSERT ON public.table_rows
  FOR EACH ROW WHEN (NEW.via_form IS NOT NULL) EXECUTE FUNCTION public.revive_form_answer();

CREATE FUNCTION public.forget_form_answers() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ BEGIN
 UPDATE public.form_answers a SET gone_at=NULL, once=false
  FROM (SELECT DISTINCT r.store_id, r.row_id FROM removed r) g
  WHERE a.store_id=g.store_id AND a.row_id=g.row_id AND a.gone_at IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.table_rows t
                WHERE t.store_id=a.store_id AND t.id=a.row_id);
 DELETE FROM public.form_answers a
  USING (SELECT DISTINCT r.store_id, r.row_id FROM removed r) g
  WHERE a.store_id=g.store_id AND a.row_id=g.row_id AND a.gone_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.table_row_changes c
                    WHERE c.store_id=a.store_id AND c.row_id=a.row_id);
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.forget_form_answers() FROM PUBLIC;
CREATE TRIGGER forget_form_answers AFTER DELETE ON public.table_row_changes
  REFERENCING OLD TABLE AS removed
  FOR EACH STATEMENT EXECUTE FUNCTION public.forget_form_answers();

-- 160's function, which now also holds the stores it deletes changes of.
CREATE OR REPLACE FUNCTION public.prune_table_row_changes(keep_days integer, batch integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE deleted integer; BEGIN
 IF keep_days IS NULL OR keep_days < 90 OR keep_days > 3650 THEN
  RAISE EXCEPTION 'table changes are kept 90 to 3650 days' USING ERRCODE='22023';
 END IF;
 DELETE FROM public.table_row_changes c USING (
  SELECT h.store_id, h.seq FROM public.table_row_changes h
  JOIN public.table_stores st ON st.id=h.store_id
  WHERE h.at < clock_timestamp() - make_interval(days => keep_days)
  ORDER BY h.at
  LIMIT greatest(1, least(coalesce(batch, 1), 1000))
  FOR NO KEY UPDATE OF st SKIP LOCKED
  FOR UPDATE OF h SKIP LOCKED) old
 WHERE c.store_id=old.store_id AND c.seq=old.seq;
 GET DIAGNOSTICS deleted = ROW_COUNT;
 RETURN deleted;
END $$;
