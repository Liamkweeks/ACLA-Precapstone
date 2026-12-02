import "@fontsource/alegreya-sans/400.css";
import "@fontsource/alegreya-sans/500.css";
import "@fontsource/alegreya-sans/700.css";
import "./styles/global.css";
import { setSignedIn } from "./ui/router";
import { supabase } from "./utils/supabase";
import { loadUserDetails, setCurrentUserDetails } from "./utils/userDetails";
import type { CurrentUser } from "./utils/userDetails";

let activeUser: { id: string } | null = null;

supabase.auth.onAuthStateChange((event, session) => {
  //Check if there is an active user session
  if (!session) {
    setCurrentUserDetails(null);
    setSignedIn(false);
    activeUser = null;
    return;
  }

  const { id, email } = session.user;
  if (activeUser?.id === id) return;
  if (activeUser) setSignedIn(false);

  const user: CurrentUser = {
    id,
    email,
    name: email ?? "Signed in",
    role: null,
  };
  activeUser = user;

  setTimeout(async () => {
    try {
      const { profile, role } = await loadUserDetails(id);
      user.name = [profile.first_name, profile.last_name].filter(Boolean).join(" ") || user.name;
      user.role = role;
    } catch (error) {
      console.error("Could not load user details", error);
    }
    //make sure that user did not log out
    if (activeUser !== user) return;

    setCurrentUserDetails(user);
    setSignedIn(true);
  }, 0);
});
