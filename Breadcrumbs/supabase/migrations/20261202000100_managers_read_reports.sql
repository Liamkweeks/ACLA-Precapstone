CREATE POLICY "Managers read all report requests"
ON public.request
FOR SELECT TO authenticated
USING (
  EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = (SELECT auth.uid()) AND role = 'manager'
  )
);
