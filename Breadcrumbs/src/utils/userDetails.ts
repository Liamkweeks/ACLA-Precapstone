import { supabase } from "./supabase";

export const roleLabels = {
  admin: "Admin",
  auditor: "Auditor",
  employee: "Employee",
  manager: "Manager",
} as const;

export type UserRole = keyof typeof roleLabels;

export type CurrentUser = {
  id: string;
  email: string | undefined;
  name: string;
  role: UserRole | null;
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
    supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .maybeSingle(),
  ]);

  if (profileResult.error) throw profileResult.error;
  if (rolesResult.error) throw rolesResult.error;

  return {
    profile: profileResult.data,
    role: (rolesResult.data?.role as UserRole | undefined) ?? null,
  };
}
