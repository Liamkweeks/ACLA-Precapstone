BEGIN;

-- A standalone index enforces uniqueness while keeping PostgREST's existing array embedding.
CREATE UNIQUE INDEX request_submission_request_id_key ON public.request_submission (request_id);

CREATE UNIQUE INDEX submission_review_one_final_per_submission
ON public.submission_review (request_submission_id)
WHERE review_status IN ('Approved', 'Rejected');

DROP POLICY IF EXISTS "Authenticated users full access" ON public.submission_review;
CREATE POLICY "Authenticated users read submission reviews"
ON public.submission_review FOR SELECT TO authenticated USING (true);
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.submission_review FROM PUBLIC, anon, authenticated;

CREATE POLICY "Auditors read reviewed requests"
ON public.request FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = (SELECT auth.uid()) AND role = 'auditor')
  AND EXISTS (
    SELECT 1
    FROM public.request_submission AS submission
    JOIN public.submission_review AS review USING (request_submission_id)
    WHERE submission.request_id = request.request_id
      AND review.review_status IN ('Approved', 'Rejected')
  )
);

-- Keep uploaded objects accessible for cleanup and scope linked files to the report's readers.
CREATE POLICY "Restrict report file reads to participants and auditors"
ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
USING (
  bucket_id <> 'report_files'
  OR owner_id = (SELECT auth.uid())::text
  OR EXISTS (
    SELECT 1
    FROM public.file AS report_file
    JOIN public.request_submission AS submission ON submission.file_id = report_file.file_id
    JOIN public.request AS report_request USING (request_id)
    JOIN public.user_roles AS viewer ON viewer.user_id = (SELECT auth.uid())
    WHERE report_file.file_path = objects.name
      AND (
        (viewer.role = 'employee' AND report_request.assigned_to = viewer.user_id)
        OR (viewer.role = 'manager' AND report_request.created_by = viewer.user_id)
        OR (viewer.role = 'auditor' AND EXISTS (
          SELECT 1 FROM public.submission_review AS review
          WHERE review.request_submission_id = submission.request_submission_id
            AND review.review_status IN ('Approved', 'Rejected')
        ))
      )
  )
);

CREATE SCHEMA IF NOT EXISTS private;

CREATE FUNCTION private.save_report_review(
  p_submission_id uuid, p_status text, p_notes text
)
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor_id uuid := auth.uid();
  pending_review_id uuid;
  decision_time timestamptz;
BEGIN
  IF actor_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = actor_id AND role = 'manager'
  ) THEN
    RAISE EXCEPTION 'Only a manager can review a report.' USING ERRCODE = '42501';
  END IF;

  IF p_status IS NULL OR p_status NOT IN ('Approved', 'Rejected')
     OR length(p_notes) > 4000 THEN
    RAISE EXCEPTION 'Choose a review action and use at most 4000 characters for notes.'
      USING ERRCODE = '22023';
  END IF;

  -- Serialize decisions for the same submission, including when it has no review row yet.
  PERFORM 1
  FROM public.request_submission AS submission
  JOIN public.request AS report_request USING (request_id)
  WHERE submission.request_submission_id = p_submission_id
    AND report_request.created_by = actor_id
  FOR UPDATE OF submission;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You can only review submissions for your own requests.' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.submission_review
    WHERE request_submission_id = p_submission_id AND review_status IN ('Approved', 'Rejected')
  ) THEN
    RAISE EXCEPTION 'This submission has already been reviewed.' USING ERRCODE = '23505';
  END IF;

  SELECT submission_review_id INTO pending_review_id
  FROM public.submission_review
  WHERE request_submission_id = p_submission_id AND review_status = 'Pending'
  ORDER BY reviewed_at DESC NULLS LAST, submission_review_id
  LIMIT 1;

  decision_time := now();
  IF pending_review_id IS NULL THEN
    INSERT INTO public.submission_review
      (request_submission_id, review_status, reviewer_id, reviewed_at, reviewer_notes)
    VALUES (p_submission_id, p_status, actor_id, decision_time, nullif(btrim(p_notes), ''));
  ELSE
    UPDATE public.submission_review
    SET review_status = p_status, reviewer_id = actor_id,
        reviewed_at = decision_time, reviewer_notes = nullif(btrim(p_notes), '')
    WHERE submission_review_id = pending_review_id;
  END IF;

  RETURN decision_time;
END;
$$;

CREATE FUNCTION public.review_report_submission(
  p_submission_id uuid, p_status text, p_notes text
)
RETURNS timestamptz
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
RETURN private.save_report_review(p_submission_id, p_status, p_notes);

REVOKE ALL ON FUNCTION private.save_report_review(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.review_report_submission(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.save_report_review(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.review_report_submission(uuid, text, text) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;
