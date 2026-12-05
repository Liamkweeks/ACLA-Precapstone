BEGIN;

ALTER TABLE public.request_notifications
  DROP CONSTRAINT request_notifications_kind_check,
  ADD CONSTRAINT request_notifications_kind_check
    CHECK (kind IN ('request-created', 'report-submitted', 'report-reviewed'));

CREATE UNIQUE INDEX request_notifications_one_review_per_submission
  ON public.request_notifications (submission_id) WHERE kind = 'report-reviewed';

CREATE FUNCTION private.queue_report_review_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.review_status IN ('Approved', 'Rejected') THEN
    RETURN NEW;
  END IF;

  WITH notification AS (
    INSERT INTO public.request_notifications (recipient_id, request_id, submission_id, kind)
    SELECT report.assigned_to, report.request_id, submission.request_submission_id, 'report-reviewed'
    FROM public.request_submission AS submission
    JOIN public.request AS report USING (request_id)
    JOIN public.user_roles AS employee ON employee.user_id = report.assigned_to AND employee.role = 'employee'
    JOIN public.user_roles AS manager ON manager.user_id = report.created_by AND manager.role = 'manager'
    WHERE submission.request_submission_id = NEW.request_submission_id
      AND report.created_by = NEW.reviewer_id
      AND NEW.reviewer_id = (SELECT auth.uid())
    ON CONFLICT (submission_id) WHERE kind = 'report-reviewed' DO NOTHING
    RETURNING id
  )
  INSERT INTO private.request_notification_emails (notification_id)
  SELECT id FROM notification;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.queue_report_review_notification() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER queue_report_review_notification
AFTER INSERT OR UPDATE OF review_status ON public.submission_review
FOR EACH ROW WHEN (NEW.review_status IN ('Approved', 'Rejected'))
EXECUTE FUNCTION private.queue_report_review_notification();

COMMIT;
