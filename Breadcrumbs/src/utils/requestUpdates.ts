import { supabase } from './supabase';

export const requestUpdateEvent = 'employee-requests-updated';
export const submissionUpdateEvent = 'manager-submissions-updated';

export type ReportNotificationKind =
  | 'request-created'
  | 'report-submitted'
  | 'report-reviewed';

export function watchReportNotifications(
  userId: string,
  kind: ReportNotificationKind,
  onChange: (
    count: number,
    hasNew: boolean,
    acknowledge: () => Promise<void>,
    requestId?: string,
  ) => void,
) {
  let unread: string[] = [];
  let stopped = false;
  let checking = false;
  let checkAgain = false;

  async function check() {
    if (stopped) return;
    if (checking) {
      checkAgain = true;
      return;
    }

    checking = true;
    try {
      const { data, error } = await supabase
        .from('request_notifications')
        .select('id, request_id')
        .eq('recipient_id', userId)
        .eq('kind', kind)
        .eq('is_read', false)
        .order('created_at')
        .order('id')
        .limit(50);
      if (error) throw error;

      const ids = data.map(({ id }) => id);
      if (
        stopped ||
        (ids.length === unread.length &&
          ids.every((id, index) => id === unread[index]))
      ) {
        return;
      }
      const hasNew = ids.some((id) => !unread.includes(id));
      unread = ids;
      onChange(
        ids.length,
        hasNew,
        () => acknowledge(ids),
        ids.length === 1 ? data[0].request_id : undefined,
      );
    } catch (error) {
      console.debug('Could not load report notifications:', error);
    } finally {
      checking = false;
      if (checkAgain) {
        checkAgain = false;
        void check();
      }
    }
  }

  async function acknowledge(ids: string[]) {
    if (stopped) return;
    const { error } = await supabase
      .from('request_notifications')
      .update({ is_read: true })
      .eq('recipient_id', userId)
      .eq('is_read', false)
      .in('id', ids);
    if (error) throw error;
    void check();
  }

  const channel = supabase.channel(`request-notifications:${userId}:${kind}`);
  const filter = {
    schema: 'public',
    table: 'request_notifications',
    filter: `recipient_id=eq.${userId}`,
  };
  channel.on(
    'postgres_changes',
    { ...filter, event: 'INSERT' },
    () => void check(),
  );
  channel.on(
    'postgres_changes',
    { ...filter, event: 'UPDATE' },
    () => void check(),
  );
  channel.subscribe((status) => {
    if (status === 'SUBSCRIBED') void check();
  });

  const timer = window.setInterval(() => void check(), 5_000);
  void check();

  return async () => {
    stopped = true;
    window.clearInterval(timer);
    try {
      await supabase.removeChannel(channel);
    } catch (error) {
      console.debug('Could not disconnect report notifications:', error);
    }
  };
}
