BEGIN;

CREATE TABLE public.request_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  request_id uuid NOT NULL REFERENCES public.request (request_id) ON DELETE CASCADE,
  submission_id uuid REFERENCES public.request_submission (request_submission_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('request-created', 'report-submitted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  is_read boolean NOT NULL DEFAULT false
);

CREATE INDEX request_notifications_unread_idx
  ON public.request_notifications (recipient_id, created_at, id) WHERE NOT is_read;

ALTER TABLE public.request_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.request_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE (is_read) ON public.request_notifications TO authenticated;

CREATE POLICY "Recipients read their own request notifications"
ON public.request_notifications FOR SELECT TO authenticated
USING (recipient_id = (SELECT auth.uid()));

CREATE POLICY "Recipients acknowledge their own request notifications"
ON public.request_notifications FOR UPDATE TO authenticated
USING (recipient_id = (SELECT auth.uid()) AND NOT is_read)
WITH CHECK (recipient_id = (SELECT auth.uid()) AND is_read);

ALTER PUBLICATION supabase_realtime ADD TABLE public.request_notifications;

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE private.request_notification_emails (
  notification_id uuid PRIMARY KEY REFERENCES public.request_notifications (id) ON DELETE CASCADE,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  first_attempt_at timestamptz,
  sent_at timestamptz,
  failed_at timestamptz,
  last_error text
);

REVOKE ALL ON private.request_notification_emails FROM PUBLIC, anon, authenticated;

CREATE INDEX request_notification_emails_due_idx
  ON private.request_notification_emails (next_attempt_at, notification_id)
  WHERE sent_at IS NULL AND failed_at IS NULL;

CREATE FUNCTION private.queue_request_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  notification_id uuid;
BEGIN
  IF TG_TABLE_NAME = 'request' THEN
    INSERT INTO public.request_notifications (recipient_id, request_id, kind)
    SELECT roles.user_id, NEW.request_id, 'request-created'
    FROM public.user_roles AS roles
    WHERE roles.user_id = NEW.assigned_to AND roles.role = 'employee'
    RETURNING id INTO notification_id;
  ELSE
    INSERT INTO public.request_notifications (recipient_id, request_id, submission_id, kind)
    SELECT request.created_by, request.request_id, NEW.request_submission_id, 'report-submitted'
    FROM public.request AS request
    JOIN public.user_roles AS creator ON creator.user_id = request.created_by AND creator.role = 'manager'
    JOIN public.user_roles AS assignee ON assignee.user_id = request.assigned_to AND assignee.role = 'employee'
    WHERE request.request_id = NEW.request_id
      -- The legacy submission policy alone does not guarantee who submitted it.
      AND request.assigned_to = (SELECT auth.uid())
    RETURNING id INTO notification_id;
  END IF;

  IF notification_id IS NOT NULL THEN
    INSERT INTO private.request_notification_emails (notification_id) VALUES (notification_id);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.queue_request_notification() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER queue_new_request_notification
AFTER INSERT ON public.request
FOR EACH ROW EXECUTE FUNCTION private.queue_request_notification();

CREATE TRIGGER queue_report_submitted_notification
AFTER INSERT ON public.request_submission
FOR EACH ROW EXECUTE FUNCTION private.queue_request_notification();

COMMIT;
