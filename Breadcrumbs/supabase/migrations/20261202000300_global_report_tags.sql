BEGIN;

-- The catalog is shared. Preserve existing names and file associations.
UPDATE public.tags SET tag_scope = 'Global' WHERE tag_scope <> 'Global';
ALTER TABLE public.tags
  ALTER COLUMN tag_scope SET DEFAULT 'Global',
  ADD CONSTRAINT tags_global_only CHECK (tag_scope = 'Global'),
  ADD CONSTRAINT tags_nonempty_name CHECK (btrim(tag_name) <> '') NOT VALID;

ALTER TABLE public.file_tags
  DROP CONSTRAINT file_tags_tag_name_fkey,
  ADD CONSTRAINT file_tags_tag_name_fkey FOREIGN KEY (tag_name)
    REFERENCES public.tags (tag_name) ON UPDATE CASCADE ON DELETE CASCADE;

CREATE TABLE public.request_tags (
  request_id uuid NOT NULL REFERENCES public.request (request_id) ON DELETE CASCADE,
  tag_name text NOT NULL REFERENCES public.tags (tag_name) ON UPDATE CASCADE ON DELETE CASCADE,
  PRIMARY KEY (request_id, tag_name)
);

CREATE INDEX request_tags_tag_name_idx ON public.request_tags (tag_name);

-- The old field accepted arbitrary text without a defined delimiter.
-- Preserve each existing value as one tag and leave the source column intact.
INSERT INTO public.tags (tag_name)
SELECT DISTINCT btrim(tags) FROM public.request WHERE btrim(tags) <> ''
ON CONFLICT DO NOTHING;

INSERT INTO public.request_tags (request_id, tag_name)
SELECT request_id, btrim(tags) FROM public.request WHERE btrim(tags) <> '';

DROP POLICY IF EXISTS "Authenticated users full access" ON public.tags;

REVOKE ALL ON public.tags, public.request_tags FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tags TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.request_tags TO authenticated;

ALTER TABLE public.tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_tags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Signed-in users read the shared tag catalog"
ON public.tags FOR SELECT TO authenticated USING (true);

CREATE POLICY "Managers maintain the shared tag catalog"
ON public.tags FOR ALL TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = (SELECT auth.uid()) AND role = 'manager')
)
WITH CHECK (
  EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = (SELECT auth.uid()) AND role = 'manager')
);

CREATE POLICY "Users read tags on visible reports"
ON public.request_tags FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.request WHERE request.request_id = request_tags.request_id)
);

CREATE POLICY "Employees and managers apply tags to visible reports"
ON public.request_tags FOR INSERT TO authenticated
WITH CHECK (
  EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = (SELECT auth.uid()) AND role IN ('employee', 'manager'))
  AND EXISTS (SELECT 1 FROM public.request WHERE request.request_id = request_tags.request_id)
);

CREATE POLICY "Employees and managers remove tags from visible reports"
ON public.request_tags FOR DELETE TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = (SELECT auth.uid()) AND role IN ('employee', 'manager'))
  AND EXISTS (SELECT 1 FROM public.request WHERE request.request_id = request_tags.request_id)
);

-- Use the existing request and tag policies for both writes in the transaction.
CREATE FUNCTION public.create_tagged_request(
  p_title text, p_assigned_to uuid, p_instructions text, p_tags text[]
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  new_request_id uuid;
BEGIN
  INSERT INTO public.request (report_title, assigned_to, instructions)
  VALUES (p_title, p_assigned_to, p_instructions)
  RETURNING request_id INTO new_request_id;

  INSERT INTO public.request_tags (request_id, tag_name)
  SELECT new_request_id, tag_name FROM unnest(p_tags) AS chosen(tag_name)
  ON CONFLICT DO NOTHING;
END;
$$;

REVOKE ALL ON FUNCTION public.create_tagged_request(text, uuid, text, text[])
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_tagged_request(text, uuid, text, text[])
  TO authenticated;

COMMIT;
