BEGIN;

DROP POLICY IF EXISTS "Auditors read reviewed requests" ON public.request;
CREATE POLICY "Auditors and admins read all report requests"
ON public.request FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = (SELECT auth.uid()) AND role IN ('auditor', 'admin')
  )
);

-- The legacy all-command policies also granted auditors and admins write access.
-- Leave those policies in place for the other roles and give these two roles SELECT.
DO $$
DECLARE
  report_table text;
  is_reader text := $predicate$
    EXISTS (
      SELECT 1 FROM public.user_roles
      WHERE user_id = (SELECT auth.uid()) AND role IN ('auditor', 'admin')
    )
  $predicate$;
BEGIN
  FOREACH report_table IN ARRAY ARRAY['request_submission', 'file', 'file_tags']
  LOOP
    EXECUTE format(
      'ALTER POLICY "Authenticated users full access" ON public.%I USING (NOT %s) WITH CHECK (NOT %s)',
      report_table, is_reader, is_reader
    );
    EXECUTE format(
      'CREATE POLICY "Auditors and admins read report data" ON public.%I FOR SELECT TO authenticated USING (%s)',
      report_table, is_reader
    );
  END LOOP;
END;
$$;

DROP POLICY IF EXISTS "Restrict report file reads to participants and auditors" ON storage.objects;
CREATE POLICY "Restrict report file reads to participants, auditors, and admins"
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
        OR viewer.role IN ('auditor', 'admin')
      )
  )
);

CREATE POLICY "Report observers cannot upload report files"
ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (
  bucket_id <> 'report_files'
  OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = (SELECT auth.uid()) AND role IN ('auditor', 'admin')
  )
);

CREATE POLICY "Report observers cannot change report files"
ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
USING (
  bucket_id <> 'report_files'
  OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = (SELECT auth.uid()) AND role IN ('auditor', 'admin')
  )
);

CREATE POLICY "Report observers cannot delete report files"
ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
USING (
  bucket_id <> 'report_files'
  OR NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = (SELECT auth.uid()) AND role IN ('auditor', 'admin')
  )
);

COMMIT;
