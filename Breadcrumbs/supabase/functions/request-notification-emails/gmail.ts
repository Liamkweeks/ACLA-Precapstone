import { Buffer } from 'node:buffer';

type GmailCredentials = {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

export type Attachment = { name: string; bytes: ArrayBuffer };
type Message = { subject: string; text: string; attachment?: Attachment };

function encodeBody(bytes: Buffer) {
  return bytes.toString('base64').replace(/.{76}(?=.)/g, '$&\r\n');
}

function attachmentDisposition(name: string) {
  const encoded = encodeURIComponent(name.toWellFormed()).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  // RFC 2231 continuation segments keep long UTF-8 filenames on valid lines.
  const segments = encoded.match(/(?:%[0-9A-F]{2}|[^%]){1,20}/g) ?? ['report'];
  if (segments.length === 1) {
    return `Content-Disposition: attachment; filename*=UTF-8''${segments[0]}`;
  }
  const parameters = segments.map(
    (segment, index) =>
      ` filename*${index}*=${index === 0 ? "UTF-8''" : ''}${segment}`,
  );
  return ['Content-Disposition: attachment', ...parameters].join(';\r\n');
}

function encodeSubject(subject: string) {
  const words: string[] = [];
  let word = '';
  let bytes = 0;

  // Fold between encoded words, keeping each UTF-8 character intact.
  for (const character of subject.replace(/[\r\n]+/g, ' ')) {
    const size = Buffer.byteLength(character);
    if (bytes + size > 42) {
      words.push(`=?UTF-8?B?${Buffer.from(word).toString('base64')}?=`);
      word = '';
      bytes = 0;
    }
    word += character;
    bytes += size;
  }
  if (word) words.push(`=?UTF-8?B?${Buffer.from(word).toString('base64')}?=`);
  return words.join('\r\n ');
}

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
  const headers = [
    `From: Breadcrumbs <${from}>`,
    `To: <${to}>`,
    `Subject: ${encodeSubject(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${notificationId}@${senderDomain}>`,
    'MIME-Version: 1.0',
  ];
  const textPart = [
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodeBody(Buffer.from(message.text.replace(/\r\n|\r|\n/g, '\r\n'))),
  ];
  const attachment = message.attachment;
  const boundary = `breadcrumbs-${notificationId}`;
  const mime = (
    attachment
      ? [
          ...headers,
          'Content-Type: multipart/mixed;',
          ` boundary="${boundary}"`,
          '',
          `--${boundary}`,
          ...textPart,
          `--${boundary}`,
          'Content-Type: application/octet-stream',
          'Content-Transfer-Encoding: base64',
          attachmentDisposition(attachment.name),
          '',
          encodeBody(Buffer.from(attachment.bytes)),
          `--${boundary}--`,
          '',
        ]
      : [...headers, ...textPart]
  ).join('\r\n');

  if (attachment && Buffer.byteLength(mime) > 35 * 1024 * 1024) {
    return sendGmailMessage(token, from, to, notificationId, {
      subject: message.subject,
      text: `${message.text}\n\nThe attachment is too large to email. You can open it in Breadcrumbs.`,
    });
  }

  let response: Response;
  try {
    response = await fetch(
      attachment
        ? 'https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media'
        : 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': attachment ? 'message/rfc822' : 'application/json',
        },
        body: attachment
          ? mime
          : JSON.stringify({ raw: Buffer.from(mime).toString('base64url') }),
        signal: AbortSignal.timeout(attachment ? 20_000 : 5_000),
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
