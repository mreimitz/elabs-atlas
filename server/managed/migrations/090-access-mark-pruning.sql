-- DG-339 "Event-time refinements": access marks may be pruned.
--
-- The change stream's filter (server/managed/event-services.mjs,
-- listVisible, through the outbox `accessFence` read) uses for a reader only
-- the newest tenant-wide mark at or above the page's first event and the
-- newest mark of that reader at or above it. A group (the tenant-wide marks,
-- or one person's marks) has a mark at or above a position exactly when its
-- newest mark is at or above it, and that newest mark is then the answer. So
-- a mark that is not the newest of its group changes no reader's result at
-- any position, old or new, and may be deleted; the newest of each group may
-- not.
--
-- This replaces the append-only guard of migration 087 on access_marks: an
-- UPDATE and a TRUNCATE are still refused, and a DELETE is refused unless a
-- newer mark of the same group (greater clock value, or the same clock value
-- and a greater id) is visible to the deleting statement. A deleted mark
-- therefore always had a newer one of its group, so the newest mark of each
-- group that ever committed is never deleted, whatever deletions overlap.
-- The runtime's pruning (server/managed/access-mark-prune.mjs, a daily job)
-- also keeps every mark recorded within the last resume ID lifetime.
DROP TRIGGER immutable_record ON public.access_marks;
CREATE TRIGGER immutable_record BEFORE UPDATE ON public.access_marks FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE TRIGGER immutable_truncate BEFORE TRUNCATE ON public.access_marks FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_immutable_change();

-- Runs with the caller's rights and only as a trigger: the runtime needs no
-- EXECUTE on it. Each branch reads one partial index of migration 087.
CREATE FUNCTION public.guard_access_mark_delete() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
  IF OLD.subject_id IS NULL THEN
    IF EXISTS(SELECT 1 FROM public.access_marks n WHERE n.subject_id IS NULL AND n.clock_sequence>=OLD.clock_sequence AND (n.clock_sequence,n.id)>(OLD.clock_sequence,OLD.id)) THEN RETURN OLD; END IF;
  ELSIF EXISTS(SELECT 1 FROM public.access_marks n WHERE n.subject_id=OLD.subject_id AND n.clock_sequence>=OLD.clock_sequence AND (n.clock_sequence,n.id)>(OLD.clock_sequence,OLD.id)) THEN RETURN OLD;
  END IF;
  RAISE EXCEPTION 'newest access mark' USING ERRCODE='23514';
END $$;
CREATE TRIGGER newest_mark_kept BEFORE DELETE ON public.access_marks FOR EACH ROW EXECUTE FUNCTION public.guard_access_mark_delete();
REVOKE ALL ON FUNCTION public.guard_access_mark_delete() FROM PUBLIC;
