import { supabase } from "./supabase";

//loads a managers employees from the supabase
export async function loadManagedEmployees(managerUserId: string) {
  return supabase
    .from("profiles")
    .select(
      "user_id, first_name, last_name, employee!inner(manager!inner(user_id))",
    )
    .eq("employee.manager.user_id", managerUserId);
}
