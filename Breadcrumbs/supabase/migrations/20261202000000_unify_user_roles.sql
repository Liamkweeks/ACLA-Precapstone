BEGIN;

ALTER TABLE public.user_roles
  DROP CONSTRAINT user_roles_role_check,
  ADD CONSTRAINT user_roles_role_check
    CHECK (role IN ('employee', 'manager', 'auditor', 'admin'));

INSERT INTO public.profiles (user_id)
SELECT id FROM auth.users
WHERE raw_app_meta_data -> 'breadcrumbs_admin' = 'true'::jsonb
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
SELECT id, 'admin' FROM auth.users
WHERE raw_app_meta_data -> 'breadcrumbs_admin' = 'true'::jsonb
ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;

COMMIT;
