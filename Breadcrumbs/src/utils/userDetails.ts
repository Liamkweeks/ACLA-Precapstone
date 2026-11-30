import { supabase } from "./supabase";

type CurrentUser = {
  id: string;
  name: string;
  role: string;
};

export let currentUser: CurrentUser | null = null;

export function setCurrentUserDetails(user: CurrentUser | null) {
  currentUser = user;
}

export async function loadUserDetails(userId: string) {
  const [profileResult, rolesResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("first_name, last_name")
      .eq("user_id", userId)
      .single(),
    supabase.from("user_roles").select("role").eq("user_id", userId).single(),
  ]);

  if (profileResult.error) throw profileResult.error;
  if (rolesResult.error) throw rolesResult.error;

  return {
    profile: profileResult.data,
    role: rolesResult.data?.role ?? null,
  };
}
