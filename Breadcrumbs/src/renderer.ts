import '@fontsource/alegreya-sans/400.css';
import '@fontsource/alegreya-sans/500.css';
import '@fontsource/alegreya-sans/700.css';
import './styles/global.css';
import { renderReportNotifications, setSignedIn } from './ui/router';
import {
  watchReportNotifications,
  type ReportNotificationKind,
} from './utils/requestUpdates';
import { supabase } from './utils/supabase';
import { loadUserDetails, setCurrentUserDetails } from './utils/userDetails';
import type { CurrentUser } from './utils/userDetails';

let activeUser: { id: string } | null = null;
let stopWatchingUpdates: (() => Promise<void>) | undefined;
let updatesCleanup = Promise.resolve();

supabase.auth.onAuthStateChange((event, session) => {
  if (session && activeUser?.id === session.user.id) return;
  if (stopWatchingUpdates) {
    updatesCleanup = stopWatchingUpdates();
    stopWatchingUpdates = undefined;
  }

  //Check if there is an active user session
  if (!session) {
    setCurrentUserDetails(null);
    setSignedIn(false);
    activeUser = null;
    return;
  }

  const { id, email } = session.user;
  if (activeUser) setSignedIn(false);

  const user: CurrentUser = {
    id,
    email,
    name: email ?? 'Signed in',
    role: null,
  };
  activeUser = user;

  setTimeout(async () => {
    try {
      const { profile, role } = await loadUserDetails(id);
      user.name =
        [profile.first_name, profile.last_name].filter(Boolean).join(' ') ||
        user.name;
      user.role = role;
    } catch (error) {
      console.error('Could not load user details', error);
    }
    //make sure that user did not log out
    if (activeUser !== user) return;

    setCurrentUserDetails(user);
    setSignedIn(true);
    await updatesCleanup;
    if (activeUser !== user) return;

    if (user.role === 'employee' || user.role === 'manager') {
      const kinds: ReportNotificationKind[] =
        user.role === 'employee'
          ? ['request-created', 'report-reviewed']
          : ['report-submitted'];
      const watchers = kinds.map((kind) =>
        watchReportNotifications(
          id,
          kind,
          (count, hasNew, acknowledge, requestId) => {
            renderReportNotifications(
              kind,
              count,
              hasNew,
              acknowledge,
              requestId,
            );
          },
        ),
      );
      stopWatchingUpdates = async () => {
        await Promise.all(watchers.map((stop) => stop()));
      };
    }
  }, 0);
});
