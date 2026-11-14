-- New workflow work is guarded without rewriting legacy decisions or metadata.
LOCK TABLE public.proposals, public.publications IN SHARE ROW EXCLUSIVE MODE;
CREATE OR REPLACE FUNCTION public.guard_proposal_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'proposal version must advance' USING ERRCODE='23514'; END IF;
 IF (NEW.id,NEW.target_document_id,NEW.submitted_document_id,NEW.submitted_revision_id,NEW.expected_publication_id,NEW.author_id,NEW.created_at,NEW.creation_xid,NEW.comment) IS DISTINCT FROM (OLD.id,OLD.target_document_id,OLD.submitted_document_id,OLD.submitted_revision_id,OLD.expected_publication_id,OLD.author_id,OLD.created_at,OLD.creation_xid,OLD.comment) THEN RAISE EXCEPTION 'proposal snapshot immutable' USING ERRCODE='23514'; END IF;
 IF OLD.status<>'submitted' OR NEW.status NOT IN('changes-requested','rejected','withdrawn','approved') OR NEW.decision_actor_id IS NULL OR NEW.decision_at IS NULL OR NEW.decision_comment IS NULL OR length(NEW.decision_comment)>4000 OR octet_length(NEW.decision_comment)>16000 THEN RAISE EXCEPTION 'invalid proposal transition' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.subjects actor JOIN public.subjects author ON author.id=NEW.author_id JOIN public.documents target ON target.id=NEW.target_document_id JOIN public.subjects owner ON owner.id=target.owner_id WHERE actor.id=NEW.decision_actor_id AND actor.tenant_id=author.tenant_id AND actor.tenant_id=owner.tenant_id) THEN RAISE EXCEPTION 'decision tenant mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.status='approved' AND EXISTS(SELECT 1 FROM public.publications WHERE proposal_id=NEW.id) THEN RAISE EXCEPTION 'approval must precede new publication' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION public.guard_proposal_initial() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN
 IF NEW.status<>'submitted' OR NEW.version<>1 OR NEW.decision_actor_id IS NOT NULL OR NEW.decision_at IS NOT NULL OR NEW.decision_comment IS NOT NULL THEN RAISE EXCEPTION 'initial proposal required' USING ERRCODE='23514'; END IF; RETURN NEW;
END $$;
CREATE TRIGGER proposal_initial BEFORE INSERT ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.guard_proposal_initial();
-- Only the guarded transition can mint this proof; it is never backfilled.
CREATE TABLE public.review_approval_receipts(proposal_id uuid PRIMARY KEY REFERENCES public.proposals(id),proposal_version bigint NOT NULL CHECK(proposal_version>1),approver_id uuid NOT NULL REFERENCES public.subjects(id));
CREATE TRIGGER immutable_record BEFORE UPDATE OR DELETE ON public.review_approval_receipts FOR EACH ROW EXECUTE FUNCTION public.forbid_immutable_change();
CREATE FUNCTION public.record_review_approval() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$ BEGIN
 IF TG_TABLE_SCHEMA<>'public' OR TG_TABLE_NAME<>'proposals' OR TG_OP<>'UPDATE' OR TG_WHEN<>'AFTER' THEN RAISE EXCEPTION 'unsupported approval trigger' USING ERRCODE='23514'; END IF;
 IF NEW.status='approved' THEN
  IF OLD.status<>'submitted' OR NEW.version<>OLD.version+1 OR NEW.decision_actor_id IS NULL OR NEW.decision_at IS NULL OR NEW.decision_comment IS NULL THEN RAISE EXCEPTION 'guarded approval required' USING ERRCODE='23514'; END IF;
  INSERT INTO public.review_approval_receipts(proposal_id,proposal_version,approver_id) VALUES(NEW.id,NEW.version,NEW.decision_actor_id);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER record_review_approval AFTER UPDATE ON public.proposals FOR EACH ROW EXECUTE FUNCTION public.record_review_approval();
CREATE FUNCTION public.check_review_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ DECLARE pid uuid; BEGIN
 IF TG_TABLE_NAME='proposals' THEN
  IF NEW.status<>'approved' THEN RETURN NULL; END IF; pid:=NEW.id;
 ELSE pid:=NEW.proposal_id; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.publications pub JOIN public.proposals p ON p.id=pub.proposal_id JOIN public.review_approval_receipts receipt ON receipt.proposal_id=p.id AND receipt.proposal_version=p.version AND receipt.approver_id=p.decision_actor_id WHERE p.id=pid AND p.status='approved' AND p.decision_actor_id=pub.approver_id AND (pub.document_id,pub.revision_document_id,pub.revision_id,pub.author_id)=(p.target_document_id,p.submitted_document_id,p.submitted_revision_id,p.author_id)) THEN RAISE EXCEPTION 'exact approved publication required in transaction' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER approved_publication_required AFTER UPDATE ON public.proposals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_review_publication();
CREATE CONSTRAINT TRIGGER publication_approval_required AFTER INSERT ON public.publications DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.check_review_publication();
REVOKE ALL ON FUNCTION public.guard_proposal_initial(),public.check_review_publication(),public.guard_proposal_snapshot() FROM PUBLIC;
REVOKE ALL ON public.review_approval_receipts FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_review_approval() FROM PUBLIC;
