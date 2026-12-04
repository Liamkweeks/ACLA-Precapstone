BEGIN;

SET LOCAL lock_timeout = '5s';

CREATE TABLE public.report_audit_events (
  event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  report_id uuid NOT NULL,
  report_title text NOT NULL,
  action text NOT NULL CHECK (action IN (
    'requested', 'submitted', 'approved', 'rejected', 'removed',
    'tag_added', 'tag_removed', 'tag_renamed'
  )),
  actor_id uuid,
  actor_name text,
  detail text,
  occurred_at timestamptz NOT NULL
);

CREATE INDEX report_audit_events_action_id_idx ON public.report_audit_events (action, event_id DESC);

ALTER TABLE public.report_audit_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_audit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.report_audit_events TO authenticated;

CREATE POLICY "Auditors and admins read report activity"
ON public.report_audit_events FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = (SELECT auth.uid()) AND role IN ('auditor', 'admin')
  )
);

-- Store event details independently so later report and profile changes preserve history.
CREATE FUNCTION private.record_report_audit_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  event_action text;
  event_detail text;
  event_actor uuid := auth.uid();
  affected_report uuid;
  affected_title text;
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'request' THEN
      IF TG_OP = 'DELETE' THEN
        event_action := 'removed';
        affected_report := OLD.request_id;
        affected_title := OLD.report_title;
      ELSE
        event_action := 'requested';
        affected_report := NEW.request_id;
        affected_title := NEW.report_title;
        event_actor := coalesce(event_actor, NEW.created_by);
      END IF;
    WHEN 'request_submission' THEN
      event_action := 'submitted';
      affected_report := NEW.request_id;
    WHEN 'submission_review' THEN
      IF NEW.review_status IS NULL OR NEW.review_status NOT IN ('Approved', 'Rejected') THEN
        RETURN NULL;
      END IF;
      IF TG_OP = 'UPDATE' AND OLD.review_status IS NOT DISTINCT FROM NEW.review_status THEN
        RETURN NULL;
      END IF;
      event_action := lower(NEW.review_status);
      event_actor := coalesce(event_actor, NEW.reviewer_id);
      SELECT request_id INTO affected_report FROM public.request_submission
      WHERE request_submission_id = NEW.request_submission_id;
    WHEN 'request_tags' THEN
      CASE TG_OP
        WHEN 'INSERT' THEN
          event_action := 'tag_added';
          event_detail := NEW.tag_name;
          affected_report := NEW.request_id;
        WHEN 'DELETE' THEN
          event_action := 'tag_removed';
          event_detail := OLD.tag_name;
          affected_report := OLD.request_id;
        WHEN 'UPDATE' THEN
          IF OLD.tag_name IS NOT DISTINCT FROM NEW.tag_name THEN RETURN NULL; END IF;
          event_action := 'tag_renamed';
          event_detail := OLD.tag_name || ' → ' || NEW.tag_name;
          affected_report := NEW.request_id;
      END CASE;
  END CASE;

  IF TG_TABLE_NAME <> 'request' THEN
    SELECT report_title INTO affected_title FROM public.request WHERE request_id = affected_report;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  INSERT INTO public.report_audit_events (
    report_id, report_title, action, actor_id, actor_name, detail, occurred_at
  )
  VALUES (
    affected_report, coalesce(affected_title, 'Untitled report'), event_action, event_actor,
    (SELECT nullif(btrim(concat_ws(' ', first_name, last_name)), '')
     FROM public.profiles WHERE user_id = event_actor),
    event_detail, clock_timestamp()
  );

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.record_report_audit_event() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER audit_report_requests
AFTER INSERT OR DELETE ON public.request
FOR EACH ROW EXECUTE FUNCTION private.record_report_audit_event();

CREATE TRIGGER audit_report_submissions
AFTER INSERT ON public.request_submission
FOR EACH ROW EXECUTE FUNCTION private.record_report_audit_event();

CREATE TRIGGER audit_report_reviews
AFTER INSERT OR UPDATE OF review_status ON public.submission_review
FOR EACH ROW EXECUTE FUNCTION private.record_report_audit_event();

CREATE TRIGGER audit_report_tags
AFTER INSERT OR DELETE OR UPDATE OF tag_name ON public.request_tags
FOR EACH ROW EXECUTE FUNCTION private.record_report_audit_event();

-- Existing report records contain lifecycle timestamps. Tag change times were not stored.
WITH history (report_id, report_title, action, actor_id, occurred_at) AS (
  SELECT request_id, report_title, 'requested', created_by, created_at
  FROM public.request
  UNION ALL
  SELECT request.request_id, request.report_title, 'submitted', request.assigned_to, submission.submitted_at
  FROM public.request_submission AS submission JOIN public.request AS request USING (request_id)
  UNION ALL
  SELECT request.request_id, request.report_title, lower(review.review_status), review.reviewer_id, review.reviewed_at
  FROM public.submission_review AS review
  JOIN public.request_submission AS submission USING (request_submission_id)
  JOIN public.request AS request USING (request_id)
  WHERE review.review_status IN ('Approved', 'Rejected')
)
INSERT INTO public.report_audit_events (report_id, report_title, action, actor_id, actor_name, occurred_at)
SELECT history.report_id, coalesce(history.report_title, 'Untitled report'), history.action,
       history.actor_id, nullif(btrim(concat_ws(' ', profile.first_name, profile.last_name)), ''),
       history.occurred_at
FROM history LEFT JOIN public.profiles AS profile ON profile.user_id = history.actor_id
WHERE history.occurred_at IS NOT NULL
ORDER BY history.occurred_at, history.report_id, history.action;

NOTIFY pgrst, 'reload schema';

COMMIT;
