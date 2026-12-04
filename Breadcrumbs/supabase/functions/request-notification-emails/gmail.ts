import { Buffer } from 'node:buffer';

type GmailCredentials = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

type Message = { subject: string; text: string };

export function isMailbox(address: string) {
  return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+$/i.test(address);
}

export async function getGmailAccessToken(credentials: GmailCredentials) {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Google OAuth HTTP ${response.status}`);
  }
  const { access_token: token, scope } = await response.json();
  if (typeof token !== 'string' || !token) {
    throw new Error('Google OAuth did not return an access token');
  }
  if (
    typeof scope === 'string' &&
    !scope.split(/\s+/).includes('https://www.googleapis.com/auth/gmail.send')
  ) {
    throw new Error('Google OAuth token does not have the Gmail send scope');
  }
  return token;
}

export async function sendGmailMessage(
  token: string,
  from: string,
  to: string,
  notificationId: string,
  message: Message,
): Promise<{ error: string | null; retryable: boolean }> {
  const senderDomain = from.split('@')[1];
  const mime = [
    `From: Breadcrumbs <${from}>`,
    `To: <${to}>`,
    `Subject: ${message.subject}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${notificationId}@${senderDomain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    '',
    message.text,
  ].join('\r\n');

  let response: Response;
  try {
    response = await fetch(
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ raw: Buffer.from(mime).toString('base64url') }),
        signal: AbortSignal.timeout(5_000),
      },
    );
  } catch {
    return {
      error: 'Gmail delivery unconfirmed after a connection error',
      retryable: false,
    };
  }

  await response.body?.cancel().catch(() => {});
  if (response.ok) return { error: null, retryable: false };
  if (response.status >= 500 || response.status === 408) {
    return {
      error: `Gmail delivery unconfirmed (HTTP ${response.status})`,
      retryable: false,
    };
  }
  return {
    error: `Gmail HTTP ${response.status}`,
    retryable: [401, 403, 429].includes(response.status),
  };
}
