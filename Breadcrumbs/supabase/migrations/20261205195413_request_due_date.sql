BEGIN;

CREATE FUNCTION public.create_tagged_request(
  p_title text, p_assigned_to uuid, p_instructions text, p_tags text[], p_due_date date
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  new_request_id uuid;
BEGIN
  INSERT INTO public.request (report_title, assigned_to, instructions, due_at)
  VALUES (p_title, p_assigned_to, p_instructions, p_due_date::timestamp AT TIME ZONE 'UTC')
  RETURNING request_id INTO new_request_id;

  INSERT INTO public.request_tags (request_id, tag_name)
  SELECT new_request_id, tag_name FROM unnest(p_tags) AS chosen(tag_name)
  ON CONFLICT DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.create_tagged_request(text, uuid, text, text[], date)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_tagged_request(text, uuid, text, text[], date)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.create_tagged_request(
  p_title text, p_assigned_to uuid, p_instructions text, p_tags text[]
)
RETURNS void
LANGUAGE sql
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT public.create_tagged_request(p_title, p_assigned_to, p_instructions, p_tags, NULL::date);
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;
